const IMG = /\.(png|jpg|jpeg|webp)$/i;
const FBX = /\.fbx$/i;

function base(name) { return name.replace(/^.*[\/]/, "").replace(/\.[^.]+$/, "").toLowerCase(); }

function readEntry(entry) {
    return new Promise(res => {
        if (entry.isFile) entry.file(f => res([f]), () => res([]));
        else if (entry.isDirectory) {
            const reader = entry.createReader();
            const all = [];
            const step = () => reader.readEntries(async list => {
                if (!list.length) { res(all); return; }
                for (const e of list) all.push(...await readEntry(e));
                step();
            }, () => res(all));
            step();
        } else res([]);
    });
}

export async function filesFromDrop(dt) {
    const out = [];
    const items = dt.items ? Array.from(dt.items) : [];
    const entries = items.map(i => i.webkitGetAsEntry ? i.webkitGetAsEntry() : null).filter(Boolean);
    if (entries.length) { for (const e of entries) out.push(...await readEntry(e)); }
    else for (const f of Array.from(dt.files || [])) out.push(f);
    return out;
}

function referencedTextures(buf) {
    const bytes = new Uint8Array(buf);
    const n = Math.min(bytes.length, 8 * 1024 * 1024);
    let s = "";
    for (let i = 0; i < n; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(n, i + 0x8000)));
    const found = [];
    const re = /([A-Za-z0-9_\-. ]+)\.(png|jpg|jpeg|webp|tga|bmp|dds)/gi;
    let m;
    while ((m = re.exec(s))) { const b = m[1].toLowerCase().trim(); if (found.indexOf(b) < 0) found.push(b); }
    return found;
}

/*
 * The picture that belongs to this model, decided on names alone: the same
 * name, one name inside the other, or a texture the .fbx itself asks for.
 *
 * Kept apart from matchTexture because a list that was dropped and a list that
 * happens to be sitting on the server are not the same kind of evidence. A
 * single dropped image was meant for the model beside it; a single stored
 * texture was not meant for anything in particular.
 */
export function matchTextureByName(fbxFile, buf, images) {
    if (!images || !images.length) return null;
    const b = base(fbxFile.name);
    let hit = images.find(i => base(i.name) === b);
    if (hit) return hit;
    hit = images.find(i => base(i.name).indexOf(b) >= 0 || b.indexOf(base(i.name)) >= 0);
    if (hit) return hit;
    const refs = referencedTextures(buf);
    for (const r of refs) { hit = images.find(i => base(i.name) === r); if (hit) return hit; }
    return null;
}

export function matchTexture(fbxFile, buf, images) {
    if (!images.length) return null;
    return matchTextureByName(fbxFile, buf, images) || (images.length === 1 ? images[0] : null);
}

/* One name against a list of pictures: the same name, or one inside the other. */
export function textureNamed(want, images) {
    if (!want || !images || !images.length) return null;
    const b = base(String(want));
    if (!b) return null;
    const exact = images.find(i => base(i.name) === b);
    if (exact) return exact;
    // a two-letter material name is inside half the shelf; that is not a match
    if (b.length < 3) return null;
    return images.find(i => {
        const n = base(i.name);
        return n.length >= 3 && (n.indexOf(b) >= 0 || b.indexOf(n) >= 0);
    }) || null;
}

/*
 * The picture for ONE material of a model, off the shelf.
 *
 * A model with several materials wants several pictures, and the material
 * itself says which: the .fbx names the texture it was authored against, and
 * that name survives parsing even though the file it points at does not (there
 * is no folder to load it from, so the loader leaves an empty texture with the
 * name still on it). The material's own name is the next best thing, and then
 * the model's name joined to it, which is how an exported set tends to be named.
 *
 * A material whose picture was EMBEDDED in the .fbx is left alone: it already
 * has the artwork it was made with, and the shelf has nothing to add.
 */
export function shelfTextureFor(mat, stem, images) {
    if (!mat || !images || !images.length) return null;
    const src = mat.map && mat.map.image ? mat.map.image.src : "";
    if (typeof src === "string" && /^(blob:|data:)/i.test(src)) return null;

    return textureNamed(mat.map && mat.map.name, images)
        || textureNamed(src, images)
        || textureNamed(mat.name, images)
        || textureNamed(mat.name && stem ? stem + "_" + mat.name : "", images);
}

export function groupDrop(files) {
    const fbx = files.filter(f => FBX.test(f.name));
    const images = files.filter(f => IMG.test(f.name));
    return { fbx, images };
}

export function installDropZone(el, onFiles, onHover) {
    const over = e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (onHover) onHover(true); };
    const leave = () => { if (onHover) onHover(false); };
    el.addEventListener("dragenter", over);
    el.addEventListener("dragover", over);
    el.addEventListener("dragleave", leave);
    el.addEventListener("drop", async e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        leave();
        onFiles(await filesFromDrop(e.dataTransfer));
    });
}

function hasFiles(e) {
    const t = e.dataTransfer && e.dataTransfer.types;
    return !!t && Array.prototype.indexOf.call(t, "Files") >= 0;
}

export async function importDropped(custom, files, scale, report) {
    const { fbx, images } = groupDrop(files);
    if (!fbx.length) { report("No .fbx file in the drop.", "err"); return []; }
    const added = [];
    for (const f of fbx) {
        const name = base(f.name).replace(/[^A-Za-z0-9_\-. ]/g, "").slice(0, 48) || "prop";
        try {
            const buf = await f.arrayBuffer();
            const tex = matchTexture(f, buf, images);
            const shelf = tex ? null : matchTextureByName(f, buf, custom.textureList());
            const kept = await custom.add(name, buf, tex || null, scale > 0 ? scale : 1, undefined, shelf ? shelf.name : "");
            added.push(name);
            report("Added " + name + (tex ? " with " + tex.name
                : shelf ? " with " + shelf.name + " off the shelf" : " (no texture)"));
            if (kept && kept.sizeNote) report(name + " is " + kept.sizeNote, "err");
        } catch (e) { report(f.name + ": " + e.message, "err"); }
    }
    return added;
}
