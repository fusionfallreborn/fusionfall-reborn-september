/* The in-iframe half of the UI editor.
 *
 * Owns everything that must live inside the game's own environment: the
 * client modules (widgets/stage/textures/layout, imported live from
 * /game/client/), the Stage the document renders on, pointer interaction
 * (select / move / resize / marquee, with grid and smart-guide snapping), the
 * overlay drawing, texture enumeration for the asset picker, and the
 * read-only viewer for the client's existing Content modules.
 *
 * It owns NO document state: the parent panel holds the document and its
 * undo history. Live drags move DOM only; when a drag ends the new rects are
 * reported up (host.onEdit) and the parent commits them and pushes the whole
 * document back down through setDoc. That keeps one source of truth and makes
 * undo trivial.
 */

const params = new URLSearchParams(location.search);
const FF = params.get("ff") || "/game/";
const CLIENT = FF + "client/";
// The deployed client ships only its bundles; its modules live behind the admin
// gate, so the editor imports code from there and keeps fetching art, the page
// shell and the stylesheets from the client folder itself.
const SRC = "/api/admin/clientsrc/";

// how far (design px) a smart guide reaches, and the resize handles' hit size
const SMART_SNAP = 5;
const MIN_SIZE = 2;

let engine = null, stageMod = null, texturesMod = null, layoutMod = null;
let itemsMod = null;                 // client net/item-data.js, once the tables land

const state = {
    host: {},
    doc: null,
    mode: "edit",              // edit | preview | view
    tool: "move",              // select | move | rotate | scale (Unity Q/W/E/R)
    stage: null,
    built: null,               // { group, byId, list } from buildLayout
    selection: [],             // element ids, in selection order
    grid: { show: true, snap: true, step: 8, smart: true },
    hiddenIds: new Set(),      // editor-only visibility (the hierarchy's eye)
    drag: null,                // live pointer operation
    guides: [],                // [{axis:'x'|'y', pos}] while dragging
    marquee: null,             // {x0,y0,x1,y1} stage-local
    viewer: null,              // read-only module viewer state
    hoverBox: null             // view-mode measure box
};

const world = () => document.getElementById("world");
const overlay = () => document.getElementById("overlay");
const canvas = () => document.getElementById("overlay-canvas");

/* ------------------------------------------------------------------- boot */

let paths = null;

async function clientPaths() {
    if (paths) return paths;
    const res = await fetch("/api/admin/uilayouts/paths", { credentials: "same-origin" });
    if (!res.ok) throw new Error("the client module paths are not available (admin session expired?)");
    paths = await res.json();
    const styles = await import(SRC + paths.styles);
    await styles.applyFirst(CLIENT);
    if (paths.stylePiece) {
        const piece = Uint8Array.from(paths.stylePiece.match(/../g).map(b => parseInt(b, 16)));
        await styles.applyRest(piece, CLIENT);
    }
    return paths;
}

async function boot(opts) {
    state.host = (opts && opts.host) || {};
    const p = await clientPaths();
    const [eng, s, t, l] = await Promise.all([
        import(FF + "engine/p3wr9db.js"),
        import(SRC + p.stage),
        import(SRC + p.textures),
        import(SRC + p.layout)
    ]);
    engine = eng; stageMod = s; texturesMod = t; layoutMod = l;
    if (p.stylePiece) engine.FFRes.setDirect(p.stylePiece);
    engine.FFBundles.configure({ base: FF });
    await engine.FFText.ready();

    wireOverlay();
    window.addEventListener("resize", () => redraw());
    window.addEventListener("keydown", onKeyDown);
    setMode("edit");
    return api;
}
window.__uiedBoot = boot;

/* -------------------------------------------------------------- documents */

/* Every native path this session has decoded, so a blob URL found in the DOM
 * can be mapped back to the path that produced it (the derive step needs the
 * reverse direction UITextures never stores). */
const loadedPaths = new Set();

function loadTracked(paths) {
    for (const p of paths) if (typeof p === "string" && p) loadedPaths.add(p);
    return texturesMod.UITextures.load(paths);
}

function pathForUrl(url) {
    if (!url) return "";
    for (const p of loadedPaths) {
        if (texturesMod.UITextures.url(p) === url) return p;
    }
    return "";
}

/* The document as a flat, absolute-coordinate list, in draw order (DFS): a
 * `group` element nests its children in its own coordinates, so everything
 * that measures, hits or snaps works off this instead of the raw tree.
 * `hidden` is effective (an eye-closed ancestor hides the subtree). */
function flatten() {
    const out = [];
    const walk = (defs, ox, oy, hid, parentId) => {
        for (const d of (defs || [])) {
            const h = hid || state.hiddenIds.has(d.id);
            out.push({
                def: d, ax: ox + d.rect.x, ay: oy + d.rect.y,
                hidden: h, parentId
            });
            if (d.type === "group")
                walk(d.children, ox + d.rect.x, oy + d.rect.y, h, d.id);
        }
    };
    if (state.doc) walk(state.doc.elements, 0, 0, false, null);
    return out;
}

function flatEntry(id) {
    for (const en of flatten()) if (en.def.id === id) return en;
    return null;
}

function findDef(id) {
    const en = flatEntry(id);
    return en ? en.def : null;
}

// ids minus anything whose ancestor is also selected: moving a group already
// moves its children, so a child in the same selection would move twice
function normalizeIds(ids) {
    const set = new Set(ids);
    const out = [];
    for (const en of flatten()) {
        if (!set.has(en.def.id)) continue;
        let p = en.parentId, covered = false;
        while (p) {
            if (set.has(p)) { covered = true; break; }
            const pe = flatEntry(p);
            p = pe ? pe.parentId : null;
        }
        if (!covered) out.push(en.def.id);
    }
    return out;
}

// an absolute rect back into the element's parent-relative coordinates
function toRelative(id, absRect) {
    const en = flatEntry(id);
    if (!en) return absRect;
    const po = { x: en.ax - en.def.rect.x, y: en.ay - en.def.rect.y };
    return { x: absRect.x - po.x, y: absRect.y - po.y, w: absRect.w, h: absRect.h };
}

function destroyStage() {
    if (state.stage) { state.stage.destroy(); state.stage = null; }
    state.built = null;
    state.viewer = null;
    world().innerHTML = "";
}

