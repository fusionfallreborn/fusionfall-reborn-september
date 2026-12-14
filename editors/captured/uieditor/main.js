/* The UI editor section of the admin panel.
 *
 * This is the parent half: the layout list, the editor shell (toolbar,
 * palette, element list, inspector), document state with undo/redo, and
 * save/export. The drawing surface itself is an iframe (canvas.html) that
 * imports the HTML5 client's own UI modules from /game/client/ -- the iframe's
 * window IS the game window, so anchors, fonts and artwork behave exactly as
 * in game, at any size you give it.
 *
 * Document flow: this side owns the document; the canvas renders it and
 * reports pointer edits back, which are committed here and pushed back down.
 */

import { esc, fmtAgo, toast, modal, closeModal, api } from "./env.js";

const V = new URL(import.meta.url).searchParams.get("v") || "0";
const q$ = sel => document.querySelector(sel);

let ROOT = null;               // the container the admin page mounts us into
let mods = null;               // sibling modules, loaded once
let ES = null;                 // EditorState of the open document
let inspector = null;
let picker = null;
let itemPicker = null;
let iframe = null;
let canvasApi = null;
let keyHandler = null;
let mode = "list";             // list | editor | converting
let listCache = null;
let hiddenIds = new Set();     // the hierarchy's eye, per editing session
let CLIP = [];                 // copied element defs (Ctrl+C / Ctrl+V)

const ui = {
    tool: "move",              // select | move | rotate | scale (Q/W/E/R)
    zoom: "fit",
    fullscreen: true,          // the editor takes the whole viewport by default
    canvasW: 1024, canvasH: 768,
    grid: { show: true, snap: true, step: 8, smart: true },
    backdrop: "dark",
    preview: false
};

const collapsedIds = new Set();    // folded groups in the hierarchy

// ids minus anything whose ancestor is also selected (a group carries its
// children, so an op touching both would double up)
function normalizeSelection(ids) {
    if (!ES) return ids;
    const set = new Set(ids);
    return ids.filter(id => {
        let hit = mods.state.locate(ES.doc, id);
        let p = hit && hit.parent;
        while (p) {
            if (set.has(p.id)) return false;
            const ph = mods.state.locate(ES.doc, p.id);
            p = ph && ph.parent;
        }
        return true;
    });
}

// deep clone with every nested id re-minted against `used`
function cloneWithFreshIds(el, used) {
    const copy = JSON.parse(JSON.stringify(el));
    mods.state.walkTree([copy], node => {
        let base = String(node.id || node.type).replace(/[^A-Za-z0-9_]/g, "") || "Element";
        let name = base;
        let n = 2;
        while (used.has(name)) name = base + (n++);
        used.add(name);
        node.id = name;
    });
    return copy;
}

async function loadMods() {
    if (mods) return mods;
    const [state, exporter, inspectorMod, pickerMod, itemPickerMod] = await Promise.all([
        import("./state.js?v=" + V),
        import("./exporter.js?v=" + V),
        import("./inspector.js?v=" + V),
        import("./assetpicker.js?v=" + V),
        import("./itempicker.js?v=" + V)
    ]);
    mods = {
        state, exporter, inspector: inspectorMod,
        picker: pickerMod, itemPicker: itemPickerMod
    };
    return mods;
}

function injectCss() {
    if (q$("#uie-css")) return;
    const link = document.createElement("link");
    link.id = "uie-css";
    link.rel = "stylesheet";
    link.href = "/uieditor/editor.css?v=" + V;
    document.head.appendChild(link);
}

/* -------------------------------------------------------------- mounting */

/* The admin page hands over a container and gets back a handle to destroy on
 * navigation. Everything the editor is lives under that container (plus the
 * env layer's own toasts and modal on document.body). */
export async function mountUiEditor(rootEl) {
    ROOT = rootEl;
    injectCss();
    await loadMods();
    await showList();
    return {
        destroy() {
            teardownEditor();
            closeModal();
            mode = "list";
            if (ROOT === rootEl) ROOT = null;
        }
    };
}

function teardownEditor() {
    if (keyHandler) {
        document.removeEventListener("keydown", keyHandler);
        keyHandler = null;
    }
    window.removeEventListener("resize", layoutCanvas);
    closeMenu();
    if (canvasApi) { try { canvasApi.destroy(); } catch (e) { /* gone */ } }
    canvasApi = null;
    iframe = null;
    ES = null;
    inspector = null;
}

/* ------------------------------------------------------------ list view */

