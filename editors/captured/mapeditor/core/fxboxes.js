export class FxBoxes {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.boxes = {};
        this.group = new core.THREE.Group();
        core.edGroup.add(this.group);
        this.geo = new core.THREE.BoxGeometry(1.2, 1.2, 1.2);
    }

    reset() {
        for (const id in this.boxes) { this.group.remove(this.boxes[id]); this.boxes[id].material.dispose(); }
        this.boxes = {};
    }

    ensure(id) {
        let b = this.boxes[id];
        if (b) return b;
        const THREE = this.THREE;
        b = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({ color: 0xffb86b, transparent: true, opacity: 0.18, depthWrite: false, fog: false }));
        b.userData.ffEditor = { fx: id };
        b.renderOrder = 8970;
        this.group.add(b);
        this.boxes[id] = b;
        return b;
    }

    list() { return Object.values(this.boxes); }

    pick(e) {
        const list = this.list();
        if (!list.length) return false;
        const hit = this.core.picker.cast(e, { extra: list, editor: true, propsOnly: true });
        const d = this.core.picker.describe(hit);
        if (!d || d.kind !== "editor" || !d.tag || d.tag.fx === undefined) return false;
        const id = d.tag.fx;
        if (this.core.ctrl) this.core.edit.toggleSelect(id); else this.core.edit.select([id]);
        return true;
    }

    frame() {
        const core = this.core;
        const g = core.graph;
        if (!g || core.tool === "terrain" || core.testPlay) { this.group.visible = false; return; }
        this.group.visible = !core.propsHidden;
        const ed = core.edit;
        const sel = new Set(ed.selection);
        for (const n of g.list) {
            if (!n.fx || n.removed || ed.deleted[n.path]) { const old = this.boxes[n.path]; if (old) old.visible = false; continue; }
            const b = this.ensure(n.path);
            const e = ed.nodeWorld(n.path).elements;
            b.position.set(e[12], e[13], e[14]);
            b.visible = true;
            b.material.opacity = sel.has(n.path) ? 0.45 : 0.18;
            b.material.color.setHex(sel.has(n.path) ? 0xffd21a : 0xffb86b);
        }
    }
}
