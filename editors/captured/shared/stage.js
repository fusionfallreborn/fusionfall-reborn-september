const THUMB = 96;

// An offscreen render gets no antialiasing from the canvas, so the icon and the
// thumbnails ask for it outright. WebGL2 clamps this to what the card offers.
const SAMPLES = 8;

// An icon is a handful of pixels, and multisampling alone cannot save an edge
// that small: it is rendered several times larger and shrunk, which puts the
// steps below one pixel. Small icons get the most of it.
function superSample(px) {
    if (px <= 64) return 4;
    if (px <= 128) return 3;
    return 2;
}

/*
 * What an icon can have done to it after it is rendered. All of it happens on
 * the picture, not in the scene, so the preview and the saved PNG go through
 * exactly the same steps.
 */
const POST_DEFAULT = {
    brightness: 1,
    contrast: 1,
    saturate: 1,
    // detail: an unsharp pass, flat bands of light instead of a smooth ramp,
    // and a dark line where the shading turns a corner
    sharpen: 0,
    tones: 0,
    ink: 0,
    outline: 0,
    outlineColour: "#000000",
    glow: 0,
    shadow: 0,
    background: ""
};

export function iconPostDefaults() { return { ...POST_DEFAULT }; }

export class Stage {
    constructor(host, E) {
        const THREE = E.THREE;
        this.E = E;
        this.THREE = THREE;
        this.host = host;
        this.disposed = false;
        this.content = null;
        this.wire = false;
        this.wireSaved = [];
        this.autoRotate = false;
        this.spin = 0;
        this.bg = 0x07181f;

        THREE.ColorManagement.enabled = false;
        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
        this.renderer.debug.checkShaderErrors = false;
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
        this.renderer.setClearColor(this.bg, 1);
        this.renderer.domElement.className = "ff-gl";
        host.appendChild(this.renderer.domElement);

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(38, 1, 0.05, 20000);
        this.camera.position.set(6, 4, 6);

        this.key = new THREE.DirectionalLight(0xfff4e0, 0.62 * Math.PI);
        this.key.position.set(40, 80, 30);
        this.scene.add(this.key);
        const back = new THREE.DirectionalLight(0xbfd8ff, 0.22 * Math.PI);
        back.position.set(-50, 30, -40);
        this.scene.add(back);
        this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.9 * Math.PI));

        this.root = new THREE.Group();
        this.scene.add(this.root);

        this.grid = null;
        this.gridOn = true;
        this.box = new THREE.Box3();
        this.boxHelper = new THREE.Box3Helper(this.box, 0x5fc5e0);
        this.boxHelper.visible = false;
        this.scene.add(this.boxHelper);

        this.controls = new E.OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.08;
        this.controls.screenSpacePanning = true;

        this.rt = null;
        this.thumbBuf = new Uint8Array(THUMB * THUMB * 4);
        this.thumbCanvas = document.createElement("canvas");
        this.thumbCanvas.width = THUMB;
        this.thumbCanvas.height = THUMB;
        this.thumbCtx = this.thumbCanvas.getContext("2d");
        this.thumbScene = new THREE.Scene();
        this.thumbCam = new THREE.PerspectiveCamera(30, 1, 0.05, 20000);
        this.thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 0.9 * Math.PI));
        const tsun = new THREE.DirectionalLight(0xfff4e0, 0.6 * Math.PI);
        tsun.position.set(40, 80, 30);
        this.thumbScene.add(tsun);
        this.thumbHolder = new THREE.Group();
        this.thumbScene.add(this.thumbHolder);

        this.sizeW = 0;
        this.sizeH = 0;
        this.resize();
        this.onResize = () => this.resize();
        window.addEventListener("resize", this.onResize);
        if (typeof ResizeObserver === "function") {
            this.ro = new ResizeObserver(() => this.resize());
            this.ro.observe(host);
        }

        let last = performance.now();
        const tick = () => {
            if (this.disposed) return;
            this.raf = requestAnimationFrame(tick);
            const now = performance.now();
            const dt = Math.min(0.1, (now - last) / 1000);
            last = now;
            this.frameStep(dt, now / 1000);
        };
        this.raf = requestAnimationFrame(tick);
    }

    frameStep(dt, t) {
        const FFToon = this.E.FFToon;
        if (FFToon) {
            if (FFToon.setPropTime) FFToon.setPropTime(t);
            if (FFToon.setToonTime) FFToon.setToonTime(t);
            // the game runs this clock at a twentieth of the others; feeding it the
            // plain seconds scrolled the fusion skin twenty times too fast
            if (FFToon.setFusionTime) FFToon.setFusionTime(t / 20);
        }
        if (this.content && this.content.onFrame) {
            try { this.content.onFrame(dt, t); } catch (e) { }
        }
        if (this.autoRotate) {
            this.spin += dt * 0.5;
            this.root.rotation.y = this.spin;
        }
        this.controls.update();
        try { this.renderer.render(this.scene, this.camera); } catch (e) { }
        if (this.iconOn && this.onIconFrame) this.onIconFrame();
    }

    /*
     * `keep` puts something new on the same stage without touching the camera or
     * the turntable: the model editor rebuilds a character every time a piece of
     * clothing changes, and framing it again each time would throw away the
     * angle the work is being done from.
     */
    setContent(content, keep) {
        const spin = this.spin;
        const turn = this.root.rotation.y;
        this.clear();
        if (!keep) this.resetPose();
        this.content = content || null;
        if (!content) return;
        for (const o of content.objects || []) this.root.add(o);
        this.spin = keep ? spin : 0;
        this.root.rotation.y = keep ? turn : 0;
        if (this.wire) this.applyWire(true);
        if (!keep) this.frameAll();
    }

    clear() {
        this.applyWire(false);
        const c = this.content;
        this.content = null;
        if (c) {
            for (const o of c.objects || []) if (o.parent) o.parent.remove(o);
            if (c.dispose) { try { c.dispose(); } catch (e) { } }
        }
        this.root.clear();
        this.root.rotation.y = 0;
        this.boxHelper.visible = false;
    }

    boxOf(objects) {
        const THREE = this.THREE;
        const box = new THREE.Box3();
        const one = new THREE.Box3();
        for (const root of objects) {
            root.updateMatrixWorld(true);
            root.traverseVisible(o => {
                const geo = o.geometry;
                if (!geo) return;
                // a bead the editor put on the piece to aim something with is
                // not part of the piece, and must not pull the camera about
                if (o.userData && o.userData.ffEditorMarker) return;
                try {
                    let src;
                    if (o.boundingBox !== undefined) {
                        if (o.boundingBox === null || o.isSkinnedMesh) o.computeBoundingBox();
                        src = o.boundingBox;
                    } else {
                        if (!geo.boundingBox) geo.computeBoundingBox();
                        src = geo.boundingBox;
                    }
                    if (!src) return;
                    one.copy(src).applyMatrix4(o.matrixWorld);
                    box.union(one);
                } catch (e) { }
            });
        }
        return box;
    }

    bounds() {
        const THREE = this.THREE;
        const box = this.boxOf([this.root]);
        if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
        return box;
    }

    frameAll() {
        const THREE = this.THREE;
        const box = this.bounds();
        this.box.copy(box);
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const rad = Math.max(0.25, s.length() * 0.5);
        const dist = rad / Math.tan(this.camera.fov * 0.5 * Math.PI / 180) * 1.35;

        this.camera.near = Math.max(0.01, dist * 0.005);
        this.camera.far = dist * 12 + rad * 12;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(c.x + dist * 0.62, c.y + dist * 0.42, c.z + dist * 0.62);
        this.controls.target.copy(c);
        this.controls.minDistance = rad * 0.15;
        this.controls.maxDistance = dist * 8;
        this.controls.update();
        this.buildGrid(box);
        this.emitBounds(box);
    }

    emitBounds(box) {
        if (this.onBounds) this.onBounds(box);
    }

    buildGrid(box) {
        const THREE = this.THREE;
        if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); this.grid.material.dispose(); this.grid = null; }
        const s = box.getSize(new THREE.Vector3());
        const span = Math.max(2, Math.max(s.x, s.z) * 2);
        let step = Math.pow(10, Math.round(Math.log10(span / 10)));
        if (!(step > 0)) step = 1;
        const lines = Math.max(6, Math.min(80, Math.round(span / step)));
        const size = lines * step;
        this.grid = new THREE.GridHelper(size, lines, 0x3f9ab5, 0x1a4c5c);
        this.grid.material.transparent = true;
        this.grid.material.opacity = 0.55;
        this.grid.position.set(box.getCenter(new THREE.Vector3()).x, box.min.y, box.getCenter(new THREE.Vector3()).z);
        this.grid.visible = this.gridOn;
        this.gridStep = step;
        this.scene.add(this.grid);
    }

    applyWire(on) {
        for (const rec of this.wireSaved) rec[0].wireframe = rec[1];
        this.wireSaved.length = 0;
        if (!on) return;
        const seen = new Set();
        this.root.traverse(o => {
            if (!o.material) return;
            for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
                if (!m || seen.has(m.uuid)) continue;
                seen.add(m.uuid);
                if (m.wireframe === undefined) continue;
                this.wireSaved.push([m, m.wireframe]);
                m.wireframe = true;
            }
        });
    }

    setWireframe(on) {
        this.wire = !!on;
        this.applyWire(this.wire);
    }

    setBoundsShown(on) {
        this.boxHelper.visible = !!on;
        if (on) this.box.copy(this.bounds());
    }

    setBodyShown(on) { this.bodyShown = !!on; }

    setGridShown(on) {
        this.gridOn = !!on;
        if (this.grid) this.grid.visible = this.gridOn;
    }

    setAutoRotate(on) {
        this.autoRotate = !!on;
        if (!on) { this.spin = 0; this.root.rotation.y = 0; }
    }

    setBackground(hex) {
        this.bg = hex;
        this.renderer.setClearColor(hex, 1);
    }

    setLightAngle(deg) {
        const r = deg * Math.PI / 180;
        this.key.position.set(Math.cos(r) * 60, 80, Math.sin(r) * 60);
    }

    snapshot() {
        this.renderer.render(this.scene, this.camera);
        return this.renderer.domElement.toDataURL("image/png");
    }

    // The counts and the material list for one thing. Given a set of objects it
    // describes those alone -- an item preview says what the ITEM is made of,
    // whether or not the body wearing it happens to be drawn.
    stats(objects) {
        const THREE = this.THREE;
        // an empty list is an answer ("this piece draws nothing"), not a reason
        // to fall back to describing the whole scene
        const roots = objects ? objects : [this.root];
        const out = { meshes: 0, tris: 0, verts: 0, materials: [], parts: [], textures: 0 };
        const mats = new Map();
        const texes = new Set();
        const walk = o => {
            const geo = o.geometry;
            if (!geo) return;
            // the outline hull is the same geometry drawn again, inside out; it is
            // how the piece is DRAWN, not what it is made of
            // the same goes for a bead the editor put there to aim something with
            if (o.userData && (o.userData.ffOutline || o.userData.ffEditorMarker)) return;
            const isMesh = o.isMesh || o.isInstancedMesh || o.isSkinnedMesh;
            if (!isMesh) return;
            const pos = geo.attributes && geo.attributes.position;
            if (!pos) return;
            const count = o.isInstancedMesh ? (o.count || 1) : 1;
            const idx = geo.index ? geo.index.count : pos.count;
            const tris = Math.floor(idx / 3) * count;
            out.meshes++;
            out.tris += tris;
            out.verts += pos.count * count;
            const list = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of list) {
                if (!m) continue;
                if (!mats.has(m.uuid)) mats.set(m.uuid, { mat: m, name: m.name || "", type: m.type || "", uses: 0 });
                mats.get(m.uuid).uses++;
                const maps = [];
                if (m.map) maps.push(m.map);
                if (m.uniforms) for (const k in m.uniforms) {
                    const v = m.uniforms[k] && m.uniforms[k].value;
                    if (v && v.isTexture) maps.push(v);
                }
                for (const t of maps) {
                    if (t.image && t.image.width === 1 && t.image.height === 1) continue;
                    texes.add(t.uuid);
                }
            }
            out.parts.push({
                name: o.name || (o.userData && (o.userData.ffMesh || o.userData.ffName)) || "part",
                tris: tris,
                verts: pos.count,
                skinned: !!o.isSkinnedMesh,
                material: (list[0] && (list[0].name || list[0].type)) || ""
            });
        };
        for (const root of roots) if (root) root.traverseVisible(walk);
        out.materials = Array.from(mats.values());
        out.textures = texes.size;
        const box = this.boxOf(roots);
        if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
        out.size = box.getSize(new THREE.Vector3());
        out.min = box.min.clone();
        out.max = box.max.clone();
        return out;
    }

    /*
     * Item icon mode.
     *
     * The game's icons are 64x64 pictures of the piece alone on nothing, so this
     * renders the SAME scene through a straight-on orthographic camera with the
     * wearer hidden, into a transparent buffer. Nothing about the model moves:
     * framing it is the camera's job (turn, pan, zoom), which leaves the fit
     * saved for the body exactly where it was.
     */
    post() {
        if (!this._post) this._post = { ...POST_DEFAULT };
        return this._post;
    }

    setPost(key, value) {
        const post = this.post();
        if (key in post) post[key] = value;
        return post;
    }

    applyPost(all) {
        this._post = { ...POST_DEFAULT, ...(all || {}) };
        return this._post;
    }

    /*
     * The picture, dressed: a background under it, a silhouette around it, a
     * shadow beneath, a glow over, and the tone moved about. The silhouette is
     * the image itself painted flat and stamped around the edges, which is how
     * a hand-drawn icon gets its line.
     */
    dressIcon(raw, target, px) {
        const post = this.post();

        // the render arrives larger than the picture; shrinking it is where the
        // smooth edge comes from, and everything below works on the result
        if (!this._work) this._work = document.createElement("canvas");
        const work = this._work;
        if (work.width !== px) { work.width = px; work.height = px; }
        const wctx = work.getContext("2d");
        wctx.setTransform(1, 0, 0, 1, 0, 0);
        wctx.globalCompositeOperation = "source-over";
        wctx.filter = "none";
        wctx.imageSmoothingEnabled = true;
        wctx.imageSmoothingQuality = "high";
        wctx.clearRect(0, 0, px, px);
        wctx.drawImage(raw, 0, 0, px, px);

        this.detailPass(wctx, px, post);

        const ctx = target.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
        ctx.filter = "none";
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, px, px);

        if (post.background) {
            ctx.fillStyle = post.background;
            ctx.fillRect(0, 0, px, px);
        }

        const ring = Math.max(0, Math.min(6, Number(post.outline) || 0));
        if (ring > 0) {
            // a flat line, not a soft one: the silhouette's alpha is cut to
            // on-or-off before it is stamped around the edge
            if (!this._silhouette) this._silhouette = document.createElement("canvas");
            const sil = this._silhouette;
            if (sil.width !== px) { sil.width = px; sil.height = px; }
            const sctx = sil.getContext("2d");
            sctx.setTransform(1, 0, 0, 1, 0, 0);
            sctx.globalCompositeOperation = "source-over";
            sctx.filter = "none";
            sctx.imageSmoothingEnabled = false;
            sctx.clearRect(0, 0, px, px);
            sctx.drawImage(work, 0, 0);

            const cut = sctx.getImageData(0, 0, px, px);
            const d = cut.data;
            const colour = this.colourBytes(post.outlineColour || "#000000");
            for (let i = 0; i < d.length; i += 4) {
                const on = d[i + 3] >= 110;
                d[i] = colour[0]; d[i + 1] = colour[1]; d[i + 2] = colour[2];
                d[i + 3] = on ? 255 : 0;
            }
            sctx.putImageData(cut, 0, 0);

            const step = Math.max(1, Math.round(ring));
            for (let a = 0; a < 8; a++) {
                const t = (a / 8) * Math.PI * 2;
                ctx.drawImage(sil, Math.round(Math.cos(t) * step), Math.round(Math.sin(t) * step));
            }
        }

        const shadow = Math.max(0, Math.min(8, Number(post.shadow) || 0));
        ctx.filter = shadow > 0
            ? "drop-shadow(0px " + shadow.toFixed(1) + "px " + (shadow * 0.8).toFixed(1) + "px rgba(0,0,0,0.55))"
            : "none";
        ctx.drawImage(work, 0, 0);
        ctx.filter = "none";

        const glow = Math.max(0, Math.min(1, Number(post.glow) || 0));
        if (glow > 0) {
            ctx.globalCompositeOperation = "lighter";
            ctx.globalAlpha = glow;
            ctx.filter = "blur(" + Math.max(1, px / 24).toFixed(1) + "px) brightness(1.4)";
            ctx.drawImage(work, 0, 0);
            ctx.filter = "none";
            ctx.globalAlpha = 1;
            ctx.globalCompositeOperation = "source-over";
        }

        const tone = [];
        if (Number(post.brightness) !== 1) tone.push("brightness(" + Number(post.brightness) + ")");
        if (Number(post.contrast) !== 1) tone.push("contrast(" + Number(post.contrast) + ")");
        if (Number(post.saturate) !== 1) tone.push("saturate(" + Number(post.saturate) + ")");
        if (tone.length) {
            if (!this._toned) this._toned = document.createElement("canvas");
            const tmp = this._toned;
            if (tmp.width !== px) { tmp.width = px; tmp.height = px; }
            const tctx = tmp.getContext("2d");
            tctx.setTransform(1, 0, 0, 1, 0, 0);
            tctx.globalCompositeOperation = "source-over";
            tctx.filter = "none";
            tctx.clearRect(0, 0, px, px);
            tctx.drawImage(target, 0, 0);
            ctx.clearRect(0, 0, px, px);
            ctx.filter = tone.join(" ");
            ctx.drawImage(tmp, 0, 0);
            ctx.filter = "none";
        }
    }

    colourBytes(hex) {
        const s = String(hex || "#000000").replace("#", "");
        const n = parseInt(s.length === 3 ? s.replace(/./g, c => c + c) : s, 16) | 0;
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    /*
     * Bringing the detail out, on the pixels that will be saved.
     *
     * Sharpen is an unsharp mask: the picture minus a blur of itself, which is
     * what makes a small render read as crisp rather than soft. Tones replace
     * the smooth fall of light with a few flat steps, the way the game's own
     * shading does, so a 64 pixel picture has shape instead of mush. Ink darkens
     * where the shading turns a corner, which is the line an artist would draw.
     *
     * All three leave alpha alone: the silhouette is decided by the render, not
     * by what is done to its colours.
     */
    detailPass(ctx, px, post) {
        const sharpen = Math.max(0, Math.min(2, Number(post.sharpen) || 0));
        const tones = Math.max(0, Math.min(6, Math.round(Number(post.tones) || 0)));
        const ink = Math.max(0, Math.min(1, Number(post.ink) || 0));
        if (!sharpen && tones < 2 && !ink) return;

        const img = ctx.getImageData(0, 0, px, px);
        const d = img.data;
        const at = (x, y) => (y * px + x) * 4;

        if (sharpen > 0) {
            const src = new Uint8ClampedArray(d);
            for (let y = 0; y < px; y++) {
                for (let x = 0; x < px; x++) {
                    const i = at(x, y);
                    if (!src[i + 3]) continue;
                    for (let ch = 0; ch < 3; ch++) {
                        const c = src[i + ch];
                        const l = src[at(Math.max(0, x - 1), y) + ch];
                        const r = src[at(Math.min(px - 1, x + 1), y) + ch];
                        const u = src[at(x, Math.max(0, y - 1)) + ch];
                        const b = src[at(x, Math.min(px - 1, y + 1)) + ch];
                        d[i + ch] = c + sharpen * (4 * c - l - r - u - b) * 0.25;
                    }
                }
            }
        }

        if (tones >= 2) {
            const steps = tones - 1;
            for (let i = 0; i < d.length; i += 4) {
                if (!d[i + 3]) continue;
                const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
                if (lum < 0.004) continue;
                const flat = Math.round(lum * steps) / steps;
                const k = flat / lum;
                d[i] = d[i] * k;
                d[i + 1] = d[i + 1] * k;
                d[i + 2] = d[i + 2] * k;
            }
        }

        if (ink > 0) {
            const src = new Uint8ClampedArray(d);
            const lumAt = (x, y) => {
                const i = at(Math.max(0, Math.min(px - 1, x)), Math.max(0, Math.min(px - 1, y)));
                return src[i + 3] ? (src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114) / 255 : -1;
            };
            for (let y = 0; y < px; y++) {
                for (let x = 0; x < px; x++) {
                    const i = at(x, y);
                    if (!d[i + 3]) continue;
                    const c = lumAt(x, y);
                    let biggest = 0;
                    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                        const n = lumAt(x + dx, y + dy);
                        // a neighbour outside the piece is the silhouette, which
                        // the outline draws; only inside edges are inked
                        if (n < 0) continue;
                        const diff = Math.abs(c - n);
                        if (diff > biggest) biggest = diff;
                    }
                    if (biggest < 0.06) continue;
                    const k = 1 - ink * Math.min(1, (biggest - 0.06) * 4);
                    d[i] = d[i] * k;
                    d[i + 1] = d[i + 1] * k;
                    d[i + 2] = d[i + 2] * k;
                }
            }
        }

        ctx.putImageData(img, 0, 0);
    }

    /*
     * The transform gizmo: three's own, the one every editor's arrows come
     * from, standing in the scene next to the piece. It moves, turns and sizes
     * the whole stage group, so the icon shows the piece exactly as it is posed
     * here and nothing about the item itself is touched.
     *
     * It is never in the picture: the icon pass hides it with the grid.
     */
    async attachGizmo(mode) {
        const THREE = this.THREE;
        if (!this.pivot) {
            this.pivot = new THREE.Object3D();
            this.pivot.name = "ffIconPivot";
            this.scene.add(this.pivot);
        }
        if (!this.gizmo) {
            window.FFThree = THREE;
            const mod = await import("/shared/vendor/transformcontrols.js?v=" + (window.__mdledV || "1"));
            const tc = new mod.TransformControls(this.camera, this.renderer.domElement);
            tc.setSize(0.9);
            tc.addEventListener("dragging-changed", e => { this.controls.enabled = !e.value; });
            // the handle is an empty standing in the middle of the piece; what it
            // is dragged into is applied to the stage group about that same point
            tc.addEventListener("objectChange", () => this.poseFromPivot());
            const helper = tc.getHelper ? tc.getHelper() : tc;
            this.scene.add(helper);
            this.gizmo = tc;
            this.gizmoHelper = helper;
        }
        this.centrePivot();
        this.gizmo.attach(this.pivot);
        this.setGizmoMode(mode || "translate");
        this.gizmoHelper.visible = true;
        return this.gizmo;
    }

    /*
     * Put the handle where the piece is.
     *
     * The stage group's own origin is the middle of the world, which is nowhere
     * near a hat hanging off a head, so a gizmo on the group itself lands in
     * empty space. The pivot is measured from the piece as it stands unposed,
     * and every pose is then read as a turn about THAT point.
     */
    centrePivot() {
        const THREE = this.THREE;
        if (!this.pivot) return;
        const wasPosed = this.pose();
        this.resetPoseOnly();
        const box = this.boxOf(this.iconObjects && this.iconObjects.length ? this.iconObjects : [this.root]);
        this.pivotAt = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
        this.applyPoseOnly(wasPosed);
        this.pivotToPose();
    }

    // the handle, put back where the current pose leaves the middle of the piece
    pivotToPose() {
        const THREE = this.THREE;
        if (!this.pivot || !this.pivotAt) return;
        this.pivot.quaternion.copy(this.root.quaternion);
        this.pivot.scale.copy(this.root.scale);
        const moved = this.pivotAt.clone().applyMatrix4(
            new THREE.Matrix4().compose(new THREE.Vector3(), this.root.quaternion, this.root.scale));
        this.pivot.position.copy(this.root.position).add(moved);
        this.pivot.updateMatrixWorld(true);
    }

    // and the other way: the handle has been dragged, so the group follows it
    // about the pivot -- M = T(handle) . R . S . T(-centre)
    poseFromPivot() {
        const THREE = this.THREE;
        if (!this.pivot || !this.pivotAt) return;
        const moved = this.pivotAt.clone().applyMatrix4(
            new THREE.Matrix4().compose(new THREE.Vector3(), this.pivot.quaternion, this.pivot.scale));
        this.root.quaternion.copy(this.pivot.quaternion);
        this.root.scale.copy(this.pivot.scale);
        this.root.position.copy(this.pivot.position).sub(moved);
    }

    setGizmoMode(mode) {
        if (!this.gizmo) return;
        if (mode === "off") { this.gizmoHelper.visible = false; return; }
        this.gizmo.setMode(mode);
        this.gizmoHelper.visible = true;
    }

    detachGizmo() {
        if (!this.gizmo) return;
        this.gizmo.detach();
        this.gizmoHelper.visible = false;
        this.controls.enabled = true;
    }

    // What the gizmo has done to the piece, and putting it back.
    resetPose() {
        this.resetPoseOnly();
        this.pivotToPose();
    }

    resetPoseOnly() {
        this.root.position.set(0, 0, 0);
        this.root.quaternion.identity();
        this.root.scale.set(1, 1, 1);
        this.root.updateMatrixWorld(true);
    }

    pose() {
        return {
            position: this.root.position.toArray(),
            quaternion: this.root.quaternion.toArray(),
            scale: this.root.scale.toArray()
        };
    }

    applyPose(p) {
        if (!p) return this.resetPose();
        this.applyPoseOnly(p);
        this.pivotToPose();
    }

    applyPoseOnly(p) {
        if (!p) return this.resetPoseOnly();
        this.root.position.fromArray(p.position);
        this.root.quaternion.fromArray(p.quaternion);
        this.root.scale.fromArray(p.scale);
        this.root.updateMatrixWorld(true);
    }

    startIcon(objects) {
        const THREE = this.THREE;
        this.iconObjects = (objects && objects.length) ? objects : (this.content ? this.content.objects : [this.root]);
        if (this.pivot) this.centrePivot();
        this.iconOn = true;
        // a fresh piece is looked at straight on, and stays that way until it is
        // aimed by hand: the viewport's camera is for looking around, not for
        // deciding what the icon is
        this.icon = this.icon || this.freshIcon();
        if (!this.iconCam) this.iconCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20000);
        this.pegIcon();
        return this.icon;
    }

    /*
     * Aim the icon the way the big view is aimed.
     *
     * The 3D view is the comfortable place to turn a piece over -- drag to
     * orbit, wheel to zoom, right drag to slide -- so the icon can simply take
     * that camera's angle, distance and offset and turn them into its own flat
     * framing. Roll is left alone: the orbit has none to give.
     */
    adoptView() {
        const THREE = this.THREE;
        const anchor = this.iconAnchorOr();
        const centre = anchor.centre.clone();
        const radius = anchor.radius;
        const icon = this.icon || (this.icon = this.freshIcon());

        const cam = this.camera;
        const target = this.controls.target;
        cam.updateMatrixWorld();

        const dir = cam.position.clone().sub(target).normalize();
        const round = (v, n) => Math.round(v * n) / n;
        icon.rot[0] = Math.max(-89, Math.min(89, round(Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180 / Math.PI, 10)));
        icon.rot[1] = round(Math.atan2(dir.x, dir.z) * 180 / Math.PI, 10);

        // how much of the world the perspective view shows at the target, turned
        // into the flat camera's half-height
        const dist = Math.max(0.001, cam.position.distanceTo(target));
        const half = Math.max(0.001, dist * Math.tan(cam.fov * 0.5 * Math.PI / 180));
        icon.zoom = Math.max(0.2, Math.min(4, round(radius * 1.12 / half, 1000)));

        const fit = radius * 1.12 / icon.zoom;
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
        const offset = target.clone().sub(centre);
        icon.pan[0] = Math.max(-1, Math.min(1, round(-offset.dot(right) / fit, 1000)));
        icon.pan[1] = Math.max(-1, Math.min(1, round(-offset.dot(up) / fit, 1000)));
        return icon;
    }

    /*
     * Where the icon's camera stands, decided ONCE.
     *
     * It used to be measured from the piece every frame, which meant the shot
     * chased whatever the piece was doing: growing it with the gizmo grew the
     * frame to match and nothing appeared to happen. The camera is a fixed
     * thing now -- a point to look at and a size to see -- and moving the piece
     * moves it in the picture, which is the point.
     */
    pegIcon() {
        const THREE = this.THREE;
        const box = this.boxOf(this.iconObjects && this.iconObjects.length ? this.iconObjects : [this.root]);
        if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
        this.iconAnchor = {
            centre: box.getCenter(new THREE.Vector3()),
            radius: Math.max(0.001, box.getSize(new THREE.Vector3()).length() * 0.5)
        };
        return this.iconAnchor;
    }

    iconAnchorOr() {
        return this.iconAnchor || this.pegIcon();
    }

    stopIcon() {
        this.iconOn = false;
        this.iconObjects = null;
        this.detachGizmo();
    }

    /*
     * The framing the flat camera uses: where it stands, how much it sees, and
     * the roll the orbit cannot give. The camera writes most of it every frame
     * while it is driving the icon.
     */
    freshIcon() {
        return { pan: [0, 0], rot: [0, 0, 0], zoom: 1 };
    }

    setIcon(field, index, value) {
        if (!this.icon) this.icon = this.freshIcon();
        if (field === "zoom") this.icon.zoom = value > 0 ? value : 1;
        else this.icon[field][index] = value;
    }

    resetIcon() {
        this.icon = this.freshIcon();
        return this.icon;
    }

    aimIcon(size) {
        const THREE = this.THREE;
        const anchor = this.iconAnchorOr();
        const c = anchor.centre.clone();
        const radius = anchor.radius;
        const fit = radius * 1.12 / (this.icon.zoom > 0 ? this.icon.zoom : 1);

        const yaw = this.icon.rot[1] * Math.PI / 180;
        const pitch = Math.max(-89, Math.min(89, this.icon.rot[0])) * Math.PI / 180;
        const roll = this.icon.rot[2] * Math.PI / 180;

        const dir = new THREE.Vector3(
            Math.sin(yaw) * Math.cos(pitch),
            Math.sin(pitch),
            Math.cos(yaw) * Math.cos(pitch)
        );
        const cam = this.iconCam;
        cam.left = -fit; cam.right = fit; cam.top = fit; cam.bottom = -fit;
        cam.near = 0.01;
        cam.far = radius * 40 + 10;
        cam.position.copy(c).addScaledVector(dir, radius * 8 + 1);
        cam.up.set(Math.sin(roll), Math.cos(roll), 0);
        cam.lookAt(c);

        // pan slides the picture, so it is applied across the camera's own axes
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
        cam.position.addScaledVector(right, -this.icon.pan[0] * fit);
        cam.position.addScaledVector(up, -this.icon.pan[1] * fit);
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);
        return size;
    }

    // Draw the icon into a canvas of its own. Alpha is kept, because an item
    // icon sits on whatever the interface behind it is.
    drawIcon(canvas, size) {
        if (!this.iconOn || !canvas) return false;
        const THREE = this.THREE;
        const px = size || 64;
        const hi = px * superSample(px);
        // one target per size: the panel draws the icon at its true size AND a
        // bigger one to work in, so a single target would be rebuilt every frame
        if (!this.iconTargets) this.iconTargets = {};
        if (!this.iconTargets[hi]) this.iconTargets[hi] = new THREE.WebGLRenderTarget(hi, hi, { depthBuffer: true, samples: SAMPLES });
        this.iconRT = this.iconTargets[hi];
        if (!this.iconBuf || this.iconBuf.length !== hi * hi * 4) this.iconBuf = new Uint8Array(hi * hi * 4);

        this.aimIcon(hi);

        const hide = this.content && this.content.setBody;
        const wasShown = !!this.bodyShown;
        if (hide && wasShown) hide(false);

        // the ground grid and the bounds box belong to the workshop, not to the icon
        const gridWas = this.grid && this.grid.visible;
        const boxWas = this.boxHelper.visible;
        const gizmoWas = this.gizmoHelper && this.gizmoHelper.visible;
        const pivotWas = this.pivot && this.pivot.visible;
        if (this.pivot) this.pivot.visible = false;
        if (this.grid) this.grid.visible = false;
        this.boxHelper.visible = false;
        if (this.gizmoHelper) this.gizmoHelper.visible = false;

        const r = this.renderer;
        const savedRT = r.getRenderTarget();
        const savedColor = new THREE.Color();
        r.getClearColor(savedColor);
        const savedAlpha = r.getClearAlpha();
        const savedAuto = r.autoClear;
        let ok = true;
        r.setRenderTarget(this.iconRT);
        r.setClearColor(0x000000, 0);
        r.autoClear = true;
        r.clear();
        try { r.render(this.scene, this.iconCam); } catch (e) { ok = false; }
        // switching away resolves the multisampled buffer; reading before that
        // would hand back what the resolve has not written yet
        r.setRenderTarget(savedRT);
        if (ok) r.readRenderTargetPixels(this.iconRT, 0, 0, hi, hi, this.iconBuf);
        r.setClearColor(savedColor, savedAlpha);
        r.autoClear = savedAuto;
        if (this.grid) this.grid.visible = !!gridWas;
        this.boxHelper.visible = boxWas;
        if (this.gizmoHelper) this.gizmoHelper.visible = !!gizmoWas;
        if (this.pivot) this.pivot.visible = !!pivotWas;
        if (hide && wasShown) hide(true);
        if (!ok) return false;

        if (canvas.width !== px) { canvas.width = px; canvas.height = px; }

        // the render lands on a canvas of its own first, so the pass below has
        // something to read while it paints the finished picture
        if (!this._rawIcon) this._rawIcon = document.createElement("canvas");
        const raw = this._rawIcon;
        if (raw.width !== hi) { raw.width = hi; raw.height = hi; }
        const rctx = raw.getContext("2d");
        const img = rctx.createImageData(hi, hi);
        for (let y = 0; y < hi; y++) {
            const src = (hi - 1 - y) * hi * 4, dst = y * hi * 4;
            for (let i = 0; i < hi * 4; i++) img.data[dst + i] = this.iconBuf[src + i];
        }
        rctx.putImageData(img, 0, 0);

        this.dressIcon(raw, canvas, px);
        return true;
    }

    iconPng(size) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size || 64;
        return this.drawIcon(canvas, size || 64) ? canvas.toDataURL("image/png") : null;
    }

    ensureRT() {
        if (!this.rt) this.rt = new this.THREE.WebGLRenderTarget(THUMB, THUMB, { depthBuffer: true, samples: SAMPLES });
        return this.rt;
    }

    readThumb(flipAlpha) {
        const img = this.thumbCtx.createImageData(THUMB, THUMB);
        for (let y = 0; y < THUMB; y++) {
            const src = (THUMB - 1 - y) * THUMB * 4, dst = y * THUMB * 4;
            for (let i = 0; i < THUMB * 4; i++) img.data[dst + i] = this.thumbBuf[src + i];
            if (flipAlpha) for (let x = 0; x < THUMB; x++) img.data[dst + x * 4 + 3] = 255;
        }
        this.thumbCtx.putImageData(img, 0, 0);
        return this.thumbCanvas.toDataURL("image/png");
    }

    withTarget(fn, clear) {
        const THREE = this.THREE;
        const r = this.renderer;
        this.ensureRT();
        const savedRT = r.getRenderTarget();
        const savedColor = new THREE.Color();
        r.getClearColor(savedColor);
        const savedAlpha = r.getClearAlpha();
        const savedAuto = r.autoClear;
        r.setRenderTarget(this.rt);
        r.setClearColor(clear, 1);
        r.autoClear = true;
        r.clear();
        let ok = true;
        try { fn(); } catch (e) { ok = false; }
        r.setRenderTarget(savedRT);
        if (ok) r.readRenderTargetPixels(this.rt, 0, 0, THUMB, THUMB, this.thumbBuf);
        r.setClearColor(savedColor, savedAlpha);
        r.autoClear = savedAuto;
        return ok;
    }

    thumbOf(objects) {
        const THREE = this.THREE;
        if (!objects || !objects.length) return null;
        for (const o of objects) this.thumbHolder.add(o);
        const box = this.boxOf(objects);
        const empty = box.isEmpty() || box.getSize(new THREE.Vector3()).length() < 0.001;
        if (empty) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
        const c = box.getCenter(new THREE.Vector3());
        const s = box.getSize(new THREE.Vector3());
        const rad = Math.max(0.3, s.length() * 0.5);
        const dist = rad / Math.tan(this.thumbCam.fov * 0.5 * Math.PI / 180) * 1.2;
        this.thumbCam.near = Math.max(0.02, dist * 0.01);
        this.thumbCam.far = dist * 6 + rad * 6;
        this.thumbCam.position.set(c.x + dist * 0.62, c.y + dist * 0.5, c.z + dist * 0.62);
        this.thumbCam.updateProjectionMatrix();
        this.thumbCam.lookAt(c);
        const ok = this.withTarget(() => this.renderer.render(this.thumbScene, this.thumbCam), 0x07181f);
        this.thumbHolder.clear();
        return ok ? this.readThumb(false) : null;
    }

    textureThumb(tex) {
        const THREE = this.THREE;
        if (!tex) return null;
        const scene = new THREE.Scene();
        const cam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
        cam.position.set(0, 0, 1);
        cam.lookAt(0, 0, 0);
        const mat = new THREE.MeshBasicMaterial({ map: tex, depthTest: false });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        scene.add(quad);
        const ok = this.withTarget(() => this.renderer.render(scene, cam), 0x000000);
        quad.geometry.dispose();
        mat.dispose();
        return ok ? this.readThumb(true) : null;
    }

    /*
     * A material's texture as a PNG, at the size it really is.
     *
     * The bundles hand out compressed (DDS) textures, whose pixels nothing on
     * the page can read: there is no image behind them, only blocks the GPU
     * knows how to unpack. So the only way to get one out is to draw it and
     * read the frame back, which is what this does -- one quad, a target the
     * size of the texture, and the rows turned the right way up afterwards.
     * The renderer writes no colour conversion (its output space is linear), so
     * what comes back is what the bundle holds.
     */
    exportTexture(tex, cap) {
        const THREE = this.THREE;
        if (!tex) return null;
        const limit = cap || 4096;
        const img = tex.image || {};
        const w = Math.max(1, Math.min(limit, Math.round(img.width) || 256));
        const h = Math.max(1, Math.min(limit, Math.round(img.height) || 256));

        // the uv transform belongs to how the model uses the texture, not to
        // the texture, so it is put aside for the readback and given back after
        const held = { ox: tex.offset.x, oy: tex.offset.y, rx: tex.repeat.x, ry: tex.repeat.y, rot: tex.rotation };
        tex.offset.set(0, 0);
        tex.repeat.set(1, 1);
        tex.rotation = 0;

        const rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false });
        const scene = new THREE.Scene();
        const cam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
        cam.position.set(0, 0, 1);
        cam.lookAt(0, 0, 0);
        const mat = new THREE.MeshBasicMaterial({ map: tex, depthTest: false });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
        scene.add(quad);

        const r = this.renderer;
        const savedRT = r.getRenderTarget();
        const savedColor = new THREE.Color();
        r.getClearColor(savedColor);
        const savedAlpha = r.getClearAlpha();
        let ok = true;
        const buf = new Uint8Array(w * h * 4);
        try {
            r.setRenderTarget(rt);
            r.setClearColor(0x000000, 0);
            r.clear();
            r.render(scene, cam);
            r.readRenderTargetPixels(rt, 0, 0, w, h, buf);
        } catch (e) { ok = false; }
        r.setRenderTarget(savedRT);
        r.setClearColor(savedColor, savedAlpha);

        quad.geometry.dispose();
        mat.dispose();
        rt.dispose();
        tex.offset.set(held.ox, held.oy);
        tex.repeat.set(held.rx, held.ry);
        tex.rotation = held.rot;
        if (!ok) return null;

        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        const out = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++) {
            const src = (h - 1 - y) * w * 4, dst = y * w * 4;
            for (let i = 0; i < w * 4; i++) out.data[dst + i] = buf[src + i];
        }
        ctx.putImageData(out, 0, 0);
        return { url: canvas.toDataURL("image/png"), width: w, height: h };
    }

    /*
     * Move the picture into another box, canvas and all.
     *
     * A window that wants a 3D view of its own would otherwise need a second
     * renderer, and a second WebGL context is the one thing this editor does
     * not spend: the browser hands out a handful of them and then starts
     * taking the oldest back. The canvas is moved instead, and the observer
     * that watches for a resize moves with it.
     */
    reparent(host) {
        if (!host || host === this.host) return;
        host.appendChild(this.renderer.domElement);
        this.host = host;
        if (this.ro) { this.ro.disconnect(); this.ro.observe(host); }
        this.sizeW = 0;
        this.sizeH = 0;
        this.resize();
    }

    resize() {
        const w = Math.round(this.host.clientWidth);
        const h = Math.round(this.host.clientHeight);
        if (w < 2 || h < 2) return;
        if (w === this.sizeW && h === this.sizeH) return;
        this.sizeW = w;
        this.sizeH = h;
        this.renderer.setSize(w, h, false);
        this.renderer.domElement.style.width = "100%";
        this.renderer.domElement.style.height = "100%";
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    dispose() {
        this.disposed = true;
        if (this.raf) cancelAnimationFrame(this.raf);
        window.removeEventListener("resize", this.onResize);
        if (this.ro) this.ro.disconnect();
        this.clear();
        this.detachGizmo();
        if (this.gizmo && this.gizmo.dispose) { try { this.gizmo.dispose(); } catch (e) { } }
        this.controls.dispose();
        if (this.rt) this.rt.dispose();
        for (const k in this.iconTargets || {}) this.iconTargets[k].dispose();
        try { this.renderer.dispose(); } catch (e) { }
        try { this.renderer.forceContextLoss(); } catch (e) { }
        if (this.renderer.domElement.parentNode) this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
    }
}
