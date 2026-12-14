/*
 * A nano's overlay document, made out of what is in the browser: a parsed
 * .fbx, or the rig the engine built. The document is what the engine's nano
 * model reads (overlays/nanomodels/nano_<id>.json), so the shape here IS the
 * contract; the server checks it and the engine draws it.
 *
 * Bones are a flat list, parents first. Vertices are stored in the RIG's own
 * space with the mesh's bind transform baked in, so the engine only needs the
 * rig's rest world matrices to make bind poses. A synthetic root bone sits at
 * index 0 and carries the scale the model is brought in at -- and, unless
 * told otherwise, a mirror on x to cancel the one the game draws every nano
 * with (the bundle rigs were authored mirrored; an .fbx was not).
 */

const CHUNK = 0x8000;

export function b64(arr) {
    const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    let s = "";
    for (let i = 0; i < u8.length; i += CHUNK) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CHUNK)));
    return btoa(s);
}

export function unb64(s, Ctor) {
    const bin = atob(String(s || ""));
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Ctor(u8.buffer, u8.byteOffset, Math.floor(u8.byteLength / Ctor.BYTES_PER_ELEMENT));
}

export const ROOT_NAME = "nano_root";

/*
 * The rest pose of any node tree, as the flat bone list the document keeps.
 * Used on the engine's rig right after it loads (before a clip moves it) and
 * on a parsed .fbx (whose bones stand in the file's rest pose until a mixer
 * runs), so both ends of a retarget speak the same shape.
 */
export function restRig(root, include) {
    const bones = [];
    const index = new Map();
    const walk = (node, parent) => {
        if (include && !include(node)) { for (const c of node.children) walk(c, parent); return; }
        const at = bones.length;
        index.set(node, at);
        bones.push({
            name: node.name || ("node" + at),
            parent,
            pos: [node.position.x, node.position.y, node.position.z],
            rot: [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w],
            scale: [node.scale.x, node.scale.y, node.scale.z]
        });
        for (const c of node.children) walk(c, at);
    };
    walk(root, -1);
    return { bones, index };
}

/* World matrices of a bone list in its own space, parents first. */
export function rigWorlds(THREE, bones) {
    const out = [];
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (let i = 0; i < bones.length; i++) {
        const b = bones[i];
        p.set(b.pos[0], b.pos[1], b.pos[2]);
        q.set(b.rot[0], b.rot[1], b.rot[2], b.rot[3]);
        s.set(b.scale[0], b.scale[1], b.scale[2]);
        const local = new THREE.Matrix4().compose(p, q, s);
        out.push(b.parent >= 0 ? new THREE.Matrix4().multiplyMatrices(out[b.parent], local) : local);
    }
    return out;
}

/*
 * Which nodes of a parsed .fbx become bones: every node any skinned mesh is
 * bound to, every ancestor of one of those up to the file's root, and the
 * meshes' own ancestors so a static piece has a node to hang off.
 */
function boneSet(obj) {
    const set = new Set();
    const climb = n => { while (n && n !== obj) { set.add(n); n = n.parent; } };
    obj.traverse(o => {
        if (o.isSkinnedMesh && o.skeleton) for (const b of o.skeleton.bones) climb(b);
    });
    obj.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) climb(o.parent); });
    return set;
}

/*
 * Slice one material group out of a geometry, carrying only the vertices it
 * uses, skin attributes included. Indices are renumbered from zero.
 */
