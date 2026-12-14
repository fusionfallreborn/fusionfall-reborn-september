import { esc, fmtNum, fmtBytes, toast, modal, closeModal, modalOpen, api } from "./env.js";
import { useEngine as useIconEngine, iconSrc, forgetIcon } from "../shared/gameicons.js";
import { installDropZone, importDropped, groupDrop, matchTexture, matchTextureByName, shelfTextureFor } from "../shared/dropfiles.js";
import { Stage } from "../shared/stage.js";
import { Sources } from "./sources.js";
import { Thumbs } from "./thumbs.js";
import { CustomStore } from "./custom.js";
import { Inspector } from "./inspector.js";
import { buildFbx } from "./fbx.js";
import { hairPieces, bakeHair, hairMaterialMeta, accessoryMaterialMeta, previewSelection, pieceFaces, pieceBox, cutMeshes, textureLift, PIECE_HINTS } from "./hairextract.js";
import { HairWindow } from "./hairwin.js";
import { fetchPlan, showPlan } from "./xdtplan.js";

const V = new URL(import.meta.url).searchParams.get("v") || "0";

/*
 * What to call a dropped file's clip. One clip in the file is simply the file;
 * several keep their own names behind the file's, unless the exporter gave
 * them nothing worth keeping ("Scene", "Take 001", "Armature|Action").
 */
function clipLabel(file, name, at, count) {
    const own = String(name || "").replace(/^.*\|/, "").trim();
    const generic = !own || /^(scene|take ?\d*|action|mixamo\.com|default take|armature)$/i.test(own);
    if (count <= 1) return file;
    return file + ": " + (generic ? String(at + 1) : own);
}

const CATS = [
    { key: "props", label: "World props", grid: true, thumbs: true },
    { key: "fx", label: "Effects", grid: true, thumbs: true },
    { key: "npc", label: "Characters", grid: false, thumbs: false },
    { key: "npctype", label: "NPC types", grid: false, thumbs: false },
    { key: "items", label: "Items", grid: false, thumbs: false },
    { key: "custom", label: "Custom", grid: true, thumbs: true },
    { key: "textures", label: "Textures", grid: true, thumbs: false },
    { key: "view", label: "Model view", grid: false, thumbs: false }
];

const BACKGROUNDS = [0x07181f, 0x1b1b1b, 0x6a7a84, 0xe8eef2, 0x000000];

const ICON_TOOLS = [["off", "Camera"], ["translate", "Move"], ["rotate", "Rotate"], ["scale", "Scale"]];
function clampNum(v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(v * 1000) / 1000)); }

const KINDS = [["prop", "World Prop"], ["item", "Item"], ["npc", "NPC"]];
const KIND_LABEL = { prop: "World Prop", item: "Item", npc: "NPC" };
// the three things an NPC type can be, as the server tells them apart
const NPC_ROLES = [["npc", "NPC"], ["hnpc", "human NPC"], ["mob", "mob"]].map(r => ({ key: r[0], label: r[1] }));
const KIND_OPTIONS = KINDS.map(k => '<option value="' + k[0] + '">' + k[1] + "</option>").join("");
const KIND_SHORT = { prop: "prop", item: "item", npc: "npc" };
const KIND_NOTE = {
    prop: "A world prop is ready the moment it is saved: it joins the map editor's palette and can be placed in the world.",
    item: "An item is stored and previewed here. Wearing one in game also needs its mesh baked into FFRShared and an item row in the tabledata.",
    npc: "An NPC model is stored and previewed here. Spawning one in game also needs its mesh baked into a bundle and an NPC row in the tabledata."
};

function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
        if (k === "class") el.className = attrs[k];
        else if (k === "text") el.textContent = attrs[k];
        else if (k === "html") el.innerHTML = attrs[k];
        else if (k.indexOf("on") === 0) el.addEventListener(k.substring(2), attrs[k]);
        else if (k === "style") el.style.cssText = attrs[k];
        else el.setAttribute(k, attrs[k]);
    }
    if (children) for (const c of children) if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    return el;
}

function btn(label, fn, cls) { return h("button", { class: "mdl-btn" + (cls ? " " + cls : ""), text: label, onclick: fn }); }

function injectCss() {
    const had = document.getElementById("mdl-css");
    if (had) return Promise.resolve();
    return new Promise(resolve => {
        const link = document.createElement("link");
        link.id = "mdl-css";
        link.rel = "stylesheet";
        link.href = "/modeleditor/editor.css?v=" + V;
        link.addEventListener("load", resolve);
        link.addEventListener("error", resolve);
        document.head.appendChild(link);
        setTimeout(resolve, 3000);
    });
}

class ModelEditor {
    constructor(root) {
        this.root = root;
        this.cat = "props";
        this.page = 0;
        this.search = "";
        this.itemType = "";
        this.itemLevel = "";
        // NPC types: which of the three roles the list is narrowed to
        this.npcRole = "";
        this.sel = null;
        this.seq = 0;
        this.thumbsOn = {};
        for (const c of CATS) this.thumbsOn[c.key] = c.thumbs;
        this.bgIndex = 0;
        this.gender = 1;
        this.showBody = false;
        // a joint-weight fix being tried out, and the piece it was aimed at
        this.rigTry = "";
        this.rigFor = null;
        // .fbx files dropped just to be looked at: never saved, never uploaded,
        // gone when the page is
        this.viewed = [];
        // every clip out of every dropped file, for any dropped model to play
        this.viewLibrary = [];
        this.viewSeq = 0;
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
        window.__mdledV = V;

        this.stage = new Stage(this.q("#mdl-stage"), engine);
        this.custom = new CustomStore(engine, this.stage);
        this.sources = new Sources(engine, this.stage, this.custom);
        this.thumbs = new Thumbs(this.stage, this.sources, () => ({ gender: this.gender, showBody: this.showBody }));
        this.inspector = new Inspector(this.q("#mdl-inspector"), {
            stage: this.stage,
            custom: this.custom,
            characters: null,
            reload: () => this.reloadSelection(),
            onDeleteCustom: e => this.deleteCustom(e),
            onReplaceCustom: e => this.addDialog(e.name),
            onUploadTexture: () => this.pickTextures(),
            onDeleteTexture: t => this.deleteTexture(t),
            onResizeTexture: (t, px) => this.resizeTexture(t, px),
            onExportTextureFile: t => this.exportTextureFile(t),
            onTextureUses: t => this.textureUses(t),
            onHnpcEdit: (c, edit, keepPanel) => this.hnpcEdit(c, edit, keepPanel),
            onHnpcKeep: c => this.hnpcKeep(c),
            onHnpcRevert: c => this.hnpcRevert(c),
            onHnpcClone: c => this.hnpcClone(c),
            onHnpcRename: (c, label) => this.hnpcRename(c, label),
            onHnpcDelete: c => this.hnpcDelete(c),
            onHnpcWears: (c, num) => this.hnpcWears(c, num),
            onOpenUse: u => this.openUse(u),
            onNpcType: t => this.openNpcType(t),
            onForgetViewed: e => this.forgetViewed(e),
            onViewTexture: (c, mat, pick) => this.setViewTexture(c, mat, pick),
            onKeepViewed: e => this.addDialog(null, e.files),
            onSaveFit: (c, both, also) => this.saveFit(c, both, also),
            onSaveTags: (c, back) => this.saveTags(c, back),
            onSaveTrail: (c, back) => this.saveTrail(c, back),
            onRigFix: (c, what, ref) => this.rigFix(c, what, ref),
            onItemTexture: (c, file) => this.saveItemTexture(c, file),
            onSwapTexture: (c, key, file) => this.saveSwap(c, key, file),
            onSwapShader: (c, key, kind) => this.saveShader(c, key, kind),
            onExportTexture: m => this.exportTexture(m),
            onExportIcon: e => this.exportIcon(e),
            onItemIcon: (c, e, file, data) => this.saveItemIcon(c, e, file, data),
            onCloneItem: e => this.cloneItem(e),
            onExtractHair: (e, c) => this.extractPieceDialog(e, c, "hair"),
            onFitHair: name => this.openHairWindow(name, "hair"),
            onExtractAccessory: (e, c, slot) => this.extractPieceDialog(e, c, slot),
            onFitAccessory: name => this.openHairWindow(name),
            onXdtPlan: (e, slot, opts) => this.showXdtPlan(e, slot, opts),
            onSaveNpcScale: (c, scale) => this.saveNpcScale(c, scale),
            kindOptions: k => this.kindOptions(k),
            kindName: k => this.kindLabel(k)
        });
        this.inspector.clear("Pick a model on the left.");
        this.viewBar();

        try { await this.custom.init(); } catch (e) { toast("Custom models could not be listed: " + e.message, "err"); }

        installDropZone(this.root, files => this.importFiles(files), on => this.root.classList.toggle("dropping", on));
        this.onKey = e => {
            if (e.key === "Escape") {
                if (modalOpen()) closeModal();
                else if (this.hairWin && this.hairWin.open) this.hairWin.destroy();
                else if (this.root.classList.contains("fs")) this.fullscreen(false);
                return;
            }
            if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z") && !modalOpen()) {
                if (this.undoIcon()) e.preventDefault();
            }
        };
        window.addEventListener("keydown", this.onKey);

