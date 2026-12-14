import { api } from "./env.js";

const EFFECT_BUNDLE = "Effects.resourceFile";
const FX_AREA = /^(prefabs|effects?)$/i;
const FX_LABEL = /^(epe|es\[|ps\[)/i;
const ANI_PREFIX = { 1: "stick", 2: "pistol", 3: "rifle", 4: "rocket", 6: "bomb" };
/*
 * The handful of clips worth reaching for first: standing, moving, swinging,
 * dying. They are listed ahead of the rest because they are what a piece of
 * clothing or an NPC is usually being looked at for.
 */
const AVATAR_CLIPS = ["stand1", "stand2", "stand3", "stand4", "run", "runback",
                      "jumpstart", "jump", "jumpend", "ready", "attack1", "attack2", "attack3", "sheath", "die"];

/*
 * Everything else the body's own rig carries -- and it carries a great deal:
 * the emotes, the dances, swimming, the weapon-specific sets, the vehicle and
 * rope sets, the upper-body overlays. Roughly two hundred and thirty of them.
 *
 * The names are read off the rig rather than listed here, so this cannot drift
 * from what the artwork actually holds, and it costs nothing to ask: only the
 * names are read, and a clip is decoded when it is clicked.
 */
// on the rig with the animations, but not animations: the two body sliders,
// which the builder poses the character with rather than plays
const SHAPE_CLIPS = ["height", "shape", "height_Add", "shape_Add"];

function avatarClips(builder) {
    const all = builder.animNames ? builder.animNames() : [];
    if (!all.length) return { clips: AVATAR_CLIPS.slice(), common: AVATAR_CLIPS.length };

    const common = AVATAR_CLIPS.filter(name => all.indexOf(name) >= 0);
    const rest = all.filter(name => common.indexOf(name) < 0 && SHAPE_CLIPS.indexOf(name) < 0).sort();
    return { clips: common.concat(rest), common: common.length };
}

/*
 * Whether a clip out of one dropped file can drive another dropped model: its
 * tracks name the nodes they move, and the model has to have most of them.
 * Half is enough -- a clip that also keys a prop the model lacks still fits.
 */
function clipFits(THREE, clip, root) {
    let hit = 0, total = 0;
    for (const t of clip.tracks) {
        let node = "";
        try { node = THREE.PropertyBinding.parseTrackName(t.name).nodeName; } catch (e) { continue; }
        if (!node) continue;
        total++;
        if (root.getObjectByName(node)) hit++;
    }
    return total > 0 && hit * 2 >= total;
}
const RARITY = ["", "Common", "Uncommon", "Rare", "Ultra Rare"];
const ITEM_PART = { 0: "weapon", 1: "shirt", 2: "pants", 3: "shoes", 4: "hat", 5: "glass", 6: "back", 10: "vehicle" };
const DEG = Math.PI / 180;
/*
 * The pose a ride is shown in. The board and the bike hang off a bone under the
 * right foot, so a mannequin standing on both feet holds them at an angle no
 * player ever sees -- the riding stance is where they sit right. The drone is
 * in the left hand and the rig has no drone_ clips at all (the game rides one
 * in the walking set), so it is left standing.
 */
const RIDE_POSE = { 1: "board_stand1", 2: "scooter_stand1", 3: "scooter_stand1" };

/*
 * Where a ride burns, and what it burns.
 *
 * The models carry the points as child nodes called tag01/tag02 and the game
 * spawns the trail effect at each of them, picking the effect from the MESH
 * name (client/jhlbe/uxd0okh/mqws08pv.js trailEffect) -- so every hoverboard
 * burns the same way and a model with no tag node at all, which is most of the
 * hovercars, burns not at all. This is the editor for that: the points are laid
 * out in the piece's own space, drawn with the real effect so they can be
 * aimed, and what is saved REPLACES the model's own list.
 */
const ES_PREFAB = id => "prefabs/particle/effectscripts/es[" + id + "].prefab";
const TRAIL_FX = { vehicle_hoverboard: 835, vehicle_cloud: 836 };
const TRAIL_FX_ANY = 15;
const TAG_LIMIT = 8;

/*
 * The ribbon behind a swung blade, as the game itself draws it: a pink additive
 * streak thirty edge lines long, bowed outwards by a fast swing. These are the
 * numbers the clients fall back to, so a weapon that was never given a look of
 * its own opens on exactly what it does in game.
 */
const TRAIL_DEFAULTS = {
    on: true, color: "#ffb9f3", bright: 2, width: 1, len: 30, arc: 1.5, blend: "add", tex: "",
    tip: null, base: null
};
const TRAIL_TEX_DIR = "overlays/custom/textures/";

// as far as a point may be pushed, and the same number the store clamps to
const TRAIL_REACH = 200;

const ANI_STYLE_LABEL = { 0: "a melee weapon", 1: "a stick", 2: "a pistol", 3: "a rifle", 4: "a rocket", 6: "a bomb" };
const CUSTOM_SLOTS = {
    hair: { bone: "helmet01", label: "hair" },
    hat: { bone: "helmet01", label: "a hat" },
    glass: { bone: "glass01", label: "glasses" },
    weapon: { bone: "Rweapon01", label: "a weapon" },
    back: { bone: "back01", label: "a back piece" }
};

export class Sources {
    constructor(E, stage, custom) {
        this.E = E;
        this.THREE = E.THREE;
        this.stage = stage;
        this.custom = custom;
        this.catalogP = null;
        this.charP = null;
        this.palP = null;
    }

    async catalog() {
        if (this.catalogP) return this.catalogP;
        this.catalogP = this.E.FFMap.OverlayAssets.catalog("/game/").then(list => {
            const props = [], fx = [];
            for (const e of list) {
                const isFx = FX_AREA.test(e.area || "") || FX_LABEL.test(e.label || "") || /effectscripts/i.test(e.name || "");
                const item = { kind: isFx ? "fx" : "prop", id: (isFx ? "fx:" : "prop:") + e.name,
                               asset: e.name, label: e.label || e.name, area: e.area || "" };
                (isFx ? fx : props).push(item);
            }
            props.sort((a, b) => (a.area + a.label).localeCompare(b.area + b.label));
            fx.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
            return { props, fx };
        });
        return this.catalogP;
    }

    async characters() {
        if (this.charP) return this.charP;
        this.charP = api.characters().then(d => {
            const models = (d.models || []).map(m => Object.assign({
                kind: "npc", id: "npc:" + m.mesh, label: m.label || m.mMesh
            }, m));
            const types = (d.types || []).map(t => Object.assign({
                kind: "npctype", id: "npctype:" + t.type, label: t.name || ("NPC " + t.type)
            }, t));
            const hnpcs = (d.hnpcs || []).map(l => Object.assign({
                kind: "hnpc", id: "hnpc:" + l.num, label: l.label
            }, l));
            const byMesh = {};
            for (const m of models) byMesh[m.mesh] = m;
            const byLook = {};
            for (const l of hnpcs) byLook[l.num] = l;
            for (const t of types) t.model = t.hnpc ? (byLook[t.hnpcNum] || null) : (byMesh[t.mesh] || null);
            this.charHidden = d.hidden | 0;
            const all = models.concat(hnpcs);
            all.sort((a, b) => a.label.localeCompare(b.label));
            return { models: all, meshes: models, hnpcs, types, byMesh, byLook };
        });
        return this.charP;
    }

    forgetCharacters() { this.charP = null; }

    // after a clone: the list is a table read, and the table just grew
    forgetItems() { this.itemP = null; }

    // The authored skin and hair swatches, asked for once: they are what lets a
    // colour being dragged be painted here instead of over the wire.
    palettes() {
        if (!this.palP) this.palP = api.palettes();
        return this.palP;
    }

    async items() {
        if (this.itemP) return this.itemP;
        this.itemP = api.items().then(d => (d.items || []).map(it => Object.assign({
            kind: "item", id: "item:" + it.type + ":" + it.id, label: it.name
        }, it)));
        return this.itemP;
    }

    // Everything the builder drew EXCEPT the piece being looked at, so hiding the
    // wearer is exhaustive: going by part label alone leaves whatever the builder
    // added on its own (the eye overlay, a shadow plane) visible, and then the
    // stats and the material list describe the body as well as the item.
    bodyToggle(builder, keepObjects) {
        const keep = new Set();
        for (const o of keepObjects || []) if (o) o.traverse(x => keep.add(x));
        const meshes = [];
        if (builder.group) builder.group.traverse(o => {
            if ((o.isMesh || o.isSkinnedMesh) && !keep.has(o)) meshes.push(o);
        });
        return on => { for (const m of meshes) m.visible = !!on; };
    }

    fitter(builder, label, stored) {
        const objs = builder.partObjects(label) || [];
        return this.fitterFor(objs[0], stored);
    }

    /*
     * The same seven numbers for a piece that is skinned onto the body.
     *
     * There is no holder to nudge here -- a shirt is bound to the whole
     * skeleton by its own weights -- so the builder moves the finished garment
     * as one over the posed body instead, which is why a nudge never pulls a
     * joint apart. The mesh was drawn WITHOUT the stored fit (buildItem strips
     * it off the recipe), so what the sliders start at is what is on record and
     * moving one is never cumulative.
     */
    skinFitter(builder, label, stored) {
        if (!label || !builder.setPartFit) return null;
        if (!(builder.partObjects(label) || []).length) return null;

        const cur = {
            pos: (stored && stored.pos) ? stored.pos.slice(0, 3) : [0, 0, 0],
            rot: (stored && stored.rot) ? stored.rot.slice(0, 3) : [0, 0, 0],
            scale: (stored && stored.scale > 0) ? stored.scale : 1
        };

        const apply = () => builder.setPartFit(label, cur);
        apply();

        return {
            get: () => ({ pos: cur.pos.slice(), rot: cur.rot.slice(), scale: cur.scale }),
            set: (field, index, value) => {
                if (field === "scale") cur.scale = value > 0 ? value : 1;
                else cur[field][index] = value;
                apply();
            },
            reset: () => {
                cur.pos = [0, 0, 0];
                cur.rot = [0, 0, 0];
                cur.scale = 1;
                apply();
            },
            idle: () => cur.pos.every(v => !v) && cur.rot.every(v => !v) && cur.scale === 1
        };
    }

    /*
     * The body's own hair, used as the yardstick a lifted lock is fitted to.
     *
     * A piece of hair cut off a character arrives in that character's own
     * units, turned whichever way it was standing, and hanging off the middle
     * of its own box. All three of those can be worked out rather than nudged
     * by hand: the head bone says which way is up, and the hair the mannequin
     * is already wearing says how wide a head is and where the crown sits.
     * What it cannot know is style -- a fringe and a ponytail want different
     * nudges -- so this only puts the piece within reach of the sliders.
     *
     * The reference is hidden while it is not wanted, but it is still MEASURED
     * while hidden: the box below walks the tree rather than the visible tree.
     *
     * The same yardstick serves a HAT: it is measured against the hair too (a
     * hat is as wide as a head), only the hair stays in view, since a hat is
     * fitted over it. Anything else worn -- glasses, a back piece, a weapon --
     * has no reference on the body, so only the angle is worked out.
     */
    hairFitting(builder, root, group, bone, holder, slot) {
        const THREE = this.THREE;
        slot = slot || "hair";
        const measured = slot === "hair" || slot === "hat";
        const own = measured ? (builder.partObjects("hair") || []).slice() : [];
        let shown = slot !== "hair";
        const show = on => {
            shown = !!on;
            for (const o of own) o.traverse(x => { x.visible = shown; });
        };
        show(shown);

        const boxOf = objs => {
            const box = new THREE.Box3();
            const one = new THREE.Box3();
            for (const o of objs) {
                if (!o) continue;
                o.updateMatrixWorld(true);
                o.traverse(x => {
                    if (!(x.isMesh || x.isSkinnedMesh) || !x.geometry) return;
                    if (x.userData && (x.userData.ffOutline || x.userData.ffEditorMarker)) return;
                    if (!x.geometry.boundingBox) x.geometry.computeBoundingBox();
                    one.copy(x.geometry.boundingBox).applyMatrix4(x.matrixWorld);
                    box.union(one);
                });
            }
            return box;
        };

        const auto = fitter => {
            if (!fitter) return null;
            root.updateMatrixWorld(true);

            /*
             * The piece was baked in the frame every mesh in the game is
             * authored in, so it is turned back into that frame on THIS body:
             * bone . holder . fit has to come out as the model's own frame.
             *
             * Worked out on the matrices rather than the quaternions on purpose.
             * A body is drawn mirrored on X, so the bone's world matrix has a
             * negative determinant and asking it for a world QUATERNION gives
             * an answer with an axis flipped into the scale -- a rotation that
             * is not the rotation. bone-inverse times model cancels the two
             * mirrors against each other and leaves a turn that can be read.
             */
            const M = new THREE.Matrix4().copy(bone.matrixWorld).invert().multiply(group.matrixWorld);
            const turn = new THREE.Quaternion();
            M.decompose(new THREE.Vector3(), turn, new THREE.Vector3());
            const base = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
            const want = base.clone().invert().multiply(turn);
            const e = new THREE.Euler().setFromQuaternion(want, "XYZ");
            const deg = v => Math.round(v / DEG * 10) / 10;
            fitter.set("rot", 0, deg(e.x));
            fitter.set("rot", 1, deg(e.y));
            fitter.set("rot", 2, deg(e.z));

            const ref = boxOf(own);
            if (ref.isEmpty()) return { fit: fitter.get(), measured: false };

            root.updateMatrixWorld(true);
            let cur = boxOf([holder]);
            if (!cur.isEmpty()) {
                const c = cur.getSize(new THREE.Vector3()), w = ref.getSize(new THREE.Vector3());
                // width, not height: a head is a head, while hair runs from a
                // crop to a ponytail down the back
                const ratio = (c.x > 1e-6 && w.x > 1e-6) ? w.x / c.x
                    : (c.length() > 1e-6 ? w.length() / c.length() : 1);
                const now = fitter.get().scale;
                fitter.set("scale", 0, Math.max(0.01, Math.min(50, now * ratio)));
            }

            root.updateMatrixWorld(true);
            cur = boxOf([holder]);
            if (!cur.isEmpty()) {
                const boneInv = new THREE.Matrix4().copy(bone.matrixWorld).invert();
                const mid = cur.getCenter(new THREE.Vector3());
                const aim = ref.getCenter(new THREE.Vector3());
                // the crowns are lined up rather than the middles, so long hair
                // sits on the head instead of being pulled up by its own length
                const from = new THREE.Vector3(mid.x, cur.max.y, mid.z).applyMatrix4(boneInv);
                const to = new THREE.Vector3(aim.x, ref.max.y, aim.z).applyMatrix4(boneInv);
                const d = to.sub(from);
                const pos = fitter.get().pos;
                fitter.set("pos", 0, Math.round((pos[0] + d.x) * 1000) / 1000);
                fitter.set("pos", 1, Math.round((pos[1] + d.y) * 1000) / 1000);
                fitter.set("pos", 2, Math.round((pos[2] + d.z) * 1000) / 1000);
            }

            return { fit: fitter.get(), measured: true };
        };

        return {
            has: own.length > 0,
            show, shown: () => shown, auto,
            reference: () => own.slice(),
            group: () => group,
            headBone: () => bone
        };
    }

    fitterFor(holder, stored) {
        const THREE = this.THREE;
        if (!holder) return null;

        const base = {
            pos: holder.position.clone(),
            quat: holder.quaternion.clone(),
            scale: holder.scale.x || 1
        };
        const cur = {
            pos: (stored && stored.pos) ? stored.pos.slice(0, 3) : [0, 0, 0],
            rot: (stored && stored.rot) ? stored.rot.slice(0, 3) : [0, 0, 0],
            scale: (stored && stored.scale > 0) ? stored.scale : 1
        };

        const apply = () => {
            holder.position.set(base.pos.x + cur.pos[0],
                                base.pos.y + cur.pos[1],
                                base.pos.z + cur.pos[2]);
            holder.quaternion.copy(base.quat).multiply(new THREE.Quaternion().setFromEuler(
                new THREE.Euler(cur.rot[0] * DEG, cur.rot[1] * DEG, cur.rot[2] * DEG)));
            holder.scale.setScalar(base.scale * cur.scale);
        };
        apply();

        return {
            get: () => ({ pos: cur.pos.slice(), rot: cur.rot.slice(), scale: cur.scale }),
            set: (field, index, value) => {
                if (field === "scale") cur.scale = value > 0 ? value : 1;
                else cur[field][index] = value;
                apply();
            },
            reset: () => {
                cur.pos = [0, 0, 0];
                cur.rot = [0, 0, 0];
                cur.scale = 1;
                apply();
            },
            idle: () => cur.pos.every(v => !v) && cur.rot.every(v => !v) && cur.scale === 1
        };
    }

    /*
     * Where a ribbon would hang if the model said nothing.
     *
     * First choice is what the model itself carries: the Stag01 / Stag02 pair,
     * read into the held weapon's own space so it can be nudged from there.
     * Plenty of the models have no pair at all, and for those the blade's own
     * long axis is the honest guess -- the two ends of the geometry's box along
     * whichever axis it is longest on, which on a sword is tip and grip.
     */
    trailSeed(builder) {
        const THREE = this.THREE;
        const holder = (builder.partObjects("weapon") || [])[0];
        if (!holder) return null;
        const round = v => Math.round(v * 1000) / 1000;
        const local = node => {
            const at = holder.worldToLocal(node.getWorldPosition(new THREE.Vector3()));
            return [round(at.x), round(at.y), round(at.z)];
        };

        holder.updateWorldMatrix(true, true);

        // the blade's own box, in the space the points are kept in. It is what
        // the sliders are scaled to: the models are authored in wildly
        // different units, and a fixed reach is either useless on a big one or
        // unusable on a small one
        const box = new THREE.Box3();
        const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
        const put = new THREE.Matrix4();
        holder.traverse(o => {
            if (!o.isMesh || !o.geometry) return;
            if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
            box.union(o.geometry.boundingBox.clone().applyMatrix4(put.multiplyMatrices(inv, o.matrixWorld)));
        });

        const tags = builder.partNodes("weapon", "Stag");
        let pair = null;
        if (tags.length >= 2) {
            const num = n => parseInt(n.name.slice(-2), 10);
            tags.sort((a, b) => num(a) - num(b));
            pair = { tip: local(tags[0]), base: local(tags[1]) };
        } else if (box.isEmpty()) {
            pair = { tip: [0, 0.3, 0], base: [0, 0, 0] };
        } else {
            const size = box.getSize(new THREE.Vector3()).toArray();
            const mid = box.getCenter(new THREE.Vector3()).toArray();
            const axis = size[0] >= size[1] && size[0] >= size[2] ? 0 : (size[1] >= size[2] ? 1 : 2);
            const tip = mid.slice(), base = mid.slice();
            tip[axis] = box.max.toArray()[axis];
            base[axis] = box.min.toArray()[axis];
            pair = { tip: tip.map(round), base: base.map(round) };
        }

        let far = 0;
        for (const v of pair.tip.concat(pair.base)) far = Math.max(far, Math.abs(v));
        if (!box.isEmpty())
            for (const v of box.max.toArray().concat(box.min.toArray())) far = Math.max(far, Math.abs(v));
        pair.span = Math.min(TRAIL_REACH, Math.max(2, Math.ceil(far * 1.6 * 10) / 10));
        return pair;
    }

    /*
     * The ribbon a melee weapon drags, live on the mannequin.
     *
     * The game only draws it while a swing is playing; here it is kept on for
     * as long as the weapon is on the stage, because what is being judged is
     * the ribbon itself and a streak that shows up for half a second is not
     * something anyone can tune. It hangs off the same Stag01 / Stag02 nodes
     * the game uses, so what is drawn here is drawn by the game's own code with
     * the numbers being edited -- there is no second implementation to drift.
     *
     * The two points can also be placed by hand, for the models that carry no
     * pair (and the ones that carry it in the wrong place). Those are drawn as
     * two beads with a line between them, which is the strip's top edge: the
     * ribbon runs from the first bead to the second and trails off behind them.
     *
     * Changes are coalesced: a slider being dragged is a hundred changes and
     * each one rebuilds the strip. Dragging a POINT does not even do that --
     * the nodes the strip hangs off are moved where they stand.
     */
    trailFx(builder, saved) {
        const THREE = this.THREE;
        let cur = Object.assign({}, TRAIL_DEFAULTS, saved || {});
        let timer = 0;

        const seed = this.trailSeed(builder) || { tip: [0, 0.3, 0], base: [0, 0, 0], span: 2 };
        const holder = (builder.partObjects("weapon") || [])[0] || null;

        const engine = c => {
            const out = {
                on: c.on ? 1 : 0, color: c.color, bright: c.bright, width: c.width,
                len: c.len, arc: c.arc, blend: c.blend,
                tex: c.tex ? TRAIL_TEX_DIR + c.tex : ""
            };
            if (c.tip && c.base) { out.tip = c.tip.slice(); out.base = c.base.slice(); }
            return out;
        };
        const push = () => {
            timer = 0;
            builder.trailPreview = !!cur.on;
            builder.setTrail(engine(cur));
        };
        const later = () => { if (!timer) timer = setTimeout(push, 40); };

        const bead = new THREE.SphereGeometry(0.022, 10, 8);
        const beadMat = new THREE.MeshBasicMaterial({ color: 0xffd21a, depthTest: false,
                                                      transparent: true, opacity: 0.9 });
        const lineMat = new THREE.LineBasicMaterial({ color: 0xffd21a, depthTest: false,
                                                      transparent: true, opacity: 0.6 });
        let marks = null;

        const drawMarks = () => {
            if (!holder) return;
            if (!cur.tip || !cur.base) {
                if (marks) {
                    for (const o of marks.all) if (o.parent) o.parent.remove(o);
                    marks.line.geometry.dispose();
                    marks = null;
                }
                return;
            }
            if (!marks) {
                const one = () => {
                    const m = new THREE.Mesh(bead, beadMat);
                    m.renderOrder = 5000;
                    m.userData.ffEditorMarker = true;
                    holder.add(m);
                    return m;
                };
                const geo = new THREE.BufferGeometry();
                geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(6), 3));
                const line = new THREE.Line(geo, lineMat);
                line.renderOrder = 5000;
                line.frustumCulled = false;
                line.userData.ffEditorMarker = true;
                holder.add(line);
                marks = { top: one(), bottom: one(), line, all: [] };
                marks.all = [marks.top, marks.bottom, marks.line];
            }
            marks.top.position.fromArray(cur.tip);
            marks.bottom.position.fromArray(cur.base);
            const v = marks.line.geometry.attributes.position;
            v.array.set([cur.tip[0], cur.tip[1], cur.tip[2], cur.base[0], cur.base[1], cur.base[2]]);
            v.needsUpdate = true;
        };

        // the strip hangs off two nodes the engine made from these numbers, so a
        // point being dragged is those nodes moving, not the strip being rebuilt
        const nudge = () => {
            const held = builder._swordTrail;
            if (!held || !held.owned || !cur.tip || !cur.base) return false;
            held.owned[0].position.fromArray(cur.tip);
            held.owned[1].position.fromArray(cur.base);
            return true;
        };

        drawMarks();

        return {
            get: () => Object.assign({}, cur, {
                tip: cur.tip ? cur.tip.slice() : null,
                base: cur.base ? cur.base.slice() : null
            }),
            set: (field, value) => { cur[field] = value; later(); },
            placed: () => !!(cur.tip && cur.base),
            reach: () => seed.span,
            points: () => ({ tip: (cur.tip || seed.tip).slice(), base: (cur.base || seed.base).slice() }),
            place: on => {
                if (on) { cur.tip = seed.tip.slice(); cur.base = seed.base.slice(); }
                else { cur.tip = null; cur.base = null; }
                drawMarks();
                later();
            },
            setPoint: (which, axis, value) => {
                const held = which === "base" ? cur.base : cur.tip;
                if (!held) return;
                held[axis] = Math.max(-TRAIL_REACH, Math.min(TRAIL_REACH, value));
                drawMarks();
                if (!nudge()) later();
            },
            reset: () => {
                cur = Object.assign({}, TRAIL_DEFAULTS);
                drawMarks();
                later();
            },
            idle: () => Object.keys(TRAIL_DEFAULTS).every(k => cur[k] === TRAIL_DEFAULTS[k]),
            dispose: () => {
                if (timer) clearTimeout(timer);
                timer = 0;
                cur.tip = null;
                cur.base = null;
                drawMarks();
                bead.dispose();
                beadMat.dispose();
                lineMat.dispose();
            }
        };
    }

    tagRig(builder, root, meshName, stored) {
        const THREE = this.THREE;
        const FFE = this.E.FFEffects;
        const holder = (builder.partObjects("vehicle") || [])[0];
        if (!holder) return null;

        const fallback = TRAIL_FX[meshName] || TRAIL_FX_ANY;
        const round = v => Math.round(v * 1000) / 1000;

        const seed = [];
        if (stored && stored.length) {
            for (const t of stored) seed.push({ pos: (t.pos || [0, 0, 0]).slice(0, 3), fx: t.fx | 0 });
        } else {
            for (const node of builder.partNodes("vehicle", "tag0")) {
                const at = holder.worldToLocal(node.getWorldPosition(new THREE.Vector3()));
                seed.push({ pos: [round(at.x), round(at.y), round(at.z)], fx: 0 });
            }
        }

        const geo = new THREE.SphereGeometry(0.03, 10, 8);
        const mat = new THREE.MeshBasicMaterial({ color: 0xffd21a, depthTest: false,
                                                  transparent: true, opacity: 0.85 });
        const points = [];

        const burn = rec => {
            const want = rec.data.fx || fallback;
            if (rec.want === want) return;
            rec.want = want;
            if (rec.fx) { root.remove(rec.fx.group); try { rec.fx.dispose(); } catch (e) { } rec.fx = null; }
            FFE.load(EFFECT_BUNDLE, ES_PREFAB(want)).then(spec => {
                if (!spec || rec.gone || rec.want !== want) return;
                const fx = new FFE.FX(spec, 1);
                fx.setEmit(true);
                root.add(fx.group);
                rec.fx = fx;
            }).catch(() => { });
        };

        const put = data => {
            const marker = new THREE.Mesh(geo, mat);
            marker.renderOrder = 5000;
            marker.position.fromArray(data.pos);
            holder.add(marker);
            const rec = { data, marker, fx: null, want: -1, gone: false };
            points.push(rec);
            burn(rec);
            return rec;
        };
        for (const one of seed) put(one);

        const drop = rec => {
            rec.gone = true;
            if (rec.marker.parent) rec.marker.parent.remove(rec.marker);
            if (rec.fx) { root.remove(rec.fx.group); try { rec.fx.dispose(); } catch (e) { } rec.fx = null; }
        };

        const right = new THREE.Vector3();
        const at = new THREE.Vector3();

        return {
            fallback,
            count: () => points.length,
            get: () => points.map(p => ({ pos: p.data.pos.slice(), fx: p.data.fx | 0 })),
            set: (i, axis, value) => {
                const p = points[i];
                if (!p) return;
                p.data.pos[axis] = value;
                p.marker.position.fromArray(p.data.pos);
            },
            setFx: (i, id) => {
                const p = points[i];
                if (!p) return;
                p.data.fx = id > 0 ? id | 0 : 0;
                burn(p);
            },
            add: () => {
                if (points.length >= TAG_LIMIT) return false;
                const last = points[points.length - 1];
                put({ pos: last ? last.data.pos.slice() : [0, 0, 0], fx: last ? last.data.fx : 0 });
                return true;
            },
            remove: i => {
                const p = points[i];
                if (!p) return;
                drop(p);
                points.splice(i, 1);
            },
            frame: dt => {
                const cam = this.stage.camera;
                if (!cam) return;
                cam.updateMatrixWorld();
                right.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
                for (const p of points) {
                    if (!p.fx) continue;
                    p.marker.getWorldPosition(at);
                    root.worldToLocal(at);
                    p.fx.setTransform(at.x, at.y, at.z, 0);
                    p.fx.update(dt, right);
                }
            },
            dispose: () => {
                for (const p of points) drop(p);
                points.length = 0;
                geo.dispose();
                mat.dispose();
            }
        };
    }

    async buildItem(entry, opts) {
        const THREE = this.THREE;
        const gender = (opts && opts.gender) === 2 ? 2 : 1;
        const recipe = await api.dress(entry.type, entry.id, gender, (opts && opts.rigRef) || "");
        const item = recipe.item || {};
        const stored = item.fit || null;

        const worn = ITEM_PART[entry.type] || "";
        for (const p of recipe.parts || []) delete p.fit;

        const holder = new THREE.Group();
        const builder = new this.E.FFAvatar.Builder(holder);
        builder.forGui = true;
        builder.itemRim = true;
        if (item.melee && item.trail && item.trail.on !== false) builder.trailPreview = true;
        await builder.load(recipe);

        const prefix = ANI_PREFIX[recipe.aniStyle | 0] || "";
        const wornObjects = builder.partObjects(worn);
        const fitter = item.attached ? this.fitter(builder, worn, stored)
                     : item.skinned ? this.skinFitter(builder, worn, stored) : null;
        const anims = avatarClips(builder);
        const setBody = this.bodyToggle(builder, wornObjects);
        setBody(!!(opts && opts.showBody));

        let riding = entry.type === 10 ? (RIDE_POSE[item.equipType | 0] || "") : "";
        if (riding) {
            await builder.loadAnimations([riding]);
            if (builder.hasAnim(riding)) builder.playAnim(riding, { restart: true });
            else riding = "";
        }

        const tagRig = entry.type === 10
            ? this.tagRig(builder, holder, item.mesh || "", (item.tags || [])) : null;

        const trailer = item.melee ? this.trailFx(builder, item.trail) : null;

        return {
            objects: [holder],
            statsObjects: wornObjects,
            clips: anims.clips,
            common: anims.common,
            playing: riding || null,
            tagRig,
            tagTarget: tagRig ? { type: entry.type, id: entry.id, name: entry.name } : null,
            trailer,
            trailTarget: trailer
                ? { type: entry.type, id: entry.id, name: entry.name, stored: !!item.trailStored,
                    tags: builder.partNodes("weapon", "Stag").length } : null,
            setBody,
            fitter,
            fitTarget: { type: entry.type, id: entry.id, gender, name: entry.name, texture: item.texture || "",
                         skinned: !!item.skinned, mates: item.mates || [] },
            rigTarget: item.skinned
                ? { type: entry.type, id: entry.id, gender, name: entry.name,
                    saved: item.rig || null, drawn: !!item.rigDrawn,
                    mates: item.mates || [],
                    preview: (opts && opts.rigRef) || "" }
                : null,
            swapTarget: { kind: "item", type: entry.type, id: entry.id },
            swaps: recipe.swaps || null,
            onFrame: dt => { builder.updateAnim(dt); if (tagRig) tagRig.frame(dt); },
            dispose: () => { if (tagRig) tagRig.dispose(); if (trailer) trailer.dispose(); builder.clear(); },
            play: async name => {
                const want = prefix ? prefix + name : name;
                await builder.loadAnimations(want === name ? [name] : [want, name]);
                const clip = builder.hasAnim(want) ? want : (builder.hasAnim(name) ? name : null);
                if (clip) builder.playAnim(clip, { fade: 0.15, restart: true });
            },
            info: {
                title: entry.name,
                subtitle: entry.typeName + " . id " + entry.id,
                rows: [
                    ["Mesh", item.mesh || "-"],
                    ["Texture", item.tex || "-"],
                    ["Second texture", item.tex2 || "-"],
                    ["Source", item.custom ? "custom bundle" : "game bundle"],
                    ["Equip type", String(item.equipType)],
                    ["Worn by", gender === 2 ? "the female body" : "the male body"],
                    ["Rarity", RARITY[entry.rarity | 0] || "-"],
                    ["Required level", String(entry.level || 0)],
                    ["Drawn", item.drawn ? "yes" : "no mesh in the tabledata"],
                    ["Joint weights", !item.rigDrawn ? "as the bundle has them"
                        : (item.rigTried.match === "smooth"
                            ? "relaxed, " + item.rigTried.joints
                            : "borrowed from item " + item.rigTried.type + ":" + item.rigTried.id)]
                ]
            }
        };
    }

    chainMatrix(chain) {
        const THREE = this.THREE;
        const out = new THREE.Matrix4();
        if (!chain) return out;
        const node = new THREE.Matrix4();
        const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        for (const c of chain) {
            p.set(c.p[0], c.p[1], c.p[2]);
            q.set(c.q[0], c.q[1], c.q[2], c.q[3]);
            s.set(c.s[0], c.s[1], c.s[2]);
            node.compose(p, q, s);
            out.multiply(node);
        }
        return out;
    }

    // A prop's materials come out of the engine's prototype cache and are
    // SHARED with every other prop built from the same bundle material, so a
    // preview swap is put back when the preview goes away rather than left on
    // the cached material for the next model to inherit.
    swapPreview(objects, swaps) {
        const OC = this.E.FFMap.OverlayCustom;
        if (!swaps) return { dispose: () => {} };
        const jobs = objects.map(o => OC.applyTexSwaps("/game/", o, swaps));
        const undo = () => { for (const o of objects) OC.restoreTexSwaps(o); };
        // a swap still loading when the preview closes would land on the shared
        // material after the restore, so put it back once more when it settles
        return { dispose: () => { undo(); Promise.all(jobs).then(undo); } };
    }

    async buildProp(entry) {
        const THREE = this.THREE;
        const res = await this.E.FFMap.OverlaySpawn.prefabParts(entry.asset, {});
        if (!res || !res.parts.length) return null;
        const objects = [];
        const bundles = [];
        for (const part of res.parts) {
            const m = new THREE.Mesh(part.geo, part.mat);
            m.name = part.mesh || part.path || res.name;
            m.matrixAutoUpdate = false;
            m.matrix.copy(this.chainMatrix(part.chain));
            objects.push(m);
            if (part.bundle && bundles.indexOf(part.bundle) < 0) bundles.push(part.bundle);
        }
        const table = await this.modelProps();
        const props = table[entry.asset] || {};
        const preview = this.swapPreview(objects, props.swaps || null);
        return {
            objects,
            swapTarget: { kind: "model", name: entry.asset },
            swaps: props.swaps || null,
            dispose: () => preview.dispose(),
            info: {
                title: entry.label,
                subtitle: entry.asset,
                rows: [
                    ["Prefab", res.name || entry.label],
                    ["Area", entry.area || "-"],
                    ["Bundle", bundles.join(", ") || "-"],
                    ["Asset path", entry.asset]
                ]
            }
        };
    }

    async buildFx(entry) {
        const FFE = this.E.FFEffects;
        const spec = await FFE.load(EFFECT_BUNDLE, entry.asset).catch(() => null);
        if (!spec) return await this.buildProp(entry);
        const fx = new FFE.FX(spec, 1);
        fx.setTransform(0, 0, 0, 0);
        fx.setEmit(true);
        const right = new this.THREE.Vector3(1, 0, 0);
        const cam = this.stage.camera;
        for (let i = 0; i < 20; i++) fx.update(1 / 30, right);
        return {
            objects: [fx.group],
            onFrame: dt => {
                cam.updateMatrixWorld();
                right.setFromMatrixColumn(cam.matrixWorld, 0).normalize();
                fx.update(dt, right);
            },
            dispose: () => { try { fx.dispose(); } catch (e) { } },
            replay: () => {
                fx.setEmit(false);
                fx.setEmit(true);
                if (fx.reseed) fx.reseed();
            },
            info: {
                title: entry.label,
                subtitle: entry.asset,
                rows: [
                    ["Effect", entry.label],
                    ["Bundle", EFFECT_BUNDLE],
                    ["Asset path", entry.asset]
                ]
            }
        };
    }

    async npcProps() {
        if (this.npcPropP) return this.npcPropP;
        this.npcPropP = api.npcProps().then(d => d.props || { type: {}, mesh: {} })
            .catch(() => ({ type: {}, mesh: {} }));
        return this.npcPropP;
    }

    async modelProps() {
        if (this.modelPropP) return this.modelPropP;
        this.modelPropP = api.modelProps().then(d => d.props || {}).catch(() => ({}));
        return this.modelPropP;
    }

    forgetProps() { this.npcPropP = null; this.modelPropP = null; }

    // What the editor draws an NPC with: the type's own properties over the
    // mesh's, exactly the way the game resolves them.
    npcPropsFor(table, type, mesh) {
        const byMesh = (table && table.mesh[String(mesh)]) || null;
        const byType = (table && table.type[String(type)]) || null;
        if (!byMesh && !byType) return {};
        const out = Object.assign({}, byMesh || {}, byType || {});
        // both kinds of swap merge across the scopes rather than replacing, so
        // a type can change one material without losing what the mesh said
        if (byMesh?.swaps || byType?.swaps)
            out.swaps = Object.assign({}, byMesh?.swaps || {}, byType?.swaps || {});
        if (byMesh?.shaders || byType?.shaders)
            out.shaders = Object.assign({}, byMesh?.shaders || {}, byType?.shaders || {});
        return out;
    }

    async buildNpc(entry, opts) {
        const THREE = this.THREE;
        const holder = new THREE.Group();
        const model = new this.E.FFNpc.Model(holder);
        const type = (opts && opts.type > 0) ? opts.type : 0;
        const table = await this.npcProps();
        const props = this.npcPropsFor(table, type, entry.mesh);
        const base = (opts && opts.scale > 0) ? opts.scale : (entry.scale > 0 ? entry.scale : 1);
        const scale = props.scale > 0 ? props.scale : base;
        const ok = await model.load({
            mesh: { mMesh: entry.mMesh, mTex: entry.mTex || "null", mTex2: entry.mTex2 || "null", custom: entry.custom | 0 },
            scale: scale,
            swaps: props.swaps || null,
            shaders: props.shaders || null,
            walkAni: 1,
            runAni: 1,
            invisible: false,
            forGui: true,
            bodySize: 0
        });
        if (!ok) { model.clear(); return null; }

        const clips = [];
        for (const name of this.E.FFNpc.CLIPS) if (model.hasAnim(name)) clips.push(name);
        if (clips.length) model.playAnim(clips[0], { fade: 0 });

        const target = type > 0
            ? { scope: "type", id: type, what: (opts && opts.title) || entry.label }
            : { scope: "mesh", id: entry.mesh, what: entry.label };

        return {
            objects: [holder],
            model,
            clips,
            playing: clips.length ? clips[0] : null,
            npcTarget: Object.assign({ base: base, scale: scale }, target),
            swapTarget: { kind: "npc", scope: target.scope, id: target.id },
            swaps: props.swaps || null,
            // only a character can be given another shader: the prop shaders
            // have no skinning, and prop materials are shared between models
            shaderTarget: { kind: "npc", scope: target.scope, id: target.id },
            shaders: props.shaders || null,
            setScale: s => { if (model.group) model.group.scale.set(-s, s, s); },
            onFrame: dt => model.updateAnim(dt),
            dispose: () => model.clear(),
            play: (name) => { if (model.hasAnim(name)) model.playAnim(name, { fade: 0.15, restart: true }); },
            info: {
                title: (opts && opts.title) || entry.label,
                subtitle: entry.mMesh,
                rows: (opts && opts.role ? [["Role", opts.role]] : []).concat([
                    ["Mesh", entry.mMesh],
                    ["Texture", entry.mTex || "-"],
                    ["Second texture", entry.mTex2 || "-"],
                    ["Source", entry.custom ? "custom bundle" : "game bundle"],
                    ["Mesh row", String(entry.mesh)],
                    ["Used by", entry.uses + " NPC type" + (entry.uses === 1 ? "" : "s")],
                    ["Scale", String(scale)]
                ])
            }
        };
    }

    // A single NPC may have been pointed at a shared look other than the one
    // its table row names, so the number that comes back with the recipe is the
    // one being drawn -- and the one an edit here belongs to.
    async buildHnpc(entry, opts) {
        const asked = entry.kind === "npctype" ? entry.hnpcNum : entry.num;
        const type = entry.kind === "npctype" ? (entry.type | 0) : 0;
        const recipe = await api.hnpc(asked, type);
        const num = (recipe.panel && recipe.panel.num !== undefined) ? recipe.panel.num : asked;
        return this.buildHnpcFrom(recipe, entry, opts, num, type);
    }

    // Drawn from a recipe rather than fetched, so a look being tried out in the
    // editor is put together exactly the way the kept one is.
    async buildHnpcFrom(recipe, entry, opts, num, type) {
        const THREE = this.THREE;
        const holder = new THREE.Group();
        const builder = new this.E.FFAvatar.Builder(holder);
        builder.forGui = true;
        builder.itemRim = true;
        await builder.load(recipe);

        const swap = recipe.standAnims || {};
        const clipFor = name => swap[name] || name;
        const stand = clipFor("stand1");
        const anims = avatarClips(builder);
        await builder.loadAnimations(stand === "stand1" ? ["stand1"] : [stand, "stand1"]);
        const first = builder.hasAnim(stand) ? stand : "stand1";
        if (builder.hasAnim(first)) builder.playAnim(first);

        const look = recipe.look || {};
        const worn = [];
        for (const k of ["hat", "glass", "back", "weapon", "weaponL"]) if (look[k]) worn.push(look[k]);

        return {
            objects: [holder],
            clips: anims.clips,
            common: anims.common,
            playing: first,
            hnpcTarget: {
                num,
                scope: type > 0 ? "type" : "hnpc",
                id: type > 0 ? type : num,
                what: (opts && opts.title) || entry.label,
                panel: recipe.panel || null,
                entry
            },
            recipe,
            // a colour is the one thing that can be changed without building the
            // character again, and it is the change made most often
            setColors: colors => builder.setColors(colors),
            onFrame: dt => builder.updateAnim(dt),
            dispose: () => builder.clear(),
            play: async name => {
                const want = clipFor(name);
                await builder.loadAnimations(want === name ? [name] : [want, name]);
                const clip = builder.hasAnim(want) ? want : (builder.hasAnim(name) ? name : null);
                if (clip) builder.playAnim(clip, { fade: 0.15, restart: true });
            },
            info: {
                title: (opts && opts.title) || entry.label,
                subtitle: (entry.own ? "a look of ours, number " : "human NPC, look ") + num,
                rows: [
                    ["Look", entry.own ? "made here, no row in the tabledata" : "from the tabledata"],
                    ["Body", look.gender === 2 ? "female" : "male"],
                    ["Face", look.face],
                    ["Hair", look.hair],
                    ["Shirt", look.shirt],
                    ["Pants", look.pants],
                    ["Shoes", look.shoes],
                    ["Worn", worn.join(", ") || "nothing else"],
                    ["Stand clips", Object.keys(swap).length ? Object.values(swap).join(", ") : "the default set"],
                    ["Used by", (entry.uses || 0) + " NPC type" + (entry.uses === 1 ? "" : "s")]
                ]
            }
        };
    }

    // A dropped .fbx, drawn as it came out of the file: its own materials, its
    // own transforms, nothing resolved against the game.
    //
    // Its clips are played by a mixer of its own: the ones the file carries and,
    // after them, the ones from the other dropped files that fit its skeleton
    // (an animation exported per file names the same bones, so it binds by
    // name). The file's own first clip starts at once; a model with no clip of
    // its own stands as the file posed it until one is picked.
    buildViewed(entry) {
        if (!entry.object) return null;
        const THREE = this.THREE;
        const obj = entry.object;

        const own = (entry.record && entry.record.clips) || [];
        const borrowed = [];
        for (const rec of entry.library || []) {
            if (rec === entry.record) continue;
            for (const c of rec.clips) if (clipFits(THREE, c, obj)) borrowed.push(c);
        }
        const names = [];
        const byName = new Map();
        for (const c of own.concat(borrowed)) {
            let n = c.name, k = 2;
            while (byName.has(n)) n = c.name + " (" + k++ + ")";
            byName.set(n, c);
            names.push(n);
        }

        let mixer = null, action = null;
        const play = name => {
            const clip = byName.get(name);
            if (!clip) return;
            if (!mixer) mixer = new THREE.AnimationMixer(obj);
            if (action) action.fadeOut(0.15);
            action = mixer.clipAction(clip).reset().fadeIn(0.15).play();
        };
        const first = own.length ? names[0] : null;
        if (first) play(first);

        return {
            objects: [obj],
            clips: names,
            common: names.length,
            playing: first,
            viewMats: true,
            onFrame: dt => { if (mixer) mixer.update(dt); },
            play,
            dispose: () => { if (mixer) { mixer.stopAllAction(); mixer.uncacheRoot(obj); } },
            info: {
                title: entry.label,
                subtitle: "dropped file, not saved",
                rows: [
                    ["File", entry.file],
                    ["Size", Math.max(1, Math.round((entry.bytes || 0) / 1024)) + " KB"],
                    ["Texture", entry.texture
                        ? entry.texture + (entry.fromShelf ? " (found on the texture shelf)" : "")
                        : "none dropped with it, and nothing on the shelf goes by that name"],
                    ["Animation", own.length
                        ? own.length + " clip" + (own.length === 1 ? "" : "s") + " in the file"
                          + (borrowed.length ? ", " + borrowed.length + " more from the other dropped files" : "")
                        : borrowed.length
                            ? "none in the file, " + borrowed.length + " from the other dropped files fit its bones"
                            : "none"],
                    ["Kept", "in this browser tab only"]
                ]
            }
        };
    }

    /*
     * A piece that has been bound to the body's own skeleton is drawn the way
     * the GAME draws it: it goes into the recipe as an overlay part and the
     * builder takes it from there, so what is on screen is what a player will
     * see, animations included.
     *
     * It can still be nudged. A bound piece has no holder to move, but the fit
     * is not gone -- it lives on as the bind matrix, and a bind matrix is a
     * transform like any other. So a holder is put back on the head bone, out
     * of sight, the same seven numbers drive it, and every change is pushed
     * into the bound meshes as a new bind. The WEIGHTS are untouched by that:
     * they say which bones a vertex hangs off, not where it is, which is why a
     * nudge needs no rebinding and a big move deserves one.
     */
    async buildCustomBound(entry, opts, meta, gender) {
        const THREE = this.THREE;
        const g = gender === 2 ? "f" : "m";
        const rigSpec = (meta.rig || {})[g] || {};
        const recipe = await api.dress(0, 0, gender, null, (opts && opts.refHair) || 0);

        // the body keeps its own hair, hidden, as the yardstick to compare
        // against; the lifted piece rides under a label of its own so the two
        // are never mistaken for each other
        recipe.parts = (recipe.parts || []).slice();
        recipe.parts.push({
            kind: "attach", bone: "helmet01", label: "hairfit", tint: "hair",
            mesh: { overlay: entry.name, gender }
        });

        const root = new THREE.Group();
        const builder = new this.E.FFAvatar.Builder(root);
        builder.forGui = true;
        builder.itemRim = true;
        // The game turns a long bound hair into cloth: a plain mesh the
        // simulation rewrites every frame, with no bind matrix and no skin
        // attributes of its own. This window edits the RIG -- it pushes bind
        // matrices for a nudge and reads skin weights for a tune -- so the
        // piece is drawn here as the skinned mesh those operate on.
        const Builder = this.E.FFAvatar.Builder;
        const simWas = Builder.hairSim;
        Builder.hairSim = false;
        try { await builder.load(recipe); }
        finally { Builder.hairSim = simWas; }

        // only what is skinned to the rig can be nudged and weighted; anything
        // else that came out of the builder is drawn but left alone
        const worn = (builder.partObjects("hairfit") || []).filter(m => m.isSkinnedMesh && m.bindMatrix);
        const own = (builder.partObjects("hair") || []).slice();
        const group = builder.group || root;

        let shown = false;
        const showOwn = on => {
            shown = !!on;
            for (const o of own) o.traverse(x => { x.visible = shown; });
        };
        showOwn(false);

        let fitter = null;
        const bone = builder.rig ? (builder.rig.byName["Bip01 helmet01"] || builder.rig.byName["helmet01"]) : null;
        let holder = null;
        if (bone && worn.length) {
            const stored = new THREE.Matrix4();
            if (Array.isArray(rigSpec.bind) && rigSpec.bind.length === 16) stored.fromArray(rigSpec.bind);
            const back = stored.clone().invert();
            const locals = worn.map(m => back.clone().multiply(m.bindMatrix));

            bone.scale.set(1, 1, 1);
            bone.updateMatrixWorld(true);
            holder = new THREE.Object3D();
            holder.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
            bone.add(holder);

            const now = new THREE.Matrix4();
            const push = () => {
                root.updateMatrixWorld(true);
                now.copy(holder.matrixWorld).premultiply(new THREE.Matrix4().copy(group.matrixWorld).invert());
                for (let i = 0; i < worn.length; i++) {
                    const bind = now.clone().multiply(locals[i]);
                    worn[i].bindMatrix.copy(bind);
                    // the outline hull is a skinned child with a bind of its own
                    worn[i].traverse(x => { if (x !== worn[i] && x.isSkinnedMesh) x.bindMatrix.copy(bind); });
                }
            };

            const base = this.fitterFor(holder, rigSpec.fit || null);
            push();
            fitter = {
                get: () => base.get(),
                set: (f, i, v) => { base.set(f, i, v); push(); },
                reset: () => { base.reset(); push(); },
                idle: () => base.idle(),
                bindMatrix: () => now.toArray()
            };
        }

        const anims = avatarClips(builder);
        const bodyToggle = this.bodyToggle(builder, worn);
        const setBody = on => { bodyToggle(on); showOwn(shown); };
        setBody(!!(opts && opts.showBody));

        return {
            objects: [root],
            statsObjects: worn.length ? worn : [root],
            custom: entry.name,
            bound: true,
            builder,
            holder,
            parts: worn,
            fitter,
            hair: {
                has: own.length > 0,
                show: showOwn,
                shown: () => shown,
                auto: null,
                reference: () => own.slice(),
                group: () => group,
                headBone: () => bone
            },
            clips: anims.clips,
            common: anims.common,
            setBody,
            onFrame: dt => builder.updateAnim(dt),
            dispose: () => builder.clear(),
            play: async name => {
                await builder.loadAnimations([name]);
                if (builder.hasAnim(name)) builder.playAnim(name, { fade: 0.15, restart: true });
            },
            info: {
                title: entry.name,
                subtitle: "custom model, bound to the body's rig",
                rows: [
                    ["Worn as", "hair, skinned to the skeleton"],
                    ["Bones", String((rigSpec.bones || []).length)],
                    ["Copied from", rigSpec.from ? "hair style " + rigSpec.from : "the body's own hair"],
                    ["Body", gender === 2 ? "female" : "male"],
                    ["Drawn by", "the game's own builder"]
                ]
            }
        };
    }

    async buildCustomOnBody(entry, opts) {
        const THREE = this.THREE;
        const gender = (opts && opts.gender) === 2 ? 2 : 1;
        const p = this.custom.props[entry.name] || {};
        const meta = p.meta || {};
        const slot = CUSTOM_SLOTS[meta.slot] ? meta.slot : "hat";
        if (slot === "hair" && meta.rig && meta.rig[gender === 2 ? "f" : "m"])
            return this.buildCustomBound(entry, opts, meta, gender);
        const objects = await this.custom.previewObjects(entry.name);
        if (!objects.length) return null;

        const recipe = await api.dress(0, 0, gender, null, (opts && opts.refHair) || 0);

        // hair that takes the player's colour is SHOWN taking it, in the colour
        // the mannequin's own hair is wearing. The material is cloned for the
        // preview: what is stored stays the colour it was lifted with, and the
        // game paints it from the player's own style.
        if (slot === "hair" && recipe.colors && recipe.colors.hair) {
            const c = recipe.colors.hair;
            for (const o of objects) {
                if (!o.material || !o.material.clone) continue;
                const m = o.material.clone();
                if (m.color && m.color.setRGB) m.color.setRGB(c[0], c[1], c[2]);
                if (m.uniforms && m.uniforms.ffHairRoot) m.uniforms.ffHairRoot.value.setRGB(c[0], c[1], c[2]);
                // the same reading the game gives it: brightness alone, lifted
                // so the colour is the colour and not the texture's own
                if (m.uniforms && m.uniforms.ffTintLift) {
                    m.uniforms.ffTintLift.value = meta.tintLift > 0 ? meta.tintLift : 1;
                    if (!m.defines) m.defines = {};
                    m.defines.FF_TINTGREY = "";
                    m.needsUpdate = true;
                }
                o.material = m;
            }
        }

        const root = new THREE.Group();
        const builder = new this.E.FFAvatar.Builder(root);
        builder.forGui = true;
        builder.itemRim = true;
        await builder.load(recipe);

        const boneName = CUSTOM_SLOTS[slot].bone;
        const bone = builder.rig.byName["Bip01 " + boneName] || builder.rig.byName[boneName];
        if (!bone) { builder.clear(); return null; }
        bone.scale.set(1, 1, 1);
        bone.updateMatrixWorld(true);

        const holder = new THREE.Group();
        holder.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
        bone.add(holder);
        for (const o of objects) holder.add(o);

        const stored = gender === 2 ? meta.fitF : meta.fitM;
        const fitter = this.fitterFor(holder, stored || null);
        const hair = this.hairFitting(builder, root, builder.group || root, bone, holder, slot);
        // a lifted piece arrives in the frame it was cut in and is turned to
        // the body on first sight; a dropped FBX keeps the pose it was dropped in
        if (hair && !stored && (slot === "hair" || meta.accessoryFrom)) hair.auto(fitter);
        const anims = avatarClips(builder);
        const bodyToggle = this.bodyToggle(builder, [holder]);
        // the reference hair belongs to the body's meshes, so its own state has
        // to be put back every time the body is shown again
        const setBody = on => { bodyToggle(on); if (hair) hair.show(hair.shown()); };
        setBody(!!(opts && opts.showBody));

        // a custom weapon is held the way the style says, so the clips are the
        // ones that style uses -- there is no equip type to read it off
        const prefix = ANI_PREFIX[meta.aniStyle | 0] || "";

        return {
            objects: [root],
            statsObjects: [holder],
            custom: entry.name,
            clips: anims.clips,
            common: anims.common,
            setBody,
            fitter,
            hair,
            holder,
            parts: objects,
            builder,
            fitTarget: { custom: entry.name, gender, name: entry.name, slot },
            onFrame: dt => builder.updateAnim(dt),
            dispose: () => { holder.clear(); builder.clear(); },
            play: async name => {
                const want = prefix ? prefix + name : name;
                await builder.loadAnimations(want === name ? [name] : [want, name]);
                const clip = builder.hasAnim(want) ? want : (builder.hasAnim(name) ? name : null);
                if (clip) builder.playAnim(clip, { fade: 0.15, restart: true });
            },
            info: {
                title: entry.name,
                subtitle: "custom model, worn as " + CUSTOM_SLOTS[slot].label,
                rows: [
                    ["Worn on", CUSTOM_SLOTS[slot].label + " (" + boneName + ")"],
                    ["Held as", slot === "weapon" ? (ANI_STYLE_LABEL[meta.aniStyle | 0] || "the default weapon") : "-"],
                    ["Body", gender === 2 ? "female" : "male"],
                    ["Parts", String(objects.length)],
                    ["Materials", String((meta.materials || []).length)],
                    ["Import scale", String(meta.scale || 1)],
                ]
            }
        };
    }

    async buildCustom(entry, opts) {
        const p0 = this.custom.props[entry.name] || {};
        if ((p0.meta || {}).kind === "item") {
            const worn = await this.buildCustomOnBody(entry, opts);
            if (worn) return worn;
        }
        const objects = await this.custom.previewObjects(entry.name);
        if (!objects.length) return null;
        const p = this.custom.props[entry.name] || {};
        const meta = p.meta || {};
        return {
            objects,
            custom: entry.name,
            info: {
                title: entry.name,
                subtitle: "custom model",
                rows: [
                    ["Parts", String(objects.length)],
                    ["Materials", String((meta.materials || []).length)],
                    ["Import scale", String(meta.scale || 1)],
                    ["Stored as", "overlays/custom/props/" + entry.name + ".mesh.json"]
                ]
            }
        };
    }

    build(entry, opts) {
        if (!entry) return Promise.resolve(null);
        if (entry.kind === "prop") return this.buildProp(entry);
        if (entry.kind === "fx") return this.buildFx(entry);
        if (entry.kind === "npc") return this.buildNpc(entry, opts);
        if (entry.kind === "hnpc") return this.buildHnpc(entry, opts);
        if (entry.kind === "npctype") {
            if (entry.hnpc) return this.buildHnpc(entry, { title: entry.name || entry.label });
            if (!entry.model) return Promise.resolve(null);
            return this.buildNpc(entry.model, { scale: entry.scale, title: entry.name || entry.label, role: entry.role === "mob" ? "mob (team 2)" : "NPC" });
        }
        if (entry.kind === "custom") return this.buildCustom(entry, opts);
        if (entry.kind === "item") return this.buildItem(entry, opts);
        if (entry.kind === "view") return Promise.resolve(this.buildViewed(entry));
        return Promise.resolve(null);
    }
}
