import { esc, fmtAgo, toast, modal, closeModal, api } from "./env.js";

const V = new URL(import.meta.url).searchParams.get("v") || "0";
const q$ = (sel, root) => (root || document).querySelector(sel);

let ROOT = null;
let panelsMod = null;
let session = null;

function injectCss() {
    if (q$("#mped-css")) return;
    const link = document.createElement("link");
    link.id = "mped-css";
    link.rel = "stylesheet";
    link.href = "/mapeditor/editor.css?v=" + V;
    document.head.appendChild(link);
}

export async function mountMapEditor(rootEl) {
    ROOT = rootEl;
    injectCss();
    panelsMod = await import("./panels.js?v=" + V);
    let last = null;
    try { last = JSON.parse(localStorage.getItem("mped.lastDong") || "null"); } catch (e) { last = null; }
    await openEditor(last && last.x >= 0 ? last.x : 12, last && last.y >= 0 ? last.y : 3);
    return {
        destroy() {
            teardown();
            closeModal();
            if (ROOT === rootEl) ROOT = null;
        }
    };
}

function pad2(n) { return n < 10 ? "0" + n : "" + n; }
function prefixOf(x, y) { return "Map_" + pad2(x) + "_" + pad2(y); }

async function bundleSet() {
    try {
        const r = await fetch("/game/bundleManifest.json", { cache: "no-cache" });
        const m = await r.json();
        const set = {};
        const list = Array.isArray(m) ? m : (m.bundles || Object.keys(m));
        for (const e of list) {
            const name = typeof e === "string" ? e : (e.name || e.file || "");
            const mm = /^Map_(\d{2})_(\d{2})\.unity3d$/i.exec(name);
            if (mm) set[prefixOf(parseInt(mm[1], 10), parseInt(mm[2], 10))] = true;
        }
        if (!Object.keys(set).length) for (const k in m) { const mm = /^Map_(\d{2})_(\d{2})/i.exec(k); if (mm) set[prefixOf(parseInt(mm[1], 10), parseInt(mm[2], 10))] = true; }
        return set;
    } catch (e) { return null; }
}

async function showList() {
    teardown();
    const main = ROOT;
    main.innerHTML = '<div class="mped-list"><div><h3 class="ff-label">Pick a dong</h3><div class="mped-grid" id="mped-grid"></div><p style="font-size:11px;margin-top:6px;color:#8fc8d8">Yellow border = has an overlay. Click a cell to open it in the editor.</p></div><div class="mped-side"><h3>Overlays</h3><div class="mped-rows" id="mped-rows">Loading...</div><h3 style="margin-top:14px">Server</h3><div id="mped-status">Loading...</div></div></div>';
    const [have, ov, status] = await Promise.all([bundleSet(), api.overlays().catch(e => ({ dongs: [], error: e.message })), api.status().catch(() => null)]);
    if (!ROOT) return;
    const has = {};
    for (const d of ov.dongs || []) has[d] = true;
    const grid = q$("#mped-grid");
    grid.innerHTML = "";
    for (let y = 15; y >= 0; y--)
        for (let x = 0; x < 16; x++) {
            const p = prefixOf(x, y);
            const cell = document.createElement("div");
            const exists = !have || have[p];
            cell.className = "mped-cell" + (exists ? " has" : " empty") + (has[p] ? " ovl" : "");
            cell.textContent = x + "," + y;
            cell.title = p;
            if (exists) cell.addEventListener("click", () => openEditor(x, y));
            grid.appendChild(cell);
        }
    const rows = q$("#mped-rows");
    rows.innerHTML = "";
    if (ov.error) rows.innerHTML = '<div class="mped-row">' + esc(ov.error) + "</div>";
    else if (!(ov.dongs || []).length) rows.innerHTML = '<div class="mped-row">No overlays saved yet.</div>';
    for (const d of ov.dongs || []) {
        const m = /^Map_(\d{2})_(\d{2})$/.exec(d);
        const row = document.createElement("div");
        row.className = "mped-row";
        row.innerHTML = "<b>" + esc(d) + '</b><span class="spacer"></span><button class="mped-btn small" data-open>Open</button><button class="mped-btn small danger" data-del>Delete</button>';
        q$("[data-open]", row).addEventListener("click", () => openEditor(parseInt(m[1], 10), parseInt(m[2], 10)));
        q$("[data-del]", row).addEventListener("click", async () => {
            if (!confirm("Delete the overlay for " + d + "? The dong goes back to vanilla.")) return;
            try { await api.deleteOverlay(d); toast("Deleted " + d); showList(); } catch (e) { toast(e.message, "err"); }
        });
        rows.appendChild(row);
    }
    const st = q$("#mped-status");
    if (!status) st.textContent = "Status unavailable.";
    else st.innerHTML = '<div class="mped-row"><span>Maps folder: ' + esc(status.mapsDir) + "</span></div>" +
        '<div class="mped-row"><span>Server tdata: ' + esc(status.tdataDir) + "</span></div>" +
        '<div class="mped-row"><span>Bundle .txt twin: ' + esc(status.txtDir || "not configured") + "</span></div>" +
        '<div class="mped-row"><span>Game server exe: ' + (status.serverExe ? "found" : "not found") + '</span><span class="spacer"></span><button class="mped-btn small warn" id="mped-restart"' + (status.serverExe ? "" : " disabled") + ">Restart server</button></div>";
    const rb = q$("#mped-restart");
    if (rb) rb.addEventListener("click", async () => {
        if (!confirm("Restart winfusion.exe now? Everyone online gets disconnected.")) return;
        try { await api.restart(); toast("Server restart requested."); } catch (e) { toast(e.message, "err"); }
    });
}

