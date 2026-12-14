import { b64 } from "../shared/fbxparts.js";

/*
 * Cutting a piece of hair off a character and keeping it as a model of its own.
 *
 * The characters in the Characters list are not built on the player's skeleton
 * -- an NPC is one mesh with its own rig -- so a lock of hair cannot simply be
 * re-bound to a player's head. What CAN be done is take the shape: the picked
 * triangles are baked out of the pose the character is standing in and stored
 * as an ordinary custom model, which the game then hangs off the head bone with
 * a fit the editor authors. That is the same road a custom hat travels, and the
 * hair follows the head just as well as a hat does.
 *
 * WHAT COUNTS AS A PIECE. Cutting on materials alone is useless on most of the
 * cast: Numbuh Three, the one that proved it, is a single skinned mesh with a
 * single material and a single submesh, so the whole character came out. So a
 * material group is split again into its LOOSE SHELLS -- the parts of it that
 * do not touch -- and hair is nearly always its own shell over the skull.
 * Shells are welded BY POSITION rather than by vertex index, because an
 * exporter splits vertices along every uv seam and index connectivity would
 * hand back one island per uv chart.
 *
 * For a character whose hair really is part of the skull surface there is the
 * crop box: a box in the character's own space, anything outside it dropped.
 *
 * THE POSE IS SKINNED HERE, ON THE CPU. A skinned mesh keeps its vertices in
 * bind space, and on these rigs bind space is not the shape anybody sees -- the
 * NIF-derived characters are authored lying down and stood up by their own bind
 * pose, so measuring the raw attribute put every shell inside a few centimetres
 * of each other on Y and made the list unreadable. Every vertex is therefore
 * run through the same sum the skinning shader runs, once per mesh, and
 * everything downstream (the boxes, the labels, the crop, the bake) works on
 * the character as it stands.
 */

const HAIR_WORD = /hair|_hr[_.]|wig|ponytail|braid/i;

/*
 * What to look for when it is not hair being lifted. An accessory is found the
 * same way -- a name that says so, or a shell where such a thing sits -- and
 * these are the words and the heights for each place one is worn.
 */
export const PIECE_HINTS = {
    hair: { word: HAIR_WORD, top: true, label: "hair" },
    hat: { word: /hat|cap\b|helmet|crown|hood|mask|horn|antler|visor|bandana|headband/i, top: true, label: "hat" },
    glass: { word: /glass|goggle|spec|monocle|eyepatch|visor|mask/i, top: false, label: "glasses" },
    back: { word: /back|wing|bag|pack|cape|tail|jet|shell|quiver|banner/i, top: false, label: "back piece" },
    weapon: { word: /weapon|sword|gun|blade|staff|bat\b|rifle|pistol|axe|hammer|spear|bow\b|wand|club/i, top: false, label: "weapon" }
};

/* Shells worth listing on their own. Past this a character is being described
 * rather than chosen from, and the tail is offered as one lump instead. */
const SHELL_LIMIT = 24;

/* How close two vertices have to be to count as the same point. The models are
 * in game units (a character is about two of them tall), so a tenth of a
 * millimetre is far below anything authored and far above float noise. */
const WELD = 1e4;

/* Where a piece sits on a body, in words. A list of numbers is not something a
 * person can find hair in; "on top of the head" is. */
const HEIGHTS = [
    [0.92, "on top of the head"],
    [0.82, "the head"],
    [0.72, "head and shoulders"],
    [0.58, "the chest"],
    [0.44, "the waist"],
    [0.28, "the legs"],
    [0.12, "the shins"],
    [-1, "the feet"]
];

function whereOn(fraction) {
    for (const [at, said] of HEIGHTS) if (fraction >= at) return said;
    return "the feet";
}

/*
 * The mesh's vertices where they are actually being drawn: the skinning sum
 * from the vertex shader, done once per mesh. A mesh that is not skinned hands
 * its own attributes straight back.
 */
