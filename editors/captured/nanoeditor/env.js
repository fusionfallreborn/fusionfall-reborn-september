const BASE = "/api/admin/nanoeditor";

export function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g,
        c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
    return (n / 1048576).toFixed(2) + " MB";
}

export function fmtNum(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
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
    if (!res.ok) throw new Error((data && (data.statusMessage || data.message)) || (res.status + " " + res.statusText));
    return data;
}

export const api = {
    nanos: () => call("GET", BASE + "/nanos"),
    saveSwap: (id, from, file) => call("POST", BASE + "/props", { id, from, file }),
    textures: () => call("GET", BASE + "/textures"),
    uploadTexture: (name, data) => call("POST", BASE + "/textures", { name, data }),
    model: (id, full) => call("GET", BASE + "/model?id=" + encodeURIComponent(id) + (full ? "&full=1" : "")),
    saveModel: patch => call("POST", BASE + "/model", patch)
};

export function toast(msg, kind) {
    let box = document.querySelector(".nan-toasts");
    if (!box) {
        box = document.createElement("div");
        box.className = "nan-toasts";
        document.body.appendChild(box);
    }
    const t = document.createElement("div");
    t.className = "nan-toast" + (kind ? " " + kind : "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 6000);
}
