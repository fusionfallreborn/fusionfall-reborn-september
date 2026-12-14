import { rawSection } from "./doc.js";

const HEIGHT_MAX = 32766;
const TILES = 4;
const GRID = 512;
const TOOLS = ["sculpt", "paint", "curb", "grass", "heal"];
const SCULPT = ["raise", "lower", "smooth", "flatten"];
const UNDO_MAX = 16;

function friendly(name) {
    const n = (name || "").toLowerCase();
    if (n.indexOf("tile_road") >= 0) return "Road";
    if (n.indexOf("tile_block") >= 0) return "Sidewalk";
    if (n.indexOf("tile_grass") >= 0) return "Grass";
    if (n.indexOf("surface_0") >= 0) return "Asphalt";
    return name || "?";
}

class LightmapAdapter {
    constructor(core) { this.core = core; this.enabled = true; this.lastPos = {}; this.lastBox = {}; }
    k(id) { return this.core.prefix + "|" + id; }
    hasPos(id) { return !!this.lastPos[this.k(id)]; }
    api() { return this.core.E.FFMap.LightmapShadows || null; }
    desc(id) {
        const a = this.api();
        if (!a || !this.core.st) return null;
        const ed = this.core.edit;
        const wrap = ed.wrapOf(id);
        const wn = ed.node(wrap);
        const base = wn && wn.root && wn.root.srcId && !wn.asset && !ed.instOf(wrap).length ? wn.root.srcId : id;
        let d = null;
        try { d = a.descriptorFor(this.core.st, base); } catch (e) { return null; }
        if (!d) return null;
        d.id = id;
        const load = ed.nodeLoad(wrap), cur = ed.nodeWorld(wrap);
        if (!load || !cur || load.equals(cur) || ed.instOf(id).length) { const e0 = ed.nodeWorld(id).elements; d.x = e0[12]; d.y = e0[13]; d.z = e0[14]; return d; }
        const THREE = this.core.THREE;
        const WD = new THREE.Matrix4().multiplyMatrices(cur, load.clone().invert());
        const v = new THREE.Vector3();
        let o = null;
        for (const m of d.meshes || []) {
            const pos = m.pos;
            for (let i = 0; i + 2 < pos.length; i += 3) {
                v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(WD);
                pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z;
                if (!o) o = { minX: v.x, minY: v.y, minZ: v.z, maxX: v.x, maxY: v.y, maxZ: v.z };
                else { if (v.x < o.minX) o.minX = v.x; if (v.y < o.minY) o.minY = v.y; if (v.z < o.minZ) o.minZ = v.z;
                       if (v.x > o.maxX) o.maxX = v.x; if (v.y > o.maxY) o.maxY = v.y; if (v.z > o.maxZ) o.maxZ = v.z; }
            }
        }
        if (o) d.aabb = o;
        const e = ed.nodeWorld(id).elements;
        d.x = e[12]; d.y = e[13]; d.z = e[14];
        return d;
    }
    recFor(desc) {
        const a = this.api();
        const ts = this.core.st ? this.core.st.terrains : [];
        if (!ts || !ts.length) return null;
        try { return a.terrainFor(ts, desc) || ts[0]; } catch (e) { return ts[0]; }
    }
    setEnabled(on) { this.enabled = !!on; }
    flat(id, d) {
        const n = this.core.edit.node(id);
        if (n && n.fx) return true;
        const b = d && d.aabb;
        if (!b) return false;
        const h = b.maxY - b.minY;
        return h < 0.6 || h < Math.max(b.maxX - b.minX, b.maxZ - b.minZ) * 0.08;
    }
    restoreLast(id, rec) {
        const a = this.api();
        const lb = this.lastBox[this.k(id)];
        if (!a || !lb || !a.restoreRect) return null;
        const pad = (lb.maxY - lb.minY) * 0.6 + 1.5;
        const r = { minX: lb.minX - pad, maxX: lb.maxX + pad, minZ: lb.minZ - pad, maxZ: lb.maxZ + pad, minY: lb.minY, maxY: lb.maxY };
        a.restoreRect(rec, r.minX, r.minZ, r.maxX, r.maxZ);
        delete this.lastBox[this.k(id)];
        return r;
    }
    suppressed(id) {
        const ed = this.core.edit;
        let p = id;
        while (p) {
            if (ed.noShadow[p]) return true;
            const n = ed.node(p);
            p = n ? n.parent : null;
        }
        return false;
    }
    oldPos(id, desc) {
        const lp = this.lastPos[this.k(id)];
        if (lp) return lp;
        const n = this.core.edit.node(id);
        const M = n ? (n.load || n.world) : null;
        if (!M) return { x: desc.x, y: desc.y, z: desc.z };
        const e = M.elements;
        const cur = this.core.edit.nodeWorld(id).elements;
        return { x: desc.x - (cur[12] - e[12]), y: desc.y - (cur[13] - e[13]), z: desc.z - (cur[14] - e[14]) };
    }
    paintId(id) {
        const a = this.api();
        if (!a || !this.enabled || this.suppressed(id)) return;
        const d = this.desc(id);
        if (!d || this.flat(id, d)) return;
        const rec = this.recFor(d);
        if (rec) { a.paintShadow(rec, d); this.lastBox[this.k(id)] = Object.assign({}, d.aabb); }
        this.lastPos[this.k(id)] = { x: d.x, y: d.y, z: d.z };
    }
    markPos(id) {
        const e = this.core.edit.nodeWorld(id);
        if (e) this.lastPos[this.k(id)] = { x: e.elements[12], y: e.elements[13], z: e.elements[14] };
    }
    healId(id) {
        const a = this.api();
        if (!a) return;
        const d = this.desc(id);
        if (!d) return;
        const rec = this.recFor(d);
        if (!rec) return;
        if (a.restoreProp) a.restoreProp(rec, d); else a.healProp(rec, d);
        a.flush(rec);
        delete this.lastBox[this.k(id)];
        this.repaintNeighbours(id, d.aabb, rec);
    }
    repaintNeighbours(id, aabb, rec) {
        const a = this.api();
        if (!a || !aabb || !this.enabled) return;
        const ed = this.core.edit;
        const pad = 3;
        const ids = {};
        for (const k in ed.added) ids[k] = true;
        for (const k in ed.edited) ids[k] = true;
        let any = false;
        for (const other in ids) {
            if (other === id || ed.deleted[other] || this.suppressed(other)) continue;
            const n = ed.node(other);
            if (!n || n.removed) continue;
            const b = ed.idBounds(other);
            if (!b) continue;
            if (b.maxX < aabb.minX - pad || b.minX > aabb.maxX + pad || b.maxZ < aabb.minZ - pad || b.minZ > aabb.maxZ + pad) continue;
            const d = this.desc(other);
            if (!d || this.flat(other, d)) continue;
            a.paintProp ? a.paintProp(rec, d) : a.paintShadow(rec, d);
            any = true;
        }
        if (any) a.flush(rec);
    }
    moveId(id) {
        const a = this.api();
        if (!a) return;
        const d = this.desc(id);
        if (!d) return;
        const rec = this.recFor(d);
        if (!rec) return;
        const old = this.oldPos(id, d);
        const restored = this.restoreLast(id, rec);
        const skip = !this.enabled || this.suppressed(id) || this.flat(id, d);
        if (restored) {
            if (!skip) { a.paintShadow(rec, d); this.lastBox[this.k(id)] = Object.assign({}, d.aabb); } else a.flush(rec);
            this.lastPos[this.k(id)] = { x: d.x, y: d.y, z: d.z };
            this.repaintNeighbours(id, restored, rec);
            return;
        }
        if (skip) a.healPropAt(rec, d, old);
        else { a.moveShadow(rec, d, old); this.lastBox[this.k(id)] = Object.assign({}, d.aabb); }
        this.lastPos[this.k(id)] = { x: d.x, y: d.y, z: d.z };
        const ox = old.x - d.x, oy = old.y - d.y, oz = old.z - d.z;
        const ab = d.aabb;
        if (ab) this.repaintNeighbours(id, { minX: ab.minX + ox, maxX: ab.maxX + ox, minY: ab.minY + oy, maxY: ab.maxY + oy, minZ: ab.minZ + oz, maxZ: ab.maxZ + oz }, rec);
    }
    healAt(rec, lx, lz, radius, square, erase) {
        const a = this.api();
        if (a) a.healBrush(rec, this.core.terrain.lmMul, lx, lz, radius, !!square, !!erase);
    }
    flatten(rec, mask, w, h, mul) { const a = this.api(); if (a) a.flattenMask(rec, mask, w, h, mul); }
    repaintAll() { const a = this.api(); if (a && this.core.st) a.repaintAll(this.core.st); }
}

