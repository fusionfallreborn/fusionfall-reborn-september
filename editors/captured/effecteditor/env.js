const BASE = "/api/admin/effecteditor";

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

export function h(tag, attrs, children) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
        if (k === "class") el.className = attrs[k];
        else if (k === "text") el.textContent = attrs[k];
        else if (k === "html") el.innerHTML = attrs[k];
        else if (k.indexOf("on") === 0) el.addEventListener(k.substring(2), attrs[k]);
        else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) el.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    }
    if (children) for (const c of children) if (c) el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    return el;
}

export function btn(label, fn, cls) {
    return h("button", { class: "efx-btn" + (cls ? " " + cls : ""), text: label, type: "button", onclick: fn });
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
    effects: () => call("GET", BASE + "/effects"),
    save: (id, doc) => call("POST", BASE + "/props", { id, doc }),
    create: (base, name, doc) => call("POST", BASE + "/new", { base, name, doc }),
    textures: () => call("GET", BASE + "/textures"),
    uploadTexture: (name, data) => call("POST", BASE + "/textures", { name, data }),
    mannequin: gender => call("GET", BASE + "/mannequin?gender=" + (gender || 1))
};

export function toast(msg, kind) {
    let box = document.querySelector(".efx-toasts");
    if (!box) {
        box = document.createElement("div");
        box.className = "efx-toasts";
        document.body.appendChild(box);
    }
    const t = document.createElement("div");
    t.className = "efx-toast" + (kind ? " " + kind : "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 6000);
}

export function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

export function prune(v) {
    if (Array.isArray(v)) return v;
    if (!v || typeof v !== "object") return v;
    for (const k of Object.keys(v)) {
        const c = v[k];
        if (c && typeof c === "object" && !Array.isArray(c)) {
            prune(c);
            if (!Object.keys(c).length) delete v[k];
        } else if (Array.isArray(c) && !c.length) delete v[k];
        else if (c === undefined) delete v[k];
    }
    return v;
}