async function setDoc(doc, opts) {
    state.doc = doc;
    state.viewer = null;
    const keep = !opts || opts.keepSelection !== false;
    await loadTracked(layoutMod.collectAssets(doc));
    destroyStage();
    state.doc = doc;                       // destroyStage cleared viewer only
    state.stage = new stageMod.Stage(world(), doc.board, doc.anchor || "Center");
    state.built = layoutMod.buildLayout(doc, state.stage);
    applyHiddenNow();
    reportMissingTextures();
    state.selection = keep ? state.selection.filter(id => findDef(id)) : [];
    // the stage positions itself synchronously, but fonts/layout may settle a
    // frame later; draw now and once more next frame
    redraw();
    requestAnimationFrame(redraw);
}

/* ------------------------------------------------------- mode / chrome */

function setMode(mode) {
    state.mode = mode;
    document.body.classList.toggle("uied-editing", mode !== "preview");
    overlay().style.pointerEvents = mode === "preview" ? "none" : "auto";
    if (mode === "preview") { state.selection = []; }
    redraw();
}

function setGrid(grid) {
    Object.assign(state.grid, grid);
    redraw();
}

function setBackdrop(bg) {
    document.body.classList.toggle("bg-checker", bg && bg.type === "checker");
    document.body.style.background = (bg && bg.type === "color" && bg.color) ? bg.color : "";
    // "dark"/default: whatever the client stylesheet paints, i.e. the game's own
}

/* ------------------------------------------------------------ coordinates */

function stageOrigin() {
    if (!state.stage) return { x: 0, y: 0 };
    const r = state.stage.el.getBoundingClientRect();
    return { x: r.left, y: r.top };
}

function toLocal(e) {
    const o = stageOrigin();
    return { x: e.clientX - o.x, y: e.clientY - o.y };
}

function hitTest(p) {
    if (!state.doc) return null;
    const flat = flatten();
    for (let i = flat.length - 1; i >= 0; i--) {
        const en = flat[i];
        if (en.hidden) continue;
        // a group is picked by its frame, not its whole area, so clicking a
        // child inside it selects the child (Unity picks leaves first too)
        if (en.def.type === "group") {
            const on = p.x >= en.ax - 3 && p.x < en.ax + en.def.rect.w + 3
                && p.y >= en.ay - 3 && p.y < en.ay + en.def.rect.h + 3;
            const inner = p.x >= en.ax + 6 && p.x < en.ax + en.def.rect.w - 6
                && p.y >= en.ay + 6 && p.y < en.ay + en.def.rect.h - 6;
            if (on && !inner) return en.def;
            continue;
        }
        if (p.x >= en.ax && p.x < en.ax + en.def.rect.w
            && p.y >= en.ay && p.y < en.ay + en.def.rect.h)
            return en.def;
    }
    return null;
}

/* Which elements name artwork the bundles could not deliver. An unloadable
 * texture draws as NOTHING (setSliced leaves the element unpainted), which
 * reads as "the image is missing" with no clue why -- so the canvas marks
 * those elements and the names go up to the parent for a toast. */
const TEXTURE_KEYS = ["texture", "background", "normal", "hover", "active",
    "onNormal", "onHover", "onActive", "thumb", "thumbHover"];
state.missingTex = new Set();
let lastMissingReport = "";

function reportMissingTextures() {
    state.missingTex = new Set();
    const names = new Set();
    for (const en of flatten()) {
        const d = en.def;
        for (const src of [d, d.style]) {
            if (!src) continue;
            for (const k of TEXTURE_KEYS) {
                const p = src[k];
                if (typeof p === "string" && p && !texturesMod.UITextures.url(p)) {
                    state.missingTex.add(d.id);
                    names.add(p);
                }
            }
        }
    }
    const report = [...names].sort().join("|");
    if (report && report !== lastMissingReport && state.host.onMissingTextures)
        state.host.onMissingTextures([...names].sort());
    lastMissingReport = report;
}

// the hierarchy's eye: hidden in the editor only, never written into the doc
function applyHiddenNow() {
    if (!state.built) return;
    for (const en of state.built.list) {
        if (!en.handle || !en.handle.el) continue;
        en.handle.el.style.display = state.hiddenIds.has(en.def.id) ? "none" : "";
    }
}

