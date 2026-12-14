import { api } from "./env.js";
import { shelfTextureFor } from "../shared/dropfiles.js";
import { fbxParts, sizeNote } from "../shared/fbxparts.js";

export function safeName(n) { return String(n || "").replace(/[^A-Za-z0-9_\-. ]/g, "").trim().slice(0, 48); }

const KINDS = ["prop", "item", "npc"];

// What a kind is drawn with when nothing has been chosen by hand: a worn piece
// uses the game's own item shading, everything else the prop one.
const SHADER_FOR_KIND = { prop: "prop", item: "item", npc: "prop" };

export class CustomStore {
    constructor(E, stage) {
        this.E = E;
        this.THREE = E.THREE;
        this.stage = stage;
        this.props = {};
        this.textures = [];
        this.loader = null;
        this.base = "/game/";
    }

    get OC() { return this.E.FFMap.OverlayCustom; }

    async init() {
        const [p, t] = await Promise.all([api.props(), api.textures()]);
        this.props = {};
        for (const e of p.props || []) this.props[e.name] = { name: e.name, meta: e.meta || {}, parts: null, materials: null, bytes: e.bytes };
        this.textures = t.textures || [];
        this.stampTextures();
    }

    async refreshTextures() {
        const t = await api.textures();
        this.textures = t.textures || [];
        this.stampTextures();
        return this.textures;
    }

    // every file on the shelf gets its mtime into its URL, so a texture written
    // again under the same name is fetched again rather than read from the cache
    stampTextures() {
        for (const t of this.textures) this.OC.stampTexture(t.name, t.mtime || 0);
    }

    list() {
        return Object.keys(this.props).sort((a, b) => a.localeCompare(b)).map(n => {
            const p = this.props[n];
            const meta = p.meta || {};
            return { kind: "custom", modelKind: meta.kind || "prop", id: "custom:" + n, name: n, label: n, bytes: p.bytes || 0, meta: meta };
        });
    }

    textureList() { return this.textures.slice(); }

    // sealed on disk, so the preview asks the admin route to open it rather
    // than handing the browser a URL it cannot decode
    textureUrl(file) { return "/api/admin/asset/custom/textures/" + encodeURIComponent(file); }

    shaderKinds() { return (this.OC.SHADER_KINDS || ["prop"]).slice(); }

    async ensureLoader() {
        if (this.loader) return this.loader;
        window.FFThree = this.THREE;
        const mod = await import("/shared/vendor/fbx.js?v=" + (window.__mdledV || "1"));
        this.loader = new mod.FBXLoader();
        return this.loader;
    }

    async uploadTexture(file, nameOverride) {
        const url = await new Promise((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(r.result);
            r.onerror = () => rej(new Error("could not read " + file.name));
            r.readAsDataURL(file);
        });
        return this.putTexture(nameOverride || file.name, url);
    }

    /* A picture that was made here rather than picked off a disk: a texture
     * read back out of a bundle, for one. */
    async putTexture(wanted, dataUrl) {
        let name = safeName(wanted);
        if (!/\.(png|jpg|jpeg|webp)$/i.test(name)) name += ".png";
        const r = await api.uploadTexture(name, dataUrl);
        this.OC.dropTexture(this.base, name);
        const known = this.textures.find(t => t.name === name);
        if (known) { known.bytes = r.bytes; known.mtime = Math.floor(Date.now() / 1000); }
        else this.textures.push({ name: name, bytes: r.bytes, mtime: Math.floor(Date.now() / 1000) });
        return name;
    }

