import { esc, fmtNum, toast } from "./env.js";

function section(title, body, open) {
    return '<details class="nan-sec"' + (open === false ? "" : " open") + "><summary>" + esc(title) +
           '</summary><div class="secbody">' + body + "</div></details>";
}

function rows(list) {
    let h = '<table class="nan-kv">';
    for (const r of list) h += "<tr><th>" + esc(r[0]) + "</th><td>" + esc(r[1]) + "</td></tr>";
    return h + "</table>";
}

function dim(v) { return (Math.round(v * 1000) / 1000).toString(); }

export class Inspector {
    constructor(host, ctx) {
        this.host = host;
        this.ctx = ctx;
        this.entry = null;
        this.content = null;
        this.mats = [];
    }

    clear(message) {
        this.stopClock();
        this.entry = null;
        this.content = null;
        this.mats = [];
        this.bindList = null;
        this.host.innerHTML = '<div class="nan-empty">' + esc(message || "Pick a nano on the left.") + "</div>";
    }

    show(entry, content) {
        this.stopClock();
        // a fresh draw (another nano, or the same one after a save) starts the
        // sound list from what the content now says, not from the last edit
        this.bindList = null;
        if (!this.entry || this.entry.id !== entry.id) this.bindClip = null;
        this.entry = entry;
        this.content = content;
        const stats = this.ctx.stage.stats(content && content.objects);
        const info = (content && content.info) || { title: entry.label, subtitle: "", rows: [] };

        let html = '<div class="nan-ihead"><b>' + esc(info.title) + "</b><span>" + esc(info.subtitle || "") + "</span></div>";

        html += section("Nano", rows(info.rows || []) + this.modelToolsHtml(content));

        const size = stats.size;
        html += section("Geometry", rows([
            ["Meshes", fmtNum(stats.meshes)],
            ["Triangles", fmtNum(stats.tris)],
            ["Vertices", fmtNum(stats.verts)],
            ["Materials", String(stats.materials.length)],
            ["Textures", String(stats.textures)],
            ["Size (x y z)", dim(size.x) + "  " + dim(size.y) + "  " + dim(size.z)]
        ]));

        if (content && content.clips && content.clips.length)
            html += section("Animation", this.clipsHtml(content.clips, content.playing, content.wired | 0) + this.clipToolsHtml(content));
        else if (content)
            html += section("Animation", '<p class="nan-note">No clip on this model yet.</p>' + this.clipToolsHtml(content));

        if (content && content.sounds)
            html += section("Sounds", this.soundsHtml(content.sounds, content.soundsOn !== false) + this.bindHtml(content));

        if (content && content.tunes && content.tunes.length)
            html += section("Powers", this.tunesHtml(content.tunes), false);

        html += section("Parts", this.partsHtml(stats.parts), stats.parts.length <= 12);
        html += section("Materials", this.matsHtml(stats.materials, content), false);

        this.host.innerHTML = html;
        this.wire();
    }

    /*
     * Every clip the model actually carries, the ones the game plays first and
     * the rest -- emotes, dances, a spellcasting wind-up -- under their own
     * heading. A nano with only a handful is not a fault of the panel: three of
     * them (Johnny Bravo, Cheese, Ben) were shipped with far less artwork than
     * the others.
     */
    clipsHtml(clips, playing, wired) {
        const one = c => '<button class="nan-btn small clip' + (c === playing ? " on" : "") +
                         '" data-clip="' + esc(c) + '">' + esc(c) + "</button>";
        let h = '<div class="nan-clips">';
        for (const c of clips.slice(0, wired)) h += one(c);
        h += "</div>";
        const spare = clips.slice(wired);
        if (spare.length) {
            h += '<p class="nan-note">Not wired to anything in game:</p><div class="nan-clips spare">';
            for (const c of spare) h += one(c);
            h += "</div>";
        }
        return h + '<p class="nan-note">The clip you pick repeats. The game drops back into an idle ' +
               'when one ends; here it goes round instead, so a motion the artwork never meant to ' +
               'loop -- a summon, a withdrawal -- snaps as it comes back to the start.</p>';
    }

