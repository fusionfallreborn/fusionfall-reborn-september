/*
 * A clip made for one rig, played on another.
 *
 * The two rigs never share bone names outright -- the game's nanos are Bip01
 * skeletons, a Blender export is a metarig, Mixamo has its own -- so the bones
 * are first read into a common vocabulary (hips, spine#n, l.uarm, r.foot ...)
 * and paired on that; whatever is left pairs on an identical name.
 *
 * The motion is carried over as a CHANGE from the rest pose, in world space:
 * for every paired bone the source's world rotation at time t is compared to
 * its own rest, and that same turn is applied to the target's rest. The
 * target keeps its own proportions and its own rest stance; only the hips
 * take a translation, scaled by the ratio of the two rigs' heights. Both
 * rigs are looked at through the game's mirror so the frames agree.
 */
import { rigWorlds, openClip, b64 } from "./rigdoc.js";

const FPS = 30;

/* One bone name into the shared vocabulary, or "" when it says nothing. */
function partOf(base) {
    if (/^(pelvis|hips?|root bone|hip)$/.test(base)) return "hips";
    if (/^(spine|chest|abdomen|torso|body)$/.test(base)) return "spine";
    if (/^neck$/.test(base)) return "neck";
    if (/^head$/.test(base)) return "head";
    if (/^(clavicle|shoulder|collar)$/.test(base)) return "clav";
    if (/^(upperarm|upper arm|arm|humerus|uparm)$/.test(base)) return "uarm";
    if (/^(forearm|fore arm|lowerarm|lower arm|elbow)$/.test(base)) return "farm";
    if (/^(hand|wrist)$/.test(base)) return "hand";
    if (/^(thigh|upleg|up leg|upper leg|upperleg|leg up)$/.test(base)) return "thigh";
    if (/^(calf|shin|leg|knee|lowerleg|lower leg)$/.test(base)) return "calf";
    if (/^(foot|ankle)$/.test(base)) return "foot";
    if (/^(toe|toebase|toe base|toes)$/.test(base)) return "toe";
    if (/^(thumb)$/.test(base)) return "thumb";
    if (/^(index|point|pointer|f index)$/.test(base)) return "index";
    if (/^(middle|f middle)$/.test(base)) return "middle";
    if (/^(ring|f ring)$/.test(base)) return "ring";
    if (/^(pinky|little|f pinky)$/.test(base)) return "pinky";
    if (/^finger$/.test(base)) return "finger";
    return "";
}

const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];

/*
 * One bone name into the shared vocabulary, or "" when it says nothing.
 *
 * The names arrive mangled: three.js strips the dots out of node names, so a
 * Blender "upper_arm.L" is "upper_armL" and "spine.001" is "spine001" by the
 * time it is here; Bip01 writes "L UpperArm" and numbers fingers "Finger21"
 * (finger 2, joint 1). All of that is read back here.
 */
export function canonical(name) {
    let n = String(name || "").toLowerCase().trim();
    // rig helpers are not limbs: IK targets, pole/knee aims, sockets, controls
    if (/(^|[^a-z])(ik|pole|target|ctrl|control|socket|helper|aim|nonaccum|footsteps)([^a-z]|$)|^ik|^knee|^elbow/.test(n)) return "";
    n = n.replace(/^bip0?1\s*/, "").replace(/^mixamorig:?/, "").replace(/^(def|org|mch)[-_.]/, "").replace(/^b_/, "");
    let side = "";
    const sideRe = [
        [/(^|[\s_.\-])(l|left)([\s_.\-]|$)/, "l"], [/(^|[\s_.\-])(r|right)([\s_.\-]|$)/, "r"],
        [/[._\-](l)$/, "l"], [/[._\-](r)$/, "r"], [/^(l)[._\-]/, "l"], [/^(r)[._\-]/, "r"]
    ];
    for (const [re, s] of sideRe) if (re.test(n)) { side = s; n = n.replace(re, " "); break; }
    n = n.replace(/[\s_.\-]+/g, " ").trim();

    // "handl" / "thighr001": a side letter glued on, if what is left is a part
    if (!side) {
        const glued = /^(.*?[a-z])([lr])(\s*\d*)$/.exec(n);
        if (glued && partOf(glued[1].replace(/\d+$/, "").trim())) { side = glued[2]; n = glued[1] + glued[3]; }
    }
    const digits = /(\d+)\s*$/.exec(n);
    const num = digits ? parseInt(digits[1], 10) : -1;
    const base = n.replace(/\d+\s*$/, "").trim();
    const part = partOf(base);
    if (!part) return "";
    // a pelvis with a side (Rigify's pelvis.L / pelvis.R) is a hip flare, not the hips
    if (part === "hips") return side ? "" : "hips";
    if (part === "spine") return "spine#" + (num >= 0 ? num : 0);
    if (part === "neck" || part === "head") return part;
    if (!side) return "";
    if (part === "finger") {
        // Bip01: Finger<f><j>, one digit each, joint 0 unwritten
        const d = digits ? digits[1] : "0";
        const f = parseInt(d.charAt(0), 10), j = d.length > 1 ? parseInt(d.charAt(1), 10) : 0;
        return side + "." + (FINGERS[f] || "finger" + f) + "#" + j;
    }
    if (FINGERS.indexOf(part) >= 0) return side + "." + part + "#" + (num >= 0 ? num : 0);
    return side + "." + part;
}

