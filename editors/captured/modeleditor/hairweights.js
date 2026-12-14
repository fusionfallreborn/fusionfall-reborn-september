/*
 * Tuning the weights a bound piece of hair was given.
 *
 * The transfer copies what the body's own hair is weighted to, which is a good
 * first answer and rarely the last one: a lifted ponytail may want less of the
 * neck than the scalp it copied from, a fringe may want to be rigid on the head
 * so it never shears, and a transfer that read from a sparse reference comes out
 * patchy from one vertex to the next.
 *
 * So the weights are editable, and editable in the terms a person thinks in:
 * how much of the piece each bone holds, how much of it should be pinned to the
 * head, and how smooth the change from one vertex to its neighbour is. Every
 * edit is a transform of the weights AS THEY WERE STORED -- the base is kept
 * beside the live copy -- so nothing compounds while a slider is being dragged,
 * Reset always goes back, and saving makes what is on screen the new base.
 *
 * A vertex carries at most four bones, which is what the shader reads, so every
 * operation ends by taking the four heaviest and normalising them.
 */

const SLOTS = 4;

/* One vertex's bones as a map, which is the shape every operation works in:
 * four fixed slots cannot hold a blend that temporarily needs five. */
function readVertex(skin, at) {
    const bag = new Map();
    for (let k = 0; k < SLOTS; k++) {
        const w = skin.weight[at * SLOTS + k];
        if (w <= 0) continue;
        const b = skin.index[at * SLOTS + k];
        bag.set(b, (bag.get(b) || 0) + w);
    }
    return bag;
}

function writeVertex(skin, at, bag) {
    const four = Array.from(bag.entries()).filter(one => one[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, SLOTS);
    let total = 0;
    for (const one of four) total += one[1];
    for (let k = 0; k < SLOTS; k++) {
        const one = four[k];
        skin.index[at * SLOTS + k] = one ? one[0] : 0;
        skin.weight[at * SLOTS + k] = one && total > 0 ? one[1] / total : 0;
    }
}

/** A working copy, so the stored weights are never the ones being dragged. */
export function copySkins(skins) {
    return (skins || []).map(one => one ? {
        index: Uint16Array.from(one.index),
        weight: Float32Array.from(one.weight)
    } : null);
}

/** How much of the whole piece each bone is holding, as a fraction. */
export function boneShares(skins, boneCount) {
    const out = new Float64Array(Math.max(1, boneCount));
    let total = 0;
    for (const skin of skins || []) {
        if (!skin) continue;
        for (let i = 0; i < skin.weight.length; i++) {
            const w = skin.weight[i];
            if (w <= 0) continue;
            const b = skin.index[i];
            if (b < out.length) out[b] += w;
            total += w;
        }
    }
    if (total > 0) for (let i = 0; i < out.length; i++) out[i] /= total;
    return Array.from(out);
}

/*
 * Who touches whom inside one part, welded by position: an exporter splits a
 * vertex along every uv seam, and smoothing across a seam is exactly what is
 * wanted -- the two halves are the same point on the model.
 */
export function neighboursOf(geometry) {
    const pos = geometry.attributes.position;
    const index = geometry.index;
    const total = index ? index.count : pos.count;

    const weld = new Map();
    const rep = new Int32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
        const key = Math.round(pos.getX(i) * 1e4) + "|" + Math.round(pos.getY(i) * 1e4) + "|" + Math.round(pos.getZ(i) * 1e4);
        let at = weld.get(key);
        if (at === undefined) { at = weld.size; weld.set(key, at); }
        rep[i] = at;
    }

    const sameSpot = new Map();
    for (let i = 0; i < pos.count; i++) {
        let list = sameSpot.get(rep[i]);
        if (!list) { list = []; sameSpot.set(rep[i], list); }
        list.push(i);
    }

    const near = [];
    for (let i = 0; i < pos.count; i++) near.push(new Set());
    const join = (a, b) => { near[a].add(b); near[b].add(a); };

    for (let f = 0; f + 2 < total; f += 3) {
        const a = index ? index.getX(f) : f;
        const b = index ? index.getX(f + 1) : f + 1;
        const c = index ? index.getX(f + 2) : f + 2;
        join(a, b); join(b, c); join(c, a);
    }

    // everything welded onto the same point counts as a neighbour of everything
    // else there, so a seam is not a wall
    for (const list of sameSpot.values())
        for (let i = 0; i < list.length; i++)
            for (let j = i + 1; j < list.length; j++) join(list[i], list[j]);

    return near.map(set => Array.from(set));
}