function slice(geo, start, count, reverse) {
    const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    const keep = [], seen = new Map();
    const idx = new Uint32Array(count);
    for (let i = 0; i < count; i++) {
        const from = geo.index ? geo.index.getX(start + i) : start + i;
        let to = seen.get(from);
        if (to === undefined) { to = keep.length; seen.set(from, to); keep.push(from); }
        idx[i] = to;
    }
    if (reverse) for (let i = 0; i + 2 < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    const n = keep.length;
    const p = new Float32Array(n * 3), nn = nor ? new Float32Array(n * 3) : null, t = uv ? new Float32Array(n * 2) : null;
    const ki = si ? new Uint16Array(n * 4) : null, kw = sw ? new Float32Array(n * 4) : null;
    for (let i = 0; i < n; i++) {
        const f = keep[i];
        p[i * 3] = pos.getX(f); p[i * 3 + 1] = pos.getY(f); p[i * 3 + 2] = pos.getZ(f);
        if (nn) { nn[i * 3] = nor.getX(f); nn[i * 3 + 1] = nor.getY(f); nn[i * 3 + 2] = nor.getZ(f); }
        if (t) { t[i * 2] = uv.getX(f); t[i * 2 + 1] = uv.getY(f); }
        if (ki) { ki[i * 4] = si.getX(f); ki[i * 4 + 1] = si.getY(f); ki[i * 4 + 2] = si.getZ(f); ki[i * 4 + 3] = si.getW(f); }
        if (kw) {
            let a = sw.getX(f), b = sw.getY(f), c = sw.getZ(f), d = sw.getW(f);
            const sum = a + b + c + d;
            if (sum > 1e-6) { a /= sum; b /= sum; c /= sum; d /= sum; } else { a = 1; b = c = d = 0; }
            kw[i * 4] = a; kw[i * 4 + 1] = b; kw[i * 4 + 2] = c; kw[i * 4 + 3] = d;
        }
    }
    return { positions: p, normals: nn, uv: t, indices: idx, skinIndex: ki, skinWeight: kw };
}

/*
 * Bake a transform into positions and normals in place. A reflection in it is
 * fine for the numbers; the caller turns the triangles over.
 */
function bake(THREE, buf, matrix) {
    const v = new THREE.Vector3();
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < buf.positions.length; i += 3) {
        v.set(buf.positions[i], buf.positions[i + 1], buf.positions[i + 2]).applyMatrix4(matrix);
        buf.positions[i] = v.x; buf.positions[i + 1] = v.y; buf.positions[i + 2] = v.z;
    }
    if (buf.normals)
        for (let i = 0; i < buf.normals.length; i += 3) {
            v.set(buf.normals[i], buf.normals[i + 1], buf.normals[i + 2]).applyMatrix3(nm);
            if (v.lengthSq() > 1e-12) v.normalize();
            buf.normals[i] = v.x; buf.normals[i + 1] = v.y; buf.normals[i + 2] = v.z;
        }
}

/*
 * The model half of a document, out of a parsed .fbx.
 *
 * `scale` is applied at the synthetic root; `mirror` (default on) puts the
 * x-flip there too, so the game's own mirror cancels it and the model is
 * seen the way it was modelled. `textureFor(material, index)` names the
 * shelf file each material is drawn with, or "".
 */