function bboxOf(rects) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of rects) {
        x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/* -------------------------------------------------------------- snapping */

// every edge/centre another element (or the board) offers to snap against
function snapTargets(excludeIds) {
    const xs = [], ys = [];
    const b = state.doc.board;
    xs.push(0, b.w, b.w / 2);
    ys.push(0, b.h, b.h / 2);
    const ex = new Set(excludeIds);
    for (const en of flatten()) {
        // the moving subtree offers no targets: its edges move with the drag
        if (en.hidden || ex.has(en.def.id) || ex.has(en.parentId)) {
            if (en.def.type === "group" && ex.has(en.def.id)) ex.add(en.def.id);
            if (ex.has(en.parentId)) ex.add(en.def.id);
            continue;
        }
        xs.push(en.ax, en.ax + en.def.rect.w, en.ax + en.def.rect.w / 2);
        ys.push(en.ay, en.ay + en.def.rect.h, en.ay + en.def.rect.h / 2);
    }
    return { xs, ys };
}

// the correction that lands `values` on the closest target, if it is close
function smartCorrection(values, targets) {
    let best = null;
    for (const v of values) {
        for (const t of targets) {
            const d = t - v;
            if (Math.abs(d) <= SMART_SNAP && (best === null || Math.abs(d) < Math.abs(best.d)))
                best = { d, t };
        }
    }
    return best;
}

function gridRound(v) {
    const s = state.grid.step || 1;
    return Math.round(v / s) * s;
}

/* Move snapping: grid first (the whole selection's top-left lands on the
 * grid), then a smart guide within reach overrides -- lining up with real
 * edges beats lining up with the abstract grid. */
function snapMove(dx, dy, originals, excludeIds) {
    const b = bboxOf(originals);
    const g = state.grid;
    let outDx = dx, outDy = dy;
    const guides = [];

    if (g.snap) {
        outDx = gridRound(b.x + dx) - b.x;
        outDy = gridRound(b.y + dy) - b.y;
    }
    if (g.smart) {
        const t = snapTargets(excludeIds);
        const sx = smartCorrection([b.x + dx, b.x + b.w + dx, b.x + b.w / 2 + dx], t.xs);
        const sy = smartCorrection([b.y + dy, b.y + b.h + dy, b.y + b.h / 2 + dy], t.ys);
        if (sx) { outDx = dx + sx.d; guides.push({ axis: "x", pos: sx.t }); }
        if (sy) { outDy = dy + sy.d; guides.push({ axis: "y", pos: sy.t }); }
    }
    return { dx: outDx, dy: outDy, guides };
}

// resize snapping: only the edges the handle moves
function snapEdge(value, axis, excludeIds) {
    const g = state.grid;
    let out = value, guide = null;
    if (g.snap) out = gridRound(value);
    if (g.smart) {
        const t = snapTargets(excludeIds);
        const s = smartCorrection([value], axis === "x" ? t.xs : t.ys);
        if (s) { out = s.t; guide = { axis, pos: s.t }; }
    }
    return { value: out, guide };
}

/* ------------------------------------------------------- live rect edits */

// `rect` is ABSOLUTE; the DOM wants it in the parent group's coordinates
function liveApply(id, rect) {
    const entry = state.built && state.built.list.find(en => en.def.id === id);
    if (!entry || !entry.handle || !entry.handle.el) return;
    const rel = toRelative(id, rect);
    const el = entry.handle.el;
    el.style.left = rel.x + "px";
    el.style.top = rel.y + "px";
    el.style.width = rel.w + "px";
    el.style.height = rel.h + "px";
}

function liveRotate(id, deg) {
    const entry = state.built && state.built.list.find(en => en.def.id === id);
    if (entry && entry.handle && entry.handle.el)
        entry.handle.el.style.rotate = (deg || 0) + "deg";
}

/* ------------------------------------------------------------ interaction */

// the selection as ABSOLUTE rects, minus anything a selected ancestor already
// carries (its children ride along in the DOM)
function selectionRects() {
    const ids = new Set(normalizeIds(state.selection));
    return flatten().filter(en => ids.has(en.def.id))
        .map(en => ({ id: en.def.id, x: en.ax, y: en.ay, w: en.def.rect.w, h: en.def.rect.h }));
}

function setSelection(ids, silent) {
    state.selection = ids;
    redraw();
    if (!silent && state.host.onSelection) state.host.onSelection(ids.slice());
}

function wireOverlay() {
    const ov = overlay();

    /* Unity-style navigation, owned by the parent (the scroll box and the
     * zoom level live there): ctrl+wheel zooms, a bare wheel scrolls, the
     * middle button pans. All three are just forwarded. */
    window.addEventListener("wheel", e => {
        if (state.mode === "preview" || !state.host.onWheel) return;
        state.host.onWheel({ dx: e.deltaX, dy: e.deltaY, ctrl: e.ctrlKey || e.metaKey });
        e.preventDefault();
    }, { passive: false });

    let pan = null;
    ov.addEventListener("pointerdown", e => {
        if (e.button === 1 && state.mode !== "preview") {
            pan = { x: e.clientX, y: e.clientY };
            ov.setPointerCapture(e.pointerId);
            e.preventDefault();
            return;
        }
        if (e.button !== 0 || !state.doc) return;
        if (state.mode === "view") return;
        if (e.target.classList && e.target.classList.contains("uied-handle")) return;
        const p = toLocal(e);
        const hit = hitTest(p);
        if (hit) {
            let sel = state.selection.slice();
            const idx = sel.indexOf(hit.id);
            if (e.shiftKey) {
                if (idx >= 0) { sel.splice(idx, 1); setSelection(sel); return; }
                sel.push(hit.id);
            } else if (idx < 0) {
                sel = [hit.id];
            }
            setSelection(sel);
            // what a drag on the element DOES is the toolbar's tool
            if (state.tool === "move") {
                state.drag = {
                    kind: "move", startX: p.x, startY: p.y, moved: false,
                    originals: selectionRects()
                };
            } else if (state.tool === "rotate" && state.selection.length === 1) {
                const en = flatEntry(state.selection[0]);
                if (en) {
                    const cx = en.ax + en.def.rect.w / 2, cy = en.ay + en.def.rect.h / 2;
                    state.drag = {
                        kind: "rotate", id: en.def.id, moved: true, cx, cy,
                        base: en.def.rotation || 0,
                        // body-grab rotation turns RELATIVE to where the grab
                        // began, so the element never jumps to the pointer
                        startAng: Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI
                    };
                }
            }
            // select / scale: clicking picks, the body never drags
        } else {
            state.drag = {
                kind: "marquee", startX: p.x, startY: p.y,
                base: e.shiftKey ? state.selection.slice() : []
            };
            if (!e.shiftKey) setSelection([]);
        }
        ov.setPointerCapture(e.pointerId);
    });

    ov.addEventListener("pointermove", e => {
        if (pan) {
            if (state.host.onPan)
                state.host.onPan({ dx: pan.x - e.clientX, dy: pan.y - e.clientY });
            pan = { x: e.clientX, y: e.clientY };
            return;
        }
        if (state.mode === "view") { viewHover(e); return; }
        const d = state.drag;
        if (!d) return;
        const p = toLocal(e);
        if (d.kind === "rotate") {
            rotateStep(d, p, e);
            return;
        }
        if (d.kind === "move") {
            let rawDx = p.x - d.startX, rawDy = p.y - d.startY;
            if (!d.moved && Math.abs(rawDx) < 3 && Math.abs(rawDy) < 3) return;
            d.moved = true;
            // the Unity move gizmo's arrows: a drag begun on one is locked to it
            if (d.axis === "x") rawDy = 0;
            if (d.axis === "y") rawDx = 0;
            const ids = d.originals.map(r => r.id);
            const s = snapMove(rawDx, rawDy, d.originals, ids);
            // an axis-locked drag must stay locked THROUGH the snap: the grid
            // would otherwise tug the pinned axis onto its lines
            if (d.axis === "x") { s.dy = 0; s.guides = s.guides.filter(g => g.axis === "x"); }
            if (d.axis === "y") { s.dx = 0; s.guides = s.guides.filter(g => g.axis === "y"); }
            state.guides = s.guides;
            d.result = d.originals.map(r => ({
                id: r.id, rect: { x: r.x + s.dx, y: r.y + s.dy, w: r.w, h: r.h }
            }));
            for (const c of d.result) liveApply(c.id, c.rect);
            showReadout(e, d.result[0].rect);
            redraw();
        } else if (d.kind === "resize") {
            resizeStep(d, p, e);
        } else if (d.kind === "marquee") {
            state.marquee = { x0: d.startX, y0: d.startY, x1: p.x, y1: p.y };
            redraw();
        }
    });

    // right-click: select what is under the pointer and hand the parent the
    // place to open its context menu at
    ov.addEventListener("contextmenu", e => {
        if (state.mode === "preview") return;
        e.preventDefault();
        if (!state.doc) return;
        const hit = hitTest(toLocal(e));
        if (hit && state.selection.indexOf(hit.id) < 0) setSelection([hit.id]);
        else if (!hit) setSelection([]);
        if (state.host.onContext)
            state.host.onContext({ x: e.clientX, y: e.clientY, ids: state.selection.slice() });
    });

    const finish = e => {
        if (pan && e.button === 1) { pan = null; return; }
        const d = state.drag;
        state.drag = null;
        state.guides = [];
        hideReadout();
        if (!d) return;
        if (d.kind === "marquee") {
            const m = state.marquee;
            state.marquee = null;
            if (m) {
                const x0 = Math.min(m.x0, m.x1), x1 = Math.max(m.x0, m.x1);
                const y0 = Math.min(m.y0, m.y1), y1 = Math.max(m.y0, m.y1);
                const picked = flatten().filter(en => !en.hidden
                    && en.ax < x1 && en.ax + en.def.rect.w > x0
                    && en.ay < y1 && en.ay + en.def.rect.h > y0)
                    .map(en => en.def.id);
                const sel = d.base.slice();
                for (const id of picked) if (sel.indexOf(id) < 0) sel.push(id);
                setSelection(sel);
            }
            redraw();
            return;
        }
        if (d.result && (d.moved || d.kind === "resize" || d.kind === "rotate")) {
            // rects travel back in parent-relative coordinates, the way the
            // document stores them; a rotation change has no rect at all
            const changes = d.result.map(c =>
                c.rect ? { id: c.id, rect: toRelative(c.id, c.rect) } : c);
            if (state.host.onEdit) state.host.onEdit(changes, d.kind);
        }
        redraw();
    };
    ov.addEventListener("pointerup", finish);
    ov.addEventListener("pointercancel", finish);
}

/* Resize: one selected element, eight handles. `mask` says which edges the
 * handle drives: [left, top, right, bottom] as 0/1. */
function startResize(e, mask) {
    if (state.selection.length !== 1) return;
    const en = flatEntry(state.selection[0]);
    if (!en) return;
    e.stopPropagation();
    e.preventDefault();
    overlay().setPointerCapture(e.pointerId);
    const p = toLocal(e);
    state.drag = {
        kind: "resize", mask, startX: p.x, startY: p.y,
        original: { x: en.ax, y: en.ay, w: en.def.rect.w, h: en.def.rect.h },
        id: en.def.id
    };
}

// the Unity move gizmo's arrows: begin a move locked to one axis
function startAxisMove(e, axis) {
    if (!state.selection.length) return;
    e.stopPropagation();
    e.preventDefault();
    overlay().setPointerCapture(e.pointerId);
    const p = toLocal(e);
    state.drag = {
        kind: "move", axis, startX: p.x, startY: p.y, moved: false,
        originals: selectionRects()
    };
}

/* The rotate handle: drag turns the element around its centre; shift snaps
 * to 15-degree steps. Lives on the standalone CSS `rotate` property, so it
 * composes with the widgets' own transform (the button press effect). */
function startRotate(e) {
    if (state.selection.length !== 1) return;
    const en = flatEntry(state.selection[0]);
    if (!en) return;
    e.stopPropagation();
    e.preventDefault();
    overlay().setPointerCapture(e.pointerId);
    state.drag = {
        kind: "rotate", id: en.def.id, moved: true,
        cx: en.ax + en.def.rect.w / 2, cy: en.ay + en.def.rect.h / 2,
        base: en.def.rotation || 0
    };
}

function rotateStep(d, p, e) {
    const ang = Math.atan2(p.y - d.cy, p.x - d.cx) * 180 / Math.PI;
    let deg = d.startAng === undefined ? ang + 90 : d.base + (ang - d.startAng);
    if (e.shiftKey) deg = Math.round(deg / 15) * 15;
    else deg = Math.round(deg);
    if (deg > 180) deg -= 360;
    if (deg < -180) deg += 360;
    d.result = [{ id: d.id, rotation: deg }];
    liveRotate(d.id, deg);
    if (readoutEl || e) {
        showReadout(e, { x: d.cx, y: d.cy, w: 0, h: 0 });
        readoutEl.textContent = deg + "°";
    }
    redraw();
}

function resizeStep(d, p, e) {
    const o = d.original;
    const dx = p.x - d.startX, dy = p.y - d.startY;
    let x = o.x, y = o.y, w = o.w, h = o.h;
    state.guides = [];
    const exclude = [d.id];

    if (d.mask[0]) {                                   // left edge
        const s = snapEdge(o.x + dx, "x", exclude);
        if (s.guide) state.guides.push(s.guide);
        const nx = Math.min(s.value, o.x + o.w - MIN_SIZE);
        w = o.w + (o.x - nx); x = nx;
    }
    if (d.mask[2]) {                                   // right edge
        const s = snapEdge(o.x + o.w + dx, "x", exclude);
        if (s.guide) state.guides.push(s.guide);
        w = Math.max(MIN_SIZE, s.value - o.x);
    }
    if (d.mask[1]) {                                   // top edge
        const s = snapEdge(o.y + dy, "y", exclude);
        if (s.guide) state.guides.push(s.guide);
        const ny = Math.min(s.value, o.y + o.h - MIN_SIZE);
        h = o.h + (o.y - ny); y = ny;
    }
    if (d.mask[3]) {                                   // bottom edge
        const s = snapEdge(o.y + o.h + dy, "y", exclude);
        if (s.guide) state.guides.push(s.guide);
        h = Math.max(MIN_SIZE, s.value - o.y);
    }
    const rect = { x, y, w, h };
    d.result = [{ id: d.id, rect }];
    liveApply(d.id, rect);
    showReadout(e, rect);
    redraw();
}

/* ------------------------------------------------------------- keyboard */

// handled keys are forwarded to the parent, which owns the document
const FORWARD_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
    "Delete", "Backspace", "Escape", "F2"];

