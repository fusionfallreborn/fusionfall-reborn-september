const PRESETS = {
    Noon: [[0.55, 0.72, 0.95], [1.00, 0.98, 0.92], 1.0],
    Sunny: [[0.62, 0.80, 1.00], [1.00, 0.97, 0.88], 0.7],
    Sunset: [[0.95, 0.55, 0.35], [1.00, 0.78, 0.58], 2.0],
    Dawn: [[0.88, 0.62, 0.62], [0.95, 0.85, 0.80], 1.6],
    Night: [[0.06, 0.09, 0.20], [0.40, 0.46, 0.72], 2.6],
    Overcast: [[0.60, 0.63, 0.68], [0.72, 0.75, 0.80], 2.2],
    Foggy: [[0.76, 0.79, 0.82], [0.85, 0.88, 0.92], 6.0],
    Toxic: [[0.42, 0.70, 0.35], [0.60, 0.90, 0.45], 3.0],
    Diving: [[0.20, 0.50, 0.58], [0.42, 0.72, 0.78], 4.0]
};

const GRADE_PRESETS = {
    None: { sat: 1, con: 1, bri: 1, tint: [1, 1, 1], tintamt: 0, vig: 0, vigsoft: 0.5 },
    Gray: { sat: 0, con: 1, bri: 1, tint: [1, 1, 1], tintamt: 0, vig: 0, vigsoft: 0.5 },
    Sepia: { sat: 0, con: 1.05, bri: 1.05, tint: [1, 0.82, 0.55], tintamt: 1, vig: 0, vigsoft: 0.5 },
    Night: { sat: 0.55, con: 1.05, bri: 0.7, tint: [0.5, 0.6, 1], tintamt: 0.7, vig: 0.4, vigsoft: 0.5 },
    Punchy: { sat: 1.3, con: 1.25, bri: 1, tint: [1, 1, 1], tintamt: 0, vig: 0, vigsoft: 0.5 }
};

const FX_DEFS = {
    0: { name: "None", params: [] },
    1: { name: "Chroma", params: [["Strength", 0, 0.03], ["Radial", 0, 1]], color: false, preset: [0.012, 0.4, 0, 0], col: [1, 1, 1] },
    2: { name: "CRT", params: [["Lines", 0, 1], ["Density", 100, 1200], ["Curve", 0, 0.4], ["Scroll", -5, 5]], color: true, preset: [0.5, 600, 0.15, 1], col: [0.9, 1, 0.9] },
    3: { name: "Heat", params: [["Amount", 0, 0.03], ["Freq", 5, 80], ["Speed", 0, 8]], color: false, preset: [0.008, 30, 3, 0], col: [1, 1, 1] },
    4: { name: "NVis", params: [["Gain", 0.5, 3], ["Noise", 0, 0.5], ["Scanline", 0, 1], ["Vignette", 0, 1]], color: true, preset: [1.6, 0.15, 0.5, 0.5], col: [0.2, 1, 0.2] }
};

function fmt(f) { const s = (Math.round(f * 10000) / 10000).toString(); return s === "-0" ? "0" : s; }
function col(c) { return "[" + fmt(c[0]) + "," + fmt(c[1]) + "," + fmt(c[2]) + "]"; }

export class EnvTool {
    constructor(core) {
        this.core = core;
        this.reset();
    }

    reset() {
        this.set = false;
        this.fog = [0.5, 0.5, 0.5];
        this.light = [1, 1, 1];
        this.depth = 1;
        this.bloomOn = false; this.bloom = 1.5; this.bloomCol = [1, 1, 1];
        this.ambientOn = false; this.ambient = [0, 0, 0];
        this.grade = Object.assign({}, GRADE_PRESETS.None, { tint: [1, 1, 1] });
        this.fx = { type: 0, p: [0, 0, 0, 0], col: [1, 1, 1] };
        this.weather = { type: 0, speed: 2, amount: 40, size: 0.15, sizernd: 0, tex: 0, texname: "" };
    }

    baked() {
        const st = this.core.st;
        const c = st && st.colorsBaked;
        if (!c) return { fog: [0.5, 0.5, 0.5], light: [1, 1, 1], depth: 1 };
        return { fog: [c.fog.r, c.fog.g, c.fog.b], light: [c.light.r, c.light.g, c.light.b], depth: c.fogDepth };
    }

