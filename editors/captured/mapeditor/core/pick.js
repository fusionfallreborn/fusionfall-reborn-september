const PROP_KINDS = { prop: 1, nifprop: 1, animprop: 1, padprop: 1, ringprop: 1, platprop: 1, launchprop: 1 };

function propAtFace(ranges, faceIndex) {
    const pos = faceIndex * 3;
    let lo = 0, hi = ranges.length - 1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const r = ranges[mid];
        if (pos < r.first) hi = mid - 1;
        else if (pos >= r.first + r.count) lo = mid + 1;
        else return r;
    }
    return null;
}

export class Picker {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.hoverId = null;
        this.hoverKey = null;
    }

    targets(opts) {
        const core = this.core;
        const map = core.map;
        const out = [];
        if (!opts.all && opts.editable) {
            for (const p in core.sessions) {
                const st = core.sessions[p].st;
                if (st && st.group) out.push(st.group);
            }
            if (!out.length && core.st && core.st.group) out.push(core.st.group);
            return out;
        }
        for (let i = 0; i < map.dongs.length; i++) {
            const st = map.dongs[i];
            if (!st.group) continue;
            if (!opts.all && st !== core.st) continue;
            out.push(st.group);
        }
        return out;
    }

    cast(e, opts) {
        opts = opts || {};
        const ray = this.core.rayAt(e.clientX, e.clientY);
        const THREE = this.THREE;
        const targets = this.targets(opts);
        if (opts.extra) for (const x of opts.extra) targets.push(x);
        if (!targets.length) return null;
        const saved = [];
        for (const t of targets)
            t.traverse(o => {
                const m = o.material;
                if (!m) return;
                const list = Array.isArray(m) ? m : [m];
                for (const k of list)
                    if (k.side === THREE.FrontSide) { saved.push(k); k.side = THREE.DoubleSide; }
            });
        let hits;
        try { hits = ray.intersectObjects(targets, true); }
        finally { for (const s of saved) s.side = THREE.FrontSide; }
        for (const h of hits) {
            const o = h.object;
            if (!o.visible) continue;
            if (o.isPoints || o.isSprite || o.isLine) continue;
            const kind = o.userData.ffKind || "";
            if (o.userData.ffEditor) { if (opts.editor) return this.pack(h, ray); continue; }
            if (opts.terrainOnly && kind !== "terrain") continue;
            if (opts.propsOnly && !PROP_KINDS[kind]) continue;
            if (opts.skipNpcBox && o.userData.ffNpcBox) continue;
            return this.pack(h, ray);
        }
        return null;
    }

    pack(h, ray) {
        return { obj: h.object, faceIndex: h.faceIndex, instanceId: h.instanceId,
                 point: { x: -h.point.x, y: h.point.y, z: h.point.z }, distance: h.distance, ray: ray };
    }

    describe(h) {
        if (!h) return null;
        const o = h.obj;
        const kind = o.userData.ffKind || "";
        if (kind === "terrain") return { kind: "terrain", obj: o, rec: o.userData.ffTerrain, point: h.point };
        if (o.userData.ffEditor) return { kind: "editor", obj: o, tag: o.userData.ffEditor, point: h.point, instanceId: h.instanceId };
        if (kind === "prop") {
            const ranges = o.geometry.userData.ffProps;
            const r = ranges ? propAtFace(ranges, h.faceIndex) : null;
            if (!r) return null;
            const wrap = o.userData.ffWrap || r.info.wrap || "";
            return { kind: "prop", obj: o, wrap: wrap, path: o.userData.ffCloneOf ? wrap : (r.info.path || wrap),
                     info: r.info, point: h.point, dong: this.core.dongOf(o), own: o.parent === this.core.st.group };
        }
        if (kind === "nifprop" || kind === "animprop" || kind === "padprop" || kind === "ringprop" || kind === "platprop" || kind === "launchprop") {
            const ids = o.userData.ffIds;
            const id = ids ? ids[h.instanceId | 0] : "";
            if (!id) return { kind: "fixed", obj: o, name: o.userData.ffName || "", point: h.point, instanceId: h.instanceId };
            return { kind: "prop", obj: o, wrap: id, path: id, info: null, point: h.point, instanceId: h.instanceId,
                     dong: this.core.dongOf(o), own: o.parent === this.core.st.group };
        }
        return null;
    }

    click(e) {
        const core = this.core;
        if (core.regions.panelOpen && core.regions.pick(e)) return;
        if (core.water.panelOpen && core.water.pick(e)) return;
        if (core.npcs.active && core.npcs.pick(e)) return;
        if (core.fxBoxes && core.fxBoxes.pick(e)) return;
        const h = this.cast(e, { propsOnly: true, skipNpcBox: true, all: true });
        const d = this.describe(h);
        if (!d || d.kind !== "prop") {
            if (!core.ctrl) core.edit.clearSelection();
            return;
        }
        const id = core.shift ? d.path : d.wrap;
        if (d.dong && d.dong !== core.prefix) {
            const sess = core.sessionFor(d.dong);
            if (sess) { core.activate(sess); core.edit.select([id]); }
            else core.editAt(d.dong, [id]).catch(err => core.emit("onStatus", "could not open " + d.dong + ": " + err.message));
            return;
        }
        if (core.ctrl) core.edit.toggleSelect(id);
        else core.edit.select([id]);
    }

    hover(e) {
        const h = this.cast(e, { propsOnly: true, skipNpcBox: true, editable: true });
        const d = this.describe(h);
        const id = d && d.kind === "prop" ? (this.core.shift ? d.path : d.wrap) : null;
        const dong = id && d.dong && d.dong !== this.core.prefix ? d.dong : null;
        const key = id ? (dong || "") + id : null;
        if (key !== this.hoverKey) {
            this.hoverKey = key;
            this.hoverId = dong ? null : id;
            this.core.emit("onHover", id ? { id: id, name: (d.info ? d.info.name : d.wrap) + (dong ? " [" + dong + "]" : ""), dong: dong } : null);
        }
        return id;
    }

    terrainMeshes() {
        const out = [];
        for (const st of this.core.map.dongs) {
            if (!st.group) continue;
            if (!st._edTerrainMeshes || st._edTerrainGroup !== st.group) {
                st._edTerrainMeshes = [];
                st._edTerrainGroup = st.group;
                st.group.traverse(o => { if (o.isMesh && o.userData.ffKind === "terrain" && !o.userData.ffFarHide) st._edTerrainMeshes.push(o); });
            }
            for (const m of st._edTerrainMeshes) if (m.visible) out.push(m);
        }
        return out;
    }

    quickGround(e) {
        const list = this.terrainMeshes();
        if (!list.length) return null;
        const ray = this.core.rayAt(e.clientX, e.clientY);
        const hits = ray.intersectObjects(list, false);
        return hits.length ? { x: -hits[0].point.x, y: hits[0].point.y, z: hits[0].point.z } : null;
    }

    groundPoint(e) {
        const h = this.cast(e, { all: true });
        return h ? h.point : null;
    }

    terrainPoint(e) {
        const h = this.cast(e, { all: true, terrainOnly: true });
        return h ? { point: h.point, rec: h.obj.userData.ffTerrain } : null;
    }
}

export { propAtFace };