export class TerrainTool {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.lightmap = new LightmapAdapter(core);
        this.active = false;
        this.tool = "sculpt";
        this.sculpt = "raise";
        this.size = 3;
        this.power = 20;
        this.shape = "circle";
        this.layer = 0;
        this.curbLayer = -1;
        this.grassLayer = 0;
        this.lip = 0.6;
        this.gridPaint = false;
        this.gridCell = 4;
        this.lmBright = 1;
        this.autoLm = true;
        this.painting = false;
        this.invert = false;
        this.ring = null;
        this.hover = null;
        this.reset();
    }

    reset() {
        this.edited = {};
        this.painted = {};
        this.grassed = {};
        this.swaps = [];
        this.lmMask = null;
        this.lmW = 0;
        this.lmH = 0;
        this.lmMul = 1;
        this.undoStack = [];
        this.stroke = null;
        this.lastT = 0;
        this.perDong = {};
        this.dongKey = null;
    }

    keyOfPrefix(prefix) {
        const m = /^Map_(\d\d)_(\d\d)$/.exec(prefix || "");
        return m ? parseInt(m[1], 10) + "_" + parseInt(m[2], 10) : null;
    }

    prefixOfKey(key) {
        const p = (key || "").split("_");
        return this.core.E.FFMap.scenePrefix(parseInt(p[0], 10), parseInt(p[1], 10));
    }

    bindDong(prefix) {
        if (this.dongKey === prefix) return;
        if (this.dongKey)
            this.perDong[this.dongKey] = { swaps: this.swaps, lmMask: this.lmMask, lmW: this.lmW, lmH: this.lmH, lmMul: this.lmMul };
        this.dongKey = prefix;
        const p = this.perDong[prefix] || { swaps: [], lmMask: null, lmW: 0, lmH: 0, lmMul: 1 };
        this.swaps = p.swaps;
        this.lmMask = p.lmMask;
        this.lmW = p.lmW;
        this.lmH = p.lmH;
        this.lmMul = p.lmMul;
    }

    dongDirty(prefix) {
        const k = this.keyOfPrefix(prefix);
        return !!k && !!(this.edited[k] || this.painted[k] || this.grassed[k]);
    }

    dirtyDongs() {
        const out = [];
        const keys = new Set([...Object.keys(this.edited), ...Object.keys(this.painted), ...Object.keys(this.grassed)]);
        for (const k of keys) out.push(this.prefixOfKey(k));
        return out;
    }

    clearDirty() {
        this.edited = {};
        this.painted = {};
        this.grassed = {};
    }

    dropDong(prefix) {
        const k = this.keyOfPrefix(prefix);
        if (!k) return;
        delete this.edited[k];
        delete this.painted[k];
        delete this.grassed[k];
        delete this.perDong[prefix];
        if (this.dongKey === prefix) { this.dongKey = null; this.swaps = []; this.lmMask = null; this.lmW = 0; this.lmH = 0; this.lmMul = 1; }
    }

    resetDong(prefix) {
        this.dropDong(prefix);
        this.undoStack = [];
        this.stroke = null;
        this.bindDong(prefix);
    }

    seed(doc) {
        if (!doc) return;
        if (Array.isArray(doc.layerswap)) this.swaps = doc.layerswap.filter(p => Array.isArray(p) && p.length >= 2).map(p => [p[0] | 0, p[1] | 0]);
        if (doc.lmflat && typeof doc.lmflat.data === "string") {
            const FFO = this.core.E.FFMap.Overlay;
            const w = doc.lmflat.w | 0, h = doc.lmflat.h | 0;
            let raw = FFO.b64ToBytes(doc.lmflat.data);
            if (doc.lmflat.enc === "rle") raw = FFO.rleDecode(raw, w * h);
            if (raw.length >= w * h) { this.lmMask = raw; this.lmW = w; this.lmH = h; this.lmMul = typeof doc.lmflat.mul === "number" ? doc.lmflat.mul : 1; }
        }
    }

    setActive(on) {
        this.active = !!on;
        if (this.ring) this.ring.visible = false;
    }

    mainRec() {
        const st = this.core.st;
        return st && st.terrains && st.terrains.length ? st.terrains[0] : null;
    }

    recAt(gx, gz) {
        for (const st of this.core.map.dongs) {
            if (!st.group) continue;
            for (const r of st.terrains) {
                const ext = (r.w - 1) * r.scaleX;
                if (gx >= r.originX && gx <= r.originX + ext && gz >= r.originZ && gz <= r.originZ + ext) return r;
            }
        }
        return null;
    }

    groundAt(gx, gz) {
        const r = this.recAt(gx, gz);
        if (!r) return null;
        const lx = gx - r.originX, lz = gz - r.originZ;
        const fx = lx / r.scaleX, fz = lz / r.scaleZ;
        const x0 = Math.max(0, Math.min(r.w - 2, Math.floor(fx))), z0 = Math.max(0, Math.min(r.h - 2, Math.floor(fz)));
        const tx = fx - x0, tz = fz - z0;
        const h = (x, z) => r.heights[x * r.w + z] * r.scaleY / HEIGHT_MAX;
        const y = h(x0, z0) * (1 - tx) * (1 - tz) + h(x0 + 1, z0) * tx * (1 - tz) + h(x0, z0 + 1) * (1 - tx) * tz + h(x0 + 1, z0 + 1) * tx * tz;
        return r.originY + y;
    }

    layerThumb(rec, i) {
        if (!rec || !rec.splatTex || !rec.splatTex[i] || !rec.splatTex[i].tex) return null;
        if (!this._thumbs) this._thumbs = {};
        const tex = rec.splatTex[i].tex;
        const key = rec.x + "_" + rec.y + ":" + i + ":" + (tex.uuid || "");
        if (this._thumbs[key]) return this._thumbs[key];
        const img = tex.image;
        if (!img || !img.data || !img.width) return null;
        const S = 48;
        const c = document.createElement("canvas");
        c.width = S; c.height = S;
        const ctx = c.getContext("2d");
        const out = ctx.createImageData(S, S);
        const w = img.width, h = img.height, d = img.data;
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
            const sx = Math.floor(x / S * w), sy = Math.floor((1 - (y + 0.5) / S) * h);
            const si = (sy * w + sx) * 4, di = (y * S + x) * 4;
            out.data[di] = d[si]; out.data[di + 1] = d[si + 1]; out.data[di + 2] = d[si + 2]; out.data[di + 3] = 255;
        }
        ctx.putImageData(out, 0, 0);
        const url = c.toDataURL("image/png");
        this._thumbs[key] = url;
        return url;
    }

    state() {
        const rec = this.mainRec();
        const layers = rec && rec.splats ? rec.splats.map((s, i) => ({ index: i, name: friendly(s.name), raw: s.name, mode: s.mode, thumb: this.layerThumb(rec, i) })) : [];
        const db = rec && rec.td && rec.td.m_DetailDatabase;
        const protos = db ? (db.m_DetailPrototypes.Array || db.m_DetailPrototypes || []) : [];
        const grassLayers = [];
        for (let i = 0; i < protos.length; i++) grassLayers.push({ index: i, name: "Grass " + (i + 1) });
        return { active: this.active, tool: this.tool, sculpt: this.sculpt, size: this.size, power: this.power, shape: this.shape,
                 layer: this.layer, curbLayer: this.curbLayer, grassLayer: this.grassLayer, lip: this.lip, gridPaint: this.gridPaint, gridCell: this.gridCell,
                 lmBright: this.lmMul, autoLm: this.autoLm, layers: layers, grassLayers: grassLayers, tools: TOOLS, sculpts: SCULPT,
                 canUndo: this.undoStack.length > 0 };
    }

    set(patch) {
        if (patch.lmBright !== undefined) { this.lmMul = +patch.lmBright; delete patch.lmBright; }
        Object.assign(this, patch);
        this.size = Math.max(0.5, Math.min(80, this.size));
        this.power = Math.max(4, Math.min(200, this.power));
        this.core.emit("onTerrain", this.state());
    }

    key(c, e) {
        if (c === "BracketLeft") { this.set({ size: this.size - 1 }); return true; }
        if (c === "BracketRight") { this.set({ size: this.size + 1 }); return true; }
        if (c === "KeyT") { this.set({ tool: TOOLS[(TOOLS.indexOf(this.tool) + 1) % TOOLS.length] }); return true; }
        if (c === "KeyG" && this.tool === "paint") { this.set({ gridPaint: !this.gridPaint }); return true; }
        if (this.tool === "sculpt" && /^Digit[1-4]$/.test(c)) { this.set({ sculpt: SCULPT[parseInt(c.substring(5), 10) - 1] }); return true; }
        return false;
    }

    keyUp() {}

    hit(e) { return this.core.picker.terrainPoint(e); }

    down(e) {
        const h = this.hit(e);
        if (!h) return;
        this.painting = true;
        this.stroke = { snaps: {}, t0: performance.now() };
        this.lastT = performance.now();
        this.applyAt(h, 1 / 30);
    }

    move(e) {
        const h = this.hit(e);
        this.hover = h;
        if (!this.painting || !h) return;
        const now = performance.now();
        const dt = Math.min(0.1, (now - this.lastT) / 1000);
        this.lastT = now;
        if (dt > 0) this.applyAt(h, dt);
    }

    up() {
        if (!this.painting) return;
        this.painting = false;
        if (this.stroke && Object.keys(this.stroke.snaps).length) {
            this.undoStack.push(this.stroke);
            if (this.undoStack.length > UNDO_MAX) this.undoStack.shift();
            this.core.markDirty();
        }
        this.stroke = null;
        this.core.emit("onTerrain", this.state());
    }

    snap(rec) {
        const k = rec.x + "_" + rec.y;
        if (!this.stroke || this.stroke.snaps[k]) return;
        const s = { rec: rec, heights: rec.heights.slice(), alpha: (rec.alphaData || []).map(a => a ? a.slice() : null), detail: this.detailSnapshot(rec) };
        this.stroke.snaps[k] = s;
    }

    detailSnapshot(rec) {
        const db = rec.td && rec.td.m_DetailDatabase;
        if (!db) return null;
        const patches = db.m_Patches.Array || db.m_Patches || [];
        return patches.map(p => ({ li: Array.from(p.layerIndices.Array || p.layerIndices || []), no: Array.from(p.numberOfObjects.Array || p.numberOfObjects || []) }));
    }

    undo() {
        const s = this.undoStack.pop();
        if (!s) return;
        for (const k in s.snaps) {
            const sn = s.snaps[k], rec = sn.rec;
            rec.heights.set(sn.heights);
            this.refreshHeights(rec);
            for (let i = 0; i < sn.alpha.length; i++) if (sn.alpha[i] && rec.alphaData[i]) { rec.alphaData[i].set(sn.alpha[i]); rec.alphaTex[i].needsUpdate = true; }
            if (sn.detail) this.restoreDetail(rec, sn.detail);
        }
        this.core.emit("onTerrain", this.state());
    }

    restoreDetail(rec, snap) {
        const db = rec.td && rec.td.m_DetailDatabase;
        if (!db) return;
        const patches = db.m_Patches.Array || db.m_Patches || [];
        for (let i = 0; i < patches.length && i < snap.length; i++) { patches[i].layerIndices = snap[i].li.slice(); patches[i].numberOfObjects = snap[i].no.slice(); }
        this.rebuildGrass(rec);
    }

    brushDist(dx, dz) { return this.shape === "square" ? Math.max(Math.abs(dx), Math.abs(dz)) : Math.hypot(dx, dz); }

    cells(rec, p, radius, res, cb) {
        const lx = p.x - rec.originX, lz = p.z - rec.originZ;
        const ext = (rec.w - 1) * rec.scaleX;
        const cx = lx / ext * (res - 1), cz = lz / ext * (res - 1);
        const cr = radius / ext * (res - 1);
        const x0 = Math.max(0, Math.floor(cx - cr)), x1 = Math.min(res - 1, Math.ceil(cx + cr));
        const z0 = Math.max(0, Math.floor(cz - cr)), z1 = Math.min(res - 1, Math.ceil(cz + cr));
        for (let x = x0; x <= x1; x++)
            for (let z = z0; z <= z1; z++) {
                const d = this.brushDist(x - cx, z - cz);
                if (d > cr) continue;
                const f = cr > 0 ? 0.5 + 0.5 * Math.cos(Math.PI * d / cr) : 1;
                cb(x, z, f);
            }
    }

    terrainsNear(p) {
        const out = [];
        const r = this.size;
        const seen = new Set();
        for (const dx of [-r, 0, r]) for (const dz of [-r, 0, r]) {
            const rec = this.recAt(p.x + dx, p.z + dz);
            if (rec && !seen.has(rec)) { seen.add(rec); out.push(rec); }
        }
        return out;
    }

    applyAt(h, dt) {
        const p = h.point;
        const inv = this.core.shift;
        for (const rec of this.terrainsNear(p)) {
            if (this.tool === "sculpt") this.doSculpt(rec, p, dt, inv);
            else if (this.tool === "paint") this.doPaint(rec, p, dt, inv);
            else if (this.tool === "curb") this.doCurb(rec, p, dt, inv);
            else if (this.tool === "grass") this.doGrass(rec, p, inv);
            else if (this.tool === "heal") this.doHeal(rec, p, inv);
        }
    }

    doSculpt(rec, p, dt, inv) {
        this.snap(rec);
        const w = rec.w;
        let kind = this.sculpt;
        if (inv && kind === "raise") kind = "lower"; else if (inv && kind === "lower") kind = "raise";
        const amount = this.power * 0.02 * dt * HEIGHT_MAX / rec.scaleY;
        let flatTarget = 0;
        if (kind === "flatten") {
            const lx = p.x - rec.originX, lz = p.z - rec.originZ;
            const gx = Math.round(lx / rec.scaleX), gz = Math.round(lz / rec.scaleZ);
            flatTarget = rec.heights[Math.max(0, Math.min(w - 1, gx)) * w + Math.max(0, Math.min(rec.h - 1, gz))];
        }
        const src = kind === "smooth" ? rec.heights.slice() : null;
        this.cells(rec, p, this.size, w, (x, z, f) => {
            const i = x * w + z;
            let v = rec.heights[i];
            if (kind === "raise") v += amount * f;
            else if (kind === "lower") v -= amount * f;
            else if (kind === "flatten") v += (flatTarget - v) * Math.min(1, f * dt * this.power * 0.1);
            else {
                let s = 0, n = 0;
                for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
                    const xx = x + ox, zz = z + oz;
                    if (xx < 0 || zz < 0 || xx >= w || zz >= rec.h) continue;
                    s += src[xx * w + zz]; n++;
                }
                v += (s / n - v) * Math.min(1, f * dt * this.power * 0.1);
            }
            rec.heights[i] = Math.max(0, Math.min(HEIGHT_MAX, Math.round(v)));
        });
        this.edited[rec.x + "_" + rec.y] = rec;
        this.refreshHeights(rec);
        this.grassDirty = rec;
    }

    refreshHeights(rec) {
        const tiles = rec.tiles;
        if (!tiles) return;
        const w = rec.w, h = rec.h;
        const stepX = Math.ceil((h - 1) / TILES), stepZ = Math.ceil((w - 1) / TILES);
        let ti = 0;
        for (let tx = 0; tx < TILES; tx++) {
            const x0 = tx * stepX, x1 = Math.min(h - 1, x0 + stepX);
            if (x1 <= x0) continue;
            for (let tz = 0; tz < TILES; tz++) {
                const z0 = tz * stepZ, z1 = Math.min(w - 1, z0 + stepZ);
                if (z1 <= z0) continue;
                const t = tiles[ti++];
                if (!t) continue;
                const nx = x1 - x0 + 1, nz = z1 - z0 + 1;
                const pos = t.geo.attributes.position;
                for (let xi = 0; xi < nx; xi++)
                    for (let zi = 0; zi < nz; zi++) {
                        const vi = xi * nz + zi;
                        pos.setY(vi, rec.heights[(x0 + xi) * w + (z0 + zi)] * rec.scaleY / HEIGHT_MAX);
                    }
                pos.needsUpdate = true;
                t.geo.computeBoundingSphere();
                t.geo.computeBoundingBox();
            }
        }
    }

    doPaint(rec, p, dt, inv, full) {
        if (!rec.alphaData || !rec.alphaData.length) return;
        this.snap(rec);
        const res = rec.alphaRes[0];
        const L = rec.splats.length;
        const target = this.layer;
        const k = full ? 1 : Math.min(1, dt * this.power * 0.08);
        const cellW = this.gridPaint ? this.gridCell : 0;
        const ext = (rec.w - 1) * rec.scaleX;
        const paintCell = (x, z, f) => {
            const s = full ? (f > 0.3 ? 1 : f / 0.3) : k * f;
            for (let l = 0; l < L; l++) {
                const d = rec.alphaData[l >> 2];
                if (!d) continue;
                const i = (z * res + x) * 4 + (l & 3);
                const goal = (l === target && !inv) ? 255 : (inv && l === target ? 0 : 0);
                if (inv && l !== target) continue;
                d[i] = Math.round(d[i] + (goal - d[i]) * s);
            }
        };
        if (cellW > 0) {
            const lx = p.x - rec.originX, lz = p.z - rec.originZ;
            const gx0 = Math.floor(lx / cellW) * cellW, gz0 = Math.floor(lz / cellW) * cellW;
            const x0 = Math.floor(gx0 / ext * res), x1 = Math.min(res - 1, Math.floor((gx0 + cellW) / ext * res));
            const z0 = Math.floor(gz0 / ext * res), z1 = Math.min(res - 1, Math.floor((gz0 + cellW) / ext * res));
            for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) paintCell(x, z, 1 / Math.max(0.01, k));
            if (this.autoLm) this.markFlat(rec, gx0, gz0, cellW, inv);
        } else this.cells(rec, p, this.size, res, paintCell);
        for (let a = 0; a < rec.alphaTex.length; a++) if (rec.alphaTex[a]) rec.alphaTex[a].needsUpdate = true;
        this.painted[rec.x + "_" + rec.y] = rec;
    }

    markFlat(rec, gx0, gz0, cellW, erase) {
        if (rec !== this.mainRec()) return;
        const w = Math.round((rec.w - 1) * rec.scaleX);
        if (!this.lmMask) { this.lmMask = new Uint8Array(w * w); this.lmW = w; this.lmH = w; }
        for (let x = Math.floor(gx0); x < Math.floor(gx0 + cellW); x++)
            for (let z = Math.floor(gz0); z < Math.floor(gz0 + cellW); z++) {
                if (x < 0 || z < 0 || x >= w || z >= w) continue;
                this.lmMask[z * w + x] = erase ? 0 : 255;
            }
        this.lightmap.flatten(rec, this.lmMask, w, w, this.lmMul);
    }

    fixWeights(rec) {
        rec = rec || this.mainRec();
        if (!rec || !rec.alphaData) return;
        this.snap(rec);
        const res = rec.alphaRes[0], L = rec.splats.length;
        for (let z = 0; z < res; z++) for (let x = 0; x < res; x++) {
            let sum = 0;
            for (let l = 0; l < L; l++) { if (rec.splats[l].mode !== 0) continue; const d = rec.alphaData[l >> 2]; if (d) sum += d[(z * res + x) * 4 + (l & 3)]; }
            if (sum <= 0 || sum === 255) continue;
            for (let l = 0; l < L; l++) { if (rec.splats[l].mode !== 0) continue; const d = rec.alphaData[l >> 2]; if (d) { const i = (z * res + x) * 4 + (l & 3); d[i] = Math.round(d[i] * 255 / sum); } }
        }
        for (let a = 0; a < rec.alphaTex.length; a++) if (rec.alphaTex[a]) rec.alphaTex[a].needsUpdate = true;
        this.painted[rec.x + "_" + rec.y] = rec;
        this.core.markDirty();
    }

    swapLayers(a, b) {
        const rec = this.mainRec();
        if (!rec || a === b || a < 0 || b < 0 || a >= rec.splats.length || b >= rec.splats.length) return;
        this.snap(rec);
        const res = rec.alphaRes[0];
        const da = rec.alphaData[a >> 2], db = rec.alphaData[b >> 2];
        if (da && db) for (let i = 0; i < res * res; i++) {
            const ia = i * 4 + (a & 3), ib = i * 4 + (b & 3);
            const t = da[ia]; da[ia] = db[ib]; db[ib] = t;
        }
        const ta = rec.splats[a]; rec.splats[a] = rec.splats[b]; rec.splats[b] = ta;
        const sa = rec.splatTex[a]; rec.splatTex[a] = rec.splatTex[b]; rec.splatTex[b] = sa;
        this.swaps.push([a, b]);
        for (let k = 0; k < rec.alphaTex.length; k++) if (rec.alphaTex[k]) rec.alphaTex[k].needsUpdate = true;
        this.painted[rec.x + "_" + rec.y] = rec;
        this.core.markDirty();
        this.core.emit("onTerrain", this.state());
    }

    doCurb(rec, p, dt, inv) {
        let sidewalk = this.curbLayer;
        if (sidewalk < 0 && rec.splats) for (let i = 0; i < rec.splats.length; i++) if (/tile_block/i.test(rec.splats[i].name)) { sidewalk = i; break; }
        const saved = this.layer;
        if (sidewalk >= 0) { this.layer = sidewalk; this.doPaint(rec, p, dt, inv, true); this.layer = saved; }
        this.snap(rec);
        const w = rec.w;
        const base = this.stroke && this.stroke.snaps[rec.x + "_" + rec.y] ? this.stroke.snaps[rec.x + "_" + rec.y].heights : rec.heights;
        const lipUnits = (+this.lip || 0) * HEIGHT_MAX / rec.scaleY;
        let cnt = 0, maxD = 0;
        this.cells(rec, p, this.size, w, (x, z, f) => {
            const i = x * w + z;
            const k = f > 0.12 ? 1 : f / 0.12;
            const target = inv ? base[i] : base[i] + lipUnits * k;
            const v = inv ? Math.min(rec.heights[i], target) : Math.max(rec.heights[i], target);
            const nv = Math.max(0, Math.min(HEIGHT_MAX, Math.round(v)));
            maxD = Math.max(maxD, Math.abs(nv - base[i]));
            rec.heights[i] = nv;
            cnt++;
        });
        this.core.emit("onStatus", "curb " + (inv ? "removed" : "+" + (maxD * rec.scaleY / HEIGHT_MAX).toFixed(2) + "u") + " over " + cnt + " cells (" + (+this.lip).toFixed(2) + "u)");
        this.edited[rec.x + "_" + rec.y] = rec;
        this.refreshHeights(rec);
        this.grassDirty = rec;
    }

    doGrass(rec, p, inv) {
        const db = rec.td && rec.td.m_DetailDatabase;
        if (!db) return;
        this.snap(rec);
        const patches = db.m_Patches.Array || db.m_Patches || [];
        const PC = db.m_PatchCount | 0, PS = db.m_PatchSamples | 0;
        const res = PC * PS;
        const layer = this.grassLayer;
        const density = Math.max(1, Math.min(16, Math.round(this.power / 12)));
        this.cells(rec, p, this.size, res, (x, z) => {
            const patch = patches[Math.floor(z / PS) * PC + Math.floor(x / PS)];
            if (!patch) return;
            if (!Array.isArray(patch.layerIndices)) patch.layerIndices = Array.from(patch.layerIndices ? (patch.layerIndices.Array || patch.layerIndices) : []);
            if (!Array.isArray(patch.numberOfObjects)) patch.numberOfObjects = Array.from(patch.numberOfObjects ? (patch.numberOfObjects.Array || patch.numberOfObjects) : []);
            const li = patch.layerIndices, no = patch.numberOfObjects;
            const ci = (z % PS) * PS + (x % PS);
            if (inv) { for (let s = 0; s < li.length; s++) no[s * PS * PS + ci] = 0; }
            else {
                let slot = li.indexOf(layer);
                if (slot < 0) { slot = li.length; li.push(layer); for (let f = 0; f < PS * PS; f++) no.push(0); }
                no[slot * PS * PS + ci] = density;
            }
        });
        this.grassed[rec.x + "_" + rec.y] = rec;
        this.grassDirty = rec;
    }

    rebuildGrass(rec) {
        const OT = this.core.E.FFMap.OverlayTerrain;
        if (OT && OT.rebuildGrass) OT.rebuildGrass(this.core.map, rec);
    }

    doHeal(rec, p, inv) {
        this.lightmap.healAt(rec, p.x - rec.originX, p.z - rec.originZ, this.size, this.shape === "square", inv);
        if (rec === this.mainRec() && this.lmMask) {
            const w = this.lmW;
            this.cells(rec, p, this.size, w, (x, z) => { this.lmMask[z * w + x] = inv ? 255 : 0; });
            this.lightmap.flatten(rec, this.lmMask, w, w, this.lmMul);
        }
    }

    heightsEdited() { const r = this.mainRec(); return !!(r && this.edited[r.x + "_" + r.y]); }
    splatEdited() { const r = this.mainRec(); return !!(r && this.painted[r.x + "_" + r.y]); }
    grassEdited() { const r = this.mainRec(); return !!(r && this.grassed[r.x + "_" + r.y]); }
    layerSwaps() { return this.swaps; }

    encodeHeightsFor(rec) {
        const OT = this.core.E.FFMap.OverlayTerrain, FFO = this.core.E.FFMap.Overlay;
        return "{\"w\":" + rec.w + ",\"h\":" + rec.h + ",\"data\":\"" + FFO.bytesToB64(OT.encodeHeights(rec.heights, rec.w, rec.h)) + "\"}";
    }
    encodeSplatFor(rec) {
        const OT = this.core.E.FFMap.OverlayTerrain, FFO = this.core.E.FFMap.Overlay;
        const res = rec.alphaRes[0], L = rec.splats.length;
        return "{\"w\":" + res + ",\"h\":" + res + ",\"layers\":" + L + ",\"data\":\"" + FFO.bytesToB64(OT.encodeSplat(rec.alphaData, res, L)) + "\"}";
    }
    encodeGrassFor(rec) {
        const OT = this.core.E.FFMap.OverlayTerrain, FFO = this.core.E.FFMap.Overlay;
        const g = OT.encodeGrass(rec.td.m_DetailDatabase);
        return "{\"w\":" + g.w + ",\"h\":" + g.h + ",\"layers\":" + g.layers + ",\"enc\":\"rle\",\"data\":\"" + FFO.bytesToB64(FFO.rleEncode(g.raw)) + "\"}";
    }
    encodeHeights() { return this.encodeHeightsFor(this.mainRec()); }
    encodeSplat() { return this.encodeSplatFor(this.mainRec()); }
    encodeGrass() { return this.encodeGrassFor(this.mainRec()); }

    encodeLmFlat() {
        if (!this.lmMask) return null;
        let any = false;
        for (let i = 0; i < this.lmMask.length; i++) if (this.lmMask[i]) { any = true; break; }
        if (!any) return null;
        const FFO = this.core.E.FFMap.Overlay;
        return "{\"w\":" + this.lmW + ",\"h\":" + this.lmH + ",\"mul\":" + FFO.fmt(this.lmMul) + ",\"enc\":\"rle\",\"data\":\"" + FFO.bytesToB64(FFO.rleEncode(this.lmMask)) + "\"}";
    }

    spillDocs() {
        const out = [];
        const main = this.mainRec();
        const keys = new Set([...Object.keys(this.edited), ...Object.keys(this.painted), ...Object.keys(this.grassed)]);
        for (const k of keys) {
            const rec = this.edited[k] || this.painted[k] || this.grassed[k];
            if (!rec || rec === main) continue;
            const prefix = this.core.E.FFMap.scenePrefix(rec.x, rec.y);
            const raw = this.core.E.FFMap.Overlay.rawFor(prefix);
            const parts = ["\"dong\":\"" + prefix + "\"", "\"version\":1"];
            const ops = rawSection(raw, "ops");
            parts.push("\"ops\":" + (ops || "[]"));
            if (this.edited[k]) parts.push("\"terrain\":" + this.encodeHeightsFor(rec)); else { const r = rawSection(raw, "terrain"); if (r) parts.push("\"terrain\":" + r); }
            if (this.painted[k]) parts.push("\"splat\":" + this.encodeSplatFor(rec)); else { const r = rawSection(raw, "splat"); if (r) parts.push("\"splat\":" + r); }
            if (this.grassed[k]) parts.push("\"grass\":" + this.encodeGrassFor(rec)); else { const r = rawSection(raw, "grass"); if (r) parts.push("\"grass\":" + r); }
            for (const key of ["lmflat", "layerswap", "noshadow", "nocollision", "hidden", "env", "regions", "groups"]) {
                const r = rawSection(raw, key);
                if (r) parts.push("\"" + key + "\":" + r);
            }
            out.push({ prefix: prefix, json: "{" + parts.join(",") + "}" });
        }
        return out;
    }

    frame() {
        if (this.grassDirty && !this.painting) { const r = this.grassDirty; this.grassDirty = null; this.rebuildGrass(r); }
        const THREE = this.THREE;
        if (!this.ring) {
            this.ring = new THREE.Group();
            const mk = (color, order) => {
                const g = new THREE.BufferGeometry();
                g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(65 * 3), 3));
                const l = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color: color, depthTest: false, fog: false, transparent: true, opacity: 0.95 }));
                l.renderOrder = 9997 + order;
                l.frustumCulled = false;
                this.ring.add(l);
                return l;
            };
            this.ringOuter = mk(0x000000, 0);
            this.ringInner = mk(0xffffff, 1);
            const fill = new THREE.BufferGeometry();
            fill.setAttribute("position", new THREE.BufferAttribute(new Float32Array(66 * 3), 3));
            const idx = [];
            for (let i = 1; i <= 64; i++) idx.push(0, i, i + 1 > 64 ? 1 : i + 1);
            fill.setIndex(idx);
            this.ringFill = new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: 0xffd21a, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide }));
            this.ringFill.renderOrder = 9996;
            this.ringFill.frustumCulled = false;
            this.ring.add(this.ringFill);
            this.core.edGroup.add(this.ring);
        }
        if (!this.active || !this.hover) { this.ring.visible = false; return; }
        const p = this.hover.point;
        const po = this.ringOuter.geometry.attributes.position, pi = this.ringInner.geometry.attributes.position, pf = this.ringFill.geometry.attributes.position;
        const gy0 = this.groundAt(p.x, p.z);
        pf.setXYZ(0, p.x, (gy0 === null ? p.y : gy0) + 0.12, p.z);
        for (let i = 0; i < 65; i++) {
            const a = i / 64 * Math.PI * 2;
            let dx = Math.cos(a), dz = Math.sin(a);
            if (this.shape === "square") { const m = Math.max(Math.abs(dx), Math.abs(dz)) || 1; dx /= m; dz /= m; }
            const x = p.x + dx * this.size, z = p.z + dz * this.size;
            const gy = this.groundAt(x, z);
            const y = (gy === null ? p.y : gy);
            pi.setXYZ(i, x, y + 0.15, z);
            po.setXYZ(i, p.x + dx * (this.size + 0.12), y + 0.15, p.z + dz * (this.size + 0.12));
            pf.setXYZ(i + 1, x, y + 0.12, z);
        }
        po.needsUpdate = true; pi.needsUpdate = true; pf.needsUpdate = true;
        this.ring.visible = true;
    }
}

export { friendly };