export function posedAttributes(THREE, mesh) {
    const geo = mesh.geometry;
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal || null;
    const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
    if (!mesh.isSkinnedMesh || !mesh.skeleton || !si || !sw) return { pos, nor, posed: false };

    const sk = mesh.skeleton;
    const bind = mesh.bindMatrix, bindInv = mesh.bindMatrixInverse;
    const P = new Float32Array(pos.count * 3);
    const N = nor ? new Float32Array(pos.count * 3) : null;
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const S = new THREE.Matrix4(), T = new THREE.Matrix4(), M = new THREE.Matrix4();
    const nm = new THREE.Matrix3();

    for (let i = 0; i < pos.count; i++) {
        for (let e = 0; e < 16; e++) S.elements[e] = 0;
        let any = false;
        for (let k = 0; k < 4; k++) {
            const w = sw.getComponent(i, k);
            if (!w) continue;
            const at = si.getComponent(i, k);
            const bone = sk.bones[at], inv = sk.boneInverses[at];
            if (!bone || !inv) continue;
            T.multiplyMatrices(bone.matrixWorld, inv);
            for (let e = 0; e < 16; e++) S.elements[e] += T.elements[e] * w;
            any = true;
        }
        if (any) M.copy(bindInv).multiply(S).multiply(bind);
        else M.identity();

        v.fromBufferAttribute(pos, i).applyMatrix4(M);
        P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
        if (N) {
            nm.getNormalMatrix(M);
            n.fromBufferAttribute(nor, i).applyMatrix3(nm);
            if (n.lengthSq() > 1e-12) n.normalize();
            N[i * 3] = n.x; N[i * 3 + 1] = n.y; N[i * 3 + 2] = n.z;
        }
    }

    return {
        pos: new THREE.BufferAttribute(P, 3),
        nor: N ? new THREE.BufferAttribute(N, 3) : null,
        posed: true
    };
}

function facesOfGroup(geo, group, total) {
    const want = (group.count === undefined || group.count === Infinity) ? total : group.count;
    const count = Math.max(0, Math.min(want, total - group.start));
    const from = Math.floor(group.start / 3);
    const faces = new Uint32Array(Math.floor(count / 3));
    for (let i = 0; i < faces.length; i++) faces[i] = from + i;
    return faces;
}

function corner(geo, face, k) {
    const at = face * 3 + k;
    return geo.index ? geo.index.getX(at) : at;
}

/*
 * The loose shells of a set of faces, biggest first. Union-find over the faces,
 * joined through welded vertex positions.
 */
function shellsOf(geo, pos, faces) {
    const weld = new Map();
    const rep = new Map();
    const at = v => {
        let r = rep.get(v);
        if (r !== undefined) return r;
        const k = Math.round(pos.getX(v) * WELD) + "|" + Math.round(pos.getY(v) * WELD) + "|" + Math.round(pos.getZ(v) * WELD);
        r = weld.get(k);
        if (r === undefined) { r = weld.size; weld.set(k, r); }
        rep.set(v, r);
        return r;
    };

    const parent = [];
    const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
    const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
    const need = n => { while (parent.length <= n) parent.push(parent.length); };

    for (const f of faces) {
        const a = at(corner(geo, f, 0)), b = at(corner(geo, f, 1)), c = at(corner(geo, f, 2));
        need(Math.max(a, b, c));
        join(a, b);
        join(a, c);
    }

    const bag = new Map();
    for (const f of faces) {
        const root = find(at(corner(geo, f, 0)));
        let list = bag.get(root);
        if (!list) { list = []; bag.set(root, list); }
        list.push(f);
    }

    const out = Array.from(bag.values()).map(list => Uint32Array.from(list));
    out.sort((a, b) => b.length - a.length);
    return out;
}

/* Where a set of faces sits, in the space the character is drawn in. */
function extentOf(THREE, geo, pos, faces, matrix) {
    const v = new THREE.Vector3();
    const box = new THREE.Box3();
    const seen = new Set();
    for (const f of faces) {
        for (let k = 0; k < 3; k++) {
            const c = corner(geo, f, k);
            if (seen.has(c)) continue;
            seen.add(c);
            v.set(pos.getX(c), pos.getY(c), pos.getZ(c)).applyMatrix4(matrix);
            box.expandByPoint(v);
        }
    }
    return box;
}

