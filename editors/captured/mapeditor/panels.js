import { esc, toast, api, modal, closeModal } from "./env.js";
import { installDropZone, importDropped, groupDrop, matchTexture } from "../shared/dropfiles.js";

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

function btn(label, fn, cls) { return h("button", { class: "mped-btn" + (cls ? " " + cls : ""), text: label, onclick: fn }); }
function num(v) { return (Math.round(v * 1000) / 1000).toString(); }

function slider(label, min, max, step, value, fn, fmt) {
    const val = h("input", { type: "number", class: "mped-input num", style: "width:60px", min: min, max: max, step: step, value: num(value) });
    const inp = h("input", { type: "range", min: min, max: max, step: step, value: value });
    inp.addEventListener("input", () => { const v = parseFloat(inp.value); val.value = num(v); fn(v); });
    const commit = () => { let v = parseFloat(val.value); if (isNaN(v)) return; v = Math.max(min, Math.min(max, v)); inp.value = v; val.value = num(v); fn(v); };
    val.addEventListener("change", commit);
    val.addEventListener("keydown", e => { if (e.key === "Enter") { commit(); val.blur(); } });
    const row = h("div", { class: "mped-frow" }, [h("label", { text: label }), inp, val]);
    row.setValue = v => { inp.value = v; val.value = num(v); };
    return row;
}

function colorRow(label, rgb, fn) {
    const sw = h("span", { class: "mped-sw" });
    const paint = () => { sw.style.background = "rgb(" + rgb.map(c => Math.round(Math.max(0, Math.min(1, c)) * 255)).join(",") + ")"; };
    paint();
    const box = h("div", { style: "margin:2px 0 6px" }, [h("div", { class: "mped-frow" }, [h("label", { text: label }), sw])]);
    ["R", "G", "B"].forEach((n, i) => box.appendChild(slider(n, 0, 1, 0.01, rgb[i], v => { rgb[i] = v; paint(); fn(rgb); })));
    return box;
}

export class Panels {
    constructor(session) {
        this.s = session;
        this.core = session.core;
        this.el = session.el;
        this.open = { explorer: true, palette: true, maps: false, config: false, env: false, regions: false, water: false, brush: false, diag: false, npc: false };
        this.explorerTab = "all";
        this.paletteTab = "dong";
        this.palettePage = 0;
        this.paletteSearch = "";
        this.explorerSearch = "";
        this.sightRange = 120; this.sightCone = 60;
        this.panelEls = {};
        this.selection = [];
        this.npcInfo = null;
        this.dragPanel = null;
        this._diagTimer = 0;
    }

    q(sel) { return this.el.querySelector(sel); }

    build() {
        this.buildToolbar();
        this.buildExplorer();
        this.buildPalette();
        this.refreshAll();
        this.q("#mped-hint").textContent = "LMB select (Shift piece, Ctrl toggle) | RMB look | WASD/QE fly, Shift fast | F frame | R/G mode | X space | Del | Ctrl+Z/Y | Ctrl+C clone | Ctrl+S save | Alt drag nudge";
        this._diagTimer = setInterval(() => this.refreshDiag(), 500);
    }

    destroy() { clearInterval(this._diagTimer); }

    buildNav() {
        const s = this.s;
        const top = this.q(".mped-top");
        const old = this.q("#mped-nav");
        if (old) old.remove();
        const nav = h("span", { id: "mped-nav", style: "display:flex;gap:3px;align-items:center;margin-right:8px" });
        const xi = h("input", { class: "mped-input num", style: "width:34px;text-align:center", value: s.x });
        const yi = h("input", { class: "mped-input num", style: "width:34px;text-align:center", value: s.y });
        const go = () => s.goTo(Math.max(0, Math.min(15, parseInt(xi.value, 10) || 0)), Math.max(0, Math.min(15, parseInt(yi.value, 10) || 0)));
        for (const i of [xi, yi]) i.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
        const sel = h("select", { class: "mped-input", style: "width:auto" });
        sel.appendChild(h("option", { value: "", text: "overlays..." }));
        api.overlays().then(ov => {
            this.overlayDongs = ov.dongs || [];
            for (const d of this.overlayDongs) sel.appendChild(h("option", { value: d, text: d }));
            if (this.open.maps) this.renderPanel("maps");
        }).catch(() => {});
        sel.addEventListener("change", () => { const m = /^Map_(d{2})_(d{2})$/.exec(sel.value); sel.value = ""; if (m) s.goTo(parseInt(m[1], 10), parseInt(m[2], 10)); });
        nav.append(btn("<", () => s.goTo(Math.max(0, s.x - 1), s.y), "small"), xi, btn(">", () => s.goTo(Math.min(15, s.x + 1), s.y), "small"),
            btn("<", () => s.goTo(s.x, Math.max(0, s.y - 1)), "small"), yi, btn(">", () => s.goTo(s.x, Math.min(15, s.y + 1)), "small"),
            btn("Go", go, "small"), btn("Grid", () => this.toggle("maps"), "small"), sel);
        top.insertBefore(nav, this.q("#mped-toolbar"));
        this.navX = xi; this.navY = yi;
    }

    buildToolbar() {
        this.buildNav();
        const tb = this.q("#mped-toolbar");
        tb.innerHTML = "";
        const c = this.core;
        const add = (label, fn, key) => { const b = btn(label, () => { fn(); this.s.focusFrame(); }); b.dataset.key = key || ""; tb.appendChild(b); return b; };
        this.tbButtons = {
            explorer: add("Explorer", () => this.toggle("explorer")),
            palette: add("Palette", () => this.toggle("palette")),
            npcs: add("NPCs", () => { c.npcs.setActive(!c.npcs.active); this.open.npc = c.npcs.active; this.renderPanels(); this.refreshExplorer(); }),
            maps: add("Maps", () => this.toggle("maps")),
            config: add("Config", () => this.toggle("config")),
            mode: add("Mode: Move", () => c.setMode(c.mode === "move" ? "rotate" : c.mode === "rotate" ? "scale" : "move")),
            space: add("Global", () => c.setLocal(!c.local)),
            terrain: add("Terrain", () => { const on = c.tool !== "terrain"; c.setTool(on ? "terrain" : "props"); this.open.brush = on; this.renderPanels(); }),
            collision: add("Collision", () => c.collision.toggle()),
            hide: add("Hide Props", () => c.setPropsHidden(!c.propsHidden)),
            shadows: add("Shadows", () => c.setShadows(!c.shadowsOn)),
            sky: add("Sky", () => c.setSky(!c.skyOn)),
            env: add("Env", () => this.toggle("env")),
            regions: add("Regions", () => { this.toggle("regions"); c.regions.setPanelOpen(this.open.regions); }),
            water: add("Water", () => this.toggle("water")),
            test: add("Test", () => c.setTestPlay(!c.testPlay)),
            resetcam: add("Reset Cam", () => c.resetCamera()),
            clone: add("Clone", () => c.edit.cloneSelected()),
            del: add("Delete", () => c.edit.deleteSelected()),
            save: add("Save", () => this.s.save()),
            diag: add("Diag", () => this.toggle("diag")),
            close: add("Close", () => this.s.close(), "danger")
        };
        this.tbButtons.close.classList.add("danger");
        this.refreshToolbar();
    }

    refreshToolbar() {
        const c = this.core, b = this.tbButtons;
        if (!b) return;
        const on = (el, v) => el.classList.toggle("on", !!v);
        on(b.explorer, this.open.explorer); on(b.palette, this.open.palette); on(b.maps, this.open.maps); on(b.config, this.open.config);
        on(b.env, this.open.env); on(b.regions, this.open.regions); on(b.water, this.open.water); on(b.diag, this.open.diag);
        on(b.npcs, c.npcs.active); on(b.terrain, c.tool === "terrain"); on(b.collision, c.collision.on);
        on(b.shadows, c.shadowsOn); on(b.sky, c.skyOn); on(b.test, c.testPlay); on(b.hide, c.propsHidden);
        b.mode.textContent = "Mode: " + (c.mode === "move" ? "Move" : c.mode === "rotate" ? "Rotate" : "Scale");
        b.space.textContent = c.local ? "Local" : "Global";
        b.hide.textContent = c.propsHidden ? "Show Props" : "Hide Props";
        b.test.textContent = c.testPlay ? "Test [x]" : "Test";
        const has = c.edit.selection.length > 0 || (c.npcs.active && c.npcs.selected) || c.edit.regionTarget() >= 0 || c.edit.waterTarget() >= 0;
        b.clone.disabled = !has; b.del.disabled = !has;
        this.q("#mped-explorer").classList.toggle("hidden", !this.open.explorer);
        this.q("#mped-palette").classList.toggle("hidden", !this.open.palette);
        const d = this.q("#mped-diag"); if (d) d.style.display = this.open.diag ? "block" : "none";
    }

    toggle(name) {
        this.open[name] = !this.open[name];
        if (name === "regions") this.core.regions.setPanelOpen(this.open.regions);
        if (name === "water") this.core.water.setPanelOpen(this.open.water);
        this.refreshToolbar();
        this.renderPanels();
    }

    refreshAll() {
        if (this.navX) { this.navX.value = this.s.x; this.navY.value = this.s.y; }
        this.refreshToolbar();
        this.refreshExplorer();
        this.refreshPalette();
        this.renderPanels();
    }

