import { shelfTextureFor } from "../../shared/dropfiles.js";
import { fbxParts, sizeNote } from "../../shared/fbxparts.js";

const API = "/api/admin/mapeditor/custom";

async function call(method, path, body) {
    const res = await fetch(path, { method, credentials: "same-origin", headers: body !== undefined ? { "content-type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) throw new Error((data && (data.statusMessage || data.message)) || (res.status + " " + res.statusText));
    return data;
}

function safeName(n) { return String(n || "").replace(/[^A-Za-z0-9_\-. ]/g, "").trim().slice(0, 48); }

export class CustomProps {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.props = {};
        this.textures = [];
        this.loader = null;
        this.base = "/game/";
        this._metaTimers = {};
    }

    get OC() { return this.core.E.FFMap.OverlayCustom; }

    async init() {
        try {
            const [p, t] = await Promise.all([call("GET", API + "/props"), call("GET", API + "/textures")]);
            for (const e of p.props || []) this.props[e.name] = { name: e.name, meta: e.meta || {}, parts: null, materials: null, bytes: e.bytes };
            this.textures = t.textures || [];
            // the mtime goes into each URL: a file written again under the same
            // name is fetched again, not read back out of the browser cache
            if (this.OC.stampTexture) for (const x of this.textures) this.OC.stampTexture(x.name, x.mtime || 0);
        } catch (e) { console.warn("custom props list failed", e); }
    }

    async ensureLoader() {
        if (this.loader) return this.loader;
        const v = (window.__mapedV || Date.now());
        const mod = await import("/shared/vendor/fbx.js?v=" + v);
        this.loader = new mod.FBXLoader();
        return this.loader;
    }

    list() { return Object.keys(this.props).sort().map(n => ({ id: "custom:" + n, custom: n, label: n, fx: false })); }

    textureList() { return this.textures.slice(); }

    dongTextures() {
        const out = [];
        const seen = new Set();
        for (const st of this.core.map.dongs) {
            if (!st.group) continue;
            st.group.traverse(o => {
                if (!o.material) return;
                const mats = Array.isArray(o.material) ? o.material : [o.material];
                for (const m of mats) {
                    const list = [];
                    if (m.map) list.push(m.map);
                    if (m.uniforms) for (const k in m.uniforms) { const v = m.uniforms[k] && m.uniforms[k].value; if (v && v.isTexture) list.push(v); }
                    for (const t of list) {
                        const u = t.userData || {};
                        if (!u.ffBundle || !u.ffPathId || seen.has(t.uuid)) continue;
                        seen.add(t.uuid);
                        out.push({ ref: "@" + u.ffBundle + "#" + u.ffPathId, name: t.name || ("#" + u.ffPathId), bundle: u.ffBundle, tex: t,
                                   width: t.image ? t.image.width : 0, height: t.image ? t.image.height : 0 });
                    }
                }
            });
        }
        out.sort((a, b) => a.name.localeCompare(b.name));
        return out;
    }

    bundleNames() {
        const names = this.core.E.FFBundles.mounted(true).filter(n => /\.resourceFile$/i.test(n));
        names.sort();
        return names;
    }

    listBundleTextures(bundle) { return this.OC.listBundleTextures(bundle); }

    async refThumb(ref, tex) {
        if (!tex) tex = await this.OC.textureByRef(this.base, ref);
        return tex ? this.core.thumbs.texture(tex) : null;
    }

    refLabel(ref) {
        const r = this.OC.parseRef(ref);
        return r ? r.bundle.replace(/\.resourceFile$/i, "") + " #" + r.pathId : ref;
    }

    textureUrl(file) { return this.OC.texUrl(this.base, file); }

    async uploadTexture(file, nameOverride) {
        const url = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(file); });
        let name = safeName(nameOverride || file.name);
        if (!/\.(png|jpg|jpeg|webp)$/i.test(name)) name += ".png";
        const r = await call("POST", API + "/textures", { name: name, data: url });
        this.OC.dropTexture(this.base, name);
        if (!this.textures.some(t => t.name === name)) this.textures.push({ name: name, bytes: r.bytes, mtime: Math.floor(Date.now() / 1000) });
        else for (const t of this.textures) if (t.name === name) t.bytes = r.bytes;
        return name;
    }

    async deleteTexture(name) {
        await call("DELETE", API + "/textures/" + encodeURIComponent(name));
        this.textures = this.textures.filter(t => t.name !== name);
        this.OC.dropTexture(this.base, name);
    }

    async add(name, fbxBuffer, pngFile, scale, modelKind, storedTexture) {
        const THREE = this.THREE;
        name = safeName(name) || "prop";
        const loader = await this.ensureLoader();
        const obj = loader.parse(fbxBuffer, "");
        obj.updateMatrixWorld(true);
        let texName = null;
        if (pngFile) texName = await this.uploadTexture(pngFile, name + "_" + pngFile.name);
        const shelfPick = src => {
            if (texName) return texName;
            const hit = shelfTextureFor(src, name, this.textures);
            return hit ? hit.name : (storedTexture || "");
        };
        const s = scale > 0 ? scale : 1;

        const { parts, materials: metaMats, size } = fbxParts(THREE, obj, s, (src, fallback) => {
            const col = src && src.color ? [src.color.r, src.color.g, src.color.b] : [1, 1, 1];
            const tex = shelfPick(src);
            return { name: (src && src.name) || fallback || name, shader: "prop",
                     color: tex ? [1, 1, 1] : col, texture: tex,
                     transparent: false, opacity: 1, doubleSide: false };
        });
        if (!parts.length) throw new Error("No meshes found in the FBX.");
        const meta = { name: name, scale: s, materials: metaMats };
        await call("POST", API + "/props", { name: name, meta: meta, mesh: { parts: parts } });
        this.OC.dropCustomMesh(this.base, name);
        this.props[name] = { name: name, meta: meta, parts: null, materials: null, size: size, sizeNote: sizeNote(size, s) };
        delete this.core.thumbs.cache["c:" + name];
        return this.props[name];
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

    async remove(name) {
        await call("DELETE", API + "/props/" + encodeURIComponent(name));
        delete this.props[name];
        this.OC.dropCustomMesh(this.base, name);
        delete this.core.thumbs.cache["c:" + name];
    }

    materials(name) {
        const p = this.props[name];
        if (!p) return [];
        const metas = (p.meta && p.meta.materials) || [];
        return metas.map((m, i) => {
            const live = p.materials ? p.materials[i] : null;
            const col = Array.isArray(m.color) ? m.color : [1, 1, 1];
            const hex = "#" + col.map(c => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("");
            return { index: i, name: m.name || "", mesh: "", color: hex, hasTex: !!m.texture, texture: m.texture || "", shader: m.shader || "prop",
                     thumb: live && this.OC.mapOf(live) ? this.core.thumbs.texture(this.OC.mapOf(live)) : (m.texture ? (this.OC.parseRef(m.texture) ? null : this.textureUrl(m.texture)) : null),
                     transparent: !!m.transparent, doubleSide: !!m.doubleSide, opacity: typeof m.opacity === "number" ? m.opacity : 1 };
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
        if (p.materials && p.materials[index]) {
            if (patch.shader !== undefined) {
                let fresh;
                try { fresh = await this.OC.materialFromMeta(this.base, m); }
                catch (e) { this.core.emit("onStatus", "shader build failed: " + e.message); fresh = null; }
                if (fresh) {
                    const old = p.materials[index];
                    p.materials[index] = fresh;
                    for (const part of p.parts || []) if (part.mat === old || part.matIndex === index) part.mat = fresh;
                    for (const st of this.core.map.dongs) if (st.group) st.group.traverse(o => {
                        if (o.material === old) { o.material = fresh; return; }
                        if (o.userData && o.userData.ffCustom === name && o.userData.ffMesh !== undefined && o.material && o.material.name === old.name && o.material !== fresh && o.material.userData && o.material.userData.ffBundle === "custom") o.material = fresh;
                    });
                    this.OC.dropCustomMesh(this.base, name);
                }
            } else {
                const live = p.materials[index];
                this.OC.setColor(live, m.color[0], m.color[1], m.color[2]);
                live.transparent = !!m.transparent; live.depthWrite = !m.transparent;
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
        delete this.core.thumbs.cache["c:" + name];
        clearTimeout(this._metaTimers[name]);
        this._metaTimers[name] = setTimeout(() => { call("POST", API + "/props", { name: name, meta: p.meta }).catch(e => console.warn("meta save failed", e)); }, 400);
        return true;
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

    async spawn(name, nid, worldM) {
        const p = await this.ensureParts(name);
        if (!p) { this.core.emit("onStatus", "custom prop missing: " + name); return []; }
        await this.fixTextures(p);
        const st = this.core.st;
        const meshes = this.OC.instantiateCustom(st, this.core.origin, { name: name, parts: p.parts }, worldM, nid);
        for (const im of meshes) this.core.edit.registerInst(nid, im, 0);
        this.core.edit._boundsCache = {};
        this.core.gizmo.update();
        this.core.edit._shadowAfterMove(nid);
        return meshes;
    }

    async previewObjects(name) {
        const THREE = this.THREE;
        const p = await this.ensureParts(name);
        if (!p) return [];
        return p.parts.map(part => {
            const m = new THREE.Mesh(part.geo, part.mat);
            m.matrixAutoUpdate = false;
            m.matrix.copy(part.local);
            return m;
        });
    }
}
