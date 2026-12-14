import { api, esc, toast } from "./env.js";
import { HAT_TYPES, ANI_STYLES, showItemPlan, showHairPlan } from "./xdtplan.js";
import { bindToRig } from "./hairrig.js";
import { b64 } from "../shared/fbxparts.js";
import { copySkins, boneShares, neighboursOf, applyTune, showSkins } from "./hairweights.js";
import { textureLift } from "./hairextract.js";

/*
 * The window a lifted lock of hair is fitted to a body in.
 *
 * Extraction hands back a shape and nothing else -- no idea how big a head is
 * or which way it faces -- so the piece has to be seen on a body before it is
 * worth anything. This is that: the mannequin wearing a hair style of your
 * choosing, the lifted piece on its head, the seven numbers that move it, the
 * body's own animations to check it against, and the buttons that turn the
 * result into something a player can wear.
 *
 * It borrows the editor's own stage rather than opening one of its own (see
 * Stage.reparent), so there is still exactly one WebGL context on the page.
 *
 * Everything here is kept PER BODY: the two skeletons are not the same height,
 * a ponytail that sits right on one rides up on the other, and the weights are
 * copied from a hair mesh that is gendered as well.
 */

/*
 * The window serves accessories as well. A hat, a pair of glasses, a back
 * piece or a weapon lifted off a character is fitted to a body exactly the
 * way hair is -- same holder, same seven numbers, same animations -- and only
 * the parts that are about hair (the style to weight against, the rig, the
 * weights) are left out. What it is handed over as changes too: an item row
 * in the slot's own table rather than a hair style.
 */
const SLOT_WORDS = {
    hair: "hair", hat: "a hat", glass: "glasses", back: "a back piece", weapon: "a weapon"
};

const ROWS = [
    ["Right", "pos", 0, -2, 2, 0.005],
    ["Up", "pos", 1, -2, 2, 0.005],
    ["Forward", "pos", 2, -2, 2, 0.005],
    ["Pitch", "rot", 0, -180, 180, 1],
    ["Yaw", "rot", 1, -180, 180, 1],
    ["Roll", "rot", 2, -180, 180, 1],
    ["Size", "scale", 0, 0.05, 8, 0.01]
];

export class HairWindow {
    constructor(app) {
        this.app = app;
        this.el = null;
        this.name = "";
        this.gender = 1;
        this.body = true;
        this.content = null;
        this.busy = false;
        this.clip = "";
        this.refHair = 0;
        this.styles = { 1: null, 2: null };
        this.base = null;
        this.live = null;
        this.near = null;
        this.bones = [];
        this.tune = { scale: new Float32Array(0), toHead: 0, smooth: 0, head: -1 };
    }

    get open() { return !!this.el; }

    async show(name, opts) {
        if (this.el) this.destroy();
        this.name = name;
        this.gender = (opts && opts.gender === 2) ? 2 : 1;
        this.label = (opts && opts.label) || name;
        this.slot = (opts && SLOT_WORDS[opts.slot]) ? opts.slot : "hair";
        this.clip = "";

        const back = document.createElement("div");
        back.className = "mdl-hairwin";
        back.innerHTML = this.html();
        this.app.root.appendChild(back);
        this.el = back;

        this.app.stage.reparent(back.querySelector("#hw-view"));
        this.wire();
        await this.load();
    }

