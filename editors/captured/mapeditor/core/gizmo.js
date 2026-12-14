const AXES = ["x", "y", "z"];
const COLORS = { x: 0xff4444, y: 0x44ff44, z: 0x4488ff, c: 0xffffff };

export class Gizmo {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.group = new core.THREE.Group();
        this.group.visible = false;
        core.edGroup.add(this.group);
        this.handles = [];
        this.dragging = false;
        this.hot = null;
        this.pivot = new core.THREE.Vector3();
        this.basis = new core.THREE.Quaternion();
        this.modeBuilt = "";
        this.size = 1;
        this.build();
    }

    mat(color, opacity) {
        const m = new this.THREE.MeshBasicMaterial({ color: color, transparent: true, opacity: opacity || 0.9,
                                                     depthTest: false, depthWrite: false, fog: false });
        return m;
    }

    clear() {
        for (const h of this.handles) { this.group.remove(h); h.geometry.dispose(); h.material.dispose(); }
        this.handles = [];
    }

    build() {
        const mode = this.core.mode;
        if (this.modeBuilt === mode) return;
        this.clear();
        const THREE = this.THREE;
        const add = (geo, color, tag, pos, quat) => {
            const m = new THREE.Mesh(geo, this.mat(color));
            m.userData.ffEditor = { gizmo: tag };
            m.renderOrder = 10000;
            if (pos) m.position.copy(pos);
            if (quat) m.quaternion.copy(quat);
            m.userData.baseColor = color;
            this.group.add(m);
            this.handles.push(m);
            return m;
        };
        const dirs = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };
        const up = new THREE.Vector3(0, 1, 0);
        if (mode === "move") {
            for (const a of AXES) {
                const q = new THREE.Quaternion().setFromUnitVectors(up, dirs[a]);
                add(new THREE.CylinderGeometry(0.035, 0.035, 0.75, 8), COLORS[a], "move:" + a, dirs[a].clone().multiplyScalar(0.4), q);
                add(new THREE.ConeGeometry(0.1, 0.3, 12), COLORS[a], "move:" + a, dirs[a].clone().multiplyScalar(0.9), q);
            }
            add(new THREE.BoxGeometry(0.14, 0.14, 0.14), COLORS.c, "move:c");
        } else if (mode === "rotate") {
            for (const a of AXES) {
                const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dirs[a]);
                add(new THREE.TorusGeometry(0.9, 0.035, 8, 48), COLORS[a], "rot:" + a, null, q);
            }
        } else {
            for (const a of AXES) {
                const q = new THREE.Quaternion().setFromUnitVectors(up, dirs[a]);
                add(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 8), COLORS[a], "scale:" + a, dirs[a].clone().multiplyScalar(0.4), q);
                add(new THREE.BoxGeometry(0.16, 0.16, 0.16), COLORS[a], "scale:" + a, dirs[a].clone().multiplyScalar(0.85));
            }
            add(new THREE.BoxGeometry(0.2, 0.2, 0.2), COLORS.c, "scale:c");
        }
        this.modeBuilt = mode;
    }

    refresh() { this.build(); this.update(); }

    hide() { this.group.visible = false; }

    update() {
        const core = this.core;
        const sel = core.edit.selection;
        if ((!sel.length && core.edit.regionTarget() < 0 && core.edit.waterTarget() < 0 && !core.edit.npcTarget()) || core.tool === "terrain" || core.testPlay) { this.group.visible = false; return; }
        this.build();
        const b = core.edit.selectionBounds();
        if (!b) { this.group.visible = false; return; }
        this.pivot.set((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5);
        const cam = core.gameCam();
        const d = Math.hypot(cam.x - this.pivot.x, cam.y - this.pivot.y, cam.z - this.pivot.z);
        this.size = Math.max(0.5, d * 0.11);
        this.group.position.copy(this.pivot);
        this.group.scale.setScalar(this.size);
        if (core.local) this.basis.copy(core.edit.selectionRotation()); else this.basis.identity();
        this.group.quaternion.copy(this.basis);
        this.group.visible = true;
    }

    axisDir(a) {
        const v = new this.THREE.Vector3(a === "x" ? 1 : 0, a === "y" ? 1 : 0, a === "z" ? 1 : 0);
        return v.applyQuaternion(this.basis);
    }

    gameRay(e) {
        const r = this.core.rayAt(e.clientX, e.clientY);
        const o = r.ray.origin, d = r.ray.direction;
        return { o: new this.THREE.Vector3(-o.x, o.y, o.z), d: new this.THREE.Vector3(-d.x, d.y, d.z).normalize(), three: r };
    }

    pickHandle(e) {
        if (!this.group.visible) return null;
        const r = this.core.rayAt(e.clientX, e.clientY);
        const hits = r.intersectObjects(this.handles, false);
        return hits.length ? hits[0].object : null;
    }

    hover(e) {
        const h = this.pickHandle(e);
        if (h === this.hot) return;
        if (this.hot) this.hot.material.color.setHex(this.hot.userData.baseColor);
        this.hot = h;
        if (h) h.material.color.setHex(0xffff00);
    }

    tryBegin(e) {
        const h = this.pickHandle(e);
        if (!h) return false;
        const tag = h.userData.ffEditor.gizmo.split(":");
        this.kind = tag[0]; this.axis = tag[1];
        const ray = this.gameRay(e);
        this.dragging = true;
        this.startPivot = this.pivot.clone();
        this.startBasis = this.basis.clone();
        const camDir = this.viewDir();
        if (this.kind === "move" && this.axis !== "c") {
            this.line = this.axisDir(this.axis);
            this.t0 = this.lineParam(ray, this.startPivot, this.line);
        } else if (this.kind === "scale" && this.axis !== "c") {
            this.line = this.axisDir(this.axis);
            this.t0 = this.lineParam(ray, this.startPivot, this.line);
        } else if (this.kind === "rot") {
            this.normal = this.axisDir(this.axis);
            if (Math.abs(this.normal.dot(camDir)) < 0.15) this.normal = camDir.clone();
            const p = this.planeHit(ray, this.startPivot, this.normal);
            this.a0 = p ? this.angleOn(p) : 0;
        } else {
            this.normal = camDir.clone();
            this.p0 = this.planeHit(ray, this.startPivot, this.normal) || this.startPivot.clone();
        }
        this.core.edit.beginDrag();
        return true;
    }

    viewDir() {
        const c = this.core.world.camera;
        const d = new this.THREE.Vector3();
        c.getWorldDirection(d);
        d.x = -d.x;
        return d.normalize();
    }

    lineParam(ray, p, dir) {
        const w0 = ray.o.clone().sub(p);
        const a = ray.d.dot(ray.d), b = ray.d.dot(dir), c = dir.dot(dir);
        const d = ray.d.dot(w0), e = dir.dot(w0);
        const den = a * c - b * b;
        if (Math.abs(den) < 1e-6) return 0;
        return (a * e - b * d) / den;
    }

    planeHit(ray, p, n) {
        const den = ray.d.dot(n);
        if (Math.abs(den) < 1e-6) return null;
        const t = p.clone().sub(ray.o).dot(n) / den;
        if (t < 0) return null;
        return ray.o.clone().add(ray.d.clone().multiplyScalar(t));
    }

    angleOn(p) {
        const n = this.normal;
        const u = Math.abs(n.y) < 0.9 ? new this.THREE.Vector3(0, 1, 0).cross(n).normalize()
                                      : new this.THREE.Vector3(1, 0, 0).cross(n).normalize();
        const v = n.clone().cross(u).normalize();
        const r = p.clone().sub(this.startPivot);
        return Math.atan2(r.dot(v), r.dot(u));
    }

    drag(e) {
        const THREE = this.THREE;
        const ray = this.gameRay(e);
        const P = this.startPivot;
        let D = new THREE.Matrix4();
        if (this.kind === "move") {
            let delta;
            if (this.axis === "c") {
                const p = this.planeHit(ray, P, this.normal);
                delta = p ? p.sub(this.p0) : new THREE.Vector3();
            } else {
                const t = this.lineParam(ray, P, this.line);
                delta = this.line.clone().multiplyScalar(t - this.t0);
            }
            D.makeTranslation(delta.x, delta.y, delta.z);
        } else if (this.kind === "rot") {
            const p = this.planeHit(ray, P, this.normal);
            let ang = p ? this.angleOn(p) - this.a0 : 0;
            if (this.core.shift) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
            const R = new THREE.Matrix4().makeRotationAxis(this.normal, ang);
            D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(R)
                .multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
        } else {
            let f;
            if (this.axis === "c") {
                const p = this.planeHit(ray, P, this.normal) || this.p0;
                f = Math.max(0.01, 1 + (p.y - this.p0.y) / this.size);
            } else {
                const t = this.lineParam(ray, P, this.line);
                f = Math.max(0.01, 1 + (t - this.t0) / this.size);
            }
            let S;
            if (this.axis === "c" || this.core.shift) S = new THREE.Matrix4().makeScale(f, f, f);
            else {
                const a = this.axis;
                const local = new THREE.Matrix4().makeScale(a === "x" ? f : 1, a === "y" ? f : 1, a === "z" ? f : 1);
                const B = new THREE.Matrix4().makeRotationFromQuaternion(this.startBasis);
                const Bi = B.clone().invert();
                S = B.multiply(local).multiply(Bi);
            }
            D = new THREE.Matrix4().makeTranslation(P.x, P.y, P.z).multiply(S)
                .multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
        }
        this.core.edit.dragTo(D);
    }

    end() {
        this.dragging = false;
        this.core.edit.endDrag();
    }
}
