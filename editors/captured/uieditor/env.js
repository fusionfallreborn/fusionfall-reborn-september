/* The UI editor's own little host layer.
 *
 * The editor mounts inside the website's admin area but depends on nothing
 * from it: escaping, timestamps, toasts, the modal and the API calls all live
 * here, so the editor modules stay plain JS that any page can mount. The API
 * talks to the site's /api/admin/uilayouts endpoints with the admin session
 * cookie the browser already holds.
 */

export function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtAgo(ts) {
    ts = Number(ts);
    if (!ts) return "—";
    let d = Math.floor(Date.now() / 1000) - ts;
    if (d < 0) d = 0;
    if (d < 60) return d + "s ago";
    if (d < 3600) return Math.floor(d / 60) + "m ago";
    if (d < 86400) return Math.floor(d / 3600) + "h ago";
    return Math.floor(d / 86400) + "d ago";
}

/* ------------------------------------------------------------------- API */

async function call(method, path, body) {
    const res = await fetch(path, {
        method,
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) {
        const msg = (data && (data.statusMessage || data.message)) || res.status + " " + res.statusText;
        throw new Error(msg);
    }
    return data;
}

export const api = {
    list: () => call("GET", "/api/admin/uilayouts"),
    get: name => call("GET", "/api/admin/uilayouts/" + encodeURIComponent(name)),
    save: (name, doc) => call("POST", "/api/admin/uilayouts", { name, doc }),
    del: name => call("DELETE", "/api/admin/uilayouts/" + encodeURIComponent(name)),
};

/* ----------------------------------------------------------------- toasts */

let toastBox = null;

export function toast(msg, kind) {
    if (!toastBox || !toastBox.isConnected) {
        toastBox = document.createElement("div");
        toastBox.className = "uie-toasts";
        document.body.appendChild(toastBox);
    }
    const el = document.createElement("div");
    el.className = "uie-toast" + (kind === "err" ? " err" : "");
    el.textContent = msg;
    toastBox.appendChild(el);
    setTimeout(() => el.remove(), 6000);
}

/* ------------------------------------------------------------------ modal */

let modalBack = null;

export function modal(html, wide) {
    if (!modalBack || !modalBack.isConnected) {
        modalBack = document.createElement("div");
        modalBack.className = "uie-modal-back";
        modalBack.innerHTML = '<div class="uie-modal"></div>';
        modalBack.addEventListener("click", e => {
            if (e.target === modalBack) closeModal();
        });
        document.body.appendChild(modalBack);
    }
    const box = modalBack.firstElementChild;
    box.classList.toggle("wide", !!wide);
    box.innerHTML = html;
    modalBack.style.display = "";
}

export function closeModal() {
    if (modalBack) modalBack.style.display = "none";
}
