const DEG = Math.PI / 180;

const TEMPLATE_LOOK = {
    water: { horizon: [0.172, 0.463, 0.435, 1], foam: [0.84, 0.84, 0.84], scale: 0.0108, speed: [-10, -19, 26, -7] },
    poison: { horizon: [0.449, 0.639, 0, 1], foam: [0.84, 0.84, 0.84], scale: 0.0137, speed: [-5, -19, 16, -7] }
};

export class WaterTool {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.reset();
    }

    get WP() { return this.core.E.FFMap.WaterPlanes; }

    reset() {
        this.defs = [];
        this.meshes = [];
        this.selected = -1;
        this.panelOpen = false;
        this.drag = null;
    }

    seed(list) {
        this.reset();
        const st = this.core.st;
        const found = {};
        if (st && st.group) st.group.traverse(o => { if (o.isMesh && o.userData.ffWaterId) found[o.userData.ffWaterId] = o; });
        const defs = this.WP.defs({ water: Array.isArray(list) ? list : [] });
        for (const d of defs) {
            const i = this.defs.length;
            this.defs.push(d);
            this.meshes.push(found[d.id] || null);
            if (found[d.id]) this.tag(found[d.id], i);
            else this.rebuild(i);
        }
    }

    tag(mesh, i) {
        mesh.userData.ffEditor = { water: i };
        mesh.userData.ffWaterTpl = this.tplKey(this.defs[i]);
    }

    tplKey(def) { return def.kind + "|" + (def.mat || ""); }

    isWaterId(id) { return typeof id === "string" && id.indexOf("water:") === 0; }

    nextId() {
        for (let n = 0; ; n++) {
            const id = "water:" + n;
            if (!this.defs.some(d => d.id === id)) return id;
        }
    }

    list() {
        return this.defs.map((d, i) => ({ id: d.id, name: d.name || d.id, kind: d.kind, c: d.c, s: d.s, r: d.r, look: d.look,
                                          selected: i === this.selected, built: !!this.meshes[i] }));
    }

    existing() {
        const st = this.core.st;
        const out = [];
        if (!st || !st.group) return out;
        const byWrap = {};
        st.group.traverse(o => {
            if (!o.isMesh || o.userData.ffWaterId || !o.material || !o.material.userData || o.material.userData.ffShader !== "ffWater") return;
            const wrap = o.userData.ffWrap || "";
            if (!wrap) return;
            let e = byWrap[wrap];
            if (!e) {
                const bn = this.core.edit.bestName(wrap);
                e = { id: wrap, name: bn === wrap ? o.material.name + " " + wrap : bn, mat: o.material.name, kind: /poison/i.test(o.material.name) ? "poison" : "water",
                      verts: 0, recoloured: !!(o.material.userData.ffOverride), minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
                byWrap[wrap] = e;
                out.push(e);
            }
            const g = o.geometry;
            e.verts += g.getAttribute("position").count;
            for (const r of g.userData.ffProps || []) {
                const inf = r.info;
                if (!inf || inf.minX === Infinity) continue;
                e.minX = Math.min(e.minX, inf.minX); e.minY = Math.min(e.minY, inf.minY); e.minZ = Math.min(e.minZ, inf.minZ);
                e.maxX = Math.max(e.maxX, inf.maxX); e.maxY = Math.max(e.maxY, inf.maxY); e.maxZ = Math.max(e.maxZ, inf.maxZ);
            }
        });
        for (const e of out) {
            e.selected = this.core.edit.selection.indexOf(e.id) >= 0;
            e.size = e.minX === Infinity ? null : [Math.round(e.maxX - e.minX), Math.round(e.maxZ - e.minZ)];
            e.level = e.maxY === -Infinity ? null : e.maxY;
        }
        out.sort((a, b) => a.name.localeCompare(b.name));
        return out;
    }

    selectExisting(id) {
        this.select(-1);
        this.core.edit.select([id]);
    }

    flyToExisting(e) {
        if (!e || e.minX === Infinity) return;
        this.core.flyTo((e.minX + e.maxX) / 2, e.maxY, (e.minZ + e.maxZ) / 2, Math.max(20, Math.min(200, Math.max(e.maxX - e.minX, e.maxZ - e.minZ) * 0.6)));
    }

    baseLook(i) {
        const mesh = this.meshes[i];
        const base = mesh && mesh.userData.ffWaterBase;
        const p = base ? this.core.E.FFMap.Water.params(base) : null;
        const d = this.defs[i];
        const t = p || TEMPLATE_LOOK[d ? d.kind : "water"] || TEMPLATE_LOOK.water;
        return { horizon: t.horizon.slice(), foam: t.foam.slice(), scale: t.scale, speed: t.speed.slice() };
    }

    setPanelOpen(on) {
        this.panelOpen = !!on;
        if (!on) this.select(-1);
    }

    select(i) {
        this.selected = i;
        this.core.emit("onWater", this.list());
    }

    groundAt(x, z) { return this.core.terrain.groundAt(x, z); }

    addAtCamera() {
        const cam = this.core.gameCam();
        const d = this.core.gizmo.viewDir();
        const x = cam.x + d.x * 40, z = cam.z + d.z * 40;
        const g = this.groundAt(x, z);
        const y = g === null ? cam.y - 10 : g + 1.5;
        const def = this.WP.normalize({ id: this.nextId(), name: "water " + (this.defs.length + 1), c: [x, y, z], s: [64, 64], r: 0, kind: "water" }, this.defs.length);
        this.defs.push(def);
        this.meshes.push(null);
        const i = this.defs.length - 1;
        this.select(i);
        this.core.markDirty();
        this.rebuild(i);
        return i;
    }

    baseMatrix() {
        const o = this.core.origin;
        return new this.THREE.Matrix4().makeTranslation(o ? o.x : 0, o ? o.y : 0, o ? o.z : 0);
    }

    async rebuild(i) {
        const def = this.defs[i];
        const st = this.core.st;
        if (!def || !st || !st.group) return;
        def._gen = (def._gen || 0) + 1;
        const my = def._gen;
        const probe = (x, z) => this.groundAt(x, z);
        let mesh = this.meshes[i];
        if (mesh && mesh.userData.ffWaterTpl !== this.tplKey(def)) { this.dropMesh(mesh); mesh = null; this.meshes[i] = null; }
        if (mesh) {
            this.WP.rebuild(mesh, def, this.core.origin, probe);
            mesh.matrix.copy(this.baseMatrix());
            this.WP.applyLook(mesh, def);
            this.tag(mesh, i);
            return;
        }
        const built = await this.WP.build(def, { origin: this.core.origin, groundAt: probe });
        if (my !== def._gen || this.defs[i] !== def) { if (built) this.dropMesh(built); return; }
        if (!built) { this.core.emit("onStatus", "no water material for " + def.id); return; }
        st.group.add(built);
        this.meshes[i] = built;
        this.tag(built, i);
        this.core.emit("onWater", this.list());
    }

    dropMesh(mesh) {
        if (mesh.parent) mesh.parent.remove(mesh);
        if (mesh.geometry) mesh.geometry.dispose();
        const m = mesh.material;
        if (m && m.userData && m.userData.ffWaterClone) m.dispose();
    }

    update(i, patch, quiet) {
        const d = this.defs[i];
        if (!d) return;
        const raw = { id: d.id, name: d.name, c: d.c, s: d.s, r: d.r, kind: d.kind, mat: d.mat };
        if (d.look) Object.assign(raw, d.look);
        Object.assign(raw, patch);
        if (patch.look !== undefined) {
            delete raw.horizon; delete raw.foam; delete raw.scale; delete raw.speed;
            if (patch.look) Object.assign(raw, patch.look);
            delete raw.look;
        }
        const nd = this.WP.normalize(raw, i);
        if (!nd) return;
        nd._gen = d._gen;
        this.defs[i] = nd;
        this.rebuild(i);
        this.core.markDirty();
        if (!quiet) this.core.emit("onWater", this.list());
    }

    setLook(i, look) { this.update(i, { look: look }, true); }

    centerAtCamera(i) {
        const cam = this.core.gameCam();
        this.update(i, { c: [cam.x, cam.y, cam.z] });
    }

    levelToGround(i, lift) {
        const d = this.defs[i];
        if (!d) return;
        const g = this.groundAt(d.c[0], d.c[2]);
        if (g === null) return;
        this.update(i, { c: [d.c[0], g + (lift === undefined ? 1.5 : lift), d.c[2]] });
    }

    remove(i) {
        const d = this.defs[i];
        if (!d) return;
        const mesh = this.meshes[i];
        if (mesh) this.dropMesh(mesh);
        this.defs.splice(i, 1);
        this.meshes.splice(i, 1);
        for (let k = 0; k < this.meshes.length; k++) if (this.meshes[k]) this.tag(this.meshes[k], k);
        this.select(-1);
        this.core.markDirty();
    }

    clone(i) {
        const d = this.defs[i];
        if (!d) return -1;
        const raw = { id: this.nextId(), name: d.name + " copy", c: [d.c[0] + 5, d.c[1], d.c[2] + 5], s: d.s.slice(), r: d.r, kind: d.kind, mat: d.mat };
        if (d.look) Object.assign(raw, d.look);
        const nd = this.WP.normalize(raw, this.defs.length);
        this.defs.push(nd);
        this.meshes.push(null);
        const n = this.defs.length - 1;
        this.select(n);
        this.core.markDirty();
        this.rebuild(n);
        return n;
    }

    flyTo(i) {
        const d = this.defs[i];
        if (d) this.core.flyTo(d.c[0], d.c[1], d.c[2], Math.max(d.s[0], d.s[1]) * 0.8);
    }

    bounds(i) {
        const d = this.defs[i];
        if (!d) return null;
        const M = this.WP.matrix(d);
        const v = new this.THREE.Vector3();
        let out = null;
        for (let k = 0; k < 4; k++) {
            v.set(k & 1 ? d.s[0] / 2 : -d.s[0] / 2, 0, k & 2 ? d.s[1] / 2 : -d.s[1] / 2).applyMatrix4(M);
            if (!out) out = { minX: v.x, minY: v.y - 0.5, minZ: v.z, maxX: v.x, maxY: v.y + 0.5, maxZ: v.z };
            else {
                out.minX = Math.min(out.minX, v.x); out.maxX = Math.max(out.maxX, v.x);
                out.minZ = Math.min(out.minZ, v.z); out.maxZ = Math.max(out.maxZ, v.z);
            }
        }
        return out;
    }

    quaternion(i) {
        const d = this.defs[i];
        return new this.THREE.Quaternion().setFromRotationMatrix(this.WP.matrix(d));
    }

    beginDrag(i) {
        const d = this.defs[i];
        if (!d) return;
        const M = this.WP.matrix(d);
        this.drag = { i: i, M: M, Minv: M.clone().invert(), s: d.s.slice() };
    }

    dragTo(D) {
        const dr = this.drag;
        if (!dr) return;
        const THREE = this.THREE;
        const d = this.defs[dr.i];
        const M2 = new THREE.Matrix4().multiplyMatrices(D, dr.M);
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        M2.decompose(p, q, s);
        const e = new THREE.Euler().setFromQuaternion(q, "YXZ");
        d.c = [p.x, p.y, p.z];
        d.r = e.y / DEG;
        const size = v => Math.max(2, Math.min(2048, v));
        d.s = [size(dr.s[0] * Math.abs(s.x)), size(dr.s[1] * Math.abs(s.z))];
        const mesh = this.meshes[dr.i];
        if (!mesh) return;
        const flat = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(0, e.y, 0, "YXZ")),
                                                new THREE.Vector3(Math.max(0.01, Math.abs(s.x)), 1, Math.max(0.01, Math.abs(s.z))));
        const delta = flat.multiply(dr.Minv);
        mesh.matrix.multiplyMatrices(delta, this.baseMatrix());
    }

    endDrag() {
        const dr = this.drag;
        this.drag = null;
        if (!dr) return;
        this.rebuild(dr.i);
        this.core.markDirty();
        this.core.emit("onWater", this.list());
    }

    pick(e) {
        const hit = this.core.picker.cast(e, { editor: true, propsOnly: true, all: true });
        const d = this.core.picker.describe(hit);
        if (!d || d.kind !== "editor" || !d.tag || d.tag.water === undefined) return false;
        const i = d.tag.water;
        if (!this.defs[i]) return false;
        const dong = this.core.dongOf(d.obj);
        if (dong && dong !== this.core.prefix) {
            const sess = this.core.sessionFor(dong);
            if (!sess) return false;
            this.core.activate(sess);
            this.core.water.select(i);
            this.core.edit.selection = [];
            this.core.emit("onSelection", []);
            return true;
        }
        this.select(i);
        this.core.edit.selection = [];
        this.core.emit("onSelection", []);
        return true;
    }

    encode() {
        if (!this.defs.length) return null;
        return JSON.stringify(this.WP.encode(this.defs));
    }

    frame() {}
}

export { TEMPLATE_LOOK };