async function showList() {
    teardownEditor();
    mode = "list";
    const main = ROOT;
    main.innerHTML = '<div class="muted pad">Loading…</div>';
    let data;
    try {
        data = await api.list();
    } catch (e) {
        main.innerHTML = '<div class="muted pad">Could not read the layout list.</div>';
        return;
    }
    listCache = data;
    // the baked in-game screens: captured from the client on placeholder data
    // at build time, shipped as ready-to-edit documents next to the editor
    let baked = [];
    try {
        const r = await fetch("/uieditor/screens/catalog.json?v=" + V);
        if (r.ok) baked = await r.json();
    } catch (e) { /* no catalog shipped */ }
    listCache.baked = baked;
    const draft = localStorage.getItem("ff.uied.draft");

    const docRows = (data.docs || []).map(d => `
        <tr>
            <td><strong>${esc(d.name)}</strong></td>
            <td>${d.board ? d.board.w + " x " + d.board.h : "—"}</td>
            <td>${d.elements}</td>
            <td>${esc(d.savedBy || "—")}</td>
            <td>${fmtAgo(d.savedAt)}</td>
            <td class="uie-actions">
                <button class="btn small" data-open="${esc(d.name)}">Open</button>
                <button class="btn small ghost" data-export="${esc(d.name)}">Export</button>
                <button class="btn small ghost" data-copy="${esc(d.name)}">Duplicate</button>
                <button class="btn small danger" data-del="${esc(d.name)}">Delete</button>
            </td>
        </tr>`).join("");

    const screenRows = (data.screens || []).map(s => `
        <tr>
            <td>${esc(s.screen)}</td>
            <td>${esc(s.content)}</td>
            <td class="uie-actions">
                <button class="btn small" data-openscreen="${esc(s.path)}">Open</button>
            </td>
        </tr>`).join("");

    const bakedRows = baked.map(b => `
        <tr>
            <td><strong>${esc(b.title)}</strong></td>
            <td class="muted">${b.elements} elements</td>
            <td class="uie-actions">
                <button class="btn small" data-openbaked="${esc(b.slug)}">Open</button>
            </td>
        </tr>`).join("");

    main.innerHTML = `
        <div class="panelbox">
            <div class="uie-list-head">
                <h2>UI Editor</h2>
                <div>
                    ${draft ? '<button class="btn ghost" id="uie-draft">Recover draft</button>' : ""}
                    <button class="btn ghost" id="uie-import">Import JSON</button>
                    <button class="btn" id="uie-new">New layout</button>
                </div>
            </div>
            <p class="muted">Layouts are rendered with the HTML5 client's own UI code
            (imported live from /game/client/), so what you see here is exactly what the
            game draws. Exported Content modules drop into
            <code>client/screens/&lt;screen&gt;/contents/</code>.</p>
            <h3>Saved layouts</h3>
            ${docRows ? `<table><thead><tr>
                <th>Name</th><th>Board</th><th>Elements</th><th>Saved by</th><th>When</th><th></th>
                </tr></thead><tbody>${docRows}</tbody></table>`
                : '<div class="muted pad">No saved layouts yet — create one.</div>'}
            <h3>Client screens</h3>
            <p class="muted small">Opens straight into the editor: the screen is
            rendered by its own code and everything it drew becomes an editable
            copy — layout, artwork, text.</p>
            ${screenRows ? `<table><thead><tr>
                <th>Screen</th><th>Content</th><th></th>
                </tr></thead><tbody>${screenRows}</tbody></table>`
                : '<div class="muted pad">The deployed client was not found under the asset root, so its screens cannot be listed.</div>'}
            <h3>In-game screens</h3>
            <p class="muted small">Captured from the client on the editor's
            placeholder data and shipped as ready-to-edit layouts — every one
            opens straight into the editor.</p>
            ${bakedRows ? `<table><thead><tr>
                <th>Screen</th><th></th><th></th>
                </tr></thead><tbody>${bakedRows}</tbody></table>`
                : '<div class="muted pad">No baked screens shipped with this build.</div>'}
        </div>`;

    q$("#uie-new").addEventListener("click", newLayoutModal);
    q$("#uie-import").addEventListener("click", importJson);
    if (draft) q$("#uie-draft").addEventListener("click", () => {
        try {
            const doc = JSON.parse(draft);
            openEditor(doc, null);
        } catch (e) {
            toast("draft is unreadable", "err");
            localStorage.removeItem("ff.uied.draft");
        }
    });
    for (const b of main.querySelectorAll("[data-open]"))
        b.addEventListener("click", () => openSaved(b.dataset.open));
    for (const b of main.querySelectorAll("[data-openscreen]"))
        b.addEventListener("click", () => openScreenEditor([b.dataset.openscreen]));
    for (const b of main.querySelectorAll("[data-openbaked]"))
        b.addEventListener("click", () => openBaked(b.dataset.openbaked));
    for (const b of main.querySelectorAll("[data-export]"))
        b.addEventListener("click", () => exportSaved(b.dataset.export));
    for (const b of main.querySelectorAll("[data-copy]"))
        b.addEventListener("click", () => duplicateSaved(b.dataset.copy));
    for (const b of main.querySelectorAll("[data-del]"))
        b.addEventListener("click", async () => {
            if (!confirm('Delete layout "' + b.dataset.del + '"? This cannot be undone.')) return;
            try {
                await api.del(b.dataset.del);
                toast("deleted");
                showList();
            } catch (e) {
                toast(e.message || "delete failed", "err");
            }
        });
}

function newLayoutModal() {
    modal(`
        <h3>New layout</h3>
        <div class="uie-row"><label>name</label><div class="uie-val">
            <input type="text" id="uie-new-name" placeholder="MyPanel" autocomplete="off"></div></div>
        <div class="uie-row"><label>board size</label><div class="uie-val uie-rect">
            <input type="number" id="uie-new-w" value="500">
            <input type="number" id="uie-new-h" value="400"></div></div>
        <p class="muted small">The board is the panel's own design rect; the full game
        screen is 1024 x 768. You can change both later.</p>
        <div class="uie-btnrow">
            <button class="btn" id="uie-new-ok">Create</button>
            <button class="btn ghost" id="uie-new-cancel">Cancel</button>
        </div>`);
    q$("#uie-new-cancel").addEventListener("click", closeModal);
    q$("#uie-new-ok").addEventListener("click", () => {
        const name = q$("#uie-new-name").value.trim() || "NewLayout";
        const w = Math.max(16, Number(q$("#uie-new-w").value) || 500);
        const h = Math.max(16, Number(q$("#uie-new-h").value) || 400);
        closeModal();
        openEditor(mods.state.newDoc(name, w, h), null);
    });
    q$("#uie-new-name").focus();
}

function importJson() {
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".json,application/json";
    inp.addEventListener("change", () => {
        const f = inp.files && inp.files[0];
        if (!f) return;
        f.text().then(text => {
            const doc = JSON.parse(text);
            if (doc.format !== "ff-ui-layout" || !Array.isArray(doc.elements))
                throw new Error("not a ff-ui-layout document");
            openEditor(doc, null);
        }).catch(e => toast("import failed: " + e.message, "err"));
    });
    inp.click();
}

async function openSaved(name) {
    try {
        const res = await api.get(name);
        openEditor(res.doc, name);
    } catch (e) {
        toast(e.message || "could not open", "err");
    }
}