function onKeyDown(e) {
    if (state.mode === "preview") return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const combo = (e.ctrlKey || e.metaKey);
    if (FORWARD_KEYS.indexOf(e.key) >= 0
        || (!combo && "qwer".indexOf(e.key.toLowerCase()) >= 0 && e.key.length === 1)
        || (combo && "zydsacvg".indexOf(e.key.toLowerCase()) >= 0)) {
        e.preventDefault();
        if (state.host.onKey)
            state.host.onKey({ key: e.key, ctrl: combo, shift: e.shiftKey });
    }
}

/* ------------------------------------------------------ readout / overlay */

let readoutEl = null;
function showReadout(e, rect) {
    if (!readoutEl) {
        readoutEl = document.createElement("div");
        readoutEl.className = "uied-readout";
        overlay().appendChild(readoutEl);
    }
    readoutEl.textContent =
        Math.round(rect.x) + ", " + Math.round(rect.y) +
        "  " + Math.round(rect.w) + " x " + Math.round(rect.h);
    readoutEl.style.left = (e.clientX + 14) + "px";
    readoutEl.style.top = (e.clientY + 16) + "px";
    readoutEl.style.display = "";
}
function hideReadout() { if (readoutEl) readoutEl.style.display = "none"; }

const handles = [];
const HANDLE_MASKS = [
    [1, 1, 0, 0], [0, 1, 0, 0], [0, 1, 1, 0],
    [1, 0, 0, 0], [0, 0, 1, 0],
    [1, 0, 0, 1], [0, 0, 0, 1], [0, 0, 1, 1]
];
const HANDLE_CURSORS = ["nwse-resize", "ns-resize", "nesw-resize",
    "ew-resize", "ew-resize", "nesw-resize", "ns-resize", "nwse-resize"];