/*
 * The pieces of a character that can be lifted: one per material group, split
 * again into loose shells, each with where it sits on the body. The label and
 * the ordering are both about finding hair in a list of nameless shells.
 */
export function hairPieces(THREE, content, texNameOf, hint) {
    const want = hint || PIECE_HINTS.hair;
    const out = [];
    const roots = (content && content.objects) || [];
    const whole = new THREE.Box3();
    const posedBy = new Map();

    for (const root of roots) {
        if (!root) continue;
        root.updateMatrixWorld(true);
        const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();

        root.traverseVisible(o => {
            if (!(o.isMesh || o.isSkinnedMesh)) return;
            if (o.userData && (o.userData.ffOutline || o.userData.ffEditorMarker)) return;
            const geo = o.geometry;
            if (!geo || !geo.attributes || !geo.attributes.position || !geo.attributes.position.count) return;

            let posed = posedBy.get(o);
            if (!posed) { posed = posedAttributes(THREE, o); posedBy.set(o, posed); }

            const local = new THREE.Matrix4().copy(o.matrixWorld).premultiply(rootInv);
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            const total = geo.index ? geo.index.count : geo.attributes.position.count;
            const groups = (geo.groups && geo.groups.length)
                ? geo.groups : [{ start: 0, count: total, materialIndex: 0 }];
            const name = o.name || (o.userData && (o.userData.ffMesh || o.userData.ffName)) || "";

            for (const g of groups) {
                const faces = facesOfGroup(geo, g, total);
                if (faces.length < 1) continue;
                const mat = mats[g.materialIndex | 0] || mats[0] || null;
                const matName = (mat && mat.name) || "";
                const texName = (texNameOf && mat) ? (texNameOf(mat) || "") : "";
                const named = want.word.test(name + " " + matName + " " + texName);

                let shells = shellsOf(geo, posed.pos, faces);
                let lumped = false;
                if (shells.length > SHELL_LIMIT) {
                    const keep = shells.slice(0, SHELL_LIMIT - 1);
                    let rest = 0;
                    for (let i = SHELL_LIMIT - 1; i < shells.length; i++) rest += shells[i].length;
                    const lump = new Uint32Array(rest);
                    let at = 0;
                    for (let i = SHELL_LIMIT - 1; i < shells.length; i++) { lump.set(shells[i], at); at += shells[i].length; }
                    keep.push(lump);
                    shells = keep;
                    lumped = true;
                }

                // highest first: hair is being hunted for, and a list that opens
                // on the feet is a list to scroll past
                const made = shells.map((faceList, i) => {
                    const box = extentOf(THREE, geo, posed.pos, faceList, local);
                    whole.union(box);
                    return { faceList, box, rest: lumped && i === shells.length - 1 };
                });
                made.sort((a, b) => {
                    if (a.rest !== b.rest) return a.rest ? 1 : -1;
                    const av = a.box.isEmpty() ? -Infinity : a.box.getCenter(new THREE.Vector3()).y;
                    const bv = b.box.isEmpty() ? -Infinity : b.box.getCenter(new THREE.Vector3()).y;
                    return bv - av;
                });

                made.forEach((one, i) => {
                    out.push({
                        key: String(out.length),
                        mesh: o, mat, faces: one.faceList, local,
                        pos: posed.pos, nor: posed.nor,
                        name, matName, texName,
                        shell: made.length > 1 ? i + 1 : 0,
                        shells: made.length,
                        rest: one.rest,
                        tris: one.faceList.length,
                        box: one.box,
                        where: "",
                        guess: named && made.length === 1
                    });
                });
            }
        });
    }

    if (whole.isEmpty()) return out;

    const low = whole.min.y, high = whole.max.y;
    const span = Math.max(1e-6, high - low);
    for (const p of out) {
        if (p.box.isEmpty()) continue;
        p.fraction = (p.box.getCenter(new THREE.Vector3()).y - low) / span;
        p.where = p.rest ? "everything else" : whereOn(p.fraction);
    }

    /*
     * A hint at which shell is the hair when no name says so: on a character
     * built as one mesh the hair is a smallish shell that sits at head height.
     * Only ever a suggestion -- the ticking is the user's, and a hat, a hairband
     * or an ear looks the same from here.
     */
    if (want.top && !out.some(p => p.guess)) {
        for (const p of out)
            p.guess = p.shell > 0 && !p.rest && p.fraction >= 0.82 &&
                (p.box.max.y - p.box.min.y) < span * 0.4;
    }

    return out;
}

