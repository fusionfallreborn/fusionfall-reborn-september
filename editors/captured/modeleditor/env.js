const BASE = "/api/admin/modeleditor";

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
    if (!res.ok) throw new Error((data && (data.statusMessage || data.message)) || (res.status + " " + res.statusText));
    return data;
}

export const api = {
    characters: () => call("GET", BASE + "/characters"),
    items: () => call("GET", BASE + "/items"),
    dress: (type, id, gender, rigRef, hair) => call("GET", BASE + "/dress?type=" + (type | 0) + "&id=" + (id | 0) +
        "&gender=" + (gender === 2 ? 2 : 1) + (rigRef ? "&rigref=" + encodeURIComponent(rigRef) : "") +
        (hair ? "&hair=" + (hair | 0) : "")),
    hnpc: (num, type) => call("GET", BASE + "/hnpc?panel=1&num=" + (num | 0) + "&type=" + (type | 0)),
    hnpcEdit: (target, edit, preview, from) => call("POST", BASE + "/hnpclook",
        { scope: target.scope, id: target.id, num: target.num, edit, preview: !!preview, from: from || null }),
    palettes: () => call("GET", BASE + "/palettes"),
    hnpcCustom: () => call("GET", BASE + "/hnpccustom"),
    hnpcMake: body => call("POST", BASE + "/hnpccustom", body),
    fits: () => call("GET", BASE + "/itemfit"),
    saveFit: (type, id, gender, fit, also) => call("POST", BASE + "/itemfit", { type, id, gender, fit, also: !!also }),
    saveItemTex: (type, id, gender, file) => call("POST", BASE + "/itemtex", { type, id, gender, file }),
    saveItemRig: (type, id, gender, ref, also) => call("POST", BASE + "/itemrig", { type, id, gender, ref, also: !!also }),
    saveItemTags: (type, id, tags) => call("POST", BASE + "/itemtags", { type, id, tags }),
    saveItemTrail: (type, id, trail) => call("POST", BASE + "/itemtrail", { type, id, trail }),
    cloneItem: (type, id, name) => call("POST", BASE + "/itemclone", { type, id, name }),
    hairStylePlan: (model, name, male, female) => call("GET", BASE + "/hairstyle?model=" + encodeURIComponent(model) +
        "&name=" + encodeURIComponent(name) + "&male=" + (male ? 1 : 0) + "&female=" + (female ? 1 : 0)),
    hairStyles: gender => call("GET", BASE + "/hairstyles?gender=" + (gender === 2 ? 2 : 1)),
    accessoryPlan: (model, name, slot, opts) => call("GET", BASE + "/accessory?model=" + encodeURIComponent(model) +
        "&name=" + encodeURIComponent(name) + "&slot=" + encodeURIComponent(slot) +
        "&sex=" + ((opts && opts.sex) | 0) + "&equipType=" + ((opts && opts.equipType) | 0) +
        "&level=" + ((opts && opts.level) | 0) + "&aniStyle=" + ((opts && opts.aniStyle) | 0)),
    saveItemIcon: (type, id, file, data) => call("POST", BASE + "/itemicon", { type, id, file, data }),
    textureUses: file => call("GET", BASE + "/textureuses?file=" + encodeURIComponent(file)),
    saveTexSwap: (target, from, file) => call("POST", BASE + "/texswap", Object.assign({ from, file }, target)),
    npcProps: () => call("GET", BASE + "/npcprops"),
    saveNpcProps: (scope, id, patch) => call("POST", BASE + "/npcprops", Object.assign({ scope, id }, patch)),
    modelProps: () => call("GET", BASE + "/modelprops"),
    saveModelProps: (name, doc) => call("POST", BASE + "/modelprops", { name, doc }),
    iconPresets: () => call("GET", BASE + "/iconpresets"),
    saveIconPreset: (name, post) => call("POST", BASE + "/iconpresets", { name, post }),
    deleteIconPreset: name => call("DELETE", BASE + "/iconpresets/" + encodeURIComponent(name)),
    publishInfo: () => call("GET", BASE + "/publish"),
    publish: (names, icons, url, token) => call("POST", BASE + "/publish", { names, icons, url, token }),
    icons: () => call("GET", BASE + "/custom/icons"),
    saveIcon: (name, data) => call("POST", BASE + "/custom/icons", { name, data }),
    deleteIcon: name => call("DELETE", BASE + "/custom/icons/" + encodeURIComponent(name)),
    props: () => call("GET", BASE + "/custom/props"),
    saveProp: (name, meta, mesh) => call("POST", BASE + "/custom/props", mesh ? { name, meta, mesh } : { name, meta }),
    deleteProp: name => call("DELETE", BASE + "/custom/props/" + encodeURIComponent(name)),
    textures: () => call("GET", BASE + "/custom/textures"),
    uploadTexture: (name, data) => call("POST", BASE + "/custom/textures", { name, data }),
    deleteTexture: name => call("DELETE", BASE + "/custom/textures/" + encodeURIComponent(name))
};

export function toast(msg, kind) {
    let box = document.querySelector(".mdl-toasts");
    if (!box) {
        box = document.createElement("div");
        box.className = "mdl-toasts";
        document.body.appendChild(box);
    }
    const t = document.createElement("div");
    t.className = "mdl-toast" + (kind ? " " + kind : "");
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => t.remove(), 6000);
}

let modalEl = null;

export function modal(html, wide) {
    closeModal();
    modalEl = document.createElement("div");
    modalEl.className = "mdl-modal-back";
    modalEl.innerHTML = '<div class="mdl-modal' + (wide ? " wide" : "") + '">' + html + "</div>";
    modalEl.addEventListener("mousedown", e => { if (e.target === modalEl) closeModal(); });
    document.body.appendChild(modalEl);
    return modalEl.firstElementChild;
}

export function closeModal() {
    if (modalEl) { modalEl.remove(); modalEl = null; }
}

export function modalOpen() { return !!modalEl; }
