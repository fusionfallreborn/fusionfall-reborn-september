import { esc } from "./env.js";
import { iconNow, iconSrc } from "../shared/gameicons.js";

/*
 * The item picker.
 *
 * A slot on a character can hold any one of hundreds of pieces, and a plain
 * <select> of them is a wall of names: the icon is how anyone actually knows a
 * piece, and with that many rows the only way in is to type. So this is a list
 * that opens over the page with a search box on top and the artwork beside
 * every name.
 *
 * The artwork comes out of the game's own bundles (see shared/gameicons.js), decoded
 * only for the rows that are actually on screen -- a list of several hundred
 * would otherwise decode several hundred textures to show twenty.
 */

const SHOWN = 400;

let iconSeq = 0;
const waiting = new Map();

/*
 * One row's picture. What is already decoded goes straight in; the rest gets an
 * empty frame with a ticket on it, and `fillIcons` fetches those when they come
 * into view. Either way the frame is there, so the names stay lined up.
 */
export function iconImg(icon, cls) {
    const c = cls ? ' class="' + cls + '"' : "";
    const now = iconNow(icon);
    if (now) return '<img' + c + ' src="' + esc(now) + '" alt="">';
    const path = icon ? String(++iconSeq) : "";
    if (path) waiting.set(path, icon);
    return '<span' + c + (path ? ' data-icon="' + path + '"' : "") + "></span>";
}

/*
 * Decode the pictures of the rows on screen, and of any that scroll into it.
 * Nothing is decoded for a row nobody looks at.
 */
export function fillIcons(root) {
    const show = frame => {
        const ticket = frame.dataset.icon;
        const icon = waiting.get(ticket);
        if (!icon) return;
        waiting.delete(ticket);
        delete frame.dataset.icon;
        iconSrc(icon).then(url => {
            if (!url || !frame.parentNode) return;
            const img = document.createElement("img");
            img.className = frame.className;
            img.src = url;
            img.alt = "";
            frame.replaceWith(img);
        });
    };

    if (typeof IntersectionObserver !== "function") {
        root.querySelectorAll("[data-icon]").forEach(show);
        return null;
    }
    const seen = new IntersectionObserver(entries => {
        for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); show(e.target); }
    }, { root: root, rootMargin: "120px" });
    root.querySelectorAll("[data-icon]").forEach(el => seen.observe(el));
    return seen;
}

let open = null;

export function closePicker() {
    if (!open) return;
    if (open.watch && open.watch.disconnect) open.watch.disconnect();
    open.pop.remove();
    document.removeEventListener("mousedown", open.away, true);
    document.removeEventListener("keydown", open.key, true);
    window.removeEventListener("resize", closePicker);
    open = null;
}

/**
 * Open the list under `anchor`.
 *
 * rows: [{ value, label, icon, note }] in the order they should appear,
 * chosen: the value to mark, onPick: what to do with a value.
 */
export function openPicker(anchor, rows, chosen, onPick) {
    closePicker();

    const pop = document.createElement("div");
    pop.className = "mdl-pickpop";
    pop.innerHTML = '<input class="mdl-input picksearch" type="text" placeholder="Search" autocomplete="off">' +
                    '<div class="picklist"></div><p class="mdl-note pickcount"></p>';
    document.body.appendChild(pop);

    const search = pop.querySelector(".picksearch");
    const list = pop.querySelector(".picklist");
    const count = pop.querySelector(".pickcount");

    let shown = [];
    let watch = null;

    const draw = () => {
        const q = search.value.trim().toLowerCase();
        const hits = q ? rows.filter(r => r.label.toLowerCase().indexOf(q) >= 0) : rows;
        shown = hits.slice(0, SHOWN);
        let h = "";
        for (let i = 0; i < shown.length; i++) {
            const r = shown[i];
            h += '<button class="pickrow' + (String(r.value) === String(chosen) ? " on" : "") + '" data-i="' + i + '">' +
                 iconImg(r.icon) + "<span>" + esc(r.label) +
                 (r.note ? ' <i>' + esc(r.note) + "</i>" : "") + "</span></button>";
        }
        list.innerHTML = h || '<p class="mdl-note">Nothing matches.</p>';
        if (watch) watch.disconnect();
        watch = fillIcons(list);
        count.textContent = hits.length > shown.length
            ? hits.length + " match; the first " + shown.length + " are listed. Keep typing."
            : hits.length + (hits.length === 1 ? " piece" : " pieces");
        const on = list.querySelector(".pickrow.on");
        if (on && !q) on.scrollIntoView({ block: "center" });
    };

    const pick = i => {
        const row = shown[i];
        closePicker();
        if (row) onPick(row.value);
    };

    list.addEventListener("click", e => {
        const b = e.target.closest("button[data-i]");
        if (b) pick(Number(b.dataset.i));
    });
    search.addEventListener("input", draw);

    const key = e => {
        if (e.key === "Escape") { e.preventDefault(); closePicker(); }
        else if (e.key === "Enter" && document.activeElement === search) { e.preventDefault(); pick(0); }
    };
    const away = e => { if (!pop.contains(e.target) && e.target !== anchor) closePicker(); };

    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("resize", closePicker);
    open = { pop, away, key, get watch() { return watch; } };

    draw();
    place(pop, anchor);
    search.focus();
    return pop;
}

/*
 * Under the row that opened it, unless that would run off the bottom -- the
 * inspector is a tall scrolling column and its lower rows have no space below
 * them, so the list flips above instead of being cut off.
 */
function place(pop, anchor) {
    const at = anchor.getBoundingClientRect();
    const height = Math.min(pop.offsetHeight, window.innerHeight - 16);
    const below = window.innerHeight - at.bottom - 8;

    pop.style.width = Math.max(at.width, 220) + "px";
    pop.style.left = Math.max(8, Math.min(at.left, window.innerWidth - pop.offsetWidth - 8)) + "px";
    pop.style.top = (below >= height || below >= at.top ? at.bottom + 4 : Math.max(8, at.top - height - 4)) + "px";
}
