/* The properties panel. Schema-driven: each element type lists its editable
 * fields as (path, kind) pairs and the builders below turn those into inputs.
 * Everything commits on 'change' (blur/Enter), so typing never fights the
 * re-render that follows a commit. The raw-JSON editor is the escape hatch
 * for the long tail (icon captions, label metrics, wrap...) so the form can
 * stay small while the document format stays fully reachable.
 */

import { esc, toast, modal, closeModal } from "./env.js";

function getPath(obj, path) {
    const parts = path.split(".");
    let v = obj;
    for (const p of parts) {
        if (v == null) return undefined;
        v = v[p];
    }
    return v;
}

function setPath(obj, path, value) {
    const parts = path.split(".");
    let v = obj;
    for (let i = 0; i < parts.length - 1; i++) {
        if (typeof v[parts[i]] !== "object" || v[parts[i]] === null) v[parts[i]] = {};
        v = v[parts[i]];
    }
    if (value === undefined) delete v[parts[parts.length - 1]];
    else v[parts[parts.length - 1]] = value;
}

const ANCHORS = ["UpperLeft", "UpperCenter", "UpperRight", "MiddleLeft",
    "MiddleCenter", "MiddleRight", "LowerLeft", "LowerCenter", "LowerRight"];
const BOARD_ANCHORS = ["Center", "TopLeft", "TopRight", "BottomLeft",
    "BottomRight", "MiddleLeft", "MiddleRight"];

// field kinds: how one path renders and parses
const K = {
    text: p => ({ p, kind: "text" }),
    area: p => ({ p, kind: "area" }),
    num: (p, step) => ({ p, kind: "num", step: step || 1 }),
    bool: p => ({ p, kind: "bool" }),
    color: p => ({ p, kind: "color" }),
    anchor: p => ({ p, kind: "anchor" }),
    tex: p => ({ p, kind: "tex" }),
    slice: p => ({ p, kind: "slice" }),
    pad: p => ({ p, kind: "pad" }),
    font: p => ({ p, kind: "font" }),
    sound: p => ({ p, kind: "sound" }),
    // the item picker's own row: it edits itemType + itemId together, so it
    // names no single path of its own
    item: () => ({ p: "itemId", kind: "item" })
};

const BUTTON_FIELDS = [
    K.text("text"),
    K.tex("style.normal"), K.tex("style.hover"), K.tex("style.active"),
    K.slice("style.slice"),
    K.num("style.fontSize"), K.font("style.font"),
    K.color("style.textColor"), K.color("style.hoverTextColor"), K.color("style.activeTextColor"),
    K.anchor("style.anchor"), K.pad("style.padding"), K.sound("style.sound")
];

const SCHEMAS = {
    group: [],                  // a container: Rect Transform is all it has
    sliced: [K.tex("texture"), K.slice("slice")],
    image: [K.tex("texture")],
    label: [K.area("text"), K.num("style.size"), K.font("style.font"),
        K.color("style.color"), K.anchor("style.anchor"), K.bool("style.wrap")],
    button: BUTTON_FIELDS,
    repeat: BUTTON_FIELDS,
    field: [K.tex("background"), K.slice("slice"), K.text("placeholder"),
        K.bool("password"), K.num("maxLength"),
        K.num("style.size"), K.color("style.color"),
        K.num("hintStyle.size"), K.color("hintStyle.color")],
    input: [K.num("maxLength"), K.num("style.size"), K.color("style.color"), K.anchor("style.anchor")],
    checkbox: [K.text("text"), K.bool("value"), K.num("style.boxSize"),
        K.tex("style.normal"), K.tex("style.hover"),
        K.tex("style.onNormal"), K.tex("style.onHover"),
        K.num("style.fontSize"), K.color("style.textColor"), K.color("style.onTextColor")],
    toggle: [K.bool("value"), K.slice("style.slice"),
        K.tex("style.normal"), K.tex("style.hover"), K.tex("style.active"),
        K.tex("style.onNormal"), K.tex("style.onHover"), K.tex("style.onActive")],
    /* An item names itself the way the shard does: (type, id, opt). `opt` is a
     * stack's count for a general item or a crate, and the enchant level PLUS
     * ONE (packed with the combi id above it) for a piece of equipment. */
    item: [K.item(), K.num("itemType"), K.num("itemId"), K.num("opt"), K.bool("popup")],
    slider: [K.num("min", 0.1), K.num("max", 0.1), K.num("value", 0.05),
        K.color("style.trackColor"), K.num("style.trackHeight"),
        K.num("style.thumbWidth"), K.num("style.thumbHeight"),
        K.tex("style.thumb"), K.tex("style.thumbHover")]
};