/* Which faces of a piece survive the crop box, in the character's own space. */
function cropped(THREE, piece, crop) {
    if (!crop || !crop.on) return piece.faces;
    const geo = piece.mesh.geometry;
    const pos = piece.pos;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const keep = [];
    for (const f of piece.faces) {
        const i0 = corner(geo, f, 0), i1 = corner(geo, f, 1), i2 = corner(geo, f, 2);
        a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(piece.local);
        b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(piece.local);
        c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(piece.local);
        const x = (a.x + b.x + c.x) / 3, y = (a.y + b.y + c.y) / 3, z = (a.z + b.z + c.z) / 3;
        if (x < crop.min[0] || x > crop.max[0]) continue;
        if (y < crop.min[1] || y > crop.max[1]) continue;
        if (z < crop.min[2] || z > crop.max[2]) continue;
        keep.push(f);
    }
    return Uint32Array.from(keep);
}

export function pieceFaces(THREE, piece, crop) { return cropped(THREE, piece, crop); }

/* The box a set of pieces sits in, which is where a crop box starts from. */
export function pieceBox(THREE, picks) {
    const box = new THREE.Box3();
    for (const p of picks) box.union(p.box);
    return box;
}

/*
 * What is ticked, drawn on its own IN THE VIEWPORT.
 *
 * The selection is shown by REBUILDING it rather than by hiding things: a shell
 * is a stretch of triangles inside a mesh, and a mesh can only be hidden whole.
 * The preview shares the character's own attribute buffers and, when the source
 * is skinned, its skeleton too, so it stands exactly where the character stands
 * and costs a new index buffer and nothing else.
 */
export function previewSelection(THREE, picks, crop) {
    const made = [];
    const hidden = [];
    const byMesh = new Map();

    for (const p of picks) {
        const faces = cropped(THREE, p, crop);
        if (!faces.length) continue;
        let bag = byMesh.get(p.mesh);
        if (!bag) { bag = []; byMesh.set(p.mesh, bag); }
        bag.push({ faces, mat: p.mat });
    }

    for (const [mesh, bag] of byMesh) {
        const geo = mesh.geometry;
        for (const one of bag) {
            const index = new Uint32Array(one.faces.length * 3);
            let at = 0;
            for (const f of one.faces) {
                index[at++] = corner(geo, f, 0);
                index[at++] = corner(geo, f, 1);
                index[at++] = corner(geo, f, 2);
            }
            const cut = new THREE.BufferGeometry();
            for (const name of ["position", "normal", "uv", "uv2", "skinIndex", "skinWeight"])
                if (geo.attributes[name]) cut.setAttribute(name, geo.attributes[name]);
            cut.setIndex(new THREE.BufferAttribute(index, 1));

            const mat = one.mat || mesh.material;
            let copy;
            if (mesh.isSkinnedMesh && mesh.skeleton) {
                copy = new THREE.SkinnedMesh(cut, mat);
                copy.bindMode = mesh.bindMode;
                copy.bind(mesh.skeleton, mesh.bindMatrix);
            } else {
                copy = new THREE.Mesh(cut, mat);
            }
            copy.frustumCulled = false;
            copy.matrixAutoUpdate = false;
            copy.matrix.copy(mesh.matrix);
            copy.matrixWorldNeedsUpdate = true;
            copy.userData.ffEditorMarker = true;
            (mesh.parent || mesh).add(copy);
            made.push(copy);
        }
        if (mesh.visible) { hidden.push(mesh); mesh.visible = false; }
    }

    return {
        objects: made,
        clear() {
            for (const m of made) {
                if (m.parent) m.parent.remove(m);
                m.geometry.dispose();
            }
            for (const m of hidden) m.visible = true;
        }
    };
}

