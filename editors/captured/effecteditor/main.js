import { esc, fmtNum, fmtBytes, toast, api, h, btn, clone, prune } from "./env.js";
import { Stage } from "../shared/stage.js";
import { Sources } from "./sources.js";
import { Inspector } from "./inspector.js";
import { PRESETS } from "./presets.js";

const V = new URL(import.meta.url).searchParams.get("v") || "0";

const BACKGROUNDS = [0x07181f, 0x000000, 0x1b1b1b, 0x6a7a84, 0xe8eef2];

const TEX_RE = /^[A-Za-z0-9_\-. ]{1,64}\.(png|jpg|jpeg|webp)$/i;

const FILTERS = [["all", "All effects"], ["edited", "Edited"], ["custom", "Custom"], ["named", "With a name"], ["used", "Used in the tabledata"]];

const SPEEDS = [["0.1", "1/10 speed"], ["0.25", "1/4 speed"], ["0.5", "1/2 speed"], ["1", "Full speed"], ["2", "Double speed"]];

function canon(v) {
    if (Array.isArray(v)) return v.map(canon);
    if (!v || typeof v !== "object") return v;
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canon(v[k]);
    return out;
}

function stamp(doc) { return JSON.stringify(canon(prune(clone(doc || {})))); }

function injectCss() {
    if (document.getElementById("efx-css")) return Promise.resolve();
    return new Promise(resolve => {
        const link = document.createElement("link");
        link.id = "efx-css";
        link.rel = "stylesheet";
        link.href = "/effecteditor/editor.css?v=" + V;
        link.addEventListener("load", resolve);
        link.addEventListener("error", resolve);
        document.head.appendChild(link);
        setTimeout(resolve, 3000);
    });
}

class EffectEditor {
    constructor(root) {
        this.root = root;
        this.search = "";
        this.filter = "all";
        this.sel = null;
        this.model = null;
        this.lists = null;
        this.seq = 0;
        this.bseq = 0;
        this.bgIndex = 0;
        this.tex = [];
        this.flags = { grid: true, loop: true, emit: true, original: false, manq: false, spin: false };
        this.speed = 1;
        this.manq = null;
        this.timer = null;
        this.frames = 0;
    }

    q(sel) { return this.root.querySelector(sel); }

    async start() {
        this.shell();
        this.status("Loading the engine");
        const engine = await import(/* @vite-ignore */ "/game/engine/p3wr9db.js");
        await (await import("../shared/assetkey.js")).takeAssetKey(engine);
        engine.FFBundles.configure({ base: "/game/" });
        this.E = engine;
        this.FFE = engine.FFEffects;

        this.stage = new Stage(this.q("#efx-stage"), engine);
        this.stage.setBackground(BACKGROUNDS[0]);
        this.sources = new Sources(engine, this.stage);
        this.inspector = new Inspector(this.q("#efx-inspector"), {
            stage: this.stage,
            THREE: engine.THREE,
            textures: () => this.tex,
            blends: () => this.sources.blends,
            dirty: () => this.dirty(),
            toast,
            onChange: (rebuild, rerender) => this.change(rebuild, rerender),
            onSave: () => this.save(),
            onRevert: () => this.revert(),
            onReset: () => this.reset(),
            onClone: () => this.newEffect(true),
            onUploadTexture: () => this.pickTexture(),
            onExportTexture: (mat, name) => this.exportTexture(mat, name)
        });
        this.inspector.clear("Pick an effect on the left.");
        this.viewBar();
        this.transport();

        this.onKey = e => {
            if (e.key === "Escape" && this.root.classList.contains("fs")) { this.fullscreen(false); return; }
            const t = e.target;
            if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
            const c = this.content();
            if (!c) return;
            if (e.key === " ") { e.preventDefault(); this.togglePause(); }
            else if (e.key === "r" || e.key === "R") { c.replay(); this.paintTime(); }
            else if (e.key === "ArrowRight") { e.preventDefault(); c.step(); this.paintTime(); }
            else if (e.key === "ArrowLeft") { e.preventDefault(); c.seek(Math.max(0, c.age() - 1 / 60)); this.paintTime(); }
        };
        window.addEventListener("keydown", this.onKey);

        this.sources.textures().then(list => { this.tex = list; });

        this.status("Reading the effect bundle");
        await this.render();
        this.status("");
    }

