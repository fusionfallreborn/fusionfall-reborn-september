import { esc, h, btn, clone, prune } from "./env.js";
import { section, kv, note, numField, vecField, boolField, selectField, textField, colorField, usesList } from "./fields.js";
import { GEN_TYPES, BILLBOARDS } from "./sources.js";

const WHITE = [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]];

function mapOf(mat) {
    if (!mat) return null;
    if (mat.uniforms && mat.uniforms.map) return mat.uniforms.map.value || null;
    return mat.map || null;
}

function rampOf(colors) {
    if (!colors) return null;
    const out = [];
    for (let k = 0; k < 5; k++) out.push([colors[k * 4], colors[k * 4 + 1], colors[k * 4 + 2], colors[k * 4 + 3]]);
    return out;
}

function blendOf(mat, THREE) {
    if (!mat) return "";
    const s = mat.blendSrc, d = mat.blendDst;
    if (s === THREE.OneFactor && d === THREE.OneFactor) return "additive";
    if (s === THREE.SrcAlphaFactor && d === THREE.OneMinusSrcAlphaFactor) return "alpha";
    if (s === THREE.OneFactor && d === THREE.OneMinusSrcColorFactor) return "soft";
    if (s === THREE.OneFactor && d === THREE.OneMinusSrcAlphaFactor) return "premul";
    if (s === THREE.ZeroFactor && d === THREE.SrcColorFactor) return "multiply";
    if (s === THREE.OneMinusDstColorFactor && d === THREE.OneFactor) return "screen";
    return "";
}

export class Inspector {
    constructor(host, ctx) {
        this.host = host;
        this.ctx = ctx;
        this.entry = null;
        this.model = null;
        this.open = null;
    }

    clear(message) {
        this.entry = null;
        this.model = null;
        this.open = null;
        this.host.innerHTML = "";
        this.host.appendChild(h("div", { class: "efx-empty", text: message || "Pick an effect on the left." }));
    }

    folds() {
        const out = {};
        for (const d of this.host.querySelectorAll("details.efx-sec")) if (d.dataset.title) out[d.dataset.title] = d.open;
        return out;
    }

    show(entry, model, keep) {
        const folds = keep && this.entry && this.entry.id === entry.id ? this.folds() : null;
        const top = keep ? this.host.scrollTop : 0;
        this.entry = entry;
        this.model = model;
        this.host.innerHTML = "";

        const doc = model.doc;
        const isCustom = entry.kind === "custom";
        const dirty = this.ctx.dirty();

        this.host.appendChild(h("div", { class: "efx-ihead" }, [
            h("b", { text: (isCustom ? "Custom " : "ES[") + entry.id + (isCustom ? "" : "]") + (entry.label && entry.label !== "ES[" + entry.id + "]" ? "  " + entry.label : "") }),
            h("span", { text: isCustom ? "built on ES[" + entry.base + "]" + (entry.baseEntry && entry.baseEntry.name ? " " + entry.baseEntry.name : "") : entry.key })
        ]));

        this.host.appendChild(this.actions(dirty));
        this.host.appendChild(this.effectSection());
        this.host.appendChild(this.timingSection());

        const raw = model.raw;
        const layers = (raw && raw.emitters) || [];
        layers.forEach((l, i) => this.host.appendChild(this.layerSection(l, { kind: "base", i }, i, folds)));
        const adds = Array.isArray(doc.add) ? doc.add : [];
        adds.forEach((a, j) => {
            const src = model.adds[j];
            const l = src && src.emitters ? src.emitters[a.layer | 0] : null;
            this.host.appendChild(this.layerSection(l, { kind: "add", j }, layers.length + j, folds, a));
        });

        this.host.appendChild(this.addSection());
        this.host.appendChild(this.jsonSection());

        if (folds) for (const d of this.host.querySelectorAll("details.efx-sec")) {
            const t = d.dataset.title;
            if (t && folds[t] !== undefined) d.open = folds[t];
        }
        if (keep) this.host.scrollTop = top;
    }

