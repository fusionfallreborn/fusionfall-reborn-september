/*
 * Whatever is on the stage, written out as a binary FBX 7400.
 *
 * Binary and not ASCII because Blender 5 dropped ASCII import. The layout
 * follows the recipe the native client's avatar exporter proved out
 * (Assembly - CSharp/Other/AvatarFbxExporter.cs): 27-byte header, node records
 * with a back-patched end offset, raw unzipped arrays, and the footer Blender's
 * encode_bin.py writes.
 *
 * Geometry only. Every piece is baked into world space and the skeleton is left
 * behind: a skinned character comes out in its bind pose, which is the shape a
 * modeller wants, and there is no rig to distort. The game client's own
 * exporter is the place to go for a rigged body.
 */

const VERSION = 7400;
const FOOT_ID = [0xFA, 0xBC, 0xAB, 0x09, 0xD0, 0xC8, 0xD4, 0x66, 0xB1, 0x76, 0xFB, 0x83, 0x1C, 0xF7, 0x26, 0x7E];
const END_MAGIC = [0xF8, 0x5A, 0x8C, 0x6A, 0xDE, 0xF5, 0xD9, 0x7E, 0xEC, 0xE9, 0x0C, 0xE3, 0x75, 0x8F, 0x29, 0x0B];
const CREATOR = "FusionFall Model Editor";

class Node {
    constructor(name) { this.name = name; this.props = []; this.kids = []; }
    kid(name) { const n = new Node(name); this.kids.push(n); return n; }
    I(v) { this.props.push({ t: "I", v }); return this; }
    L(v) { this.props.push({ t: "L", v }); return this; }
    D(v) { this.props.push({ t: "D", v }); return this; }
    S(v) { this.props.push({ t: "S", v }); return this; }
    DA(v) { this.props.push({ t: "d", v }); return this; }
    IA(v) { this.props.push({ t: "i", v }); return this; }
}

// An object's name in FBX is "<name>\0\1<Class>", with real NUL and SOH bytes.
const SEP = String.fromCharCode(0) + String.fromCharCode(1);
function objName(cls, name) { return name + SEP + cls; }

function PI(p70, name, type, sub, val) { p70.kid("P").S(name).S(type).S(sub).S("").I(val); }
function PD(p70, name, type, sub, val) { p70.kid("P").S(name).S(type).S(sub).S("").D(val); }
function PS(p70, name, type, sub, val) { p70.kid("P").S(name).S(type).S(sub).S("").S(val); }
function PV(p70, name, x, y, z) { p70.kid("P").S(name).S(name).S("").S("A").D(x).D(y).D(z); }

class Buf {
    constructor() { this.b = new Uint8Array(1 << 18); this.n = 0; this.dv = new DataView(this.b.buffer); }
    need(k) {
        if (this.n + k <= this.b.length) return;
        let cap = this.b.length;
        while (cap < this.n + k) cap *= 2;
        const nb = new Uint8Array(cap);
        nb.set(this.b.subarray(0, this.n));
        this.b = nb;
        this.dv = new DataView(nb.buffer);
    }
    u8(v) { this.need(1); this.b[this.n++] = v & 255; }
    u32(v) { this.need(4); this.dv.setUint32(this.n, v >>> 0, true); this.n += 4; }
    i32(v) { this.need(4); this.dv.setInt32(this.n, v | 0, true); this.n += 4; }
    i64(v) { this.need(8); this.dv.setBigInt64(this.n, BigInt(Math.trunc(v)), true); this.n += 8; }
    f64(v) { this.need(8); this.dv.setFloat64(this.n, v, true); this.n += 8; }
    raw(a) { this.need(a.length); this.b.set(a, this.n); this.n += a.length; }
    zeros(k) { this.need(k); this.b.fill(0, this.n, this.n + k); this.n += k; }
    text(s) { this.need(s.length); for (let i = 0; i < s.length; i++) this.b[this.n + i] = s.charCodeAt(i) & 255; this.n += s.length; }
    patch(at, v) { this.dv.setUint32(at, v >>> 0, true); }
}

function writeProp(buf, p) {
    if (p.t === "I") { buf.u8(73); buf.i32(p.v); return; }
    if (p.t === "L") { buf.u8(76); buf.i64(p.v); return; }
    if (p.t === "D") { buf.u8(68); buf.f64(p.v); return; }
    if (p.t === "S") { buf.u8(83); buf.u32(p.v.length); buf.text(p.v); return; }
    if (p.t === "d") {
        buf.u8(100); buf.u32(p.v.length); buf.u32(0); buf.u32(p.v.length * 8);
        for (let i = 0; i < p.v.length; i++) buf.f64(p.v[i]);
        return;
    }
    buf.u8(105); buf.u32(p.v.length); buf.u32(0); buf.u32(p.v.length * 4);
    for (let i = 0; i < p.v.length; i++) buf.i32(p.v[i]);
}