    html() {
        const rows = ROWS.map(([label, field, index, min, max, step]) =>
            '<div class="hw-row"><span>' + label + "</span>" +
            '<input type="range" data-fit="' + field + '" data-fi="' + index + '" min="' + min + '" max="' + max + '" step="' + step + '" value="0">' +
            '<input class="mdl-input num" type="number" data-fit="' + field + '" data-fi="' + index + '" min="' + min + '" max="' + max + '" step="' + step + '" value="0"></div>').join("");

        const hair = this.slot === "hair";
        const hat = this.slot === "hat";
        const gone = on => on ? "" : " hw-gone";
        const worn = SLOT_WORDS[this.slot];
        const meta = (this.app.custom.props[this.name] || {}).meta || {};

        let apply;
        if (hair) {
            apply = '<div class="hw-apply"><b>Hand it over as a hair style</b>' +
                '<label class="hw-name"><span>Name</span><input class="mdl-input" id="hw-style" maxlength="32" value="' + esc(this.label.toUpperCase().slice(0, 32)) + '"></label>' +
                '<div class="hw-chks"><label class="chk"><input type="checkbox" id="hw-male" checked><span>Offer it to male characters</span></label>' +
                '<label class="chk"><input type="checkbox" id="hw-female" checked><span>Offer it to female characters</span></label></div>' +
                '<button class="mdl-btn on" id="hw-apply">What to add to the tabledata</button>' +
                '<p class="mdl-note">Nothing here writes the tabledata. This works out the rows a style of this ' +
                'model would need and hands them over; adding them, and getting the model onto the host that ' +
                'serves the game, is the trip it always was.</p></div>';
        } else {
            const opt = (list, cur) => list.map(([v, label]) =>
                '<option value="' + v + '"' + (v === cur ? " selected" : "") + ">" + esc(label) + "</option>").join("");
            apply = '<div class="hw-apply"><b>Hand it over as ' + esc(worn) + '</b>' +
                '<label class="hw-name"><span>Name</span><input class="mdl-input" id="hw-style" maxlength="64" value="' + esc(this.label.slice(0, 64)) + '"></label>' +
                '<label class="hw-name"><span>Worn by</span><select class="mdl-input" id="hw-sex">' +
                opt([[0, "Everyone"], [1, "Male characters only"], [2, "Female characters only"]], 0) + "</select></label>" +
                '<label class="hw-name"><span>Level</span><input class="mdl-input num" id="hw-level" type="number" min="1" max="36" step="1" value="1"></label>' +
                (hat ? '<label class="hw-name"><span>The hair</span><select class="mdl-input" id="hw-hattype">' + opt(HAT_TYPES, 0) + "</select></label>" : "") +
                (this.slot === "weapon" ? '<label class="hw-name"><span>Held as</span><select class="mdl-input" id="hw-anistyle">' + opt(ANI_STYLES, meta.aniStyle | 0) + "</select></label>" : "") +
                '<button class="mdl-btn on" id="hw-apply">What to add to the tabledata</button>' +
                '<p class="mdl-note">Nothing here writes the tabledata. This works out the item row ' + esc(worn) +
                ' of this model would need, in the table of its own slot, and hands it over; adding it, and getting ' +
                'the model onto the host that serves the game, is the trip it always was.</p></div>';
        }

        return '<div class="hw-box">' +
            '<div class="hw-top"><b>Fit ' + esc(this.label) + ' to the body' + (hair ? "" : " as " + esc(worn)) + '</b>' +
            '<span class="hw-note" id="hw-state"></span>' +
            '<button class="mdl-btn small" id="hw-close">Close</button></div>' +
            '<div class="hw-main"><div class="hw-view" id="hw-view"></div>' +
            '<div class="hw-side mdl-scroll">' +

            '<div class="hw-tabs"><button class="mdl-btn small on" data-body="1">Male body</button>' +
            '<button class="mdl-btn small" data-body="2">Female body</button></div>' +

            '<label class="hw-name' + gone(hair || hat) + '"><span>Wearing</span><select class="mdl-input" id="hw-ref"></select></label>' +
            '<p class="mdl-note' + gone(hair || hat) + '">' + (hair
                ? "The style the body has on. It is what the piece is measured against, and the " +
                  "hair whose weights are copied when the piece is bound to the rig."
                : "The hair the body has on under it. It is what the piece is measured against, and a hat " +
                  "should be checked over more than one style.") + "</p>" +

            '<div class="hw-chks">' +
            '<label class="chk"><input type="checkbox" id="hw-showbody" checked><span>Show the body</span></label>' +
            '<label class="chk' + gone(hair || hat) + '"><input type="checkbox" id="hw-showhair"' + (hat ? " checked" : "") + '><span>' +
            (hair ? "Show the style it is wearing" : "Show the hair under it") + "</span></label>" +
            "</div>" +

            '<label class="hw-name"><span>Playing</span><select class="mdl-input" id="hw-clip"></select></label>' +
            '<p class="mdl-note" id="hw-clipnote">Standing still.</p>' +

            '<div class="hw-fit">' + rows + "</div>" +

            '<div class="mdl-frow gap"><button class="mdl-btn small" id="hw-auto">Fit it for me</button>' +
            '<button class="mdl-btn small on" id="hw-save">Save this body</button>' +
            '<button class="mdl-btn small" id="hw-both">Save for both</button></div>' +
            '<p class="mdl-note" id="hw-fitnote"></p>' +

            '<div class="hw-rig' + gone(hair) + '"><b>The body\'s rig</b>' +
            '<p class="mdl-note" id="hw-rignote"></p>' +
            '<div class="mdl-frow gap"><button class="mdl-btn small" id="hw-bind">Bind it to the rig</button>' +
            '<button class="mdl-btn small danger" id="hw-unbind">Unbind</button></div>' +
            '<details class="mdl-more"><summary>How the weights are copied</summary>' +
            '<div class="hw-row"><span>Neighbours</span><input type="range" id="hw-k" min="1" max="8" step="1" value="3">' +
            '<input class="mdl-input num" type="number" id="hw-knum" min="1" max="8" step="1" value="3"></div>' +
            '<div class="hw-row"><span>Sharpness</span><input type="range" id="hw-fall" min="0.25" max="6" step="0.25" value="1">' +
            '<input class="mdl-input num" type="number" id="hw-fallnum" min="0.25" max="6" step="0.25" value="1"></div>' +
            '<div class="hw-row"><span>Reach</span><input type="range" id="hw-reach" min="0" max="0.5" step="0.005" value="0">' +
            '<input class="mdl-input num" type="number" id="hw-reachnum" min="0" max="0.5" step="0.005" value="0"></div>' +
            '<p class="mdl-note">How many vertices of the worn style vote for each of this piece\'s, how much louder ' +
            'the nearest of them is, and how far one may be and still count (0 lets any of them). ' +
            'They are used the next time it is bound.</p></details></div>' +
            '<div class="hw-weights' + gone(hair) + '" id="hw-weights"><b>Weights</b>' +
            '<p class="mdl-note" id="hw-wnote"></p>' +
            '<div id="hw-bones"></div>' +
            '<div class="hw-row"><span>Onto the head</span><input type="range" data-tune="toHead" min="0" max="1" step="0.02" value="0">' +
            '<input class="mdl-input num" type="number" data-tune="toHead" min="0" max="1" step="0.02" value="0"></div>' +
            '<div class="hw-row"><span>Smooth</span><input type="range" data-tune="smooth" min="0" max="6" step="1" value="0">' +
            '<input class="mdl-input num" type="number" data-tune="smooth" min="0" max="6" step="1" value="0"></div>' +
            '<div class="mdl-frow gap"><button class="mdl-btn small on" id="hw-wsave">Save weights</button>' +
            '<button class="mdl-btn small" id="hw-wreset">Back to what is saved</button></div></div>' +

            apply +

            "</div></div></div>";
    }