        this.status("");
        await this.render();
    }

    shell() {
        this.root.innerHTML = "";
        const tabs = h("div", { class: "mdl-tabs", id: "mdl-tabs" });
        for (const c of CATS) tabs.appendChild(h("div", { class: "mdl-tab", "data-cat": c.key, text: c.label, onclick: () => this.setCat(c.key) }));

        const search = h("input", { class: "mdl-input search", id: "mdl-search", placeholder: "Search", type: "search" });
        search.addEventListener("input", () => { this.search = search.value.trim().toLowerCase(); this.page = 0; this.render(); });

        const ftype = h("select", { class: "mdl-input", id: "mdl-ftype", title: "Item slot" });
        const flevel = h("select", { class: "mdl-input", id: "mdl-flevel", title: "Required level" });
        const frole = h("select", { class: "mdl-input", id: "mdl-frole", title: "NPC role" });
        ftype.addEventListener("change", () => { this.itemType = ftype.value; this.page = 0; this.render(); });
        flevel.addEventListener("change", () => { this.itemLevel = flevel.value; this.page = 0; this.render(); });
        frole.addEventListener("change", () => { this.npcRole = frole.value; this.page = 0; this.render(); });
        const filters = h("div", { class: "mdl-filters off", id: "mdl-filters" }, [frole, ftype, flevel]);

        const top = h("div", { class: "mdl-top" }, [
            h("span", { class: "title", text: "Model Editor" }),
            tabs,
            btn("+ Add model", () => this.addDialog(), "on"),
            btn("+ Human look", () => this.hnpcNewDialog(), "small"),
            btn("Upload to server", () => this.publishDialog(), "small"),
            h("span", { class: "status", id: "mdl-status" }),
            btn("Full screen", () => this.fullscreen(!this.root.classList.contains("fs")), "small")
        ]);

        const listbar = h("div", { class: "mdl-listbar" }, [
            h("span", { id: "mdl-count" }),
            h("span", { class: "spacer" }),
            h("label", { class: "chk" }, [h("input", { type: "checkbox", id: "mdl-thumbchk" }), h("span", { text: "thumbnails" })])
        ]);
        listbar.querySelector("#mdl-thumbchk").addEventListener("change", e => {
            this.thumbsOn[this.cat] = e.target.checked;
            this.render();
        });

        const dock = h("div", { class: "mdl-dock" }, [
            h("div", { class: "mdl-search" }, [search, filters]),
            listbar,
            h("div", { class: "mdl-scroll", id: "mdl-list" }),
            h("div", { class: "mdl-pager", id: "mdl-pager" })
        ]);

        const view = h("div", { class: "mdl-view" }, [
            h("div", { class: "mdl-stage", id: "mdl-stage" }),
            h("img", { class: "mdl-teximg", id: "mdl-teximg" }),
            h("div", { class: "mdl-viewbar", id: "mdl-viewbar" }),
            h("div", { class: "mdl-hint", id: "mdl-hint", text: "Drag to orbit, wheel to zoom, right drag to pan." })
        ]);

        const inspector = h("div", { class: "mdl-dock right mdl-scroll", id: "mdl-inspector" });

        this.root.append(top, h("div", { class: "mdl-body" }, [dock, view, inspector]));
        this.root.classList.add("mdl-editor");
    }

    viewBar() {
        const bar = this.q("#mdl-viewbar");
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
            btn("Export FBX", () => this.saveFbx(), "small"),
            this.iconBtn(),
            this.bodyBtn(),
            this.genderBtn(),
            h("span", { class: "spacer" }),
            h("span", { class: "mdl-viewinfo", id: "mdl-viewinfo" })
        );
        this.stage.onBounds = box => {
            const s = box.getSize(new this.E.THREE.Vector3());
            const info = this.q("#mdl-viewinfo");
            if (info) info.textContent = "grid " + (this.stage.gridStep || 1) + " units . size " +
                s.x.toFixed(2) + " x " + s.y.toFixed(2) + " x " + s.z.toFixed(2);
        };
        this.stage.setGridShown(this.flags.grid);
    }

    /*
     * Icon mode: the 64x64 picture the game shows for an item. Only the piece
     * is in it, on nothing, and the sliders aim the camera rather than move the
     * model -- the fit saved for the body stays untouched.
     */
    iconBtn() {
        const b = btn("Icon", () => this.toggleIcon(!this.iconOn, b), "small");
        b.title = "Frame this piece as an item icon";
        this.iconButton = b;
        return b;
    }

    /*
     * Undo for the icon panel: a snapshot before each change that a person
     * would think of as one move -- a drag, a slider let go of, a preset
     * chosen -- and Ctrl+Z walks back through them.
     */
    pushIconUndo() {
        if (!this.iconOn) return;
        if (!this.iconUndo) this.iconUndo = [];
        const icon = this.stage.icon || { pan: [0, 0], rot: [0, 0, 0], zoom: 1 };
        this.iconUndo.push({
            icon: { pan: icon.pan.slice(), rot: icon.rot.slice(), zoom: icon.zoom },
            pose: this.stage.pose(),
            post: { ...this.stage.post() }
        });
        if (this.iconUndo.length > 60) this.iconUndo.shift();
    }

    undoIcon() {
        if (!this.iconOn || !this.iconUndo || !this.iconUndo.length) return false;
        const back = this.iconUndo.pop();
        this.stage.icon = { pan: back.icon.pan.slice(), rot: back.icon.rot.slice(), zoom: back.icon.zoom };
        this.stage.applyPose(back.pose);
        this.stage.applyPost(back.post);
        this.openIconPanel();
        return true;
    }

    toggleIcon(on, button) {
        this.iconOn = !!on;
        if (button) button.classList.toggle("on", this.iconOn);
        const box = this.q("#mdl-iconbox");

        if (!this.iconOn) {
            this.stage.stopIcon();
            this.stage.onIconFrame = null;
            if (box) box.remove();
            // the workshop comes back as it was
            this.stage.setGridShown(this.flags.grid);
            const back = this.stage.content;
            if (back && back.setBody) back.setBody(this.showBody);
            this.stage.setBodyShown(this.showBody);
            return;
        }

        if (!this.sel) {
            toast("Pick a model first.", "err");
            this.iconOn = false;
            if (button) button.classList.remove("on");
            return;
        }
        this.openIconPanel();
    }

    /*
     * Icon mode turns the whole viewport into the workshop for one picture.
     *
     * The piece is alone in it -- no wearer, no ground -- and the camera is the
     * ordinary one: orbit it, wheel it, slide it, however you like. The square
     * drawn over the middle is exactly what the icon will be, so framing is
     * flying rather than typing numbers, and the corner shows the real 64 pixel
     * picture as it will be saved.
     */
    openIconPanel() {
        const content = this.stage.content;
        this.stage.startIcon(content && content.statsObjects);
        this.stage.setGridShown(false);
        if (content && content.setBody) content.setBody(false);
        this.stage.setBodyShown(false);

        const old = this.q("#mdl-iconbox");
        if (old) old.remove();


        const view = this.q(".mdl-view");

        const box = h("div", { class: "mdl-iconbox", id: "mdl-iconbox" });
        box.innerHTML =
            '<div class="head"><b>Item icon</b><span class="spacer"></span>' +
            '<select class="mdl-input" id="mdl-icon-size"><option value="64">64 px</option><option value="128">128 px</option><option value="256">256 px</option></select>' +
            '<button class="mdl-btn small" id="mdl-icon-close">Close</button></div>' +
            '<div class="shotrow"><span class="shot"><canvas id="mdl-icon-canvas" width="64" height="64"></canvas></span>' +
            '<div class="say"><b>A shot of its own</b><span>The camera is fixed: it neither follows the view nor ' +
            'refits itself. Put the piece where you want it with the arrows.</span></div></div>' +
            '<div class="mdl-frow gap tools">' +
            ICON_TOOLS.map(t => '<button class="mdl-btn small' + (t[0] === (this.iconTool || "none") ? " on" : "") +
                '" data-tool="' + t[0] + '">' + t[1] + "</button>").join("") + "</div>" +
            '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-icon-upload">Save to server</button>' +
            '<button class="mdl-btn small" id="mdl-icon-save">Save PNG</button>' +
            '<button class="mdl-btn small" id="mdl-icon-aim">Aim from view</button>' +
            '<button class="mdl-btn small" id="mdl-icon-refit">Refit</button>' +
            '<button class="mdl-btn small" id="mdl-icon-clear">Reset pose</button></div>' +
            '<div class="ctl">' +
            '<div class="mdl-frow"><label>Roll</label>' +
            '<input type="range" data-icon="rot" data-ii="2" min="-180" max="180" step="1" value="' + this.stage.icon.rot[2] + '">' +
            '<input class="mdl-input num" type="number" data-icon="rot" data-ii="2" min="-180" max="180" step="1" value="' + this.stage.icon.rot[2] + '"></div>' +
            '<div class="mdl-frow"><label>Zoom</label>' +
            '<input type="range" data-icon="zoom" data-ii="0" min="0.2" max="4" step="0.01" value="' + this.stage.icon.zoom + '">' +
            '<input class="mdl-input num" type="number" data-icon="zoom" data-ii="0" min="0.2" max="4" step="0.01" value="' + this.stage.icon.zoom + '"></div>' +
            '<details class="mdl-sec look"><summary>Look</summary><div class="secbody" id="mdl-icon-look"></div></details>' +
            "</div>";
        view.appendChild(box);

        const canvas = box.querySelector("#mdl-icon-canvas");
        const sizeSel = box.querySelector("#mdl-icon-size");

        const roll = () => {
            const icon = this.stage.icon;
            for (const el of box.querySelectorAll("[data-icon]")) {
                if (el === document.activeElement) continue;
                const field = el.dataset.icon, index = Number(el.dataset.ii);
                const v = field === "zoom" ? icon.zoom : icon[field][index];
                if (Number(el.value) !== v) el.value = v;
            }
        };

        const paint = () => {
            const px = Number(sizeSel.value) || 64;
            canvas.style.width = px + "px";
            canvas.style.height = px + "px";
            this.stage.drawIcon(canvas, px);
        };
        this.stage.onIconFrame = paint;
        sizeSel.addEventListener("change", paint);

        for (const el of box.querySelectorAll("[data-icon]")) {
            const field = el.dataset.icon;
            const index = Number(el.dataset.ii);
            const send = () => {
                const v = Number(el.value);
                if (!Number.isFinite(v)) return;
                this.stage.setIcon(field, index, v);
                roll();
            };
            el.addEventListener("pointerdown", () => this.pushIconUndo());
            el.addEventListener("input", send);
            el.addEventListener("change", send);
        }

        for (const b of box.querySelectorAll("[data-tool]")) b.addEventListener("click", () => {
            this.iconTool = b.dataset.tool;
            for (const other of box.querySelectorAll("[data-tool]")) other.classList.toggle("on", other === b);
            this.stage.setGizmoMode(this.iconTool);
        });
        box.querySelector("#mdl-icon-clear").addEventListener("click", () => {
            this.pushIconUndo();
            this.stage.resetPose();
        });

        // the gizmo comes up on the tool that was last used; a drag on it is a
        // step of its own, so the pose before it is worth keeping
        this.stage.attachGizmo(this.iconTool || "off").then(tc => {
            if (!this.iconOn) { this.stage.detachGizmo(); return; }
            if (this.gizmoWired) return;
            this.gizmoWired = true;
            tc.addEventListener("mouseDown", () => this.pushIconUndo());
        }, err => toast("The gizmo could not start: " + err.message, "err"));

        this.buildIconLook(box);

        box.querySelector("#mdl-icon-aim").addEventListener("click", () => {
            this.pushIconUndo();
            this.stage.adoptView();
            roll();
            toast("The icon is aimed the way the view is, and stays there.");
        });

        box.querySelector("#mdl-icon-refit").addEventListener("click", () => {
            this.pushIconUndo();
            this.stage.pegIcon();
            toast("The shot is centred on the piece again.");
        });

        box.querySelector("#mdl-icon-close").addEventListener("click", () => this.toggleIcon(false, this.iconButton));
        box.querySelector("#mdl-icon-save").addEventListener("click", () => {
            const size = Number(sizeSel.value) || 64;
            const url = this.stage.iconPng(size);
            if (!url) { toast("The icon could not be drawn.", "err"); return; }
            const a = document.createElement("a");
            a.href = url;
            a.download = (this.sel && this.sel.label ? this.sel.label : "item").replace(/[^A-Za-z0-9_\-.]/g, "_") + "_icon_" + size + ".png";
            document.body.appendChild(a);
            a.click();
            a.remove();
        });
        box.querySelector("#mdl-icon-upload").addEventListener("click", async () => {
            const size = Number(sizeSel.value) || 64;
            const go = box.querySelector("#mdl-icon-upload");
            const name = prompt("Save the icon on the server as:", this.iconFileName());
            if (name === null) return;
            const file = String(name).trim();
            if (!file) return;
            const url = this.stage.iconPng(size);
            if (!url) { toast("The icon could not be drawn.", "err"); return; }
            go.disabled = true;
            try {
                const saved = await api.saveIcon(file.slice(-4).toLowerCase() === ".png" ? file : file + ".png", url);
                toast("Saved " + saved.name + " (" + fmtBytes(saved.bytes) + ") in overlays/custom/itemicons");
            } catch (err) { toast(err.message, "err"); }
            go.disabled = false;
        });
    }

    /*
     * What an icon is called on disk. An item names itself after the row it is:
     * the game knows an item by its type and its id, so an icon it can find
     * later is one named the same way. Anything else falls back to its label.
     */
    iconFileName() {
        const sel = this.sel;
        if (!sel) return "icon.png";
        if (sel.kind === "item" && sel.type !== undefined) return "item_" + sel.type + "_" + sel.id + ".png";
        const stem = String(sel.name || sel.label || "icon").replace(/[^A-Za-z0-9_. -]/g, "_");
        return stem + ".png";
    }

    /*
     * What is done to the picture after it is rendered, and the named looks a
     * shard keeps: the settings live on the stage (so the preview and the saved
     * PNG go through the same pass) and the presets on the server (so they
     * outlive a browser).
     */
    buildIconLook(box) {
        const host = box.querySelector("#mdl-icon-look");
        if (!host) return;
        const post = this.stage.post();

        const slider = (label, key, min, max, step) =>
            '<div class="mdl-frow"><label>' + esc(label) + "</label>" +
            '<input type="range" data-post="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + post[key] + '">' +
            '<input class="mdl-input num" type="number" data-post="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + post[key] + '"></div>';

        host.innerHTML =
            '<div class="mdl-frow"><label>Preset</label><select class="mdl-input" id="mdl-post-preset"><option value="">-</option></select></div>' +
            '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-post-save">Save as</button>' +
            '<button class="mdl-btn small danger" id="mdl-post-del">Delete</button>' +
            '<button class="mdl-btn small" id="mdl-post-reset">Plain</button></div>' +
            slider("Sharpen", "sharpen", 0, 2, 0.05) +
            slider("Tones", "tones", 0, 6, 1) +
            slider("Ink", "ink", 0, 1, 0.05) +
            slider("Bright", "brightness", 0.2, 2, 0.01) +
            slider("Contrast", "contrast", 0.2, 2, 0.01) +
            slider("Colour", "saturate", 0, 2, 0.01) +
            slider("Outline", "outline", 0, 6, 0.5) +
            slider("Glow", "glow", 0, 1, 0.02) +
            slider("Shadow", "shadow", 0, 8, 0.5) +
            '<div class="mdl-frow"><label>Line</label><input type="color" data-post="outlineColour" value="' + esc(post.outlineColour) + '">' +
            '<label class="chk"><input type="checkbox" id="mdl-post-bgon"' + (post.background ? " checked" : "") + "> backdrop</label>" +
            '<input type="color" id="mdl-post-bg" value="' + esc(post.background || "#0b222b") + '"></div>';

        const wire = () => {
            for (const el of host.querySelectorAll("[data-post]")) {
                const key = el.dataset.post;
                const send = () => {
                    const value = el.type === "color" ? el.value : Number(el.value);
                    if (el.type !== "color" && !Number.isFinite(value)) return;
                    this.stage.setPost(key, value);
                    for (const other of host.querySelectorAll('[data-post="' + key + '"]'))
                        if (other !== el) other.value = el.value;
                };
                el.addEventListener("pointerdown", () => this.pushIconUndo());
                el.addEventListener("input", send);
                el.addEventListener("change", send);
            }
            const on = host.querySelector("#mdl-post-bgon");
            const colour = host.querySelector("#mdl-post-bg");
            const bg = () => this.stage.setPost("background", on.checked ? colour.value : "");
            on.addEventListener("change", bg);
            colour.addEventListener("input", bg);
        };
        wire();

        const select = host.querySelector("#mdl-post-preset");
        const fill = presets => {
            this.iconPresets = presets || [];
            const chosen = select.value;
            select.innerHTML = '<option value="">-</option>' +
                this.iconPresets.map(p => '<option value="' + esc(p.name) + '">' + esc(p.name) + "</option>").join("");
            if (this.iconPresets.some(p => p.name === chosen)) select.value = chosen;
        };
        api.iconPresets().then(d => fill(d.presets), () => {});

        const redraw = () => { this.buildIconLook(box); };

        select.addEventListener("change", () => {
            const found = (this.iconPresets || []).find(p => p.name === select.value);
            if (!found) return;
            this.pushIconUndo();
            this.stage.applyPost(found.post);
            redraw();
            const again = box.querySelector("#mdl-post-preset");
            if (again) again.value = found.name;
        });

        host.querySelector("#mdl-post-reset").addEventListener("click", () => {
            this.pushIconUndo();
            this.stage.applyPost(null);
            redraw();
        });

        host.querySelector("#mdl-post-save").addEventListener("click", async () => {
            const name = prompt("Save this look as", select.value || "Icon look");
            if (!name) return;
            try {
                const d = await api.saveIconPreset(name.trim(), this.stage.post());
                fill(d.presets);
                select.value = name.trim();
                toast("Saved the look as " + name.trim());
            } catch (err) { toast(err.message, "err"); }
        });

        host.querySelector("#mdl-post-del").addEventListener("click", async () => {
            const name = select.value;
            if (!name) { toast("Pick a preset to delete.", "err"); return; }
            if (!confirm("Delete the look called " + name + "?")) return;
            try {
                const d = await api.deleteIconPreset(name);
                fill(d.presets);
                select.value = "";
                toast("Deleted " + name);
            } catch (err) { toast(err.message, "err"); }
        });
    }

    bodyBtn() {
        const b = btn("Show body", () => {
            this.showBody = !this.showBody;
            b.classList.toggle("on", this.showBody);
            const c = this.stage.content;
            this.stage.setBodyShown(this.showBody);
            if (c && c.setBody) { c.setBody(this.showBody); this.stage.frameAll(); this.stage.setBoundsShown(this.flags.bounds); }
        }, "small");
        b.title = "Draw the body an item is worn on";
        return b;
    }

    genderBtn() {
        const b = btn(this.gender === 2 ? "Female body" : "Male body", () => {
            this.gender = this.gender === 2 ? 1 : 2;
            b.textContent = this.gender === 2 ? "Female body" : "Male body";
            this.thumbs.forgetPrefix("item:");
            // anything drawn on a body cares which one it is: a real item, and a
            // custom model worn as one
            const shown = this.stage.content;
            // a weight fix is stored per body, so a body being swapped goes
            // back to what that one has saved
            this.rigTry = "";
            if (shown && (shown.fitTarget || shown.rigTarget)) this.reloadSelection();
            if (this.cat === "items") this.render();
        }, "small");
        b.title = "Which body an item is worn on";
        return b;
    }

    status(msg) {
        const el = this.q("#mdl-status");
        if (el) el.textContent = msg || "";
    }

    fullscreen(on) {
        this.root.classList.toggle("fs", on);
        requestAnimationFrame(() => this.stage && this.stage.resize());
    }

    setCat(key) {
        if (this.cat === key) return;
        this.cat = key;
        this.page = 0;
        this.render();
    }

    catDef() { return CATS.find(c => c.key === this.cat) || CATS[0]; }

    async items() {
        if (this.cat === "props" || this.cat === "fx") {
            const cat = await this.sources.catalog();
            return this.cat === "fx" ? cat.fx : cat.props;
        }
        if (this.cat === "npc" || this.cat === "npctype") {
            const chars = await this.sources.characters();
            if (!this.charsIndexed) {
                const byType = {};
                for (const t of chars.types) byType[t.type] = t;
                chars.byType = byType;
                this.inspector.ctx.characters = chars;
                this.charsIndexed = true;
            }
            return this.cat === "npc" ? chars.models : chars.types;
        }
        if (this.cat === "view") return this.viewed.slice();
        if (this.cat === "items") return await this.sources.items();
        if (this.cat === "custom") return this.custom.list();
        if (this.cat === "textures")
            return this.custom.textureList().map(t => ({ kind: "texture", id: "tex:" + t.name, label: t.name, name: t.name, bytes: t.bytes, mtime: t.mtime }));
        return [];
    }

    filter(items) {
        let out = items;
        if (this.cat === "items") {
            if (this.itemType) out = out.filter(i => String(i.type) === this.itemType);
            if (this.itemLevel) out = out.filter(i => String(i.level | 0) === this.itemLevel);
        }
        if (this.cat === "npctype" && this.npcRole) {
            out = out.filter(i => i.role === this.npcRole);
            // mobs are asked for by the level a player meets them at, so they
            // go up by level; the ones with no level sit at the end
            if (this.npcRole === "mob")
                out.sort((a, b) => ((a.level | 0) || 1e9) - ((b.level | 0) || 1e9) || a.label.localeCompare(b.label) || a.type - b.type);
        }
        if (!this.search) return out;
        const q = this.search;
        return out.filter(i => (i.label + " " + (i.asset || "") + " " + (i.mMesh || "") + " " + (i.area || "") + " " + (i.typeName || "")).toLowerCase().indexOf(q) >= 0);
    }

    /** Whether what is on screen is a picked-over list rather than the whole of one. */
    narrowed() {
        return !!(this.search || (this.cat === "items" && (this.itemType || this.itemLevel)) || (this.cat === "npctype" && this.npcRole));
    }

    /*
     * The dropdowns over the list: a role over the NPC types, a slot and a
     * level over the items.
     *
     * The role has three fixed answers, the game's own split: an NPC the
     * player talks to, a human NPC dressed from an avatar, or a mob to fight
     * (the tabledata's team 2). Each option says how many it would leave.
     *
     * What the item dropdowns offer comes out of the list itself -- the tabledata decides
     * which slots exist and what levels are asked for -- so a build with new
     * equipment in it needs nothing changed here. A choice with nothing behind
     * it any more is dropped rather than left filtering the list down to
     * nothing.
     */
    listFilters(all) {
        const bar = this.q("#mdl-filters");
        const items = this.cat === "items", npcs = this.cat === "npctype";
        bar.classList.toggle("off", !items && !npcs);
        this.q("#mdl-frole").classList.toggle("off", !npcs);
        this.q("#mdl-ftype").classList.toggle("off", !items);
        this.q("#mdl-flevel").classList.toggle("off", !items);

        const fill = (sel, opts, chosen) => {
            sel.innerHTML = "";
            for (const o of opts)
                sel.appendChild(h("option", { value: o.value, text: o.label }));
            sel.value = chosen;
        };

        if (npcs) {
            const count = {};
            for (const it of all) count[it.role] = (count[it.role] || 0) + 1;
            fill(this.q("#mdl-frole"), [{ value: "", label: "every role" }].concat(NPC_ROLES.map(r =>
                ({ value: r.key, label: r.label + " (" + fmtNum(count[r.key] || 0) + ")" }))), this.npcRole);
            return;
        }
        if (!items) return;

        const types = [], levels = [];
        for (const it of all) {
            if (!types.some(t => t.value === String(it.type)))
                types.push({ value: String(it.type), label: it.typeName || "type " + it.type });
            const lv = it.level | 0;
            if (levels.indexOf(lv) < 0) levels.push(lv);
        }
        types.sort((x, y) => Number(x.value) - Number(y.value));
        levels.sort((x, y) => x - y);

        if (this.itemType && !types.some(t => t.value === this.itemType)) this.itemType = "";
        if (this.itemLevel && levels.indexOf(Number(this.itemLevel)) < 0) this.itemLevel = "";

        fill(this.q("#mdl-ftype"),
            [{ value: "", label: "every slot" }].concat(types), this.itemType);
        fill(this.q("#mdl-flevel"),
            [{ value: "", label: "any level" }].concat(levels.map(lv =>
                ({ value: String(lv), label: lv ? "level " + lv : "no level" }))), this.itemLevel);
    }

    async render() {
        for (const t of this.q("#mdl-tabs").children) t.classList.toggle("on", t.dataset.cat === this.cat);
        const def = this.catDef();
        const list = this.q("#mdl-list");
        const pager = this.q("#mdl-pager");
        const chk = this.q("#mdl-thumbchk");
        chk.checked = !!this.thumbsOn[this.cat];
        chk.disabled = this.cat === "textures";

        list.innerHTML = '<div class="mdl-empty">Loading</div>';
        this.thumbs.cancelAll();

        let items;
        try {
            const all = await this.items();
            this.listFilters(all);
            items = this.filter(all);
        }
        catch (e) { list.innerHTML = '<div class="mdl-empty err">' + esc(e.message) + "</div>"; return; }

        const per = def.grid ? 60 : 150;
        const pages = Math.max(1, Math.ceil(items.length / per));
        if (this.page >= pages) this.page = pages - 1;
        const page = items.slice(this.page * per, this.page * per + per);

        list.className = "mdl-scroll" + (def.grid ? " grid" : "");
        list.innerHTML = "";
        if (!items.length) list.appendChild(h("div", { class: "mdl-empty", text: this.emptyText() }));

        for (const it of page) list.appendChild(def.grid ? this.cell(it) : this.row(it));

        this.q("#mdl-count").textContent = fmtNum(items.length) + (items.length === 1 ? " entry" : " entries");
        this.hint();
        pager.innerHTML = "";
        if (pages > 1) pager.append(
            btn("<", () => { this.page = Math.max(0, this.page - 1); this.render(); }, "small"),
            h("span", { text: "Page " + (this.page + 1) + " / " + pages }),
            btn(">", () => { this.page = Math.min(pages - 1, this.page + 1); this.render(); }, "small"));
        this.markSelection();
    }

    hint() {
        const el = this.q("#mdl-hint");
        if (!el) return;
        const drag = "Drag to orbit, wheel to zoom, right drag to pan.";
        const stream = " The models stream out of the game's own bundles, so the first few take a while and are instant after that.";
        const texts = {
            props: drag + stream,
            fx: drag + " Effects play live; Replay restarts one that has burnt out." + stream,
            npc: drag + " Turn thumbnails on to render the whole list, one model at a time.",
            npctype: drag + " Every NPC in the table, drawn with the mesh and scale it is spawned at. The dropdown narrows it to NPCs, human NPCs or mobs; mobs are listed by level." +
                (this.sources.charHidden ? " The " + fmtNum(this.sources.charHidden) + " invisible marker NPCs are left out." : ""),
            items: drag + " The piece alone and unanimated; a clip button poses it, Show body puts the wearer back.",
            custom: drag + " Drop an .fbx anywhere on this page to add one.",
            textures: "Textures uploaded for custom models. Drop image files anywhere on this page to add more.",
            view: drag + " Drop an .fbx here to look at it, with an image next to it for its texture. Nothing is saved."
        };
        el.textContent = texts[this.cat] || drag;
    }

    kindLabel(kind) { return KIND_LABEL[kind] || KIND_LABEL.prop; }

    roleLabel(role) {
        const r = NPC_ROLES.find(x => x.key === role);
        return r ? r.label : "NPC";
    }

    kindOptions(sel) {
        return KINDS.map(k => '<option value="' + k[0] + '"' + (k[0] === sel ? " selected" : "") + ">" + k[1] + "</option>").join("");
    }

    emptyText() {
        if (this.cat === "view") return this.narrowed() ? "Nothing matches." : "Drop an .fbx here to look at it. It is not saved anywhere.";
        if (this.cat === "custom") return this.narrowed() ? "Nothing matches." : "No custom models yet. Drop an .fbx anywhere here.";
        if (this.cat === "textures") return this.narrowed() ? "Nothing matches." : "No uploaded textures yet.";
        return this.narrowed() ? "Nothing matches." : "Nothing to show.";
    }

    cell(it) {
        const img = h("img");
        const cell = h("div", { class: "mdl-cell", "data-id": it.id, title: it.asset || it.name || it.label }, [
            it.kind === "fx" ? h("span", { class: "badge", text: "FX" }) : null,
            it.kind === "custom" ? h("span", { class: "badge on", text: KIND_SHORT[it.modelKind] || "prop" }) : null,
            img,
            h("span", { class: "lbl", text: it.label })
        ]);
        cell.addEventListener("click", () => this.select(it));
        if (it.kind === "texture") img.src = this.custom.textureUrl(it.name) + "?cb=" + (it.mtime || 0);
        else if (this.thumbsOn[this.cat]) this.watchThumb(cell, img, it);
        else img.classList.add("off");
        return cell;
    }

    row(it) {
        const img = h("img", { class: "rowimg" });
        const sub = it.kind === "npc"
            ? it.mMesh + (it.uses ? "  ." + it.uses + " NPCs" : "")
            : it.kind === "hnpc"
                ? (it.own ? "a look of ours . " + it.num : "human NPC") + (it.uses ? "  ." + it.uses + " NPCs" : "")
                : it.kind === "view"
                    ? it.file + (it.texture ? "  . " + it.texture : "  . no texture")
                    : it.kind === "item"
                        ? it.typeName + (it.level ? "  . level " + it.level : "") + "  . id " + it.id
                    : it.role === "mob"
                        ? (it.level ? "level " + it.level : "no level") + "  . mob  . " + ((it.model && it.model.mMesh) || "no mesh")
                    : this.roleLabel(it.role) + (it.hnpc ? "" : "  . " + ((it.model && it.model.mMesh) || "no mesh")) + (it.level ? "  . level " + it.level : "");
        const row = h("div", { class: "mdl-row", "data-id": it.id, title: it.mMesh || it.label }, [
            this.thumbsOn[this.cat] ? img : null,
            h("div", { class: "meta" }, [h("b", { text: it.label }), h("span", { text: sub })])
        ]);
        row.addEventListener("click", () => this.select(it));
        if (this.thumbsOn[this.cat]) this.watchThumb(row, img, it);
        return row;
    }

    watchThumb(el, img, it) {
        img.classList.add("off");
        if (this.thumbs.has(it)) {
            const url = this.thumbs.get(it);
            if (url) { img.src = url; img.classList.remove("off"); }
            return;
        }
        if (!this.observer) {
            this.observer = new IntersectionObserver(entries => {
                for (const e of entries) {
                    if (!e.isIntersecting) continue;
                    this.observer.unobserve(e.target);
                    const job = e.target.__thumbJob;
                    if (job) job();
                }
            }, { root: this.q("#mdl-list"), rootMargin: "120px" });
        }
        el.__thumbJob = () => {
            this.thumbs.request(it).then(url => {
                if (!url || !el.isConnected) return;
                img.src = url;
                img.classList.remove("off");
            });
        };
        this.observer.observe(el);
    }

    markSelection() {
        const id = this.sel ? this.sel.id : "";
        for (const el of this.q("#mdl-list").children) if (el.dataset) el.classList.toggle("sel", el.dataset.id === id);
    }

    /*
     * Draw one of the list's entries.
     *
     * "keep" is for a redraw of what is already on screen -- a texture swapped,
     * a shader picked, a size saved. The model has to be built again for those,
     * but nothing about it MOVED, so the camera stays where the work is being
     * done from and the clip that was running goes back on. Picking a different
     * entry frames it afresh, which is the whole point of picking it.
     */
    async select(entry, keep) {
        const wasPlaying = keep && this.stage.content ? this.stage.content.playing : null;
        this.sel = entry;
        this.markSelection();
        const texImg = this.q("#mdl-teximg");

        if (entry.kind === "texture") {
            texImg.src = this.custom.textureUrl(entry.name) + "?cb=" + (entry.mtime || 0);
            texImg.classList.add("on");
            this.stage.clear();
            this.inspector.showTexture(entry);
            return;
        }
        texImg.classList.remove("on");
        texImg.removeAttribute("src");

        // a rig fix being tried out belongs to the piece it was aimed at, so
        // moving to another one goes back to whatever is stored
        if (this.rigFor !== entry.id) { this.rigTry = ""; this.rigFor = entry.id; }

        const seq = ++this.seq;
        this.status("Loading " + entry.label);
        let content = null;
        try { content = await this.sources.build(entry, { gender: this.gender, showBody: this.showBody, rigRef: this.rigTry }); }
        catch (e) { this.status(""); toast(entry.label + ": " + e.message, "err"); return; }

        if (seq !== this.seq) {
            if (content && content.dispose) content.dispose();
            return;
        }
        this.status("");

        if (!content) {
            this.stage.clear();
            this.inspector.clear("Nothing drawable came back for " + entry.label + ". It may be an empty table slot or an effect with no payload.");
            return;
        }

        // the dressing rows are pickers over the item table, so it has to be
        // in hand before the panel is drawn, and so do the authored swatches
        // the colour rows paint from
        if ((content.hnpcTarget || content.rigTarget) && !this.inspector.ctx.items)
            this.inspector.ctx.items = await this.sources.items();
        if (content.hnpcTarget && !this.inspector.ctx.palettes)
            this.inspector.ctx.palettes = await this.sources.palettes().catch(() => null);

        this.stage.setContent(content, !!keep);
        this.stage.setBodyShown(this.showBody);
        this.stage.setBoundsShown(this.flags.bounds);
        // an item's play() loads the clip first and an NPC's does not, so one
        // hands back a promise and the other nothing at all
        const again = wasPlaying && content.play && (content.clips || []).indexOf(wasPlaying) >= 0;
        if (again) content.playing = wasPlaying;
        this.inspector.show(entry, content);
        if (again) Promise.resolve(content.play(wasPlaying)).catch(() => {});
        if (this.iconOn) this.openIconPanel();

        const bar = this.q("#mdl-viewbar");
        const old = bar.querySelector("#mdl-replay");
        if (old) old.remove();
        if (content.replay) {
            const b = btn("Replay", () => content.replay(), "small");
            b.id = "mdl-replay";
            bar.insertBefore(b, bar.querySelector(".spacer"));
        }
    }

    reloadSelection() {
        if (!this.sel) return;
        if (this.sel.kind === "custom") this.thumbs.forget(this.sel);
        const entry = this.sel;
        this.sel = null;
        this.select(entry, true);
    }

    /*
     * Everywhere one uploaded texture is being used, with a name on each place
     * and the list entry to jump to. The server knows which thing uses it; the
     * lists that say what those things are CALLED are already loaded here.
     */
    async textureUses(tex) {
        const uses = (await api.textureUses(tex.name)).uses || [];
        if (!uses.length) return [];

        const items = uses.some(u => u.kind === "item") ? await this.sources.items() : [];
        const chars = uses.some(u => u.kind === "npc") ? await this.sources.characters() : null;
        const cat = uses.some(u => u.kind === "model") ? await this.sources.catalog() : null;

        return uses.map(u => {
            let entry = null, label = "", where = "";
            if (u.kind === "item") {
                entry = items.find(i => i.type === u.type && i.id === u.id) || null;
                label = entry ? entry.label : ("Item " + u.type + ":" + u.id);
                where = "items";
            } else if (u.kind === "npc") {
                where = u.scope === "type" ? "npctype" : "npc";
                entry = u.scope === "type"
                    ? (chars.types.find(x => x.type === u.id) || null)
                    : (chars.byMesh[u.id] || null);
                label = entry ? entry.label : ((u.scope === "type" ? "NPC " : "Model ") + u.id);
            } else if (u.kind === "model") {
                entry = cat.props.find(p => p.asset === u.name) || null;
                label = entry ? entry.label : u.name;
                where = "props";
            } else {
                entry = this.custom.list().find(e => e.name === u.name) || null;
                label = u.name;
                where = "custom";
            }
            return { label, note: u.where, kind: u.kind, cat: where, entry };
        });
    }

    /*
     * One change to how a human NPC is dressed. Nothing is written: the server
     * answers with the look the change WOULD make and a recipe for it, the
     * preview is rebuilt from that recipe, and the override is held here until
     * it is kept.
     */
    async hnpcEdit(content, edit, keepPanel) {
        const t = content.hnpcTarget;
        // one at a time: each edit is built on the override the last one came
        // back with, so two in flight would have the second working from what
        // the first has already left behind
        const run = async () => {
            const done = await api.hnpcEdit(t, edit, true, t.pending);
            await this.showHnpc(content, done, keepPanel);
        };
        this.hnpcQueue = (this.hnpcQueue || Promise.resolve()).then(run, run);
        return this.hnpcQueue;
    }

    // What a new recipe changes about the one on screen. A colour is repainted
    // where it stands; anything else is a different set of meshes and has to be
    // put together again.
    hnpcChange(before, after) {
        if (!before || !after) return "build";
        if (JSON.stringify(before.parts) !== JSON.stringify(after.parts)) return "build";
        if (before.height !== after.height || before.shape !== after.shape) return "build";
        if (JSON.stringify(before.colors) !== JSON.stringify(after.colors)) return "colors";
        return "none";
    }

    async hnpcKeep(content) {
        const t = content.hnpcTarget;
        const done = await api.hnpcEdit(t, {}, false, t.pending);
        this.sources.forgetProps();
        await this.showHnpc(content, done);
        toast("Kept how " + (t.what || "this one") + " is dressed");
    }

    async hnpcRevert(content) {
        const t = content.hnpcTarget;
        if (!confirm("Give " + (t.what || "this one") + " back the look in the tabledata?")) return;
        const done = await api.hnpcEdit(t, { clear: Object.keys((t.pending && Object.keys(t.pending).length ? t.pending : t.panel.stored) || {}) }, false, t.pending);
        this.sources.forgetProps();
        await this.showHnpc(content, done);
        toast("Back to the look in the table");
    }

    // Redraw the mannequin from a recipe the server just worked out, keeping
    // the selection and the panel pointed at the same NPC.
    async showHnpc(content, done, keepPanel) {
        const t = content.hnpcTarget;
        const change = this.hnpcChange(content.recipe, done.recipe);

        // nothing about the model moved, so the panel is the only thing to redraw
        if (change !== "build") {
            if (change === "colors" && content.setColors) content.setColors(done.recipe.colors);
            content.recipe = done.recipe;
            t.pending = done.look;
            t.panel = done.panel;
            // a slider being dragged is under the pointer: redrawing the panel
            // would take it away mid-drag, so only what it says is refreshed
            if (keepPanel) this.inspector.hnpcState(content);
            else this.inspector.show(this.sel, content);
            return;
        }

        const seq = ++this.seq;
        const fresh = await this.sources.buildHnpcFrom(done.recipe, t.entry, { title: t.what }, t.num, t.scope === "type" ? t.id : 0);
        if (!fresh || seq !== this.seq) { if (fresh && fresh.dispose) fresh.dispose(); return; }

        fresh.hnpcTarget.pending = done.look;
        fresh.hnpcTarget.panel = done.panel;
        // the camera stays where the work is being done from, and so does the clip
        this.stage.setContent(fresh, true);
        this.stage.setBoundsShown(this.flags.bounds);
        this.inspector.show(this.sel, fresh);
        if (content.playing && fresh.play) fresh.play(content.playing).catch(() => {});
    }

    /*
     * A human look of our own.
     *
     * The 142 the game ships live in the tabledata and cannot be added to from
     * here, so a new one is a look with no row under it: it takes a number of
     * its own above the table, the whole of it is stored, and an NPC wears it by
     * naming that number -- either in the tabledata or through the "Look worn"
     * pick on a single NPC.
     */
    async hnpcNewDialog() {
        const box = modal("<h3>A new human look</h3>" +
            '<p class="mdl-note">A body with nothing on it, ready to be dressed here. Copying an existing one instead is the ' +
            '"Make a copy" button on the look itself.</p>' +
            '<div class="mdl-frow"><label>Name</label><input class="mdl-input" id="mdl-nl-name" maxlength="48" placeholder="what to call it"></div>' +
            '<div class="mdl-frow"><label>Body</label><select class="mdl-input" id="mdl-nl-gender">' +
            '<option value="1">male</option><option value="2">female</option></select></div>' +
            '<div class="mdl-frow gap"><button class="mdl-btn on" id="mdl-nl-make">Make it</button>' +
            '<button class="mdl-btn" id="mdl-nl-cancel">Cancel</button></div>');

        const name = box.querySelector("#mdl-nl-name");
        name.focus();
        box.querySelector("#mdl-nl-cancel").addEventListener("click", () => closeModal());
        const make = box.querySelector("#mdl-nl-make");
        const go = async () => {
            make.disabled = true;
            try {
                const done = await api.hnpcMake({
                    action: "create",
                    gender: Number(box.querySelector("#mdl-nl-gender").value),
                    label: name.value
                });
                closeModal();
                await this.openLook(done.num);
                toast("Made " + done.label + ", look " + done.num);
            } catch (e) {
                toast(e.message, "err");
                make.disabled = false;
            }
        };
        make.addEventListener("click", go);
        name.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    }

    // A copy of the look as it stands, unkept changes and all: the pending
    // override goes with it, so what was on screen is what gets kept.
    async hnpcClone(content) {
        const t = content.hnpcTarget;
        const done = await api.hnpcMake({
            action: "clone",
            label: (t.what || "Human look") + " copy",
            from: { num: t.num, type: t.scope === "type" ? t.id : 0, look: t.pending || null }
        });
        await this.openLook(done.num);
        toast("Copied into " + done.label + ", look " + done.num);
    }

    async hnpcRename(content, label) {
        const t = content.hnpcTarget;
        const done = await api.hnpcMake({ action: "rename", num: t.num, label });
        this.sources.forgetCharacters();
        this.charsIndexed = false;
        t.what = done.label;
        if (t.panel) t.panel.label = done.label;
        if (t.entry) t.entry.label = done.label;
        await this.render();
        toast("Named " + done.label);
    }

    async hnpcDelete(content) {
        const t = content.hnpcTarget;
        if (!confirm("Delete " + (t.what || "this look") + "? Any NPC pointed at it goes back to the look its own row names."))
            return;
        await api.hnpcMake({ action: "delete", num: t.num });
        this.sources.forgetCharacters();
        this.sources.forgetProps();
        this.charsIndexed = false;
        this.sel = null;
        this.stage.clear();
        this.inspector.clear("That look is gone.");
        await this.render();
        toast("Deleted");
    }

    // Point one NPC at another shared look, or back at the one its row names.
    async hnpcWears(content, num) {
        const t = content.hnpcTarget;
        if (t.scope !== "type") return;
        await api.saveNpcProps("type", t.id, { hnpcNum: num > 0 ? num : 0 });
        this.sources.forgetProps();
        this.sources.forgetCharacters();
        this.charsIndexed = false;
        this.reloadSelection();
        toast(num > 0 ? "This one wears look " + num + " now" : "Back to the look its row names");
    }

    async openLook(num) {
        this.sources.forgetCharacters();
        this.sources.forgetProps();
        this.charsIndexed = false;
        const chars = await this.sources.characters();
        const entry = chars.hnpcs.find(l => l.num === num) || null;
        this.cat = "npc";
        this.search = "";
        const search = this.q("#mdl-search");
        if (search) search.value = "";
        const list = await this.items();
        const at = entry ? list.indexOf(entry) : -1;
        this.page = at >= 0 ? Math.floor(at / 150) : 0;
        await this.render();
        if (entry) this.select(entry);
    }

    async openUse(use) {
        if (!use || !use.entry) { toast("That one is not in the list any more.", "err"); return; }
        this.cat = use.cat;
        this.search = "";
        const search = this.q("#mdl-search");
        if (search) search.value = "";
        const list = await this.items();
        const at = list.indexOf(use.entry);
        this.page = at >= 0 ? Math.floor(at / 150) : 0;
        await this.render();
        this.select(use.entry);
    }

    async openNpcType(type) {
        const chars = await this.sources.characters();
        const row = chars.types.find(t => t.type === type);
        if (!row) { toast("NPC " + type + " is not in the table.", "err"); return; }
        this.cat = "npctype";
        this.search = "";
        const search = this.q("#mdl-search");
        if (search) search.value = "";
        this.page = Math.floor(chars.types.indexOf(row) / 150);
        await this.render();
        this.select(row);
    }

    async saveFit(content, both, also) {
        const t = content.fitTarget || {};
        const fit = content.fitter.idle() ? null : content.fitter.get();
        const bodies = both ? [1, 2] : [t.gender === 2 ? 2 : 1];
        // the pieces built on the same mesh sit the same way, so the fit can go
        // to all of them at once; the server works out which those are, and it
        // has to be asked per body because the two are matched apart
        let others = 0;
        for (const gender of bodies) {
            if (t.custom) await this.custom.setFit(t.custom, gender, fit);
            else {
                const done = await api.saveFit(t.type, t.id, gender, fit, !!also);
                others = Math.max(others, (done && done.also) | 0);
            }
        }
        const what = t.name || "it";
        const where = both ? " on both bodies" : "";
        const withThem = others ? " (and the " + others + " other " + (others === 1 ? "piece" : "pieces") +
                                  " on the same model)" : "";
        toast((fit ? "Saved how " + what + " sits" + where : "Cleared the fit for " + what + where) + withThem);
    }

    /*
     * Where a ride burns. What is saved REPLACES the points the model carries,
     * so an empty list is the way back to them -- and that one needs the piece
     * drawn again, because the points on screen came out of the model.
     */
    async saveTags(content, back) {
        const t = content.tagTarget || {};
        const list = back ? [] : content.tagRig.get();
        await api.saveItemTags(t.type, t.id, list);
        const what = t.name || "it";
        if (back) {
            toast(what + " burns where its model says again");
            this.reloadSelection();
            return;
        }
        toast(list.length ? "Saved where " + what + " burns" : what + " burns nothing now");
    }

    /*
     * The ribbon a swung blade drags. What is stored is only what DIFFERS from
     * the game's own streak, so a weapon set back to it keeps no record at all,
     * and the piece has to be drawn again for the mannequin to lose the trail
     * it was being shown with.
     */
    async saveTrail(content, back) {
        const t = content.trailTarget || {};
        const asked = back ? null : content.trailer.get();
        await api.saveItemTrail(t.type, t.id, asked && !content.trailer.idle() ? asked : null);
        const what = t.name || "it";
        if (back) {
            toast(what + " drags the game's own trail again");
            this.reloadSelection();
            return;
        }
        if (!asked.on) toast(what + " swings clean now");
        else if (content.trailer.idle()) toast(what + " is back to the game's own trail");
        else toast("Saved the trail for " + what);
    }

    /*
     * The joint-weight repair. "Try to fix" only redraws the mannequin -- the
     * recipe carries the reference and the browser lays the weights over the
     * mesh as it builds it -- so nothing is written until Save, and what Save
     * stores is the reference, not the weights: the client works them out the
     * same way, so the piece in the game is what was looked at here.
     */
    async rigFix(content, what, asked) {
        const t = content.rigTarget;
        if (!t) return;
        const id = Number(asked.id) || 0;
        const strength = asked.strength > 0 ? Math.round(asked.strength * 100) / 100 : 1;
        const spread = asked.spread > 0 ? Math.round(asked.spread) : 2;

        if (what === "off") {
            this.rigTry = "none";
            this.reloadSelection();
            toast("Drawn with the weights in the bundle. Save to keep it that way.");
            return;
        }

        const relaxing = asked.match === "smooth";
        if (!relaxing && !id) { toast("Pick a garment to borrow the blend from first.", "err"); return; }

        if (what === "try") {
            this.rigTry = [t.type, id, asked.match, asked.joints, strength, asked.band, spread].join(":");
            this.reloadSelection();
            toast(relaxing ? "Relaxing this piece's own weights. Nothing is saved yet."
                           : "Trying " + this.itemName(t.type, id) + "'s weights. Nothing is saved yet.");
            return;
        }

        // relaxing is a fix in its own right, so it is worth saving with no
        // reference at all; borrowing without one would be nothing
        const keep = relaxing || id;
        // the pieces built on the same mesh share the fault, so the fix can be
        // written to all of them at once; the server works out which those are
        const done = await api.saveItemRig(t.type, t.id, t.gender, keep
            ? { type: t.type, id, match: asked.match, joints: asked.joints, strength, band: asked.band, spread }
            : null, !!asked.also);
        const others = (done && done.also) | 0;
        const withThem = others ? " (and the " + others + " other " + (others === 1 ? "piece" : "pieces") +
                                  " on the same model)" : "";
        this.rigTry = "";
        this.reloadSelection();
        if (!keep) toast("Cleared the joint-weight fix for " + (t.name || "it") + withThem);
        else toast((relaxing ? "Saved: " + (t.name || "it") + "'s own weights are relaxed"
                             : "Saved: " + (t.name || "it") + " borrows " + this.itemName(t.type, id) + "'s joint weights") + withThem);
    }

    itemName(type, id) {
        const hit = (this.inspector.ctx.items || []).find(it => it.type === type && it.id === id);
        return hit ? hit.label : ("item " + type + ":" + id);
    }

    // The picker on a material row. Whatever is on screen, the question is the
    // same one, so the answer goes to whichever store owns the thing.
    async saveSwap(content, key, file) {
        const target = content.swapTarget;
        if (!target) return;
        await api.saveTexSwap(target, key, file || "");
        this.sources.forgetProps();
        toast(file ? "Now drawn with " + file : "Back to " + key);
        this.reloadSelection();
    }

    // The shader picker beside it. Only a character offers one, so the answer
    // always belongs to the NPC store.
    async saveShader(content, key, kind) {
        const target = content.shaderTarget;
        if (!target) return;
        await api.saveNpcProps(target.scope, target.id, { shader: { from: key, kind: kind || "" } });
        this.sources.forgetProps();
        toast(kind ? "Now drawn with the " + kind + " shader" : "Back to the shader " + key + " ships with");
        this.reloadSelection();
    }

    // A material's texture as a file. The bundles keep them compressed, so what
    // comes down is the picture the GPU unpacks, written out as a PNG.
    /*
     * The item's icon as it stands, whether that is a picture on the web host
     * or one decoded out of a bundle -- the icon engine already answers both
     * the same way, so this asks it and hands back what comes.
     */
    async exportIcon(entry) {
        const url = await iconSrc(entry.icon).catch(() => "");
        if (!url) { toast("This item has no icon to export.", "err"); return; }
        const a = document.createElement("a");
        a.href = url;
        a.download = "item_" + (entry.type | 0) + "_" + (entry.id | 0) + "_icon.png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast("Exported " + a.download);
    }

    /*
     * The icon a picture on the web host draws. The file is named after the
     * item so a second go at it replaces the first rather than piling up, and
     * the list is re-read afterwards because the icon it shows came from the
     * table this just changed.
     */
    async saveItemIcon(content, entry, file, data) {
        const t = content.fitTarget || {};
        const name = data ? "item_" + (t.type | 0) + "_" + (t.id | 0) + ".png" : "";
        const answer = await api.saveItemIcon(t.type, t.id, name, data);
        forgetIcon(entry.icon);
        this.sources.forgetItems();
        this.inspector.ctx.items = null;
        await this.render();
        toast(answer.url ? "Drawn from " + answer.url + " now" : "Back to the bundle icon");
        this.reloadSelection();
    }

    /*
     * A copy of the item, as a row of its own in the tabledata.
     *
     * The panel writes the tables the SITE reads. The game server keeps its own
     * copy and only learns about a new item when that copy is replaced and it
     * is restarted, so the toast says so rather than letting a copy look live.
     */
    async cloneItem(entry) {
        const label = prompt("What is the copy called?", (entry.label || "Item") + " copy");
        if (label === null) return;
        const made = await api.cloneItem(entry.type, entry.id, label.trim());
        this.sources.forgetItems();
        this.inspector.ctx.items = null;
        this.cat = "items";
        await this.render();
        const list = await this.sources.items();
        const fresh = list.find(it => it.type === made.type && it.id === made.id);
        if (fresh) await this.select(fresh);
        toast(made.name + " is " + made.typeName + " " + made.id +
              ". The game server needs the tabledata copied to it before it agrees.");
    }

    /*
     * "Extract hair for player": which pieces of this character are the hair.
     *
     * Most of the cast is ONE mesh with ONE material, so a list of materials is
     * a list with the whole character on it. What the list holds instead are the
     * loose shells inside each material (see hairextract.js), each with a little
     * picture of itself, where it sits on the body in words, and a hover that
     * shows it alone in the viewport. Under the list is a crop box, for the
     * characters whose hair is welded to the skull.
     *
     * The animation is stopped while the dialog is open. The lift bakes the
     * pose the character is standing in, worked out once when the dialog opens,
     * so a body that kept moving would drift away from what was measured -- and
     * the crop box would cut somewhere other than where it looks like it cuts.
     *
     * The same dialog lifts an ACCESSORY: `slot` says what the piece will be
     * worn as (hair, hat, glass, back, weapon), which only changes what is
     * ticked to begin with, what the piece is called and where it goes next.
     */
    extractPieceDialog(entry, content, slot) {
        const hint = PIECE_HINTS[slot] ? PIECE_HINTS[slot] : PIECE_HINTS.hair;
        slot = PIECE_HINTS[slot] ? slot : "hair";
        const what = hint.label;
        if (!content || !(content.objects || []).length) {
            toast("There is nothing drawn to take the " + what + " off.", "err");
            return;
        }
        const THREE = this.E.THREE;
        const OC = this.custom.OC;
        const held = content.onFrame;
        content.onFrame = null;

        const pieces = hairPieces(THREE, content, m => OC.texKeyOf(m), hint);
        if (!pieces.length) {
            content.onFrame = held;
            toast("This character draws nothing that could be lifted.", "err");
            return;
        }

        const suggested = ((entry.label || entry.name || what) + " " + what)
            .replace(/[^A-Za-z0-9_\-. ]/g, "").trim().slice(0, 48);
        const dim = n => (Math.round(n * 100) / 100).toFixed(2);

        let rows = "";
        for (const p of pieces) {
            const what = p.matName || p.texName || (p.shell ? "shell " + p.shell + " of " + p.shells : "the whole piece");
            const where = p.box.isEmpty() ? "" : " . y " + dim(p.box.min.y) + " to " + dim(p.box.max.y);
            rows += '<label class="mdl-prow hx" data-row="' + esc(p.key) + '">' +
                '<input type="checkbox" data-piece="' + esc(p.key) + '"' + (p.guess ? " checked" : "") + ">" +
                '<img class="hxthumb" data-thumb="' + esc(p.key) + '" alt="">' +
                "<b>" + esc(p.where || what) + "</b>" +
                "<span>" + fmtNum(p.tris) + " tris . " + esc(what) + esc(where) + "</span></label>";
        }

        const axis = (label, which, k) =>
            '<div class="mdl-frow"><label>' + label + '</label>' +
            '<input class="mdl-input num" type="number" step="0.01" data-crop="min" data-axis="' + k + '">' +
            '<input class="mdl-input num" type="number" step="0.01" data-crop="max" data-axis="' + k + '"></div>';

        const box = modal("<h3>Extract " + esc(what) + " for player</h3>" +
            '<p class="mdl-note">Tick the pieces that make up the ' + esc(what) + ". The character is standing in its bind " +
            "pose and only what is ticked is drawn, so what you see is what comes out. If the " + esc(what) + " is part of " +
            "the same shell as the body, tick that shell and cut it down with the box below.</p>" +
            '<div class="mdl-frow"><label>Name</label><input class="mdl-input" id="mdl-hx-name" maxlength="48" value="' + esc(suggested) + '"></div>' +
            '<div class="mdl-plist">' + rows + "</div>" +
            '<label class="chk"><input type="checkbox" id="mdl-hx-crop"><span>Cut it down to a box</span></label>' +
            '<div id="mdl-hx-box" class="mdl-hxbox off"><p class="mdl-note">In the character\'s own units, ' +
            "left and right of each pair being the low and the high side. A triangle is kept when its middle is inside.</p>" +
            axis("Left / right", "x", 0) + axis("Down / up", "y", 1) + axis("Back / front", "z", 2) +
            '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-hx-fitbox">Back to what is ticked</button></div></div>' +
            '<p class="mdl-note" id="mdl-hx-count"></p>' +
            '<div class="actions"><button class="mdl-btn" id="mdl-hx-cancel">Cancel</button>' +
            '<button class="mdl-btn on" id="mdl-hx-ok">Extract</button></div>', true);

        const ticked = () => pieces.filter(p => {
            const el = box.querySelector('[data-piece="' + p.key + '"]');
            return el && el.checked;
        });

        const crop = { on: false, min: [0, 0, 0], max: [0, 0, 0] };
        const boxRow = box.querySelector("#mdl-hx-box");
        const cropOn = box.querySelector("#mdl-hx-crop");
        const count = box.querySelector("#mdl-hx-count");
        const fields = Array.from(box.querySelectorAll("[data-crop]"));

        const writeFields = () => {
            for (const el of fields) {
                const k = Number(el.dataset.axis);
                el.value = String(Math.round((el.dataset.crop === "min" ? crop.min[k] : crop.max[k]) * 1000) / 1000);
            }
        };
        const readFields = () => {
            for (const el of fields) {
                const k = Number(el.dataset.axis);
                const v = Number(el.value);
                if (!Number.isFinite(v)) continue;
                if (el.dataset.crop === "min") crop.min[k] = v; else crop.max[k] = v;
            }
        };

        // the box starts around what is ticked, with a little air, so turning it
        // on changes nothing and every nudge takes something away
        const fitBox = () => {
            const b = pieceBox(THREE, ticked());
            if (b.isEmpty()) return;
            const pad = Math.max(0.01, b.getSize(new THREE.Vector3()).length() * 0.02);
            crop.min = [b.min.x - pad, b.min.y - pad, b.min.z - pad];
            crop.max = [b.max.x + pad, b.max.y + pad, b.max.z + pad];
            writeFields();
        };

        // the box is drawn where it cuts: the numbers are in the character's own
        // space and mean nothing on their own
        const cage = new THREE.Box3();
        const helper = new THREE.Box3Helper(cage, 0x5fc5e0);
        helper.userData.ffEditorMarker = true;
        const showCage = () => {
            cage.set(new THREE.Vector3(crop.min[0], crop.min[1], crop.min[2]),
                     new THREE.Vector3(crop.max[0], crop.max[1], crop.max[2]));
            if (crop.on && !helper.parent) content.objects[0].add(helper);
            if (!crop.on && helper.parent) helper.parent.remove(helper);
        };

        let shown = null;
        const draw = only => {
            if (shown) { shown.clear(); shown = null; }
            showCage();
            const picks = only ? [only] : ticked();
            if (!picks.length) {
                count.textContent = "Nothing ticked.";
                return;
            }
            shown = previewSelection(THREE, picks, only ? null : crop);
            if (only) return;
            let tris = 0;
            for (const p of picks) tris += pieceFaces(THREE, p, crop).length;
            count.textContent = fmtNum(tris) + " triangle" + (tris === 1 ? "" : "s") + " out of " +
                fmtNum(pieces.reduce((n, p) => n + p.tris, 0)) + " the character has.";
        };

        fitBox();
        draw();

        /*
         * A picture for every row, drawn one per frame so the dialog is usable
         * while they arrive. Each is the shell on its own, cut out and rendered
         * in the thumbnail scene -- the same one the model lists use.
         */
        const paintThumbs = async () => {
            for (const p of pieces) {
                if (!box.isConnected) return;
                const el = box.querySelector('[data-thumb="' + p.key + '"]');
                if (!el) continue;
                const cut = cutMeshes(THREE, content.objects[0], [p], null);
                if (!cut) continue;
                let url = null;
                try { url = this.stage.thumbOf(cut.objects); } catch (e) { url = null; }
                cut.dispose();
                if (url) el.src = url;
                await new Promise(go => requestAnimationFrame(go));
            }
        };
        paintThumbs();

        // hovering a row shows that piece alone, which is the fastest way to
        // find out what a shell actually is
        for (const row of box.querySelectorAll("[data-row]")) {
            const p = pieces.find(x => x.key === row.dataset.row);
            if (!p) continue;
            row.addEventListener("mouseenter", () => draw(p));
            row.addEventListener("mouseleave", () => draw());
        }

        for (const el of box.querySelectorAll("[data-piece]"))
            el.addEventListener("change", () => { if (!crop.on) fitBox(); draw(); });
        cropOn.addEventListener("change", () => {
            crop.on = cropOn.checked;
            boxRow.classList.toggle("off", !crop.on);
            if (crop.on) readFields();
            draw();
        });
        for (const el of fields) el.addEventListener("input", () => { readFields(); draw(); });
        box.querySelector("#mdl-hx-fitbox").addEventListener("click", () => { fitBox(); draw(); });

        const putBack = () => {
            if (shown) { shown.clear(); shown = null; }
            if (helper.parent) helper.parent.remove(helper);
            helper.geometry.dispose();
            content.onFrame = held;
        };

        box.querySelector("#mdl-hx-cancel").addEventListener("click", () => { putBack(); closeModal(); });
        box.querySelector("#mdl-hx-ok").addEventListener("click", async () => {
            const picks = ticked();
            if (!picks.length) { toast("Tick at least one piece.", "err"); return; }
            const name = (box.querySelector("#mdl-hx-name").value || "").replace(/[^A-Za-z0-9_\-. ]/g, "").trim().slice(0, 48);
            if (!name) { toast("Give the model a name.", "err"); return; }

            const ok = box.querySelector("#mdl-hx-ok");
            ok.disabled = true;
            this.status("Lifting the " + what);
            try {
                if (slot === "hair") await this.extractHair(name, entry, content, picks, crop);
                else await this.extractAccessory(name, entry, content, picks, crop, slot);
                putBack();
                closeModal();
                await this.openHairWindow(name, slot);
            } catch (e) {
                ok.disabled = false;
                toast("The " + what + " could not be lifted: " + e.message, "err");
            }
            this.status("");
        });
    }

    /*
     * The lift itself: geometry into the custom model store, and each material's
     * texture read back out of its bundle onto the texture shelf, because a
     * model stored here is served to the game from the web host and cannot
     * reach into a bundle for its picture.
     */
    async extractHair(name, entry, content, picks, crop) {
        const THREE = this.E.THREE;
        const OC = this.custom.OC;
        const baked = bakeHair(THREE, content.objects[0], picks, crop);
        if (!baked) throw new Error("nothing came out of the pieces that were ticked");

        const materials = [];
        const lifts = [];
        for (let i = 0; i < baked.sources.length; i++) {
            const pick = baked.sources[i];
            const meta = hairMaterialMeta(THREE, pick, name);
            const tex = OC.mapOf(pick.mat);
            if (tex) {
                const shot = this.stage.exportTexture(tex);
                if (shot) {
                    const stem = (pick.texName || pick.matName || name + "_" + i).replace(/\.(dds|png|jpg|jpeg|webp)$/i, "");
                    meta.texture = await this.custom.putTexture(("hair_" + stem).slice(0, 40) + ".png", shot.url);
                    lifts.push(await textureLift(shot.url));
                }
            }
            materials.push(meta);
        }

        // hair a player picks is hair a player colours, so the tint is on from
        // the start: the shader reads the lifted texture as brightness alone and
        // the lift keeps a dark head of hair from swallowing the colour
        const lift = lifts.length ? lifts.reduce((n, v) => n + v, 0) / lifts.length : 1;
        await this.custom.addBaked(name, baked.parts, materials, {
            kind: "item",
            slot: "hair",
            tintHair: true,
            tintLift: Math.round(lift * 1000) / 1000,
            hairFrom: (entry.label || entry.name || "").slice(0, 64)
        });
        this.thumbs.forget({ id: "custom:" + name });
        toast(name + " was lifted: " + fmtNum(baked.tris) + " triangles, " + materials.length +
              " material" + (materials.length === 1 ? "" : "s") + ".");
    }


    /*
     * The same lift for a piece that is not hair. The shape is baked the same
     * way and the textures come off the bundle the same way; what differs is
     * the material -- an ordinary item material, no player colour -- and the
     * slot the model says it is worn on, which is what the fit window and the
     * tabledata plan read.
     */
    async extractAccessory(name, entry, content, picks, crop, slot) {
        const THREE = this.E.THREE;
        const OC = this.custom.OC;
        const baked = bakeHair(THREE, content.objects[0], picks, crop);
        if (!baked) throw new Error("nothing came out of the pieces that were ticked");

        const materials = [];
        for (let i = 0; i < baked.sources.length; i++) {
            const pick = baked.sources[i];
            const meta = accessoryMaterialMeta(THREE, pick, name);
            const tex = OC.mapOf(pick.mat);
            if (tex) {
                const shot = this.stage.exportTexture(tex);
                if (shot) {
                    const stem = (pick.texName || pick.matName || name + "_" + i).replace(/\.(dds|png|jpg|jpeg|webp)$/i, "");
                    meta.texture = await this.custom.putTexture((slot + "_" + stem).slice(0, 40) + ".png", shot.url);
                }
            }
            materials.push(meta);
        }

        const extra = {
            kind: "item",
            slot: slot,
            accessoryFrom: (entry.label || entry.name || "").slice(0, 64)
        };
        if (slot === "weapon") extra.aniStyle = 0;
        await this.custom.addBaked(name, baked.parts, materials, extra);
        this.thumbs.forget({ id: "custom:" + name });
        toast(name + " was lifted: " + fmtNum(baked.tris) + " triangles, " + materials.length +
              " material" + (materials.length === 1 ? "" : "s") + ".");
    }

    /*
     * "Show JSON schema" on a custom item: the rows the tabledata would take
     * for it, straight from the inspector, without going through the fit
     * window. A weapon whose style was just picked keeps that style on the
     * model too, the way the window does.
     */
    async showXdtPlan(entry, slot, opts) {
        const meta = (this.custom.props[entry.name] || {}).meta || {};
        const ready = g => !!((meta.rig && meta.rig[g]) || (g === "m" ? meta.fitM : meta.fitF));
        const wantM = slot === "hair" ? opts.male : opts.sex !== 2;
        const wantF = slot === "hair" ? opts.female : opts.sex !== 1;
        if ((wantM && !ready("m")) || (wantF && !ready("f")))
            toast("One of the bodies has nothing saved yet, and on that one the piece will sit where the " +
                  "bone happens to be. Fit it there too before anybody wears it.", "err");
        if (slot === "weapon" && (meta.aniStyle | 0) !== (opts.aniStyle | 0)) {
            try { await this.custom.setMeta(entry.name, { aniStyle: opts.aniStyle | 0 }); } catch (e) { }
        }
        const got = await fetchPlan(entry.name, slot, opts);
        showPlan(got.slot, got.plan);
    }

    /* The fit window, for hair and accessories alike: the slot is what the
     * model says it is, unless the caller knows better. */
    async openHairWindow(name, slot) {
        if (!this.hairWin) this.hairWin = new HairWindow(this);
        const meta = (this.custom.props[name] || {}).meta || {};
        await this.hairWin.show(name, { label: name, gender: this.gender, slot: slot || meta.slot || "hat" });
    }

    /* Back to the panel: the model the window was working on is what the editor
     * shows, so whatever was fitted is on screen instead of the character it
     * came off. */
    async afterHairWindow(name) {
        this.thumbs.forget({ id: "custom:" + name });
        this.cat = "custom";
        this.page = 0;
        await this.render();
        const entry = this.custom.list().find(e => e.name === name);
        if (entry) { this.sel = null; await this.select(entry); }
    }

    exportTexture(m) {
        const OC = this.custom.OC;
        const tex = OC.mapOf(m.mat);
        if (!tex) { toast("This material has no texture.", "err"); return; }
        const shot = this.stage.exportTexture(tex);
        if (!shot) { toast("That texture could not be read back.", "err"); return; }
        const a = document.createElement("a");
        a.href = shot.url;
        a.download = this.texFile(m.mat) || "texture.png";
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast("Exported " + a.download + " at " + shot.width + " x " + shot.height);
    }

    /* The uploaded shelf keeps real files, so exporting one is a plain download
     * of the bytes on the server, no readback through the renderer. */
    async exportTextureFile(tex) {
        let blob;
        try {
            const r = await fetch(this.custom.textureUrl(tex.name) + "?cb=" + (tex.mtime || 0));
            if (!r.ok) throw new Error("HTTP " + r.status);
            blob = await r.blob();
        } catch (e) { toast("Could not fetch " + tex.name + ": " + e.message, "err"); return; }
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = tex.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast("Exported " + tex.name + " (" + fmtBytes(blob.size) + ")");
    }

    async saveNpcScale(content, scale) {
        const t = content.npcTarget || {};
        await api.saveNpcProps(t.scope, t.id, { scale: scale > 0 ? scale : 0 });
        this.sources.forgetProps();
        toast(scale > 0
            ? (t.what || "It") + " is drawn at " + (Math.round(scale * 100) / 100)
            : (t.what || "It") + " is back to the size in the table");
    }

    async saveItemTexture(content, file) {
        const t = content.fitTarget || {};
        if (t.custom) return;
        await api.saveItemTex(t.type, t.id, t.gender, file || "");
        toast(file ? "Now drawn with " + file : "Back to the texture in the bundle");
        this.reloadSelection();
    }

    // What a material's texture is called on disk. The FBX writes the same name
    // into its texture nodes, so exporting a model and its textures side by side
    // leaves the references pointing at real files.
    texFile(mat) {
        const OC = this.custom.OC;
        const tex = OC.mapOf(mat);
        if (!tex) return "";
        const meta = tex.userData && tex.userData.ffMeta;
        const name = (meta && meta.name) || OC.texKeyOf(mat) || mat.name || "texture";
        return String(name).replace(/\.(dds|png|jpg|tga)$/i, "").replace(/[^A-Za-z0-9_\-.]/g, "_") + ".png";
    }

    /*
     * The model on the stage as a binary FBX. What is VISIBLE goes in, which is
     * what makes one button work for every category: an item exports the piece
     * and not the mannequin under it, a prop exports its parts.
     *
     * Human NPCs are the exception. They are avatars, and the game client has
     * its own exporter that writes them out with their skeleton -- this one
     * writes geometry only, so it would hand back a rig-less body.
     */
    saveFbx() {
        if (!this.sel) { toast("Pick a model first.", "err"); return; }
        const content = this.stage.content;
        if (!content) { toast("There is nothing drawn to export.", "err"); return; }
        if (content.hnpcTarget) {
            toast("A human NPC is an avatar: export one from the game client, which writes the skeleton too.", "err");
            return;
        }
        let out = null;
        try { out = buildFbx(this.E.THREE, content.objects || [], m => this.texFile(m)); }
        catch (e) { toast("FBX export failed: " + e.message, "err"); return; }
        if (!out) { toast("Nothing drawable to put in an FBX.", "err"); return; }

        const name = (this.sel.label || "model").replace(/[^A-Za-z0-9_\-.]/g, "_") + ".fbx";
        const url = URL.createObjectURL(new Blob([out.bytes], { type: "application/octet-stream" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        toast("Exported " + name + " (" + out.pieces + " piece" + (out.pieces === 1 ? "" : "s") + ", " +
              fmtNum(Math.round(out.tris)) + " triangles" +
              (out.textures ? ", " + out.textures + " texture" + (out.textures === 1 ? "" : "s") + " named" : "") + ")");
    }

    savePng() {
        if (!this.sel) { toast("Pick a model first.", "err"); return; }
        const url = this.stage.snapshot();
        const a = document.createElement("a");
        a.href = url;
        a.download = (this.sel.label || "model").replace(/[^A-Za-z0-9_\-.]/g, "_") + ".png";
        document.body.appendChild(a);
        a.click();
        a.remove();
    }

    async importFiles(files, scale) {
        // the viewing tab takes a drop as something to look at, not to keep
        if (this.cat === "view") return this.viewFiles(files);
        // and the texture shelf takes one as a texture, even when a model came
        // along with it: what is dropped on a shelf belongs on that shelf
        if (this.cat === "textures") return this.dropTextures(files);
        const g = groupDrop(files);
        if (!g.fbx.length && g.images.length) {
            for (const f of g.images) {
                try { await this.custom.uploadTexture(f); toast("Uploaded " + f.name); }
                catch (e) { toast(f.name + ": " + e.message, "err"); }
            }
            this.cat = "textures";
            this.page = 0;
            await this.render();
            return;
        }
        if (g.fbx.length === 1) {
            this.addDialog(null, files);
            return;
        }
        const added = await importDropped(this.custom, files, scale || 1, toast);
        if (!added.length) return;
        this.cat = "custom";
        this.page = 0;
        for (const n of added) this.thumbs.forget({ id: "custom:" + n });
        await this.render();
        const first = this.custom.list().find(e => e.name === added[0]);
        if (first) this.select(first);
    }

    async dropTextures(files) {
        const g = groupDrop(files);
        if (!g.images.length) { toast("Drop an image to add it as a texture.", "err"); return; }
        let first = null;
        for (const f of g.images) {
            try {
                await this.custom.uploadTexture(f);
                if (!first) first = f.name;
                toast("Uploaded " + f.name);
            } catch (e) { toast(f.name + ": " + e.message, "err"); }
        }
        if (g.fbx.length) toast("Only the images were kept; drop a model on another tab.", "err");
        this.page = 0;
        await this.render();
        if (first) {
            const entry = (await this.items()).find(t => t.name === first);
            if (entry) this.select(entry);
        }
    }

    /*
     * Look at an .fbx without keeping it: parsed in the browser, drawn, and
     * forgotten when the page closes. Nothing is written and nothing is
     * uploaded -- this tab is a window, not a shelf.
     */
    async viewFiles(files) {
        const g = groupDrop(files);
        if (!g.fbx.length) { toast("Drop an .fbx file to look at.", "err"); return; }

        let loader;
        try { loader = await this.custom.ensureLoader(); }
        catch (e) { toast("The FBX reader could not start: " + e.message, "err"); return; }

        const THREE = this.E.THREE;
        let first = null;
        for (const f of g.fbx) {
            let obj;
            const buf = await f.arrayBuffer();
            try { obj = loader.parse(buf, ""); }
            catch (e) { toast(f.name + ": " + e.message, "err"); continue; }

            /*
             * A picture dropped alongside the model is what was meant, so it
             * wins and goes on the whole thing. Failing that, the texture shelf
             * is asked -- and asked once per material, because a model with a
             * body, a face and a pair of eyes wants three pictures, not one
             * picture three times.
             */
            const image = matchTexture(f, buf, g.images);
            const shelf = image ? [] : await this.dressFromShelf(obj, f, buf);
            if (image) this.paintViewed(obj, await this.viewTexture(URL.createObjectURL(image), true));

            let meshes = 0;
            obj.traverse(o => { if (o.isMesh) meshes++; });

            /*
             * The clips the file carries, named after the FILE: an exporter
             * calls its one clip "Scene" or "Armature|Action", and a set of
             * animation files for one character all say the same thing. Every
             * dropped file's clips go into one pool, so a model can play the
             * clips of the other files dropped with it -- and a file that is
             * only an animation, with no mesh in it, still counts for that.
             */
            const label = f.name.replace(/\.fbx$/i, "");
            const clips = (obj.animations || []).filter(c => c && c.tracks && c.tracks.length);
            clips.forEach((c, i) => { c.name = clipLabel(label, c.name, i, clips.length); });
            const record = { label, clips };
            if (clips.length) this.viewLibrary.push(record);

            if (!meshes) {
                toast(f.name + (clips.length
                    ? " has no meshes in it; its animation is offered to the other dropped models."
                    : " has no meshes in it."), clips.length ? "" : "err");
                continue;
            }

            const entry = {
                kind: "view",
                id: "view:" + (++this.viewSeq),
                label,
                file: f.name,
                bytes: f.size,
                texture: image ? image.name : shelf.join(", "),
                fromShelf: !image && shelf.length > 0,
                files: image ? [f, image] : [f],
                object: obj,
                record,
                library: this.viewLibrary
            };
            if (shelf.length)
                toast(f.name + " is wearing " + shelf.join(", ") + " from the texture shelf");
            this.viewed.unshift(entry);
            if (!first) first = entry;
        }

        if (!first) return;
        this.cat = "view";
        this.page = 0;
        await this.render();
        this.sel = null;
        this.select(first);
    }

    /*
     * `own` says the url was made here and is ours to release; a shelf texture
     * is served from the host and stays where it is.
     *
     * Waited on rather than fired off, because the panel is drawn once: the
     * material rows read the picture's size off it, and a texture that arrives
     * afterwards leaves them saying "no texture" about a model that plainly has
     * one.
     */
    viewTexture(url, own) {
        const THREE = this.E.THREE;
        return new Promise(resolve => {
            const done = tex => {
                if (own) URL.revokeObjectURL(url);
                resolve(tex && tex.isTexture ? tex : null);
            };
            const tex = new THREE.TextureLoader().load(url, () => done(tex), undefined, () => done(null));
            tex.colorSpace = THREE.NoColorSpace;
        });
    }

    /*
     * Hang a picture on a material, and take off everything that would hide it.
     *
     * What lit the model is multiplied by three things, and an exported .fbx
     * can have any of them sitting at zero because the texture was always going
     * to be what you saw:
     *
     *   the diffuse colour   often authored black outright
     *   the vertex colours   often exported black, and then the shader
     *                        multiplies the texture away whatever else is set
     *   an emissive of its own is not a multiplier, but a bright one washes the
     *                        picture out the other way
     *
     * A saved model never showed any of this, because CustomStore.add builds
     * the material from scratch and keeps only the colour and the texture. The
     * preview does the same thing to the material it dresses. Anything it does
     * NOT dress is left exactly as the file authored it.
     */
    wearTexture(mat, tex) {
        if (!mat || !tex) return;
        // what the file authored, kept once so a picker can hand it back
        if (!mat.userData.ffViewAuthored) mat.userData.ffViewAuthored = {
            map: mat.map || null,
            color: mat.color ? mat.color.clone() : null,
            vertexColors: !!mat.vertexColors,
            emissive: mat.emissive ? mat.emissive.clone() : null
        };
        mat.map = tex;
        if (mat.color) mat.color.setRGB(1, 1, 1);
        mat.vertexColors = false;
        if (mat.emissive) mat.emissive.setRGB(0, 0, 0);
        mat.needsUpdate = true;
    }

    /*
     * A picture for ONE material of a dropped model: a texture off the shelf by
     * name, a File picked from disk (read here, never uploaded), or "" to put
     * back what the file authored. Nothing is saved, the file is only looked at.
     */
    async setViewTexture(content, mat, pick) {
        if (!mat) return;
        const entry = this.sel;
        if (pick === "" || pick == null) {
            const was = mat.userData.ffViewAuthored;
            if (was) {
                mat.map = was.map;
                if (mat.color && was.color) mat.color.copy(was.color);
                mat.vertexColors = was.vertexColors;
                if (mat.emissive && was.emissive) mat.emissive.copy(was.emissive);
                mat.needsUpdate = true;
                delete mat.userData.ffViewAuthored;
            }
        } else {
            const own = typeof pick !== "string";
            const url = own ? URL.createObjectURL(pick) : this.custom.textureUrl(pick);
            const tex = await this.viewTexture(url, own);
            if (!tex) throw new Error((own ? pick.name : pick) + " would not load as a picture.");
            this.wearTexture(mat, tex);
        }
        if (entry && entry.kind === "view" && this.sel === entry) this.select(entry, true);
    }

    paintViewed(obj, tex) {
        if (!tex) return;
        obj.traverse(o => {
            if (!o.isMesh) return;
            for (const mat of Array.isArray(o.material) ? o.material : [o.material]) this.wearTexture(mat, tex);
        });
    }

    /*
     * Dress a dropped model out of the texture shelf, material by material.
     *
     * Each material asks for its own picture first; a material the shelf has
     * nothing specific for falls back to whatever matches the model's own name,
     * which is the single-texture case and by far the common one. The names
     * come back in the order they were used, so the panel can say what it did.
     */
    async dressFromShelf(obj, fbxFile, buf) {
        const shelf = this.custom.textureList();
        if (!shelf.length) return [];

        const stem = fbxFile.name.replace(/\.fbx$/i, "");
        const whole = matchTextureByName(fbxFile, buf, shelf);
        const seen = new Set();
        const wanted = [];

        obj.traverse(o => {
            if (!o.isMesh) return;
            for (const mat of Array.isArray(o.material) ? o.material : [o.material]) {
                if (!mat || seen.has(mat.uuid)) continue;
                seen.add(mat.uuid);
                const hit = shelfTextureFor(mat, stem, shelf) || whole;
                if (hit) wanted.push({ mat, file: hit.name });
            }
        });
        if (!wanted.length) return [];

        // one load per file however many materials asked for it
        const names = [];
        for (const w of wanted) if (names.indexOf(w.file) < 0) names.push(w.file);
        const loaded = await Promise.all(names.map(n => this.viewTexture(this.custom.textureUrl(n), false)));

        for (let i = 0; i < names.length; i++)
            if (!loaded[i]) toast(names[i] + " is on the shelf but would not load.", "err");

        const used = [];
        for (const w of wanted) {
            const tex = loaded[names.indexOf(w.file)];
            if (!tex) continue;
            this.wearTexture(w.mat, tex);
            if (used.indexOf(w.file) < 0) used.push(w.file);
        }
        return used;
    }

    forgetViewed(entry) {
        this.viewed = this.viewed.filter(e => e !== entry);
        // the pool is shared by reference with every entry, so it is emptied in place
        const at = entry.record ? this.viewLibrary.indexOf(entry.record) : -1;
        if (at >= 0) this.viewLibrary.splice(at, 1);
        if (entry.object) entry.object.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            for (const mat of Array.isArray(o.material) ? o.material : [o.material])
                if (mat) mat.dispose();
        });
        this.sel = null;
        this.stage.clear();
        this.inspector.clear("Drop an .fbx on the page to look at it.");
        this.render();
    }

    addDialog(replaceName, dropped) {
        const box = modal('<h3>' + (replaceName ? "Replace " + esc(replaceName) : "Add a model") + "</h3>" +
            '<div class="mdl-frow"><label>Name</label><input class="mdl-input" id="mdl-cp-name" placeholder="taken from the file"' +
            (replaceName ? ' value="' + esc(replaceName) + '" readonly' : "") + "></div>" +
            '<div class="mdl-frow"><label>FBX</label><input class="mdl-input" type="file" id="mdl-cp-fbx" accept=".fbx"></div>' +
            '<div class="mdl-frow"><label>Texture</label><input class="mdl-input" type="file" id="mdl-cp-png" accept=".png,.jpg,.jpeg,.webp"></div>' +
            '<div class="mdl-frow"><label>Scale</label><input class="mdl-input num" id="mdl-cp-scale" value="1"></div>' +
            '<div class="mdl-frow"><label>Kind</label><select class="mdl-input" id="mdl-cp-kind">' + KIND_OPTIONS + "</select></div>" +
            '<div class="mdl-dropzone" id="mdl-cp-drop">Drop the .fbx here, with its texture or its whole folder. An image on its own becomes the texture.</div>' +
            '<p class="mdl-note" id="mdl-cp-kindnote"></p>' +
            '<div class="actions"><button class="mdl-btn" id="mdl-cp-cancel">Cancel</button><button class="mdl-btn on" id="mdl-cp-ok">' +
            (replaceName ? "Replace" : "Add") + "</button></div>");

        const kindSel = box.querySelector("#mdl-cp-kind");
        const kindNote = box.querySelector("#mdl-cp-kindnote");
        const sayKind = () => { kindNote.textContent = KIND_NOTE[kindSel.value] || ""; };
        kindSel.addEventListener("change", sayKind);
        if (replaceName) {
            const had = (this.custom.props[replaceName] || {}).meta || {};
            kindSel.value = KIND_NOTE[had.kind] ? had.kind : "prop";
        }
        sayKind();

        const drop = box.querySelector("#mdl-cp-drop");
        const put = (id, file) => { const dt = new DataTransfer(); if (file) dt.items.add(file); box.querySelector(id).files = dt.files; };
        let shelfTex = "";
        box.querySelector("#mdl-cp-png").addEventListener("change", () => { shelfTex = ""; });

        const fill = async files => {
            const g = groupDrop(files);
            if (!g.fbx.length && g.images.length) {
                put("#mdl-cp-png", g.images[0]);
                drop.textContent = "texture: " + g.images[0].name;
                return;
            }
            if (!g.fbx.length) { toast("Drop an .fbx model or an image to use as its texture.", "err"); return; }
            if (g.fbx.length > 1 && !replaceName) {
                closeModal();
                this.importFiles(files, parseFloat(box.querySelector("#mdl-cp-scale").value) || 1);
                return;
            }
            const f = g.fbx[0];
            const buf = await f.arrayBuffer();
            const tex = matchTexture(f, buf, g.images);
            // nothing came with it, but the shelf may already hold its picture
            shelfTex = tex ? "" : (matchTextureByName(f, buf, this.custom.textureList()) || {}).name || "";
            put("#mdl-cp-fbx", f);
            put("#mdl-cp-png", tex);
            const nameEl = box.querySelector("#mdl-cp-name");
            if (!nameEl.value) nameEl.value = f.name.replace(/\.fbx$/i, "");
            drop.textContent = f.name + (tex ? " + " + tex.name
                : shelfTex ? " + " + shelfTex + " (already on the shelf)" : " (no texture found)");
        };
        installDropZone(drop, fill, on => drop.classList.toggle("dropping", on));
        if (dropped) fill(dropped);

        box.querySelector("#mdl-cp-cancel").addEventListener("click", closeModal);
        box.querySelector("#mdl-cp-ok").addEventListener("click", async () => {
            const fbx = box.querySelector("#mdl-cp-fbx").files[0];
            if (!fbx) { toast("Pick an .fbx file.", "err"); return; }
            const png = box.querySelector("#mdl-cp-png").files[0];
            let name = box.querySelector("#mdl-cp-name").value.trim() || fbx.name.replace(/\.fbx$/i, "");
            name = name.replace(/[^A-Za-z0-9_\-. ]/g, "").slice(0, 48) || "model";
            const scale = parseFloat(box.querySelector("#mdl-cp-scale").value) || 1;
            const ok = box.querySelector("#mdl-cp-ok");
            ok.disabled = true;
            try {
                const buf = await fbx.arrayBuffer();
                const kept = await this.custom.add(name, buf, png || null, scale, kindSel.value, png ? "" : shelfTex);
                closeModal();
                toast(replaceName ? "Replaced " + name : "Added " + name);
                if (kept && kept.sizeNote) toast(name + " is " + kept.sizeNote, "err");
                this.thumbs.forget({ id: "custom:" + name });
                this.cat = "custom";
                this.page = 0;
                await this.render();
                const entry = this.custom.list().find(e => e.name === name);
                if (entry) { this.sel = null; this.select(entry); }
            } catch (e) {
                ok.disabled = false;
                toast("Could not read the FBX: " + e.message, "err");
            }
        });
    }

    /*
     * Hand the models on this machine to the server that runs the game. The
     * panel usually runs on someone's own computer, so "upload" is this site
     * asking the other one to take a copy -- see server/utils/publish.ts.
     */
    async publishDialog() {
        let info;
        try { info = await api.publishInfo(); }
        catch (err) { toast(err.message, "err"); return; }

        const saved = this.publishPrefs();
        const url = saved.url || info.url || "";
        const models = info.models || [];
        const icons = info.icons || [];

        let rows = "";
        for (const md of models)
            rows += '<label class="mdl-prow"><input type="checkbox" data-what="model" value="' + esc(md.name) + '" checked>' +
                "<b>" + esc(md.name) + "</b><span>" + esc(KIND_LABEL[md.kind] || md.kind) + " . " +
                Math.max(1, Math.round((md.bytes || 0) / 1024)) + " KB</span></label>";
        for (const ic of icons)
            rows += '<label class="mdl-prow"><input type="checkbox" data-what="icon" value="' + esc(ic.name) + '" checked>' +
                "<b>" + esc(ic.name) + "</b><span>Item icon . " + fmtBytes(ic.bytes) + "</span></label>";

        const box = modal('<h3>Upload to server</h3>' +
            '<div class="mdl-frow"><label>Server</label><input class="mdl-input" id="mdl-pub-url" placeholder="https://the-server/" value="' + esc(url) + '"></div>' +
            '<div class="mdl-frow"><label>Token</label><input class="mdl-input" id="mdl-pub-token" type="password" placeholder="' +
            (info.hasToken ? "the one this site is configured with" : "the publish token that server holds") + '" value="' + esc(saved.token || "") + '"></div>' +
            '<div class="mdl-plist">' + (rows || '<p class="mdl-note">No custom models or icons on this machine yet.</p>') + "</div>" +
            '<p class="mdl-note">A model goes over with its mesh and the textures its materials name; an icon goes as the picture it is, into ' +
            'overlays/custom/itemicons. Either replaces what already stands there under that name.</p>' +
            '<div class="mdl-plog" id="mdl-pub-log"></div>' +
            '<div class="actions"><button class="mdl-btn" id="mdl-pub-close">Close</button>' +
            '<button class="mdl-btn on" id="mdl-pub-go"' + (models.length + icons.length ? "" : " disabled") + ">Upload</button></div>", true);

        box.querySelector("#mdl-pub-close").addEventListener("click", closeModal);
        box.querySelector("#mdl-pub-go").addEventListener("click", async () => {
            const go = box.querySelector("#mdl-pub-go");
            const log = box.querySelector("#mdl-pub-log");
            const ticked = what => Array.from(box.querySelectorAll('.mdl-plist input[data-what="' + what + '"]:checked')).map(i => i.value);
            const names = ticked("model");
            const pics = ticked("icon");
            const count = names.length + pics.length;
            if (!count) { toast("Tick what to send.", "err"); return; }

            const target = box.querySelector("#mdl-pub-url").value.trim();
            const token = box.querySelector("#mdl-pub-token").value.trim();
            this.publishPrefs({ url: target, token: token });

            go.disabled = true;
            log.textContent = "Sending " + count + " file" + (count === 1 ? "" : "s") + "...";
            try {
                const answer = await api.publish(names, pics, target, token);
                const results = answer.results || [];
                const bad = results.filter(r => !r.ok);
                log.innerHTML = results.map(r => '<div class="' + (r.ok ? "ok" : "err") + '">' +
                    esc(r.name) + " . " + esc(r.detail) + (r.ok && r.textures ? " (+" + r.textures + " texture" + (r.textures === 1 ? "" : "s") + ")" : "") +
                    "</div>").join("");
                toast(bad.length ? bad.length + " of " + results.length + " did not go over" : "Uploaded " + results.length + " file" + (results.length === 1 ? "" : "s"),
                      bad.length ? "err" : undefined);
            } catch (err) {
                log.innerHTML = '<div class="err">' + esc(err.message) + "</div>";
            }
            go.disabled = false;
        });
    }

    publishPrefs(next) {
        try {
            if (next) { localStorage.setItem("mdled.publish", JSON.stringify(next)); return next; }
            return JSON.parse(localStorage.getItem("mdled.publish") || "{}") || {};
        } catch (e) { return {}; }
    }

    pickTextures() {
        const input = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp", multiple: "multiple", style: "display:none" });
        document.body.appendChild(input);
        input.addEventListener("change", async () => {
            for (const f of input.files) {
                try { await this.custom.uploadTexture(f); toast("Uploaded " + f.name); }
                catch (e) { toast(f.name + ": " + e.message, "err"); }
            }
            input.remove();
            this.reloadSelection();
            if (this.cat === "textures") this.render();
        });
        input.click();
    }

    async deleteCustom(entry) {
        if (!confirm("Delete " + entry.name + " from the server? Copies already placed in the world stop loading.")) return;
        try { await this.custom.remove(entry.name); }
        catch (e) { toast(e.message, "err"); return; }
        toast("Deleted " + entry.name);
        this.thumbs.forget(entry);
        this.sel = null;
        this.stage.clear();
        this.inspector.clear("Pick a model on the left.");
        this.render();
    }

    /*
     * The file is written under the name it already had, so the list, the big
     * preview and every model drawn with it are all looking at bytes that just
     * changed behind a URL that did not. Everything that shows it is pointed at
     * the new stamp, and anything on the stage is built again.
     */
    async resizeTexture(tex, px) {
        this.status("Resizing " + tex.name);
        let r;
        try { r = await this.custom.resizeTexture(tex.name, px); }
        catch (e) { this.status(""); toast(e.message, "err"); return; }
        this.status("");
        tex.bytes = r.bytes;
        tex.mtime = r.mtime;

        const img = this.q("#mdl-teximg");
        if (img && this.sel && this.sel.kind === "texture" && this.sel.name === tex.name)
            img.src = this.custom.textureUrl(tex.name) + "?cb=" + r.mtime;
        await this.render();
        if (this.sel && this.sel.kind === "texture" && this.sel.name === tex.name) this.inspector.showTexture(tex);
        toast(tex.name + ": " + r.was[0] + " x " + r.was[1] + " is now " + r.px + " x " + r.px);
    }

    async deleteTexture(tex) {
        if (!confirm("Delete " + tex.name + "?")) return;
        try { await this.custom.deleteTexture(tex.name); }
        catch (e) { toast(e.message, "err"); return; }
        toast("Deleted " + tex.name);
        this.sel = null;
        this.inspector.clear("Pick a model on the left.");
        this.q("#mdl-teximg").classList.remove("on");
        this.render();
    }

    destroy() {
        window.removeEventListener("keydown", this.onKey);
        if (this.observer) this.observer.disconnect();
        if (this.thumbs) this.thumbs.stop();
        if (this.stage) this.stage.dispose();
        closeModal();
        this.root.innerHTML = "";
        this.root.classList.remove("mdl-editor", "fs");
    }
}

export async function mountModelEditor(rootEl) {
    await injectCss();
    const editor = new ModelEditor(rootEl);
    await editor.start();
    return { destroy: () => editor.destroy() };
}
