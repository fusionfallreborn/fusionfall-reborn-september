import { esc, fmtNum, fmtBytes, toast, api } from "./env.js";
import { useEngine as useIconEngine, iconNow, iconSrc } from "../shared/gameicons.js";
import { Stage } from "../shared/stage.js";
import { Sources } from "./sources.js";
import { Inspector } from "./inspector.js";
import { modelFromObject, clipsFromObject, restRig, rigHeight } from "./rigdoc.js";
import { retargetClip, clipFits } from "./retarget.js";
import { groupDrop, matchTexture, shelfTextureFor } from "../shared/dropfiles.js";

const GAME_CLIPS = ["stand1", "stand2", "stand3", "discharge", "call", "withdraw",
                    "skill1", "skill2", "skill3", "win", "tie", "lose", "happy", "sad"];

const V = new URL(import.meta.url).searchParams.get("v") || "0";

const BACKGROUNDS = [0x07181f, 0x1b1b1b, 0x6a7a84, 0xe8eef2, 0x000000];

const TEX_RE = /^[A-Za-z0-9_\-. ]{1,64}\.(png|jpg|jpeg|webp)$/i;

function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
        if (k === "class") el.className = attrs[k];
        else if (k === "text") el.textContent = attrs[k];
        else if (k === "html") el.innerHTML = attrs[k];
        else if (k.indexOf("on") === 0) el.addEventListener(k.substring(2), attrs[k]);
        else el.setAttribute(k, attrs[k]);
    }
    if (children) for (const c of children) if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    return el;
}

function btn(label, fn, cls) { return h("button", { class: "nan-btn" + (cls ? " " + cls : ""), text: label, onclick: fn }); }

/*
 * The stylesheet arrives as a <link>, and the Stage measures its box the moment
 * it is built: without waiting for the sheet the renderer takes a 640x480
 * fallback and is then stretched by CSS. The same trap the model editor hit.
 */
function injectCss() {
    if (document.getElementById("nan-css")) return Promise.resolve();
    return new Promise(resolve => {
        const link = document.createElement("link");
        link.id = "nan-css";
        link.rel = "stylesheet";
        link.href = "/nanoeditor/editor.css?v=" + V;
        link.addEventListener("load", resolve);
        link.addEventListener("error", resolve);
        document.head.appendChild(link);
        setTimeout(resolve, 3000);
    });
}

class NanoEditor {
    constructor(root) {
        this.root = root;
        this.search = "";
        this.sel = null;
        this.seq = 0;
        this.bgIndex = 0;
        this.tex = [];
        this.flags = { wire: false, bounds: false, grid: true, spin: false };
    }

    q(sel) { return this.root.querySelector(sel); }

    async start() {
        this.shell();
        this.status("Loading the engine");
        const engine = await import(/* @vite-ignore */ "/game/engine/p3wr9db.js");
        await (await import("../shared/assetkey.js")).takeAssetKey(engine);
        engine.FFBundles.configure({ base: "/game/" });
        useIconEngine(engine);
        this.E = engine;
        this.OC = engine.FFMap.OverlayCustom;

        this.stage = new Stage(this.q("#nan-stage"), engine);
        this.sources = new Sources(engine, this.stage);
        this.inspector = new Inspector(this.q("#nan-inspector"), {
            stage: this.stage,
            OC: this.OC,
            textures: () => this.tex,
            onSwapTexture: (c, key, file) => this.saveSwap(c, key, file),
            onUploadTexture: () => this.pickTexture(),
            onExportTexture: m => this.exportTexture(m),
            onReplaceModel: (e, c) => this.replaceModel(e, c),
            onRestoreModel: e => this.restoreModel(e),
            onAddClips: (e, c) => this.addClipsFromFile(e, c),
            onBorrowClip: (e, c) => this.borrowClip(e, c),
            onRemoveClip: (e, name) => this.removeClip(e, name),
            onSaveSounds: (e, clip, list) => this.saveSounds(e, clip, list)
        });
        this.inspector.clear("Pick a nano on the left.");
        this.viewBar();

        this.onKey = e => {
            if (e.key === "Escape" && this.root.classList.contains("fs")) this.fullscreen(false);
        };
        window.addEventListener("keydown", this.onKey);

        this.sources.textures().then(list => { this.tex = list; });

        this.status("");
        await this.render();
    }

