/*
 * Item artwork for the editor's own lists.
 *
 * An icon row says which picture an item uses, and there are three places the
 * picture can be:
 *
 *   - a custom item names its own PNG on the host ("ff/icons/x.png"), rooted at
 *     the web root the way the game client roots it, and used if it is really
 *     there -- that file lives wherever the game is served from, not with the
 *     site, so the bundle artwork the row still names is the fallback
 *   - a nano or a custom icon lives in FFRGui.resourceFile
 *   - everything else lives in Icons.resourceFile
 *
 * The two bundles are read with the engine the page has already loaded and the
 * texture is decoded into a blob url, which is the same route the site's own
 * pages take. Decoding is lazy: a list of several hundred rows only pays for
 * the ones that are actually on screen.
 */

const PREFIX = [
    "wpnicon_", "nanoicon_", "skillicon_", "cosicon_", "npcicon_", "nanoready_",
    "questitemicon_", "generalitemicon_", "mobicon_", "fusionicon_", "hnpcicon_",
    "transport_", "vehicle_"
];

const BUNDLE = {
    FFRGui: "FFRGui.resourceFile",
    Icons: "Icons.resourceFile"
};

let E = null;
const urls = new Map();
const jobs = new Map();

/** The engine the page loaded, so the bundles are not opened a second time. */
export function useEngine(engine) { E = engine; }

function pad2(n) { return n >= 0 && n < 10 ? "0" + n : String(n); }

/** The picture a custom item names for itself, or "". */
export function directIcon(icon) {
    const url = icon && icon.url;
    if (!url) return "";
    return url.charAt(0) === "/" || url.indexOf("://") > 0 ? url : "/" + url;
}

/** Where the picture sits inside the bundles, or "" when the row names none. */
export function iconPath(icon) {
    if (!icon) return "";
    const prefix = PREFIX[icon.type | 0];
    if (!prefix) return "";
    const name = prefix + pad2(icon.number | 0);

    if (icon.type === 1) return "FFRGui/NanoIcons/Normal/" + name + ".png";
    if (icon.type === 5) return "FFRGui/NanoIcons/Locked/" + name + ".png";
    if (!icon.custom) return "Icons/" + name + ".png";

    const stem = prefix.replace(/_$/, "");
    return "FFRGui/Icons/" + stem.charAt(0).toUpperCase() + stem.slice(1) + "/" + name + ".png";
}

function split(path) {
    const parts = path.split("/");
    const last = parts[parts.length - 1];
    const key = last.split(".")[0];
    if (BUNDLE[parts[0]] && parts[0] === "FFRGui")
        return { bundle: BUNDLE.FFRGui, key, caret: path.replace(/\//g, "^"), container: "" };
    if (parts[0] === "Icons")
        return { bundle: BUNDLE.Icons, key, caret: "", container: path.toLowerCase() };
    return { bundle: "", key, caret: "", container: "" };
}

function nameIndex(entry) {
    if (entry._iconNames) return entry;
    const byName = Object.create(null);
    const lower = Object.create(null);
    for (const o of entry.asset.objects) {
        if (o.classId !== 28) continue;
        const tree = entry.asset.treeFor(o);
        if (!tree) continue;
        const name = E.FFU.getName(tree, o, entry.asset.little);
        if (!name) continue;
        if (!(name in byName)) byName[name] = o;
        const lc = name.toLowerCase();
        if (!(lc in lower)) lower[lc] = o;
    }
    entry._iconNames = byName;
    entry._iconNamesLower = lower;
    return entry;
}

function findAsset(entry, path) {
    const at = split(path);
    nameIndex(entry);
    const byName = entry._iconNames;

    if (at.caret && byName[at.caret]) return byName[at.caret];
    for (const k of [at.container, at.key]) {
        if (!k) continue;
        const ptr = entry.container[k];
        if (ptr && entry.asset.byPath[ptr.pathId]) return entry.asset.byPath[ptr.pathId];
    }
    if (byName[at.key]) return byName[at.key];

    const lower = entry._iconNamesLower;
    return lower[(at.caret || at.key).toLowerCase()] || lower[at.key.toLowerCase()] || null;
}

async function decode(entry, obj) {
    const v = E.FFU.readObject(entry.asset.treeFor(obj), obj, entry.asset.little);
    if (!v || v.m_Width === undefined) return "";

    const w = v.m_Width, h = v.m_Height, fmt = v.m_TextureFormat;
    const data = E.FFU.unwrapArray(v["image data"]);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const rgba = E.FFTex.decode(bytes.subarray(0, E.FFTex.mip0Size(w, h, fmt)), w, h, fmt, true);

    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    canvas.getContext("2d").putImageData(
        new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.length), w, h), 0, 0);

    return new Promise(resolve => {
        canvas.toBlob(b => resolve(b ? URL.createObjectURL(b) : ""), "image/png");
    });
}

async function fromBundle(path) {
    const at = split(path);
    if (!at.bundle || !E) return "";
    const entry = await E.FFBundles.get(at.bundle);
    const obj = findAsset(entry, path);
    return obj ? await decode(entry, obj) : "";
}

/*
 * A named PNG is only on the host the game is actually served from, so it is
 * tried before it is trusted: when it is not there the icon row still points at
 * artwork in the bundles, and that is drawn instead of a broken picture.
 */
function reachable(url) {
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = url;
    });
}

function keyOf(icon) { return directIcon(icon) || iconPath(icon); }

/** Forget one icon's picture, so a replaced one is fetched again. */
export function forgetIcon(icon) {
    const key = keyOf(icon);
    if (key) { urls.delete(key); jobs.delete(key); }
}

/** What is already in hand for this icon, without going and getting it. */
export function iconNow(icon) {
    const key = keyOf(icon);
    return key ? (urls.get(key) || "") : "";
}

/** The icon's picture, fetched the first time it is asked for. */
export function iconSrc(icon) {
    const key = keyOf(icon);
    if (!key) return Promise.resolve("");
    if (urls.has(key)) return Promise.resolve(urls.get(key));

    let job = jobs.get(key);
    if (!job) {
        const direct = directIcon(icon);
        const path = iconPath(icon);
        const find = direct
            ? reachable(direct).then(ok => ok ? direct : (path ? fromBundle(path) : ""))
            : fromBundle(path);
        job = find.catch(() => "").then(url => {
            urls.set(key, url);
            jobs.delete(key);
            return url;
        });
        jobs.set(key, job);
    }
    return job;
}