async function exportSaved(name) {
    try {
        const res = await api.get(name);
        mods.exporter.download(
            mods.exporter.pascalName(res.doc.name) + "Content.js",
            mods.exporter.contentModuleText(res.doc), "text/javascript");
    } catch (e) {
        toast(e.message || "could not export", "err");
    }
}

async function duplicateSaved(name) {
    try {
        const res = await api.get(name);
        const copy = res.doc;
        copy.name = name + "-copy";
        await api.save(copy.name, copy);
        toast("duplicated as " + copy.name);
        showList();
    } catch (e) {
        toast(e.message || "duplicate failed", "err");
    }
}

/* -------------------------------------------------------- editor shell */

function shellHtml(titleHtml, toolsHtml, withPanels) {
    return `
    <div class="uie-editor${ui.fullscreen ? " fs" : ""}" id="uie-editor-root">
        <div class="uie-toolbar">
            <button class="btn ghost tiny" id="uie-back">&larr; list</button>
            <div class="uie-title">${titleHtml}</div>
            <div class="uie-tools">${toolsHtml}</div>
        </div>
        <div class="uie-body">
            ${withPanels ? `
            <div class="uie-left">
                <div class="uie-hier-head">
                    <h4>Hierarchy</h4>
                    <button class="btn small" id="uie-add" title="add an element">+</button>
                </div>
                <div class="uie-el-list" id="uie-el-list"></div>
            </div>` : ""}
            <div class="uie-canvas-wrap" id="uie-canvas-wrap">
                <div class="uie-canvas-scale" id="uie-canvas-scale"></div>
            </div>
            ${withPanels ? '<div class="uie-right" id="uie-inspector"></div>' : ""}
        </div>
    </div>`;
}

const TOOLS = [
    ["select", "&#8862;", "Select (Q): click and marquee only"],
    ["move", "&#10021;", "Move (W): drag or the X/Y arrows"],
    ["rotate", "&#10227;", "Rotate (E): drag turns around the centre"],
    ["scale", "&#8690;", "Scale (R): resize handles"]
];

function toolButtons() {
    return `<span class="uie-toolgrp">${TOOLS.map(([t, icon, tip]) =>
        `<button class="btn small${ui.tool === t ? " active" : " ghost"}" data-tool="${t}" title="${tip}">${icon}</button>`
    ).join("")}</span>`;
}

function setTool(t) {
    ui.tool = t;
    for (const b of document.querySelectorAll("[data-tool]"))
        b.classList.toggle("active", b.dataset.tool === t),
        b.classList.toggle("ghost", b.dataset.tool !== t);
    if (canvasApi) canvasApi.setTool(t);
}

function wireToolButtons() {
    for (const b of document.querySelectorAll("[data-tool]"))
        b.addEventListener("click", () => setTool(b.dataset.tool));
}

function commonTools(previewToggle) {
    return `
        <label class="uie-tool"><input type="checkbox" id="uie-t-grid" ${ui.grid.show ? "checked" : ""}>grid</label>
        <label class="uie-tool"><input type="checkbox" id="uie-t-snap" ${ui.grid.snap ? "checked" : ""}>snap</label>
        <select id="uie-t-step" title="grid step">${[1, 2, 4, 5, 8, 10, 16, 32].map(s =>
            `<option value="${s}"${s === ui.grid.step ? " selected" : ""}>${s}px</option>`).join("")}</select>
        <label class="uie-tool"><input type="checkbox" id="uie-t-smart" ${ui.grid.smart ? "checked" : ""}>guides</label>
        <select id="uie-t-size" title="game window size">
            ${["1024x768", "1280x800", "1366x768", "1600x900", "1920x1080"].map(s =>
                `<option${s === ui.canvasW + "x" + ui.canvasH ? " selected" : ""}>${s}</option>`).join("")}
        </select>
        <span class="uie-zoomctl" title="Ctrl+wheel zooms, middle mouse pans">
            <button class="btn small ghost" id="uie-t-zoomout">&minus;</button>
            <span id="uie-t-zoomlbl">${ui.zoom === "fit" ? "fit" : Math.round(ui.zoom * 100) + "%"}</span>
            <button class="btn small ghost" id="uie-t-zoomin">+</button>
            <button class="btn small ghost" id="uie-t-zoomfit">fit</button>
        </span>
        <select id="uie-t-bg" title="backdrop">
            <option value="dark"${ui.backdrop === "dark" ? " selected" : ""}>game bg</option>
            <option value="checker"${ui.backdrop === "checker" ? " selected" : ""}>checker</option>
        </select>
        <button class="btn small ghost" id="uie-t-fs" title="toggle full screen">&#x26F6;</button>
        ${previewToggle ? `<button class="btn small" id="uie-t-preview">${ui.preview ? "&#9632; Stop" : "&#9654; Play"}</button>` : ""}`;
}

function wireCommonTools() {
    q$("#uie-t-grid").addEventListener("change", e => { ui.grid.show = e.target.checked; pushGrid(); });
    q$("#uie-t-snap").addEventListener("change", e => { ui.grid.snap = e.target.checked; pushGrid(); });
    q$("#uie-t-smart").addEventListener("change", e => { ui.grid.smart = e.target.checked; pushGrid(); });
    q$("#uie-t-step").addEventListener("change", e => { ui.grid.step = Number(e.target.value); pushGrid(); });
    q$("#uie-t-size").addEventListener("change", e => {
        const [w, h] = e.target.value.split("x").map(Number);
        ui.canvasW = w; ui.canvasH = h;
        layoutCanvas();
    });
    q$("#uie-t-fs").addEventListener("click", () => {
        ui.fullscreen = !ui.fullscreen;
        const root = q$("#uie-editor-root");
        if (root) root.classList.toggle("fs", ui.fullscreen);
        layoutCanvas();
    });
    q$("#uie-t-zoomout").addEventListener("click", () => zoomBy(1 / 1.25));
    q$("#uie-t-zoomin").addEventListener("click", () => zoomBy(1.25));
    q$("#uie-t-zoomfit").addEventListener("click", () => {
        ui.zoom = "fit";
        layoutCanvas();
    });
    q$("#uie-t-bg").addEventListener("change", e => {
        ui.backdrop = e.target.value;
        if (canvasApi) canvasApi.setBackdrop({ type: ui.backdrop });
    });
}