    shell() {
        this.root.innerHTML = "";

        const search = h("input", { class: "efx-input search", id: "efx-search", placeholder: "Search by number, name or use", type: "search" });
        search.addEventListener("input", () => { this.search = search.value.trim().toLowerCase(); this.render(); });
        const filter = h("select", { class: "efx-input", id: "efx-filter" });
        for (const f of FILTERS) filter.appendChild(h("option", { value: f[0], text: f[1] }));
        filter.addEventListener("change", () => { this.filter = filter.value; this.render(); });

        const top = h("div", { class: "efx-top" }, [
            h("span", { class: "title", text: "Effect Editor" }),
            btn("New effect", () => this.newEffect(false), "small"),
            h("span", { class: "status", id: "efx-status" }),
            btn("Full screen", () => this.fullscreen(!this.root.classList.contains("fs")), "small")
        ]);

        const dock = h("div", { class: "efx-dock" }, [
            h("div", { class: "efx-search" }, [search, filter]),
            h("div", { class: "efx-listbar" }, [h("span", { id: "efx-count" })]),
            h("div", { class: "efx-scroll", id: "efx-list" })
        ]);

        const view = h("div", { class: "efx-view" }, [
            h("div", { class: "efx-stage", id: "efx-stage" }),
            h("div", { class: "efx-viewbar", id: "efx-viewbar" }),
            h("div", { class: "efx-transport", id: "efx-transport" }),
            h("div", { class: "efx-hint", id: "efx-hint",
                       text: "Drag to orbit, wheel to zoom, right drag to pan. Space plays and pauses, R replays, the arrow keys step a frame. Nothing reaches the game until you press Save." })
        ]);

        const inspector = h("div", { class: "efx-dock right efx-scroll", id: "efx-inspector" });

        this.root.append(top, h("div", { class: "efx-body" }, [dock, view, inspector]));
        this.root.classList.add("efx-editor");
    }

    viewBar() {
        const bar = this.q("#efx-viewbar");
        bar.innerHTML = "";
        const toggle = (label, key, fn) => {
            const b = btn(label, () => {
                this.flags[key] = !this.flags[key];
                b.classList.toggle("on", this.flags[key]);
                fn(this.flags[key]);
            }, "small" + (this.flags[key] ? " on" : ""));
            return b;
        };
        bar.append(
            toggle("Emit", "emit", v => { const c = this.content(); if (c) c.setEmit(v); }),
            toggle("Original", "original", () => this.rebuild(true)),
            toggle("Mannequin", "manq", v => this.mannequin(v)),
            toggle("Grid", "grid", v => this.stage.setGridShown(v)),
            toggle("Spin", "spin", v => this.stage.setAutoRotate(v)),
            btn("Reframe", () => this.frameFx(), "small"),
            btn("Background", () => {
                this.bgIndex = (this.bgIndex + 1) % BACKGROUNDS.length;
                this.stage.setBackground(BACKGROUNDS[this.bgIndex]);
            }, "small"),
            btn("Save PNG", () => this.savePng(), "small"),
            h("span", { class: "spacer" }),
            h("span", { class: "efx-viewinfo", id: "efx-viewinfo" })
        );
        this.stage.setGridShown(this.flags.grid);
    }