/*
 * The whole tune, applied to a copy of the base.
 *
 * `scale` is one factor per bone, `toHead` pulls every vertex towards being
 * rigid on one bone, `smooth` is how many rounds of averaging with the
 * neighbours to run. They are applied in that order on purpose: scaling says
 * what each bone is worth, the pull says how much of that to give up, and the
 * smoothing tidies whatever the two of them left behind.
 */
export function applyTune(base, neighbours, tune) {
    const out = copySkins(base);
    const scale = (tune && tune.scale) || null;
    const toHead = Math.max(0, Math.min(1, (tune && tune.toHead) || 0));
    const head = (tune && tune.head !== undefined) ? tune.head : -1;
    const smooth = Math.max(0, Math.min(8, (tune && tune.smooth) | 0));

    for (let p = 0; p < out.length; p++) {
        const skin = out[p];
        if (!skin) continue;
        const count = skin.weight.length / SLOTS;

        if (scale) {
            for (let i = 0; i < count; i++) {
                const bag = readVertex(skin, i);
                let any = false;
                for (const [b, w] of bag) {
                    const f = b < scale.length ? scale[b] : 1;
                    const v = w * (f === undefined ? 1 : f);
                    bag.set(b, v);
                    if (v > 0) any = true;
                }
                // a vertex whose every bone was turned to nothing keeps the one
                // it leaned on most rather than becoming weightless
                if (!any) {
                    const was = readVertex(skin, i);
                    let best = -1, bw = -1;
                    for (const [b, w] of was) if (w > bw) { bw = w; best = b; }
                    bag.clear();
                    if (best >= 0) bag.set(best, 1);
                }
                writeVertex(skin, i, bag);
            }
        }

        if (toHead > 0 && head >= 0) {
            for (let i = 0; i < count; i++) {
                const bag = readVertex(skin, i);
                for (const [b, w] of bag) bag.set(b, w * (1 - toHead));
                bag.set(head, (bag.get(head) || 0) + toHead);
                writeVertex(skin, i, bag);
            }
        }

        const near = neighbours && neighbours[p];
        if (smooth > 0 && near) {
            for (let round = 0; round < smooth; round++) {
                const was = [];
                for (let i = 0; i < count; i++) was.push(readVertex(skin, i));
                for (let i = 0; i < count; i++) {
                    const bag = new Map();
                    const mine = was[i];
                    for (const [b, w] of mine) bag.set(b, w);
                    const list = near[i] || [];
                    for (const j of list) {
                        const other = was[j];
                        if (!other) continue;
                        for (const [b, w] of other) bag.set(b, (bag.get(b) || 0) + w);
                    }
                    writeVertex(skin, i, bag);
                }
            }
        }
    }

    return out;
}

/** Push a set of weights into what is being drawn, so a slider is felt. */
export function showSkins(meshes, skins) {
    for (let i = 0; i < meshes.length && i < skins.length; i++) {
        const mesh = meshes[i], skin = skins[i];
        if (!mesh || !skin || !mesh.geometry) continue;
        const gi = mesh.geometry.getAttribute("skinIndex");
        const gw = mesh.geometry.getAttribute("skinWeight");
        if (!gi || !gw) continue;
        gi.array.set(skin.index);
        gw.array.set(skin.weight);
        gi.needsUpdate = true;
        gw.needsUpdate = true;
    }
}
