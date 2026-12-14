import { api } from "./env.js";

export const BUNDLE = "Effects.resourceFile";

export const GEN_TYPES = [
    [0, "point"], [1, "inverse point"], [2, "box"],
    [3, "X ring"], [4, "Z ring"], [5, "Y ring"],
    [6, "X ring, inward"], [7, "Z ring, inward"], [8, "Y ring, inward"],
    [9, "X ring, outward"], [10, "Z ring, outward"], [11, "Y ring, outward"],
    [12, "trail"]
];

export const BILLBOARDS = [
    [0, "faces the camera"], [1, "mode 1"], [2, "mode 2"], [3, "mode 3"],
    [4, "flat on the ground"], [5, "upright, turns to the camera"]
];

export class Sources {
    constructor(E, stage) {
        this.E = E;
        this.THREE = E.THREE;
        this.FFE = E.FFEffects;
        this.stage = stage;
        this.catP = null;
        this.propsP = null;
        this.texP = null;
        this.customBase = 10000;
        this.blends = [];
    }

    catalog() {
        if (!this.catP) this.catP = this.FFE.catalog(BUNDLE);
        return this.catP;
    }

    props() {
        if (!this.propsP) this.propsP = api.effects();
        return this.propsP;
    }

    forgetProps() { this.propsP = null; }

    async list() {
        const [cat, d] = await Promise.all([this.catalog(), this.props()]);
        const props = d.props || {};
        const uses = d.uses || {};
        this.customBase = d.customBase || 10000;
        this.blends = d.blends || [];
        const byId = {};
        const stock = cat.filter(c => c.layers > 0 || c.nif).map(c => Object.assign({}, c, {
            kind: "stock",
            id2: "es:" + c.id,
            label: c.name || ("ES[" + c.id + "]"),
            doc: props[String(c.id)] || null,
            uses: uses[String(c.id)] || []
        }));
        for (const s of stock) byId[s.id] = s;
        const custom = [];
        for (const k of Object.keys(props)) {
            const id = Number(k);
            if (!(id >= this.customBase)) continue;
            const doc = props[k];
            const base = byId[doc.base | 0] || null;
            custom.push({
                kind: "custom",
                id,
                id2: "es:" + id,
                key: this.FFE.esKey(id),
                label: doc.name || ("Custom " + id),
                name: doc.name || "",
                base: doc.base | 0,
                baseEntry: base,
                layers: base ? base.layers : 0,
                maxTimer: base ? base.maxTimer : 0,
                longestLifeTime: base ? base.longestLifeTime : 0,
                nif: base ? base.nif : false,
                script: true,
                doc,
                uses: uses[k] || []
            });
        }
        custom.sort((a, b) => a.id - b.id);
        this.FFE.setOverrides(props);
        return { stock, custom, props, uses };
    }

    raw(id) { return this.FFE.loadRaw(BUNDLE, this.FFE.esKey(id)); }

    async build(entry, doc) {
        const FFE = this.FFE;
        const THREE = this.THREE;
        FFE.setOverride(entry.id, doc && Object.keys(doc).length ? doc : null);
        const spec = await FFE.load(BUNDLE, entry.key);
        if (!spec) return null;
        const fx = new FFE.FX(spec, 1);
        fx.setTransform(0, 0, 0, 0);
        fx.setEmit(true);
        const right = new THREE.Vector3(1, 0, 0);
        const cam = this.stage.camera;
        const state = { speed: 1, loop: true, emit: true, paused: false, gap: 0.5, wait: 0, done: false, clock: 0 };
        const script = spec.script || null;
        const duration = script && script.maxTimer > 0 ? script.maxTimer + (script.longestLifeTime || 0) : 0;
        const STEP = 1 / 60;
        const restart = () => { fx.clear(); fx.setEmit(state.emit); state.wait = 0; state.done = false; state.clock = 0; };
        const advance = dt => {
            cam.updateMatrixWorld();
            right.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
            fx.update(dt, right);
            state.clock += Math.min(dt, 0.1);
        };
        return {
            objects: [fx.group],
            fx,
            spec,
            state,
            duration,
            onFrame: dt => {
                if (state.paused) return;
                if (state.done) {
                    state.wait += dt;
                    if (state.loop && state.wait >= state.gap) restart();
                    return;
                }
                advance(dt * state.speed);
                if (duration > 0 && fx.finished()) state.done = true;
            },
            step: () => { state.paused = true; advance(STEP); if (duration > 0 && fx.finished()) state.done = true; },
            seek: t => {
                state.paused = true;
                restart();
                const end = Math.max(0, Math.min(t, duration > 0 ? duration : 30));
                let at = 0;
                while (at + STEP <= end) { advance(STEP); at += STEP; }
                if (end - at > 1e-4) advance(end - at);
                if (duration > 0 && fx.finished()) state.done = true;
            },
            age: () => state.clock,
            replay: () => { restart(); state.paused = false; },
            setPaused: on => { state.paused = !!on; },
            setEmit: on => { state.emit = !!on; fx.setEmit(!!on); },
            alive: () => {
                let n = 0;
                for (const st of fx.emitters) n += st.trail ? 0 : st.n;
                return n;
            },
            dispose: () => { try { fx.dispose(); } catch (e) { } }
        };
    }

    async mannequin(gender) {
        const recipe = await api.mannequin(gender);
        const holder = new this.THREE.Group();
        const builder = new this.E.FFAvatar.Builder(holder);
        builder.forGui = true;
        await builder.load(recipe);
        await builder.loadAnimations(["stand1"]);
        if (builder.hasAnim("stand1")) builder.playAnim("stand1");
        return {
            object: holder,
            onFrame: dt => builder.updateAnim(dt),
            dispose: () => { try { builder.clear(); } catch (e) { } }
        };
    }

    textures() {
        if (!this.texP) this.texP = api.textures().then(d => d.textures || []).catch(() => []);
        return this.texP;
    }

    forgetTextures() { this.texP = null; }
}