    q(sel) { return this.el ? this.el.querySelector(sel) : null; }

    state(msg) {
        const s = this.q("#hw-state");
        if (s) s.textContent = msg || "";
    }

    wire() {
        this.q("#hw-close").addEventListener("click", () => this.destroy());

        for (const b of this.el.querySelectorAll("[data-body]"))
            b.addEventListener("click", async () => {
                const g = Number(b.dataset.body) === 2 ? 2 : 1;
                if (g === this.gender) return;
                this.gender = g;
                this.refHair = 0;
                for (const o of this.el.querySelectorAll("[data-body]"))
                    o.classList.toggle("on", Number(o.dataset.body) === g);
                await this.load();
            });

        const ref = this.q("#hw-ref");
        if (ref) ref.addEventListener("change", async () => {
            this.refHair = Number(ref.value) || 0;
            try { await this.app.custom.setMeta(this.name, this.rememberRef()); } catch (e) { }
            await this.load();
        });

        const body = this.q("#hw-showbody");
        body.addEventListener("change", () => {
            this.body = body.checked;
            if (this.content && this.content.setBody) this.content.setBody(this.body);
        });

        const own = this.q("#hw-showhair");
        own.addEventListener("change", () => {
            if (this.content && this.content.hair) this.content.hair.show(own.checked);
        });

        const clip = this.q("#hw-clip");
        clip.addEventListener("change", () => this.playClip(clip.value));

        for (const el of this.el.querySelectorAll("[data-fit]")) {
            el.addEventListener("input", () => {
                if (!this.content || !this.content.fitter) return;
                const field = el.dataset.fit, index = Number(el.dataset.fi);
                const value = Number(el.value);
                if (!Number.isFinite(value)) return;
                this.content.fitter.set(field, index, value);
                for (const o of this.el.querySelectorAll('[data-fit="' + field + '"][data-fi="' + index + '"]'))
                    if (o !== el) o.value = String(value);
                this.dirty();
            });
        }

        for (const el of this.el.querySelectorAll("[data-tune]")) {
            el.addEventListener("input", () => {
                const what = el.dataset.tune;
                const v = Number(el.value);
                if (!Number.isFinite(v)) return;
                this.tune[what] = what === "smooth" ? Math.round(v) : v;
                for (const o of this.el.querySelectorAll('[data-tune="' + what + '"]')) if (o !== el) o.value = String(v);
                this.retune();
            });
        }

        for (const [range, num] of [["#hw-k", "#hw-knum"], ["#hw-fall", "#hw-fallnum"], ["#hw-reach", "#hw-reachnum"]]) {
            const a = this.q(range), b = this.q(num);
            if (!a || !b) continue;
            a.addEventListener("input", () => { b.value = a.value; });
            b.addEventListener("input", () => { a.value = b.value; });
        }

        const on = (sel, fn) => { const el = this.q(sel); if (el) el.addEventListener("click", fn); };
        on("#hw-wsave", () => this.saveWeights());
        on("#hw-wreset", () => this.resetWeights());

        on("#hw-auto", () => this.autoFit());
        on("#hw-save", () => this.save(false));
        on("#hw-both", () => this.save(true));
        on("#hw-bind", () => this.bind());
        on("#hw-unbind", () => this.unbind());
        on("#hw-apply", () => this.slot === "hair" ? this.apply() : this.applyAccessory());
    }