export function modelFromObject(THREE, obj, opts) {
    const scale = opts && opts.scale > 0 ? opts.scale : 1;
    const mirror = !(opts && opts.mirror === false);
    obj.updateMatrixWorld(true);

    const set = boneSet(obj);
    const bones = [{ name: ROOT_NAME, parent: -1, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [mirror ? -scale : scale, scale, scale] }];
    const index = new Map();
    const walk = (node, parent) => {
        let at = parent;
        if (set.has(node)) {
            at = bones.length;
            index.set(node, at);
            bones.push({
                name: node.name || ("node" + at),
                parent,
                pos: [node.position.x, node.position.y, node.position.z],
                rot: [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w],
                scale: [node.scale.x, node.scale.y, node.scale.z]
            });
        }
        for (const c of node.children) walk(c, at);
    };
    for (const c of obj.children) walk(c, 0);

    // the same names twice would make a clip bind to the wrong one
    const seen = new Map();
    for (const b of bones) {
        const n = seen.get(b.name) || 0;
        seen.set(b.name, n + 1);
        if (n) b.name = b.name + "_" + n;
    }

    const rootM = new THREE.Matrix4().makeScale(mirror ? -scale : scale, scale, scale);
    const worlds = rigWorlds(THREE, bones);
    const materials = [], matIndex = new Map();
    const matOf = (m, fallback) => {
        if (!m) m = { name: fallback };
        let at = matIndex.get(m);
        if (at === undefined) {
            at = materials.length;
            matIndex.set(m, at);
            const col = m.color && m.color.isColor ? [m.color.r, m.color.g, m.color.b] : [1, 1, 1];
            const tex = opts && opts.textureFor ? (opts.textureFor(m, at) || "") : "";
            materials.push({ name: m.name || fallback || "", texture: tex, color: tex ? [1, 1, 1] : col, doubleSide: m.side === 2 });
        }
        return at;
    };

    const parts = [];
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    obj.traverse(o => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        const geo = o.geometry;
        if (!geo.attributes.normal) geo.computeVertexNormals();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const total = geo.index ? geo.index.count : geo.attributes.position.count;
        const groups = (geo.groups && geo.groups.length && mats.length > 1) ? geo.groups.filter(g => g.count > 0) : [{ start: 0, count: total, materialIndex: 0 }];

        let into, skin = null, node = null, local = null;
        if (o.isSkinnedMesh && o.skeleton) {
            // mesh space -> bind world -> rig space (the root's scale and mirror)
            into = new THREE.Matrix4().multiplyMatrices(rootM, o.bindMatrix);
            skin = o.skeleton.bones.map(b => index.has(b) ? index.get(b) : 0);
        } else {
            let holder = o.parent;
            while (holder && holder !== obj && !index.has(holder)) holder = holder.parent;
            const at = holder && index.has(holder) ? index.get(holder) : 0;
            node = bones[at].name;
            // a static piece keeps its own placement, relative to the node it hangs off
            const world = new THREE.Matrix4().multiplyMatrices(rootM, o.matrixWorld);
            local = new THREE.Matrix4().multiplyMatrices(worlds[at].clone().invert(), world);
            into = null;
        }
        // three decides the front face from the OBJECT's matrix alone (the
        // game's mirror lives there and is allowed for); a reflection baked
        // into the vertices is not, so those triangles are turned over here
        const drawn = into ? into.clone()
            : new THREE.Matrix4().multiplyMatrices(worlds[bones.findIndex(b => b.name === node)], local);
        const reverse = drawn.determinant() < 0;

        for (const g of groups) {
            const count = Math.min(g.count === Infinity ? total : g.count, total - g.start);
            if (count < 3) continue;
            const buf = slice(geo, g.start, count, reverse);
            if (into) bake(THREE, buf, into);
            const m = mats[g.materialIndex | 0] || mats[0];
            const part = {
                name: (o.name || "mesh") + (groups.length > 1 && m && m.name ? " / " + m.name : ""),
                mat: matOf(m, o.name),
                positions: b64(buf.positions),
                normals: buf.normals ? b64(buf.normals) : undefined,
                uv: buf.uv ? b64(buf.uv) : undefined,
                indices: b64(buf.indices)
            };
            if (skin && buf.skinIndex && buf.skinWeight) {
                part.skinIndex = b64(buf.skinIndex);
                part.skinWeight = b64(buf.skinWeight);
                part.bones = skin;
            } else {
                part.local = local ? local.toArray() : new THREE.Matrix4().toArray();
                part.node = node || ROOT_NAME;
            }
            parts.push(part);
            const wm = into || new THREE.Matrix4().multiplyMatrices(worlds[bones.findIndex(b => b.name === node)], local);
            for (let i = 0; i < buf.positions.length; i += 3) {
                const v = new THREE.Vector3(buf.positions[i], buf.positions[i + 1], buf.positions[i + 2]);
                if (!into) v.applyMatrix4(wm);
                for (let k = 0; k < 3; k++) { const c = v.getComponent(k); if (c < low[k]) low[k] = c; if (c > high[k]) high[k] = c; }
            }
        }
    });

    const size = low[0] > high[0] ? [0, 0, 0] : [high[0] - low[0], high[1] - low[1], high[2] - low[2]];
    return { model: { scale, mirror, bones, parts, materials, source: (opts && opts.source) || "" }, size, bottom: low[1] };
}