    seed(env) {
        this.reset();
        if (!env) { this.setDefault(); this.set = false; this.apply(); return; }
        const b = this.baked();
        const rd = (a, d) => Array.isArray(a) && a.length >= 3 ? [+a[0], +a[1], +a[2]] : d;
        this.fog = rd(env.fog, b.fog);
        this.light = rd(env.light, b.light);
        this.depth = typeof env.depth === "number" ? env.depth : b.depth;
        if (env.bloom !== undefined) { this.bloomOn = true; this.bloom = +env.bloom; this.bloomCol = rd(env.bloomcol, [1, 1, 1]); }
        if (env.ambient !== undefined) { this.ambientOn = true; this.ambient = rd(env.ambient, [0, 0, 0]); }
        if (env.grade) {
            const g = env.grade;
            this.grade = { sat: +g.sat || 0, con: +g.con || 0, bri: +g.bri || 0, tint: rd(g.tint, [1, 1, 1]),
                           tintamt: +g.tintamt || 0, vig: +g.vig || 0, vigsoft: g.vigsoft === undefined ? 0.5 : +g.vigsoft };
        }
        if (env.fx && env.fx.type) {
            const p = Array.isArray(env.fx.p) ? env.fx.p.slice(0, 4).map(Number) : [];
            while (p.length < 4) p.push(0);
            this.fx = { type: env.fx.type | 0, p: p, col: rd(env.fx.col, [1, 1, 1]) };
        }
        if (env.weather && env.weather.type) {
            const w = env.weather;
            this.weather = { type: w.type | 0, speed: w.speed === undefined ? 2 : +w.speed, amount: w.amount === undefined ? 40 : +w.amount,
                             size: w.size === undefined ? 0.15 : +w.size, sizernd: +w.sizernd || 0, tex: w.tex | 0, texname: w.texname || "" };
        }
        this.set = true;
        this.apply();
    }

    setDefault() {
        const b = this.baked();
        this.fog = b.fog.slice(); this.light = b.light.slice(); this.depth = b.depth;
    }

    state() {
        return { set: this.set, fog: this.fog, light: this.light, depth: this.depth, bloomOn: this.bloomOn, bloom: this.bloom,
                 bloomCol: this.bloomCol, ambientOn: this.ambientOn, ambient: this.ambient, grade: this.grade, fx: this.fx,
                 weather: this.weather, presets: Object.keys(PRESETS), gradePresets: Object.keys(GRADE_PRESETS), fxDefs: FX_DEFS };
    }

    update(patch) {
        Object.assign(this, patch);
        this.set = true;
        this.apply();
        this.core.markDirty();
    }

    preset(name) {
        const p = PRESETS[name];
        if (!p) return;
        this.fog = p[0].slice(); this.light = p[1].slice(); this.depth = p[2];
        this.set = true;
        this.apply();
        this.core.markDirty();
    }

    gradePreset(name) {
        const g = GRADE_PRESETS[name];
        if (!g) return;
        this.grade = Object.assign({}, g, { tint: g.tint.slice() });
        this.set = true;
        this.apply();
        this.core.markDirty();
    }

    fxPreset(type) {
        const d = FX_DEFS[type];
        if (!d) return;
        this.fx = { type: type | 0, p: d.preset ? d.preset.slice() : [0, 0, 0, 0], col: d.col ? d.col.slice() : [1, 1, 1] };
        this.set = true;
        this.apply();
        this.core.markDirty();
    }

    resetAll() {
        this.reset();
        this.setDefault();
        this.set = false;
        this.apply();
        this.core.markDirty();
    }

    docEnv() {
        if (!this.set) return null;
        const env = { fog: this.fog.slice(), sky: this.fog.slice(), light: this.light.slice(), depth: this.depth };
        if (this.bloomOn) { env.bloom = this.bloom; env.bloomcol = this.bloomCol.slice(); }
        if (this.ambientOn) env.ambient = this.ambient.slice();
        env.grade = Object.assign({}, this.grade, { tint: this.grade.tint.slice() });
        if (this.fx.type) env.fx = { type: this.fx.type, p: this.fx.p.slice(), col: this.fx.col.slice() };
        env.weather = Object.assign({}, this.weather);
        return env;
    }

    apply() {
        const core = this.core;
        if (!core.map || !core.st) return;
        core.map.setDongEnv(core.dong.x, core.dong.y, this.docEnv());
        const cam = core.gameCam();
        core.map.applyAmbience({ x: cam.x, z: cam.z });
    }

    encode() {
        if (!this.set) return null;
        const g = this.grade, fx = this.fx, w = this.weather;
        let s = "{\"fog\":" + col(this.fog) + ",\"sky\":" + col(this.fog) + ",\"light\":" + col(this.light) + ",\"depth\":" + fmt(this.depth);
        if (this.bloomOn) s += ",\"bloom\":" + fmt(this.bloom) + ",\"bloomcol\":" + col(this.bloomCol);
        if (this.ambientOn) s += ",\"ambient\":" + col(this.ambient);
        s += ",\"grade\":{\"sat\":" + fmt(g.sat) + ",\"con\":" + fmt(g.con) + ",\"bri\":" + fmt(g.bri) + ",\"tintamt\":" + fmt(g.tintamt) +
             ",\"vig\":" + fmt(g.vig) + ",\"vigsoft\":" + fmt(g.vigsoft) + ",\"tint\":" + col(g.tint) + "}";
        if (fx.type) s += ",\"fx\":{\"type\":" + (fx.type | 0) + ",\"p\":[" + fx.p.map(fmt).join(",") + "],\"col\":" + col(fx.col) + "}";
        s += ",\"weather\":{\"type\":" + (w.type | 0) + ",\"speed\":" + fmt(w.speed) + ",\"amount\":" + fmt(w.amount) + ",\"size\":" + fmt(w.size) +
             ",\"sizernd\":" + fmt(w.sizernd) + ",\"tex\":" + (w.tex | 0) + ",\"texname\":\"" + String(w.texname || "").replace(/["\\]/g, "") + "\"}";
        return s + "}";
    }

    frame() {}
}

export { PRESETS, GRADE_PRESETS, FX_DEFS };