function pushGrid() {
    if (canvasApi) canvasApi.setGrid(ui.grid);
}

function zoomBy(f) {
    const cur = ui.zoom === "fit" ? (ui.zoomActual || 1) : ui.zoom;
    ui.zoom = Math.max(0.25, Math.min(3, cur * f));
    layoutCanvas();
}

function layoutCanvas() {
    const wrap = q$("#uie-canvas-wrap"), scale = q$("#uie-canvas-scale");
    if (!wrap || !scale || !iframe) return;
    let z = ui.zoom;
    if (z === "fit") {
        const r = wrap.getBoundingClientRect();
        z = Math.min((r.width - 24) / ui.canvasW, (r.height - 24) / ui.canvasH);
        z = Math.max(0.2, Math.min(2, z));
    }
    ui.zoomActual = z;
    iframe.width = ui.canvasW;
    iframe.height = ui.canvasH;
    iframe.style.width = ui.canvasW + "px";
    iframe.style.height = ui.canvasH + "px";
    iframe.style.transform = "scale(" + z + ")";
    scale.style.width = Math.round(ui.canvasW * z) + "px";
    scale.style.height = Math.round(ui.canvasH * z) + "px";
    const lbl = q$("#uie-t-zoomlbl");
    if (lbl) lbl.textContent = ui.zoom === "fit"
        ? "fit (" + Math.round(z * 100) + "%)" : Math.round(z * 100) + "%";
}

/* --------------------------------------------------- context menu (Unity) */

let menuEl = null;

function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
}

function showMenu(items, x, y) {
    closeMenu();
    menuEl = document.createElement("div");
    menuEl.className = "uie-menu";
    for (const it of items) {
        if (it === "-") {
            const sep = document.createElement("div");
            sep.className = "uie-menu-sep";
            menuEl.appendChild(sep);
            continue;
        }
        const row = document.createElement("div");
        row.className = "uie-menu-item" + (it.disabled ? " disabled" : "");
        row.textContent = it.label;
        if (!it.disabled) row.addEventListener("pointerdown", e => {
            e.stopPropagation();
            closeMenu();
            it.fn();
        });
        menuEl.appendChild(row);
    }
    document.body.appendChild(menuEl);
    const r = menuEl.getBoundingClientRect();
    menuEl.style.left = Math.min(x, window.innerWidth - r.width - 8) + "px";
    menuEl.style.top = Math.min(y, window.innerHeight - r.height - 8) + "px";
    setTimeout(() => document.addEventListener("pointerdown", closeMenu, { once: true }), 0);
}

// a point in the (scaled) canvas iframe, as page coordinates for the menu
function iframePoint(x, y) {
    if (!iframe) return { x, y };
    const r = iframe.getBoundingClientRect();
    const s = r.width / ui.canvasW;
    return { x: r.left + x * s, y: r.top + y * s };
}

/* Boot the canvas iframe and hand back its API. canvas.js publishes
 * __uiedBoot when its module evaluates, which may be a tick after the load
 * event, so poll briefly. */
function bootCanvas(host) {
    return new Promise((resolve, reject) => {
        iframe = document.createElement("iframe");
        iframe.className = "uie-canvas";
        iframe.src = "/uieditor/canvas.html?v=" + encodeURIComponent(V) + "&ff=/game/";
        q$("#uie-canvas-scale").appendChild(iframe);
        layoutCanvas();
        let tries = 0;
        const poll = () => {
            const w = iframe && iframe.contentWindow;
            if (!iframe) { reject(new Error("editor closed")); return; }
            if (w && w.__uiedBoot) {
                w.__uiedBoot({ host }).then(resolve, reject);
                return;
            }
            if (++tries > 600) { reject(new Error("canvas did not boot")); return; }
            setTimeout(poll, 50);
        };
        iframe.addEventListener("load", poll);
    });
}

/* ------------------------------------------------------------- editor */

