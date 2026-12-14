const UNDO_MAX = 64;

function topTwo(path) {
    const a = path.indexOf("/");
    if (a < 0) return path;
    const b = path.indexOf("/", a + 1);
    return b < 0 ? path : path.substring(0, b);
}

function isAdd(id) { return typeof id === "string" && id.indexOf("add:") === 0; }

export class Editor {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.reset();
    }

    reset() {
        this.selection = [];
        this.edited = {};
        this.deleted = {};
        this.added = {};
        this.noShadow = {};
        this.noCollision = {};
        this.hidden = {};
        this.groups = [];
        this.undoStack = [];
        this.redoStack = [];
        this.meshCache = null;
        this._names = {};
        this.materialOverrides = {};
        this.addCounter = 0;
        this.dragStart = null;
        this.nudging = false;
        this.boxHelper = null;
        this.shadowsOn = true;
        this._boundsCache = {};
    }

    get graph() { return this.core.graph; }
    node(id) { return this.graph ? this.graph.nodes[id] : null; }

    wrapOf(id) {
        if (isAdd(id)) return id.split("/")[0];
        return topTwo(id);
    }

    buildMeshCache() {
        const cache = { wraps: {}, inst: {} };
        const g = this.core.st.group;
        g.traverse(o => {
            if (!o.isMesh) return;
            const w = o.userData.ffWrap;
            if (w) (cache.wraps[w] || (cache.wraps[w] = [])).push(o);
            const ids = o.userData.ffIds;
            if (ids) for (let i = 0; i < ids.length; i++) if (ids[i]) (cache.inst[ids[i]] || (cache.inst[ids[i]] = [])).push({ im: o, index: i });
        });
        this.meshCache = cache;
        return cache;
    }

    meshesOf(wrap) {
        const c = this.meshCache || this.buildMeshCache();
        return c.wraps[wrap] || [];
    }

    instOf(id) {
        const c = this.meshCache || this.buildMeshCache();
        return c.inst[id] || [];
    }

    instUnder(prefix) {
        const c = this.meshCache || this.buildMeshCache();
        const out = [];
        for (const k in c.inst) if (k === prefix || k.indexOf(prefix + "/") === 0) for (const it of c.inst[k]) out.push(it);
        return out;
    }

    placeInstances(list, WD) {
        const THREE = this.THREE, origin = this.core.origin;
        const To = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z);
        const Ti = new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z);
        const od = new THREE.Matrix4().multiplyMatrices(Ti, WD).multiply(To);
        const anim = this.core.st && this.core.st.anim;
        for (const it of list) {
            const im = it.im;
            const store = im.userData.ffLoadM || (im.userData.ffLoadM = {});
            let m0 = store[it.index];
            if (!m0) {
                m0 = (anim && anim.instanceBase) ? anim.instanceBase(im, it.index) : null;
                if (!m0) m0 = this.visualBase(im, it.index);
                if (!m0) { m0 = new THREE.Matrix4(); im.getMatrixAt(it.index, m0); }
                store[it.index] = m0;
            }
            const mi = new THREE.Matrix4().multiplyMatrices(od, m0);
            const handled = anim && anim.setInstanceBase ? anim.setInstanceBase(im, it.index, mi, origin) : false;
            if (!handled) { im.setMatrixAt(it.index, mi); im.instanceMatrix.needsUpdate = true; }
            if (im.computeBoundingSphere) im.computeBoundingSphere();
            this.setVisualParts(im, it.index, mi);
        }
    }

    visualBase(im, index) {
        const st = this.core.st;
        if (!st) return null;
        for (const list of [st.jumppads, st.rings, st.platforms, st.launchers, st.slides]) {
            if (!Array.isArray(list)) continue;
            for (const e of list) {
                const parts = e && e.visual && e.visual.parts;
                if (!parts) continue;
                for (const p of parts) if (p.im === im && p.i === index && p.base) return p.base.clone();
            }
        }
        return null;
    }

    setVisualParts(im, index, mi) {
        const st = this.core.st;
        if (!st) return;
        for (const list of [st.jumppads, st.rings, st.platforms, st.launchers, st.slides]) {
            if (!Array.isArray(list)) continue;
            for (const e of list) {
                const vis = e && e.visual;
                const parts = vis && vis.parts;
                if (!parts) continue;
                for (const p of parts) if (p.im === im && p.i === index && p.base) p.base.copy(mi);
            }
        }
    }

    nodeWD(id) {
        const load = this.nodeLoad(id), cur = this.nodeWorld(id);
        if (!load || !cur) return null;
        return new this.THREE.Matrix4().multiplyMatrices(cur, load.clone().invert());
    }

    placeUnder(id) {
        const WD = this.nodeWD(id);
        if (!WD) return;
        this.placeInstances(this.instUnder(id), WD);
        const st = this.core.st;
        const fx = st && st.anim && st.anim.fx;
        if (fx && fx.place) fx.place(id, WD);
    }

    shiftVisualParts(im, index, od) {
        const st = this.core.st;
        if (!st) return;
        for (const list of [st.jumppads, st.rings, st.platforms, st.launchers, st.slides]) {
            if (!Array.isArray(list)) continue;
            for (const e of list) {
                const vis = e && e.visual;
                const parts = vis && vis.parts;
                if (!parts) continue;
                for (const p of parts) if (p.im === im && p.i === index && p.base) p.base.premultiply(od);
            }
        }
    }

    shiftLights(id, delta) {
        const st = this.core.st, map = this.core.map;
        if (!st) return;
        const v = new this.THREE.Vector3();
        const idx = this.core.dong.x + 16 * this.core.dong.y;
        const match = info => info && info.path && (info.path === id || info.path.indexOf(id + "/") === 0 || (info.wrap === id));
        let trees = false, lamps = false;
        for (const t of st.trees || []) if (match(t.info)) { v.set(t.x, t.y, t.z).applyMatrix4(delta); t.x = v.x; t.y = v.y; t.z = v.z; trees = true; }
        for (const l of st.lamps || []) if (match(l.info)) { v.set(l.x, l.y, l.z).applyMatrix4(delta); l.x = v.x; l.y = v.y; l.z = v.z; lamps = true; }
        if (trees) { if (map.shafts) map.shafts.set(idx, st.trees); if (map.leaves) map.leaves.set(idx, st.trees); }
        if (lamps && map.lamps && map.lamps.set) map.lamps.set(idx, st.lamps);
    }

    shiftFx(id, delta) {
        const st = this.core.st;
        const fx = st && st.anim && st.anim.fx;
        if (fx && fx.shift) fx.shift(id, delta);
    }

    registerMesh(wrap, mesh) {
        const c = this.meshCache || this.buildMeshCache();
        (c.wraps[wrap] || (c.wraps[wrap] = [])).push(mesh);
    }

    registerInst(id, im, index) {
        const c = this.meshCache || this.buildMeshCache();
        (c.inst[id] || (c.inst[id] = [])).push({ im: im, index: index });
    }

    nodeWorld(id) {
        const n = this.node(id);
        if (!n) return null;
        if (!n.cur) n.cur = n.world.clone();
        if (!n.load) n.load = n.world.clone();
        return n.cur;
    }

    nodeLoad(id) {
        const n = this.node(id);
        if (!n) return null;
        if (!n.load) n.load = n.world.clone();
        return n.load;
    }

    bestName(id) {
        if (!this._names) this._names = {};
        if (this._names[id]) return this._names[id];
        const v = this._bestName(id);
        this._names[id] = v;
        return v;
    }

    _bestName(id) {
        const n = this.node(id);
        if (!n) return id;
        if (n.custom) return n.custom + " (custom)";
        if (n.asset) return n.asset.substring(n.asset.lastIndexOf("/") + 1);
        if (n.root && n.root.srcId) return this.bestName(n.root.srcId) + " (copy)";
        const names = [];
        for (const r of n.rends) if (r.goVal && r.goVal.m_Name) names.push(r.goVal.m_Name);
        if (names.length) return names[0];
        const b = this._rangeInfos(id);
        for (const inf of b) if (inf.mesh) return inf.mesh.replace(/:\d+$/, "");
        for (const inf of b) if (inf.name) return inf.name;
        return id;
    }

    _rangeInfos(id) {
        const out = [];
        const wrap = this.wrapOf(id);
        for (const m of this.meshesOf(wrap)) {
            const ranges = m.geometry.userData.ffProps || [];
            for (const r of ranges) {
                const p = r.info.path || "";
                if (id === wrap || p === id || p.indexOf(id + "/") === 0) out.push(r.info);
            }
        }
        return out;
    }

    setNodeWorld(id, M, skipVisual) {
        const n = this.node(id);
        if (!n) return;
        const THREE = this.THREE;
        const cur = this.nodeWorld(id);
        const delta = new THREE.Matrix4().multiplyMatrices(M, cur.clone().invert());
        const all = this.graph.subtree(n);
        for (const d of all) {
            const c = this.nodeWorld(d.path);
            c.premultiply(delta);
        }
        this.edited[id] = true;
        this._shiftBounds(all, delta);
        if (!skipVisual) this.applyVisual(id, delta);
    }

    _shiftBounds(nodes, delta) {
        const v = new this.THREE.Vector3();
        for (const n of nodes) {
            const b = this._boundsCache[n.path];
            if (!b) continue;
            let o = null;
            for (let c = 0; c < 8; c++) {
                v.set(c & 1 ? b.maxX : b.minX, c & 2 ? b.maxY : b.minY, c & 4 ? b.maxZ : b.minZ).applyMatrix4(delta);
                if (!o) o = { minX: v.x, minY: v.y, minZ: v.z, maxX: v.x, maxY: v.y, maxZ: v.z };
                else { if (v.x < o.minX) o.minX = v.x; if (v.y < o.minY) o.minY = v.y; if (v.z < o.minZ) o.minZ = v.z;
                       if (v.x > o.maxX) o.maxX = v.x; if (v.y > o.maxY) o.maxY = v.y; if (v.z > o.maxZ) o.maxZ = v.z; }
            }
            this._boundsCache[n.path] = o;
        }
    }

    applyVisual(id, delta) {
        const THREE = this.THREE;
        const wrap = this.wrapOf(id);
        const origin = this.core.origin;
        const meshes = this.meshesOf(wrap);
        if (id === wrap) {
            const load = this.nodeLoad(wrap), cur = this.nodeWorld(wrap);
            const WD = new THREE.Matrix4().multiplyMatrices(cur, load.clone().invert());
            const T = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z);
            const M = new THREE.Matrix4().multiplyMatrices(WD, T);
            for (const m of meshes) { m.matrix.copy(M); m.matrixWorldNeedsUpdate = true; }
            this.placeUnder(id);
            this.shiftLights(id, delta);
            return;
        }
        this.placeUnder(id);
        this.shiftLights(id, delta);
        const load = this.nodeLoad(wrap), cur = this.nodeWorld(wrap);
        const WD = new THREE.Matrix4().multiplyMatrices(cur, load.clone().invert());
        const L = WD.clone().invert().multiply(delta).multiply(WD);
        const N = new THREE.Matrix3().getNormalMatrix(L);
        const v = new THREE.Vector3();
        for (const m of meshes) {
            const ranges = m.geometry.userData.ffProps || [];
            const pos = m.geometry.attributes.position, nrm = m.geometry.attributes.normal;
            let touched = false;
            for (const r of ranges) {
                const p = r.info.path || "";
                if (!(p === id || p.indexOf(id + "/") === 0)) continue;
                for (let i = r.vfirst; i < r.vfirst + r.vcount; i++) {
                    v.set(pos.getX(i) + origin.x, pos.getY(i) + origin.y, pos.getZ(i) + origin.z).applyMatrix4(L);
                    pos.setXYZ(i, v.x - origin.x, v.y - origin.y, v.z - origin.z);
                    if (nrm) { v.set(nrm.getX(i), nrm.getY(i), nrm.getZ(i)).applyMatrix3(N).normalize(); nrm.setXYZ(i, v.x, v.y, v.z); }
                }
                touched = true;
            }
            if (touched) {
                pos.needsUpdate = true;
                if (nrm) nrm.needsUpdate = true;
                m.geometry.computeBoundingSphere();
                m.geometry.computeBoundingBox();
            }
        }
    }

    idBounds(id) {
        if (this._boundsCache[id]) return this._boundsCache[id];
        const THREE = this.THREE;
        const wrap = this.wrapOf(id);
        const n = this.node(id);
        const load = this.nodeLoad(wrap), cur = this.nodeWorld(wrap);
        let out = null;
        const grow = (x, y, z) => {
            if (!out) out = { minX: x, minY: y, minZ: z, maxX: x, maxY: y, maxZ: z };
            else { if (x < out.minX) out.minX = x; if (y < out.minY) out.minY = y; if (z < out.minZ) out.minZ = z;
                   if (x > out.maxX) out.maxX = x; if (y > out.maxY) out.maxY = y; if (z > out.maxZ) out.maxZ = z; }
        };
        const infos = this._rangeInfos(id);
        if (infos.length && load && cur) {
            const WD = new THREE.Matrix4().multiplyMatrices(cur, load.clone().invert());
            const v = new THREE.Vector3();
            const meshes = this.meshesOf(wrap);
            for (const m of meshes) {
                const pos = m.geometry.attributes.position;
                const ranges = m.geometry.userData.ffProps || [];
                for (const r of ranges) {
                    if (infos.indexOf(r.info) < 0) continue;
                    const step = Math.max(1, Math.floor(r.vcount / 400));
                    for (let i = r.vfirst; i < r.vfirst + r.vcount; i += step) {
                        v.set(pos.getX(i) + this.core.origin.x, pos.getY(i) + this.core.origin.y, pos.getZ(i) + this.core.origin.z).applyMatrix4(WD);
                        grow(v.x, v.y, v.z);
                    }
                }
            }
        }
        for (const it of this.instOf(id)) {
            const g = it.im.geometry;
            if (!g.boundingBox) g.computeBoundingBox();
            const bb = g.boundingBox;
            const mi = new THREE.Matrix4();
            it.im.getMatrixAt(it.index, mi);
            const v = new THREE.Vector3();
            for (let c = 0; c < 8; c++) {
                v.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(mi);
                grow(v.x + this.core.origin.x, v.y + this.core.origin.y, v.z + this.core.origin.z);
            }
        }
        if (!out && n) {
            const e = (n.cur || n.world).elements;
            out = { minX: e[12] - 1, minY: e[13], minZ: e[14] - 1, maxX: e[12] + 1, maxY: e[13] + 2, maxZ: e[14] + 1 };
        }
        this._boundsCache[id] = out;
        return out;
    }

    selectionBounds() {
        const nk = this.npcTarget();
        if (nk) {
            const npc = this.core.npcs.npcOf(nk);
            const p = npc.group.position;
            const r = Math.max(0.5, npc.radius || 0.5), h = Math.max(1.5, npc.height || 2);
            return { minX: -p.x - r, minY: p.y, minZ: p.z - r, maxX: -p.x + r, maxY: p.y + h, maxZ: p.z + r };
        }
        const ri = this.regionTarget();
        if (ri >= 0) {
            const d = this.core.regions.defs[ri];
            return { minX: d.c[0] - d.s[0] / 2, minY: d.c[1] - d.s[1] / 2, minZ: d.c[2] - d.s[2] / 2,
                     maxX: d.c[0] + d.s[0] / 2, maxY: d.c[1] + d.s[1] / 2, maxZ: d.c[2] + d.s[2] / 2 };
        }
        const wi = this.waterTarget();
        if (wi >= 0) return this.core.water.bounds(wi);
        let out = null;
        for (const id of this.selection) {
            const b = this.idBounds(id);
            if (!b) continue;
            if (!out) out = Object.assign({}, b);
            else { out.minX = Math.min(out.minX, b.minX); out.minY = Math.min(out.minY, b.minY); out.minZ = Math.min(out.minZ, b.minZ);
                   out.maxX = Math.max(out.maxX, b.maxX); out.maxY = Math.max(out.maxY, b.maxY); out.maxZ = Math.max(out.maxZ, b.maxZ); }
        }
        return out;
    }

    selectionRotation() {
        const q = new this.THREE.Quaternion();
        const nk = this.npcTarget();
        if (nk) return q.setFromAxisAngle(new this.THREE.Vector3(0, 1, 0), -this.core.npcs.npcOf(nk).group.rotation.y);
        const ri = this.regionTarget();
        if (ri >= 0) return q.copy(this.core.regions.boxes[ri].quaternion);
        const wi = this.waterTarget();
        if (wi >= 0) return q.copy(this.core.water.quaternion(wi));
        if (!this.selection.length) return q;
        const M = this.nodeWorld(this.selection[0]);
        if (!M) return q;
        const p = new this.THREE.Vector3(), s = new this.THREE.Vector3();
        M.decompose(p, q, s);
        return q;
    }

    topLevel(ids) {
        const set = {};
        for (const id of ids) set[id] = true;
        return ids.filter(id => {
            let p = id;
            for (;;) {
                const n = this.node(p);
                if (!n || !n.parent) return true;
                p = n.parent;
                if (set[p]) return false;
            }
        });
    }

    expandGroups(ids) {
        const out = ids.slice();
        for (const g of this.groups)
            if (g.some(id => ids.indexOf(id) >= 0))
                for (const id of g) if (out.indexOf(id) < 0) out.push(id);
        return out;
    }

    select(ids) {
        this.selection = this.expandGroups(ids.filter(id => this.node(id) && !this.deleted[id]));
        this._afterSelect();
    }

    toggleSelect(id) {
        const i = this.selection.indexOf(id);
        if (i >= 0) this.selection.splice(i, 1); else this.selection.push(id);
        this.selection = this.expandGroups(this.selection);
        this._afterSelect();
    }

    clearSelection() { this.selection = []; this._afterSelect(); }

    _afterSelect() {
        if (this.selection.length && this.core.water && this.core.water.selected >= 0) this.core.water.select(-1);
        this.core.gizmo.update();
        this.core.emit("onSelection", this.selectionInfo());
        if (this.selection.length === 1) {
            const id = this.selection[0];
            const fx = this.core.st && this.core.st.anim && this.core.st.anim.fx;
            const em = fx && fx.positions ? fx.positions(id).length : 0;
            this.core.emit("onStatus", id + ": " + this._rangeInfos(id).length + " mesh parts, " + this.instUnder(id).length + " instances, " + em + " emitters");
        }
    }

    selectionInfo() {
        return this.selection.map(id => ({ id: id, name: this.bestName(id), added: !!this.added[id] || isAdd(id), fx: !!(this.node(id) && this.node(id).fx),
                                           noShadow: !!this.noShadow[id], noCollision: !!this.noCollision[id],
                                           hidden: !!this.hidden[id], wrap: this.wrapOf(id) === id }));
    }

    trsOf(id) {
        const n = this.node(id);
        if (!n) return null;
        const THREE = this.THREE;
        const parent = n.parent ? this.nodeWorld(n.parent) : this.graph.rootWorld;
        const local = new THREE.Matrix4().multiplyMatrices(parent.clone().invert(), this.nodeWorld(id));
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        local.decompose(p, q, s);
        const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
        const R = 180 / Math.PI;
        return { pos: [p.x, p.y, p.z], rot: [e.x * R, e.y * R, e.z * R], scale: [s.x, s.y, s.z] };
    }

    setTrs(id, trs) {
        const n = this.node(id);
        if (!n) return;
        const THREE = this.THREE;
        const parent = n.parent ? this.nodeWorld(n.parent) : this.graph.rootWorld;
        const D = Math.PI / 180;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(trs.rot[0] * D, trs.rot[1] * D, trs.rot[2] * D, "YXZ"));
        const local = new THREE.Matrix4().compose(new THREE.Vector3(trs.pos[0], trs.pos[1], trs.pos[2]), q,
                                                  new THREE.Vector3(trs.scale[0], trs.scale[1], trs.scale[2]));
        const M = new THREE.Matrix4().multiplyMatrices(parent, local);
        const before = this.nodeWorld(id).clone();
        this.setNodeWorld(id, M);
        this.push({ trs: [{ id: id, M: before }] });
        this.core.markDirty();
        this._shadowAfterMove(id);
        this.core.gizmo.update();
        this.core.emit("onSelection", this.selectionInfo());
    }

    npcTarget() {
        const n = this.core.npcs;
        return n.active && n.selected && n.npcOf(n.selected) ? n.selected : null;
    }

    regionTarget() {
        const r = this.core.regions;
        return r.panelOpen && r.selected >= 0 && r.boxes[r.selected] ? r.selected : -1;
    }

    waterTarget() {
        const w = this.core.water;
        return w && w.panelOpen && w.selected >= 0 && w.defs[w.selected] ? w.selected : -1;
    }

    beginDrag() {
        const nk = this.npcTarget();
        if (nk) {
            const npc = this.core.npcs.npcOf(nk);
            this.npcDrag = { key: nk, pos: npc.group.position.clone(), yaw: npc.group.rotation.y };
            this.regionDrag = null;
            this.waterDrag = false;
            this.dragStart = [];
            return;
        }
        this.npcDrag = null;
        const wi = this.waterTarget();
        if (wi >= 0) {
            this.core.water.beginDrag(wi);
            this.waterDrag = true;
            this.regionDrag = null;
            this.dragStart = [];
            return;
        }
        this.waterDrag = false;
        const ri = this.regionTarget();
        if (ri >= 0) {
            const box = this.core.regions.boxes[ri];
            box.updateMatrix();
            this.regionDrag = { i: ri, M: box.matrix.clone() };
            this.dragStart = [];
            return;
        }
        this.regionDrag = null;
        const ids = this.topLevel(this.selection);
        this.dragStart = ids.map(id => ({ id: id, M: this.nodeWorld(id).clone(), b: this.idBounds(id) }));
        this.dragSelBounds = this.selection.map(id => ({ id: id, b: this.idBounds(id) }));
    }

    dragTo(D) {
        if (this.npcDrag) {
            const THREE = this.THREE;
            const g = new THREE.Vector3(-this.npcDrag.pos.x, this.npcDrag.pos.y, this.npcDrag.pos.z).applyMatrix4(D);
            const e = D.elements;
            const theta = Math.atan2(e[8], e[0]);
            const yaw = this.npcDrag.yaw - theta;
            const angle = Math.round(-yaw * 180 / Math.PI - 180);
            this.core.npcs.setPose(this.npcDrag.key, [g.x, g.y, g.z], angle, true);
            this.core.gizmo.group.position.copy(this.core.gizmo.pivot);
            return;
        }
        if (this.waterDrag) {
            this.core.water.dragTo(D);
            this.core.gizmo.group.position.copy(this.core.gizmo.pivot);
            return;
        }
        if (this.regionDrag) {
            const box = this.core.regions.boxes[this.regionDrag.i];
            const M = new this.THREE.Matrix4().multiplyMatrices(D, this.regionDrag.M);
            M.decompose(box.position, box.quaternion, box.scale);
            box.updateMatrix();
            return;
        }
        if (!this.dragStart) return;
        for (const s of this.dragStart) this.setNodeWorld(s.id, new this.THREE.Matrix4().multiplyMatrices(D, s.M));
        const v = new this.THREE.Vector3();
        for (const s of this.dragSelBounds || []) {
            const b = s.b;
            if (!b) continue;
            let o = null;
            for (let c = 0; c < 8; c++) {
                v.set(c & 1 ? b.maxX : b.minX, c & 2 ? b.maxY : b.minY, c & 4 ? b.maxZ : b.minZ).applyMatrix4(D);
                if (!o) o = { minX: v.x, minY: v.y, minZ: v.z, maxX: v.x, maxY: v.y, maxZ: v.z };
                else { if (v.x < o.minX) o.minX = v.x; if (v.y < o.minY) o.minY = v.y; if (v.z < o.minZ) o.minZ = v.z;
                       if (v.x > o.maxX) o.maxX = v.x; if (v.y > o.maxY) o.maxY = v.y; if (v.z > o.maxZ) o.maxZ = v.z; }
            }
            this._boundsCache[s.id] = o;
        }
        this.core.gizmo.group.position.copy(this.core.gizmo.pivot);
        this.core.emit("onTransform", null);
    }

    endDrag() {
        if (this.npcDrag) {
            const k = this.npcDrag.key;
            this.npcDrag = null;
            this.dragStart = null;
            const i = this.core.npcs.info(k);
            if (i) this.core.npcs.setPose(k, i.pos, i.angle);
            return;
        }
        if (this.waterDrag) {
            this.waterDrag = false;
            this.dragStart = null;
            this.core.water.endDrag();
            this.core.gizmo.update();
            return;
        }
        if (this.regionDrag) {
            const i = this.regionDrag.i;
            this.regionDrag = null;
            this.dragStart = null;
            this.core.regions.readBox(i);
            this.core.regions.writeBox(i);
            this.core.regions.push();
            this.core.markDirty();
            this.core.emit("onRegions", this.core.regions.list());
            return;
        }
        if (!this.dragStart) return;
        const step = { trs: [] };
        for (const s of this.dragStart) {
            const after = this.nodeWorld(s.id).clone();
            if (!s.M.equals(after)) step.trs.push({ id: s.id, M: s.M });
        }
        this.dragStart = null;
        for (const s of this.dragSelBounds || []) delete this._boundsCache[s.id];
        this.dragSelBounds = null;
        if (step.trs.length) {
            this.push(step);
            this.core.markDirty();
            for (const t of step.trs) this._shadowAfterMove(t.id);
        }
        this.core.gizmo.update();
        this.core.emit("onSelection", this.selectionInfo());
    }

    nudge(dx, dy, dz) {
        if (!this.selection.length) return;
        this.beginDrag();
        this.dragTo(new this.THREE.Matrix4().makeTranslation(dx, dy, dz));
        this.endDrag();
    }

    pushPull(amount) {
        const d = this.core.gizmo.viewDir().multiplyScalar(amount);
        this.nudge(d.x, d.y, d.z);
    }

    beginNudgeDrag(e) {
        if (!this.selection.length) return;
        this.nudging = true;
        this.nudgeX = e.clientX; this.nudgeY = e.clientY;
        this.beginDrag();
    }

    nudgeDrag(e) {
        const dx = (e.clientX - this.nudgeX) * 0.05, dy = -(e.clientY - this.nudgeY) * 0.05;
        const cam = this.core.world.camera;
        const right = new this.THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
        const up = new this.THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
        right.x = -right.x; up.x = -up.x;
        const d = right.multiplyScalar(dx).add(up.multiplyScalar(dy));
        this.dragTo(new this.THREE.Matrix4().makeTranslation(d.x, d.y, d.z));
    }

    endNudgeDrag() { this.nudging = false; this.endDrag(); }

    push(step) {
        this.undoStack.push(step);
        if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
        this.redoStack.length = 0;
    }

    applyStep(step) {
        const inv = { trs: [], active: [], groups: null };
        for (const t of step.trs || []) {
            const cur = this.nodeWorld(t.id);
            const was = cur ? cur.clone() : null;
            if (!was) continue;
            this.setNodeWorld(t.id, t.M.clone());
            inv.trs.push({ id: t.id, M: was });
            this._shadowAfterMove(t.id);
        }
        for (const a of step.active || []) {
            this.setActive(a.id, a.on);
            inv.active.push({ id: a.id, on: !a.on });
        }
        if (step.groups) { inv.groups = this.groups.map(g => g.slice()); this.groups = step.groups.map(g => g.slice()); }
        return inv;
    }

    undo() {
        const s = this.undoStack.pop();
        if (!s) return;
        this.redoStack.push(this.applyStep(s));
        this.selection = this.selection.filter(id => !this.deleted[id]);
        this._afterSelect();
        this.core.markDirty();
    }

    redo() {
        const s = this.redoStack.pop();
        if (!s) return;
        this.undoStack.push(this.applyStep(s));
        this.selection = this.selection.filter(id => !this.deleted[id]);
        this._afterSelect();
        this.core.markDirty();
    }

    setActive(id, on) {
        const wrap = this.wrapOf(id);
        if (on) delete this.deleted[id]; else this.deleted[id] = true;
        if (id === wrap) {
            for (const m of this.meshesOf(wrap)) m.visible = on && !this.core.propsHidden;
            for (const it of this.instOf(id)) {
                const mi = new this.THREE.Matrix4();
                it.im.getMatrixAt(it.index, mi);
                if (!on) { it.im.userData.ffSavedM = it.im.userData.ffSavedM || {}; it.im.userData.ffSavedM[it.index] = mi.clone(); it.im.setMatrixAt(it.index, new this.THREE.Matrix4().makeScale(0, 0, 0)); }
                else if (it.im.userData.ffSavedM && it.im.userData.ffSavedM[it.index]) it.im.setMatrixAt(it.index, it.im.userData.ffSavedM[it.index]);
                it.im.instanceMatrix.needsUpdate = true;
            }
        } else {
            const n = this.node(id);
            if (!n) return;
            const cur = this.nodeWorld(id);
            const THREE = this.THREE;
            if (!on) {
                n.hiddenM = cur.clone();
                const e = cur.elements;
                const collapsed = new THREE.Matrix4().makeTranslation(e[12], e[13], e[14]).multiply(new THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4));
                const delta = new THREE.Matrix4().multiplyMatrices(collapsed, cur.clone().invert());
                this.applyVisual(id, delta);
                n.collapsed = true;
            } else if (n.collapsed) {
                const delta = new THREE.Matrix4().multiplyMatrices(n.hiddenM, this._collapsedMatrix(n.hiddenM).invert());
                this.applyVisual(id, delta);
                n.collapsed = false;
            }
        }
        this._boundsCache = {};
    }

    _collapsedMatrix(M) {
        const e = M.elements;
        return new this.THREE.Matrix4().makeTranslation(e[12], e[13], e[14]).multiply(new this.THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4));
    }

    deleteSelected() {
        if (!this.selection.length) {
            const wi = this.waterTarget();
            if (wi >= 0) this.core.water.remove(wi);
            return;
        }
        const ids = this.topLevel(this.selection);
        const step = { active: [] };
        for (const id of ids) {
            if (this.core.regions.isRegionId(id)) { this.core.regions.deleteById(id); continue; }
            this._shadowBeforeDelete(id);
            this.setActive(id, false);
            step.active.push({ id: id, on: true });
        }
        if (step.active.length) { this.push(step); this.core.markDirty(); }
        this.selection = [];
        this._afterSelect();
        this.core.emit("onPropsChanged", null);
    }

    nextAddId() {
        for (;;) {
            const id = "add:" + this.addCounter++;
            if (!this.node(id)) return id;
        }
    }

    cloneSelected() {
        if (!this.selection.length) {
            const wi = this.waterTarget();
            if (wi >= 0) this.core.water.clone(wi);
            return;
        }
        const ids = this.topLevel(this.selection);
        const made = [];
        for (const id of ids) {
            if (this.core.regions.isRegionId(id)) { this.core.regions.cloneById(id); continue; }
            const nid = this.cloneNode(id, this.nodeWorld(id).clone());
            if (nid) made.push(nid);
        }
        if (!made.length) return;
        this.push({ active: made.map(id => ({ id: id, on: false })) });
        this.core.markDirty();
        this.select(made);
        this.core.emit("onPropsChanged", null);
    }

    copyOverrides(fromId, toId) {
        const src = this.materialOverrides[fromId];
        if (!src || !src.length) return false;
        this.materialOverrides[toId] = src.map(o => Object.assign({}, o));
        return true;
    }

    placeCustom(name, worldM, copyFrom) {
        const THREE = this.THREE;
        const nid = this.nextAddId();
        const local = new THREE.Matrix4().multiplyMatrices(this.graph.rootWorld.clone().invert(), worldM);
        const e = worldM.elements;
        const rootRef = { x: e[12], y: e[13], z: e[14], name: name, pad: -1, plat: -1, slide: -1, launch: -1, ring: -1, sib: -1, id: nid, added: true, custom: name };
        const n = this.graph.record(nid, "", 1, local, worldM.clone(), rootRef, null, null);
        n.added = true; n.rootOwner = true; n.custom = name;
        n.load = worldM.clone(); n.cur = worldM.clone();
        this.added[nid] = true;
        const spawned = this.core.custom.spawn(name, nid, worldM);
        if (copyFrom && this.copyOverrides(copyFrom, nid)) spawned.then(() => this.applyOverrides(nid));
        this._boundsCache = {};
        this.core.markDirty();
        return nid;
    }

    cloneNode(srcId, worldM, assetOverride) {
        const THREE = this.THREE;
        const src = this.node(srcId);
        if (src && src.custom) return this.placeCustom(src.custom, worldM, srcId);
        if (!src && !assetOverride) return null;
        const nid = this.nextAddId();
        const local = new THREE.Matrix4().multiplyMatrices(this.graph.rootWorld.clone().invert(), worldM);
        const e = worldM.elements;
        const rootRef = { x: e[12], y: e[13], z: e[14], name: src ? (src.root ? src.root.name : "") : (assetOverride || ""),
                          pad: -1, plat: -1, slide: -1, launch: -1, ring: -1, sib: -1, id: nid, added: true };
        let srcWrap = src ? this.wrapOf(srcId) : null;
        const srcNode = src ? this.node(srcWrap) : null;
        if (src && srcNode && srcNode.asset) { assetOverride = srcNode.asset; src.__viaAsset = true; }
        else if (src && srcNode && srcNode.root && srcNode.root.srcId && isAdd(srcWrap)) srcWrap = srcNode.root.srcId;
        if (assetOverride) rootRef.asset = assetOverride; else rootRef.srcId = srcWrap;
        const n = this.graph.record(nid, "", 1, local, worldM.clone(), rootRef, src ? src.goVal : null, null);
        n.added = true; n.rootOwner = true;
        if (assetOverride) n.asset = assetOverride;
        n.load = worldM.clone(); n.cur = worldM.clone();
        this.added[nid] = true;
        let spawnedAsset = null;
        if (assetOverride) {
            spawnedAsset = this.core.palette.spawnAsset(nid, assetOverride, worldM);
        } else {
            const srcLoad = this.nodeLoad(srcWrap), srcCur = this.nodeWorld(srcWrap);
            const origin = this.core.origin;
            const WD = new THREE.Matrix4().multiplyMatrices(worldM, srcCur.clone().invert()).multiply(new THREE.Matrix4().multiplyMatrices(srcCur, srcLoad.clone().invert()));
            const T = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z);
            for (const m of this.meshesOf(srcWrap)) {
                const c = new THREE.Mesh(m.geometry, m.material);
                c.userData.ffKind = "prop";
                c.userData.ffWrap = nid;
                c.userData.ffCloneOf = srcWrap;
                if (m.userData.ffOrigMat) c.userData.ffOrigMat = m.userData.ffOrigMat;
                c.renderOrder = m.renderOrder;
                c.matrixAutoUpdate = false;
                c.matrix.copy(new THREE.Matrix4().multiplyMatrices(WD, T));
                c.matrixWorldNeedsUpdate = true;
                c.visible = !this.core.propsHidden;
                this.core.st.group.add(c);
                this.registerMesh(nid, c);
            }
            for (const it of this.instOf(srcWrap)) this.core.palette.cloneInstance(nid, it, worldM);
            n.load = srcLoad.clone();
            n.cur = worldM.clone();
            n.cloneLoadFix = true;
        }
        if (src && this.copyOverrides(srcWrap || srcId, nid) && spawnedAsset) spawnedAsset.then(() => this.applyOverrides(nid));
        this.core.markDirty();
        this._shadowAfterMove(nid);
        return nid;
    }

    frameSelection() {
        const b = this.selectionBounds();
        if (!b) return;
        const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2, cz = (b.minZ + b.maxZ) / 2;
        const r = Math.max(2, Math.hypot(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ) * 0.5);
        this.core.flyTo(cx, cy, cz, r * 2.2 + 4);
    }

    setFlag(id, flag, on) {
        const table = flag === "shadow" ? this.noShadow : flag === "collision" ? this.noCollision : this.hidden;
        if (on) delete table[id]; else table[id] = true;
        if (flag === "shadow") {
            if (!on) this.core.terrain.lightmap.healId(id); else this.core.terrain.lightmap.paintId(id);
        }
        this.core.markDirty();
        this.core.emit("onSelection", this.selectionInfo());
    }

    groupSelection() {
        if (this.selection.length < 2) return;
        const ids = this.selection.slice();
        const before = this.groups.map(g => g.slice());
        this.groups = this.groups.filter(g => !g.some(id => ids.indexOf(id) >= 0));
        this.groups.push(ids);
        this.push({ groups: before });
        this.core.markDirty();
        this.core.emit("onSelection", this.selectionInfo());
    }

    ungroupSelection() {
        const ids = this.selection;
        const before = this.groups.map(g => g.slice());
        this.groups = this.groups.filter(g => !g.some(id => ids.indexOf(id) >= 0));
        this.push({ groups: before });
        this.core.markDirty();
        this.core.emit("onSelection", this.selectionInfo());
    }

    groupOf(id) {
        for (const g of this.groups) if (g.indexOf(id) >= 0) return g;
        return null;
    }

    setShadowsOn(on) { this.core.terrain.lightmap.setEnabled(on); }

    _shadowAfterMove(id) {
        if (!this.shadowsOn || this.noShadow[id]) return;
        const lm = this.core.terrain.lightmap;
        const n = this.node(id);
        if (n && n.added && !lm.hasPos(id)) {
            if (n.root && n.root.srcId && !n.asset) lm.markPos(id); else lm.paintId(id);
        } else lm.moveId(id);
    }

    _shadowBeforeDelete(id) {
        this.core.terrain.lightmap.healId(id);
    }

    materialsOf(id) {
        const wrap = this.wrapOf(id);
        const mats = [];
        const seen = new Set();
        const push = m => {
            const list = Array.isArray(m) ? m : [m];
            for (const mat of list) {
                if (!mat || seen.has(mat)) continue;
                seen.add(mat);
                const texs = [];
                const tseen = new Set();
                const addTex = (slot, t) => {
                    if (!t || !t.isTexture || tseen.has(t)) return;
                    tseen.add(t);
                    texs.push({ slot: slot, name: t.name || (t.userData && t.userData.ffName) || "", width: t.image ? t.image.width : 0, height: t.image ? t.image.height : 0,
                                format: t.userData ? t.userData.ffFormat : undefined, bundle: t.userData ? t.userData.ffBundle || "" : "", tex: t });
                };
                if (mat.map) addTex("map", mat.map);
                if (mat.uniforms) for (const k in mat.uniforms) { const v = mat.uniforms[k] && mat.uniforms[k].value; if (v && v.isTexture && !(v.image && v.image.width === 1 && v.image.height === 1)) addTex(k, v); }
                const isWater = !!(mat.userData && mat.userData.ffShader === "ffWater");
                mats.push({ name: mat.name || "", shader: (mat.userData && mat.userData.ffShader) || mat.type, bundle: (mat.userData && mat.userData.ffBundle) || "",
                            transparent: !!mat.transparent, side: mat.side, textures: texs,
                            water: isWater ? this.core.E.FFMap.Water.params(mat) : null });
            }
        };
        for (const m of this.meshesOf(wrap)) push(m.material);
        for (const it of this.instOf(id)) push(it.im.material);
        for (const it of this.instUnder(id + "/")) push(it.im.material);
        return mats;
    }

    async setOverride(id, matName, patchObj) {
        const list = this.materialOverrides[id] || (this.materialOverrides[id] = []);
        let o = list.find(x => x.mat === matName);
        if (!o) { o = { mat: matName }; list.push(o); }
        if (patchObj === null) {
            const i = list.indexOf(o);
            list.splice(i, 1);
            if (!list.length) delete this.materialOverrides[id];
        } else {
            for (const k in patchObj) {
                if (patchObj[k] === undefined) delete o[k]; else o[k] = patchObj[k];
            }
        }
        await this.applyOverrides(id);
        this.core.markDirty();
        this.core.emit("onSelection", this.selectionInfo());
    }

    async applyOverrides(id) {
        const OC = this.core.E.FFMap.OverlayCustom;
        const base = this.core.custom ? this.core.custom.base : "/game/";
        const list = this.materialOverrides[id] || [];
        const wrap = this.wrapOf(id);
        const targets = [];
        for (const m of this.meshesOf(wrap)) targets.push(m);
        for (const it of this.instUnder(id)) if (targets.indexOf(it.im) < 0) targets.push(it.im);
        for (const obj of targets) {
            const orig = obj.userData.ffOrigMat || obj.material;
            if (!obj.userData.ffOrigMat) obj.userData.ffOrigMat = orig;
            const o = list.find(x => x.mat === orig.name);
            const prev = obj.material;
            if (!o) obj.material = orig;
            else obj.material = await OC.applyOverride(base, orig, o);
            if (prev !== orig && prev !== obj.material && prev && prev.userData && prev.userData.ffWaterClone) prev.dispose();
        }
        delete this._names[id];
    }

    listProps(filter) {
        const out = [];
        const g = this.graph;
        if (!g) return out;
        for (const n of g.list) {
            if (n.depth !== 2 && !(n.added && n.depth === 1) && !n.fx) continue;
            if (n.removed && !n.added) continue;
            if (this.deleted[n.path]) continue;
            const id = n.path;
            const name = this.bestName(id);
            const fx = !!n.fx || /effectscripts/i.test(n.asset || "");
            const hasMesh = this.meshesOf(id).length > 0 || this.instOf(id).length > 0;
            if (!hasMesh && !fx) continue;
            if (filter === "props" && fx) continue;
            if (filter === "fx" && !fx) continue;
            const e = (n.cur || n.world).elements;
            out.push({ id: id, name: name, fx: fx, x: e[12], y: e[13], z: e[14], added: !!n.added });
        }
        return out;
    }

    sightFilter(list, range, cone) {
        const cam = this.core.world.camera;
        const out = [];
        const THREE = this.THREE;
        for (const p of list) {
            const v = new THREE.Vector3(-p.x, p.y, p.z);
            const d = v.distanceTo(cam.position);
            if (d > range) continue;
            const s = v.project(cam);
            if (s.z < -1 || s.z > 1) continue;
            const lim = cone / 100;
            if (Math.abs(s.x) > lim || Math.abs(s.y) > lim) continue;
            out.push(p);
        }
        return out;
    }

    dumpSelected() {
        for (const id of this.selection) console.log(id, this.trsOf(id), this.node(id));
    }

    frame() {
        const core = this.core;
        if (!this.boxHelper) {
            const THREE = this.THREE;
            const g = new THREE.BufferGeometry();
            g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
            const m = new THREE.LineBasicMaterial({ color: 0xffd21a, depthTest: false, fog: false, transparent: true });
            this.boxHelper = new THREE.LineSegments(g, m);
            this.boxHelper.renderOrder = 9998;
            this.boxHelper.frustumCulled = false;
            core.edGroup.add(this.boxHelper);
        }
        const b = this.selection.length || this.waterTarget() >= 0 ? this.selectionBounds() : null;
        if (!b) { this.boxHelper.visible = false; return; }
        this.boxHelper.visible = true;
        const p = this.boxHelper.geometry.attributes.position;
        const X = [b.minX, b.maxX], Y = [b.minY, b.maxY], Z = [b.minZ, b.maxZ];
        const edges = [[0,0,0,1,0,0],[0,1,0,1,1,0],[0,0,1,1,0,1],[0,1,1,1,1,1],[0,0,0,0,1,0],[1,0,0,1,1,0],[0,0,1,0,1,1],[1,0,1,1,1,1],[0,0,0,0,0,1],[1,0,0,1,0,1],[0,1,0,0,1,1],[1,1,0,1,1,1]];
        let i = 0;
        for (const e of edges) {
            p.setXYZ(i++, X[e[0]], Y[e[1]], Z[e[2]]);
            p.setXYZ(i++, X[e[3]], Y[e[4]], Z[e[5]]);
        }
        p.needsUpdate = true;
    }
}

export { topTwo, isAdd };