    /*
     * Redraw a shelf texture at a chosen square size and store it under its own
     * name, so everything already pointing at it keeps pointing at it and only
     * the file behind the name changes. The picture is scaled in the browser --
     * the shelf keeps one copy per name, so going back up is a stretch of what
     * is left, not the detail that was thrown away.
     */
    async resizeTexture(name, px) {
        const size = px | 0;
        if (!(size > 0)) throw new Error("no size was picked");
        const img = await new Promise((res, rej) => {
            const i = new Image();
            i.onload = () => res(i);
            i.onerror = () => rej(new Error("the stored picture could not be read"));
            i.src = this.textureUrl(name) + "?cb=" + Date.now();
        });
        const was = [img.naturalWidth, img.naturalHeight];
        const cv = document.createElement("canvas");
        cv.width = size;
        cv.height = size;
        const g = cv.getContext("2d");
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = "high";
        g.drawImage(img, 0, 0, size, size);

        // an uploaded .jpg stays a .jpg: the name is what a model refers to and
        // what the file is called, so the bytes have to match the extension
        const jpeg = /\.jpe?g$/i.test(name);
        const webp = /\.webp$/i.test(name);
        const type = jpeg ? "image/jpeg" : (webp ? "image/webp" : "image/png");
        const url = jpeg || webp ? cv.toDataURL(type, 0.92) : cv.toDataURL(type);
        const r = await api.uploadTexture(name, url);
        this.OC.dropTexture(this.base, name);
        const mtime = Math.floor(Date.now() / 1000);
        const known = this.textures.find(t => t.name === name);
        if (known) { known.bytes = r.bytes; known.mtime = mtime; }
        return { name: name, bytes: r.bytes, mtime: mtime, px: size, was: was };
    }

    async deleteTexture(name) {
        await api.deleteTexture(name);
        this.textures = this.textures.filter(t => t.name !== name);
        this.OC.dropTexture(this.base, name);
    }

    /*
     * `storedTexture` is a file already on the shelf, named rather than
     * uploaded: a model dropped on its own can be recognised by a texture that
     * was uploaded earlier, and re-uploading it under a second name would leave
     * the shelf with two copies of the same picture.
     */
    async add(name, fbxBuffer, imageFile, scale, modelKind, storedTexture) {
        const THREE = this.THREE;
        name = safeName(name) || "model";
        const loader = await this.ensureLoader();
        const obj = loader.parse(fbxBuffer, "");
        obj.updateMatrixWorld(true);
        let texName = null;
        if (imageFile) texName = await this.uploadTexture(imageFile, name + "_" + imageFile.name);
        const shelfPick = src => {
            if (texName) return texName;
            const hit = shelfTextureFor(src, name, this.textures);
            return hit ? hit.name : (storedTexture || "");
        };
        const s = scale > 0 ? scale : 1;
        const kind = KINDS.indexOf(modelKind) >= 0 ? modelKind : "prop";
        const defaultShader = SHADER_FOR_KIND[kind];

        const { parts, materials: metaMats, size } = fbxParts(THREE, obj, s, (src, fallback) => {
            const col = src && src.color ? [src.color.r, src.color.g, src.color.b] : [1, 1, 1];
            const tex = shelfPick(src);
            return { name: (src && src.name) || fallback || name, shader: defaultShader,
                     color: tex ? [1, 1, 1] : col, texture: tex,
                     transparent: false, opacity: 1, doubleSide: false };
        });
        if (!parts.length) throw new Error("No meshes found in the FBX.");
        const meta = { name: name, scale: s, kind: kind, materials: metaMats };
        await api.saveProp(name, meta, { parts: parts });
        this.OC.dropCustomMesh(this.base, name);
        this.props[name] = { name: name, meta: meta, parts: null, materials: null, size: size, sizeNote: sizeNote(size, s) };
        return this.props[name];
    }

    /*
     * A model that was not dropped as a file: the parts and materials are
     * already in the store's own shape (see hairextract.js), so there is no
     * FBX to parse and no scale to fold in -- what came in is what is kept.
     */
    async addBaked(name, parts, materials, extra) {
        name = safeName(name) || "model";
        const meta = Object.assign({ name: name, scale: 1, kind: "item", materials: materials }, extra || {});
        await api.saveProp(name, meta, { parts: parts });
        this.OC.dropCustomMesh(this.base, name);
        this.props[name] = { name: name, meta: meta, parts: null, materials: null };
        return this.props[name];
    }