    /*
     * How far the piece's own texture has to be lifted before the player's
     * colour shows in it. Measured off the pictures the materials name, so a
     * black head of hair does not come out as a dark version of every colour.
     */
    async measureLift() {
        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        if (meta.tintLift > 0) return meta.tintLift;
        const mats = (meta.materials || []).filter(m => m && m.texture && m.texture.charAt(0) !== "@");
        if (!mats.length) return 1;
        let sum = 0;
        for (const m of mats) sum += await textureLift(this.app.custom.textureUrl(m.texture));
        return Math.round((sum / mats.length) * 1000) / 1000;
    }

    rememberRef() {
        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        const from = Object.assign({}, meta.rigFrom || {});
        from[this.gender === 2 ? "f" : "m"] = this.refHair;
        return { rigFrom: from };
    }

    /* The styles this body can wear, asked for once per body. */
    async styleList() {
        if (this.styles[this.gender]) return this.styles[this.gender];
        try {
            const d = await api.hairStyles(this.gender);
            this.styles[this.gender] = d.styles || [];
        } catch (e) {
            this.styles[this.gender] = [];
        }
        return this.styles[this.gender];
    }

    async fillStyles() {
        const sel = this.q("#hw-ref");
        if (!sel || !(this.slot === "hair" || this.slot === "hat")) return;
        const list = await this.styleList();
        if (!this.el) return;

        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        const kept = Number((meta.rigFrom || {})[this.gender === 2 ? "f" : "m"] || 0);
        if (!this.refHair) this.refHair = kept || (list.length ? list[0].style : 0);
        if (!list.some(s => s.style === this.refHair)) this.refHair = list.length ? list[0].style : 0;

        sel.innerHTML = list.map(s =>
            '<option value="' + s.style + '"' + (s.style === this.refHair ? " selected" : "") + ">" +
            esc((s.name || ("style " + s.style)) + "  (" + s.style + ")") + "</option>").join("");
    }

    fillClips() {
        const sel = this.q("#hw-clip");
        if (!sel) return;
        const clips = (this.content && this.content.clips) || [];
        const common = this.content && this.content.common !== undefined ? this.content.common : clips.length;
        const head = clips.slice(0, common), rest = clips.slice(common).sort();
        const one = c => '<option value="' + esc(c) + '"' + (c === this.clip ? " selected" : "") + ">" + esc(c) + "</option>";
        sel.innerHTML = '<option value="">standing still</option>' +
            head.map(one).join("") + (rest.length ? "<option disabled>----</option>" + rest.map(one).join("") : "");
        sel.value = this.clip;
    }

    /*
     * Playing an animation is what tells you whether the fit is right: a piece
     * that looks perfect on a standing body can cut through a shoulder the
     * moment the head turns. The sliders keep working while it runs.
     */
    async playClip(name) {
        this.clip = name || "";
        const note = this.q("#hw-clipnote");
        if (!this.content) return;
        if (!this.clip) {
            if (note) note.textContent = "Standing still.";
            await this.load();
            return;
        }
        if (note) note.textContent = "Playing " + this.clip + ". The sliders still work while it runs.";
        try { await this.content.play(this.clip); }
        catch (e) { if (note) note.textContent = this.clip + " could not be played."; }
    }