    transport() {
        const bar = this.q("#efx-transport");
        bar.innerHTML = "";
        const play = btn("Pause", () => this.togglePause(), "small play");
        const speed = h("select", { class: "efx-input small" });
        for (const s of SPEEDS) speed.appendChild(h("option", { value: s[0], text: s[1] }));
        speed.value = "1";
        speed.addEventListener("change", () => { this.speed = +speed.value; if (this.content()) this.content().state.speed = this.speed; });
        const gap = h("input", { type: "number", min: 0, max: 10, step: 0.1, value: "0.5", class: "efx-input efx-num", title: "seconds to wait before the effect plays again" });
        gap.addEventListener("change", () => { const v = parseFloat(gap.value); if (isFinite(v)) { this.gap = Math.max(0, v); const c = this.content(); if (c) c.state.gap = this.gap; } });
        const fill = h("div", { class: "fill" });
        const mark = h("div", { class: "mark" });
        const line = h("div", { class: "efx-timeline" }, [fill, mark]);
        const time = h("span", { class: "time", text: "0.00 s" });
        const seekAt = e => {
            const c = this.content();
            if (!c) return;
            const r = line.getBoundingClientRect();
            const f = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
            const span = c.duration > 0 ? c.duration : 10;
            c.seek(f * span);
            this.paintTime();
        };
        let dragging = false;
        line.addEventListener("pointerdown", e => { dragging = true; line.setPointerCapture(e.pointerId); seekAt(e); });
        line.addEventListener("pointermove", e => { if (dragging) seekAt(e); });
        line.addEventListener("pointerup", e => { dragging = false; line.releasePointerCapture(e.pointerId); });
        bar.append(
            btn("Replay", () => { const c = this.content(); if (c) { c.replay(); this.paintTime(); } }, "small"),
            play,
            btn("Step", () => { const c = this.content(); if (c) { c.step(); this.paintTime(); } }, "small", "one frame at 60 Hz"),
            line,
            time,
            speed,
            h("label", { class: "efx-gapbox", title: "seconds between two plays" }, [
                (() => { const cb = h("input", { type: "checkbox" }); cb.checked = this.flags.loop; cb.addEventListener("change", () => { this.flags.loop = cb.checked; const c = this.content(); if (c) c.state.loop = cb.checked; }); return cb; })(),
                h("span", { text: "Loop after" }), gap, h("span", { text: "s" })
            ])
        );
        this.tl = { fill, mark, time, play, line };
        this.gap = 0.5;
    }

    togglePause() {
        const c = this.content();
        if (!c) return;
        c.setPaused(!c.state.paused);
        this.paintTime();
    }

    paintTime() {
        const c = this.content(), tl = this.tl;
        if (!tl) return;
        if (!c) { tl.fill.style.width = "0%"; tl.time.textContent = ""; tl.play.textContent = "Play"; return; }
        const age = c.age();
        const span = c.duration > 0 ? c.duration : 10;
        const f = Math.max(0, Math.min(1, age / span));
        tl.fill.style.width = (f * 100).toFixed(2) + "%";
        tl.mark.style.left = (f * 100).toFixed(2) + "%";
        tl.time.textContent = age.toFixed(2) + " s" + (c.duration > 0 ? " / " + c.duration.toFixed(2) + " s" : " · endless") +
                              (c.state.done ? (c.state.loop ? " · again in " + Math.max(0, c.state.gap - c.state.wait).toFixed(1) : " · done") : "");
        tl.play.textContent = c.state.paused ? "Play" : "Pause";
        tl.play.classList.toggle("on", !c.state.paused);
        tl.line.classList.toggle("endless", !(c.duration > 0));
    }

    content() { return this.stage ? this.stage.content : null; }

    status(msg) {
        const el = this.q("#efx-status");
        if (el) el.textContent = msg || "";
    }

    fullscreen(on) {
        this.root.classList.toggle("fs", on);
        requestAnimationFrame(() => this.stage && this.stage.resize());
    }

    frameFx() {
        const s = this.stage;
        s.controls.target.set(0, 0.9, 0);
        s.camera.position.set(3.2, 2.4, 3.2);
        s.controls.update();
    }

    matches(e) {
        if (this.filter === "edited" && !(e.kind === "stock" && e.doc)) return false;
        if (this.filter === "custom" && e.kind !== "custom") return false;
        if (this.filter === "named" && !(e.name || (e.doc && e.doc.name))) return false;
        if (this.filter === "used" && !(e.uses && e.uses.length)) return false;
        if (!this.search) return true;
        const q = this.search;
        if (String(e.id) === q || ("es[" + e.id + "]") === q) return true;
        const hay = (e.id + " " + (e.name || "") + " " + ((e.doc && e.doc.name) || "") + " " +
                     (e.uses || []).map(u => u.label + " " + u.field).join(" ")).toLowerCase();
        return hay.indexOf(q) >= 0;
    }