    /*
     * Bind a model to a body's skeleton, or let it go again.
     *
     * The per-vertex weights belong to the geometry, so they go into the mesh
     * file beside the vertices they are for; the bones, their bind inverses and
     * where the fit put the piece are small and describe the whole model, so
     * they go into the meta. Both are kept PER BODY: the two skeletons are not
     * the same shape and the fits are not the same either.
     */
    async setRig(name, gender, rig, skins) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        const key = gender === 2 ? "f" : "m";
        const skinKey = gender === 2 ? "skinF" : "skinM";

        const url = this.base + "overlays/custom/props/" + encodeURIComponent(name) + ".mesh.json?cb=" + Date.now();
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error("the stored mesh for " + name + " could not be read");
        const mesh = await res.json();
        if (!mesh || !Array.isArray(mesh.parts) || !mesh.parts.length)
            throw new Error("the stored mesh for " + name + " is empty");

        for (let i = 0; i < mesh.parts.length; i++) {
            const one = skins ? skins[i] : null;
            if (one && one.index && one.weight) mesh.parts[i][skinKey] = { index: one.index, weight: one.weight };
            else delete mesh.parts[i][skinKey];
        }

        if (rig) {
            if (!p.meta.rig) p.meta.rig = {};
            p.meta.rig[key] = rig;
        } else if (p.meta.rig) {
            delete p.meta.rig[key];
            if (!p.meta.rig.m && !p.meta.rig.f) delete p.meta.rig;
        }