/*
 * The picked triangles, cut out into the space of the model root.
 *
 * A character is DRAWN at a negative scale on X: the engine mirrors the whole
 * model, both for NPCs and for players. So the frame this cuts into is the one
 * INSIDE that mirror -- the authored frame every bundle mesh is in -- by
 * flipping X back when the transform turns out to be mirrored. Anything hung
 * off a player's bone is mirrored again by the body it is worn on, so a piece
 * kept this way comes out on the head the same way round it sat on the
 * character it was lifted from, and the winding needs no fixing either.
 */
function cutParts(THREE, root, picks, crop) {
    const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const unmirror = new THREE.Matrix4().makeScale(-1, 1, 1);
    const world = new THREE.Matrix4();
    const nrm = new THREE.Matrix3();
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();

    const parts = [];
    const sources = [];
    const known = new Map();
    const box = new THREE.Box3();

    for (const pick of picks) {
        const faces = cropped(THREE, pick, crop);
        if (faces.length < 1) continue;

        const o = pick.mesh;
        const geo = o.geometry;
        const pos = pick.pos;
        const nor = pick.nor;
        const uv = geo.attributes.uv || null;

        world.copy(o.matrixWorld).premultiply(rootInv);
        if (world.determinant() < 0) world.premultiply(unmirror);
        nrm.getNormalMatrix(world);

        const seen = new Map();
        const P = [], N = [], T = [];
        const tri = [];
        for (const f of faces) {
            for (let k = 0; k < 3; k++) {
                const src = corner(geo, f, k);
                let id = seen.get(src);
                if (id === undefined) {
                    id = seen.size;
                    seen.set(src, id);
                    v.set(pos.getX(src), pos.getY(src), pos.getZ(src)).applyMatrix4(world);
                    P.push([v.x, v.y, v.z]);
                    box.expandByPoint(v);
                    if (nor) {
                        n.set(nor.getX(src), nor.getY(src), nor.getZ(src)).applyMatrix3(nrm);
                        if (n.lengthSq() > 1e-12) n.normalize();
                        N.push([n.x, n.y, n.z]);
                    }
                    if (uv) T.push([uv.getX(src), uv.getY(src)]);
                }
                tri.push(id);
            }
        }
        if (tri.length < 3) continue;

        let mi = known.get(pick.mat);
        if (mi === undefined) {
            mi = sources.length;
            known.set(pick.mat, mi);
            sources.push(pick);
        }

        const indices = new Uint32Array(tri.length - (tri.length % 3));
        for (let i = 0; i < indices.length; i++) indices[i] = tri[i];

        parts.push({
            name: [pick.name, pick.matName].filter(Boolean).join(" / ") || "hair",
            mat: mi,
            positions: P,
            normals: nor ? N : null,
            uv: uv ? T : null,
            indices
        });
    }

    if (!parts.length) return null;
    return { parts, sources, box };
}

function f32(list, size) {
    const out = new Float32Array(list.length * size);
    for (let i = 0; i < list.length; i++)
        for (let k = 0; k < size; k++) out[i * size + k] = list[i][k];
    return out;
}

/*
 * The lift itself. The piece is moved so the middle of its box sits on the
 * origin: the fit window turns and sizes it around the holder, and a lock of
 * hair still standing at head height above the character's feet would swing in
 * an arc.
 */
export function bakeHair(THREE, root, picks, crop) {
    const cut = cutParts(THREE, root, picks, crop);
    if (!cut) return null;

    const centre = cut.box.getCenter(new THREE.Vector3());
    const size = cut.box.getSize(new THREE.Vector3());

    const stored = cut.parts.map(p => ({
        name: p.name,
        mat: p.mat,
        local: new THREE.Matrix4().toArray(),
        positions: b64(f32(p.positions.map(q => [q[0] - centre.x, q[1] - centre.y, q[2] - centre.z]), 3)),
        normals: p.normals ? b64(f32(p.normals, 3)) : null,
        uv: p.uv ? b64(f32(p.uv, 2)) : null,
        indices: b64(p.indices)
    }));

    return {
        parts: stored,
        sources: cut.sources,
        size: [size.x, size.y, size.z],
        tris: cut.parts.reduce((n, p) => n + Math.floor(p.indices.length / 3), 0)
    };
}