async function openEditor(doc, savedName) {
    teardownEditor();
    mode = "editor";
    ES = new mods.state.EditorState(doc, savedName);
    ui.preview = false;
    hiddenIds = new Set();

    const main = ROOT;
    main.innerHTML = shellHtml(
        `<span id="uie-doc-title">${esc(doc.name)}</span><span id="uie-dirty" class="uie-dirty" hidden>●</span>`,
        toolButtons() + commonTools(true) + `
        <button class="btn small" id="uie-t-save" title="Ctrl+S">Save</button>
        <button class="btn small ghost" id="uie-t-export">Export JS</button>
        <button class="btn small ghost" id="uie-t-json">Export JSON</button>`,
        true);

    q$("#uie-back").addEventListener("click", () => {
        if (ES && ES.dirty && !confirm("Unsaved changes — leave anyway? (a draft is kept)")) return;
        showList();
    });
    wireCommonTools();
    wireToolButtons();
    q$("#uie-t-save").addEventListener("click", saveDoc);
    q$("#uie-t-export").addEventListener("click", () => {
        mods.exporter.download(
            mods.exporter.pascalName(ES.doc.name) + "Content.js",
            mods.exporter.contentModuleText(ES.doc), "text/javascript");
    });
    q$("#uie-t-json").addEventListener("click", () => {
        mods.exporter.download(ES.doc.name + ".json",
            JSON.stringify(ES.doc, null, 2), "application/json");
    });
    q$("#uie-t-preview").addEventListener("click", togglePreview);

    wireAddButton();

    inspector = mods.inspector.createInspector(q$("#uie-inspector"), {
        getState: () => ES,
        apply: (label, fn) => { if (!ES) return; ES.commit(label, fn); refreshAll(); },
        /* live typing: mutate straight into the doc and repaint the canvas,
         * no undo entry and no inspector re-render (the field keeps focus);
         * the pre-typing snapshot commits once, on change */
        beginLive: () => ES ? ES.snapshotNow() : null,
        mutateLive: fn => { if (!ES) return; fn(ES.doc); liveRefresh(); },
        commitLive: (label, snap) => {
            if (!ES) return;
            if (snap) ES.commitSnapshot(snap);
            refreshAll();
        },
        openPicker: (cur, cb) => picker.open(cur, cb),
        openItemPicker: (cur, cb) => itemPicker.open(cur, cb),
        itemSummary: (type, id, opt) => canvasApi
            ? canvasApi.itemSummary(type, id, opt) : Promise.resolve(null),
        texInfo: path => canvasApi ? canvasApi.thumb(path) : Promise.resolve(null),
        tree: { locate: mods.state.locate, walkTree: mods.state.walkTree },
        duplicateSelection,
        deleteSelection
    });
    picker = mods.picker.createAssetPicker(() => canvasApi);
    itemPicker = mods.itemPicker.createItemPicker(() => canvasApi);

    keyHandler = onKey;
    document.addEventListener("keydown", keyHandler);
    window.addEventListener("resize", layoutCanvas);

    try {
        canvasApi = await bootCanvas({
            onSelection: ids => {
                closeMenu();          // a click in the iframe never reaches body
                if (!ES) return;
                ES.selection = ids;
                inspector.render();
                renderElementList();
            },
            onEdit: (changes, label) => {
                if (!ES) return;
                ES.commit(label, d => {
                    for (const c of changes) {
                        const hit = mods.state.locate(d, c.id);
                        if (!hit) continue;
                        const el = hit.arr[hit.index];
                        if (c.rect) el.rect = {
                            x: Math.round(c.rect.x), y: Math.round(c.rect.y),
                            w: Math.round(c.rect.w), h: Math.round(c.rect.h)
                        };
                        if (c.rotation !== undefined) {
                            if (c.rotation) el.rotation = c.rotation;
                            else delete el.rotation;
                        }
                    }
                });
                refreshAll();
            },
            onKey: k => handleShortcut(k),
            // Unity-style scene navigation, forwarded from inside the iframe
            onWheel: w => {
                if (w.ctrl) { zoomBy(w.dy < 0 ? 1.15 : 1 / 1.15); return; }
                const wrap = q$("#uie-canvas-wrap");
                if (wrap) wrap.scrollBy(w.dx, w.dy);
            },
            onPan: p => {
                const wrap = q$("#uie-canvas-wrap");
                if (wrap) wrap.scrollBy(p.dx * (ui.zoomActual || 1), p.dy * (ui.zoomActual || 1));
            },
            onContext: c => {
                if (!ES) return;
                const pt = iframePoint(c.x, c.y);
                showMenu(elementMenu(ES.selection), pt.x, pt.y);
            },
            // artwork the bundles could not deliver: name it instead of
            // leaving invisible elements to be puzzled over
            onMissingTextures: names => {
                const shown = names.slice(0, 3).join(", ");
                toast("not in the bundles: " + shown
                    + (names.length > 3 ? " (+" + (names.length - 3) + " more)" : ""), "err");
            }
        });
    } catch (e) {
        toast("canvas failed to start: " + (e && e.message || e), "err");
        return;
    }
    if (mode !== "editor" || !ES) return;          // user navigated away mid-boot
    canvasApi.setGrid(ui.grid);
    canvasApi.setTool(ui.tool);
    canvasApi.setBackdrop({ type: ui.backdrop });
    await refreshAll();
}

/* The canvas repaint behind live typing: debounced, and without touching the
 * inspector DOM so the focused field never loses its caret. */
let liveTimer = 0;
function liveRefresh() {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => {
        if (!ES || !canvasApi) return;
        canvasApi.setDoc(JSON.parse(JSON.stringify(ES.doc)), { keepSelection: true })
            .then(() => {
                if (!ES || !canvasApi) return;
                canvasApi.applyHidden([...hiddenIds]);
                canvasApi.select(ES.selection);
            });
    }, 100);
}

async function refreshAll() {
    if (!ES || !canvasApi) return;
    updateDirty();
    renderElementList();
    inspector.render();
    localStorage.setItem("ff.uied.draft", JSON.stringify(ES.doc));
    await canvasApi.setDoc(JSON.parse(JSON.stringify(ES.doc)), { keepSelection: true });
    canvasApi.applyHidden([...hiddenIds]);
    canvasApi.select(ES.selection);
}

function updateDirty() {
    const d = q$("#uie-dirty"), t = q$("#uie-doc-title");
    if (d) d.hidden = !(ES && ES.dirty);
    if (t && ES) t.textContent = ES.doc.name;
}

function addElement(entry) {
    if (!ES) return;
    const el = entry.make();
    const bd = ES.doc.board;
    el.rect.x = Math.round((bd.w - el.rect.w) / 2);
    el.rect.y = Math.round((bd.h - el.rect.h) / 2);
    el.id = ES.uniqueId(entry.type.charAt(0).toUpperCase() + entry.type.slice(1));
    ES.commit("add " + entry.type, d => d.elements.push(el));
    ES.selection = [el.id];
    refreshAll();
}

// Unity's "+": the palette as a menu on the hierarchy header
function wireAddButton() {
    q$("#uie-add").addEventListener("click", e => {
        e.stopPropagation();
        const r = e.target.getBoundingClientRect();
        showMenu(mods.state.PALETTE.map(p => ({ label: p.label, fn: () => addElement(p) })),
            r.left, r.bottom + 4);
    });
}

/* ---------------------------------------------- selection operations */

function syncSelection() {
    canvasApi && canvasApi.select(ES.selection);
    inspector.render();
    renderElementList();
}

function copySelection() {
    if (!ES || !ES.selection.length) return;
    CLIP = normalizeSelection(ES.selection)
        .map(id => ES.find(id)).filter(Boolean)
        .map(el => JSON.parse(JSON.stringify(el)));
    toast(CLIP.length + " copied");
}