// the move gizmo's two arrow grips and the rotate grip, DOM so they get
// their own cursor and pointerdown
const gizmo = { x: null, y: null, rot: null };

function ensureGizmo() {
    if (gizmo.x) return;
    gizmo.x = document.createElement("div");
    gizmo.x.className = "uied-axis uied-axis-x";
    gizmo.x.addEventListener("pointerdown", e => startAxisMove(e, "x"));
    gizmo.y = document.createElement("div");
    gizmo.y.className = "uied-axis uied-axis-y";
    gizmo.y.addEventListener("pointerdown", e => startAxisMove(e, "y"));
    gizmo.rot = document.createElement("div");
    gizmo.rot.className = "uied-rotate";
    gizmo.rot.title = "rotate (shift = 15° steps)";
    gizmo.rot.addEventListener("pointerdown", startRotate);
    overlay().appendChild(gizmo.x);
    overlay().appendChild(gizmo.y);
    overlay().appendChild(gizmo.rot);
}

/* The selection's rects with a live drag folded in: while an element is being
 * dragged the DOM has moved but the doc has not, and the gizmos must ride
 * along with the pointer, not sit where the doc still says. */
function liveSelectionRects() {
    const base = selectionRects();
    const d = state.drag;
    if (d && d.result) {
        for (const r of base) {
            const live = d.result.find(c => c.id === r.id && c.rect);
            if (live) { r.x = live.rect.x; r.y = live.rect.y; r.w = live.rect.w; r.h = live.rect.h; }
        }
    }
    return base;
}

function updateHandles() {
    ensureGizmo();
    const editing = state.mode === "edit";
    const d = state.drag;
    const marqueeing = d && d.kind === "marquee";
    const sel = editing && !marqueeing ? liveSelectionRects() : [];

    // resize handles: the Scale tool, single selection; they follow a live
    // resize the same way the arrows follow a live move
    const single = editing && !marqueeing && state.tool === "scale"
        && state.selection.length === 1 ? sel.find(r => r.id === state.selection[0]) : null;
    if (!single) { for (const h of handles) h.style.display = "none"; }
    else {
        if (!handles.length) {
            for (let i = 0; i < 8; i++) {
                const h = document.createElement("div");
                h.className = "uied-handle";
                h.style.cursor = HANDLE_CURSORS[i];
                const mask = HANDLE_MASKS[i];
                h.addEventListener("pointerdown", e => startResize(e, mask));
                overlay().appendChild(h);
                handles.push(h);
            }
        }
        const o = stageOrigin();
        const r = single;
        const xs = [r.x, r.x + r.w / 2, r.x + r.w];
        const ys = [r.y, r.y + r.h / 2, r.y + r.h];
        const pos = [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]];
        handles.forEach((h, i) => {
            h.style.display = "";
            h.style.left = (o.x + xs[pos[i][0]]) + "px";
            h.style.top = (o.y + ys[pos[i][1]]) + "px";
        });
    }

    // each tool wears its own gizmo: Move the arrows, Rotate the grip
    const showArrows = editing && !marqueeing && state.tool === "move" && sel.length;
    const showRot = editing && !marqueeing && state.tool === "rotate"
        && state.selection.length === 1 && sel.length;
    if (!showArrows) gizmo.x.style.display = gizmo.y.style.display = "none";
    if (!showRot) gizmo.rot.style.display = "none";
    if (!sel.length) return;
    const o = stageOrigin();
    const bb = bboxOf(sel);
    const cx = o.x + bb.x + bb.w / 2, cy = o.y + bb.y + bb.h / 2;
    if (showArrows) {
        gizmo.x.style.display = "";
        gizmo.x.style.left = (cx + 14) + "px";
        gizmo.x.style.top = (cy - 7) + "px";
        gizmo.y.style.display = "";
        gizmo.y.style.left = (cx - 7) + "px";
        gizmo.y.style.top = (cy - 74) + "px";
    }
    if (showRot) {
        gizmo.rot.style.display = "";
        gizmo.rot.style.left = (cx - 6) + "px";
        gizmo.rot.style.top = (o.y + bb.y - 28) + "px";
    }
}