function teardown() {
    if (session) { session.destroy(); session = null; }
    if (ROOT) ROOT.innerHTML = "";
}

function waitFor(fn, ms) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
            let v = null;
            try { v = fn(); } catch (e) { v = null; }
            if (v) return resolve(v);
            if (Date.now() - t0 > (ms || 180000)) return reject(new Error("timed out"));
            setTimeout(poll, 120);
        })();
    });
}

class Session {
    constructor(x, y) {
        this.x = x; this.y = y;
        this.prefix = prefixOf(x, y);
        try { localStorage.setItem("mped.lastDong", JSON.stringify({ x: x, y: y })); } catch (e) { }
        this.core = null;
        this.el = null;
        this.iframe = null;
        this.panels = null;
        this.dirty = false;
        this.editing = [];
        this.exportCollision = false;
        this.npcJson = null;
        this.beforeUnload = e => { if (this.dirty) { e.preventDefault(); e.returnValue = ""; } };
        this.keyForward = e => {
            if (!this.core) return;
            const t = e.target;
            if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
            if (e.key === "Control") this.core.ctrl = true;
            if (e.key === "Shift") this.core.shift = true;
            if (e.key === "Alt") this.core.alt = true;
            if (this.core.handleKey(e.code, e)) { e.preventDefault(); return; }
            this.relayKey(e);
        };
        this.keyUpForward = e => {
            if (!this.core) return;
            if (e.key === "Control") this.core.ctrl = false;
            if (e.key === "Shift") this.core.shift = false;
            if (e.key === "Alt") this.core.alt = false;
            const t = e.target;
            if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
            this.relayKey(e);
        };
        this.relayKey = e => {
            const w = this.win;
            if (!w || !w.KeyboardEvent) return;
            const ev = new w.KeyboardEvent(e.type, { code: e.code, key: e.key, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, repeat: e.repeat, bubbles: true, cancelable: true });
            ev.ffRelayed = true;
            w.dispatchEvent(ev);
        };
    }

