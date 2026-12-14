/*
 * An .fbx, cut into the parts the custom-model store keeps.
 *
 * The store's shape is one material per part -- that is what the engine builds
 * from, an InstancedMesh per part with one material on it -- so a mesh the
 * loader hands back with SEVERAL materials has to be cut up here. Three gives
 * such a mesh a material array and a list of geometry groups saying which
 * stretch of the index belongs to which of them; each of those groups becomes
 * a part of its own, with only the vertices it actually uses.
 *
 * Both editors went through this the short way before, taking material[0] and
 * ignoring the groups: a prop with a body, a roof and a window came out drawn
 * entirely in the body's material, and the other two were lost on the way in
 * rather than at the drawing. This is one copy of the work so they cannot
 * disagree about it again.
 */

const CHUNK = 0x8000;

export function b64(arr) {
    const u8 = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    let s = "";
    for (let i = 0; i < u8.length; i += CHUNK) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + CHUNK)));
    return btoa(s);
}

function f32(attr, size) {
    const out = new Float32Array(attr.count * size);
    for (let i = 0; i < attr.count; i++) {
        out[i * size] = attr.getX(i);
        if (size > 1) out[i * size + 1] = attr.getY(i);
        if (size > 2) out[i * size + 2] = attr.getZ(i);
    }
    return out;
}

/* The whole geometry as one part's worth of buffers. */
function whole(geo) {
    return {
        positions: b64(f32(geo.attributes.position, 3)),
        normals: geo.attributes.normal ? b64(f32(geo.attributes.normal, 3)) : null,
        uv: geo.attributes.uv ? b64(f32(geo.attributes.uv, 2)) : null,
        indices: geo.index ? b64(Uint32Array.from(geo.index.array)) : null,
    };
}

/*
 * One group of a multi-material mesh, with the vertices it uses and nothing
 * else. Keeping the whole vertex set for every group would store the model
 * once per material, which for a building-sized prop is a lot of nothing.
 */
function group(geo, at) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal || null;
    const uv = geo.attributes.uv || null;

    const keep = [];
    const seen = new Map();
    let indices = null;

    if (geo.index) {
        const src = geo.index.array;
        indices = new Uint32Array(at.count);
        for (let i = 0; i < at.count; i++) {
            const from = src[at.start + i];
            let to = seen.get(from);
            if (to === undefined) { to = keep.length; seen.set(from, to); keep.push(from); }
            indices[i] = to;
        }
    } else {
        for (let i = 0; i < at.count; i++) keep.push(at.start + i);
    }
    if (!keep.length) return null;

    const p = new Float32Array(keep.length * 3);
    const n = nor ? new Float32Array(keep.length * 3) : null;
    const t = uv ? new Float32Array(keep.length * 2) : null;
    for (let i = 0; i < keep.length; i++) {
        const from = keep[i];
        p[i * 3] = pos.getX(from); p[i * 3 + 1] = pos.getY(from); p[i * 3 + 2] = pos.getZ(from);
        if (n) { n[i * 3] = nor.getX(from); n[i * 3 + 1] = nor.getY(from); n[i * 3 + 2] = nor.getZ(from); }
        if (t) { t[i * 2] = uv.getX(from); t[i * 2 + 1] = uv.getY(from); }
    }

    return {
        positions: b64(p),
        normals: n ? b64(n) : null,
        uv: t ? b64(t) : null,
        indices: indices ? b64(indices) : null,
    };
}

/* The groups worth cutting on: only when the mesh really wears several. */
function groupsOf(geo, count) {
    if (count < 2) return null;
    const list = (geo.groups || []).filter(g => g.count > 0);
    return list.length > 1 ? list : null;
}

/**
 * Cut a parsed .fbx into parts.
 *
 * `metaFor(sourceMaterial, fallbackName)` is asked once per distinct material
 * and returns whatever the caller wants stored about it; the two editors want
 * slightly different things, and neither of them wants to know about geometry
 * groups.
 */
export function fbxParts(THREE, obj, scale, metaFor) {
    const S = new THREE.Matrix4().makeScale(scale, scale, scale);
    const parts = [], materials = [], known = new Map();
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];

    const idOf = (src, fallback) => {
        let at = known.get(src);
        if (at === undefined) {
            at = materials.length;
            known.set(src, at);
            materials.push(metaFor(src, fallback));
        }
        return at;
    };

    obj.traverse(o => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
        const geo = o.geometry;
        if (!geo.attributes.normal) geo.computeVertexNormals();

        const worn = Array.isArray(o.material) ? o.material : [o.material];
        const placed = new THREE.Matrix4().multiplyMatrices(S, o.matrixWorld);
        const local = placed.toArray();
        grow(THREE, geo.attributes.position, placed, low, high);
        const name = o.name || "";
        const cuts = groupsOf(geo, worn.length);

        if (!cuts) {
            parts.push(Object.assign({ name: name, mat: idOf(worn[0], name), local: local }, whole(geo)));
            return;
        }

        for (const at of cuts) {
            const src = worn[at.materialIndex] || worn[0];
            const buffers = group(geo, at);
            if (!buffers) continue;
            const label = src && src.name ? name + " / " + src.name : name;
            parts.push(Object.assign({ name: label, mat: idOf(src, label), local: local }, buffers));
        }
    });

    const size = low[0] > high[0] ? [0, 0, 0] : [high[0] - low[0], high[1] - low[1], high[2] - low[2]];
    return { parts, materials, size };
}

/*
 * How big the model comes out in world units, taken from the corners of each
 * mesh's own box rather than every vertex: what it is wanted for is telling a
 * building from a doorknob, and eight points per mesh answer that.
 */
function grow(THREE, position, matrix, low, high) {
    if (!position.count) return;
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < position.count; i++) {
        const v = [position.getX(i), position.getY(i), position.getZ(i)];
        for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; }
    }
    const corner = new THREE.Vector3();
    for (let c = 0; c < 8; c++) {
        corner.set(c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2]).applyMatrix4(matrix);
        const v = [corner.x, corner.y, corner.z];
        for (let k = 0; k < 3; k++) { if (v[k] < low[k]) low[k] = v[k]; if (v[k] > high[k]) high[k] = v[k]; }
    }
}

/* Sizes a prop in the world is expected to sit between. */
const SANE_MIN = 0.2, SANE_MAX = 400;

/*
 * A word about a model that will not sit in the world at the size it came in
 * at. An .fbx authored in centimetres arrives a hundred times too big, and a
 * prop that size is not missing when it is placed -- the camera is INSIDE it,
 * and its faces point away, so it draws nothing at all and looks like it never
 * arrived. Better to say so at the moment it is added.
 */
export function sizeNote(size, scale) {
    if (!size) return "";
    const big = Math.max(size[0], size[1], size[2]);
    if (!(big > 0)) return "";

    const round = n => (n >= 100 ? Math.round(n) : Math.round(n * 10) / 10);
    const shape = round(size[0]) + " x " + round(size[1]) + " x " + round(size[2]) + " units";
    if (big <= SANE_MAX && big >= SANE_MIN) return "";

    const want = big > SANE_MAX ? 30 : 2;
    const step = Math.pow(10, -Math.round(Math.log10(big / want)));
    const better = Math.round((scale > 0 ? scale : 1) * step * 1e6) / 1e6;
    return shape + (big > SANE_MAX
        ? ", which is far too big to place: the .fbx is probably in centimetres."
        : ", which is far too small to see.") + " Add it again at scale " + better + ".";
}