    buildExplorer() {
        const dock = this.q("#mped-explorer");
        dock.innerHTML = "";
        const head = h("h4", {}, [h("span", { text: "PROPS" }), h("span", { class: "spacer" }), btn("Refresh", () => { this.core.edit.meshCache = null; this.refreshExplorer(); }, "small")]);
        this.explorerCount = head.firstChild;
        const tabs = h("div", { class: "mped-tabs" });
        for (const t of [["all", "All"], ["props", "Props"], ["fx", "FX"], ["sight", "Sight"], ["npcs", "NPCs"]])
            tabs.appendChild(h("span", { class: "mped-tab", "data-tab": t[0], text: t[1], onclick: () => { this.explorerTab = t[0]; this.refreshExplorer(); } }));
        const inp = h("input", { class: "mped-input", placeholder: "search" });
        inp.addEventListener("input", () => { this.explorerSearch = inp.value.toLowerCase(); this.refreshExplorer(); });
        const search = h("div", { class: "mped-search" }, [inp, btn("Clear", () => { inp.value = ""; this.explorerSearch = ""; this.refreshExplorer(); }, "small")]);
        this.explorerExtra = h("div");
        this.explorerList = h("div", { class: "mped-scroll" });
        dock.append(head, tabs, search, this.explorerExtra, this.explorerList);
    }

    refreshExplorer() {
        const c = this.core;
        if (!this.explorerList) return;
        for (const t of this.q("#mped-explorer").querySelectorAll(".mped-tab")) t.classList.toggle("on", t.dataset.tab === this.explorerTab);
        this.explorerExtra.innerHTML = "";
        const list = this.explorerList;
        list.innerHTML = "";
        if (this.explorerTab === "npcs") {
            this.explorerExtra.appendChild(h("div", { class: "mped-frow" }, [
                h("label", { text: "show misc" }),
                (() => { const cb = h("input", { type: "checkbox" }); cb.checked = c.npcs.showMisc; cb.addEventListener("change", () => { c.npcs.showMisc = cb.checked; this.refreshExplorer(); }); return cb; })(),
                btn(c.npcs.active ? "Despawn" : "Spawn NPCs", () => { c.npcs.setActive(!c.npcs.active); this.refreshAll(); }, "small")
            ]));
            const rows = c.npcs.list().filter(n => !this.explorerSearch || (n.name + " " + n.id).toLowerCase().indexOf(this.explorerSearch) >= 0);
            this.explorerCount.textContent = "NPCS (" + rows.length + ")";
            for (const n of rows) {
                const it = h("div", { class: "mped-item" + (n.selected ? " sel" : "") + (n.show ? "" : " dimmed"), html: "#" + n.id + " " + esc(n.name) + '<span class="dim">' + esc(String(n.type)) + (n.show ? "" : " hidden") + "</span>" });
                it.addEventListener("click", () => { if (!c.npcs.active) c.npcs.setActive(true); c.npcs.select(n.key); this.refreshExplorer(); });
                it.addEventListener("dblclick", () => c.npcs.flyTo(n.key));
                list.appendChild(it);
            }
            return;
        }
        let rows = c.edit.listProps(this.explorerTab === "props" ? "props" : this.explorerTab === "fx" ? "fx" : "all");
        if (this.explorerTab === "sight") {
            this.explorerExtra.appendChild(slider("Range", 5, 400, 1, this.sightRange, v => { this.sightRange = v; this.refreshExplorer(); }));
            this.explorerExtra.appendChild(slider("Cone", 10, 100, 1, this.sightCone, v => { this.sightCone = v; this.refreshExplorer(); }));
            rows = c.edit.sightFilter(rows, this.sightRange, this.sightCone);
        }
        if (this.explorerSearch) rows = rows.filter(r => (r.name + " " + r.id).toLowerCase().indexOf(this.explorerSearch) >= 0);
        this.explorerCount.textContent = "PROPS (" + rows.length + ")";
        this.explorerExtra.appendChild(h("div", { class: "mped-brow", style: "padding:0 6px" }, [btn("Select listed (" + rows.length + ")", () => c.edit.select(rows.map(r => r.id)), "small")]));
        const sel = new Set(c.edit.selection);
        const frag = document.createDocumentFragment();
        for (const r of rows.slice(0, 1200)) {
            const it = h("div", { class: "mped-item" + (sel.has(r.id) ? " sel" : ""), "data-id": r.id, html: (r.fx ? '<span class="fx">[FX]</span>' : "") + esc(r.name) + '<span class="dim">' + esc(r.id) + "</span>" });
            it.addEventListener("click", e => { if (e.ctrlKey) c.edit.toggleSelect(r.id); else c.edit.select([r.id]); });
            it.addEventListener("dblclick", () => c.flyTo(r.x, r.y, r.z, 14));
            frag.appendChild(it);
        }
        list.appendChild(frag);
    }

    buildPalette() {
        const dock = this.q("#mped-palette");
        dock.innerHTML = "";
        const head = h("h4", {}, [h("span", { text: "PALETTE" }), h("span", { class: "spacer" }), h("span", { class: "dim", style: "font-size:10px", text: "drag into the view" })]);
        const tabs = h("div", { class: "mped-tabs" });
        for (const t of [["dong", "This dong"], ["all", "All props"], ["fx", "FX"], ["custom", "Custom"], ["textures", "Textures"]])
            tabs.appendChild(h("span", { class: "mped-tab", "data-tab": t[0], text: t[1], onclick: () => { this.paletteTab = t[0]; this.palettePage = 0; this.refreshPalette(); } }));
        const inp = h("input", { class: "mped-input", placeholder: "search" });
        inp.addEventListener("input", () => { this.paletteSearch = inp.value.toLowerCase(); this.palettePage = 0; this.refreshPalette(); });
        const search = h("div", { class: "mped-search" }, [inp, btn("Clear", () => { inp.value = ""; this.paletteSearch = ""; this.refreshPalette(); }, "small")]);
        this.paletteGrid = h("div", { class: "mped-pal" });
        this.palettePager = h("div", { class: "mped-pager" });
        this.paletteTip = h("div", { style: "padding:4px 8px;font-size:11px;color:#8fc8d8;min-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" });
        dock.append(head, tabs, search, h("div", { class: "mped-scroll" }, [this.paletteGrid]), this.palettePager, this.paletteTip);
        const mark = on => document.body.classList.toggle("mped-dropping", on);
        installDropZone(document.body, files => this.importFiles(files), mark);
        const fdoc = this.s.iframe && this.s.iframe.contentDocument;
        if (fdoc && fdoc.body) installDropZone(fdoc.body, files => this.importFiles(files), mark);
    }

    async importFiles(files, scale) {
        const added = await importDropped(this.core.custom, files, scale || 1, toast);
        if (!added.length) return;
        this.paletteTab = "custom";
        this.palettePage = 0;
        this.refreshPalette();
    }

    async refreshPalette() {
        const c = this.core;
        if (!this.paletteGrid) return;
        for (const t of this.q("#mped-palette").querySelectorAll(".mped-tab")) t.classList.toggle("on", t.dataset.tab === this.paletteTab);
        let items;
        if (this.paletteTab === "dong") items = c.palette.dongList();
        else if (this.paletteTab === "custom") items = c.custom.list();
        else if (this.paletteTab === "textures") { this.renderTextures(); return; }
        else {
            const cat = await c.palette.catalog();
            items = cat.filter(e => this.paletteTab === "fx" ? e.fx : !e.fx);
        }
        if (this.paletteSearch) items = items.filter(i => (i.label + " " + (i.asset || "")).toLowerCase().indexOf(this.paletteSearch) >= 0);
        const per = 24;
        const pages = Math.max(1, Math.ceil(items.length / per));
        if (this.palettePage >= pages) this.palettePage = pages - 1;
        const page = items.slice(this.palettePage * per, this.palettePage * per + per);
        this.paletteGrid.innerHTML = "";
        c.thumbs.cancelAll();
        if (this.paletteTab === "custom") {
            const addSlot = h("div", { class: "mped-slot", style: "cursor:pointer;justify-content:center;font-size:12px;color:#9fe6ff" }, [h("span", { text: "+ Add Prop" })]);
            addSlot.addEventListener("click", () => this.addPropDialog());
            this.paletteGrid.appendChild(addSlot);
            this.paletteTip.textContent = items.length ? "Drop .fbx files or a folder here to add props; a matching image becomes the texture." : "Drop .fbx files (or a folder with the texture) here, or click + Add Prop.";
        }
        for (const it of page) {
            const img = h("img", { style: "width:100%;height:60%;object-fit:contain;opacity:0.25" });
            const slot = h("div", { class: "mped-slot", draggable: "true" }, [it.fx ? h("span", { class: "badge", text: "FX" }) : null, img, h("span", { class: "lbl", text: it.label })]);
            if (img) c.thumbs.request(it).then(url => { if (url && slot.isConnected) { img.src = url; img.style.opacity = "1"; } });
            slot.title = it.asset || it.id;
            slot.addEventListener("dragstart", e => { c.palette.beginDrag(it); e.dataTransfer.setData("text/plain", it.id); e.dataTransfer.effectAllowed = "copy"; });
            slot.addEventListener("dragend", () => { c.palette.dragItem = null; c.palette.hideGhost(); });
            slot.addEventListener("mouseenter", () => { this.paletteTip.textContent = it.asset || it.id; });
            if (it.custom) slot.addEventListener("click", () => this.customEditDialog(it.custom));
            slot.addEventListener("dblclick", () => { const cam = c.gameCam(); const d = c.gizmo.viewDir(); const g = c.terrain.groundAt(cam.x + d.x * 12, cam.z + d.z * 12); c.palette.placeAt(it, { x: cam.x + d.x * 12, y: g === null ? cam.y - 2 : g, z: cam.z + d.z * 12 }); });
            this.paletteGrid.appendChild(slot);
        }
        this.palettePager.innerHTML = "";
        this.palettePager.append(btn("<", () => { this.palettePage = Math.max(0, this.palettePage - 1); this.refreshPalette(); }, "small"),
            h("span", { text: "Page " + (this.palettePage + 1) + "/" + pages + " (" + items.length + ")" }),
            btn(">", () => { this.palettePage = Math.min(pages - 1, this.palettePage + 1); this.refreshPalette(); }, "small"));
    }