    async load() {
        const app = this.app;
        const entry = { kind: "custom", name: this.name, label: this.name, id: "custom:" + this.name };
        this.state("drawing the body");
        await this.fillStyles();

        let content = null;
        try {
            content = await app.sources.buildCustomOnBody(entry, {
                gender: this.gender, showBody: this.body, refHair: this.refHair
            });
        } catch (e) {
            this.state("");
            toast("The body could not be drawn: " + e.message, "err");
            return;
        }
        if (!this.el) {
            if (content && content.dispose) content.dispose();
            return;
        }
        this.content = content;
        app.stage.setContent(content);
        app.stage.frameAll();
        this.state("");

        const meta = (app.custom.props[this.name] || {}).meta || {};

        /* The lift is what makes the picked colour show through a texture that
         * was lifted with a colour of its own. A hair kept before it was
         * measured has none, so it is measured now and kept. */
        if (meta.slot === "hair" && !(meta.tintLift > 0)) {
            try {
                await app.custom.setMeta(this.name, { tintHair: true, tintLift: await this.measureLift() });
                await this.load();
                return;
            } catch (e) { }
        }

        const own = this.q("#hw-showhair");
        if (own && content && content.hair) content.hair.show(own.checked);

        this.fillClips();
        this.sliders();
        this.dirty();
        if (this.slot === "hair") {
            this.rigState();
            this.weightState();
        }

        if (this.clip) {
            try { await content.play(this.clip); } catch (e) { }
        }
    }

    /* The auto fit measures a standing body, so it stops the animation first. */
    async autoFit() {
        if (!this.content) return;
        if (this.content.bound) { this.state("a bound piece is nudged by hand"); return; }
        if (this.clip) { this.clip = ""; await this.load(); }
        if (!this.content.hair || !this.content.hair.auto) return;
        const r = this.content.hair.auto(this.content.fitter);
        this.sliders();
        this.dirty();
        this.state(r && r.measured
            ? "measured against the " + (this.slot === "hair" ? "style the body is wearing" : "hair under it")
            : (this.slot === "hair" || this.slot === "hat"
                ? "the body is wearing nothing to measure against, so only the angle was set"
                : "turned to face the way the body does; the size and the place are yours to set"));
    }

    /*
     * Bound or not, said in the panel. A bound piece still has its seven
     * numbers -- they move the bind rather than a holder -- so the only thing
     * that changes is that the weights are already decided.
     */
    rigState() {
        const bound = !!(this.content && this.content.bound);
        const note = this.q("#hw-rignote");
        const on = this.q("#hw-bind"), off = this.q("#hw-unbind");
        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        const rig = (meta.rig || {})[this.gender === 2 ? "f" : "m"];
        const other = (meta.rig || {})[this.gender === 2 ? "m" : "f"];

        if (note) note.textContent = bound
            ? "Bound to " + ((rig && rig.bones) || []).length + " bones" +
              (rig && rig.from ? ", copied from hair style " + rig.from : "") +
              ": it bends with the head and the neck instead of turning as one piece. " +
              "The sliders still move it; bind again after a big move so the weights are taken where it now sits." +
              (other ? "" : " The other body is not bound.")
            : "Hanging off the head bone, so it turns with the head and nothing else. Binding it copies the " +
              "weights from the style the body is wearing, which is what hair past the ears needs.";

        if (on) on.textContent = bound ? "Bind it again" : "Bind it to the rig";
        if (off) off.disabled = !bound;
        const auto = this.q("#hw-auto");
        if (auto) auto.disabled = bound;
    }

