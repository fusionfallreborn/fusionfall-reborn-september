export function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtAgo(ts) {
    ts = Number(ts);
    if (!ts) return "never";
    let d = Math.floor(Date.now() / 1000) - ts;
    if (d < 0) d = 0;
    if (d < 60) return d + "s ago";
    if (d < 3600) return Math.floor(d / 60) + "m ago";
    if (d < 86400) return Math.floor(d / 3600) + "h ago";
    return Math.floor(d / 86400) + "d ago";
}

async function call(method, path, body) {
    const res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body !== undefined ? { "content-type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
        const msg = (data && (data.statusMessage || data.message)) || (res.status + " " + res.statusText);
        throw new Error(msg);
    }
    return data;
}

const BASE = "/api/admin/mapeditor";

export const api = {
    status: () => call("GET", BASE + "/status"),
    overlays: () => call("GET", BASE + "/overlays"),
    overlay: prefix => call("GET", BASE + "/overlays/" + encodeURIComponent(prefix)),
    saveOverlay: (prefix, doc) => call("POST", BASE + "/overlays/" + encodeURIComponent(prefix), { doc }),
    deleteOverlay: prefix => call("DELETE", BASE + "/overlays/" + encodeURIComponent(prefix)),
    npcs: () => call("GET", BASE + "/npcs"),
    saveNpcs: npcs => call("POST", BASE + "/npcs", { npcs }),
    saveCollision: (prefix, doc) => call("POST", BASE + "/collision/" + encodeURIComponent(prefix), { doc }),
    restart: () => call("POST", BASE + "/restart", {})
};

export function toast(msg, kind) {
    let box = document.querySelector(".mped-toasts");
    if (!box) {
        box = document.createElement("div");
        box.className = "mped-toasts";
        document.body.appendChild(box);
    }
    const t = document.createElement("div");
    t.className = "mped-toast" + (kind ? " " + kind : "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 6000);
}

let modalEl = null;

export function modal(html, wide) {
    closeModal();
    modalEl = document.createElement("div");
    modalEl.className = "mped-modal-back";
    modalEl.innerHTML = '<div class="mped-modal' + (wide ? " wide" : "") + '">' + html + "</div>";
    modalEl.addEventListener("mousedown", e => { if (e.target === modalEl) closeModal(); });
    document.body.appendChild(modalEl);
    return modalEl.firstElementChild;
}

export function closeModal() {
    if (modalEl) { modalEl.remove(); modalEl = null; }
}