    shell() {
        this.root.innerHTML = "";

        const search = h("input", { class: "nan-input search", id: "nan-search", placeholder: "Search", type: "search" });
        search.addEventListener("input", () => { this.search = search.value.trim().toLowerCase(); this.render(); });

        const top = h("div", { class: "nan-top" }, [
            h("span", { class: "title", text: "Nano Editor" }),
            h("span", { class: "status", id: "nan-status" }),
            btn("Full screen", () => this.fullscreen(!this.root.classList.contains("fs")), "small")
        ]);

        const dock = h("div", { class: "nan-dock" }, [
            h("div", { class: "nan-search" }, [search]),
            h("div", { class: "nan-listbar" }, [h("span", { id: "nan-count" })]),
            h("div", { class: "nan-scroll", id: "nan-list" })
        ]);

        const view = h("div", { class: "nan-view" }, [
            h("div", { class: "nan-stage", id: "nan-stage" }),
            h("div", { class: "nan-viewbar", id: "nan-viewbar" }),
            h("div", { class: "nan-hint", id: "nan-hint",
                       text: "Drag to orbit, wheel to zoom, right drag to pan. The models stream out of the game's own bundles, so the first one takes a while and the rest are instant." })
        ]);

        const inspector = h("div", { class: "nan-dock right nan-scroll", id: "nan-inspector" });

        this.root.append(top, h("div", { class: "nan-body" }, [dock, view, inspector]));
        this.root.classList.add("nan-editor");
    }