function redraw() {
    const c = canvas();
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = window.innerWidth, h = window.innerHeight;
    // compare against the canvas itself, not remembered numbers: a re-created
    // canvas arrives 300x150 (the world-map lesson)
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.width = w + "px";
        c.style.height = h + "px";
    }
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    updateHandles();
    if (state.mode === "preview" || !state.doc || !state.stage) {
        if (state.mode === "view") drawViewHover(ctx);
        return;
    }

    const o = stageOrigin();
    const b = state.doc.board;

    // board bounds
    ctx.strokeStyle = "rgba(120, 170, 220, 0.6)";
    ctx.lineWidth = 1;
    ctx.strokeRect(o.x - 0.5, o.y - 0.5, b.w + 1, b.h + 1);

    // grid, clipped to the board
    const g = state.grid;
    if (g.show && g.step >= 2) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(o.x, o.y, b.w, b.h);
        ctx.clip();
        ctx.strokeStyle = "rgba(140, 170, 200, 0.14)";
        ctx.beginPath();
        for (let x = 0; x <= b.w; x += g.step) {
            ctx.moveTo(o.x + x + 0.5, o.y);
            ctx.lineTo(o.x + x + 0.5, o.y + b.h);
        }
        for (let y = 0; y <= b.h; y += g.step) {
            ctx.moveTo(o.x, o.y + y + 0.5);
            ctx.lineTo(o.x + b.w, o.y + y + 0.5);
        }
        ctx.stroke();
        ctx.restore();
    }

    // faint outline on every element, stronger on the selection; groups wear
    // a dashed frame, a rotated element's outline turns with it
    for (const en of flatten()) {
        if (en.hidden) continue;
        const el = en.def;
        const sel = state.selection.indexOf(el.id) >= 0;
        // during a live drag the DOM has moved but the doc has not; draw the
        // dragged copy where the pointer put it (drag results are absolute)
        let r = { x: en.ax, y: en.ay, w: el.rect.w, h: el.rect.h };
        let rot = el.rotation || 0;
        if (state.drag && state.drag.result) {
            const live = state.drag.result.find(cn => cn.id === el.id);
            if (live && live.rect) r = live.rect;
            if (live && live.rotation !== undefined) rot = live.rotation;
        }
        const missing = state.missingTex.has(el.id);
        ctx.strokeStyle = missing ? "rgba(255, 80, 220, 0.9)"
            : sel ? "rgba(64, 156, 255, 0.95)"
            : (el.type === "group" ? "rgba(255, 200, 90, 0.35)" : "rgba(150, 170, 190, 0.18)");
        ctx.lineWidth = sel ? 1.5 : 1;
        if (el.type === "group" || missing) ctx.setLineDash([5, 4]);
        if (missing) {
            ctx.fillStyle = "rgba(255, 80, 220, 0.9)";
            ctx.font = "12px Consolas, monospace";
            ctx.fillText("?", o.x + r.x + 3, o.y + r.y + 13);
        }
        if (rot) {
            ctx.save();
            ctx.translate(o.x + r.x + r.w / 2, o.y + r.y + r.h / 2);
            ctx.rotate(rot * Math.PI / 180);
            ctx.strokeRect(-r.w / 2 + 0.5, -r.h / 2 + 0.5, r.w - 1, r.h - 1);
            ctx.restore();
        } else {
            ctx.strokeRect(o.x + r.x + 0.5, o.y + r.y + 0.5, r.w - 1, r.h - 1);
        }
        ctx.setLineDash([]);
    }

    // the active tool's gizmo art (the DOM grips sit on top of these)
    if (state.mode === "edit" && !state.marquee && state.selection.length
        && !(state.drag && state.drag.kind === "marquee")) {
        const sel = selectionRects();
        if (sel.length) {
            const bb = bboxOf(sel);
            const cx = o.x + bb.x + bb.w / 2, cy = o.y + bb.y + bb.h / 2;
            if (state.tool === "move") {
                const arrow = (x2, y2, color) => {
                    ctx.strokeStyle = color;
                    ctx.fillStyle = color;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(cx, cy);
                    ctx.lineTo(x2, y2);
                    ctx.stroke();
                    const ang = Math.atan2(y2 - cy, x2 - cx);
                    ctx.beginPath();
                    ctx.moveTo(x2, y2);
                    ctx.lineTo(x2 - 9 * Math.cos(ang - 0.4), y2 - 9 * Math.sin(ang - 0.4));
                    ctx.lineTo(x2 - 9 * Math.cos(ang + 0.4), y2 - 9 * Math.sin(ang + 0.4));
                    ctx.closePath();
                    ctx.fill();
                };
                arrow(cx + 70, cy, "rgba(235, 80, 80, 0.95)");      // X
                arrow(cx, cy - 70, "rgba(110, 220, 110, 0.95)");    // Y
                ctx.fillStyle = "rgba(64, 156, 255, 0.9)";
                ctx.fillRect(cx - 3, cy - 3, 6, 6);
            } else if (state.tool === "rotate" && state.selection.length === 1) {
                // the rotate ring, Unity-style, plus the tether to the grip
                const rad = Math.max(bb.w, bb.h) / 2 + 12;
                ctx.strokeStyle = "rgba(64, 156, 255, 0.7)";
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(cx, cy, rad, 0, Math.PI * 2);
                ctx.stroke();
                ctx.beginPath();
                ctx.moveTo(cx, o.y + bb.y);
                ctx.lineTo(cx, o.y + bb.y - 22);
                ctx.stroke();
            }
        }
    }

    // smart guides
    ctx.strokeStyle = "rgba(255, 90, 90, 0.9)";
    ctx.lineWidth = 1;
    for (const gd of state.guides) {
        ctx.beginPath();
        if (gd.axis === "x") {
            ctx.moveTo(o.x + gd.pos + 0.5, o.y - 20);
            ctx.lineTo(o.x + gd.pos + 0.5, o.y + b.h + 20);
        } else {
            ctx.moveTo(o.x - 20, o.y + gd.pos + 0.5);
            ctx.lineTo(o.x + b.w + 20, o.y + gd.pos + 0.5);
        }
        ctx.stroke();
    }

    // marquee
    if (state.marquee) {
        const m = state.marquee;
        ctx.strokeStyle = "rgba(64, 156, 255, 0.9)";
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(o.x + Math.min(m.x0, m.x1) + 0.5, o.y + Math.min(m.y0, m.y1) + 0.5,
            Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(64, 156, 255, 0.08)";
        ctx.fillRect(o.x + Math.min(m.x0, m.x1), o.y + Math.min(m.y0, m.y1),
            Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
    }
}

/* -------------------------------------------------- read-only module viewer */

/* An existing screen's Content module, rendered by its own code: import it
 * from the deployed client, preload its ASSETS, and call every create*
 * export. Hovering measures whatever is under the pointer, and the built DOM
 * can be derived back into an editable ff-ui-layout document (getDerivedDoc)
 * -- textures via the blob-URL reverse map, slices via the border widths.
 *
 * The factories are not of one shape: the login screen's take the Stage,
 * everything newer takes a parent ELEMENT (and the avatar panes a camera
 * canvas after it). One hybrid argument serves both -- a stage group that
 * also carries the Stage's own group() method. */
async function viewModule(relPath) {
    const mod = await import(SRC + relPath);
    const factories = Object.keys(mod)
        .filter(k => typeof mod[k] === "function" && /^(create|build)/i.test(k)
            // a class also has typeof "function"; a factory is not one
            && !/^\s*class\s/.test(Function.prototype.toString.call(mod[k])));
    if (!factories.length)
        throw new Error("no layout factory exports (this screen is built in code against live game state)");
    if (Array.isArray(mod.ASSETS)) await loadTracked(mod.ASSETS);
    destroyStage();
    state.doc = null;

    // BOARD / PANEL / PANE / WINDOW, whichever the module speaks, centred when
    // it only gives a size -- a NaN origin would place the stage nowhere at all
    const raw = mod.BOARD || mod.PANEL || mod.PANE || mod.WINDOW || { w: 1024, h: 768 };
    const board = {
        x: Number.isFinite(raw.x) ? raw.x : Math.round((1024 - (raw.w || 1024)) / 2),
        y: Number.isFinite(raw.y) ? raw.y : Math.round((768 - (raw.h || 768)) / 2),
        w: raw.w || 1024, h: raw.h || 768
    };
    state.stage = new stageMod.Stage(world(), board, "Center");

    /* A Content's ASSETS list does not always cover what it draws: button
     * skins usually come from a sibling skin module. So the build runs up to
     * three passes -- UITextures.url is wrapped to record every path asked
     * for while still unloaded, the misses are loaded, and the build is done
     * again -- until a pass misses nothing. */
    const errors = [];
    const buildAll = () => {
        errors.length = 0;
        state.stage.el.innerHTML = "";
        for (const name of factories) {
            const host = state.stage.group("uied-view");
            host.group = cls => state.stage.group(cls);
            const dummyCanvas = document.createElement("canvas");
            try {
                mod[name](host, dummyCanvas);
            } catch (err) {
                errors.push(name + ": " + String(err && err.message || err));
            }
        }
    };
    const UIT = texturesMod.UITextures;
    const origUrl = UIT.url.bind(UIT);
    const misses = new Set();
    UIT.url = p => {
        const u = origUrl(p);
        if (!u && p) misses.add(p);
        return u;
    };
    try {
        for (let pass = 0; pass < 3; pass++) {
            misses.clear();
            buildAll();
            if (!misses.size) break;
            await loadTracked([...misses]);
        }
    } finally {
        UIT.url = origUrl;
    }
    const error = errors.join("; ");
    state.viewer = { path: relPath, board, error };
    setMode("view");
    redraw();
    return { board, error, factories };
}

/* The built DOM back into a document: geometry from the boxes themselves,
 * artwork through the blob-URL reverse map, slices from the border widths the
 * widgets set. Hover/active art and behaviour cannot be read off a static
 * DOM, so a button keeps its normal artwork for all three states -- the
 * conversion is a faithful starting point, not a round trip. */
function deriveDoc(name) {
    if (!state.stage || !state.viewer) return null;
    const o = stageOrigin();
    const doc = {
        format: "ff-ui-layout", version: 1,
        name: name || "Derived",
        board: { ...state.viewer.board },
        anchor: "Center",
        elements: []
    };
    let n = 0;
    const rectOf = el => {
        const r = el.getBoundingClientRect();
        return {
            x: Math.round(r.left - o.x), y: Math.round(r.top - o.y),
            w: Math.round(r.width), h: Math.round(r.height)
        };
    };
    const sliceOf = el => {
        const s = getComputedStyle(el);
        const px = v => Math.round(parseFloat(v) || 0);
        // border-width is t r b l; the style slice is [l, r, t, b]
        return [px(s.borderLeftWidth), px(s.borderRightWidth),
            px(s.borderTopWidth), px(s.borderBottomWidth)];
    };
    const texOf = el => {
        const src = getComputedStyle(el).borderImageSource;
        const m = /url\("?([^")]+)"?\)/.exec(src || "");
        return m ? pathForUrl(m[1]) : "";
    };
    const anchorOf = el => {
        const s = getComputedStyle(el);
        const h = s.textAlign === "center" ? "Center" : (s.textAlign === "right" ? "Right" : "Left");
        return "Middle" + h;
    };
    for (const el of state.stage.el.querySelectorAll("*")) {
        if (el.closest(".ff-button") && !el.classList.contains("ff-button")) continue;
        const rect = rectOf(el);
        if (rect.w <= 0 || rect.h <= 0) continue;
        if (el.classList.contains("ff-button")) {
            const art = el.querySelector(".ff-button-art");
            const inner = el.querySelector(".ff-button-label");
            const tex = art ? texOf(art) : "";
            const is = inner ? getComputedStyle(inner) : null;
            doc.elements.push({
                id: "Button" + (++n), type: "button", rect,
                text: inner ? inner.textContent : "",
                style: {
                    slice: art ? sliceOf(art) : [0, 0, 0, 0],
                    normal: tex, hover: tex, active: tex,
                    fontSize: inner ? Math.round(parseFloat(inner.style.fontSize) || parseFloat(is.fontSize) || 12) : 12,
                    textColor: is ? is.color : "rgb(255, 255, 255)",
                    hoverTextColor: is ? is.color : "rgb(255, 255, 255)",
                    activeTextColor: is ? is.color : "rgb(255, 255, 255)",
                    anchor: "MiddleCenter", sound: "default"
                }
            });
        } else if (el.classList.contains("ff-label")) {
            if (!el.textContent) continue;
            doc.elements.push({
                id: "Label" + (++n), type: "label", rect,
                text: el.textContent,
                style: {
                    size: Math.round(parseFloat(el.style.fontSize) || parseFloat(getComputedStyle(el).fontSize) || 12),
                    color: getComputedStyle(el).color,
                    anchor: anchorOf(el)
                }
            });
        } else if (el.classList.contains("ff-sliced")) {
            const tex = texOf(el);
            if (!tex) continue;
            const slice = sliceOf(el);
            const flat = slice.every(v => v === 0);
            doc.elements.push(flat
                ? { id: "Image" + (++n), type: "image", rect, texture: tex }
                : { id: "Plate" + (++n), type: "sliced", rect, texture: tex, slice });
        } else if (el.tagName === "INPUT" && el.classList.contains("ff-input")) {
            doc.elements.push({
                id: "Input" + (++n), type: "input", rect,
                maxLength: el.maxLength > 0 ? el.maxLength : 32,
                style: {
                    size: Math.round(parseFloat(el.style.fontSize) || 12),
                    color: getComputedStyle(el).color
                }
            });
        }
    }
    return doc;
}