function labelFor(path) {
    const tail = path.split(".").pop();
    return tail.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

/* ctx: {
 *   getState()            -> EditorState
 *   apply(label, fn)      commit a doc mutation and refresh everything
 *   openPicker(cur, cb)   the asset picker modal
 *   texInfo(path)         -> Promise<{url, size}> for the little art preview
 * } */
export function createInspector(container, ctx) {
    let renderSeq = 0;

    /* Live editing: every keystroke lands in the document and on the canvas
     * immediately; the undo entry is the snapshot from BEFORE the first
     * keystroke, committed once when the field settles (change/blur). */
    let liveSnap = null;

    function liveMutate(id, fn) {
        if (!ctx.mutateLive) return;
        if (liveSnap === null) liveSnap = ctx.beginLive();
        ctx.mutateLive(doc => {
            const hit = ctx.tree.locate(doc, id);
            if (hit) fn(hit.arr[hit.index]);
        });
    }

    function liveFinish(id, label, fn) {
        liveMutate(id, fn);
        const snap = liveSnap;
        liveSnap = null;
        ctx.commitLive(label, snap);
    }

    function row(label, inner) {
        return `<div class="uie-row"><label>${esc(label)}</label><div class="uie-val">${inner}</div></div>`;
    }

    function numInput(id, value, step) {
        return `<input type="number" id="${id}" step="${step}" value="${value === undefined ? "" : esc(value)}">`;
    }

    function render() {
        const st = ctx.getState();
        const seq = ++renderSeq;
        if (!st) { container.innerHTML = ""; return; }
        const sel = st.selected();

        if (sel.length === 0) renderDoc(st);
        else if (sel.length === 1) renderElement(st, sel[0], seq);
        else renderMulti(st, sel);
    }

    /* -------------------------------------------------- document settings */

    function renderDoc(st) {
        const d = st.doc;
        container.innerHTML = `
            <h3>Document</h3>
            ${row("name", `<input type="text" id="uie-doc-name" value="${esc(d.name)}">`)}
            <div class="uie-row"><label>board</label><div class="uie-val uie-rect">
                ${["x", "y", "w", "h"].map(k =>
                    `<input type="number" data-board="${k}" value="${d.board[k]}">`).join("")}
            </div></div>
            ${row("anchor", `<select id="uie-doc-anchor">${BOARD_ANCHORS.map(a =>
                `<option${a === (d.anchor || "Center") ? " selected" : ""}>${a}</option>`).join("")}</select>`)}
            <p class="muted small">The board is the panel's design rect on the game's
            1024x768 reference screen; the anchor is how it follows the window edge,
            exactly like GUIAnchorUtility.AnchorRect. Click an element on the canvas
            (or in the list) to edit it here.</p>`;

        container.querySelector("#uie-doc-name").addEventListener("change", e => {
            ctx.apply("rename", doc => { doc.name = e.target.value.trim() || doc.name; });
        });
        container.querySelector("#uie-doc-anchor").addEventListener("change", e => {
            ctx.apply("anchor", doc => { doc.anchor = e.target.value; });
        });
        for (const inp of container.querySelectorAll("[data-board]")) {
            inp.addEventListener("change", e => {
                const k = e.target.dataset.board;
                const v = Number(e.target.value);
                if (!isFinite(v)) return;
                ctx.apply("board", doc => { doc.board[k] = v; });
            });
        }
    }

    /* --------------------------------------------------- one element */

    function renderElement(st, el, seq) {
        const fields = SCHEMAS[el.type] || [];
        let html = `
            <h3>${esc(el.id)} <span class="uie-type-tag">${esc(el.type)}</span></h3>
            <details class="uie-sec" open><summary>Rect Transform</summary>
            ${row("name", `<input type="text" id="uie-el-id" value="${esc(el.id)}">`)}
            <div class="uie-row"><label>x / y</label><div class="uie-val uie-rect">
                ${["x", "y"].map(k =>
                    `<input type="number" data-rect="${k}" value="${el.rect[k]}">`).join("")}
            </div></div>
            <div class="uie-row"><label>w / h</label><div class="uie-val uie-rect">
                ${["w", "h"].map(k =>
                    `<input type="number" data-rect="${k}" value="${el.rect[k]}">`).join("")}
            </div></div>
            <div class="uie-row"><label>rotation °</label><div class="uie-val">
                <input type="number" id="uie-el-rot" step="1" value="${Number(el.rotation) || 0}">
            </div></div>
            </details>
            <details class="uie-sec" open><summary>Properties</summary>`;

        for (const f of fields) {
            const v = getPath(el, f.p);
            const id = "uie-f-" + f.p.replace(/\./g, "-");
            switch (f.kind) {
                case "text":
                    html += row(labelFor(f.p), `<input type="text" id="${id}" value="${esc(v ?? "")}">`);
                    break;
                case "area":
                    html += row(labelFor(f.p), `<textarea id="${id}" rows="2">${esc(v ?? "")}</textarea>`);
                    break;
                case "num":
                    html += row(labelFor(f.p), numInput(id, v, f.step));
                    break;
                case "bool":
                    html += row(labelFor(f.p), `<input type="checkbox" id="${id}"${v ? " checked" : ""}>`);
                    break;
                case "color":
                    html += row(labelFor(f.p),
                        `<input type="text" id="${id}" class="uie-color-text" value="${esc(v ?? "")}">` +
                        `<input type="color" id="${id}-pick" title="pick">`);
                    break;
                case "anchor":
                    html += row(labelFor(f.p), `<select id="${id}"><option value=""></option>${ANCHORS.map(a =>
                        `<option${a === v ? " selected" : ""}>${a}</option>`).join("")}</select>`);
                    break;
                case "font":
                    html += row("font", `<select id="${id}">
                        <option value=""${!v ? " selected" : ""}>display (Jefferies)</option>
                        <option value="var(--font-body)"${v === "var(--font-body)" ? " selected" : ""}>body (ChaletBook)</option>
                    </select>`);
                    break;
                case "sound":
                    html += row("sound", `<select id="${id}">
                        <option value="default"${(v === undefined || v === "default") ? " selected" : ""}>default click</option>
                        <option value=""${v === "" ? " selected" : ""}>silent</option>
                    </select>`);
                    break;
                case "tex":
                    html += `<div class="uie-row"><label>${esc(labelFor(f.p))}</label>
                        <div class="uie-val uie-tex" data-tex="${esc(f.p)}">
                            <img class="uie-tex-thumb" id="${id}-thumb" alt="">
                            <span class="uie-tex-name" title="${esc(v ?? "")}">${esc(v ? v.split("/").pop() : "(none)")}</span>
                            <button class="btn small" data-pick="${esc(f.p)}">pick</button>
                            <button class="btn small ghost" data-clear="${esc(f.p)}">x</button>
                        </div></div>`;
                    break;
                case "item":
                    html += `<div class="uie-row"><label>item</label>
                        <div class="uie-val uie-tex">
                            <img class="uie-tex-thumb" id="uie-f-item-thumb" alt="">
                            <span class="uie-tex-name" id="uie-f-item-name">(loading…)</span>
                            <button class="btn small" id="uie-f-item-pick">pick</button>
                        </div></div>`;
                    break;
                case "slice":
                case "pad": {
                    const arr = Array.isArray(v) ? v : [0, 0, 0, 0];
                    html += `<div class="uie-row"><label>${esc(labelFor(f.p))} (l r t b)</label>
                        <div class="uie-val uie-rect">
                        ${arr.map((n, i) => `<input type="number" data-arr4="${esc(f.p)}" data-i="${i}" value="${n}">`).join("")}
                        </div></div>`;
                    break;
                }
            }
        }

        html += `</details>
            <details class="uie-sec" open><summary>Order &amp; Actions</summary>
            <div class="uie-btnrow">
                <button class="btn small" id="uie-el-front">to front</button>
                <button class="btn small" id="uie-el-up">up</button>
                <button class="btn small" id="uie-el-down">down</button>
                <button class="btn small" id="uie-el-back">to back</button>
            </div>
            <div class="uie-btnrow">
                <button class="btn small" id="uie-el-dup">duplicate</button>
                <button class="btn small" id="uie-el-json">edit JSON</button>
                <button class="btn small danger" id="uie-el-del">delete</button>
            </div>
            </details>`;
        container.innerHTML = html;

        // ---- wiring
        container.querySelector("#uie-el-id").addEventListener("change", e => {
            const raw = e.target.value.trim().replace(/[^A-Za-z0-9_]/g, "");
            const id0 = el.id;
            if (!raw || raw === id0) { e.target.value = id0; return; }
            ctx.apply("rename element", doc => {
                let taken = false;
                ctx.tree.walkTree(doc.elements, x => { if (x.id === raw) taken = true; });
                const hit = ctx.tree.locate(doc, id0);
                if (hit && !taken) hit.arr[hit.index].id = raw;
            });
        });

        for (const inp of container.querySelectorAll("[data-rect]")) {
            const put = e => x => {
                const v = Number(e.target.value);
                if (isFinite(v)) x.rect[e.target.dataset.rect] = v;
            };
            inp.addEventListener("input", e => liveMutate(el.id, put(e)));
            inp.addEventListener("change", e => liveFinish(el.id, "rect", put(e)));
        }
        {
            const rot = container.querySelector("#uie-el-rot");
            const put = e => x => {
                const v = Number(e.target.value);
                if (!isFinite(v)) return;
                if (v) x.rotation = v; else delete x.rotation;
            };
            rot.addEventListener("input", e => liveMutate(el.id, put(e)));
            rot.addEventListener("change", e => liveFinish(el.id, "rotation", put(e)));
        }

        for (const f of fields) {
            const id = "uie-f-" + f.p.replace(/\./g, "-");
            const node = container.querySelector("#" + id);
            switch (f.kind) {
                case "text": case "area": {
                    const put = e => x => setPath(x, f.p, e.target.value);
                    node.addEventListener("input", e => liveMutate(el.id, put(e)));
                    node.addEventListener("change", e => liveFinish(el.id, f.p, put(e)));
                    break;
                }
                case "num": {
                    const put = e => x => {
                        const v = Number(e.target.value);
                        if (isFinite(v)) setPath(x, f.p, v);
                    };
                    node.addEventListener("input", e => liveMutate(el.id, put(e)));
                    node.addEventListener("change", e => liveFinish(el.id, f.p, put(e)));
                    break;
                }
                case "bool":
                    node.addEventListener("change", e =>
                        mutate(el.id, f.p, x => setPath(x, f.p, e.target.checked)));
                    break;
                case "anchor": case "sound":
                    node.addEventListener("change", e =>
                        mutate(el.id, f.p, x => setPath(x, f.p, e.target.value || undefined)));
                    break;
                case "font":
                    node.addEventListener("change", e =>
                        mutate(el.id, f.p, x => setPath(x, f.p, e.target.value || undefined)));
                    break;
                case "color": {
                    const put = e => x => setPath(x, f.p, e.target.value);
                    node.addEventListener("input", e => liveMutate(el.id, put(e)));
                    node.addEventListener("change", e => liveFinish(el.id, f.p, put(e)));
                    const pick = container.querySelector("#" + id + "-pick");
                    // seed the swatch from an rgb()/hex value where possible
                    const m = /rgb\s*\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/.exec(node.value)
                        || (/^#([0-9a-f]{6})$/i.test(node.value) ? null : undefined);
                    if (m) pick.value = "#" + [m[1], m[2], m[3]]
                        .map(n => (+n).toString(16).padStart(2, "0")).join("");
                    else if (m === null) pick.value = node.value;
                    // the swatch drags live too, straight onto the canvas
                    pick.addEventListener("input", e => {
                        node.value = e.target.value;
                        liveMutate(el.id, put(e));
                    });
                    pick.addEventListener("change", e => liveFinish(el.id, f.p, put(e)));
                    break;
                }
                case "item": {
                    const nameEl = container.querySelector("#uie-f-item-name");
                    const imgEl = container.querySelector("#uie-f-item-thumb");
                    if (ctx.itemSummary) ctx.itemSummary(el.itemType, el.itemId, el.opt)
                        .then(info => {
                            if (seq !== renderSeq || !nameEl.isConnected) return;
                            if (!info) { nameEl.textContent = "(not in the tables)"; return; }
                            nameEl.textContent = info.name;
                            nameEl.title = info.description || info.name;
                            if (info.icon) ctx.texInfo(info.icon).then(t => {
                                if (seq === renderSeq && t && t.url && imgEl.isConnected)
                                    imgEl.src = t.url;
                            });
                        });
                    container.querySelector("#uie-f-item-pick").addEventListener("click", () => {
                        if (!ctx.openItemPicker) return;
                        ctx.openItemPicker({ type: el.itemType, id: el.itemId }, pick => {
                            ctx.apply("pick item", doc => {
                                const hit = ctx.tree.locate(doc, el.id);
                                if (!hit) return;
                                const x = hit.arr[hit.index];
                                x.itemType = pick.type;
                                x.itemId = pick.id;
                            });
                        });
                    });
                    break;
                }
                case "tex": {
                    const cur = getPath(el, f.p);
                    if (cur) ctx.texInfo(cur).then(info => {
                        if (seq !== renderSeq || !info || !info.url) return;
                        const img = container.querySelector("#" + id + "-thumb");
                        if (img) {
                            img.src = info.url;
                            if (info.size) img.title = info.size.w + " x " + info.size.h;
                        }
                    });
                    break;
                }
            }
        }

        for (const inp of container.querySelectorAll("[data-arr4]")) {
            const put = e => x => {
                const p = e.target.dataset.arr4, i = Number(e.target.dataset.i);
                const v = Number(e.target.value);
                if (!isFinite(v)) return;
                const arr = Array.isArray(getPath(x, p)) ? getPath(x, p).slice() : [0, 0, 0, 0];
                arr[i] = v;
                setPath(x, p, arr);
            };
            inp.addEventListener("input", e => liveMutate(el.id, put(e)));
            inp.addEventListener("change", e =>
                liveFinish(el.id, e.target.dataset.arr4, put(e)));
        }

        for (const btn of container.querySelectorAll("[data-pick]")) {
            btn.addEventListener("click", () => {
                const p = btn.dataset.pick;
                ctx.openPicker(getPath(el, p), path =>
                    mutate(el.id, p, x => setPath(x, p, path)));
            });
        }
        for (const btn of container.querySelectorAll("[data-clear]")) {
            btn.addEventListener("click", () => {
                const p = btn.dataset.clear;
                mutate(el.id, p, x => setPath(x, p, undefined));
            });
        }

        // order moves within the element's OWN parent (sibling order)
        const order = (label, fn) => ctx.apply(label, doc => {
            const hit = ctx.tree.locate(doc, el.id);
            if (!hit) return;
            fn(hit.arr, hit.index);
        });
        container.querySelector("#uie-el-front").addEventListener("click", () =>
            order("to front", (a, i) => a.push(a.splice(i, 1)[0])));
        container.querySelector("#uie-el-back").addEventListener("click", () =>
            order("to back", (a, i) => a.unshift(a.splice(i, 1)[0])));
        container.querySelector("#uie-el-up").addEventListener("click", () =>
            order("up", (a, i) => { if (i < a.length - 1) a.splice(i + 1, 0, a.splice(i, 1)[0]); }));
        container.querySelector("#uie-el-down").addEventListener("click", () =>
            order("down", (a, i) => { if (i > 0) a.splice(i - 1, 0, a.splice(i, 1)[0]); }));

        container.querySelector("#uie-el-dup").addEventListener("click", () => ctx.duplicateSelection());
        container.querySelector("#uie-el-del").addEventListener("click", () => ctx.deleteSelection());
        container.querySelector("#uie-el-json").addEventListener("click", () => editJson(el.id));
    }

    function mutate(id, label, fn) {
        ctx.apply(label, doc => {
            const hit = ctx.tree.locate(doc, id);
            if (hit) fn(hit.arr[hit.index]);
        });
    }

    /* ------------------------------------------------ multi-selection */

    function renderMulti(st, sel) {
        container.innerHTML = `
            <h3>${sel.length} elements</h3>
            <div class="uie-btnrow">
                <button class="btn small" data-align="left">left</button>
                <button class="btn small" data-align="hcenter">h-center</button>
                <button class="btn small" data-align="right">right</button>
            </div>
            <div class="uie-btnrow">
                <button class="btn small" data-align="top">top</button>
                <button class="btn small" data-align="vcenter">v-center</button>
                <button class="btn small" data-align="bottom">bottom</button>
            </div>
            <div class="uie-btnrow">
                <button class="btn small" data-align="hdist">distribute&nbsp;h</button>
                <button class="btn small" data-align="vdist">distribute&nbsp;v</button>
            </div>
            <div class="uie-btnrow">
                <button class="btn small" data-align="samew">same width</button>
                <button class="btn small" data-align="sameh">same height</button>
            </div>
            <div class="uie-btnrow">
                <button class="btn small" id="uie-el-dup">duplicate</button>
                <button class="btn small danger" id="uie-el-del">delete</button>
            </div>
            <p class="muted small">Alignment uses the FIRST selected element as the
            reference. Shift-click to build the selection in order.</p>`;

        for (const btn of container.querySelectorAll("[data-align]")) {
            btn.addEventListener("click", () => align(btn.dataset.align));
        }
        container.querySelector("#uie-el-dup").addEventListener("click", () => ctx.duplicateSelection());
        container.querySelector("#uie-el-del").addEventListener("click", () => ctx.deleteSelection());
    }

    function align(mode) {
        const st = ctx.getState();
        const ids = st.selection.slice();
        ctx.apply("align " + mode, doc => {
            const els = ids.map(id => {
                const hit = ctx.tree.locate(doc, id);
                return hit ? hit.arr[hit.index] : null;
            }).filter(Boolean);
            if (els.length < 2) return;
            const ref = els[0].rect;
            if (mode === "left") els.forEach(e => e.rect.x = ref.x);
            if (mode === "right") els.forEach(e => e.rect.x = ref.x + ref.w - e.rect.w);
            if (mode === "hcenter") els.forEach(e => e.rect.x = ref.x + (ref.w - e.rect.w) / 2);
            if (mode === "top") els.forEach(e => e.rect.y = ref.y);
            if (mode === "bottom") els.forEach(e => e.rect.y = ref.y + ref.h - e.rect.h);
            if (mode === "vcenter") els.forEach(e => e.rect.y = ref.y + (ref.h - e.rect.h) / 2);
            if (mode === "samew") els.forEach(e => e.rect.w = ref.w);
            if (mode === "sameh") els.forEach(e => e.rect.h = ref.h);
            if (mode === "hdist" || mode === "vdist") {
                const axis = mode === "hdist" ? "x" : "y";
                const size = mode === "hdist" ? "w" : "h";
                const sorted = els.slice().sort((a, b) => a.rect[axis] - b.rect[axis]);
                const first = sorted[0].rect, last = sorted[sorted.length - 1].rect;
                const span = (last[axis] + last[size]) - first[axis];
                const total = sorted.reduce((s, e) => s + e.rect[size], 0);
                const gap = (span - total) / (sorted.length - 1);
                let cursor = first[axis];
                for (const e of sorted) { e.rect[axis] = Math.round(cursor); cursor += e.rect[size] + gap; }
            }
        });
    }

    /* --------------------------------------------------- raw JSON modal */

    function editJson(id) {
        const st = ctx.getState();
        const el = st.find(id);
        if (!el) return;
        modal(`
            <h3>Element JSON</h3>
            <textarea id="uie-json-area" class="uie-json" spellcheck="false">${esc(JSON.stringify(el, null, 2))}</textarea>
            <div class="uie-btnrow">
                <button class="btn" id="uie-json-ok">Apply</button>
                <button class="btn ghost" id="uie-json-cancel">Cancel</button>
            </div>`, true);
        document.querySelector("#uie-json-cancel").addEventListener("click", closeModal);
        document.querySelector("#uie-json-ok").addEventListener("click", () => {
            let parsed;
            try {
                parsed = JSON.parse(document.querySelector("#uie-json-area").value);
            } catch (err) {
                toast("bad JSON: " + err.message, "err");
                return;
            }
            if (!parsed || typeof parsed !== "object" || !parsed.rect || !parsed.type) {
                toast("an element needs at least { type, rect }", "err");
                return;
            }
            ctx.apply("edit JSON", doc => {
                const hit = ctx.tree.locate(doc, id);
                if (!hit) return;
                parsed.id = parsed.id || id;
                hit.arr[hit.index] = parsed;
            });
            closeModal();
        });
    }

    return { render };
}