    /*
     * The weights, in the terms a person thinks in.
     *
     * What is stored is the base and it is never dragged: a per-bone factor, a
     * pull towards the head and a few rounds of smoothing are applied to a copy
     * of it every time a slider moves, and Save makes the copy the base. So
     * dialling the neck down and back up again lands exactly where it started,
     * and nothing compounds while a slider is being held.
     */
    weightState() {
        const panel = this.q("#hw-weights");
        if (!panel) return;
        const bound = !!(this.content && this.content.bound);
        panel.classList.toggle("off", !bound);
        this.base = null;
        this.near = null;
        if (!bound) return;

        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        const rig = (meta.rig || {})[this.gender === 2 ? "f" : "m"] || {};
        this.bones = (rig.bones || []).slice();

        const parts = this.content.parts || [];
        this.base = parts.map(mesh => {
            const gi = mesh.geometry.getAttribute("skinIndex");
            const gw = mesh.geometry.getAttribute("skinWeight");
            if (!gi || !gw) return null;
            return { index: Uint16Array.from(gi.array), weight: Float32Array.from(gw.array) };
        });

        let head = this.bones.indexOf("Bip01 Head");
        if (head < 0) head = this.bones.findIndex(n => /head/i.test(n));
        this.tune = { scale: new Float32Array(this.bones.length).fill(1), toHead: 0, smooth: 0, head };

        const how = rig.how || {};
        const set = (sel, numSel, v) => {
            const a = this.q(sel), b = this.q(numSel);
            if (a) a.value = String(v);
            if (b) b.value = String(v);
        };
        set("#hw-k", "#hw-knum", how.neighbours || 3);
        set("#hw-fall", "#hw-fallnum", how.falloff || 1);
        set("#hw-reach", "#hw-reachnum", how.reach || 0);
        for (const el of this.el.querySelectorAll('[data-tune="toHead"]')) el.value = "0";
        for (const el of this.el.querySelectorAll('[data-tune="smooth"]')) el.value = "0";

        this.renderBones();
        const note = this.q("#hw-wnote");
        if (note) note.textContent = head >= 0
            ? "What each bone holds of the piece. Turn one down and its share is handed to the others on the same vertices."
            : "What each bone holds of the piece. There is no head bone among them, so the pull below has nothing to pull onto.";
    }

    renderBones() {
        const box = this.q("#hw-bones");
        if (!box || !this.base) return;
        const live = this.live || this.base;
        const shares = boneShares(live, this.bones.length);
        box.innerHTML = this.bones.map((name, i) =>
            '<div class="hw-row bone"><span title="' + esc(name) + '">' + esc(name.replace(/^Bip01 /, "")) + "</span>" +
            '<input type="range" data-bone="' + i + '" min="0" max="2" step="0.05" value="' + (this.tune.scale[i] || 0) + '">' +
            '<em>' + Math.round((shares[i] || 0) * 100) + "%</em></div>").join("");
        for (const el of box.querySelectorAll("[data-bone]"))
            el.addEventListener("input", () => {
                const at = Number(el.dataset.bone);
                const v = Number(el.value);
                if (!Number.isFinite(v)) return;
                this.tune.scale[at] = v;
                this.retune(true);
            });
    }

    retune(keepRows) {
        if (!this.base || !this.content) return;
        if (this.tune.smooth > 0 && !this.near)
            this.near = (this.content.parts || []).map(m => neighboursOf(m.geometry));
        this.live = applyTune(this.base, this.near, this.tune);
        showSkins(this.content.parts || [], this.live);
        if (keepRows) {
            const shares = boneShares(this.live, this.bones.length);
            const box = this.q("#hw-bones");
            if (box) box.querySelectorAll(".hw-row.bone em").forEach((el, i) => {
                el.textContent = Math.round((shares[i] || 0) * 100) + "%";
            });
        } else {
            this.renderBones();
        }
        this.state("weights changed, not saved");
    }

    async saveWeights() {
        if (this.busy || !this.base) return;
        this.busy = true;
        try {
            const skins = (this.live || this.base).map(one => one ? { index: b64(one.index), weight: b64(one.weight) } : null);
            const how = {
                neighbours: Number(this.q("#hw-knum").value) || 3,
                falloff: Number(this.q("#hw-fallnum").value) || 1,
                reach: Number(this.q("#hw-reachnum").value) || 0
            };
            await this.app.custom.setWeights(this.name, this.gender, skins, how);
            this.base = copySkins(this.live || this.base);
            this.live = null;
            this.tune.scale.fill(1);
            this.tune.toHead = 0;
            this.tune.smooth = 0;
            for (const el of this.el.querySelectorAll('[data-tune]')) el.value = "0";
            this.renderBones();
            this.state("weights saved");
        } catch (e) {
            toast("The weights could not be saved: " + e.message, "err");
        }
        this.busy = false;
    }

    resetWeights() {
        if (!this.base) return;
        this.tune.scale.fill(1);
        this.tune.toHead = 0;
        this.tune.smooth = 0;
        for (const el of this.el.querySelectorAll("[data-tune]")) el.value = "0";
        this.live = copySkins(this.base);
        showSkins(this.content.parts || [], this.live);
        this.renderBones();
        this.state("back to the weights that are saved");
    }

    sliders() {
        if (!this.content || !this.content.fitter) return;
        const fit = this.content.fitter.get();
        for (const el of this.el.querySelectorAll("[data-fit]")) {
            const field = el.dataset.fit, index = Number(el.dataset.fi);
            const v = field === "scale" ? fit.scale : fit[field][index];
            el.value = String(Math.round(v * 1000) / 1000);
        }
    }