function pasteClip() {
    if (!ES || !CLIP.length) return;
    const newIds = [];
    ES.commit("paste", d => {
        const used = new Set(ES.allIds());
        for (const src of CLIP) {
            const copy = cloneWithFreshIds(src, used);
            copy.rect.x += 12; copy.rect.y += 12;
            d.elements.push(copy);
            newIds.push(copy.id);
        }
    });
    ES.selection = newIds;
    refreshAll();
}

// front/back within each element's OWN parent, Unity sibling-order style
function reorderSelection(where) {
    if (!ES || !ES.selection.length) return;
    const ids = normalizeSelection(ES.selection);
    ES.commit(where, d => {
        for (const id of ids) {
            const hit = mods.state.locate(d, id);
            if (!hit) continue;
            const [el] = hit.arr.splice(hit.index, 1);
            if (where === "front") hit.arr.push(el);
            else hit.arr.unshift(el);
        }
    });
    refreshAll();
}

function renameSelected() {
    if (!ES || ES.selection.length !== 1) return;
    const id = ES.selection[0];
    const next = prompt("New name:", id);
    if (next === null) return;
    const clean = next.trim().replace(/[^A-Za-z0-9_]/g, "");
    if (!clean || clean === id) return;
    let renamed = false;
    ES.commit("rename", d => {
        const taken = [];
        mods.state.walkTree(d.elements, el => taken.push(el.id));
        if (taken.indexOf(clean) >= 0) return;
        const hit = mods.state.locate(d, id);
        if (hit) { hit.arr[hit.index].id = clean; renamed = true; }
    });
    ES.selection = [renamed ? clean : id];
    refreshAll();
    if (!renamed && clean) toast("that name is taken", "err");
}

/* ------------------------------------------------- group / ungroup */

// Ctrl+G: wrap the selection in a new group at its bounding box; children
// keep their on-screen position (their rects become group-relative)
function groupSelection() {
    if (!ES) return;
    const ids = normalizeSelection(ES.selection);
    if (!ids.length) return;
    let groupId = null;
    ES.commit("group", d => {
        const picked = [];
        for (const id of ids) {
            const hit = mods.state.locate(d, id);
            if (!hit) continue;
            const off = mods.state.parentOffset(d, id);
            const [el] = hit.arr.splice(hit.index, 1);
            el.rect.x += off.x;                 // to absolute for the moment
            el.rect.y += off.y;
            picked.push(el);
        }
        if (!picked.length) return;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const el of picked) {
            x0 = Math.min(x0, el.rect.x); y0 = Math.min(y0, el.rect.y);
            x1 = Math.max(x1, el.rect.x + el.rect.w);
            y1 = Math.max(y1, el.rect.y + el.rect.h);
        }
        const used = new Set();
        mods.state.walkTree(d.elements, el => used.add(el.id));
        let name = "Group", n = 2;
        while (used.has(name)) name = "Group" + (n++);
        for (const el of picked) { el.rect.x -= x0; el.rect.y -= y0; }
        d.elements.push({
            type: "group", id: name,
            rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
            children: picked
        });
        groupId = name;
    });
    if (groupId) ES.selection = [groupId];
    refreshAll();
}

// dissolve a group: children step out into its parent, keeping position
function ungroupSelection() {
    if (!ES || ES.selection.length !== 1) return;
    const id = ES.selection[0];
    const def = ES.find(id);
    if (!def || def.type !== "group") return;
    let childIds = [];
    ES.commit("ungroup", d => {
        const hit = mods.state.locate(d, id);
        if (!hit) return;
        const g = hit.arr[hit.index];
        const kids = g.children || [];
        for (const k of kids) { k.rect.x += g.rect.x; k.rect.y += g.rect.y; }
        hit.arr.splice(hit.index, 1, ...kids);
        childIds = kids.map(k => k.id);
    });
    ES.selection = childIds;
    refreshAll();
}

function toggleVisibility(ids) {
    for (const id of ids) {
        if (hiddenIds.has(id)) hiddenIds.delete(id);
        else hiddenIds.add(id);
    }
    canvasApi && canvasApi.applyHidden([...hiddenIds]);
    renderElementList();
}

function elementMenu(ids) {
    const one = ids.length === 1;
    const oneGroup = one && (() => { const d = ES && ES.find(ids[0]); return d && d.type === "group"; })();
    const anyHidden = ids.some(id => hiddenIds.has(id));
    return [
        { label: "Rename F2", fn: renameSelected, disabled: !one },
        { label: "Duplicate Ctrl+D", fn: duplicateSelection, disabled: !ids.length },
        { label: "Copy Ctrl+C", fn: copySelection, disabled: !ids.length },
        { label: "Paste Ctrl+V", fn: pasteClip, disabled: !CLIP.length },
        "-",
        { label: "Group Ctrl+G", fn: groupSelection, disabled: !ids.length },
        { label: "Ungroup", fn: ungroupSelection, disabled: !oneGroup },
        "-",
        { label: "Bring to front", fn: () => reorderSelection("front"), disabled: !ids.length },
        { label: "Send to back", fn: () => reorderSelection("back"), disabled: !ids.length },
        { label: anyHidden ? "Show" : "Hide", fn: () => toggleVisibility(ids), disabled: !ids.length },
        "-",
        { label: "Delete Del", fn: deleteSelection, disabled: !ids.length }
    ];
}

/* --------------------------------------------------------- hierarchy */

/* The Unity hierarchy: a tree. Topmost-drawn first within each level, groups
 * fold with a twirl arrow, rows drag to reorder among siblings or INTO a
 * group (drop on the group row's middle band). */