    viewBar() {
        const bar = this.q("#nan-viewbar");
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
            toggle("Wireframe", "wire", v => this.stage.setWireframe(v)),
            toggle("Bounds", "bounds", v => this.stage.setBoundsShown(v)),
            toggle("Grid", "grid", v => this.stage.setGridShown(v)),
            toggle("Spin", "spin", v => this.stage.setAutoRotate(v)),
            btn("Reframe", () => this.stage.frameAll(), "small"),
            btn("Background", () => {
                this.bgIndex = (this.bgIndex + 1) % BACKGROUNDS.length;
                this.stage.setBackground(BACKGROUNDS[this.bgIndex]);
            }, "small"),
            btn("Save PNG", () => this.savePng(), "small"),
            h("span", { class: "spacer" }),
            h("span", { class: "nan-viewinfo", id: "nan-viewinfo" })
        );
        this.stage.onBounds = box => {
            const s = box.getSize(new this.E.THREE.Vector3());
            const info = this.q("#nan-viewinfo");
            if (info) info.textContent = "size " + s.x.toFixed(2) + " x " + s.y.toFixed(2) + " x " + s.z.toFixed(2);
        };
        this.stage.setGridShown(this.flags.grid);
    }

    status(msg) {
        const el = this.q("#nan-status");
        if (el) el.textContent = msg || "";
    }

    fullscreen(on) {
        this.root.classList.toggle("fs", on);
        requestAnimationFrame(() => this.stage && this.stage.resize());
    }

    filter(list) {
        if (!this.search) return list;
        const q = this.search;
        return list.filter(n => (n.label + " " + n.type + " " + n.mesh.model + " " + n.id).toLowerCase().indexOf(q) >= 0);
    }

    async render() {
        const list = this.q("#nan-list");
        list.innerHTML = '<div class="nan-empty">Loading</div>';

        let all;
        try { all = (await this.sources.list()).nanos; }
        catch (e) { list.innerHTML = '<div class="nan-empty err">' + esc(e.message) + "</div>"; return; }

        const shown = this.filter(all);
        list.innerHTML = "";
        if (!shown.length)
            list.appendChild(h("div", { class: "nan-empty", text: all.length
                ? "Nothing matches that."
                : "The nano table could not be read. It is the client's own nano-xdt.json, under the folder the site serves the game from." }));
        for (const n of shown) list.appendChild(this.row(n));

        this.q("#nan-count").textContent = fmtNum(shown.length) + (shown.length === 1 ? " nano" : " nanos");
        this.markSelection();
    }

    row(n) {
        const img = h("img", { class: "rowimg" });
        const sub = "id " + n.id + " . " + (n.type || "nano") + (n.level ? " . level " + n.level : "") +
                    (n.custom ? " . custom" : "");
        const row = h("div", { class: "nan-row", "data-id": n.id2, title: n.mesh.model || n.label }, [
            img,
            h("div", { class: "meta" }, [h("b", { text: n.label }), h("span", { text: sub })])
        ]);
        row.addEventListener("click", () => this.select(n));
        this.paintIcon(img, n.icon);
        return row;
    }

    paintIcon(img, icon) {
        if (!icon) { img.classList.add("off"); return; }
        const now = iconNow(icon);
        if (now) { img.src = now; return; }
        img.classList.add("off");
        iconSrc(icon).then(url => {
            if (!url || this.dead) return;
            img.src = url;
            img.classList.remove("off");
        }).catch(() => {});
    }

    markSelection() {
        const id = this.sel ? this.sel.id2 : "";
        for (const el of this.q("#nan-list").children) if (el.dataset) el.classList.toggle("sel", el.dataset.id === id);
    }

    /*
     * Draw one nano. "keep" is for a redraw of what is already on screen -- a
     * texture swapped -- where the model has to be built again but nothing
     * about it moved, so the camera and the running clip stay as they were.
     */
    async select(entry, keep) {
        const wasPlaying = keep && this.stage.content ? this.stage.content.playing : null;
        this.sel = entry;
        this.markSelection();

        const seq = ++this.seq;
        this.status("Loading " + entry.label);
        let content = null;
        try { content = await this.sources.build(entry); }
        catch (e) { this.status(""); toast(entry.label + ": " + e.message, "err"); return; }

        if (seq !== this.seq) {
            if (content && content.dispose) content.dispose();
            return;
        }
        this.status("");

        if (!content) {
            this.stage.clear();
            this.inspector.clear("Nothing drawable came back for " + entry.label + ". The table names " +
                (entry.mesh.model || "no model") + ", which is not in the bundles the nanos are read from.");
            return;
        }

        this.stage.setContent(content, !!keep);
        this.stage.setBoundsShown(this.flags.bounds);
        if (wasPlaying && content.play && (content.clips || []).indexOf(wasPlaying) >= 0) {
            content.playing = wasPlaying;
            content.play(wasPlaying);
        }
        this.inspector.show(entry, content);
    }

    async reloadSelection() {
        if (!this.sel) return;
        const list = (await this.sources.list()).nanos;
        const fresh = list.find(n => n.id === this.sel.id) || this.sel;
        await this.select(fresh, true);
    }

    async saveSwap(content, key, file) {
        const target = content.swapTarget;
        if (!target) return;
        try {
            await api.saveSwap(target.id, key, file || "");
        } catch (e) {
            toast("That could not be saved: " + e.message, "err");
            return;
        }
        this.sources.forget();
        // a picture written again under the same name must be fetched again
        if (file && this.OC && this.OC.dropTexture) this.OC.dropTexture(this.E.FFBundles.base(), file);
        await this.reloadSelection();
        // say so when the swap was saved but the picture did not go on: the
        // engine swaps quietly, and a sealed file it cannot open looks like nothing
        const now = this.stage.content;
        if (file && now && now.objects) {
            const worn = this.stage.stats(now.objects).materials.some(m => {
                const map = this.OC.mapOf(m.mat);
                return map && map.userData && map.userData.ffCustomFile === file;
            });
            if (!worn) { toast("Saved, but " + file + " could not be drawn: the picture did not load (see the browser console).", "err"); return; }
        }
        toast(file ? "Now drawn with " + file : "Back to " + key);
    }

    /*
     * A material's texture as a file. The bundles keep them compressed, so what
     * comes down is the picture the GPU unpacks, written out as a PNG.
     */
    exportTexture(m) {
        const tex = this.OC.mapOf(m.mat);
        if (!tex) { toast("This material has no texture.", "err"); return; }
        const shot = this.stage.exportTexture(tex);
        if (!shot) { toast("That texture could not be read back.", "err"); return; }
        const meta = tex.userData && tex.userData.ffMeta;
        const name = (meta && meta.name) || this.OC.texKeyOf(m.mat) || m.name || "texture";
        const a = document.createElement("a");
        a.href = shot.url;
        a.download = name.replace(/\.(dds|png|jpg|tga)$/i, "").replace(/[^A-Za-z0-9_\-.]/g, "_") + ".png";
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
                if (this.sel) await this.select(this.sel, true);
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
            // the engine and the browser both remember the old picture under
            // this name; forget it so the next draw fetches the new bytes
            if (this.OC && this.OC.dropTexture) this.OC.dropTexture(this.E.FFBundles.base(), saved.name || name);
            toast("Uploaded " + saved.name + " (" + fmtBytes(saved.bytes) + ")");
        } catch (e) {
            toast(name + ": " + e.message, "err");
        }
    }

    /* A small modal: title, a body element, buttons; settles with the pressed button's value. */
    dialog(title, body, buttons) {
        return new Promise(resolve => {
            const back = h("div", { class: "nan-modal-back" });
            const row = h("div", { class: "nan-frow gap nan-modal-btns" });
            const box = h("div", { class: "nan-modal" }, [h("div", { class: "nan-modal-title", text: title }), body, row]);
            const close = v => { back.remove(); resolve(v); };
            for (const b of buttons) row.appendChild(btn(b.label, () => close(b.value), "small" + (b.cls ? " " + b.cls : "")));
            back.appendChild(box);
            back.addEventListener("click", e => { if (e.target === back) close(null); });
            document.body.appendChild(back);
        });
    }

    pickFiles(accept, multiple) {
        return new Promise(resolve => {
            const input = h("input", { type: "file", accept });
            if (multiple) input.multiple = true;
            input.style.display = "none";
            input.addEventListener("change", () => { const files = Array.from(input.files || []); input.remove(); resolve(files); });
            document.body.appendChild(input);
            input.click();
        });
    }

    async parseFbx(file) {
        const loader = await this.sources.ensureLoader();
        const buf = await file.arrayBuffer();
        const obj = loader.parse(buf, "");
        obj.updateMatrixWorld(true);
        return { obj, buf };
    }

    /* Write a change to the nano's document and draw the nano again from it. */
    async saveDoc(entry, patch, said) {
        try { await api.saveModel(Object.assign({ id: entry.id }, patch)); }
        catch (e) { toast("That could not be saved: " + e.message, "err"); return false; }
        this.E.FFNano.dropOverlay(entry.id);
        this.sources.forget();
        if (said) toast(said);
        await this.reloadSelection();
        return true;
    }

    /*
     * Stand an .fbx in for the nano's model. The file is parsed here, its
     * pictures come off the shelf (or from images picked with it), and it is
     * scaled to the height of what is on stage unless told otherwise.
     */
    async replaceModel(entry, content) {
        const files = await this.pickFiles(".fbx,image/png,image/jpeg,image/webp", true);
        const g = groupDrop(files);
        if (!g.fbx.length) { if (files.length) toast("Pick an .fbx, with its textures beside it if you like.", "err"); return; }
        const f = g.fbx[0];
        let parsed;
        try { parsed = await this.parseFbx(f); }
        catch (e) { toast(f.name + ": " + e.message, "err"); return; }
        const THREE = this.E.THREE;
        let meshes = 0, skinned = 0;
        parsed.obj.traverse(o => { if (o.isMesh) meshes++; if (o.isSkinnedMesh) skinned++; });
        if (!meshes) { toast(f.name + " has no meshes in it.", "err"); return; }
        const clipCount = (parsed.obj.animations || []).filter(c => c.tracks.length).length;

        const stem = f.name.replace(/\.fbx$/i, "");
        const image = matchTexture(f, parsed.buf, g.images);
        const imageName = image ? image.name.replace(/[^A-Za-z0-9_\-. ]/g, "_") : "";
        const texFor = m => {
            if (imageName) return imageName;
            const hit = shelfTextureFor(m, stem, this.tex);
            return hit ? hit.name : "";
        };

        const probe = modelFromObject(THREE, parsed.obj, { scale: 1, mirror: true, textureFor: () => "" });
        const newH = probe.size[1] > 0 ? probe.size[1] : 1;
        const stageH = this.stage.bounds().getSize(new THREE.Vector3()).y;
        const restH = content && content.rest ? rigHeight(THREE, content.rest.bones) : 0;
        const want = (stageH > 0 ? stageH : restH) || 1;
        const auto = Math.round((want / newH) * 1e6) / 1e6;

        const scaleIn = h("input", { class: "nan-input", type: "number", step: "any", value: String(auto) });
        const mirrorIn = h("input", { type: "checkbox" }); mirrorIn.checked = true;
        const clipsIn = h("input", { type: "checkbox" }); clipsIn.checked = clipCount > 0;
        const body = h("div", {}, [
            h("p", { class: "nan-note", text: f.name + ": " + meshes + " mesh" + (meshes === 1 ? "" : "es") + ", " + skinned + " skinned, " +
                clipCount + " clip" + (clipCount === 1 ? "" : "s") + ". It stands " + newH.toFixed(2) + " units tall at scale 1; the model on stage stands " + want.toFixed(2) + "." }),
            h("label", { class: "nan-matpick" }, [h("span", { text: "Scale" }), scaleIn]),
            h("label", { class: "nan-check" }, [mirrorIn, "Cancel the game's mirror (an .fbx is not modelled mirrored)"]),
            h("label", { class: "nan-check" }, [clipsIn, "Also store the file's clips" + (clipCount ? "" : " (it has none)")]),
            h("p", { class: "nan-note", text: imageName ? "Textured with " + imageName + ", which goes on the shelf." : "Textures come off the shelf where a name matches; upload them first if they are not there." })
        ]);
        const ok = await this.dialog("Replace " + entry.label + "'s model", body,
            [{ label: "Replace", value: true }, { label: "Cancel", value: null, cls: "danger" }]);
        if (!ok) return;
        if (image) {
            await this.uploadTexture(image);
            this.sources.forgetTextures();
            this.tex = await this.sources.textures();
        }
        const scale = Number(scaleIn.value) > 0 ? Number(scaleIn.value) : auto;
        const built = modelFromObject(THREE, parsed.obj, { scale, mirror: mirrorIn.checked, textureFor: texFor, source: f.name });
        const patch = { model: built.model };
        if (clipsIn.checked && clipCount) patch.clips = clipsFromObject(THREE, parsed.obj, f.name);
        await this.saveDoc(entry, patch, "Model replaced with " + f.name);
    }

    async restoreModel(entry) {
        await this.saveDoc(entry, { model: null }, "Back to the bundle model");
    }

    /*
     * Clips out of .fbx files. An .fbx is read the way replaceModel reads one
     * (mirror cancelled), so a clip made for the same rig binds as it is and
     * one made for another rig is retargeted against this nano's rest pose.
     */
    async addClipsFromFile(entry, content) {
        const files = (await this.pickFiles(".fbx", true)).filter(f => /\.fbx$/i.test(f.name));
        if (!files.length) return;
        const THREE = this.E.THREE;
        const found = [];
        for (const f of files) {
            let p;
            try { p = await this.parseFbx(f); }
            catch (e) { toast(f.name + ": " + e.message, "err"); continue; }
            const clips = clipsFromObject(THREE, p.obj, f.name);
            const names = Object.keys(clips);
            if (!names.length) { toast(f.name + " carries no animation.", "err"); continue; }
            const rest = restRig(p.obj);
            rest.bones[0].scale = [-rest.bones[0].scale[0], rest.bones[0].scale[1], rest.bones[0].scale[2]];
            const stem = f.name.replace(/\.fbx$/i, "");
            for (const n of names) found.push({ name: names.length === 1 ? stem : stem + "_" + n, clip: clips[n], rest, from: f.name });
        }
        if (found.length) await this.storeClips(entry, content, found);
    }

    /* Clips off another nano -- or off this one's own bundle artwork, once a stored model replaced it. */
    async borrowClip(entry, content) {
        const list = (await this.sources.list()).nanos;
        const sel = h("select", { class: "nan-input" });
        sel.appendChild(h("option", { value: "__self", text: entry.label + " (its own bundle artwork)" }));
        for (const n of list) if (n.id !== entry.id) sel.appendChild(h("option", { value: String(n.id), text: n.label + " (id " + n.id + ")" }));
        const body = h("div", {}, [h("p", { class: "nan-note", text: "Whose clips to look at:" }), sel]);
        const ok = await this.dialog("Borrow a clip for " + entry.label, body,
            [{ label: "Look", value: true }, { label: "Cancel", value: null, cls: "danger" }]);
        if (!ok) return;
        const self = sel.value === "__self";
        const from = self ? entry : list.find(n => String(n.id) === sel.value);
        if (!from) return;
        this.status("Reading " + from.label);
        let lent = null;
        try { lent = await this.sources.lendable(from, self); }
        catch (e) { toast(from.label + ": " + e.message, "err"); }
        this.status("");
        if (!lent || !Object.keys(lent.clips).length) { toast(from.label + " has no clip to lend.", "err"); return; }

        const names = Object.keys(lent.clips).sort((a, b) =>
            ((GAME_CLIPS.indexOf(b) >= 0) - (GAME_CLIPS.indexOf(a) >= 0)) || a.localeCompare(b));
        const boxes = new Map();
        const picks = h("div", { class: "nan-clips pick" });
        for (const n of names) {
            const cb = h("input", { type: "checkbox" });
            boxes.set(n, cb);
            picks.appendChild(h("label", { class: "nan-check" }, [cb, n]));
        }
        const body2 = h("div", {}, [h("p", { class: "nan-note", text: from.label + " has " + names.length + " clips. Tick the ones to bring over:" }), picks]);
        const ok2 = await this.dialog("Borrow from " + from.label, body2,
            [{ label: "Next", value: true }, { label: "Cancel", value: null, cls: "danger" }]);
        if (!ok2) return;
        const found = [];
        for (const n of names) if (boxes.get(n).checked) found.push({ name: n, clip: lent.clips[n], rest: lent.rest, from: from.label });
        if (!found.length) { toast("Nothing ticked."); return; }
        await this.storeClips(entry, content, found);
    }

    /*
     * The last step both roads share: each clip gets the name it will be
     * stored under, and is retargeted onto this nano's rig unless it already
     * names the rig's own bones. What the pairing found is written beside it.
     */
    async storeClips(entry, content, found) {
        const THREE = this.E.THREE;
        const rest = content && content.rest;
        if (!rest) { toast("The nano on stage has no rig to fit a clip to.", "err"); return; }
        const rows = [];
        const list = h("div", { class: "nan-storelist" });
        list.appendChild(h("datalist", { id: "nan-gameclips" }, GAME_CLIPS.map(c => h("option", { value: c }))));
        for (const item of found) {
            const fits = clipFits(item.clip, rest.bones);
            let result = null, note;
            if (fits) note = "names this rig's bones, stored as it is";
            else {
                result = retargetClip(THREE, item.rest, item.clip, rest);
                note = result.clip
                    ? "retargeted: " + result.pairs.length + " bone" + (result.pairs.length === 1 ? "" : "s") + " paired" +
                      (result.unmapped.length ? ", no match for " + result.unmapped.slice(0, 6).join(", ") + (result.unmapped.length > 6 ? " ..." : "") : "") +
                      ", height ratio " + result.ratio.toFixed(2)
                    : "no bone of " + item.from + " could be paired with this rig";
            }
            const nameIn = h("input", { class: "nan-input", value: item.name, list: "nan-gameclips", placeholder: "clip name" });
            const clip = fits ? item.clip : (result && result.clip);
            rows.push({ item, nameIn, clip });
            list.appendChild(h("div", { class: "nan-storerow" }, [
                nameIn,
                h("span", { class: "nan-note", text: (item.from ? item.from + ": " : "") + note })
            ]));
        }
        const body = h("div", {}, [
            h("p", { class: "nan-note", text: "Name each clip. A game name (stand1, call, skill1 ...) makes the summon use it; anything else is only played here." }),
            list
        ]);
        const ok = await this.dialog("Store " + found.length + " clip" + (found.length === 1 ? "" : "s") + " on " + entry.label, body,
            [{ label: "Store", value: true }, { label: "Cancel", value: null, cls: "danger" }]);
        if (!ok) return;
        const clips = {};
        let n = 0;
        for (const r of rows) {
            const name = r.nameIn.value.trim().replace(/[^A-Za-z0-9_\-. ]/g, "").slice(0, 48);
            if (!name || !r.clip) continue;
            clips[name] = r.clip;
            n++;
        }
        if (!n) { toast("Nothing to store: every clip was unnamed or could not be fitted.", "err"); return; }
        await this.saveDoc(entry, { clips }, n + " clip" + (n === 1 ? "" : "s") + " stored");
    }

    async removeClip(entry, name) {
        await this.saveDoc(entry, { clips: { [name]: null } }, "Dropped " + name);
    }

    async saveSounds(entry, clip, list) {
        if (!clip) return;
        await this.saveDoc(entry, { sounds: { [clip]: list } }, list ? "Sounds pinned to " + clip : clip + " plays its own sounds again");
    }

    savePng() {
        const url = this.stage.snapshot();
        if (!url) { toast("The view could not be captured.", "err"); return; }
        const a = document.createElement("a");
        a.href = url;
        a.download = (this.sel ? this.sel.label.replace(/[^A-Za-z0-9_\-.]/g, "_") : "nano") + ".png";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    destroy() {
        this.dead = true;
        if (this.onKey) window.removeEventListener("keydown", this.onKey);
        if (this.stage) this.stage.dispose();
        this.root.innerHTML = "";
        this.root.classList.remove("nan-editor", "fs");
    }
}

export async function mountNanoEditor(root) {
    await injectCss();
    const editor = new NanoEditor(root);
    await editor.start();
    return { destroy: () => editor.destroy() };
}
