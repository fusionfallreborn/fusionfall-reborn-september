import { posedAttributes } from "./hairextract.js";

/*
 * Binding a lifted lock of hair to the player's own skeleton.
 *
 * A fitted piece hangs off the head bone and is rigid: it turns with the head
 * and nothing else, which is right for a hat and wrong for hair that reaches
 * the shoulders. The alternative is to WEIGHT it -- to give every vertex the
 * same bones, in the same proportions, that the body's own hair has at that
 * spot -- and then the game skins it like any other garment.
 *
 * The weights are taken from the hair the mannequin is already wearing: for
 * each vertex of the lifted piece, the nearest few vertices of that hair vote,
 * each with what it is weighted to, weighted in turn by how close it is. That
 * is the same idea the item rig fix uses on a badly weighted garment, and it
 * works here for the same reason -- the piece being bound is sitting in the
 * same place as the thing it is copying from.
 *
 * WHAT COMES OUT IS A BIND POSE, NOT A POSE. The bones are read where they
 * stand at the moment of binding, and their inverses are stored with the
 * weights, so that pose becomes the piece's rest. Everything after it -- a walk
 * cycle, a taller character, a turn of the head -- is a deformation away from
 * where the fit put it. Bind from a standing character.
 */

/* How many reference vertices vote for one of the piece's, how sharply the
 * nearest of them outvotes the rest, and how far away one may be and still
 * count. They are the knobs the fitting window offers, because the right
 * answer is not the same for a fringe and for a ponytail. */
const NEIGHBOURS = 3;
const FALLOFF = 1;
const REACH = 0;

/* The vertices of the mannequin's own hair, where they are drawn, in the space
 * the avatar's own group works in, each with the bones it hangs off. */
function reference(THREE, meshes, gInv) {
    const points = [];
    const bones = new Map();
    const v = new THREE.Vector3();

    for (const mesh of meshes) {
        if (!mesh || !mesh.isSkinnedMesh || !mesh.geometry) continue;
        const geo = mesh.geometry;
        const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
        if (!si || !sw || !mesh.skeleton) continue;

        const posed = posedAttributes(THREE, mesh);
        const M = new THREE.Matrix4().copy(mesh.matrixWorld).premultiply(gInv);

        for (let i = 0; i < posed.pos.count; i++) {
            v.set(posed.pos.getX(i), posed.pos.getY(i), posed.pos.getZ(i)).applyMatrix4(M);
            const on = [];
            for (let k = 0; k < 4; k++) {
                const w = sw.getComponent(i, k);
                if (w <= 0) continue;
                const bone = mesh.skeleton.bones[si.getComponent(i, k)];
                if (!bone || !bone.name) continue;
                if (!bones.has(bone.name)) bones.set(bone.name, bone);
                on.push([bone.name, w]);
            }
            if (!on.length) continue;
            points.push({ x: v.x, y: v.y, z: v.z, on });
        }
    }

    return { points, bones };
}

/*
 * One vertex's worth of bones: the nearest reference points vote, closer ones
 * louder, and the four loudest bones are what the vertex ends up on.
 */
function voteFor(points, x, y, z, howMany, falloff, reach) {
    const best = [];
    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const dx = p.x - x, dy = p.y - y, dz = p.z - z;
        const d = dx * dx + dy * dy + dz * dz;
        if (reach > 0 && d > reach * reach) continue;
        if (best.length < howMany) {
            best.push({ d, p });
            best.sort((a, b) => a.d - b.d);
        } else if (d < best[best.length - 1].d) {
            best[best.length - 1] = { d, p };
            best.sort((a, b) => a.d - b.d);
        }
    }
    if (!best.length) return null;

    const bag = new Map();
    for (const hit of best) {
        const say = 1 / Math.pow(Math.max(1e-6, Math.sqrt(hit.d)), falloff);
        for (const [name, w] of hit.p.on) bag.set(name, (bag.get(name) || 0) + w * say);
    }

    const four = Array.from(bag.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4);
    let total = 0;
    for (const one of four) total += one[1];
    if (!(total > 0)) return null;
    return four.map(one => [one[0], one[1] / total]);
}

/*
 * Bind the pieces sitting in `holder` to the skeleton the mannequin is built
 * on. `parts` are the objects inside the holder, one per stored mesh part, in
 * the order they are stored. Returns what the model file wants to keep, or a
 * reason it could not be done.
 */
export function bindToRig(THREE, opts) {
    const group = opts.group, holder = opts.holder;
    const parts = opts.parts || [];
    if (!group || !holder || !parts.length) return { error: "there is nothing bound to bind" };

    group.updateMatrixWorld(true);
    const gInv = new THREE.Matrix4().copy(group.matrixWorld).invert();

    const ref = reference(THREE, opts.reference || [], gInv);
    const head = opts.headBone || null;
    if (!ref.points.length && !head)
        return { error: "the body has no hair to copy weights from and no head bone to fall back on" };
    if (head && !ref.bones.has(head.name)) ref.bones.set(head.name, head);

    const order = [];
    const at = new Map();
    const boneAt = name => {
        let i = at.get(name);
        if (i === undefined) { i = order.length; at.set(name, i); order.push(name); }
        return i;
    };

    const howMany = Math.max(1, Math.min(8, (opts.neighbours | 0) || NEIGHBOURS));
    const falloff = Math.max(0.25, Math.min(6, opts.falloff > 0 ? opts.falloff : FALLOFF));
    const reach = Math.max(0, opts.reach > 0 ? opts.reach : REACH);

    const v = new THREE.Vector3();
    const skins = [];
    let strays = 0;

    for (const obj of parts) {
        const geo = obj.geometry;
        const pos = geo && geo.attributes && geo.attributes.position;
        if (!pos) { skins.push(null); continue; }
        obj.updateMatrixWorld(true);
        const M = new THREE.Matrix4().copy(obj.matrixWorld).premultiply(gInv);

        const index = new Uint16Array(pos.count * 4);
        const weight = new Float32Array(pos.count * 4);

        for (let i = 0; i < pos.count; i++) {
            v.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(M);
            const on = ref.points.length ? voteFor(ref.points, v.x, v.y, v.z, howMany, falloff, reach) : null;
            if (on && on.length) {
                for (let k = 0; k < on.length && k < 4; k++) {
                    index[i * 4 + k] = boneAt(on[k][0]);
                    weight[i * 4 + k] = on[k][1];
                }
            } else if (head) {
                index[i * 4] = boneAt(head.name);
                weight[i * 4] = 1;
                strays++;
            }
        }

        skins.push({ index, weight });
    }

    if (!order.length) return { error: "no bone came out of the transfer" };

    const inverses = new Float32Array(order.length * 16);
    const one = new THREE.Matrix4();
    for (let i = 0; i < order.length; i++) {
        const bone = ref.bones.get(order[i]);
        if (!bone) { one.identity(); }
        else one.copy(bone.matrixWorld).premultiply(gInv).invert();
        one.toArray(inverses, i * 16);
    }

    const bind = new THREE.Matrix4().copy(holder.matrixWorld).premultiply(gInv);

    return {
        bones: order,
        inverses,
        bind: bind.toArray(),
        skins,
        strays,
        reference: ref.points.length,
        how: { neighbours: howMany, falloff: falloff, reach: reach }
    };
}