function renderElementList() {
    const box = q$("#uie-el-list");
    if (!box || !ES) return;

    const rows = [];
    const emit = (defs, depth) => {
        for (let i = defs.length - 1; i >= 0; i--) {         // topmost first
            const el = defs[i];
            const isGroup = el.type === "group";
            const folded = collapsedIds.has(el.id);
            rows.push(`
        <div class="uie-el${ES.selection.indexOf(el.id) >= 0 ? " sel" : ""}${hiddenIds.has(el.id) ? " off" : ""}${isGroup ? " grp" : ""}"
             draggable="true" data-id="${esc(el.id)}" data-group="${isGroup ? 1 : ""}"
             style="padding-left:${8 + depth * 16}px">
            ${isGroup
                ? `<span class="uie-tw" data-tw="${esc(el.id)}">${folded ? "&#9656;" : "&#9662;"}</span>`
                : '<span class="uie-tw"></span>'}
            <span class="uie-eye" data-eye="${esc(el.id)}" title="show/hide in the editor">${hiddenIds.has(el.id) ? "&#9675;" : "&#9679;"}</span>
            <span class="uie-el-type">${esc(el.type)}</span>
            <span class="uie-el-id">${esc(el.id)}</span>
        </div>`);
            if (isGroup && !folded) emit(el.children || [], depth + 1);
        }
    };
    emit(ES.doc.elements, 0);
    box.innerHTML = rows.join("")
        || '<div class="muted small pad">Empty — the + button adds elements.</div>';

    for (const rowEl of box.querySelectorAll(".uie-el")) {
        const id = rowEl.dataset.id;
        const isGroup = rowEl.dataset.group === "1";
        rowEl.addEventListener("click", e => {
            if (e.target.dataset && (e.target.dataset.eye || e.target.dataset.tw)) return;
            if (e.shiftKey || e.ctrlKey) {
                const i = ES.selection.indexOf(id);
                if (i >= 0) ES.selection.splice(i, 1);
                else ES.selection.push(id);
            } else {
                ES.selection = [id];
            }
            syncSelection();
        });
        rowEl.addEventListener("contextmenu", e => {
            e.preventDefault();
            if (ES.selection.indexOf(id) < 0) { ES.selection = [id]; syncSelection(); }
            showMenu(elementMenu(ES.selection), e.clientX, e.clientY);
        });
        rowEl.addEventListener("dblclick", () => {
            if (ES.selection.indexOf(id) < 0) { ES.selection = [id]; syncSelection(); }
            renameSelected();
        });

        rowEl.addEventListener("dragstart", e => {
            e.dataTransfer.setData("text/plain", id);
            e.dataTransfer.effectAllowed = "move";
        });
        rowEl.addEventListener("dragover", e => {
            e.preventDefault();
            const r = rowEl.getBoundingClientRect();
            const t = (e.clientY - r.top) / r.height;
            rowEl.classList.remove("drop-above", "drop-below", "drop-into");
            // a group row's middle band means "make it a child"
            if (isGroup && t > 0.3 && t < 0.7) rowEl.classList.add("drop-into");
            else if (t < 0.5) rowEl.classList.add("drop-above");
            else rowEl.classList.add("drop-below");
        });
        rowEl.addEventListener("dragleave", () => {
            rowEl.classList.remove("drop-above", "drop-below", "drop-into");
        });
        rowEl.addEventListener("drop", e => {
            e.preventDefault();
            const into = rowEl.classList.contains("drop-into");
            const above = rowEl.classList.contains("drop-above");
            rowEl.classList.remove("drop-above", "drop-below", "drop-into");
            const dragId = e.dataTransfer.getData("text/plain");
            if (!dragId || dragId === id) return;
            moveInHierarchy(dragId, id, into, above);
        });
    }
    for (const eye of box.querySelectorAll("[data-eye]")) {
        eye.addEventListener("click", e => {
            e.stopPropagation();
            toggleVisibility([eye.dataset.eye]);
        });
    }
    for (const tw of box.querySelectorAll("[data-tw]")) {
        tw.addEventListener("click", e => {
            e.stopPropagation();
            const gid = tw.dataset.tw;
            if (collapsedIds.has(gid)) collapsedIds.delete(gid);
            else collapsedIds.add(gid);
            renderElementList();
        });
    }
}

/* One hierarchy drag: into a group, or next to a sibling -- across parents
 * too. The element keeps its place ON SCREEN whatever it reparents into
 * (relative rects are rewritten against the new parent's origin). */
function moveInHierarchy(dragId, targetId, into, above) {
    // never into your own subtree
    let anc = targetId;
    while (anc) {
        if (anc === dragId) return;
        const h = mods.state.locate(ES.doc, anc);
        anc = h && h.parent ? h.parent.id : null;
    }
    ES.commit("reparent", d => {
        const from = mods.state.locate(d, dragId);
        if (!from) return;
        const absOff = mods.state.parentOffset(d, dragId);
        const [el] = from.arr.splice(from.index, 1);
        el.rect.x += absOff.x;                       // absolute for the trip
        el.rect.y += absOff.y;
        if (into) {
            const g = mods.state.locate(d, targetId);
            if (!g) return;
            const group = g.arr[g.index];
            const gOff = mods.state.parentOffset(d, targetId);
            el.rect.x -= gOff.x + group.rect.x;
            el.rect.y -= gOff.y + group.rect.y;
            (group.children || (group.children = [])).push(el);
            collapsedIds.delete(targetId);
        } else {
            const t = mods.state.locate(d, targetId);
            if (!t) return;
            const tOff = mods.state.parentOffset(d, targetId);
            el.rect.x -= tOff.x;
            el.rect.y -= tOff.y;
            // displayed topmost-first: visually above = later in the array
            t.arr.splice(t.index + (above ? 1 : 0), 0, el);
        }
    });
    refreshAll();
}

function togglePreview() {
    ui.preview = !ui.preview;
    q$("#uie-t-preview").innerHTML = ui.preview ? "&#9632; Stop" : "&#9654; Play";
    if (canvasApi) canvasApi.setMode(ui.preview ? "preview" : "edit");
}

async function saveDoc() {
    if (!ES) return;
    let name = ES.savedName;
    if (!name) {
        name = ES.doc.name.replace(/[^A-Za-z0-9_\-]/g, "");
        if (!/^[A-Za-z]/.test(name)) name = "L" + name;
    }
    try {
        const res = await api.save(name, ES.doc);
        ES.savedName = res.name;
        ES.dirty = false;
        localStorage.removeItem("ff.uied.draft");
        updateDirty();
        toast("saved as " + res.name);
    } catch (e) {
        toast(e.message || "save failed", "err");
    }
}