    renderTextures() {
        const c = this.core;
        this.paletteGrid.innerHTML = "";
        this.palettePager.innerHTML = "";
        const up = h("div", { class: "mped-slot", style: "cursor:pointer;justify-content:center;font-size:12px;color:#9fe6ff" }, [h("span", { text: "+ Upload" })]);
        const file = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp", multiple: "multiple", style: "display:none" });
        file.addEventListener("change", async () => {
            for (const f of file.files) { try { await c.custom.uploadTexture(f); } catch (e) { toast(f.name + ": " + e.message, "err"); } }
            file.value = "";
            this.refreshPalette();
        });
        up.addEventListener("click", () => file.click());
        this.paletteGrid.append(up, file);
        const list = c.custom.textureList().filter(t => !this.paletteSearch || t.name.toLowerCase().indexOf(this.paletteSearch) >= 0);
        for (const t of list) {
            const slot = h("div", { class: "mped-slot", style: "cursor:pointer" }, [h("img", { src: c.custom.textureUrl(t.name), style: "width:100%;height:60%;object-fit:contain" }), h("span", { class: "lbl", text: t.name })]);
            slot.title = t.name + " (" + Math.round(t.bytes / 1024) + " KB)";
            slot.addEventListener("click", () => this.textureMenu(t.name));
            this.paletteGrid.appendChild(slot);
        }
        this.paletteTip.textContent = list.length ? "Click a texture to apply it to the selected prop or delete it." : "Upload textures to use on custom props and world props.";
    }

