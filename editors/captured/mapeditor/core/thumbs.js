const SIZE = 96;

export class Thumbs {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.cache = {};
        this.queue = [];
        this.pending = {};
        this.rt = null;
        this.buf = new Uint8Array(SIZE * SIZE * 4);
        this.canvas = document.createElement("canvas");
        this.canvas.width = SIZE; this.canvas.height = SIZE;
        this.ctx2d = this.canvas.getContext("2d");
        this.scene = new this.THREE.Scene();
        this.cam = new this.THREE.PerspectiveCamera(30, 1, 0.05, 4000);
        this.scene.add(new this.THREE.HemisphereLight(0xffffff, 0x8899aa, 0.9 * Math.PI));
        const sun = new this.THREE.DirectionalLight(0xfff4e0, 0.6 * Math.PI);
        sun.position.set(40, 80, 30);
        this.scene.add(sun);
        this.holder = new this.THREE.Group();
        this.scene.add(this.holder);
    }

    key(item) { return item.custom ? "c:" + item.custom : item.asset ? "a:" + item.asset : "w:" + item.id; }

    texture(tex) {
        if (!tex) return null;
        const k = "t:" + tex.uuid;
        if (this.cache[k] !== undefined) return this.cache[k];
        const THREE = this.THREE;
        const r = this.core.world.renderer;
        if (!this.rt) this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
        const scene = new THREE.Scene();
        const cam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
        cam.position.set(0, 0, 1);
        cam.lookAt(0, 0, 0);
        const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: false, depthTest: false });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        scene.add(quad);
        const savedRT = r.getRenderTarget();
        const savedColor = new THREE.Color(); r.getClearColor(savedColor);
        const savedAlpha = r.getClearAlpha();
        const savedAuto = r.autoClear;
        r.setRenderTarget(this.rt);
        r.setClearColor(0x000000, 1);
        r.autoClear = true;
        r.clear();
        let url = null;
        try {
            r.render(scene, cam);
            r.readRenderTargetPixels(this.rt, 0, 0, SIZE, SIZE, this.buf);
            const img = this.ctx2d.createImageData(SIZE, SIZE);
            for (let y = 0; y < SIZE; y++) {
                const src = (SIZE - 1 - y) * SIZE * 4, dst = y * SIZE * 4;
                for (let i = 0; i < SIZE * 4; i++) img.data[dst + i] = this.buf[src + i];
                for (let x = 0; x < SIZE; x++) img.data[dst + x * 4 + 3] = 255;
            }
            this.ctx2d.putImageData(img, 0, 0);
            url = this.canvas.toDataURL("image/png");
        } catch (e) { url = null; }
        r.setRenderTarget(savedRT);
        r.setClearColor(savedColor, savedAlpha);
        r.autoClear = savedAuto;
        quad.geometry.dispose(); mat.dispose();
        this.cache[k] = url;
        return url;
    }

    request(item) {
        const k = this.key(item);
        if (this.cache[k]) return Promise.resolve(this.cache[k]);
        if (this.pending[k]) return this.pending[k];
        const p = new Promise(resolve => { this.queue.push({ item: item, key: k, resolve: resolve }); });
        this.pending[k] = p;
        return p;
    }

    cancelAll() {
        for (const q of this.queue) { q.resolve(null); delete this.pending[q.key]; }
        this.queue.length = 0;
    }

    frame() {
        if (!this.queue.length || this.busy) return;
        const job = this.queue.shift();
        this.busy = true;
        this.build(job.item).then(objs => {
            let url = null;
            if (objs && objs.length) url = this.render(objs);
            this.cache[job.key] = url;
            delete this.pending[job.key];
            this.busy = false;
            job.resolve(url);
        }, () => { this.busy = false; delete this.pending[job.key]; job.resolve(null); });
    }

    build(item) {
        const THREE = this.THREE;
        const ed = this.core.edit;
        if (item.custom) return this.core.custom.previewObjects(item.custom);
        if (item.asset && item.asset.toLowerCase().indexOf("effectscripts/es[") >= 0) {
            const FFE = this.core.E.FFEffects;
            return FFE.load("Effects.resourceFile", item.asset).then(spec => {
                if (!spec) return null;
                const fx = new FFE.FX(spec, 1);
                fx.setTransform(0, 0, 0, 0);
                fx.setEmit(true);
                const right = new THREE.Vector3(1, 0, 0);
                for (let i = 0; i < 30; i++) fx.update(1 / 30, right);
                fx.group.userData.ffThumbFx = fx;
                return [fx.group];
            }, () => null);
        }
        if (item.asset) {
            const S = this.core.E.FFMap.OverlaySpawn;
            if (!S || !S.prefabParts) return Promise.resolve(null);
            return S.prefabParts(item.asset, { x: this.core.dong.x, y: this.core.dong.y }).then(res => {
                if (!res) return null;
                return res.parts.map(p => new THREE.Mesh(p.geo, p.mat));
            });
        }
        const out = [];
        for (const m of ed.meshesOf(item.id)) {
            const c = new THREE.Mesh(m.geometry, m.material);
            c.matrixAutoUpdate = false;
            c.matrix.copy(m.matrix);
            out.push(c);
        }
        for (const it of ed.instOf(item.id)) {
            const mi = new THREE.Matrix4();
            it.im.getMatrixAt(it.index, mi);
            const c = new THREE.Mesh(it.im.geometry, it.im.material);
            c.matrixAutoUpdate = false;
            c.matrix.copy(mi);
            out.push(c);
        }
        return Promise.resolve(out);
    }

    render(objs) {
        const THREE = this.THREE;
        const r = this.core.world.renderer;
        if (!this.rt) this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: true });
        for (const o of objs) this.holder.add(o);
        const box = new THREE.Box3();
        for (const o of objs) {
            o.updateMatrixWorld(true);
            o.traverse(c => { if (c.geometry && !c.geometry.boundingBox) c.geometry.computeBoundingBox(); });
            box.expandByObject(o);
        }
        const isFx = objs.some(o => o.userData && o.userData.ffThumbFx);
        if (box.isEmpty() || (isFx && box.getSize(new THREE.Vector3()).length() < 0.01)) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const rad = Math.max(0.3, s.length() * 0.5);
        const dist = rad / Math.tan(this.cam.fov * 0.5 * Math.PI / 180) * 1.15;
        this.cam.position.set(c.x + dist * 0.62, c.y + dist * 0.5, c.z + dist * 0.62);
        this.cam.near = Math.max(0.02, dist * 0.01); this.cam.far = dist * 4 + rad * 4;
        this.cam.updateProjectionMatrix();
        this.cam.lookAt(c);
        const savedRT = r.getRenderTarget();
        const savedColor = new THREE.Color(); r.getClearColor(savedColor);
        const savedAlpha = r.getClearAlpha();
        const savedAuto = r.autoClear;
        r.setRenderTarget(this.rt);
        r.setClearColor(0x07181f, 1);
        r.autoClear = true;
        r.clear();
        try { r.render(this.scene, this.cam); } catch (e) { console.warn("thumb", e); }
        r.readRenderTargetPixels(this.rt, 0, 0, SIZE, SIZE, this.buf);
        r.setRenderTarget(savedRT);
        r.setClearColor(savedColor, savedAlpha);
        r.autoClear = savedAuto;
        for (const o of objs) if (o.userData && o.userData.ffThumbFx) { try { o.userData.ffThumbFx.dispose(); } catch (e) { } }
        this.holder.clear();
        const img = this.ctx2d.createImageData(SIZE, SIZE);
        for (let y = 0; y < SIZE; y++) {
            const src = (SIZE - 1 - y) * SIZE * 4, dst = y * SIZE * 4;
            for (let i = 0; i < SIZE * 4; i++) img.data[dst + i] = this.buf[src + i];
        }
        this.ctx2d.putImageData(img, 0, 0);
        return this.canvas.toDataURL("image/png");
    }
}
