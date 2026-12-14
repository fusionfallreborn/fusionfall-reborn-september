const SERVER_SCALE = 100;

export class CollisionTool {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.on = false;
        this.group = null;
    }

    toggle() { this.setOn(!this.on); }

    setOn(on) {
        this.on = !!on;
        if (this.group) { this.core.edGroup.remove(this.group); this.group.traverse(o => { if (o.geometry) o.geometry.dispose(); }); this.group = null; }
        if (this.on) this.build();
        this.core.emit("onState", this.core.summary());
    }

    boxes() {
        const out = [];
        const st = this.core.st;
        const col = st.collision;
        if (!col) return out;
        const seen = new Set();
        const cells = col.cells || col.grid || [];
        const push = inst => {
            if (!inst || seen.has(inst)) return;
            seen.add(inst);
            const ob = this.instanceObb(inst);
            if (ob) out.push(ob);
        };
        if (Array.isArray(cells)) for (const c of cells) { if (Array.isArray(c)) for (const i of c) push(i); else if (c && Array.isArray(c.list)) for (const i of c.list) push(i); }
        if (Array.isArray(col.instances)) for (const i of col.instances) push(i);
        if (Array.isArray(col.list)) for (const i of col.list) push(i);
        return out;
    }

    instanceObb(inst) {
        const THREE = this.THREE;
        const m = inst.m || inst.matrix;
        const ab = inst.aabb || (inst.mesh && inst.mesh.aabb);
        if (!m || !ab) return null;
        const min = ab.min || { x: ab.minX, y: ab.minY, z: ab.minZ };
        const max = ab.max || { x: ab.maxX, y: ab.maxY, z: ab.maxZ };
        const local = ab.local !== false && (ab.minX === undefined);
        const e = m.elements || m;
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        new THREE.Matrix4().fromArray(e).decompose(p, q, s);
        const eu = new THREE.Euler().setFromQuaternion(q, "YXZ");
        if (!local) {
            return { c: [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2],
                     s: [max.x - min.x, max.y - min.y, max.z - min.z], yaw: 0 };
        }
        const cl = new THREE.Vector3((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2).applyMatrix4(new THREE.Matrix4().fromArray(e));
        return { c: [cl.x, cl.y, cl.z], s: [(max.x - min.x) * Math.abs(s.x), (max.y - min.y) * Math.abs(s.y), (max.z - min.z) * Math.abs(s.z)],
                 yaw: eu.y * 180 / Math.PI };
    }

    build() {
        const THREE = this.THREE;
        const g = new THREE.Group();
        const mat = new THREE.MeshBasicMaterial({ color: 0xff6a6a, transparent: true, opacity: 0.25, depthWrite: false, fog: false });
        const geo = new THREE.BoxGeometry(1, 1, 1);
        const boxes = this.boxes();
        const im = new THREE.InstancedMesh(geo, mat, Math.max(1, boxes.length));
        const M = new THREE.Matrix4();
        const D = Math.PI / 180;
        for (let i = 0; i < boxes.length; i++) {
            const b = boxes[i];
            M.compose(new THREE.Vector3(b.c[0], b.c[1], b.c[2]),
                      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, b.yaw * D, 0)),
                      new THREE.Vector3(Math.max(0.05, b.s[0]), Math.max(0.05, b.s[1]), Math.max(0.05, b.s[2])));
            im.setMatrixAt(i, M);
        }
        im.count = boxes.length;
        im.userData.ffEditor = { collision: true };
        im.renderOrder = 9000;
        g.add(im);
        this.group = g;
        this.core.edGroup.add(g);
        this.count = boxes.length;
    }

    exportServer() {
        const out = [];
        const ed = this.core.edit;
        for (const b of this.boxes()) {
            out.push({ c: [b.c[0] * SERVER_SCALE, b.c[2] * SERVER_SCALE, b.c[1] * SERVER_SCALE],
                       s: [b.s[0] * SERVER_SCALE, b.s[2] * SERVER_SCALE, b.s[1] * SERVER_SCALE],
                       yaw: Math.round(b.yaw * 100) / 100 });
            if (out.length >= 20000) break;
        }
        for (const id of Object.keys(ed.graph.nodes)) {
            const n = ed.graph.nodes[id];
            if (!n || n.depth !== 2 || n.removed || ed.deleted[id] || ed.noCollision[id]) continue;
            if (!ed.edited[id] && !n.added) continue;
            const b = ed.idBounds(id);
            if (!b) continue;
            const w = b.maxX - b.minX, d = b.maxZ - b.minZ, h = b.maxY - b.minY;
            if (Math.max(w, d) < 8 || h < 4 || Math.max(w, d) > 460) continue;
            out.push({ c: [(b.minX + b.maxX) / 2 * SERVER_SCALE, (b.minZ + b.maxZ) / 2 * SERVER_SCALE, (b.minY + b.maxY) / 2 * SERVER_SCALE],
                       s: [w * SERVER_SCALE, d * SERVER_SCALE, h * SERVER_SCALE], yaw: 0 });
        }
        return { dong: this.core.prefix, boxes: out };
    }

    frame() {}
}