    async open() {
        ROOT.innerHTML = "";
        const el = document.createElement("div");
        el.className = "mped-editor";
        el.innerHTML = '<div class="mped-top"><span class="title">MAP EDITOR <span id="mped-dong"></span> <span id="mped-loaded">[streaming...]</span></span><span id="mped-toolbar" style="display:flex;gap:4px;flex-wrap:wrap"></span><span class="status" id="mped-st"></span></div>' +
            '<div class="mped-body"><div class="mped-dock" id="mped-explorer"></div><div class="mped-canvas"><iframe id="mped-frame" allow="autoplay"></iframe><div class="mped-panels" id="mped-panels"></div><div class="mped-hint" id="mped-hint"></div><div class="mped-diag" id="mped-diag" style="display:none"></div></div><div class="mped-dock right" id="mped-palette"></div></div>';
        ROOT.appendChild(el);
        this.el = el;
        q$("#mped-dong", el).textContent = this.prefix;
        window.addEventListener("beforeunload", this.beforeUnload);
        window.addEventListener("keydown", this.keyForward);
        window.addEventListener("keyup", this.keyUpForward);
        this.iframe = q$("#mped-frame", el);
        this.iframe.src = "/game/client/index.html?editor=1&backend=mock&dong=" + this.x + "_" + this.y + "&v=" + Date.now();
        this.setStatus("booting client");
        try {
            const win = await waitFor(() => {
                const w = this.iframe && this.iframe.contentWindow;
                return w && w.document && w.document.body && w.document.body.dataset.editor === "1" && w.FFClient && w.FFClient.world ? w : null;
            });
            const doc = win.document;
            if (!win.__mapedBoot) {
                const s = doc.createElement("script");
                s.type = "module";
                s.src = "/mapeditor/core/core.js?v=" + V;
                doc.head.appendChild(s);
            }
            await waitFor(() => win.__mapedBoot);
            this.core = await win.__mapedBoot(this.host());
            this.win = win;
        } catch (e) {
            console.error(e);
            toast("The editor could not start: " + e.message, "err");
            return;
        }
        q$("#mped-loaded", this.el).textContent = "[LOADED]";
        this.panels = new panelsMod.Panels(this);
        this.panels.build();
        try { this.npcJson = await api.npcs(); this.core.npcs.load(this.npcJson); } catch (e) { toast("NPCs.json: " + e.message, "err"); }
    }

    host() {
        return {
            v: V,
            onStatus: t => this.setStatus(t),
            onDongFallback: d => { this.x = d.x; this.y = d.y; this.prefix = d.prefix; this.refreshTitle(); toast("That dong has no map bundle, opened " + d.prefix + " instead.", "err"); },
            onReady: s => { this.syncDong(s); if (this.panels) this.panels.refreshAll(); },
            onEditing: list => { this.editing = list || []; this.refreshTitle(); if (this.panels) this.panels.onEditing(list); },
            onState: () => { if (this.panels) this.panels.refreshToolbar(); },
            onSelection: sel => { if (this.panels) this.panels.onSelection(sel); },
            onTransform: () => { if (this.panels) this.panels.onTransform(); },
            onPropsChanged: () => { if (this.panels && this.panels.explorerTab !== "npcs") this.panels.refreshExplorer(); },
            onHover: h => { if (this.panels) this.panels.onHover(h); },
            onDirty: d => { this.dirty = !!d; this.refreshTitle(); },
            onSaveRequest: () => this.save(),
            onTogglePanel: name => { if (this.panels) this.panels.toggle(name); },
            onTerrain: st => { if (this.panels) this.panels.onTerrain(st); },
            onRegions: list => { if (this.panels) this.panels.onRegions(list); },
            onWater: list => { if (this.panels) this.panels.onWater(list); },
            onNpcSelect: info => { if (this.panels) this.panels.onNpcSelect(info); }
        };
    }

    focusFrame() { try { if (this.iframe && this.iframe.contentWindow) this.iframe.contentWindow.focus(); } catch (e) { } }

    setStatus(t) { const s = q$("#mped-st", this.el); if (s) s.textContent = t || ""; }

    syncDong(s) {
        if (!s || !s.dong || s.dong.prefix === this.prefix) return;
        this.x = s.dong.x; this.y = s.dong.y; this.prefix = s.dong.prefix;
        try { localStorage.setItem("mped.lastDong", JSON.stringify({ x: this.x, y: this.y })); } catch (e) { }
        this.refreshTitle();
        const l = q$("#mped-loaded", this.el);
        if (l) l.textContent = "[LOADED]";
    }