/* How tall a node tree stands, in its own space, off the bones alone. */
export function rigHeight(THREE, bones) {
    const worlds = rigWorlds(THREE, bones);
    let lo = Infinity, hi = -Infinity;
    const v = new THREE.Vector3();
    for (const w of worlds) { v.setFromMatrixPosition(w); if (v.y < lo) lo = v.y; if (v.y > hi) hi = v.y; }
    return hi > lo ? hi - lo : 0;
}

/*
 * The clips a parsed .fbx carries, in document shape: one rotation track per
 * bone the file animates, position tracks likewise. Node names are the bone
 * names, so a clip out of the same file as the model binds as it is.
 */
export function clipsFromObject(THREE, obj, source) {
    const out = {};
    for (const clip of obj.animations || []) {
        const rot = [], pos = [];
        for (const t of clip.tracks) {
            const m = /^(.*)\.(quaternion|position)$/.exec(t.name);
            if (!m) continue;
            let bone = m[1];
            // "Armature/Bone" or ".bones[Bone]" paths all end in the node's own name
            bone = bone.replace(/^.*[\/]/, "").replace(/^\.bones\[(.*)\]$/, "$1");
            const times = Float32Array.from(t.times);
            const values = Float32Array.from(t.values);
            if (!times.length) continue;
            if (m[2] === "quaternion") rot.push({ bone, times: b64(times), quats: b64(values) });
            else pos.push({ bone, times: b64(times), values: b64(values) });
        }
        if (!rot.length && !pos.length) continue;
        out[clip.name || ("clip" + Object.keys(out).length)] = { length: clip.duration, rot, pos, events: [], source: source || "" };
    }
    return out;
}

/*
 * A clip the engine's animator holds, in document shape. The animator keeps
 * bone OBJECTS and Unity curves; the document keeps names and key arrays.
 */
export function clipFromAnimator(clip, source) {
    const rot = [], pos = [];
    for (const t of clip.rot || []) {
        if (!t.bone || !t.times || !t.times.length) continue;
        const track = { bone: t.bone.name, times: b64(Float32Array.from(t.times)), quats: b64(Float32Array.from(t.quats)) };
        // the curve's tangents travel too, so the copy bends exactly like the original
        if (t.inS && t.outS) { track.inS = b64(Float32Array.from(t.inS)); track.outS = b64(Float32Array.from(t.outS)); }
        rot.push(track);
    }
    for (const t of clip.pos || []) {
        const keys = (t.curve && (t.curve.m_Curve && t.curve.m_Curve.Array ? t.curve.m_Curve.Array : t.curve.m_Curve)) || [];
        if (!t.bone || !keys.length) continue;
        const times = new Float32Array(keys.length), values = new Float32Array(keys.length * 3);
        keys.forEach((k, i) => { times[i] = k.time; values[i * 3] = k.value.x; values[i * 3 + 1] = k.value.y; values[i * 3 + 2] = k.value.z; });
        pos.push({ bone: t.bone.name, times: b64(times), values: b64(values) });
    }
    return { length: clip.length, rot, pos, events: [], source: source || "" };
}

/* A document clip opened up for sampling: typed arrays instead of base64. */
export function openClip(clip) {
    return {
        length: clip.length,
        rot: (clip.rot || []).map(t => ({
            bone: t.bone, times: unb64(t.times, Float32Array), quats: unb64(t.quats, Float32Array),
            inS: t.inS ? unb64(t.inS, Float32Array) : null, outS: t.outS ? unb64(t.outS, Float32Array) : null
        })),
        pos: (clip.pos || []).map(t => ({ bone: t.bone, times: unb64(t.times, Float32Array), values: unb64(t.values, Float32Array) }))
    };
}

/* The bone names a document clip drives. */
export function clipBones(clip) {
    const s = new Set();
    for (const t of clip.rot || []) s.add(t.bone);
    for (const t of clip.pos || []) s.add(t.bone);
    return Array.from(s);
}