function viewHover(e) {
    if (!state.viewer) return;
    // what the artwork under the pointer is: ask the DOM itself, skipping the
    // overlay stack
    const stack = document.elementsFromPoint(e.clientX, e.clientY);
    const el = stack.find(n => n !== overlay() && !overlay().contains(n)
        && n.id !== "world" && n !== document.body && n !== document.documentElement
        && (!state.stage || n !== state.stage.el));
    if (!el || (state.stage && !state.stage.el.contains(el))) {
        state.hoverBox = null;
        redraw();
        return;
    }
    const r = el.getBoundingClientRect();
    const o = stageOrigin();
    state.hoverBox = {
        x: r.left, y: r.top, w: r.width, h: r.height,
        label: Math.round(r.left - o.x) + ", " + Math.round(r.top - o.y)
            + "  " + Math.round(r.width) + " x " + Math.round(r.height)
            + (el.className ? "  ." + String(el.className).split(" ")[0] : "")
    };
    redraw();
}

function drawViewHover(ctx) {
    const o = stageOrigin();
    if (state.stage && state.viewer) {
        const b = state.viewer.board;
        ctx.strokeStyle = "rgba(120, 170, 220, 0.5)";
        ctx.strokeRect(o.x - 0.5, o.y - 0.5, b.w + 1, b.h + 1);
    }
    const hb = state.hoverBox;
    if (!hb) return;
    ctx.strokeStyle = "rgba(90, 220, 130, 0.95)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(hb.x + 0.5, hb.y + 0.5, hb.w - 1, hb.h - 1);
    ctx.font = "11px Consolas, monospace";
    const tw = ctx.measureText(hb.label).width + 10;
    const tx = Math.min(hb.x, window.innerWidth - tw - 4);
    const ty = hb.y > 20 ? hb.y - 18 : hb.y + hb.h + 4;
    ctx.fillStyle = "rgba(10, 14, 18, 0.9)";
    ctx.fillRect(tx, ty, tw, 16);
    ctx.fillStyle = "#9fe6b5";
    ctx.fillText(hb.label, tx + 5, ty + 12);
}