    textureMenu(name) {
        const c = this.core;
        const sel = this.selection;
        const mats = sel.length ? c.materialInfo(sel[0].id) : [];
        const box = modal('<h3>' + esc(name) + '</h3><img src="' + esc(c.custom.textureUrl(name)) + '" style="max-width:256px;max-height:256px;display:block;margin:0 auto 8px;border:1px solid #2a7a92"><div id="mped-tx-rows"></div><div class="actions"><button class="mped-btn danger" id="mped-tx-del">Delete texture</button><button class="mped-btn" id="mped-tx-close">Close</button></div>');
        const rows = box.querySelector("#mped-tx-rows");
        if (!mats.length) rows.appendChild(h("div", { style: "font-size:11px", text: "Select a prop in the world to apply this texture to one of its materials." }));
        for (const m of mats) rows.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: m.name || "(unnamed)" }), btn("Apply to " + sel[0].name, async () => { await c.edit.setOverride(sel[0].id, m.name, { texture: name }); closeModal(); this.renderSelected(); }, "small")]));
        box.querySelector("#mped-tx-close").addEventListener("click", closeModal);
        box.querySelector("#mped-tx-del").addEventListener("click", async () => { if (!confirm("Delete " + name + "?")) return; try { await c.custom.deleteTexture(name); closeModal(); this.refreshPalette(); } catch (e) { toast(e.message, "err"); } });
    }

    textureChooser(onPick) {
        const c = this.core;
        const box = modal('<h3>Choose a texture</h3><div class="mped-tabs" id="mped-tc-tabs"></div><div class="mped-frow"><input class="mped-input" id="mped-tc-search" placeholder="search"><select class="mped-input" id="mped-tc-bundle" style="width:auto;display:none"></select></div><div id="mped-tc-grid" class="mped-pal" style="max-height:55vh;overflow:auto;grid-template-columns:repeat(6,1fr)"></div><div class="mped-pager" id="mped-tc-pager"></div><div class="actions"><button class="mped-btn" id="mped-tc-up">Upload new</button><button class="mped-btn" id="mped-tc-close">Close</button></div>', true);
        const grid = box.querySelector("#mped-tc-grid");
        const tabs = box.querySelector("#mped-tc-tabs");
        const search = box.querySelector("#mped-tc-search");
        const bsel = box.querySelector("#mped-tc-bundle");
        const pager = box.querySelector("#mped-tc-pager");
        let tab = this.texTab || "custom", page = 0, items = [], gen = 0;
        for (const n of c.custom.bundleNames()) bsel.appendChild(h("option", { value: n, text: n.replace(/\.resourceFile$/i, "") }));
        if (this.texBundle) bsel.value = this.texBundle;
        const slotFor = (label, ref, thumbPromise, onClick) => {
            const img = h("img", { style: "width:100%;height:60%;object-fit:contain;opacity:0.3" });
            const slot = h("div", { class: "mped-slot", style: "cursor:pointer" }, [img, h("span", { class: "lbl", text: label })]);
            slot.title = ref;
            slot.addEventListener("click", onClick);
            const g = gen;
            thumbPromise.then(u => { if (u && g === gen && slot.isConnected) { img.src = u; img.style.opacity = "1"; } }).catch(() => {});
            return slot;
        };
        const fill = async () => {
            gen++;
            grid.innerHTML = "";
            pager.innerHTML = "";
            for (const t of tabs.children) t.classList.toggle("on", t.dataset.tab === tab);
            bsel.style.display = tab === "bundle" ? "" : "none";
            const q = search.value.trim().toLowerCase();
            if (tab === "custom") items = c.custom.textureList().map(t => ({ label: t.name, ref: t.name, thumb: () => Promise.resolve(c.custom.textureUrl(t.name)) }));
            else if (tab === "dong") items = c.custom.dongTextures().map(t => ({ label: t.name, ref: t.ref, thumb: () => c.custom.refThumb(t.ref, t.tex) }));
            else {
                const b = bsel.value;
                this.texBundle = b;
                grid.appendChild(h("div", { text: "Loading " + b + "..." }));
                const list = b ? await c.custom.listBundleTextures(b) : [];
                items = list.map(t => ({ label: t.name + " " + t.width + "x" + t.height, ref: t.ref, thumb: () => c.custom.refThumb(t.ref, null) }));
                grid.innerHTML = "";
            }
            if (q) items = items.filter(i => (i.label + " " + i.ref).toLowerCase().indexOf(q) >= 0);
            const per = 36, pages = Math.max(1, Math.ceil(items.length / per));
            if (page >= pages) page = pages - 1;
            const myGen = gen;
            const slice = items.slice(page * per, page * per + per);
            let k = 0;
            const step = () => {
                if (myGen !== gen) return;
                const end = Math.min(slice.length, k + 6);
                for (; k < end; k++) { const it = slice[k]; grid.appendChild(slotFor(it.label, it.ref, it.thumb(), () => { closeModal(); onPick(it.ref); })); }
                if (k < slice.length) setTimeout(step, 60);
            };
            step();
            if (!items.length) grid.appendChild(h("div", { text: tab === "custom" ? "No textures uploaded yet." : "Nothing matches." }));
            pager.append(btn("<", () => { page = Math.max(0, page - 1); fill(); }, "small"), h("span", { text: "Page " + (page + 1) + "/" + pages + " (" + items.length + ")" }), btn(">", () => { page = Math.min(pages - 1, page + 1); fill(); }, "small"));
        };
        for (const t of [["custom", "Uploaded"], ["dong", "In loaded dongs"], ["bundle", "Game bundles"]])
            tabs.appendChild(h("span", { class: "mped-tab", "data-tab": t[0], text: t[1], onclick: () => { tab = t[0]; this.texTab = tab; page = 0; fill(); } }));
        search.addEventListener("input", () => { page = 0; fill(); });
        bsel.addEventListener("change", () => { page = 0; fill(); });
        fill();
        const file = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp", style: "display:none" });
        file.addEventListener("change", async () => { const f = file.files[0]; if (!f) return; try { await c.custom.uploadTexture(f); fill(); } catch (e) { toast(e.message, "err"); } });
        box.appendChild(file);
        box.querySelector("#mped-tc-up").addEventListener("click", () => file.click());
        box.querySelector("#mped-tc-close").addEventListener("click", closeModal);
    }

    customEditDialog(name) {
        const c = this.core;
        const mats = c.custom.materials(name);
        const box = modal('<h3>' + esc(name) + '</h3><div id="mped-ce-rows"></div><div class="actions"><button class="mped-btn danger" id="mped-ce-remove">Remove from palette</button><button class="mped-btn" id="mped-ce-close">Close</button></div>', true);
        const rows = box.querySelector("#mped-ce-rows");
        const render = () => {
            rows.innerHTML = "";
            for (const m of c.custom.materials(name)) {
                const img = h("img", { src: m.thumb || "", style: "width:64px;height:64px;border:1px solid #2a7a92;border-radius:3px;background:#123" + (m.thumb ? "" : ";visibility:hidden") });
                const color = h("input", { type: "color", value: m.color });
                color.addEventListener("input", () => c.custom.setMaterial(name, m.index, { color: color.value }));
                const tr = h("input", { type: "checkbox" }); tr.checked = m.transparent;
                tr.addEventListener("change", () => c.custom.setMaterial(name, m.index, { transparent: tr.checked }));
                const ds = h("input", { type: "checkbox" }); ds.checked = m.doubleSide;
                ds.addEventListener("change", () => c.custom.setMaterial(name, m.index, { doubleSide: ds.checked }));
                const op = h("input", { type: "range", min: 0, max: 1, step: 0.01, value: m.opacity });
                op.addEventListener("input", () => c.custom.setMaterial(name, m.index, { opacity: parseFloat(op.value) }));
                const file = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp", style: "display:none" });
                file.addEventListener("change", async () => {
                    const f = file.files[0];
                    if (!f) return;
                    try { const tn = await c.custom.uploadTexture(f); await c.custom.setMaterial(name, m.index, { texture: tn }); } catch (e) { toast(e.message, "err"); }
                    render();
                    this.refreshPalette();
                });
                const nameIn = h("input", { class: "mped-input", value: m.name, style: "width:160px" });
                nameIn.addEventListener("change", () => c.custom.setMaterial(name, m.index, { name: nameIn.value }));
                const shSel = h("select", { class: "mped-input", style: "width:auto" });
                for (const k of (c.E.FFMap.OverlayCustom.SHADER_KINDS || ["prop"])) shSel.appendChild(h("option", { value: k, text: k }));
                shSel.value = m.shader || "prop";
                shSel.addEventListener("change", async () => { await c.custom.setMaterial(name, m.index, { shader: shSel.value }); render(); this.refreshPalette(); });
                const row = h("div", { style: "display:flex;gap:10px;align-items:flex-start;border-top:1px solid #1f4c5c;padding:6px 0" }, [
                    img,
                    h("div", { style: "flex:1" }, [
                        h("div", { class: "mped-frow" }, [h("label", { text: "Material" }), nameIn, h("label", { text: "Shader" }), shSel]),
                        h("div", { class: "mped-frow" }, [h("label", { text: "Color" }), color, h("label", { text: "Opacity" }), op]),
                        h("div", { class: "mped-frow" }, [tr, h("label", { text: "Transparent" }), ds, h("label", { text: "Double sided" })]),
                        h("div", { class: "mped-brow" }, [btn("Choose texture", () => this.textureChooser(async tn => { await c.custom.setMaterial(name, m.index, { texture: tn }); render(); this.refreshPalette(); }), "small"), btn("Upload texture", () => file.click(), "small"), btn("Clear texture", async () => { await c.custom.setMaterial(name, m.index, { texture: "" }); render(); this.refreshPalette(); }, "small"), file])
                    ])
                ]);
                rows.appendChild(row);
            }
            if (!mats.length) rows.appendChild(h("div", { text: "No materials." }));
        };
        render();
        box.querySelector("#mped-ce-close").addEventListener("click", () => { closeModal(); this.refreshPalette(); });
        box.querySelector("#mped-ce-remove").addEventListener("click", async () => { if (!confirm("Delete " + name + " from the server? Placed copies stop loading after a reload.")) return; try { await c.custom.remove(name); } catch (e) { toast(e.message, "err"); } closeModal(); this.refreshPalette(); });
    }

    addPropDialog() {
        const c = this.core;
        const box = modal('<h3>Add Prop</h3><div class="mped-frow"><label>Name</label><input class="mped-input" id="mped-cp-name" placeholder="auto from file"></div>' +
            '<div class="mped-frow"><label>FBX</label><input class="mped-input" type="file" id="mped-cp-fbx" accept=".fbx"></div>' +
            '<div class="mped-frow"><label>PNG</label><input class="mped-input" type="file" id="mped-cp-png" accept=".png,.jpg,.jpeg,.webp"> <span style="font-size:11px">optional</span></div>' +
            '<div class="mped-frow"><label>Scale</label><input class="mped-input num" id="mped-cp-scale" value="1"></div>' +
            '<div class="mped-dropzone" id="mped-cp-drop">Drop the .fbx here (with its texture or folder) to fill the fields</div>' +
            '<div style="font-size:11px;color:#8fc8d8">The prop is stored on the server, shows up in the Custom tab and saves into the overlay like any other prop.</div>' +
            '<div class="actions"><button class="mped-btn" id="mped-cp-cancel">Cancel</button><button class="mped-btn on" id="mped-cp-ok">Add</button></div>');
        box.querySelector("#mped-cp-cancel").addEventListener("click", closeModal);
        const drop = box.querySelector("#mped-cp-drop");
        installDropZone(drop, async files => {
            const g = groupDrop(files);
            if (!g.fbx.length) { toast("No .fbx file in the drop.", "err"); return; }
            if (g.fbx.length > 1) { closeModal(); this.importFiles(files, parseFloat(box.querySelector("#mped-cp-scale").value) || 1); return; }
            const f = g.fbx[0];
            const tex = matchTexture(f, await f.arrayBuffer(), g.images);
            const put = (id, file) => { const dt = new DataTransfer(); if (file) dt.items.add(file); box.querySelector(id).files = dt.files; };
            put("#mped-cp-fbx", f);
            put("#mped-cp-png", tex);
            if (!box.querySelector("#mped-cp-name").value) box.querySelector("#mped-cp-name").value = f.name.replace(/\.fbx$/i, "");
            drop.textContent = f.name + (tex ? " + " + tex.name : " (no texture found)");
        }, on => drop.classList.toggle("mped-dropping", on));
        box.querySelector("#mped-cp-ok").addEventListener("click", async () => {
            const fbx = box.querySelector("#mped-cp-fbx").files[0];
            if (!fbx) { toast("Pick an .fbx file.", "err"); return; }
            const png = box.querySelector("#mped-cp-png").files[0];
            let name = box.querySelector("#mped-cp-name").value.trim() || fbx.name.replace(/\.fbx$/i, "");
            name = name.replace(/[^A-Za-z0-9_\-. ]/g, "").slice(0, 48) || "prop";
            const scale = parseFloat(box.querySelector("#mped-cp-scale").value) || 1;
            try {
                const buf = await fbx.arrayBuffer();
                const kept = await c.custom.add(name, buf, png || null, scale);
                closeModal();
                toast("Added " + name + " to the Custom tab.");
                if (kept && kept.sizeNote) toast(name + " is " + kept.sizeNote, "err");
                this.paletteTab = "custom";
                this.refreshPalette();
            } catch (e) { toast("Could not load the FBX: " + e.message, "err"); }
        });
    }

    onSelection(sel) {
        this.selection = sel;
        this.npcInfo = null;
        this.refreshToolbar();
        this.renderSelected();
        const key = sel.map(s => s.id).join("|");
        if (key !== this._lastSelKey) { this._lastSelKey = key; if (this.open.water) this.renderPanel("water"); }
        if (this.explorerTab !== "npcs") this.markExplorerSelection();
    }

    markExplorerSelection() {
        if (!this.explorerList) return;
        const sel = new Set(this.core.edit.selection);
        for (const it of this.explorerList.children) it.classList.toggle("sel", sel.has(it.dataset.id));
    }

    onTransform() {
        if (!this.selection.length || !this.trsInputs) return;
        const trs = this.core.edit.trsOf(this.selection[0].id);
        if (!trs) return;
        const t = this.trsInputs;
        if (document.activeElement && t.all.indexOf(document.activeElement) >= 0) return;
        for (let i = 0; i < 3; i++) { t.pos[i].value = num(trs.pos[i]); t.rot[i].value = num(trs.rot[i]); t.scale[i].value = num(trs.scale[i]); }
    }

    onNpcSelect(info) {
        this.npcInfo = info;
        this.selection = [];
        this.refreshToolbar();
        this.renderSelected();
        if (this.explorerTab === "npcs") this.refreshExplorer();
    }

    onHover(hv) { this.q("#mped-hint").textContent = hv ? hv.name + "  (" + hv.id + ")" : ""; }
    onTerrain(st) { if (this.open.brush) this.renderPanel("brush"); }
    onRegions(list) { if (this.open.regions) this.renderPanel("regions"); }
    onWater(list) {
        if (this.open.water && !this._waterRenderQueued) {
            this._waterRenderQueued = true;
            setTimeout(() => { this._waterRenderQueued = false; if (this.open.water) this.renderPanel("water"); }, 0);
        }
        this.refreshToolbar();
        this.renderSelected();
    }

    panel(name, title, x, y, width) {
        let p = this.panelEls[name];
        if (!p) {
            p = h("div", { class: "mped-panel", style: "left:" + x + "px;top:" + y + "px" + (width ? ";width:" + width + "px" : "") });
            const head = h("h5", {}, [h("span", { text: title }), h("span", { class: "spacer" }), btn("x", () => {
                this.open[name] = false;
                if (name === "regions") this.core.regions.setPanelOpen(false);
                if (name === "water") this.core.water.setPanelOpen(false);
                this.refreshToolbar(); this.renderPanels();
            }, "small")]);
            this.makeDraggable(p, head);
            p.append(head, h("div", { class: "body" }));
            this.q("#mped-panels").appendChild(p);
            this.panelEls[name] = p;
        }
        return p.querySelector(".body");
    }

    makeDraggable(p, head) {
        head.addEventListener("mousedown", e => {
            if (e.target.tagName === "BUTTON" || e.target.tagName === "INPUT") return;
            const r = p.getBoundingClientRect(), pr = p.parentElement.getBoundingClientRect();
            const off = { x: e.clientX - r.left, y: e.clientY - r.top };
            const mv = ev => { p.style.left = Math.max(0, ev.clientX - pr.left - off.x) + "px"; p.style.top = Math.max(0, ev.clientY - pr.top - off.y) + "px"; p.style.transform = "none"; p.style.bottom = "auto"; };
            const up = () => { window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); };
            window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up);
            e.preventDefault();
        });
    }

    renderPanels() {
        for (const name of ["maps", "config", "env", "regions", "water", "brush", "npc"]) {
            const p = this.panelEls[name];
            if (this.open[name]) this.renderPanel(name); else if (p) p.style.display = "none";
        }
        this.renderSelected();
    }

    renderPanel(name) {
        const x = { maps: 10, config: 10, env: 270, regions: 270, water: 270, brush: 10, npc: 540 }[name];
        const y = { maps: 10, config: 360, env: 10, regions: 10, water: 10, brush: 10, npc: 10 }[name];
        const body = this.panel(name, { maps: "Maps", config: "Config", env: "Environment", regions: "Regions", water: "Water", brush: "Terrain brush", npc: "NPC" }[name], x, y, name === "env" || name === "water" ? 360 : 0);
        this.panelEls[name].style.display = "";
        body.innerHTML = "";
        this["render_" + name](body);
    }

    render_maps(body) {
        const s = this.s, c = this.core;
        const xi = h("input", { class: "mped-input num", value: s.x }), yi = h("input", { class: "mped-input num", value: s.y });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Dong" }), btn("-", () => s.goTo(Math.max(0, s.x - 1), s.y), "small"), xi, btn("+", () => s.goTo(Math.min(15, s.x + 1), s.y), "small"),
            btn("-", () => s.goTo(s.x, Math.max(0, s.y - 1)), "small"), yi, btn("+", () => s.goTo(s.x, Math.min(15, s.y + 1)), "small")]));
        const typed = h("input", { class: "mped-input", placeholder: "12_03 or 12,3" });
        const go = () => { const m = /^(\d{1,2})[ ,_](\d{1,2})$/.exec(typed.value.trim()); if (m) s.goTo(parseInt(m[1], 10), parseInt(m[2], 10)); };
        typed.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
        body.appendChild(h("div", { class: "mped-frow" }, [typed, btn("Go", go, "small"), btn("Reload", () => s.reload(), "small")]));
        const grid = h("div", { class: "mped-grid", style: "grid-template-columns:repeat(16,20px);margin:6px 0" });
        const ovl = new Set(this.overlayDongs || []);
        for (let gy = 15; gy >= 0; gy--) for (let gx = 0; gx < 16; gx++) {
            const pfx = "Map_" + (gx < 10 ? "0" : "") + gx + "_" + (gy < 10 ? "0" : "") + gy;
            const exists = c.dongExists(gx, gy);
            const cell = h("div", { class: "mped-cell " + (exists ? "has" : "empty") + (ovl.has(pfx) ? " ovl" : ""), style: "width:20px;height:20px;font-size:8px" + (gx === s.x && gy === s.y ? ";background:#2f8d4b" : ""), text: gx + "," + gy });
            if (!exists) { grid.appendChild(cell); continue; }
            cell.title = gx + "," + gy;
            cell.addEventListener("click", () => s.goTo(gx, gy));
            grid.appendChild(cell);
        }
        body.appendChild(grid);
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Open for editing" }));
        const list = h("div", { id: "mped-editing" });
        body.appendChild(list);
        this.renderEditing(list);
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8;margin-top:4px", text: "Clicking a prop in a neighbouring dong opens that dong for editing too. Save writes every dong with changes to its own Map_XX_YY.json." }));
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Terrain quality" }));
        body.appendChild(slider("Texture dist", 64, 4000, 8, c.map.basemapDist, v => c.map.setBasemapDist(v)));
        body.appendChild(slider("Grass dist", 0, 200, 1, 48, v => c.map.setDetailDist(v)));
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Camera" }));
        body.appendChild(slider("Fly speed", 10, 300, 1, c.world.fcSpeed, v => { c.world.fcSpeed = v; }));
    }

    renderEditing(box) {
        const c = this.core, s = this.s;
        box.innerHTML = "";
        const list = (c.editingList ? c.editingList() : []);
        if (!list.length) { box.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "none" })); return; }
        for (const e of list) {
            const row = h("div", { class: "mped-frow" }, [
                h("span", { style: "flex:1;font-size:11px" + (e.active ? ";color:#ffd21a" : ""), text: e.prefix + (e.dirty ? " *" : "") }),
                btn("Go", () => s.goTo(e.x, e.y), "small")
            ]);
            if (!e.active) row.appendChild(btn("Drop", () => {
                if (e.dirty && !confirm("Unsaved changes in " + e.prefix + " will be lost. Drop it?")) return;
                c.dropSession(e.prefix);
                this.renderPanels();
            }, "small danger"));
            box.appendChild(row);
        }
    }

    onEditing() {
        const box = this.q("#mped-editing");
        if (box) this.renderEditing(box);
    }

    render_config(body) {
        const s = this.s;
        const cb = h("input", { type: "checkbox" }); cb.checked = s.exportCollision;
        cb.addEventListener("change", () => { s.exportCollision = cb.checked; });
        body.appendChild(h("div", { class: "mped-frow" }, [cb, h("label", { text: "Export server collision on save (tdata/collision)" })]));
        body.appendChild(h("div", { class: "mped-brow" }, [
            btn("Export collision now", async () => { try { await api.saveCollision(s.prefix, this.core.collision.exportServer()); toast("Collision exported"); } catch (e) { toast(e.message, "err"); } }, "small"),
            btn("Repaint all shadows", () => this.core.terrain.lightmap.repaintAll(), "small")
        ]));
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8;margin-top:6px", text: "Overlays are written to the game's /game/maps folder and, when configured, the bundle .txt twin folder (NUXT_OVERLAY_TXT_DIR). NPC edits need a server restart." }));
        const info = h("div", { style: "font-size:11px;margin-top:8px", text: "Loading server status..." });
        body.appendChild(info);
        api.status().then(st => {
            info.innerHTML = "";
            info.append(h("div", { text: "Maps: " + st.mapsDir }), h("div", { text: "Server tdata: " + st.tdataDir }),
                h("div", { text: "Bundle .txt twin: " + (st.txtDir || "not configured") }), h("div", { text: "Game server exe: " + (st.serverExe ? "found" : "not found") }));
            const row = h("div", { class: "mped-brow", style: "margin-top:6px" }, [
                btn("Restart server", async () => { if (!confirm("Restart winfusion.exe now? Everyone online gets disconnected.")) return; try { await api.restart(); toast("Server restart requested."); } catch (e) { toast(e.message, "err"); } }, "small warn"),
                btn("Delete this overlay", async () => { if (!confirm("Delete the overlay for " + s.prefix + "? The dong goes back to vanilla.")) return; try { await api.deleteOverlay(s.prefix); toast("Deleted " + s.prefix); s.reload(); } catch (e) { toast(e.message, "err"); } }, "small danger")]);
            if (!st.serverExe) row.firstChild.disabled = true;
            info.appendChild(row);
        }).catch(e => { info.textContent = "Status unavailable: " + e.message; });
    }

    render_env(body) {
        const c = this.core, env = c.env, st = env.state();
        const upd = () => env.update({});
        body.appendChild(colorRow("Sky/Fog", st.fog, () => upd()));
        body.appendChild(colorRow("Tint", st.light, () => upd()));
        body.appendChild(slider("Density", 0.5, 8, 0.05, st.depth, v => env.update({ depth: v })));
        const bl = h("input", { type: "checkbox" }); bl.checked = st.bloomOn; bl.addEventListener("change", () => env.update({ bloomOn: bl.checked }));
        body.appendChild(h("div", { class: "mped-frow" }, [bl, h("label", { text: "Bloom override" })]));
        body.appendChild(slider("Bloom", 0, 4, 0.05, st.bloom, v => env.update({ bloom: v, bloomOn: true })));
        body.appendChild(colorRow("Glow col", st.bloomCol, () => env.update({ bloomOn: true })));
        const am = h("input", { type: "checkbox" }); am.checked = st.ambientOn; am.addEventListener("change", () => env.update({ ambientOn: am.checked }));
        body.appendChild(h("div", { class: "mped-frow" }, [am, h("label", { text: "Ambient override" })]));
        body.appendChild(colorRow("Ambient", st.ambient, () => env.update({ ambientOn: true })));
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Grade" }));
        const g = st.grade;
        body.appendChild(slider("Sat", 0, 2, 0.01, g.sat, v => { g.sat = v; upd(); }));
        body.appendChild(slider("Con", 0.5, 2, 0.01, g.con, v => { g.con = v; upd(); }));
        body.appendChild(slider("Bri", 0.2, 2, 0.01, g.bri, v => { g.bri = v; upd(); }));
        body.appendChild(colorRow("Tint", g.tint, () => upd()));
        body.appendChild(slider("Tint amt", 0, 1, 0.01, g.tintamt, v => { g.tintamt = v; upd(); }));
        body.appendChild(slider("Vignette", 0, 1, 0.01, g.vig, v => { g.vig = v; upd(); }));
        body.appendChild(slider("Vig start", 0, 1, 0.01, g.vigsoft, v => { g.vigsoft = v; upd(); }));
        body.appendChild(h("div", { class: "mped-brow" }, st.gradePresets.map(n => btn(n, () => { env.gradePreset(n); this.renderPanel("env"); }, "small"))));
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Screen FX" }));
        body.appendChild(h("div", { class: "mped-brow" }, Object.keys(st.fxDefs).map(k => btn(st.fxDefs[k].name, () => { env.fxPreset(k | 0); this.renderPanel("env"); }, "small" + ((st.fx.type | 0) === (k | 0) ? " on" : "")))));
        const fd = st.fxDefs[st.fx.type];
        if (fd && fd.params.length) {
            fd.params.forEach((p, i) => body.appendChild(slider(p[0], p[1], p[2], (p[2] - p[1]) / 200, st.fx.p[i], v => { st.fx.p[i] = v; upd(); })));
            if (fd.color) body.appendChild(colorRow("FX tint", st.fx.col, () => upd()));
        }
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Presets" }));
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Default", () => { env.setDefault(); env.update({}); this.renderPanel("env"); }, "small")].concat(st.presets.map(n => btn(n, () => { env.preset(n); this.renderPanel("env"); }, "small")))));
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Weather" }));
        const w = st.weather;
        body.appendChild(h("div", { class: "mped-brow" }, [btn("None", () => { w.type = 0; upd(); this.renderPanel("env"); }, "small" + (w.type ? "" : " on")), btn("Rain", () => { w.type = 1; upd(); this.renderPanel("env"); }, "small" + (w.type ? " on" : ""))]));
        if (w.type) {
            body.appendChild(slider("Speed", 0.5, 8, 0.05, w.speed, v => { w.speed = v; upd(); }));
            body.appendChild(slider("Amount", 5, 90, 1, w.amount, v => { w.amount = v; upd(); }));
            body.appendChild(slider("Size", 0.03, 1.5, 0.01, w.size, v => { w.size = v; upd(); }));
            body.appendChild(slider("Random", 0, 1, 0.01, w.sizernd, v => { w.sizernd = v; upd(); }));
            body.appendChild(h("div", { class: "mped-brow" }, ["Droplet", "Dot", "Glow"].map((n, i) => btn(n, () => { w.tex = i; upd(); this.renderPanel("env"); }, "small" + (w.tex === i ? " on" : "")))));
            const tn = h("input", { class: "mped-input", value: w.texname, placeholder: "custom name (FFREffect/Textures/<name>.png)" });
            tn.addEventListener("change", () => { w.texname = tn.value.trim(); upd(); });
            body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Custom" }), tn]));
        }
        body.appendChild(h("div", { class: "mped-brow", style: "margin-top:8px" }, [btn("Reset to Default (game)", () => { env.resetAll(); this.renderPanel("env"); }, "small warn")]));
    }

    render_regions(body) {
        const c = this.core, R = c.regions;
        body.appendChild(h("div", { class: "mped-brow" }, [btn("+ Add region at camera", () => { R.addAtCamera(); this.renderPanel("regions"); }, "small")]));
        const list = h("div", { style: "max-height:140px;overflow:auto;border:1px solid #1f4c5c;margin:4px 0" });
        for (const r of R.list()) {
            const i = parseInt(r.id.substring(7), 10);
            const it = h("div", { class: "mped-item" + (r.selected ? " sel" : ""), text: r.name });
            it.addEventListener("click", () => { R.select(i); this.renderPanel("regions"); });
            it.addEventListener("dblclick", () => R.flyTo(i));
            list.appendChild(it);
        }
        body.appendChild(list);
        const i = R.selected;
        const d = R.defs[i];
        if (!d) return;
        const name = h("input", { class: "mped-input", value: d.name });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Name" }), name]));
        const row = (label, arr) => {
            const ins = arr.map(v => h("input", { class: "mped-input num", value: num(v) }));
            body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: label })].concat(ins)));
            return ins;
        };
        const ci = row("Center", d.c), si = row("Size", d.s), ri = row("Rot", d.r);
        const apply = () => R.update(i, { name: name.value, c: ci.map(x => parseFloat(x.value) || 0), s: si.map(x => Math.max(2, parseFloat(x.value) || 2)), r: ri.map(x => parseFloat(x.value) || 0) });
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Apply", apply, "small"), btn("Center=Cam", () => { R.centerAtCamera(i); this.renderPanel("regions"); }, "small"),
            btn("Delete", () => { R.remove(i); this.renderPanel("regions"); }, "small danger"),
            btn(R.preview ? "Preview: ON (outside hidden)" : "Preview: off", () => { R.setPreview(!R.preview); this.renderPanel("regions"); }, "small" + (R.preview ? " on" : ""))]));
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8;margin-top:4px", text: "Click the box in the view to move it with the gizmo." }));
    }

    waterLookRows(body, look, onChange) {
        const push = () => onChange({ horizon: look.horizon.slice(), foam: look.foam.slice(), scale: look.scale, speed: look.speed.slice() });
        const rgb = look.horizon.slice(0, 3);
        body.appendChild(colorRow("Water color", rgb, v => { look.horizon[0] = v[0]; look.horizon[1] = v[1]; look.horizon[2] = v[2]; push(); }));
        body.appendChild(slider("Opacity", 0, 1, 0.01, look.horizon[3], v => { look.horizon[3] = v; push(); }));
        body.appendChild(colorRow("Foam color", look.foam, () => push()));
        body.appendChild(slider("Wave scale", 0.002, 0.1, 0.0005, look.scale, v => { look.scale = v; push(); }));
        const sp = look.speed;
        const spRow = h("div", { class: "mped-frow" }, [h("label", { text: "Wave speed" })]);
        const ins = sp.map((v, i) => { const inp = h("input", { class: "mped-input num", value: num(v), style: "width:52px" }); inp.addEventListener("change", () => { sp[i] = parseFloat(inp.value) || 0; push(); }); return inp; });
        for (const inp of ins) { spRow.appendChild(inp); inp.addEventListener("focus", () => { this.core.textFocused = true; }); inp.addEventListener("blur", () => { this.core.textFocused = false; }); }
        body.appendChild(spRow);
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "Speed is the scroll of the two bump layers (x,y and z,w); flip a sign to reverse a current." }));
    }

    render_water(body) {
        const c = this.core, W = c.water;
        body.appendChild(h("div", { class: "mped-brow" }, [btn("+ Add water at camera", () => { W.addAtCamera(); this.renderPanel("water"); }, "small")]));
        const list = h("div", { style: "max-height:140px;overflow:auto;border:1px solid #1f4c5c;margin:4px 0" });
        const rows = W.list();
        rows.forEach((r, i) => {
            const it = h("div", { class: "mped-item" + (r.selected ? " sel" : ""), html: esc(r.name) + '<span class="dim">' + esc(r.kind) + " " + num(r.s[0]) + "x" + num(r.s[1]) + (r.built ? "" : " (not built)") + "</span>" });
            it.addEventListener("click", () => { W.select(i); this.renderPanel("water"); });
            it.addEventListener("dblclick", () => W.flyTo(i));
            list.appendChild(it);
        });
        if (!rows.length) list.appendChild(h("div", { class: "mped-item dimmed", text: "No added water planes in this dong yet." }));
        body.appendChild(list);
        const existing = W.existing();
        body.appendChild(h("div", { style: "color:#9fe6ff;font-size:11px;margin-top:6px", text: "Water in the map (" + existing.length + ")" }));
        const elist = h("div", { style: "max-height:120px;overflow:auto;border:1px solid #1f4c5c;margin:4px 0" });
        for (const e of existing) {
            const it = h("div", { class: "mped-item" + (e.selected ? " sel" : ""), html: esc(e.name) + '<span class="dim">' + esc(e.kind) + (e.size ? " " + e.size[0] + "x" + e.size[1] : "") + (e.level !== null ? " y " + num(e.level) : "") + (e.recoloured ? " recoloured" : "") + "</span>" });
            it.addEventListener("click", () => { W.selectExisting(e.id); this.renderPanel("water"); });
            it.addEventListener("dblclick", () => W.flyToExisting(e));
            elist.appendChild(it);
        }
        if (!existing.length) elist.appendChild(h("div", { class: "mped-item dimmed", text: "This dong has no sea, lake or pool of its own." }));
        body.appendChild(elist);
        const selExisting = existing.find(e => e.selected);
        if (selExisting && W.selected < 0) {
            const mats = c.materialInfo(selExisting.id).filter(m => m.water);
            body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: selExisting.name + " is a prop of the map: move, rotate, scale, hide or delete it like any prop. Its colour and waves are set here." }));
            for (const m of mats) {
                const o = m.override || {};
                const look = Object.assign({ horizon: m.water.horizon.slice(), foam: m.water.foam.slice(), scale: m.water.scale, speed: m.water.speed.slice() }, o.water || {});
                look.horizon = look.horizon.slice(); look.foam = look.foam.slice(); look.speed = look.speed.slice();
                this.waterLookRows(body, look, l => c.edit.setOverride(selExisting.id, m.name, { water: l }));
                body.appendChild(h("div", { class: "mped-brow" }, [btn("Fly", () => W.flyToExisting(selExisting), "small"), btn("Frame (F)", () => c.edit.frameSelection(), "small"),
                    o.water ? btn("Reset look", () => c.edit.setOverride(selExisting.id, m.name, null).then(() => this.renderPanel("water")), "small warn") : null]));
            }
            return;
        }
        const i = W.selected;
        const d = W.defs[i];
        if (!d) {
            body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "Added water planes are flat, swimmable surfaces with the game's own water shader: add one, then move, rotate and scale it with the gizmo. The sea and lakes already in the map are listed above; pick one to recolour it, or click it in the view." }));
            return;
        }
        const name = h("input", { class: "mped-input", value: d.name });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Name" }), name]));
        body.appendChild(h("div", { class: "mped-brow" }, [
            btn("Water", () => W.update(i, { kind: "water" }), "small" + (d.kind === "water" ? " on" : "")),
            btn("Poison", () => W.update(i, { kind: "poison" }), "small" + (d.kind === "poison" ? " on" : ""))
        ]));
        const row = (label, arr) => {
            const ins = arr.map(v => h("input", { class: "mped-input num", value: num(v) }));
            for (const inp of ins) { inp.addEventListener("focus", () => { c.textFocused = true; }); inp.addEventListener("blur", () => { c.textFocused = false; }); }
            body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: label })].concat(ins)));
            return ins;
        };
        const ci = row("Center", d.c), si = row("Size", d.s), ri = row("Rot Y", [d.r]);
        const apply = () => W.update(i, { name: name.value, c: ci.map(x => parseFloat(x.value) || 0), s: si.map(x => Math.max(2, parseFloat(x.value) || 2)), r: parseFloat(ri[0].value) || 0 });
        for (const inp of ci.concat(si, ri, [name])) inp.addEventListener("keydown", e => { if (e.key === "Enter") apply(); });
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Apply", apply, "small"), btn("Center=Cam", () => W.centerAtCamera(i), "small"),
            btn("Level to ground", () => W.levelToGround(i), "small"), btn("Fly", () => W.flyTo(i), "small"),
            btn("Clone", () => W.clone(i), "small"), btn("Delete", () => { W.remove(i); this.renderPanel("water"); }, "small danger")]));
        const custom = h("input", { type: "checkbox" }); custom.checked = !!d.look;
        custom.addEventListener("change", () => { W.setLook(i, custom.checked ? W.baseLook(i) : null); this.renderPanel("water"); });
        body.appendChild(h("div", { class: "mped-frow", style: "margin-top:6px" }, [custom, h("label", { text: "Custom look (colour, opacity, waves)" })]));
        if (d.look) {
            const look = Object.assign(W.baseLook(i), d.look);
            look.horizon = look.horizon.slice(); look.foam = look.foam.slice(); look.speed = look.speed.slice();
            this.waterLookRows(body, look, l => W.setLook(i, l));
            body.appendChild(h("div", { class: "mped-brow" }, [btn("Reset look", () => { W.setLook(i, null); this.renderPanel("water"); }, "small warn")]));
        }
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8;margin-top:4px", text: "Click the water in the view to grab it with the gizmo (move / rotate Y / scale). Swimming collision follows the plane after a save and reload." }));
    }

    render_brush(body) {
        const c = this.core, T = c.terrain, st = T.state();
        body.appendChild(h("div", { class: "mped-brow" }, st.tools.map(t => btn(t[0].toUpperCase() + t.slice(1), () => T.set({ tool: t }), "small" + (st.tool === t ? " on" : "")))));
        const size = slider("Size", 0.5, 80, 0.5, st.size, v => T.set({ size: v }));
        const power = slider("Power", 4, 200, 1, st.power, v => T.set({ power: v }));
        body.append(size, power);
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Circle", () => T.set({ shape: "circle" }), "small" + (st.shape === "circle" ? " on" : "")), btn("Square", () => T.set({ shape: "square" }), "small" + (st.shape === "square" ? " on" : ""))]));
        if (st.tool === "sculpt")
            body.appendChild(h("div", { class: "mped-brow" }, st.sculpts.map((s, i) => btn((i + 1) + " " + s, () => T.set({ sculpt: s }), "small" + (st.sculpt === s ? " on" : "")))));
        const layerBtn = (l, cur, key) => {
            const b = h("div", { class: "mped-layer" + (cur === l.index ? " on" : ""), title: l.raw }, [
                l.thumb ? h("img", { src: l.thumb }) : h("div", { class: "noimg" }),
                h("span", { text: (l.index < 4 ? "*" : "") + l.name })]);
            b.addEventListener("click", () => { const o = {}; o[key] = l.index; T.set(o); });
            return b;
        };
        if (st.tool === "paint") {
            body.appendChild(h("div", { class: "mped-brow" }, st.layers.map(l => layerBtn(l, st.layer, "layer"))));
            const gp = h("input", { type: "checkbox" }); gp.checked = st.gridPaint; gp.addEventListener("change", () => T.set({ gridPaint: gp.checked }));
            body.appendChild(h("div", { class: "mped-frow" }, [gp, h("label", { text: "Grid (G)" })].concat([1, 2, 4, 8, 16].map(n => btn(String(n), () => T.set({ gridCell: n }), "small" + (st.gridCell === n ? " on" : ""))))));
            body.appendChild(slider("LM bright", 0.6, 1.4, 0.01, st.lmBright, v => T.set({ lmBright: v })));
            const al = h("input", { type: "checkbox" }); al.checked = st.autoLm; al.addEventListener("change", () => T.set({ autoLm: al.checked }));
            body.appendChild(h("div", { class: "mped-frow" }, [al, h("label", { text: "Auto LM clean" }), btn("Fix Weights (sum=1)", () => T.fixWeights(), "small"),
                st.layer >= 4 ? btn("Bright swap", () => { const k = prompt("Swap layer " + st.layer + " with bright layer (0..3):", "0"); if (k !== null) T.swapLayers(st.layer, parseInt(k, 10)); }, "small") : null]));
        }
        if (st.tool === "curb") {
            body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "Curb texture (default: the sidewalk layer)" }));
            body.appendChild(h("div", { class: "mped-brow" }, st.layers.map(l => layerBtn(l, st.curbLayer, "curbLayer"))));
            body.appendChild(slider("Height (u)", 0.05, 6, 0.05, st.lip, v => T.set({ lip: v })));
            body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "The curb is raised to exactly this height above the ground under the stroke. Shift removes it." }));
        }
        if (st.tool === "grass") body.appendChild(h("div", { class: "mped-brow" }, st.grassLayers.map(l => btn(l.name, () => T.set({ grassLayer: l.index }), "small" + (st.grassLayer === l.index ? " on" : "")))));
        if (st.tool === "heal") body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8", text: "Paint to restore the baked lightmap under the brush (Shift = mark flat again)." }));
        body.appendChild(h("div", { style: "font-size:11px;color:#8fc8d8;margin-top:6px", text: "[ ] size, T tool, 1-4 sculpt type, Shift inverts, Ctrl+Z undo stroke." }));
    }

    render_npc(body) {
        const c = this.core, N = c.npcs, i = this.npcInfo;
        if (!i) { body.appendChild(h("div", { text: "Click an NPC in the view or pick one in the Explorer NPCs tab." })); return; }
        body.appendChild(h("div", { style: "font-weight:bold;margin-bottom:4px", text: "NPC #" + i.id + " " + i.name }));
        const pos = i.pos.map(v => h("input", { class: "mped-input num", value: num(v) }));
        const ang = h("input", { class: "mped-input num", value: i.angle });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Pos" })].concat(pos)));
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Angle" }), ang, btn("Apply", () => N.setPose(i.key, pos.map(p => parseFloat(p.value) || 0), parseInt(ang.value, 10) || 0), "small")]));
        const type = h("input", { class: "mped-input num", value: i.type });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Type" }), type, btn("Set", () => N.setType(i.key, parseInt(type.value, 10) || i.type), "small")]));
        const eff = h("input", { class: "mped-input num", value: i.effect });
        body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: "Icon FX" }), eff, btn("Set", () => N.setEffect(i.key, parseInt(eff.value, 10) || 0), "small")]));
        body.appendChild(slider("Scale", 0.2, 5, 0.05, i.scale, v => N.setScale(i.key, v)));
        const sh = h("input", { type: "checkbox" }); sh.checked = i.show; sh.addEventListener("change", () => N.setShow(i.key, sh.checked));
        body.appendChild(h("div", { class: "mped-frow" }, [sh, h("label", { text: "Show (in game)" })]));
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Fly", () => N.flyTo(i.key), "small"), btn("Clone", () => N.clone(i.key), "small"), btn("Delete", () => { if (confirm("Delete NPC #" + i.id + "?")) N.remove(i.key); }, "small danger"),
            btn("Nudge -X", () => N.nudge(i.key, -0.5, 0, 0), "small"), btn("+X", () => N.nudge(i.key, 0.5, 0, 0), "small"), btn("-Z", () => N.nudge(i.key, 0, 0, -0.5), "small"), btn("+Z", () => N.nudge(i.key, 0, 0, 0.5), "small"),
            btn("-Y", () => N.nudge(i.key, 0, -0.25, 0), "small"), btn("+Y", () => N.nudge(i.key, 0, 0.25, 0), "small")]));
    }

    renderSelected() {
        const c = this.core;
        const sel = this.selection;
        if (this.npcInfo) { this.open.npc = true; this.renderPanel("npc"); }
        else if (this.panelEls.npc && !c.npcs.selected) this.panelEls.npc.style.display = "none";
        let p = this.panelEls.selected;
        if (!sel.length && c.edit.regionTarget() < 0 && c.edit.waterTarget() < 0) { if (p) p.style.display = "none"; return; }
        if (!p) {
            p = h("div", { class: "mped-panel mped-sel-panel" });
            const selHead = h("h5", {}, [h("span", { text: "SELECTED" }), h("span", { class: "spacer" }), btn("x", () => c.edit.clearSelection(), "small")]);
            p.append(selHead, h("div", { class: "body" }));
            this.makeDraggable(p, selHead);
            this.q("#mped-panels").appendChild(p);
            this.panelEls.selected = p;
        }
        p.style.display = "";
        const head = p.querySelector("h5 span");
        const body = p.querySelector(".body");
        body.innerHTML = "";
        if (!sel.length) {
            const wi = c.edit.waterTarget();
            if (wi >= 0) {
                const wd = c.water.defs[wi];
                head.textContent = "SELECTED: " + (wd.name || wd.id);
                body.appendChild(h("div", { text: "Water plane. Use the gizmo or the Water panel." }));
                body.appendChild(h("div", { class: "mped-brow" }, [btn("Delete", () => c.edit.deleteSelected(), "small danger"), btn("Clone", () => c.edit.cloneSelected(), "small"), btn("Deselect", () => c.water.select(-1), "small")]));
                return;
            }
            head.textContent = "SELECTED: region box"; body.appendChild(h("div", { text: "Use the gizmo or the Regions panel." })); return;
        }
        const first = sel[0];
        head.textContent = "SELECTED: " + first.name + (sel.length > 1 ? " (+" + (sel.length - 1) + " more)" : "");
        const trs = c.edit.trsOf(first.id) || { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] };
        const mk = (label, arr) => { const ins = arr.map(v => h("input", { class: "mped-input num", value: num(v) })); body.appendChild(h("div", { class: "mped-frow" }, [h("label", { text: label })].concat(ins))); return ins; };
        const pi = mk("Pos", trs.pos), ri = mk("Rot", trs.rot), si = mk("Scl", trs.scale);
        this.trsInputs = { pos: pi, rot: ri, scale: si, all: pi.concat(ri, si) };
        const apply = () => c.edit.setTrs(first.id, { pos: pi.map(x => parseFloat(x.value) || 0), rot: ri.map(x => parseFloat(x.value) || 0), scale: si.map(x => parseFloat(x.value) || 1) });
        for (const inp of pi.concat(ri, si)) { inp.addEventListener("keydown", e => { if (e.key === "Enter") apply(); }); inp.addEventListener("focus", () => { c.textFocused = true; }); inp.addEventListener("blur", () => { c.textFocused = false; }); }
        body.appendChild(h("div", { class: "mped-brow" }, [btn("Apply", apply, "small"), btn("Delete", () => c.edit.deleteSelected(), "small danger"), btn("Clone", () => c.edit.cloneSelected(), "small"), btn("Deselect", () => c.edit.clearSelection(), "small"), btn("Frame (F)", () => c.edit.frameSelection(), "small"),
            sel.some(s => s.fx) ? btn("Play FX", () => { for (const s of sel) if (s.fx) c.playFx(s.id); }, "small on") : null]));
        const tog = (label, flag, on) => { const cb = h("input", { type: "checkbox" }); cb.checked = on; cb.addEventListener("change", () => { for (const s of sel) c.edit.setFlag(s.id, flag, cb.checked); }); return h("div", { class: "mped-frow" }, [cb, h("label", { text: label })]); };
        body.appendChild(h("div", { style: "display:flex;gap:12px" }, [tog("Cast Shadow", "shadow", !first.noShadow), tog("Enable Collision", "collision", !first.noCollision), tog("Show (in game)", "hidden", !first.hidden)]));
        const matBox = h("details", { style: "margin-top:4px" });
        const matSum = h("summary", { style: "cursor:pointer;font-size:11px;color:#9fe6ff", text: "Materials" });
        matBox.appendChild(matSum);
        const matBody = h("div", { style: "max-height:180px;overflow:auto" });
        matBox.appendChild(matBody);
        const fillMats = () => {
            if (matBody.dataset.done) return;
            matBody.dataset.done = "1";
            const mats = c.materialInfo(first.id);
            matSum.textContent = "Materials (" + mats.length + ")";
            for (const m of mats) {
                const row = h("div", { style: "display:flex;gap:6px;align-items:flex-start;border-top:1px solid #1f4c5c;padding:3px 0" });
                const texCol = h("div", { style: "display:flex;gap:4px;flex-wrap:wrap" });
                for (const t of m.textures) {
                    const cell = h("div", { style: "width:52px;text-align:center;font-size:9px" , title: t.slot + " " + t.name + " " + t.width + "x" + t.height + (t.bundle ? " " + t.bundle : "") },
                        [t.thumb ? h("img", { src: t.thumb, style: "width:48px;height:48px;border:1px solid #2a7a92;border-radius:2px" }) : h("div", { style: "width:48px;height:48px;background:#123" }),
                         h("div", { style: "white-space:nowrap;overflow:hidden;text-overflow:ellipsis", text: t.name || t.slot })]);
                    texCol.appendChild(cell);
                }
                const o = m.override || {};
                if (m.water) {
                    const look = Object.assign({ horizon: m.water.horizon.slice(), foam: m.water.foam.slice(), scale: m.water.scale, speed: m.water.speed.slice() }, o.water || {});
                    look.horizon = look.horizon.slice(); look.foam = look.foam.slice(); look.speed = look.speed.slice();
                    const wctl = h("div", { style: "flex:1;font-size:11px" }, [
                        h("div", { text: m.name || "(water)" }),
                        h("div", { class: "dim", style: "font-size:10px", text: "water shader" + (m.bundle ? " | " + m.bundle : "") + (o.water ? " | recoloured" : "") })
                    ]);
                    this.waterLookRows(wctl, look, l => c.edit.setOverride(first.id, m.name, { water: l }));
                    wctl.appendChild(h("div", { class: "mped-brow" }, [o.water ? btn("Reset", () => c.edit.setOverride(first.id, m.name, null).then(() => this.renderSelected()), "small warn") : null]));
                    row.append(wctl, texCol);
                    matBody.appendChild(row);
                    continue;
                }
                const color = h("input", { type: "color", value: Array.isArray(o.color) ? "#" + o.color.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, "0")).join("") : "#ffffff" });
                color.addEventListener("input", () => { const v = color.value; c.edit.setOverride(first.id, m.name, { color: [parseInt(v.slice(1, 3), 16) / 255, parseInt(v.slice(3, 5), 16) / 255, parseInt(v.slice(5, 7), 16) / 255] }); });
                const tr = h("input", { type: "checkbox" }); tr.checked = !!o.transparent;
                tr.addEventListener("change", () => c.edit.setOverride(first.id, m.name, { transparent: tr.checked }));
                const ds = h("input", { type: "checkbox" }); ds.checked = !!o.doubleSide;
                ds.addEventListener("change", () => c.edit.setOverride(first.id, m.name, { doubleSide: ds.checked }));
                const op = h("input", { type: "range", min: 0, max: 1, step: 0.01, value: typeof o.opacity === "number" ? o.opacity : 1, style: "width:70px" });
                op.addEventListener("input", () => c.edit.setOverride(first.id, m.name, { opacity: parseFloat(op.value) }));
                const shSel = h("select", { class: "mped-input", style: "width:auto" });
                shSel.appendChild(h("option", { value: "", text: "original shader" }));
                for (const k of (c.E.FFMap.OverlayCustom.SHADER_KINDS || [])) shSel.appendChild(h("option", { value: k, text: k }));
                shSel.value = o.shader || "";
                shSel.addEventListener("change", () => c.edit.setOverride(first.id, m.name, { shader: shSel.value || undefined }).then(() => this.renderSelected()));
                const ctl = h("div", { style: "flex:1;font-size:11px" }, [
                    h("div", { text: m.name || "(unnamed)" }),
                    h("div", { class: "mped-frow" }, [h("label", { text: "Shader" }), shSel]),
                    h("div", { class: "dim", style: "font-size:10px", text: m.shader + (m.bundle ? " | " + m.bundle : "") + (o.texture !== undefined ? " | tex: " + (o.texture ? c.custom.refLabel(o.texture) : "none") : "") }),
                    h("div", { class: "mped-frow" }, [h("label", { text: "Tint" }), color, h("label", { text: "Opacity" }), op]),
                    h("div", { class: "mped-frow" }, [tr, h("label", { text: "Transparent" }), ds, h("label", { text: "Double sided" })]),
                    h("div", { class: "mped-brow" }, [
                        btn("Texture...", () => this.textureChooser(tn => c.edit.setOverride(first.id, m.name, { texture: tn }).then(() => this.renderSelected())), "small"),
                        btn("No texture", () => c.edit.setOverride(first.id, m.name, { texture: "" }).then(() => this.renderSelected()), "small"),
                        m.override ? btn("Reset", () => c.edit.setOverride(first.id, m.name, null).then(() => this.renderSelected()), "small warn") : null])
                ]);
                row.append(ctl, texCol);
                matBody.appendChild(row);
            }
            if (!mats.length) matBody.appendChild(h("div", { style: "font-size:11px", text: "No material on this node." }));
        };
        matBox.addEventListener("toggle", () => { if (matBox.open) fillMats(); });
        if (this.matsOpen) { matBox.open = true; fillMats(); }
        matBox.addEventListener("toggle", () => { this.matsOpen = matBox.open; });
        body.appendChild(matBox);
        const g = c.edit.groupOf(first.id);
        body.appendChild(h("div", { class: "mped-brow" }, [sel.length > 1 ? btn("Group (" + sel.length + ")", () => c.edit.groupSelection(), "small") : null, g ? btn("Ungroup", () => c.edit.ungroupSelection(), "small") : null,
            h("span", { class: "dim", style: "font-size:11px", text: first.id + (first.added ? " (added)" : "") })]));
    }

    refreshDiag() {
        if (!this.open.diag) return;
        const c = this.core, d = this.q("#mped-diag");
        if (!c || !d) return;
        const cam = c.gameCam();
        const w = c.world;
        d.textContent = "cam " + num(cam.x) + " " + num(cam.y) + " " + num(cam.z) + "\nfps " + (w.loop ? w.loop.fps : "?") + "\nloaded dongs " + c.map.loadedCount() +
            "\nselection " + c.edit.selection.length + "\nundo " + c.edit.undoStack.length + " redo " + c.edit.redoStack.length +
            "\ncollision boxes " + (c.collision.count || 0) + "\ntool " + c.tool + " mode " + c.mode + (c.dirty ? "\nUNSAVED" : "");
    }
}