    /*
     * The nano's sounds: first the ones its clips fire, each with the clip and
     * the second it fires at, then whatever else its bundle keeps under its
     * name. Every row plays on its own; the box at the top decides whether
     * the running clip's sounds are heard as it goes round.
     */
    soundsHtml(sounds, on) {
        const play = (file, bundle) => '<button class="nan-btn small sndplay" data-file="' + esc(file) +
            '" data-bundle="' + esc(bundle || "") + '" title="Play">&#9654;</button>';
        let h = '<label class="nan-check"><input type="checkbox" id="nan-sndon"' + (on ? " checked" : "") +
                '> Play the clip\'s sounds as it runs</label>';
        if (!sounds.played.length && !sounds.extra.length)
            return h + '<p class="nan-note">No sound is wired to any clip, and the bundle keeps none under this nano\'s name.</p>';
        if (sounds.played.length) {
            h += '<p class="nan-note">Fired by the clips:</p><table class="nan-kv sounds">';
            for (const s of sounds.played)
                h += "<tr><td>" + play(s.file) + "</td><th>" + esc(s.file) + "</th><td>" +
                     esc(s.at.map(a => a.clip + " @ " + a.time + "s").join(", ")) + "</td></tr>";
            h += "</table>";
        }
        if (sounds.extra.length) {
            h += '<p class="nan-note">In ' + esc(sounds.bundle || "the bundle") + ', not fired by any clip:</p><table class="nan-kv sounds">';
            for (const s of sounds.extra)
                h += "<tr><td>" + play(s.play, s.bundle) + "</td><th>" + esc(s.file) + "</th><td>" + esc(s.bundle || "") + "</td></tr>";
            h += "</table>";
        }
        return h + '<p class="nan-note">A name with (RAND:a-b) in it picks one of those numbers each time, the way the game does.</p>';
    }

    /*
     * Replacing the model. The stored one (if any) is described, and either
     * way an .fbx can be brought in to stand in for the bundle's artwork.
     */
    modelToolsHtml(content) {
        const doc = content && content.doc;
        const stored = doc && doc.model;
        let h = "";
        if (stored)
            h += '<p class="nan-note">Drawn from a stored model: ' + esc(stored.source || "an uploaded .fbx") + ", " +
                 stored.bones + " bones, " + stored.parts + " part" + (stored.parts === 1 ? "" : "s") +
                 ", scale " + esc(String(stored.scale)) + (stored.mirror === false ? ", not mirrored" : "") + ".</p>";
        else
            h += '<p class="nan-note">Drawn from the game\'s bundle. A stored model would stand in for it here and in the web client.</p>';
        h += '<div class="nan-frow gap"><button class="nan-btn small" id="nan-replace">Replace model (.fbx)</button>' +
             (stored ? '<button class="nan-btn small danger" id="nan-unreplace">Back to the bundle model</button>' : "") + "</div>";
        return h;
    }

    /*
     * Where a clip comes from besides the artwork: an .fbx, or another nano.
     * The stored clips are listed with a way to drop each one.
     */
    clipToolsHtml(content) {
        const doc = content && content.doc;
        const stored = (doc && doc.clips) || {};
        const names = Object.keys(stored).sort();
        let h = '<div class="nan-frow gap"><button class="nan-btn small" id="nan-addclip">Add from .fbx</button>' +
                '<button class="nan-btn small" id="nan-borrow">Borrow from another nano</button></div>';
        if (names.length) {
            h += '<p class="nan-note">Stored clips, played instead of the artwork\'s when the name is the same:</p><table class="nan-kv clips">';
            for (const n of names) {
                const c = stored[n];
                h += "<tr><th>" + esc(n) + "</th><td>" + esc((c.length || 0).toFixed(2)) + " s, " + c.bones + " bone" + (c.bones === 1 ? "" : "s") +
                     (c.source ? ", from " + esc(c.source) : "") + '</td><td><button class="nan-btn small danger dropclip" data-clip="' + esc(n) + '" title="Remove">&#10005;</button></td></tr>';
            }
            h += "</table>";
        }
        h += '<p class="nan-note">The game plays stand1-3, call, withdraw, discharge, skill1-3, win, tie, lose, happy, sad; ' +
             'a clip stored under one of those names is what the summon uses.</p>';
        return h;
    }