    /* Whether what is on screen is what is stored, said in words rather than
     * left for the user to remember. */
    dirty() {
        const note = this.q("#hw-fitnote");
        if (!note) return;
        if (!this.content || !this.content.fitter) { note.textContent = ""; return; }

        const meta = (this.app.custom.props[this.name] || {}).meta || {};
        const g = this.gender === 2 ? "f" : "m";
        const rig = (meta.rig || {})[g];
        const kept = this.content.bound ? (rig && rig.fit) : (this.gender === 2 ? meta.fitF : meta.fitM);
        const now = this.content.fitter.get();
        const same = kept && Math.abs((kept.scale || 1) - now.scale) < 1e-4 &&
            [0, 1, 2].every(i => Math.abs((kept.pos || [0, 0, 0])[i] - now.pos[i]) < 1e-4) &&
            [0, 1, 2].every(i => Math.abs((kept.rot || [0, 0, 0])[i] - now.rot[i]) < 1e-4);
        const otherOne = this.content.bound
            ? (meta.rig || {})[this.gender === 2 ? "m" : "f"]
            : (this.gender === 2 ? meta.fitM : meta.fitF);
        note.textContent = (same ? "This body's fit is saved." : "This body's fit is NOT saved yet.") +
            (otherOne ? "" : " The other body has nothing saved yet.");
    }

    async save(both) {
        if (!this.content || !this.content.fitter || this.busy) return;
        this.busy = true;
        const fit = this.content.fitter.get();
        try {
            if (this.content.bound) {
                const bind = this.content.fitter.bindMatrix ? this.content.fitter.bindMatrix() : null;
                await this.app.custom.setRigFit(this.name, this.gender, fit, bind);
                this.state(both ? "a bound piece is saved for the body it is bound to" : "saved");
            } else {
                await this.app.custom.setFit(this.name, this.gender, fit);
                if (both) await this.app.custom.setFit(this.name, this.gender === 2 ? 1 : 2, fit);
                this.state(both ? "saved for both bodies" : "saved");
            }
            this.dirty();
        } catch (e) {
            toast("The fit could not be saved: " + e.message, "err");
        }
        this.busy = false;
    }

    /*
     * Weight the piece to the body's own skeleton, copying from the style the
     * mannequin has on. What is bound is the piece where it stands, so the
     * animation is stopped first and the fit is saved before the weights are
     * taken.
     */
    async bind() {
        if (this.busy || !this.content) return;
        if (!this.content.hair || !this.content.holder || !(this.content.parts || []).length) {
            toast("There is nothing here to bind.", "err");
            return;
        }

        this.busy = true;
        const bar = this.q("#hw-bind");
        bar.disabled = true;
        try {
            if (this.clip) { this.clip = ""; await this.load(); }

            const fit = this.content.fitter ? this.content.fitter.get() : null;
            if (fit && !this.content.bound) await this.app.custom.setFit(this.name, this.gender, fit);

            const THREE = this.app.E.THREE;
            const hair = this.content.hair;
            const made = bindToRig(THREE, {
                group: hair.group(),
                holder: this.content.holder,
                parts: this.bindParts(THREE),
                reference: hair.reference(),
                headBone: hair.headBone(),
                neighbours: Number((this.q("#hw-knum") || {}).value) || 0,
                falloff: Number((this.q("#hw-fallnum") || {}).value) || 0,
                reach: Number((this.q("#hw-reachnum") || {}).value) || 0
            });
            if (made.error) throw new Error(made.error);

            await this.app.custom.setRig(this.name, this.gender, {
                bones: made.bones,
                inverses: b64(made.inverses),
                bind: made.bind,
                fit: fit || null,
                from: this.refHair || 0,
                how: made.how
            }, made.skins.map(one => one ? { index: b64(one.index), weight: b64(one.weight) } : null));

            this.state("bound to " + made.bones.length + " bone" + (made.bones.length === 1 ? "" : "s"));
            await this.load();
            toast(this.label + " follows the rig on the " + (this.gender === 2 ? "female" : "male") + " body, " +
                  "weighted like hair style " + this.refHair +
                  (made.strays ? ". " + made.strays + " vertices were too far from it to copy from and went on the head bone." : "."));
        } catch (e) {
            toast("It could not be bound: " + e.message, "err");
        }
        bar.disabled = false;
        this.busy = false;
    }