        await api.saveProp(name, p.meta, mesh);
        this.OC.dropCustomMesh(this.base, name);
        if (this.E.FFAvatar && this.E.FFAvatar.dropOverlaySkin) this.E.FFAvatar.dropOverlaySkin(name);
        p.parts = null;
        p.materials = null;
        return true;
    }

    /*
     * A bound piece being nudged: the weights say which bones a vertex hangs
     * off and the bind says where the piece sits, so moving it is a matter of
     * the bind alone and the mesh file is left where it is.
     */
    async setRigFit(name, gender, fit, bind) {
        const p = this.props[name];
        const key = gender === 2 ? "f" : "m";
        if (!p || !p.meta || !p.meta.rig || !p.meta.rig[key]) return false;
        p.meta.rig[key].fit = fit;
        if (bind && bind.length === 16) p.meta.rig[key].bind = bind;
        await api.saveProp(name, p.meta, null);
        this.OC.dropCustomMesh(this.base, name);
        if (this.E.FFAvatar && this.E.FFAvatar.dropOverlaySkin) this.E.FFAvatar.dropOverlaySkin(name);
        return true;
    }

    /*
     * Weights that were tuned after the bind: the bones and the bind are
     * untouched, only what each vertex hangs off by how much. The knobs that
     * produced them ride along in the meta so the panel can show what was done,
     * but the weights in the mesh file are the truth -- the game reads those and
     * nothing else.
     */
    async setWeights(name, gender, skins, how) {
        const p = this.props[name];
        const key = gender === 2 ? "f" : "m";
        const skinKey = gender === 2 ? "skinF" : "skinM";
        if (!p || !p.meta || !p.meta.rig || !p.meta.rig[key]) return false;

        const url = this.base + "overlays/custom/props/" + encodeURIComponent(name) + ".mesh.json?cb=" + Date.now();
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error("the stored mesh for " + name + " could not be read");
        const mesh = await res.json();
        if (!mesh || !Array.isArray(mesh.parts) || !mesh.parts.length)
            throw new Error("the stored mesh for " + name + " is empty");

        for (let i = 0; i < mesh.parts.length; i++) {
            const one = skins ? skins[i] : null;
            if (one && one.index && one.weight) mesh.parts[i][skinKey] = { index: one.index, weight: one.weight };
        }
        if (how) p.meta.rig[key].how = how;

        await api.saveProp(name, p.meta, mesh);
        this.OC.dropCustomMesh(this.base, name);
        if (this.E.FFAvatar && this.E.FFAvatar.dropOverlaySkin) this.E.FFAvatar.dropOverlaySkin(name);
        p.parts = null;
        p.materials = null;
        return true;
    }

    boundTo(name, gender) {
        const p = this.props[name];
        const rig = p && p.meta && p.meta.rig;
        return !!(rig && rig[gender === 2 ? "f" : "m"]);
    }

    /* Fields of a model's meta that have no editor of their own yet. */
    async setMeta(name, patch) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        Object.assign(p.meta, patch || {});
        await api.saveProp(name, p.meta, null);
        this.OC.dropCustomMesh(this.base, name);
        return true;
    }

    async remove(name) {
        await api.deleteProp(name);
        delete this.props[name];
        this.OC.dropCustomMesh(this.base, name);
    }

    async ensureParts(name) {
        const p = this.props[name];
        if (!p) return null;
        if (p.parts) return p;
        const proto = await this.OC.loadCustomMesh(this.base, name);
        if (!proto) return null;
        p.parts = proto.parts;
        p.materials = proto.materials;
        if (proto.meta && proto.meta.materials) p.meta = proto.meta;
        return p;
    }

    async fixTextures(p) {
        const metas = (p.meta && p.meta.materials) || [];
        if (!p.materials) return;
        for (let i = 0; i < metas.length && i < p.materials.length; i++) {
            const m = metas[i], live = p.materials[i];
            if (!m.texture || !live || this.OC.mapOf(live)) continue;
            const t = await this.OC.textureByRef(this.base, m.texture);
            if (t) this.OC.setMap(live, t);
        }
    }

    async previewObjects(name) {
        const THREE = this.THREE;
        const p = await this.ensureParts(name);
        if (!p) return [];
        await this.fixTextures(p);
        const FFToon = this.E.FFToon;
        return p.parts.map(part => {
            const m = new THREE.Mesh(part.geo, part.mat);
            m.name = part.name || name;
            m.matrixAutoUpdate = false;
            m.matrix.copy(part.local);

            // a piece drawn with the game's item shading gets the game's outline
            // too: the hull is a child of the mesh, so it travels with it. It
            // needs UVs on the geometry, which an FBX without them cannot give.
            const mat = part.mat;
            if (mat && mat.userData && mat.userData.ffShader === "item" && FFToon && FFToon.outline) {
                try { FFToon.outline(m); } catch (e) { }
            }
            return m;
        });
    }

    materials(name) {
        const p = this.props[name];
        if (!p) return [];
        const metas = (p.meta && p.meta.materials) || [];
        return metas.map((m, i) => {
            const live = p.materials ? p.materials[i] : null;
            const col = Array.isArray(m.color) ? m.color : [1, 1, 1];
            const hex = "#" + col.map(c => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("");
            const map = live ? this.OC.mapOf(live) : null;
            return {
                index: i,
                name: m.name || "",
                color: hex,
                texture: m.texture || "",
                shader: m.shader || "prop",
                transparent: !!m.transparent,
                doubleSide: !!m.doubleSide,
                opacity: typeof m.opacity === "number" ? m.opacity : 1,
                thumb: map ? this.stage.textureThumb(map) : (m.texture && !this.OC.parseRef(m.texture) ? this.textureUrl(m.texture) : null)
            };
        });
    }

    async setMaterial(name, index, patch) {
        const THREE = this.THREE;
        const p = this.props[name];
        if (!p || !p.meta || !p.meta.materials || !p.meta.materials[index]) return false;
        const m = p.meta.materials[index];
        if (patch.color) { const c = new THREE.Color(patch.color); m.color = [c.r, c.g, c.b]; }
        if (patch.transparent !== undefined) m.transparent = !!patch.transparent;
        if (patch.opacity !== undefined) m.opacity = Math.max(0, Math.min(1, +patch.opacity));
        if (patch.doubleSide !== undefined) m.doubleSide = !!patch.doubleSide;
        if (patch.name !== undefined) m.name = patch.name;
        if (patch.texture !== undefined) m.texture = patch.texture || "";
        if (patch.shader !== undefined) m.shader = patch.shader;
        if (!p.materials) await this.ensureParts(name);

        let rebuilt = false;
        if (p.materials && p.materials[index]) {
            if (patch.shader !== undefined) {
                const fresh = await this.OC.materialFromMeta(this.base, m);
                if (fresh) {
                    const old = p.materials[index];
                    p.materials[index] = fresh;
                    for (const part of p.parts || []) if (part.mat === old || part.matIndex === index) part.mat = fresh;
                    rebuilt = true;
                }
            } else {
                const live = p.materials[index];
                this.OC.setColor(live, m.color[0], m.color[1], m.color[2]);
                live.transparent = !!m.transparent;
                live.depthWrite = !m.transparent;
                live.opacity = m.opacity;
                live.side = m.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
                live.name = m.name;
                if (patch.texture !== undefined) {
                    if (!m.texture) this.OC.setMap(live, null);
                    else { const t = await this.OC.textureByRef(this.base, m.texture); this.OC.setMap(live, t || null); }
                }
                live.needsUpdate = true;
            }
        }
        await api.saveProp(name, p.meta, null);
        this.OC.dropCustomMesh(this.base, name);
        return rebuilt ? "rebuilt" : true;
    }

    async setSlot(name, slot) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        p.meta.slot = slot;
        await api.saveProp(name, p.meta, null);
        return true;
    }

    async setFit(name, gender, fit) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        const key = gender === 2 ? "fitF" : "fitM";
        if (fit) p.meta[key] = fit;
        else delete p.meta[key];
        await api.saveProp(name, p.meta, null);
        return true;
    }

    async setKind(name, modelKind) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        const was = p.meta.kind || "prop";
        const kind = KINDS.indexOf(modelKind) >= 0 ? modelKind : "prop";
        p.meta.kind = kind;

        // materials still sitting on the old kind's default follow it; one that
        // was picked by hand is left where the user put it
        const from = SHADER_FOR_KIND[was], to = SHADER_FOR_KIND[kind];
        let moved = false;
        if (from !== to) for (const m of p.meta.materials || []) {
            if ((m.shader || "prop") !== from) continue;
            m.shader = to;
            moved = true;
        }
        await api.saveProp(name, p.meta, null);
        if (moved) {
            this.OC.dropCustomMesh(this.base, name);
            p.parts = null;
            p.materials = null;
        }
        return true;
    }

    async setAniStyle(name, style) {
        const p = this.props[name];
        if (!p || !p.meta) return false;
        p.meta.aniStyle = style | 0;
        await api.saveProp(name, p.meta, null);
        return true;
    }

    async setScale(name, scale) {
        const THREE = this.THREE;
        const p = this.props[name];
        if (!p || !p.meta) return false;
        const want = scale > 0 ? scale : 1;
        const had = p.meta.scale > 0 ? p.meta.scale : 1;
        if (Math.abs(want - had) < 1e-6) return false;

        const url = this.base + "overlays/custom/props/" + encodeURIComponent(name) + ".mesh.json?cb=" + Date.now();
        const res = await fetch(url, { cache: "no-cache" });
        if (!res.ok) throw new Error("the stored mesh for " + name + " could not be read");
        const mesh = await res.json();
        if (!mesh || !Array.isArray(mesh.parts) || !mesh.parts.length) throw new Error("the stored mesh for " + name + " is empty");

        const S = new THREE.Matrix4().makeScale(want / had, want / had, want / had);
        for (const part of mesh.parts) {
            if (!Array.isArray(part.local) || part.local.length !== 16) { part.local = S.clone().toArray(); continue; }
            part.local = new THREE.Matrix4().fromArray(part.local).premultiply(S).toArray();
        }
        p.meta.scale = want;
        await api.saveProp(name, p.meta, mesh);
        this.OC.dropCustomMesh(this.base, name);
        p.parts = null;
        p.materials = null;
        return true;
    }
}