    refreshTitle() {
        const d = q$("#mped-dong", this.el);
        if (!d) return;
        const others = (this.editing || []).filter(e => e.dirty && e.prefix !== this.prefix).length;
        d.innerHTML = esc(this.prefix) + (this.dirty ? ' <span class="mped-dirty">*</span>' : "") +
            (others ? ' <span class="mped-dirty">+' + others + "</span>" : "");
    }

    async save() {
        if (!this.core) return;
        this.setStatus("saving...");
        try {
            const docs = this.core.docsToSave();
            const names = [];
            let bytes = 0;
            let failed = 0;
            for (const d of docs) {
                try {
                    const doc = JSON.parse(d.json);
                    await api.saveOverlay(d.prefix, doc);
                    this.core.savedDoc(d.prefix, doc, d.json);
                    names.push(d.prefix);
                    bytes += d.json.length;
                } catch (e) { failed++; toast(d.prefix + ": " + e.message, "err"); }
            }
            this.core.saved();
            let extra = "";
            if (this.core.npcs.dirty) {
                try { await api.saveNpcs(this.core.npcs.exportJson()); this.core.npcs.dirty = false; extra += " +NPCs.json"; }
                catch (e) { toast("NPCs.json: " + e.message, "err"); }
            }
            if (this.exportCollision) {
                try { await api.saveCollision(this.prefix, this.core.collision.exportServer()); extra += " +collision"; }
                catch (e) { toast("collision: " + e.message, "err"); }
            }
            if (names.length) toast("Saved " + names.join(", ") + extra + " (" + Math.round(bytes / 1024) + " KB)");
            else if (!failed) toast("Nothing to save.");
            this.setStatus(failed ? "saved with errors" : "saved " + new Date().toLocaleTimeString());
        } catch (e) {
            toast("Save failed: " + e.message, "err");
            this.setStatus("save failed");
        }
    }

    async goTo(x, y) {
        if (!this.core || (x === this.x && y === this.y)) return;
        if (!this.core.dongExists(x, y)) { toast("There is no map bundle for " + prefixOf(x, y) + ".", "err"); return; }
        this.x = x; this.y = y;
        this.prefix = prefixOf(x, y);
        try { localStorage.setItem("mped.lastDong", JSON.stringify({ x: x, y: y })); } catch (e) { }
        this.refreshTitle();
        q$("#mped-loaded", this.el).textContent = "[streaming...]";
        const ok = await this.core.switchDong(x, y);
        q$("#mped-loaded", this.el).textContent = "[LOADED]";
        if (!ok) { this.x = this.core.dong.x; this.y = this.core.dong.y; this.prefix = this.core.prefix; this.refreshTitle(); }
        if (this.panels) { this.panels.npcInfo = null; this.panels.refreshAll(); }
    }

    async reload() {
        if (this.core && this.core.session && this.core.session.dirty && !confirm("Unsaved changes in " + this.prefix + " will be lost. Reload?")) return;
        this.setStatus("reloading");
        await this.core.reloadDong();
        if (this.panels) this.panels.refreshAll();
        this.setStatus("reloaded");
    }

    close() {
        if (this.dirty && !confirm("Unsaved changes will be lost. Close the editor?")) return;
        location.href = "/admin";
    }

    destroy() {
        window.removeEventListener("beforeunload", this.beforeUnload);
        window.removeEventListener("keydown", this.keyForward);
        window.removeEventListener("keyup", this.keyUpForward);
        if (this.panels) this.panels.destroy();
        if (this.core) { try { this.core.destroy(); } catch (e) { } }
        if (this.iframe) this.iframe.src = "about:blank";
        if (this.el) this.el.remove();
        this.core = null;
    }
}

async function openEditor(x, y) {
    teardown();
    session = new Session(x, y);
    await session.open();
}

export { openEditor, showList, V };