    markDirty(dirty) {
        const bar = this.host.querySelector(".efx-actions");
        if (!bar) return;
        bar.classList.toggle("dirty", !!dirty);
        const lab = bar.querySelector(".state");
        if (lab) lab.textContent = dirty ? "unsaved changes" : "saved";
    }

    actions(dirty) {
        const entry = this.entry;
        const isCustom = entry.kind === "custom";
        return h("div", { class: "efx-actions" + (dirty ? " dirty" : "") }, [
            h("span", { class: "state", text: dirty ? "unsaved changes" : "saved" }),
            btn("Save", () => this.ctx.onSave(), "small save"),
            btn("Revert", () => this.ctx.onRevert(), "small"),
            btn(isCustom ? "Delete effect" : "Back to stock", () => this.ctx.onReset(), "small danger"),
            btn("Clone as new", () => this.ctx.onClone(), "small")
        ]);
    }

    effectSection() {
        const entry = this.entry, doc = this.model.doc;
        const base = entry.kind === "custom" ? entry.baseEntry : entry;
        const rows = [
            ["Id", String(entry.id)],
            ["Layers", String(((this.model.raw && this.model.raw.emitters) || []).length) + (doc.add && doc.add.length ? " + " + doc.add.length + " added" : "")],
            ["Bundle name", base && base.name ? base.name : "(unnamed)"],
            ["Timer", base ? (base.maxTimer > 0 ? base.maxTimer + " s, then " + base.longestLifeTime + " s to fade" : "endless") : "-"],
            ["Mesh half", entry.nif ? "yes (a nif prefab spins with it)" : "no"]
        ];
        const name = textField("Name", doc.name || "", v => { if (v) doc.name = v; else delete doc.name; this.ctx.onChange(false); },
                               entry.kind === "custom" ? "what to call this effect" : "a label of your own");
        const body = [kv(rows), name.el, h("p", { class: "efx-note", text: "Used by" }), usesList(entry.uses)];
        return section("Effect", true, body);
    }

    timingSection() {
        const entry = this.entry, doc = this.model.doc;
        const raw = this.model.raw;
        const script = (raw && raw.script) || { maxTimer: 0, longestLifeTime: 0, conformToScale: false };
        const s = () => (doc.script = doc.script || {});
        const g = (k, fb) => (doc.script && doc.script[k] !== undefined ? doc.script[k] : fb);
        const change = () => this.ctx.onChange(true);
        const body = [
            numField("Scale", doc.scale === undefined ? 1 : doc.scale, { min: 0.1, max: 5, step: 0.05, title: "multiplies every particle size" },
                     v => { if (v === 1) delete doc.scale; else doc.scale = v; change(); }).el,
            numField("Timer (s)", g("maxTimer", script.maxTimer), { min: -5, max: 10, step: 0.05, title: "how long the emitters run; 0 = endless, negative = loop the keys" },
                     v => { s().maxTimer = v; change(); }).el,
            numField("Fade (s)", g("longestLifeTime", script.longestLifeTime), { min: 0, max: 10, step: 0.05, title: "how long the last particles live after the timer" },
                     v => { s().longestLifeTime = v; change(); }).el,
            boolField("Conform to scale", g("conformToScale", !!script.conformToScale), v => { s().conformToScale = v; change(); }).el
        ];
        if (entry.nif) body.push(boolField("Draw the mesh half", doc.nif !== false, v => { if (v) delete doc.nif; else doc.nif = false; change(); }).el);
        body.push(btn("Reset timing", () => { delete doc.script; delete doc.scale; delete doc.nif; this.ctx.onChange(true, true); }, "small"));
        return section("Timing and size", true, body);
    }

    patch(ref, create) {
        const doc = this.model.doc;
        if (ref.kind === "add") return doc.add[ref.j];
        if (!create) return doc.layers ? doc.layers[String(ref.i)] || null : null;
        doc.layers = doc.layers || {};
        return doc.layers[String(ref.i)] = doc.layers[String(ref.i)] || {};
    }