/* ----------------------------------------------------------- shortcuts */

function onKey(e) {
    if (mode !== "editor" || !ES || ui.preview) return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
    const combo = e.ctrlKey || e.metaKey;
    const k = { key: e.key, ctrl: combo, shift: e.shiftKey };
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Delete", "Backspace", "Escape"].includes(e.key)
        || e.key === "F2"
        || (!combo && e.key.length === 1 && ["q", "w", "e", "r"].includes(e.key.toLowerCase()))
        || (combo && ["z", "y", "d", "s", "a", "c", "v", "g"].includes(e.key.toLowerCase()))) {
        e.preventDefault();
        handleShortcut(k);
    }
}

function handleShortcut(k) {
    if (!ES || ui.preview) return;
    const key = k.key;
    if (k.ctrl) {
        const c = key.toLowerCase();
        if (c === "z") { if (ES.undo()) refreshAll(); return; }
        if (c === "y") { if (ES.redo()) refreshAll(); return; }
        if (c === "d") { duplicateSelection(); return; }
        if (c === "s") { saveDoc(); return; }
        if (c === "c") { copySelection(); return; }
        if (c === "v") { pasteClip(); return; }
        if (c === "g") { groupSelection(); return; }
        if (c === "a") {
            ES.selection = ES.allIds();
            syncSelection();
            return;
        }
    }
    if (key === "F2") { renameSelected(); return; }
    if (!k.ctrl && typeof key === "string" && key.length === 1) {
        const t = { q: "select", w: "move", e: "rotate", r: "scale" }[key.toLowerCase()];
        if (t) { setTool(t); return; }
    }
    if (key === "Escape") {
        ES.selection = [];
        canvasApi && canvasApi.select([]);
        inspector.render(); renderElementList();
        return;
    }
    if (key === "Delete" || key === "Backspace") { deleteSelection(); return; }
    const step = k.shift ? (ui.grid.step || 8) : 1;
    const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0;
    const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0;
    if ((dx || dy) && ES.selection.length) {
        const ids = normalizeSelection(ES.selection);
        ES.commit("nudge", d => {
            for (const id of ids) {
                const hit = mods.state.locate(d, id);
                if (hit) {
                    hit.arr[hit.index].rect.x += dx;
                    hit.arr[hit.index].rect.y += dy;
                }
            }
        });
        refreshAll();
    }
}

function duplicateSelection() {
    if (!ES || !ES.selection.length) return;
    const ids = normalizeSelection(ES.selection);
    const newIds = [];
    ES.commit("duplicate", d => {
        const used = new Set(ES.allIds());
        for (const id of ids) {
            const hit = mods.state.locate(d, id);
            if (!hit) continue;
            const copy = cloneWithFreshIds(hit.arr[hit.index], used);
            copy.rect.x += 12; copy.rect.y += 12;
            hit.arr.push(copy);          // a sibling, on top of its own level
            newIds.push(copy.id);
        }
    });
    ES.selection = newIds;
    refreshAll();
}

function deleteSelection() {
    if (!ES || !ES.selection.length) return;
    const ids = normalizeSelection(ES.selection);
    ES.commit("delete", d => {
        for (const id of ids) {
            const hit = mods.state.locate(d, id);
            if (hit) hit.arr.splice(hit.index, 1);
        }
    });
    ES.selection = [];
    refreshAll();
}

/* -------------------------------------------- screens open as editable */

/* No read-only anywhere: opening a client screen renders it with its own
 * code in an offscreen canvas, derives everything it drew into a document,
 * and lands straight in the editor. `paths` is a list of candidate modules
 * (a world screen names every module it has); the first one that yields
 * elements wins, and the errors of the ones that did not are collected so a
 * screen that truly needs the game world says so instead of opening empty. */
async function openScreenEditor(paths, screenName) {
    teardownEditor();
    mode = "converting";
    const name = screenName || paths[0].split("/").pop().replace(/\.js$/, "");
    ROOT.innerHTML = `
        <div class="panelbox">
            <div class="muted pad" id="uie-conv-status">Building ${esc(name)}…</div>
            <div style="position:absolute; left:-10000px; top:0; width:1040px; height:800px; overflow:hidden">
                <div class="uie-canvas-wrap" id="uie-canvas-wrap" style="width:1040px; height:790px">
                    <div class="uie-canvas-scale" id="uie-canvas-scale"></div>
                </div>
            </div>
        </div>`;
    const problems = [];
    try {
        canvasApi = await bootCanvas({});
        if (mode !== "converting") return;
        for (const path of paths) {
            const status = q$("#uie-conv-status");
            if (status) status.textContent = "Building " + path + "…";
            try {
                const res = await canvasApi.viewModule(path);
                if (mode !== "converting") return;
                if (res && res.error) problems.push(res.error);
                const doc = canvasApi.getDerivedDoc(name);
                if (doc && doc.elements.length) {
                    openEditor(doc, null);
                    return;
                }
            } catch (e) {
                problems.push(path.split("/").pop() + ": " + (e && e.message || e));
            }
        }
        toast(problems.length
            ? "nothing standalone to edit — " + problems[0]
            : "this screen drew nothing standalone", "err");
        showList();
    } catch (e) {
        toast("could not open the screen: " + (e && e.message || e), "err");
        showList();
    }
}

// a baked in-game screen: fetch the shipped document, open it for editing
async function openBaked(slug) {
    try {
        const r = await fetch("/uieditor/screens/" + encodeURIComponent(slug) + ".json?v=" + V);
        if (!r.ok) throw new Error("HTTP " + r.status);
        const doc = await r.json();
        if (doc.format !== "ff-ui-layout" || !Array.isArray(doc.elements))
            throw new Error("not a layout document");
        openEditor(doc, null);
    } catch (e) {
        toast("could not open the baked screen: " + (e && e.message || e), "err");
    }
}