/* ------------------------------------------------------ texture browsing */

/* Where the picker can look. Custom FFR bundles store objects as caret-joined
 * full paths; vanilla bundles key their container on the lower-cased full
 * path, and the path handed back must carry the PROPER-cased prefix
 * ui/textures.js routes by. */
const TEXTURE_SOURCES = {
    "FFRGui": { bundle: "FFRGui.resourceFile", custom: true },
    "FFRShared": { bundle: "FFRShared.resourceFile", custom: true },
    "FFRLogin": { bundle: "FFRLogin.resourceFile", custom: true },
    "Icons": { bundle: "Icons.resourceFile", prefix: "Icons/" },
    "Help": { bundle: "Icons.resourceFile", prefix: "Help/" },
    "Tutorial": { bundle: "Tutorial.resourceFile", prefix: "TutorialAssets/" },
    "CharacterCreation": { bundle: "CharacterCreation.resourceFile", prefix: "CharacterCreationAssets/" }
};

const textureLists = new Map();        // source key -> [path, ...]

async function listTextures(source, query, offset, limit) {
    const spec = TEXTURE_SOURCES[source];
    if (!spec) return { total: 0, paths: [] };
    let all = textureLists.get(source);
    if (!all) {
        const entry = await engine.FFBundles.get(spec.bundle);
        all = [];
        if (spec.custom) {
            for (const o of entry.asset.objects) {
                if (o.classId !== 28) continue;         // Texture2D
                const tree = entry.asset.treeFor(o);
                if (!tree) continue;
                const name = engine.FFU.getName(tree, o, entry.asset.little);
                if (name && name.indexOf("^") >= 0)
                    all.push(name.replace(/\^/g, "/"));
            }
        } else {
            const lower = spec.prefix.toLowerCase();
            for (const key of Object.keys(entry.container)) {
                if (key.indexOf(lower) === 0)
                    all.push(spec.prefix + key.slice(lower.length));
            }
        }
        all.sort();
        textureLists.set(source, all);
    }
    const q = (query || "").toLowerCase();
    const hits = q ? all.filter(p => p.toLowerCase().indexOf(q) >= 0) : all;
    return {
        total: hits.length,
        paths: hits.slice(offset || 0, (offset || 0) + (limit || 60))
    };
}

/* ---------------------------------------------------------- item browsing */

/* The xdt item tables, for the item picker and for the inspector's name
 * read-out. They are the client's own (net/item-data.js): a ~700 KB fetch the
 * game itself defers to the first screen that needs an item, so the editor
 * defers it to the first time an item is asked about too. */
const ITEM_TABLES = [
    { type: 0, label: "Weapon" }, { type: 1, label: "Body" },
    { type: 2, label: "Legs" }, { type: 3, label: "Shoes" },
    { type: 4, label: "Hat" }, { type: 5, label: "Glasses" },
    { type: 6, label: "Backwrite" }, { type: 10, label: "Vehicle" },
    { type: 7, label: "General" }, { type: 9, label: "Crate" },
    { type: 8, label: "Quest" }
];

async function itemData() {
    if (!itemsMod) itemsMod = await import(SRC + (await clientPaths()).itemData);
    await itemsMod.loadItemXdt();
    return itemsMod;
}

/* One table's rows as {type, id, name, icon}, filtered by name or id. The
 * whole table is walked per query rather than indexed: the biggest of them is
 * a few thousand rows and a keystroke has a debounce in front of it. */
async function listItems(type, query, offset, limit) {
    const mod = await itemData();
    const q = (query || "").trim().toLowerCase();
    const out = [];
    for (const id of mod.itemIds(type)) {
        const info = mod.itemInfo(type, id, 0);
        if (!info || !info.name) continue;
        if (q && info.name.toLowerCase().indexOf(q) < 0 && String(id).indexOf(q) !== 0) continue;
        out.push({ type, id, name: info.name, icon: info.icon || "" });
    }
    return {
        total: out.length,
        items: out.slice(offset || 0, (offset || 0) + (limit || 60))
    };
}

// what one item reads as, for the inspector's summary line under the fields
async function itemSummary(type, id, opt) {
    const mod = await itemData();
    const info = mod.itemInfo(type | 0, id | 0, opt | 0);
    if (!info) return null;
    return {
        name: info.name, icon: info.icon || "",
        level: info.level || 0, rarity: info.rarityName || "",
        description: info.description || ""
    };
}

// decode one texture and answer with its blob URL + true size, for thumbnails
// and for the inspector's "art size" hint
async function thumb(path) {
    await loadTracked([path]);
    return {
        url: texturesMod.UITextures.url(path) || "",
        size: texturesMod.UITextures.size(path)
    };
}

/* ------------------------------------------------------------------- api */

const api = {
    setDoc,
    setMode,
    // the toolbar's tool: select | move | rotate | scale
    setTool(t) { state.tool = t; redraw(); },
    setGrid,
    setBackdrop,
    select(ids) { setSelection(ids.slice(), true); },
    // live single-element refresh from the inspector without a full setDoc:
    // the parent still owns the doc, this only repaints
    redraw,
    viewModule,
    // the viewed screen as an editable ff-ui-layout document (best effort:
    // geometry, artwork and text; behaviour and hover states cannot be read
    // off a static DOM)
    getDerivedDoc: deriveDoc,
    // the hierarchy's per-element eye; editor-side state, never in the doc
    applyHidden(ids) {
        state.hiddenIds = new Set(ids);
        applyHiddenNow();
        redraw();
    },
    listTextures,
    thumb,
    listItems,
    itemSummary,
    itemTables: ITEM_TABLES,
    sources: Object.keys(TEXTURE_SOURCES),
    destroy() { destroyStage(); }
};