    layerSection(base, ref, index, folds, addRec) {
        const THREE = this.ctx.THREE;
        const p = () => this.patch(ref, true);
        const lp = this.patch(ref, false) || {};
        const g = (grp, k, fb) => {
            const q = this.patch(ref, false);
            const v = q && q[grp] && q[grp][k];
            return v === undefined ? fb : v;
        };
        const set = (grp, k, v) => { const q = p(); q[grp] = q[grp] || {}; q[grp][k] = v; this.ctx.onChange(true); };
        const change = () => this.ctx.onChange(true);

        const title = (addRec ? "Added layer " : "Layer ") + index + (base && base.name ? " · " + base.name : "") +
                      (addRec ? " (ES[" + addRec.from + "] layer " + addRec.layer + ")" : "");
        if (!base) return section(title, false, [note("That layer could not be read from ES[" + (addRec ? addRec.from : "?") + "]."),
                                                  btn("Remove", () => { this.model.doc.add.splice(ref.j, 1); this.ctx.onChange(true, true); }, "small danger")]);

        const on = boolField("", !lp.off, v => { if (v) delete p().off; else p().off = true; change(); });
        on.el.classList.add("efx-layeron");
        on.el.addEventListener("click", e => e.stopPropagation());

        const body = [];
        const mat = base.material;
        const map = mapOf(mat);
        const thumb = map ? this.ctx.stage.textureThumb(map) : null;
        body.push(h("div", { class: "efx-matrow" }, [
            thumb ? h("img", { src: thumb }) : h("span", { class: "noimg" }),
            h("div", null, [
                h("b", { text: mat && mat.name ? mat.name : "(no material)" }),
                h("span", { text: (map && map.image ? map.image.width + " x " + map.image.height : "no texture") + (mat && mat.userData && mat.userData.ffShader ? " · " + mat.userData.ffShader : "") }),
                map ? btn("Export texture", () => this.ctx.onExportTexture(mat, base.name || ("layer" + index)), "small matexp") : null
            ])
        ]));

        const texOpts = [["", "as shipped"]];
        for (const t of this.ctx.textures()) texOpts.push([t.name, t.name]);
        const chosenTex = lp.texture || "";
        if (chosenTex && !texOpts.some(o => o[0] === chosenTex)) texOpts.push([chosenTex, chosenTex]);
        body.push(selectField("Texture", chosenTex, texOpts, v => {
            const q = p();
            if (v) {
                q.texture = v;
                q.render = q.render || {};
                if (q.render.uvX === undefined) q.render.uvX = 1;
                if (q.render.uvY === undefined) q.render.uvY = 1;
                if (q.render.uvCycles === undefined) q.render.uvCycles = 0;
            } else delete q.texture;
            change();
        }).el);
        body.push(h("div", { class: "efx-frow" }, [btn("Upload a texture", () => this.ctx.onUploadTexture(), "small")]));

        const blendOpts = [["", "as shipped" + (blendOf(mat, THREE) ? " (" + blendOf(mat, THREE) + ")" : "")]];
        for (const b of this.ctx.blends()) blendOpts.push([b, b]);
        body.push(selectField("Blend", lp.blend || "", blendOpts, v => { if (v) p().blend = v; else delete p().blend; change(); }).el);

        if (base.trail) {
            const t = base.trail;
            body.push(numField("Trail height", g("trail", "height", t.height), { min: 0, max: 5, step: 0.01 }, v => set("trail", "height", v)).el);
            body.push(numField("Trail length", g("trail", "length", t.length), { min: 2, max: 120, step: 1 }, v => set("trail", "length", v)).el);
            body.push(numField("Trail time", g("trail", "times", t.times), { min: 0, max: 5, step: 0.01 }, v => set("trail", "times", v)).el);
            body.push(boolField("Scroll the texture", g("trail", "uvScroll", !!t.uvScroll), v => set("trail", "uvScroll", v)).el);
        }

        const c = base.ctrl;
        if (c) {
            body.push(h("p", { class: "efx-sub", text: "Emitter" }));
            body.push(selectField("Shape", g("ctrl", "genType", c.genType), GEN_TYPES, v => set("ctrl", "genType", +v)).el);
            body.push(numField("Per burst", g("ctrl", "numberPerGeneration", c.numberPerGeneration), { min: 0, max: 100, step: 1, title: "particles born each generation" }, v => set("ctrl", "numberPerGeneration", v)).el);
            body.push(numField("Bursts / s", g("ctrl", "generationsPerSecond", c.generationsPerSecond), { min: 0, max: 120, step: 0.5 }, v => set("ctrl", "generationsPerSecond", v)).el);
            body.push(numField("Life (s)", g("ctrl", "lifeTime", c.lifeTime), { min: 0, max: 20, step: 0.05 }, v => set("ctrl", "lifeTime", v)).el);
            body.push(numField("Size", g("ctrl", "initialSize", c.initialSize), { min: 0, max: 10, step: 0.01 }, v => set("ctrl", "initialSize", v)).el);
            body.push(numField("Spread", g("ctrl", "randomPosition", c.randomPosition), { min: 0, max: 20, step: 0.05, title: "how far from the point a particle is born" }, v => set("ctrl", "randomPosition", v)).el);
            body.push(numField("Angle jitter", g("ctrl", "randomAngle", c.randomAngle), { min: 0, max: 1, step: 0.01 }, v => set("ctrl", "randomAngle", v)).el);
            body.push(numField("Speed jitter", g("ctrl", "randomVelocity", c.randomVelocity), { min: 0, max: 1, step: 0.01 }, v => set("ctrl", "randomVelocity", v)).el);
            body.push(vecField("Velocity", g("ctrl", "initVelocity", c.initVelocity), v => set("ctrl", "initVelocity", v)).el);
            body.push(vecField("Box / ring", g("ctrl", "plane", c.plane), v => set("ctrl", "plane", v)).el);
        }

        const a = base.animator;
        if (a && !base.trail) {
            body.push(h("p", { class: "efx-sub", text: "Motion" }));
            body.push(vecField("Force", g("animator", "force", a.force), v => set("animator", "force", v)).el);
            body.push(vecField("Random force", g("animator", "rndForce", a.rndForce), v => set("animator", "rndForce", v)).el);
            body.push(numField("Damping", g("animator", "damping", a.damping), { min: 0, max: 1.5, step: 0.01 }, v => set("animator", "damping", v)).el);
            body.push(numField("Size growth", g("animator", "sizeGrow", a.sizeGrow), { min: -5, max: 5, step: 0.05 }, v => set("animator", "sizeGrow", v)).el);
            body.push(vecField("World spin", g("animator", "worldRotationAxis", a.worldRotationAxis), v => set("animator", "worldRotationAxis", v), 1).el);
            body.push(vecField("Local spin", g("animator", "localRotationAxis", a.localRotationAxis), v => set("animator", "localRotationAxis", v), 1).el);
        }

        const r = base.render;
        if (r) {
            body.push(h("p", { class: "efx-sub", text: "Look" }));
            body.push(selectField("Billboard", g("render", "stretch", r.stretch), BILLBOARDS, v => set("render", "stretch", +v)).el);
            body.push(numField("Sheet columns", g("render", "uvX", r.uvX), { min: 1, max: 16, step: 1 }, v => set("render", "uvX", v)).el);
            body.push(numField("Sheet rows", g("render", "uvY", r.uvY), { min: 1, max: 16, step: 1 }, v => set("render", "uvY", v)).el);
            body.push(numField("Sheet cycles", g("render", "uvCycles", r.uvCycles), { min: 0, max: 32, step: 1 }, v => set("render", "uvCycles", v)).el);
        }

        if (a && !base.trail) {
            const patched = lp.animator && lp.animator.colors !== undefined ? lp.animator.colors : undefined;
            const ramp = patched !== undefined ? patched : rampOf(a.colors);
            const wrap = h("div", { class: "efx-ramp" });
            const paint = list => {
                wrap.innerHTML = "";
                if (!list) return;
                list.forEach((col, k) => wrap.appendChild(colorField(["birth", "1/4", "half", "3/4", "death"][k], col, v => {
                    const q = p(); q.animator = q.animator || {};
                    const cur = clone(q.animator.colors || rampOf(a.colors) || WHITE);
                    cur[k] = v;
                    q.animator.colors = cur;
                    change();
                }).el));
            };
            body.push(boolField("Colour over life", !!ramp, v => {
                const q = p(); q.animator = q.animator || {};
                q.animator.colors = v ? (rampOf(a.colors) || clone(WHITE)) : null;
                paint(q.animator.colors);
                change();
            }).el);
            paint(ramp);
            body.push(wrap);
        }

        body.push(h("p", { class: "efx-sub", text: "Placement" }));
        body.push(vecField("Shift", lp.shift, v => { if (v.x || v.y || v.z) p().shift = v; else delete p().shift; change(); }).el);

        const foot = [btn("Reset layer", () => {
            if (ref.kind === "add") { const q = this.model.doc.add[ref.j]; this.model.doc.add[ref.j] = { from: q.from, layer: q.layer }; }
            else if (this.model.doc.layers) delete this.model.doc.layers[String(ref.i)];
            this.ctx.onChange(true, true);
        }, "small")];
        if (ref.kind === "add") foot.push(btn("Remove layer", () => { this.model.doc.add.splice(ref.j, 1); this.ctx.onChange(true, true); }, "small danger"));
        body.push(h("div", { class: "efx-frow gap" }, foot));

        const openByDefault = folds ? undefined : index < 2;
        return section(title, openByDefault === undefined ? false : openByDefault, body, on.el);
    }