function writeNode(buf, n) {
    const start = buf.n;
    buf.u32(0);
    buf.u32(n.props.length);
    buf.u32(0);
    buf.u8(n.name.length);
    buf.text(n.name);
    const propStart = buf.n;
    for (const p of n.props) writeProp(buf, p);
    const propLen = buf.n - propStart;
    if (n.kids.length) {
        for (const k of n.kids) writeNode(buf, k);
        buf.zeros(13);
    }
    const end = buf.n;
    buf.patch(start, end);
    buf.patch(start + 8, propLen);
}

function serialize(roots) {
    const buf = new Buf();
    buf.text("Kaydara FBX Binary  ");
    buf.u8(0); buf.u8(0x1a); buf.u8(0);
    buf.u32(VERSION);
    for (const r of roots) writeNode(buf, r);
    buf.zeros(13);
    buf.raw(FOOT_ID);
    buf.zeros(4);
    let pad = ((buf.n + 15) & ~15) - buf.n;
    if (pad === 0) pad = 16;
    buf.zeros(pad);
    buf.u32(VERSION);
    buf.zeros(120);
    buf.raw(END_MAGIC);
    return buf.b.slice(0, buf.n);
}

function pieceName(o, at) {
    const raw = o.name || (o.userData && (o.userData.ffMesh || o.userData.ffName)) || "mesh";
    return String(raw).replace(/[^A-Za-z0-9_.-]/g, "_") + "_" + at;
}

function safeName(s, fallback) {
    const out = String(s || "").replace(/[^A-Za-z0-9_.-]/g, "_").trim();
    return out || fallback;
}

/*
 * The pieces to write: one per mesh, split again per material group so a
 * geometry never has to carry a per-polygon material table. Vertices go into
 * world space and then through the axis map (x,y,z) -> (-x,z,y), which takes
 * the game's left-handed Y-up straight into the right-handed Z-up the file
 * declares. That map is a pure rotation, so the winding only turns over when
 * the model's own transform is mirrored -- and an NPC's is, it is drawn at a
 * negative scale on X.
 */
function collect(THREE, objects, texNameOf) {
    const pieces = [];
    const seen = new Set();
    const world = new THREE.Matrix4();
    const inst = new THREE.Matrix4();
    const nrm = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (const root of objects) {
        if (!root) continue;
        root.updateMatrixWorld(true);
        root.traverseVisible(o => {
            if (!(o.isMesh || o.isSkinnedMesh || o.isInstancedMesh)) return;
            if (o.userData && o.userData.ffOutline) return;
            const geo = o.geometry;
            const pos = geo && geo.attributes && geo.attributes.position;
            if (!pos || !pos.count) return;
            if (seen.has(o.uuid)) return;
            seen.add(o.uuid);

            const index = geo.index || null;
            const normal = geo.attributes.normal || null;
            const uv = geo.attributes.uv || null;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            const total = index ? index.count : pos.count;
            const groups = (geo.groups && geo.groups.length)
                ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
            const copies = o.isInstancedMesh ? Math.max(1, o.count) : 1;

            for (let c = 0; c < copies; c++) {
                world.copy(o.matrixWorld);
                if (o.isInstancedMesh) { o.getMatrixAt(c, inst); world.multiply(inst); }
                nrm.getNormalMatrix(world);
                const mirrored = world.determinant() < 0;

                for (const g of groups) {
                    const want = (g.count === Infinity || g.count === undefined) ? total : g.count;
                    const count = Math.max(0, Math.min(want, total - g.start));
                    if (count < 3) continue;
                    const map = new Map();
                    const px = [], py = [], pz = [], nx = [], ny = [], nz = [], us = [], vs = [];
                    const tri = [];
                    for (let i = 0; i < count; i++) {
                        const at = g.start + i;
                        const src = index ? index.getX(at) : at;
                        let id = map.get(src);
                        if (id === undefined) {
                            id = map.size;
                            map.set(src, id);
                            v.set(pos.getX(src), pos.getY(src), pos.getZ(src)).applyMatrix4(world);
                            px.push(-v.x); py.push(v.z); pz.push(v.y);
                            if (normal) {
                                n.set(normal.getX(src), normal.getY(src), normal.getZ(src)).applyMatrix3(nrm);
                                if (n.lengthSq() > 1e-12) n.normalize();
                                nx.push(-n.x); ny.push(n.z); nz.push(n.y);
                            }
                            if (uv) { us.push(uv.getX(src)); vs.push(uv.getY(src)); }
                        }
                        tri.push(id);
                    }
                    if (mirrored)
                        for (let i = 0; i + 2 < tri.length; i += 3) { const t = tri[i]; tri[i] = tri[i + 1]; tri[i + 1] = t; }

                    const verts = new Float64Array(px.length * 3);
                    for (let i = 0; i < px.length; i++) { verts[i * 3] = px[i]; verts[i * 3 + 1] = py[i]; verts[i * 3 + 2] = pz[i]; }
                    let norms = null;
                    if (normal) {
                        norms = new Float64Array(nx.length * 3);
                        for (let i = 0; i < nx.length; i++) { norms[i * 3] = nx[i]; norms[i * 3 + 1] = ny[i]; norms[i * 3 + 2] = nz[i]; }
                    }
                    let uvs = null;
                    if (uv) {
                        uvs = new Float64Array(us.length * 2);
                        for (let i = 0; i < us.length; i++) { uvs[i * 2] = us[i]; uvs[i * 2 + 1] = vs[i]; }
                    }
                    const poly = new Int32Array(tri.length - (tri.length % 3));
                    for (let i = 0; i + 2 < tri.length; i += 3) {
                        poly[i] = tri[i]; poly[i + 1] = tri[i + 1]; poly[i + 2] = ~tri[i + 2];
                    }

                    const mat = mats[g.materialIndex | 0] || mats[0] || null;
                    pieces.push({
                        name: pieceName(o, pieces.length),
                        verts, norms, uvs, poly, mat,
                        tex: (mat && texNameOf) ? (texNameOf(mat) || "") : ""
                    });
                }
            }
        });
    }
    return pieces;
}