    async render() {
        const list = this.q("#efx-list");
        if (!this.lists) list.innerHTML = '<div class="efx-empty">Reading Effects.resourceFile, the first time takes a moment</div>';
        try { this.lists = await this.sources.list(); }
        catch (e) { list.innerHTML = '<div class="efx-empty err">' + esc(e.message) + "</div>"; return; }

        const custom = this.lists.custom.filter(e => this.matches(e));
        const stock = this.lists.stock.filter(e => this.matches(e));
        list.innerHTML = "";
        if (custom.length) {
            list.appendChild(h("div", { class: "efx-group", text: "Custom effects" }));
            for (const e of custom) list.appendChild(this.row(e));
        }
        if (stock.length) {
            if (custom.length) list.appendChild(h("div", { class: "efx-group", text: "Stock effects" }));
            for (const e of stock) list.appendChild(this.row(e));
        }
        if (!custom.length && !stock.length)
            list.appendChild(h("div", { class: "efx-empty", text: this.lists.stock.length ? "Nothing matches that." : "No ES[] prefab came out of the bundle." }));

        const n = custom.length + stock.length;
        this.q("#efx-count").textContent = fmtNum(n) + (n === 1 ? " effect" : " effects") +
            (this.lists.custom.length ? " · " + this.lists.custom.length + " custom" : "");
        this.markSelection();
    }

    row(e) {
        const badges = [];
        if (e.kind === "custom") badges.push(h("i", { class: "badge custom", text: "custom" }));
        else if (e.doc) badges.push(h("i", { class: "badge edited", text: "edited" }));
        if (e.nif) badges.push(h("i", { class: "badge", text: "mesh" }));
        if (e.uses && e.uses.length) badges.push(h("i", { class: "badge", text: e.uses.length + " use" + (e.uses.length === 1 ? "" : "s") }));
        const timer = e.maxTimer > 0 ? e.maxTimer + " s" : "endless";
        const name = e.kind === "custom" ? e.label : (e.name || "");
        const row = h("div", { class: "efx-row", "data-id": e.id2 }, [
            h("span", { class: "num", text: e.kind === "custom" ? String(e.id) : String(e.id) }),
            h("div", { class: "meta" }, [
                h("b", { text: name || ("ES[" + e.id + "]") + (e.doc && e.doc.name ? "  " + e.doc.name : "") }),
                h("span", null, [document.createTextNode(e.layers + (e.layers === 1 ? " layer · " : " layers · ") + timer + " "), ...badges])
            ])
        ]);
        row.addEventListener("click", () => this.select(e));
        return row;
    }

    markSelection() {
        const id = this.sel ? this.sel.id2 : "";
        for (const el of this.q("#efx-list").children) if (el.dataset && el.dataset.id) el.classList.toggle("sel", el.dataset.id === id);
    }

    async loadModel(entry) {
        const doc = clone(entry.doc || {});
        if (entry.kind === "custom") doc.base = entry.base;
        const raw = await this.sources.raw(entry.kind === "custom" ? entry.base : entry.id).catch(() => null);
        const adds = await Promise.all((Array.isArray(doc.add) ? doc.add : []).map(a => this.sources.raw(a.from | 0).catch(() => null)));
        return { doc, raw, adds, saved: stamp(entry.doc || (entry.kind === "custom" ? { base: entry.base } : {})) };
    }