    addSection() {
        const from = h("input", { type: "number", min: 1, step: 1, class: "efx-input efx-num", placeholder: "effect id" });
        const layer = h("input", { type: "number", min: 0, step: 1, value: "0", class: "efx-input efx-num", placeholder: "layer" });
        const add = btn("Add layer", () => {
            const f = parseInt(from.value, 10), l = parseInt(layer.value, 10);
            if (!(f > 0) || !(l >= 0)) return;
            const doc = this.model.doc;
            doc.add = doc.add || [];
            doc.add.push({ from: f, layer: l });
            this.ctx.onChange(true, true);
        }, "small");
        return section("Borrow a layer", false, [
            note("Take one layer of another stock effect and lay it on this one. Give the effect's number and which of its layers."),
            h("div", { class: "efx-frow" }, [h("span", { text: "ES[" }), from, h("span", { text: "] layer" }), layer, add])
        ]);
    }

    jsonSection() {
        const ta = h("textarea", { class: "efx-json", spellcheck: "false" });
        ta.value = JSON.stringify(prune(clone(this.model.doc)), null, 1);
        const apply = btn("Apply", () => {
            let parsed;
            try { parsed = JSON.parse(ta.value); } catch (e) { this.ctx.toast("That is not valid JSON: " + e.message, "err"); return; }
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) { this.ctx.toast("The patch has to be an object.", "err"); return; }
            if (this.entry.kind === "custom") parsed.base = this.entry.base;
            for (const k of Object.keys(this.model.doc)) delete this.model.doc[k];
            Object.assign(this.model.doc, parsed);
            this.ctx.onChange(true, true);
        }, "small");
        return section("Patch as JSON", false, [
            note("The whole patch, the way it is stored. Paste one here to carry it over from another effect."),
            ta,
            h("div", { class: "efx-frow" }, [apply])
        ]);
    }
}

export { esc };
