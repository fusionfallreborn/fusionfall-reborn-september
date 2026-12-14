/* The item picker: browse the game's own xdt item tables, search by name or
 * id, and pick the (type, id) pair an `item` element draws. The tables and the
 * icon decoding live inside the canvas iframe -- that is where the client
 * modules are -- so this only asks and renders.
 */

import { esc, toast, modal, closeModal } from "./env.js";
const PAGE = 60;

export function createItemPicker(getCanvasApi) {
    let seq = 0;

    /* open(current, cb): show the modal; cb({type, id, name}) on pick.
     * `current` is the element's own {type, id} so the list opens on its
     * table. */
    function open(current, cb) {
        const api = getCanvasApi();
        if (!api) { toast("canvas is still loading", "err"); return; }
        const tables = api.itemTables || [{ type: 0, label: "Weapon" }];
        let type = tables[0].type;
        if (current && tables.some(t => t.type === (current.type | 0)))
            type = current.type | 0;

        modal(`
            <h3>Pick an item</h3>
            <div class="uie-picker-bar">
                <select id="uie-it-type">${tables.map(t =>
                    `<option value="${t.type}"${t.type === type ? " selected" : ""}>${esc(t.label)}</option>`).join("")}</select>
                <input type="text" id="uie-it-q" placeholder="name or id…" autocomplete="off">
                <span id="uie-it-count" class="muted"></span>
            </div>
            <div id="uie-it-grid" class="uie-picker-grid"><div class="muted pad">Loading tables…</div></div>
            <div class="uie-btnrow">
                <button class="btn small" id="uie-it-prev">&lt; prev</button>
                <span id="uie-it-page" class="muted"></span>
                <button class="btn small" id="uie-it-next">next &gt;</button>
                <span style="flex:1"></span>
                <button class="btn ghost" id="uie-it-close">Close</button>
            </div>`, true);

        let offset = 0;
        const qEl = document.querySelector("#uie-it-q");
        const typeEl = document.querySelector("#uie-it-type");

        async function refresh() {
            const my = ++seq;
            const grid = document.querySelector("#uie-it-grid");
            if (!grid) return;
            let res;
            try {
                res = await api.listItems(Number(typeEl.value), qEl.value.trim(), offset, PAGE);
            } catch (e) {
                grid.innerHTML = '<div class="muted pad">The item tables could not be loaded.</div>';
                return;
            }
            if (my !== seq || !document.querySelector("#uie-it-grid")) return;
            document.querySelector("#uie-it-count").textContent = res.total + " items";
            document.querySelector("#uie-it-page").textContent =
                res.total ? (offset + 1) + "-" + Math.min(offset + PAGE, res.total) : "";
            if (!res.items.length) {
                grid.innerHTML = '<div class="muted pad">Nothing matches.</div>';
                return;
            }
            grid.innerHTML = res.items.map(it => {
                const same = current && (current.type | 0) === it.type && (current.id | 0) === it.id;
                return `
                <div class="uie-pick${same ? " current" : ""}" data-type="${it.type}" data-id="${it.id}"
                     data-name="${esc(it.name)}" title="${esc(it.name)} (${it.type}:${it.id})">
                    <div class="uie-pick-img"><img loading="lazy" alt=""></div>
                    <div class="uie-pick-name">${esc(it.name)}</div>
                    <div class="uie-pick-size muted">${it.type}:${it.id}</div>
                </div>`;
            }).join("");
            for (const cell of grid.querySelectorAll(".uie-pick")) {
                cell.addEventListener("click", () => {
                    closeModal();
                    cb({
                        type: Number(cell.dataset.type),
                        id: Number(cell.dataset.id),
                        name: cell.dataset.name
                    });
                });
            }
            // icons decode one by one, and a page that has scrolled past stops asking
            res.items.forEach((it, i) => {
                if (!it.icon) return;
                api.thumb(it.icon).then(info => {
                    const cell = grid.children[i];
                    if (my !== seq || !cell || !cell.isConnected || !info || !info.url) return;
                    const img = cell.querySelector("img");
                    if (img) img.src = info.url;
                });
            });
        }

        let debounce = 0;
        qEl.addEventListener("input", () => {
            clearTimeout(debounce);
            debounce = setTimeout(() => { offset = 0; refresh(); }, 250);
        });
        typeEl.addEventListener("change", () => { offset = 0; refresh(); });
        document.querySelector("#uie-it-prev").addEventListener("click", () => {
            offset = Math.max(0, offset - PAGE); refresh();
        });
        document.querySelector("#uie-it-next").addEventListener("click", () => {
            offset += PAGE; refresh();
        });
        document.querySelector("#uie-it-close").addEventListener("click", closeModal);
        qEl.focus();
        refresh();
    }

    return { open };
}