    async select(entry) {
        if (this.sel && this.sel !== entry && this.dirty() &&
            !window.confirm("The changes to " + this.sel.label + " are not saved. Leave them behind?")) return;
        this.sel = entry;
        this.markSelection();
        const seq = ++this.seq;
        this.status("Loading " + entry.label);
        let model = null;
        try { model = await this.loadModel(entry); }
        catch (e) { this.status(""); toast(entry.label + ": " + e.message, "err"); return; }
        if (seq !== this.seq) return;
        this.model = model;
        if (!model.raw) {
            this.status("");
            this.stage.clear();
            this.inspector.clear("Nothing drawable came back for " + entry.label + ". Its layers may all be empty.");
            return;
        }
        await this.rebuild(false);
        if (seq !== this.seq) return;
        this.status("");
        this.inspector.show(entry, model, false);
    }

    dirty() {
        return !!(this.model && this.sel && stamp(this.model.doc) !== this.model.saved);
    }

    change(rebuild, rerender) {
        this.inspector.markDirty(this.dirty());
        if (rerender) this.rerender();
        if (rebuild) {
            clearTimeout(this.timer);
            this.timer = setTimeout(() => this.rebuild(true), 60);
        }
    }

    async rerender() {
        if (!this.model || !this.sel) return;
        const doc = this.model.doc;
        this.model.adds = await Promise.all((Array.isArray(doc.add) ? doc.add : []).map(a => this.sources.raw(a.from | 0).catch(() => null)));
        this.inspector.show(this.sel, this.model, true);
    }

    previewDoc() {
        const entry = this.sel;
        if (this.flags.original) return entry.kind === "custom" ? { base: entry.base } : null;
        return prune(clone(this.model.doc));
    }

    async rebuild(keep) {
        const entry = this.sel;
        if (!entry || !this.model) return;
        const seq = this.seq;
        const bseq = ++this.bseq;
        let content = null;
        try { content = await this.sources.build(entry, this.previewDoc()); }
        catch (e) { toast("The effect could not be drawn: " + e.message, "err"); return; }
        if (seq !== this.seq || bseq !== this.bseq) { if (content) content.dispose(); return; }
        if (!content) {
            this.stage.clear();
            this.attachMannequin();
            this.q("#efx-viewinfo").textContent = "nothing to draw";
            this.paintTime();
            return;
        }
        content.state.loop = this.flags.loop;
        content.state.speed = this.speed;
        content.state.gap = this.gap === undefined ? 0.5 : this.gap;
        content.setEmit(this.flags.emit);
        const prev = keep ? this.content() : null;
        if (prev && prev.state && prev.state.paused) { content.seek(prev.age()); }
        const inner = content.onFrame;
        content.onFrame = dt => {
            inner(dt);
            if (this.manq) this.manq.onFrame(dt);
            this.paintTime();
            if ((++this.frames & 15) === 0) {
                const info = this.q("#efx-viewinfo");
                if (info) info.textContent = fmtNum(content.alive()) + " particles · " + content.fx.emitters.length + " layer" + (content.fx.emitters.length === 1 ? "" : "s");
            }
        };
        this.stage.setContent(content, !!keep);
        this.attachMannequin();
        if (!keep) this.frameFx();
    }

    attachMannequin() {
        if (this.manq && this.manq.object.parent !== this.stage.root) this.stage.root.add(this.manq.object);
    }

    async mannequin(on) {
        if (!on) {
            if (this.manq) {
                if (this.manq.object.parent) this.manq.object.parent.remove(this.manq.object);
                this.manq.dispose();
                this.manq = null;
            }
            return;
        }
        if (this.manq) return;
        this.status("Dressing the mannequin");
        try {
            const m = await this.sources.mannequin(1);
            if (!this.flags.manq) { m.dispose(); return; }
            this.manq = m;
            this.attachMannequin();
        } catch (e) {
            toast("The mannequin could not be built: " + e.message, "err");
            this.flags.manq = false;
        }
        this.status("");
    }

