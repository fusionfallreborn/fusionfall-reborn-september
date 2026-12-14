const DEG = Math.PI / 180;

export class RegionTool {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.reset();
    }

    reset() {
        if (this.group) this.core.edGroup.remove(this.group);
        this.group = new this.THREE.Group();
        this.core.edGroup.add(this.group);
        this.defs = [];
        this.boxes = [];
        this.selected = -1;
        this.panelOpen = false;
        this.preview = false;
        this.previewNext = 0;
        this.prevHidden = [];
    }

    seed(list) {
        this.reset();
        if (Array.isArray(list)) for (const r of list) {
            if (!r || !Array.isArray(r.c) || !Array.isArray(r.s)) continue;
            this.addDef({ name: r.name || ("region " + (this.defs.length + 1)), c: r.c.slice(0, 3).map(Number),
                          s: r.s.slice(0, 3).map(Number), r: Array.isArray(r.r) ? r.r.slice(0, 3).map(Number) : [0, 0, 0] });
        }
        this.push();
    }

    isRegionId(id) { return typeof id === "string" && id.indexOf("region:") === 0; }
    indexOfId(id) { return this.isRegionId(id) ? parseInt(id.substring(7), 10) : -1; }

    addDef(def) {
        const THREE = this.THREE;
        const mat = new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.18, depthWrite: false, fog: false, side: THREE.DoubleSide });
        const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
        box.userData.ffEditor = { region: this.defs.length };
        box.renderOrder = 8990;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box.geometry), new THREE.LineBasicMaterial({ color: 0x9fe0ff, fog: false }));
        box.add(edges);
        this.group.add(box);
        this.defs.push(def);
        this.boxes.push(box);
        this.writeBox(this.defs.length - 1);
        box.visible = this.panelOpen;
        return this.defs.length - 1;
    }

    writeBox(i) {
        const d = this.defs[i], b = this.boxes[i];
        if (!d || !b) return;
        b.position.set(d.c[0], d.c[1], d.c[2]);
        b.rotation.set(d.r[0] * DEG, d.r[1] * DEG, d.r[2] * DEG, "YXZ");
        b.scale.set(Math.max(2, Math.abs(d.s[0])), Math.max(2, Math.abs(d.s[1])), Math.max(2, Math.abs(d.s[2])));
        b.updateMatrix();
    }

    readBox(i) {
        const d = this.defs[i], b = this.boxes[i];
        if (!d || !b) return;
        d.c = [b.position.x, b.position.y, b.position.z];
        d.r = [b.rotation.x / DEG, b.rotation.y / DEG, b.rotation.z / DEG];
        d.s = [Math.max(2, Math.abs(b.scale.x)), Math.max(2, Math.abs(b.scale.y)), Math.max(2, Math.abs(b.scale.z))];
    }

    list() { return this.defs.map((d, i) => ({ id: "region:" + i, name: d.name, c: d.c, s: d.s, r: d.r, selected: i === this.selected })); }

    setPanelOpen(on) {
        this.panelOpen = !!on;
        for (const b of this.boxes) b.visible = this.panelOpen;
        if (!on) { this.select(-1); this.setPreview(false); }
    }

    select(i) {
        this.selected = i;
        for (let k = 0; k < this.boxes.length; k++)
            this.boxes[k].material.color.setHex(k === i ? 0xffd21a : 0x4fc3f7);
        this.core.emit("onRegions", this.list());
    }

    addAtCamera() {
        const cam = this.core.gameCam();
        const d = this.core.gizmo.viewDir();
        const def = { name: "region " + (this.defs.length + 1), c: [cam.x + d.x * 30, cam.y + d.y * 30, cam.z + d.z * 30], s: [60, 40, 60], r: [0, 0, 0] };
        const i = this.addDef(def);
        this.boxes[i].visible = true;
        this.select(i);
        this.push();
        this.core.markDirty();
        return i;
    }

    update(i, patch) {
        const d = this.defs[i];
        if (!d) return;
        Object.assign(d, patch);
        this.writeBox(i);
        this.push();
        this.core.markDirty();
        this.core.emit("onRegions", this.list());
    }

    centerAtCamera(i) {
        const cam = this.core.gameCam();
        this.update(i, { c: [cam.x, cam.y, cam.z] });
    }

    remove(i) {
        const b = this.boxes[i];
        if (!b) return;
        this.group.remove(b);
        this.defs.splice(i, 1);
        this.boxes.splice(i, 1);
        for (let k = 0; k < this.boxes.length; k++) this.boxes[k].userData.ffEditor.region = k;
        this.select(-1);
        this.push();
        this.core.markDirty();
    }

    deleteById(id) { this.remove(this.indexOfId(id)); }

    cloneById(id) {
        const i = this.indexOfId(id);
        const d = this.defs[i];
        if (!d) return;
        const n = this.addDef({ name: d.name + " copy", c: [d.c[0] + 5, d.c[1], d.c[2] + 5], s: d.s.slice(), r: d.r.slice() });
        this.boxes[n].visible = true;
        this.select(n);
        this.push();
        this.core.markDirty();
    }

    flyTo(i) {
        const d = this.defs[i];
        if (d) this.core.flyTo(d.c[0], d.c[1], d.c[2], Math.max(d.s[0], d.s[2]));
    }

    pick(e) {
        const hit = this.core.picker.cast(e, { extra: this.boxes, editor: true, propsOnly: true });
        const d = this.core.picker.describe(hit);
        if (!d || d.kind !== "editor" || !d.tag || d.tag.region === undefined) return false;
        const i = d.tag.region;
        const cam = this.core.gameCam();
        const b = this.boxes[i];
        const lp = new this.THREE.Vector3(cam.x, cam.y, cam.z);
        b.worldToLocal(lp);
        if (Math.abs(lp.x) <= 0.5 && Math.abs(lp.y) <= 0.5 && Math.abs(lp.z) <= 0.5) return false;
        this.select(i);
        this.core.emit("onSelection", []);
        this.core.edit.selection = [];
        this.gizmoTarget = i;
        return true;
    }

    setPreview(on) {
        this.preview = !!on;
        if (!on) this.restore();
        this.previewNext = 0;
    }

    restore() {
        for (const o of this.prevHidden) o.visible = true;
        this.prevHidden = [];
    }

    gather() {
        this.restore();
        const d = this.defs[this.selected];
        if (!d) return;
        const reg = { c: d.c, s: d.s, r: d.r };
        const FFE = this.core.E.FFMap.OverlayEnv;
        const box = new this.THREE.Box3();
        for (const st of this.core.map.dongs) {
            if (!st.group) continue;
            st.group.traverse(o => {
                if (!o.isMesh || !o.visible) return;
                const kind = o.userData.ffKind;
                if (kind !== "prop" && kind !== "nifprop" && kind !== "animprop" && kind !== "terrain") return;
                box.setFromObject(o);
                const touches = FFE.regionTouches(reg, -box.max.x, box.min.y, box.min.z, -box.min.x, box.max.y, box.max.z, 1);
                if (!touches) { o.visible = false; this.prevHidden.push(o); }
            });
        }
    }

    encode() {
        if (!this.defs.length) return null;
        const f = v => { const s = (Math.round(v * 10000) / 10000).toString(); return s === "-0" ? "0" : s; };
        return "[" + this.defs.map(d => "{\"name\":\"" + d.name.replace(/["\\]/g, "") + "\",\"c\":[" + d.c.map(f).join(",") + "],\"s\":[" +
            d.s.map(f).join(",") + "],\"r\":[" + d.r.map(f).join(",") + "]}").join(",") + "]";
    }

    push() {
        this.core.map.setDongRegions(this.core.dong.x, this.core.dong.y, this.defs.map(d => ({ name: d.name, c: d.c, s: d.s, r: d.r })));
    }

    frame() {
        if (this.preview && performance.now() > this.previewNext) { this.previewNext = performance.now() + 1500; this.gather(); }
    }
}