/** Build the whole document and hand back the bytes plus what went into them. */
export function buildFbx(THREE, objects, texNameOf) {
    const pieces = collect(THREE, objects, texNameOf);
    if (!pieces.length) return null;

    const roots = [];

    const hdr = new Node("FBXHeaderExtension");
    hdr.kid("FBXHeaderVersion").I(1003);
    hdr.kid("FBXVersion").I(VERSION);
    const cts = hdr.kid("CreationTimeStamp");
    cts.kid("Version").I(1000);
    cts.kid("Year").I(2026); cts.kid("Month").I(1); cts.kid("Day").I(1);
    cts.kid("Hour").I(0); cts.kid("Minute").I(0); cts.kid("Second").I(0); cts.kid("Millisecond").I(0);
    hdr.kid("Creator").S(CREATOR);
    roots.push(hdr);
    roots.push(new Node("Creator").S(CREATOR));

    // Z-up right-handed, the frame the axis map already put the data in, and
    // centimetres: FBX units ARE centimetres, so a scale of 1 makes importers
    // shrink everything a hundredfold.
    const gs = new Node("GlobalSettings");
    gs.kid("Version").I(1000);
    const gsp = gs.kid("Properties70");
    PI(gsp, "UpAxis", "int", "Integer", 2);
    PI(gsp, "UpAxisSign", "int", "Integer", 1);
    PI(gsp, "FrontAxis", "int", "Integer", 1);
    PI(gsp, "FrontAxisSign", "int", "Integer", -1);
    PI(gsp, "CoordAxis", "int", "Integer", 0);
    PI(gsp, "CoordAxisSign", "int", "Integer", 1);
    PI(gsp, "OriginalUpAxis", "int", "Integer", 2);
    PD(gsp, "UnitScaleFactor", "double", "Number", 100);
    roots.push(gs);

    // materials and their textures, each written once however many pieces use them
    const matOf = new Map();
    const texOf = new Map();
    for (const p of pieces) {
        if (p.mat && !matOf.has(p.mat.uuid))
            matOf.set(p.mat.uuid, { mat: p.mat, tex: p.tex, name: safeName(p.mat.name, "material") });
        if (p.tex && !texOf.has(p.tex)) texOf.set(p.tex, { name: safeName(p.tex, "texture") });
    }

    let next = 1000000000;
    const id = () => next++;
    for (const p of pieces) { p.geomId = id(); p.modelId = id(); }
    for (const m of matOf.values()) m.id = id();
    for (const t of texOf.values()) { t.id = id(); t.videoId = id(); }

    const defs = new Node("Definitions");
    defs.kid("Version").I(100);
    defs.kid("Count").I(1 + pieces.length * 2 + matOf.size + texOf.size * 2);
    const defType = (type, count) => { defs.kid("ObjectType").S(type).kid("Count").I(count); };
    defType("GlobalSettings", 1);
    defType("Geometry", pieces.length);
    defType("Model", pieces.length);
    if (matOf.size) defType("Material", matOf.size);
    if (texOf.size) { defType("Texture", texOf.size); defType("Video", texOf.size); }
    roots.push(defs);

    const obj = new Node("Objects");
    for (const p of pieces) {
        const g = obj.kid("Geometry").L(p.geomId).S(objName("Geometry", p.name)).S("Mesh");
        g.kid("Vertices").DA(p.verts);
        g.kid("PolygonVertexIndex").IA(p.poly);
        if (p.norms) {
            const ln = g.kid("LayerElementNormal").I(0);
            ln.kid("Version").I(101);
            ln.kid("Name").S("");
            ln.kid("MappingInformationType").S("ByControlPoint");
            ln.kid("ReferenceInformationType").S("Direct");
            ln.kid("Normals").DA(p.norms);
        }
        if (p.uvs) {
            const lu = g.kid("LayerElementUV").I(0);
            lu.kid("Version").I(101);
            lu.kid("Name").S("map1");
            lu.kid("MappingInformationType").S("ByControlPoint");
            lu.kid("ReferenceInformationType").S("Direct");
            lu.kid("UV").DA(p.uvs);
        }
        if (p.mat) {
            const lm = g.kid("LayerElementMaterial").I(0);
            lm.kid("Version").I(101);
            lm.kid("Name").S("");
            lm.kid("MappingInformationType").S("AllSame");
            lm.kid("ReferenceInformationType").S("IndexToDirect");
            lm.kid("Materials").IA(new Int32Array([0]));
        }
        const layer = g.kid("Layer").I(0);
        layer.kid("Version").I(100);
        const layerOf = type => { const le = layer.kid("LayerElement"); le.kid("Type").S(type); le.kid("TypedIndex").I(0); };
        if (p.norms) layerOf("LayerElementNormal");
        if (p.uvs) layerOf("LayerElementUV");
        if (p.mat) layerOf("LayerElementMaterial");

        const m = obj.kid("Model").L(p.modelId).S(objName("Model", p.name)).S("Mesh");
        m.kid("Version").I(232);
        const mp = m.kid("Properties70");
        PV(mp, "Lcl Translation", 0, 0, 0);
        PV(mp, "Lcl Rotation", 0, 0, 0);
        PV(mp, "Lcl Scaling", 1, 1, 1);
    }

    for (const entry of matOf.values()) {
        const col = entry.mat.color && entry.mat.color.isColor ? entry.mat.color : null;
        const mn = obj.kid("Material").L(entry.id).S(objName("Material", entry.name)).S("");
        mn.kid("Version").I(102);
        mn.kid("ShadingModel").S("phong");
        mn.kid("MultiLayer").I(0);
        const mnp = mn.kid("Properties70");
        PV(mnp, "DiffuseColor", col ? col.r : 1, col ? col.g : 1, col ? col.b : 1);
        PV(mnp, "AmbientColor", 0, 0, 0);
        PV(mnp, "SpecularColor", 0, 0, 0);
        PD(mnp, "Opacity", "double", "Number", entry.mat.opacity === undefined ? 1 : entry.mat.opacity);
    }

    for (const [file, entry] of texOf) {
        const t = obj.kid("Texture").L(entry.id).S(objName("Texture", entry.name)).S("");
        t.kid("Type").S("TextureVideoClip");
        t.kid("Version").I(202);
        t.kid("TextureName").S(objName("Texture", entry.name));
        const tp = t.kid("Properties70");
        PS(tp, "UVSet", "KString", "", "map1");
        PI(tp, "UseMaterial", "bool", "", 1);
        t.kid("Media").S(objName("Video", entry.name));
        t.kid("FileName").S(file);
        t.kid("RelativeFilename").S(file);

        const vd = obj.kid("Video").L(entry.videoId).S(objName("Video", entry.name)).S("Clip");
        vd.kid("Type").S("Clip");
        const vp = vd.kid("Properties70");
        PS(vp, "Path", "KString", "XRefUrl", file);
        vd.kid("UseMipMap").I(0);
        vd.kid("Filename").S(file);
        vd.kid("RelativeFilename").S(file);
    }
    roots.push(obj);

    const conn = new Node("Connections");
    for (const p of pieces) {
        conn.kid("C").S("OO").L(p.modelId).L(0);
        conn.kid("C").S("OO").L(p.geomId).L(p.modelId);
        if (p.mat) conn.kid("C").S("OO").L(matOf.get(p.mat.uuid).id).L(p.modelId);
    }
    for (const entry of texOf.values()) conn.kid("C").S("OO").L(entry.videoId).L(entry.id);
    for (const entry of matOf.values())
        if (entry.tex && texOf.has(entry.tex))
            conn.kid("C").S("OP").L(texOf.get(entry.tex).id).L(entry.id).S("DiffuseColor");
    roots.push(conn);

    const bytes = serialize(roots);
    let verts = 0, tris = 0;
    for (const p of pieces) { verts += p.verts.length / 3; tris += p.poly.length / 3; }
    return { bytes, pieces: pieces.length, verts, tris, textures: texOf.size };
}