    /*
     * What the transfer reads the piece's vertices from. Unbound that is the
     * preview objects themselves; bound there is no holder under them any more,
     * so the world each part sits in is rebuilt from its bind.
     */
    bindParts(THREE) {
        const parts = this.content.parts || [];
        if (!this.content.bound) return parts;
        const group = this.content.hair.group();
        group.updateMatrixWorld(true);
        return parts.map(mesh => ({
            geometry: mesh.geometry,
            matrixWorld: new THREE.Matrix4().multiplyMatrices(group.matrixWorld, mesh.bindMatrix),
            updateMatrixWorld() { }
        }));
    }

    async unbind() {
        if (this.busy || !this.content) return;
        if (!this.app.custom.boundTo(this.name, this.gender)) { this.state("it is not bound"); return; }
        this.busy = true;
        try {
            await this.app.custom.setRig(this.name, this.gender, null, null);
            this.state("back on the head bone");
            await this.load();
        } catch (e) {
            toast("It could not be unbound: " + e.message, "err");
        }
        this.busy = false;
    }

    /*
     * Hand it over as a hair style.
     *
     * The tabledata is NOT written here: the panel prepares a hair style -- the
     * model, its fit and its weights are real files by now -- and says exactly
     * what to add and where, so the file with an owner stays with its owner.
     * What comes back is read off the tables the site can see, so the numbers
     * are the ones the rows would really take.
     */
    async apply() {
        if (this.busy) return;
        const male = this.q("#hw-male").checked;
        const female = this.q("#hw-female").checked;
        if (!male && !female) { toast("Pick at least one body to offer it to.", "err"); return; }
        const label = (this.q("#hw-style").value || "").trim();
        if (!label) { toast("Give the style a name.", "err"); return; }

        this.busy = true;
        try {
            const meta = (this.app.custom.props[this.name] || {}).meta || {};
            const ready = g => !!((meta.rig && meta.rig[g]) || (g === "m" ? meta.fitM : meta.fitF));
            if ((male && !ready("m")) || (female && !ready("f")))
                toast("One of the bodies has nothing saved yet, and on that one the hair will sit where the " +
                      "head bone happens to be. Fit it there too before anybody wears it.", "err");

            const plan = await api.hairStylePlan(this.name, label, male, female);
            this.showPlan(plan);
            this.state("ready: hair style " + plan.id + " once the rows are added");
        } catch (e) {
            toast("The rows could not be worked out: " + e.message, "err");
        }
        this.busy = false;
    }

    /*
     * Hand it over as an item of its slot. Read only, like the hair: the plan
     * is the row the slot's table would take, with the numbers it would carry.
     */
    async applyAccessory() {
        if (this.busy) return;
        const label = (this.q("#hw-style").value || "").trim();
        if (!label) { toast("Give the item a name.", "err"); return; }

        this.busy = true;
        try {
            const meta = (this.app.custom.props[this.name] || {}).meta || {};
            const sex = Number((this.q("#hw-sex") || {}).value) | 0;
            const ready = g => !!(g === "m" ? meta.fitM : meta.fitF);
            if ((sex !== 2 && !ready("m")) || (sex !== 1 && !ready("f")))
                toast("One of the bodies has nothing saved yet, and on that one the piece will sit where the " +
                      "bone happens to be. Fit it there too before anybody wears it.", "err");

            const opts = {
                sex,
                level: Number((this.q("#hw-level") || {}).value) || 1,
                equipType: Number((this.q("#hw-hattype") || {}).value) | 0,
                aniStyle: Number((this.q("#hw-anistyle") || {}).value) | 0
            };
            if (this.slot === "weapon" && (meta.aniStyle | 0) !== opts.aniStyle) {
                try { await this.app.custom.setMeta(this.name, { aniStyle: opts.aniStyle }); } catch (e) { }
            }
            const plan = await api.accessoryPlan(this.name, label, this.slot, opts);
            this.showItemPlan(plan);
            this.state("ready: " + plan.typeName.toLowerCase() + " " + plan.id + " once the rows are added");
        } catch (e) {
            toast("The rows could not be worked out: " + e.message, "err");
        }
        this.busy = false;
    }

    showItemPlan(plan) { showItemPlan(plan); }

    showPlan(plan) { showHairPlan(plan); }

    destroy() {
        if (!this.el) return;
        const el = this.el;
        this.el = null;
        this.app.stage.reparent(this.app.q("#mdl-stage"));
        el.remove();
        this.content = null;
        this.app.afterHairWindow(this.name);
    }
}