/*
 * Which target bone each source bone drives. Spines are paired by their order
 * down the chain, so a three-bone spine and a five-bone spine still line up
 * end to end; every other part pairs on its name in the vocabulary.
 */
export function boneMap(srcBones, dstBones) {
    const keyed = bones => {
        const byKey = new Map(), spines = [];
        bones.forEach((b, i) => {
            const k = canonical(b.name);
            if (!k) return;
            if (k.indexOf("spine#") === 0) { spines.push(i); return; }
            if (!byKey.has(k)) byKey.set(k, i);
        });
        // chain order = depth, then the number the name carries
        const depth = i => { let d = 0, at = i; while (bones[at].parent >= 0) { at = bones[at].parent; d++; } return d; };
        spines.sort((a, b) => depth(a) - depth(b));
        // a rig with no pelvis of its own (a Rigify metarig) starts its spine
        // chain AT the hips, so the lowest spine bone is the hips
        if (!byKey.has("hips") && spines.length > 1) byKey.set("hips", spines.shift());
        return { byKey, spines };
    };
    const s = keyed(srcBones), d = keyed(dstBones);
    const map = new Map();
    const pairs = [];
    for (const [k, si] of s.byKey) if (d.byKey.has(k)) { map.set(si, d.byKey.get(k)); pairs.push([srcBones[si].name, dstBones[d.byKey.get(k)].name, k]); }
    if (s.spines.length && d.spines.length) {
        for (let i = 0; i < s.spines.length; i++) {
            const j = s.spines.length === 1 ? 0 : Math.round(i * (d.spines.length - 1) / (s.spines.length - 1));
            const di = d.spines[Math.min(j, d.spines.length - 1)];
            if (Array.from(map.values()).indexOf(di) >= 0) continue;
            map.set(s.spines[i], di);
            pairs.push([srcBones[s.spines[i]].name, dstBones[di].name, "spine"]);
        }
    }
    // whatever is left over pairs on the plain name
    const dstByName = new Map();
    dstBones.forEach((b, i) => { if (!dstByName.has(b.name.toLowerCase())) dstByName.set(b.name.toLowerCase(), i); });
    const taken = new Set(map.values());
    srcBones.forEach((b, i) => {
        if (map.has(i)) return;
        const di = dstByName.get(b.name.toLowerCase());
        if (di !== undefined && !taken.has(di)) { map.set(i, di); taken.add(di); pairs.push([b.name, dstBones[di].name, "name"]); }
    });
    const srcHips = s.byKey.has("hips") ? s.byKey.get("hips") : -1;
    const dstHips = d.byKey.has("hips") ? d.byKey.get("hips") : -1;
    return { map, pairs, srcHips, dstHips };
}

function hermite(t, t0, v0, m0, t1, v1, m1) {
    const dt = t1 - t0;
    if (dt <= 0) return v1;
    const s = (t - t0) / dt, s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * v0 + (s3 - 2 * s2 + s) * dt * m0 + (-2 * s3 + 3 * s2) * v1 + (s3 - s2) * dt * m1;
}

/* The same evaluation the game's animator does: tangents when the curve has them, slerp when not. */
function sampleQuat(THREE, track, t, out) {
    const times = track.times, q = track.quats, n = times.length;
    if (t <= times[0] || n === 1) return out.fromArray(q, 0);
    if (t >= times[n - 1]) return out.fromArray(q, (n - 1) * 4);
    let i = 0;
    while (i + 1 < n && times[i + 1] < t) i++;
    if (track.inS && track.outS) {
        const t0 = times[i], t1 = times[i + 1], a = i * 4, b = a + 4;
        const x = hermite(t, t0, q[a], track.outS[a], t1, q[b], track.inS[b]);
        const y = hermite(t, t0, q[a + 1], track.outS[a + 1], t1, q[b + 1], track.inS[b + 1]);
        const z = hermite(t, t0, q[a + 2], track.outS[a + 2], t1, q[b + 2], track.inS[b + 2]);
        const w = hermite(t, t0, q[a + 3], track.outS[a + 3], t1, q[b + 3], track.inS[b + 3]);
        const len = Math.sqrt(x * x + y * y + z * z + w * w);
        if (len > 1e-6) return out.set(x / len, y / len, z / len, w / len);
        return out.fromArray(q, a);
    }
    const f = (t - times[i]) / Math.max(1e-6, times[i + 1] - times[i]);
    const b = new THREE.Quaternion().fromArray(q, (i + 1) * 4);
    return out.fromArray(q, i * 4).slerp(b, f);
}