/*
 * The same cut as a drawable mesh, for the little picture on a row. Standalone
 * -- its own geometry, its own material, no skeleton -- because the thumbnail
 * is rendered in a scene of its own.
 */
export function cutMeshes(THREE, root, picks, crop) {
    const cut = cutParts(THREE, root, picks, crop);
    if (!cut) return null;
    const objects = cut.parts.map(p => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(f32(p.positions, 3), 3));
        if (p.normals) geo.setAttribute("normal", new THREE.BufferAttribute(f32(p.normals, 3), 3));
        if (p.uv) geo.setAttribute("uv", new THREE.BufferAttribute(f32(p.uv, 2), 2));
        geo.setIndex(new THREE.BufferAttribute(p.indices, 1));
        if (!p.normals) geo.computeVertexNormals();
        const src = cut.sources[p.mat];
        const mat = (src && src.mat && src.mat.clone) ? src.mat.clone() : new THREE.MeshLambertMaterial({ color: 0xcccccc });
        mat.side = THREE.DoubleSide;
        const mesh = new THREE.Mesh(geo, mat);
        mesh.frustumCulled = false;
        return mesh;
    });
    return {
        objects,
        dispose() {
            for (const m of objects) {
                m.geometry.dispose();
                if (m.material && m.material.dispose) m.material.dispose();
            }
        }
    };
}

/* What a baked material should say about itself before a texture is hung on
 * it: the game's own hair shading, and the sidedness the character used --
 * hair cards are usually drawn from both sides and look torn without it. */
export function hairMaterialMeta(THREE, pick, fallback) {
    const mat = pick.mat;
    const twoSided = !mat || mat.side === THREE.DoubleSide;
    return {
        name: pick.matName || pick.name || fallback,
        shader: "hair",
        color: [1, 1, 1],
        texture: "",
        transparent: false,
        opacity: 1,
        doubleSide: twoSided
    };
}

/*
 * The same for a piece that is NOT hair: an ordinary item material, drawn the
 * way a hat or a bag off a bundle is, in the colours it was lifted with. No
 * tint -- a player does not colour a hat.
 */
export function accessoryMaterialMeta(THREE, pick, fallback) {
    const mat = pick.mat;
    const twoSided = !mat || mat.side === THREE.DoubleSide;
    return {
        name: pick.matName || pick.name || fallback,
        shader: "item",
        color: [1, 1, 1],
        texture: "",
        transparent: !!(mat && mat.transparent),
        opacity: 1,
        doubleSide: twoSided
    };
}

/*
 * How much a picture has to be lifted for a colour to show through it.
 *
 * A lock lifted off a character carries that character's colour baked into the
 * texture: multiplying black hair by the player's red gives black. So the
 * shader can be told to read the texture as brightness alone -- and then the
 * brightness has to be normalised, or a dark head of hair comes out as a dark
 * version of every colour. The average of what is actually drawn (the pixels
 * that are not cut away by the alpha) is the honest measure to normalise by.
 */
export function textureLift(url) {
    return new Promise(done => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
            try {
                const w = Math.max(1, Math.min(256, img.naturalWidth || 64));
                const h = Math.max(1, Math.min(256, img.naturalHeight || 64));
                const cv = document.createElement("canvas");
                cv.width = w;
                cv.height = h;
                const g = cv.getContext("2d");
                g.drawImage(img, 0, 0, w, h);
                const px = g.getImageData(0, 0, w, h).data;
                let sum = 0, seen = 0;
                for (let i = 0; i < px.length; i += 4) {
                    if (px[i + 3] < 128) continue;
                    sum += (px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722) / 255;
                    seen++;
                }
                if (!seen) { done(1); return; }
                const mean = sum / seen;
                done(Math.max(0.5, Math.min(6, 0.75 / Math.max(0.02, mean))));
            } catch (e) { done(1); }
        };
        img.onerror = () => done(1);
        img.src = url;
    });
}