    async save() {
        const entry = this.sel;
        if (!entry || !this.model) return;
        const doc = prune(clone(this.model.doc));
        if (entry.kind === "custom") doc.base = entry.base;
        let r;
        try { r = await api.save(entry.id, Object.keys(doc).length ? doc : null); }
        catch (e) { toast("That could not be saved: " + e.message, "err"); return; }
        entry.doc = r.props || null;
        if (entry.kind === "custom") {
            entry.name = (r.props && r.props.name) || "";
            entry.label = entry.name || ("Custom " + entry.id);
        }
        this.FFE.setOverride(entry.id, entry.doc);
        this.model.doc = clone(entry.doc || (entry.kind === "custom" ? { base: entry.base } : {}));
        this.model.saved = stamp(this.model.doc);
        toast(entry.doc ? "Saved " + entry.label : entry.label + " is back to the bundle's own");
        this.inspector.show(entry, this.model, true);
        this.render();
    }

    async revert() {
        const entry = this.sel;
        if (!entry || !this.model) return;
        this.model.doc = clone(entry.doc || (entry.kind === "custom" ? { base: entry.base } : {}));
        await this.rerender();
        this.rebuild(true);
    }

    async reset() {
        const entry = this.sel;
        if (!entry) return;
        const custom = entry.kind === "custom";
        if (!window.confirm(custom
            ? "Delete " + entry.label + "? Anything spawning effect " + entry.id + " will then draw nothing."
            : "Throw away every change to " + entry.label + " and draw the bundle's own effect again?")) return;
        try { await api.save(entry.id, null); }
        catch (e) { toast("That could not be done: " + e.message, "err"); return; }
        this.FFE.setOverride(entry.id, null);
        if (custom) {
            this.lists.custom = this.lists.custom.filter(e => e !== entry);
            delete this.lists.props[String(entry.id)];
            this.sel = null;
            this.model = null;
            this.stage.clear();
            this.attachMannequin();
            this.inspector.clear("Deleted. Pick another effect on the left.");
            this.render();
            toast("Deleted " + entry.label);
            return;
        }
        entry.doc = null;
        this.model.doc = {};
        this.model.saved = stamp({});
        await this.rerender();
        this.rebuild(true);
        this.render();
        toast(entry.label + " is back to the bundle's own");
    }

    newEffect(fromEdits) {
        const entry = this.sel;
        const baseDefault = entry ? (entry.kind === "custom" ? entry.base : entry.id) : 1;
        const base = h("input", { type: "number", min: 1, step: 1, class: "efx-input", value: String(baseDefault) });
        const name = h("input", { type: "text", class: "efx-input", placeholder: "a name for it", maxlength: "64" });
        const useEdits = h("input", { type: "checkbox" });
        useEdits.checked = !!(fromEdits && entry);
        useEdits.disabled = !entry;
        let preset = PRESETS[0];
        const cards = [];
        const pick = p => {
            preset = p;
            for (const c of cards) c.el.classList.toggle("sel", c.p === p);
            if (p.base > 0) base.value = String(p.base);
            else base.value = String(baseDefault);
            if (!name.value.trim() || name.dataset.auto === "1") {
                name.value = p.base > 0 ? p.label : "";
                name.dataset.auto = "1";
            }
        };
        name.addEventListener("input", () => { name.dataset.auto = "0"; });
        const grid = h("div", { class: "efx-presets" });
        for (const p of PRESETS) {
            const el = h("div", { class: "efx-preset" + (p === preset ? " sel" : ""), onclick: () => pick(p) }, [
                h("b", { text: p.label }),
                h("span", { text: p.hint }),
                p.base > 0 ? h("i", { text: "ES[" + p.base + "]" }) : null
            ]);
            cards.push({ p, el });
            grid.appendChild(el);
        }
        let overlay;
        const close = () => overlay.remove();
        const ok = btn("Create", async () => {
            const b = parseInt(base.value, 10);
            if (!(b > 0) || b >= this.sources.customBase) { toast("Give the number of a stock effect to start from.", "err"); return; }
            let doc = null;
            if (useEdits.checked && entry && this.model) {
                doc = prune(clone(this.model.doc));
                delete doc.base;
                delete doc.name;
            } else if (preset.base > 0 && b === preset.base) {
                doc = clone(preset.doc);
            }
            let r;
            try { r = await api.create(b, name.value.trim(), doc); }
            catch (e) { toast("That could not be created: " + e.message, "err"); return; }
            close();
            this.sources.forgetProps();
            this.lists = null;
            await this.render();
            const made = this.lists && this.lists.custom.find(e => e.id === r.id);
            toast("Created effect " + r.id);
            if (made) this.select(made);
        }, "save");
        overlay = h("div", { class: "efx-modal", onclick: e => { if (e.target === overlay) close(); } }, [
            h("div", { class: "efx-modalbox wide" }, [
                h("b", { text: fromEdits ? "Clone as a new effect" : "New effect" }),
                h("p", { class: "efx-note", text: "A new effect starts as a copy of a stock one and gets a number of its own, " + this.sources.customBase + " and up. Anything that takes an effect number can then play it. Pick a starting point:" }),
                grid,
                h("label", { class: "efx-field" }, [h("span", { text: "Start from ES[" }), base, h("span", { text: "]" })]),
                h("label", { class: "efx-field" }, [h("span", { text: "Name" }), name]),
                h("label", { class: "efx-field check" }, [useEdits, h("span", { text: "carry over the edits on screen" })]),
                h("div", { class: "efx-frow gap" }, [ok, btn("Cancel", close, "small")])
            ])
        ]);
        document.body.appendChild(overlay);
        name.focus();
    }