function sampleVec(THREE, track, t, out) {
    const times = track.times, v = track.values, n = times.length;
    if (t <= times[0] || n === 1) return out.fromArray(v, 0);
    if (t >= times[n - 1]) return out.fromArray(v, (n - 1) * 3);
    let i = 0;
    while (i + 1 < n && times[i + 1] < t) i++;
    const f = (t - times[i]) / Math.max(1e-6, times[i + 1] - times[i]);
    const b = new THREE.Vector3().fromArray(v, (i + 1) * 3);
    return out.fromArray(v, i * 3).lerp(b, f);
}

function heightOf(THREE, worlds) {
    let lo = Infinity, hi = -Infinity;
    const v = new THREE.Vector3();
    for (const w of worlds) { v.setFromMatrixPosition(w); if (v.y < lo) lo = v.y; if (v.y > hi) hi = v.y; }
    return hi > lo ? hi - lo : 1;
}

/*
 * The clip, re-made for the target rig. `srcRig`/`dstRig` are bone lists
 * (restRig / the document's bones), `clip` a document clip. Returns the new
 * document clip plus what was paired and what was not, for the panel.
 */
export function retargetClip(THREE, srcRig, clip, dstRig, opts) {
    const src = srcRig.bones, dst = dstRig.bones;
    const { map, pairs, srcHips, dstHips } = boneMap(src, dst);
    if (!map.size) return { clip: null, pairs, unmapped: src.map(b => b.name) };

    const M = new THREE.Matrix4().makeScale(-1, 1, 1);
    const srcRest = rigWorlds(THREE, src).map(w => new THREE.Matrix4().multiplyMatrices(M, w));
    const dstRest = rigWorlds(THREE, dst).map(w => new THREE.Matrix4().multiplyMatrices(M, w));
    const ratio = (opts && opts.ratio > 0) ? opts.ratio : heightOf(THREE, dstRest) / heightOf(THREE, srcRest);

    const open = openClip(clip);
    const srcIndex = new Map(src.map((b, i) => [b.name, i]));
    const rotTracks = open.rot.map(t => ({ at: srcIndex.get(t.bone), t })).filter(x => x.at !== undefined);
    const posTracks = open.pos.map(t => ({ at: srcIndex.get(t.bone), t })).filter(x => x.at !== undefined);
    const driven = new Set(rotTracks.map(x => x.at).concat(posTracks.map(x => x.at)));
    // a bone the source actually TRANSLATES (a root, the hips) carries that
    // travel across, scaled; one whose position track only restates its rest
    // keeps the target's own limb length
    const moving = new Set();
    const srcH = heightOf(THREE, srcRest);
    for (const x of posTracks) {
        const v = x.t.values;
        let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { if (v[i + k] < lo[k]) lo[k] = v[i + k]; if (v[i + k] > hi[k]) hi[k] = v[i + k]; }
        if (Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) > srcH * 1e-3) moving.add(x.at);
    }

    // EVERY target bone gets a track, the unpaired ones holding their rest:
    // the animator leaves a bone no track names wherever the last clip put
    // it, and a clip that only speaks for half the rig would play over the
    // wreckage of whatever ran before it
    const outBones = dst.map((b, i) => i);
    const wantPos = dstHips >= 0 && srcHips >= 0 && map.get(srcHips) === dstHips;

    const length = open.length > 0 ? open.length : 1 / FPS;
    const frames = Math.max(2, Math.round(length * FPS) + 1);
    const times = new Float32Array(frames);
    const quats = new Map(outBones.map(i => [i, new Float32Array(frames * 4)]));
    const posOf = new Map(outBones.map(i => [i, new Float32Array(frames * 3)]));

    const q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    const srcLocal = src.map(b => new THREE.Matrix4());
    const srcPose = src.map(() => new THREE.Matrix4());
    const dstPose = dst.map(() => new THREE.Matrix4());
    const dstLocalRest = dst.map(b => new THREE.Matrix4().compose(
        new THREE.Vector3().fromArray(b.pos), new THREE.Quaternion().fromArray(b.rot), new THREE.Vector3().fromArray(b.scale)));
    const delta = new THREE.Matrix4(), tmp = new THREE.Matrix4(), inv = new THREE.Matrix4();
    const pos = new THREE.Vector3(), rq = new THREE.Quaternion(), rs = new THREE.Vector3();
    const srcRestPos = srcHips >= 0 ? new THREE.Vector3().setFromMatrixPosition(srcRest[srcHips]) : null;
    const dstRestPos = dstHips >= 0 ? new THREE.Vector3().setFromMatrixPosition(dstRest[dstHips]) : null;

    for (let f = 0; f < frames; f++) {
        const t = Math.min(length, f / FPS);
        times[f] = t;
        // the source at time t, in the mirrored world
        for (let i = 0; i < src.length; i++) {
            const b = src[i];
            v.fromArray(b.pos); q.fromArray(b.rot); s.fromArray(b.scale);
            srcLocal[i].compose(v, q, s);
        }
        for (const x of rotTracks) {
            const b = src[x.at];
            srcLocal[x.at].compose(v.fromArray(b.pos), sampleQuat(THREE, x.t, t, q), s.fromArray(b.scale));
        }
        for (const x of posTracks) {
            const b = src[x.at];
            srcLocal[x.at].decompose(pos, rq, rs);
            srcLocal[x.at].compose(sampleVec(THREE, x.t, t, v), rq, rs);
        }
        for (let i = 0; i < src.length; i++) {
            if (src[i].parent >= 0) srcPose[i].multiplyMatrices(srcPose[src[i].parent], srcLocal[i]);
            else srcPose[i].multiplyMatrices(M, srcLocal[i]);
        }
        // the target: paired bones take the source's turn from rest, the rest
        // keep their own, and the hips follow the source's travel
        const back = new Map();
        for (const [si, di] of map) back.set(di, si);
        for (let i = 0; i < dst.length; i++) {
            const parent = dst[i].parent >= 0 ? dstPose[dst[i].parent] : M;
            const si = back.get(i);
            if (si !== undefined && driven.has(si)) {
                inv.copy(srcRest[si]).invert();
                delta.multiplyMatrices(srcPose[si], inv);
                tmp.multiplyMatrices(delta, dstRest[i]);
                // rotation from the delta, position from the parent chain so
                // the target's own limb lengths hold
                tmp.decompose(pos, rq, rs);
                dstRest[i].decompose(v, q, s);
                if ((i === dstHips && wantPos) || moving.has(si)) {
                    pos.setFromMatrixPosition(srcPose[si])
                        .sub(new THREE.Vector3().setFromMatrixPosition(srcRest[si]))
                        .multiplyScalar(ratio)
                        .add(new THREE.Vector3().setFromMatrixPosition(dstRest[i]));
                } else {
                    pos.setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(parent, dstLocalRest[i]));
                }
                dstPose[i].compose(pos, rq, s);
            } else {
                dstPose[i].multiplyMatrices(parent, dstLocalRest[i]);
            }
        }
        for (const di of outBones) {
            inv.copy(dst[di].parent >= 0 ? dstPose[dst[di].parent] : M).invert();
            tmp.multiplyMatrices(inv, dstPose[di]);
            tmp.decompose(pos, rq, rs);
            const arr = quats.get(di);
            arr[f * 4] = rq.x; arr[f * 4 + 1] = rq.y; arr[f * 4 + 2] = rq.z; arr[f * 4 + 3] = rq.w;
            const parr = posOf.get(di);
            parr[f * 3] = pos.x; parr[f * 3 + 1] = pos.y; parr[f * 3 + 2] = pos.z;
        }
    }
    // keep every quaternion on the same side of the sphere as the one before it
    for (const arr of quats.values())
        for (let f = 1; f < frames; f++) {
            let dot = 0;
            for (let c = 0; c < 4; c++) dot += arr[(f - 1) * 4 + c] * arr[f * 4 + c];
            if (dot < 0) for (let c = 0; c < 4; c++) arr[f * 4 + c] = -arr[f * 4 + c];
        }

    const rot = [], posOut = [];
    const t64 = b64(times);
    for (const di of outBones) {
        rot.push({ bone: dst[di].name, times: t64, quats: b64(quats.get(di)) });
        posOut.push({ bone: dst[di].name, times: t64, values: b64(posOf.get(di)) });
    }
    const unmapped = src.filter((b, i) => driven.has(i) && !map.has(i)).map(b => b.name);
    return {
        clip: { length, rot, pos: posOut, events: [], source: clip.source || "" },
        pairs, unmapped, ratio
    };
}

/* Whether a clip can be played on a rig as it is: every bone it drives is there. */
export function clipFits(clip, bones) {
    const names = new Set(bones.map(b => b.name));
    let hit = 0, total = 0;
    for (const t of (clip.rot || []).concat(clip.pos || [])) { total++; if (names.has(t.bone)) hit++; }
    return total > 0 && hit === total;
}