    /*
     * Pinning sounds to a clip. The form works on ONE clip at a time -- the
     * one running, unless another is picked -- and shows the sounds it will
     * fire: the stored list when there is one, else what the clip carries.
     */
    bindHtml(content) {
        const clips = (content && content.clips) || [];
        if (!clips.length) return "";
        return '<div id="nan-bindbox"></div>';
    }

    /*
     * The timeline for one clip -- the one running, or the one picked -- with
     * every pinned sound as a mark on it. Every change goes onto the running
     * clip at once, so it is heard on the next lap before anything is saved;
     * Save keeps it, Revert takes it back.
     */
    bindState(content) {
        const clips = content.clips || [];
        const pick = this.bindClip && clips.indexOf(this.bindClip) >= 0 ? this.bindClip : (content.playing || clips[0]);
        if (pick !== this.bindClip || !this.bindList) {
            this.bindClip = pick;
            const stored = (content.doc && content.doc.sounds) || {};
            const list = stored[pick] ? stored[pick] : content.clipSounds(pick);
            this.bindList = list.map(e => ({ time: Math.round((+e.time || 0) * 100) / 100, file: String(e.file || "") }));
            this.bindStored = !!stored[pick];
            this.bindDirty = false;
        }
        return pick;
    }

    renderBind() {
        const content = this.content;
        const box = this.host.querySelector("#nan-bindbox");
        if (!box || !content) return;
        const pick = this.bindState(content);
        const len = content.clipLength(pick) || 1;
        const clips = content.clips || [];

        let h = '<div class="nan-frow gap"><label class="nan-matpick"><span>Clip</span><select class="nan-input" id="nan-bindclip">';
        for (const c of clips) h += '<option value="' + esc(c) + '"' + (c === pick ? " selected" : "") + ">" + esc(c) + "</option>";
        h += "</select></label>" +
             '<button class="nan-btn small" id="nan-bindpause">' + (content.isPaused() ? "Play" : "Pause") + "</button>" +
             '<span class="nan-note nan-clock" id="nan-bindclock">0.00 / ' + len.toFixed(2) + " s</span></div>";
        h += '<div class="nan-timeline"><input type="range" id="nan-bindscrub" min="0" max="' + len.toFixed(3) + '" step="0.01" value="0">' +
             '<div class="nan-marks" id="nan-bindmarks">' + this.bindMarksHtml(len) + "</div></div>";
        h += '<table class="nan-kv sounds" id="nan-bindlist">' + this.bindRowsHtml(len) + "</table>";

        const played = content.sounds.played.map(s => s.file);
        const extra = content.sounds.extra.map(s => s.play);
        h += '<div class="nan-frow gap"><select class="nan-input" id="nan-bindpick" style="flex:1;min-width:0">';
        if (played.length) h += '<optgroup label="Fired by this nano\'s clips">' + played.map(f => '<option value="' + esc(f) + '">' + esc(f) + "</option>").join("") + "</optgroup>";
        if (extra.length) h += '<optgroup label="In the bundle">' + extra.map(f => '<option value="' + esc(f) + '">' + esc(f) + "</option>").join("") + "</optgroup>";
        h += '<option value="__other">Another file...</option></select>' +
             '<input class="nan-input" id="nan-bindfile" placeholder="file name" style="flex:1;min-width:0" hidden>' +
             '<button class="nan-btn small" id="nan-bindprev" title="Hear it">&#9654;</button>' +
             '<button class="nan-btn small" id="nan-bindadd" title="Pin it at the playhead">Add at playhead</button></div>';
        h += '<div class="nan-frow gap"><button class="nan-btn small" id="nan-bindsave"' + (this.bindDirty ? "" : " disabled") + ">Save for " + esc(pick) + "</button>" +
             '<button class="nan-btn small" id="nan-bindrevert"' + (this.bindDirty ? "" : " disabled") + ">Revert</button>" +
             (this.bindStored ? '<button class="nan-btn small danger" id="nan-bindreset">Use the clip\'s own sounds</button>' : "") +
             "</div>";
        h += '<p class="nan-note">' + (this.bindDirty ? "Unsaved: the clip is already playing this list." :
             this.bindStored ? "This clip plays the stored list." : "This clip plays what the artwork gave it.") +
             " Drag the slider or click a mark to scrub; the model pauses while you do.</p>";
        box.innerHTML = h;
        this.wireBind();
        this.startClock();
    }