    exportTexture(mat, name) {
        const tex = mat && mat.uniforms && mat.uniforms.map ? mat.uniforms.map.value : (mat ? mat.map : null);
        if (!tex) { toast("This layer has no texture.", "err"); return; }
        const shot = this.stage.exportTexture(tex);
        if (!shot) { toast("That texture could not be read back.", "err"); return; }
        const a = document.createElement("a");
        a.href = shot.url;
        a.download = String(tex.name || name || "texture").replace(/\.(dds|png|jpg|tga)$/i, "").replace(/[^A-Za-z0-9_\-.]/g, "_") + ".png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast("Exported " + a.download + " at " + shot.width + " x " + shot.height);
    }

    pickTexture() {
        const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: "multiple" });
        input.style.display = "none";
        input.addEventListener("change", async () => {
            const files = Array.from(input.files || []);
            input.remove();
            for (const f of files) await this.uploadTexture(f);
            if (files.length) {
                this.sources.forgetTextures();
                this.tex = await this.sources.textures();
                for (const f of files) this.FFE.dropTexture(f.name.replace(/[^A-Za-z0-9_\-. ]/g, "_"));
                await this.rerender();
                this.rebuild(true);
            }
        });
        document.body.appendChild(input);
        input.click();
    }

    async uploadTexture(file) {
        const name = file.name.replace(/[^A-Za-z0-9_\-. ]/g, "_");
        if (!TEX_RE.test(name)) { toast(file.name + ": only png, jpg and webp go on the shelf.", "err"); return; }
        const data = await new Promise((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error("that file could not be read"));
            r.readAsDataURL(file);
        }).catch(e => { toast(file.name + ": " + e.message, "err"); return null; });
        if (!data) return;
        try {
            const saved = await api.uploadTexture(name, data);
            toast("Uploaded " + saved.name + " (" + fmtBytes(saved.bytes) + ")");
        } catch (e) {
            toast(name + ": " + e.message, "err");
        }
    }

    savePng() {
        const url = this.stage.snapshot();
        if (!url) { toast("The view could not be captured.", "err"); return; }
        const a = document.createElement("a");
        a.href = url;
        a.download = (this.sel ? ("es" + this.sel.id) : "effect") + ".png";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    destroy() {
        this.dead = true;
        clearTimeout(this.timer);
        if (this.onKey) window.removeEventListener("keydown", this.onKey);
        if (this.manq) { this.manq.dispose(); this.manq = null; }
        if (this.stage) this.stage.dispose();
        this.root.innerHTML = "";
        this.root.classList.remove("efx-editor", "fs");
    }
}

export async function mountEffectEditor(root) {
    await injectCss();
    const editor = new EffectEditor(root);
    await editor.start();
    return { destroy: () => editor.destroy() };
}
