/* The texture picker: browse the game's own bundles live (FFRGui, Icons,
 * Tutorial...), search by name, and pick a native asset path. Enumeration and
 * decoding happen inside the canvas iframe -- that is where the engine lives
 * -- and the blob URLs it hands back are same-origin, so the parent page can
 * show them directly. Thumbnails are only decoded for the page in view.
 */

import { esc, toast, modal, closeModal } from "./env.js";
const PAGE = 60;

export function createAssetPicker(getCanvasApi) {
    let seq = 0;

    /* open(current, cb): show the modal; cb(path) on pick. */
    function open(current, cb) {
        const api = getCanvasApi();
        if (!api) { toast("canvas is still loading", "err"); return; }
        const sources = api.sources || ["FFRGui"];
        // start where the current texture lives, so "pick" opens near it
        let source = sources[0];
        if (current) {
            const head = String(current).split("/")[0];
            if (sources.indexOf(head) >= 0) source = head;
        }

        modal(`
            <h3>Pick artwork</h3>
            <div class="uie-picker-bar">
                <select id="uie-pk-src">${sources.map(s =>
                    `<option${s === source ? " selected" : ""}>${esc(s)}</option>`).join("")}</select>
                <input type="text" id="uie-pk-q" placeholder="filter by name…" autocomplete="off">
                <span id="uie-pk-count" class="muted"></span>
            </div>
            <div id="uie-pk-grid" class="uie-picker-grid"><div class="muted pad">Loading…</div></div>
            <div class="uie-btnrow">
                <button class="btn small" id="uie-pk-prev">&lt; prev</button>
                <span id="uie-pk-page" class="muted"></span>
                <button class="btn small" id="uie-pk-next">next &gt;</button>
                <span style="flex:1"></span>
                <button class="btn ghost" id="uie-pk-close">Close</button>
            </div>`, true);

        let offset = 0;
        const qEl = document.querySelector("#uie-pk-q");
        const srcEl = document.querySelector("#uie-pk-src");

        async function refresh() {
            const my = ++seq;
            const grid = document.querySelector("#uie-pk-grid");
            if (!grid) return;
            const res = await api.listTextures(srcEl.value, qEl.value.trim(), offset, PAGE);
            if (my !== seq || !document.querySelector("#uie-pk-grid")) return;
            document.querySelector("#uie-pk-count").textContent = res.total + " textures";
            document.querySelector("#uie-pk-page").textContent =
                res.total ? (offset + 1) + "-" + Math.min(offset + PAGE, res.total) : "";
            if (!res.paths.length) {
                grid.innerHTML = '<div class="muted pad">Nothing matches.</div>';
                return;
            }
            grid.innerHTML = res.paths.map(p => `
                <div class="uie-pick${p === current ? " current" : ""}" data-path="${esc(p)}" title="${esc(p)}">
                    <div class="uie-pick-img"><img loading="lazy" alt=""></div>
                    <div class="uie-pick-name">${esc(p.split("/").pop())}</div>
                    <div class="uie-pick-size muted"></div>
                </div>`).join("");
            for (const cell of grid.querySelectorAll(".uie-pick")) {
                cell.addEventListener("click", () => {
                    closeModal();
                    cb(cell.dataset.path);
                });
                // decode lazily, one by one; a stale page stops asking
                api.thumb(cell.dataset.path).then(info => {
                    if (my !== seq || !cell.isConnected || !info) return;
                    const img = cell.querySelector("img");
                    if (info.url) img.src = info.url;
                    if (info.size)
                        cell.querySelector(".uie-pick-size").textContent =
                            info.size.w + " x " + info.size.h;
                });
            }
        }

        let debounce = 0;
        qEl.addEventListener("input", () => {
            clearTimeout(debounce);
            debounce = setTimeout(() => { offset = 0; refresh(); }, 250);
        });
        srcEl.addEventListener("change", () => { offset = 0; refresh(); });
        document.querySelector("#uie-pk-prev").addEventListener("click", () => {
            offset = Math.max(0, offset - PAGE); refresh();
        });
        document.querySelector("#uie-pk-next").addEventListener("click", () => {
            offset += PAGE; refresh();
        });
        document.querySelector("#uie-pk-close").addEventListener("click", closeModal);
        qEl.focus();
        refresh();
    }

    return { open };
}