    bindMarksHtml(len) {
        return this.bindList.map((e, i) =>
            '<span class="nan-mark" data-at="' + i + '" style="left:' + (Math.min(1, e.time / len) * 100).toFixed(2) + '%" title="' +
            esc(e.file + " @ " + e.time.toFixed(2) + " s") + '"></span>').join("");
    }

    bindRowsHtml(len) {
        if (!this.bindList.length) return '<tr><td colspan="4"><span class="nan-note">No sound on this clip. Pick one below and pin it at the playhead.</span></td></tr>';
        return this.bindList.map((e, i) =>
            '<tr><td><button class="nan-btn small sndplay" data-file="' + esc(e.file) + '" data-bundle="" title="Hear it">&#9654;</button></td>' +
            "<th>" + esc(e.file) + "</th>" +
            '<td><input class="nan-input bindtime" type="number" step="0.01" min="0" max="' + len.toFixed(2) + '" value="' + e.time.toFixed(2) + '" data-at="' + i + '" title="seconds into the clip"> s</td>' +
            '<td><button class="nan-btn small bindhere" data-at="' + i + '" title="Move to the playhead">&#8676;</button> ' +
            '<button class="nan-btn small danger bindrm" data-at="' + i + '" title="Remove">&#10005;</button></td></tr>').join("");
    }

    /* Push the working list onto the running clip and redraw the rows and marks. */
    bindChanged() {
        const content = this.content;
        this.bindList.sort((a, b) => a.time - b.time);
        this.bindDirty = true;
        if (content && content.setClipSounds) content.setClipSounds(this.bindClip, this.bindList);
        this.renderBind();
    }

    startClock() {
        this.stopClock();
        const content = this.content;
        const step = () => {
            this.clockRaf = requestAnimationFrame(step);
            const slider = this.host.querySelector("#nan-bindscrub");
            const clock = this.host.querySelector("#nan-bindclock");
            if (!slider || !content || !content.time) { this.stopClock(); return; }
            const t = content.time();
            if (!this.scrubbing) slider.value = t.toFixed(2);
            if (clock) clock.textContent = t.toFixed(2) + " / " + (content.clipLength(this.bindClip) || 0).toFixed(2) + " s";
        };
        this.clockRaf = requestAnimationFrame(step);
    }

    stopClock() {
        if (this.clockRaf) cancelAnimationFrame(this.clockRaf);
        this.clockRaf = 0;
    }

    wireBind() {
        const content = this.content, entry = this.entry, ctx = this.ctx;
        const q = sel => this.host.querySelector(sel);
        const on = (sel, ev, fn) => { const el = q(sel); if (el) el.addEventListener(ev, fn); };
        const playhead = () => content.time();

        on("#nan-bindclip", "change", () => { this.bindClip = q("#nan-bindclip").value; this.bindList = null; if (content.play) { content.playing = this.bindClip; content.play(this.bindClip); } this.renderBind(); this.markClip(); });
        on("#nan-bindpause", "click", () => { content.pause(!content.isPaused()); q("#nan-bindpause").textContent = content.isPaused() ? "Play" : "Pause"; });

        const scrub = q("#nan-bindscrub");
        if (scrub) {
            const seek = () => { content.pause(true); const b = q("#nan-bindpause"); if (b) b.textContent = "Play"; content.scrub(Number(scrub.value)); };
            scrub.addEventListener("pointerdown", () => { this.scrubbing = true; });
            scrub.addEventListener("input", seek);
            scrub.addEventListener("change", () => { seek(); this.scrubbing = false; });
            scrub.addEventListener("pointerup", () => { this.scrubbing = false; });
        }
        for (const m of this.host.querySelectorAll("#nan-bindmarks .nan-mark")) m.addEventListener("click", () => {
            const e = this.bindList[Number(m.dataset.at)];
            if (!e) return;
            content.pause(true);
            const b = q("#nan-bindpause"); if (b) b.textContent = "Play";
            content.scrub(e.time);
            if (content.playSound) content.playSound(e.file, "");
        });

        for (const b of this.host.querySelectorAll("#nan-bindlist button.sndplay")) b.addEventListener("click", () => content.playSound(b.dataset.file, ""));
        for (const i of this.host.querySelectorAll("#nan-bindlist input.bindtime")) i.addEventListener("change", () => {
            const e = this.bindList[Number(i.dataset.at)];
            if (!e) return;
            const t = Number(i.value);
            if (!(t >= 0)) { i.value = e.time.toFixed(2); return; }
            e.time = Math.round(t * 100) / 100;
            this.bindChanged();
        });
        for (const b of this.host.querySelectorAll("#nan-bindlist button.bindhere")) b.addEventListener("click", () => {
            const e = this.bindList[Number(b.dataset.at)];
            if (!e) return;
            e.time = Math.round(playhead() * 100) / 100;
            this.bindChanged();
        });
        for (const b of this.host.querySelectorAll("#nan-bindlist button.bindrm")) b.addEventListener("click", () => {
            this.bindList.splice(Number(b.dataset.at), 1);
            this.bindChanged();
        });

        const pick = q("#nan-bindpick"), other = q("#nan-bindfile");
        const chosen = () => pick.value === "__other" ? other.value.trim() : pick.value;
        if (pick) pick.addEventListener("change", () => { other.hidden = pick.value !== "__other"; if (!other.hidden) other.focus(); });
        on("#nan-bindprev", "click", () => { const f = chosen(); if (f) content.playSound(f, ""); });
        on("#nan-bindadd", "click", () => {
            const f = chosen();
            if (!f) { toast("Pick a sound first.", "err"); return; }
            this.bindList.push({ time: Math.round(playhead() * 100) / 100, file: f });
            this.bindChanged();
        });
        on("#nan-bindsave", "click", () => ctx.onSaveSounds(entry, this.bindClip, this.bindList.slice()));
        on("#nan-bindrevert", "click", () => {
            if (content.revertClipSounds) content.revertClipSounds(this.bindClip);
            this.bindList = null;
            this.renderBind();
        });
        on("#nan-bindreset", "click", () => ctx.onSaveSounds(entry, this.bindClip, null));
    }

    /* Light the Animation button of the clip the timeline is on. */
    markClip() {
        for (const o of this.host.querySelectorAll("button.clip")) o.classList.toggle("on", o.dataset.clip === this.bindClip);
    }

    tunesHtml(tunes) {
        let h = "";
        for (const t of tunes)
            h += '<div class="nan-tune"><b>' + esc(t.name || ("Tune " + t.number)) + "</b>" +
                 "<span>" + esc(t.type || "") + " . tune " + t.number + " . skill " + t.skillId + "</span>" +
                 "<span>" + esc(t.description || "") + "</span></div>";
        return h;
    }

    partsHtml(parts) {
        if (!parts.length) return '<p class="nan-note">No drawable parts.</p>';
        let h = '<table class="nan-kv parts"><tr><th>Part</th><th>Tris</th><th>Material</th></tr>';
        for (const p of parts)
            h += "<tr><td>" + esc(p.name) + (p.skinned ? ' <span class="tag">skinned</span>' : "") +
                 "</td><td>" + fmtNum(p.tris) + "</td><td>" + esc(p.material) + "</td></tr>";
        return h + "</table>";
    }

    /*
     * One row per material: the picture it is drawn with, which uploaded file
     * to draw it with instead, and a way to get the original out as a PNG.
     *
     * The swap is keyed on the ORIGINAL texture's name, which is what the
     * engine hands back even while a swap is standing in for it, so picking a
     * second replacement replaces the first rather than stacking on it.
     */
    matsHtml(mats, content) {
        this.mats = mats;
        if (!mats.length) return '<p class="nan-note">No materials.</p>';
        const OC = this.ctx.OC;
        const swappable = !!(content && content.swapTarget);
        const swaps = (content && content.swaps) || {};
        let h = "";
        let anyKey = false;
        for (let i = 0; i < mats.length; i++) {
            const m = mats[i];
            const map = OC.mapOf(m.mat);
            const thumb = map ? this.ctx.stage.textureThumb(map) : null;
            const shape = map && map.image ? map.image.width + " x " + map.image.height : "no texture";
            const key = swappable ? OC.texKeyOf(m.mat) : "";
            if (key) anyKey = true;
            h += '<div class="nan-matrow">' +
                 (thumb ? '<img src="' + thumb + '">' : '<span class="noimg"></span>') +
                 "<div><b>" + esc(m.name || "(unnamed)") + "</b><span>" + esc(m.type) + " . " + esc(shape) + "</span>" +
                 "<span>" + (m.mat.transparent ? "transparent" : "opaque") + ", " + m.uses + " part" + (m.uses === 1 ? "" : "s") + "</span>" +
                 (key ? this.swapHtml(key, swaps[key] || "") : "") +
                 (map ? '<button class="nan-btn small matexp" data-mat="' + i + '">Export texture</button>' : "") +
                 "</div></div>";
        }
        if (swappable && !anyKey)
            h += '<p class="nan-note">None of these name a texture to key a swap on.</p>';
        else if (swappable)
            h += '<div class="nan-frow gap"><button class="nan-btn small" id="nan-texup">Upload a texture</button></div>';
        return h;
    }

    swapHtml(key, chosen) {
        const opts = ['<option value="">' + esc(key) + " (as shipped)</option>"];
        let known = false;
        for (const t of this.ctx.textures()) {
            if (t.name === chosen) known = true;
            opts.push('<option value="' + esc(t.name) + '"' + (t.name === chosen ? " selected" : "") + ">" + esc(t.name) + "</option>");
        }
        if (chosen && !known) opts.push('<option value="' + esc(chosen) + '" selected>' + esc(chosen) + "</option>");
        return '<label class="nan-matpick"><span>Texture</span><select class="nan-input matswap" data-swap="' +
               esc(key) + '">' + opts.join("") + "</select></label>";
    }

    wire() {
        const content = this.content;

        for (const b of this.host.querySelectorAll("button.clip")) b.addEventListener("click", () => {
            if (!content || !content.play) return;
            content.playing = b.dataset.clip;
            if (content.pause) content.pause(false);
            content.play(b.dataset.clip);
            for (const other of this.host.querySelectorAll("button.clip")) other.classList.toggle("on", other === b);
            // the sound timeline follows the clip that is running
            if (this.bindClip !== b.dataset.clip) { this.bindClip = b.dataset.clip; this.bindList = null; this.renderBind(); }
        });

        for (const b of this.host.querySelectorAll("button.matexp")) b.addEventListener("click", () => {
            const m = this.mats[Number(b.dataset.mat)];
            if (m) this.ctx.onExportTexture(m);
        });

        for (const s of this.host.querySelectorAll("select.matswap")) s.addEventListener("change", () => {
            if (content) this.ctx.onSwapTexture(content, s.dataset.swap, s.value);
        });

        for (const b of this.host.querySelectorAll("button.sndplay")) {
            if (b.closest("#nan-bindlist")) continue;
            b.addEventListener("click", () => {
                if (content && content.playSound) content.playSound(b.dataset.file, b.dataset.bundle || "");
            });
        }
        const sndOn = this.host.querySelector("#nan-sndon");
        if (sndOn) sndOn.addEventListener("change", () => {
            if (!content) return;
            content.soundsOn = sndOn.checked;
            if (content.setSoundsOn) content.setSoundsOn(sndOn.checked);
        });

        const ctx = this.ctx, entry = this.entry;
        const on = (sel, fn) => { const el = this.host.querySelector(sel); if (el) el.addEventListener("click", fn); };
        on("#nan-replace", () => ctx.onReplaceModel(entry, content));
        on("#nan-unreplace", () => ctx.onRestoreModel(entry));
        on("#nan-addclip", () => ctx.onAddClips(entry, content));
        on("#nan-borrow", () => ctx.onBorrowClip(entry, content));
        for (const b of this.host.querySelectorAll("button.dropclip"))
            b.addEventListener("click", () => ctx.onRemoveClip(entry, b.dataset.clip));

        this.renderBind();

        const up = this.host.querySelector("#nan-texup");
        if (up) up.addEventListener("click", () => this.ctx.onUploadTexture());
    }
}
