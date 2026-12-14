function sig(ids) { return ids.slice().sort().join("|"); }

export class Palette {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.catalogList = null;
        this.ghost = null;
        this.dragItem = null;
        this.fxHandles = {};
        this.thumbs = {};
    }

    dongList() {
        const ed = this.core.edit;
        const out = [];
        const seen = {};
        for (const n of this.core.graph.list) {
            if (n.depth !== 2 || n.removed) continue;
            const meshes = ed.meshesOf(n.path);
            if (!meshes.length) continue;
            const parts = [];
            let count = 0;
            for (const m of meshes) {
                const ranges = m.geometry.userData.ffProps || [];
                for (const r of ranges) if (r.info.wrap === n.path) { parts.push(r.info.mesh || r.info.name); count++; }
            }
            const s = sig(parts);
            if (seen[s]) { seen[s].count++; continue; }
            const base = (parts[0] || "").replace(/:\d+$/, "");
            const rec = { id: n.path, label: base + (count > 1 ? " (" + count + ")" : ""), count: 1, fx: false };
            seen[s] = rec;
            out.push(rec);
        }
        out.sort((a, b) => a.label.localeCompare(b.label));
        return out;
    }

    async catalog() {
        if (this.catalogList) return this.catalogList;
        const list = await this.core.E.FFMap.OverlayAssets.catalog("/game/");
        const fxRe = /^(prefabs|effects?)$/i;
        this.catalogList = list.map(e => ({ id: "asset:" + e.name, asset: e.name, label: e.label, area: e.area,
                                             fx: fxRe.test(e.area) || /^(epe|es\[|ps\[)/i.test(e.label) || /effectscripts/i.test(e.name) }));
        return this.catalogList;
    }

    beginDrag(item) { this.dragItem = item; }

    dragOver(e) {
        if (!this.dragItem) return;
        const now = performance.now();
        if (now - (this._ghostT || 0) < 40) return;
        this._ghostT = now;
        const p = this.core.picker.quickGround(e);
        if (!p) return;
        this.showGhost(p);
    }

    dragLeave() { this.hideGhost(); }

    showGhost(p) {
        const THREE = this.THREE;
        if (!this.ghost) {
            this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.5, 1.5),
                new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.4, depthTest: false, fog: false }));
            this.ghost.userData.ffEditor = { ghost: true };
            this.ghost.renderOrder = 9990;
            this.core.edGroup.add(this.ghost);
        }
        this.ghost.position.set(p.x, p.y + 0.75, p.z);
        this.ghost.visible = true;
    }

    hideGhost() { if (this.ghost) this.ghost.visible = false; }

    drop(e) {
        const item = this.dragItem;
        this.dragItem = null;
        this.hideGhost();
        if (!item) return;
        const p = this.core.picker.groundPoint(e);
        if (!p) return;
        this.placeAt(item, p);
    }

    placeAt(item, p) {
        const THREE = this.THREE;
        const ed = this.core.edit;
        const M = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z);
        let nid;
        if (item.custom) nid = ed.placeCustom(item.custom, M);
        else if (item.asset) nid = ed.cloneNode(null, M, item.asset);
        else {
            const src = ed.nodeWorld(item.id);
            const b = ed.idBounds(item.id);
            const lift = b ? (src.elements[13] - b.minY) : 0;
            M.elements[13] += lift;
            const rot = new THREE.Matrix4().extractRotation(src);
            M.multiply(rot);
            nid = ed.cloneNode(item.id, M);
        }
        if (!nid) return;
        ed.push({ active: [{ id: nid, on: false }] });
        ed.select([nid]);
        this.core.emit("onPropsChanged", null);
    }

    spawnAsset(id, asset, worldM) {
        const core = this.core;
        const FFMap = core.E.FFMap;
        if (!FFMap.OverlaySpawn) { console.warn("spawn API missing"); return Promise.resolve(); }
        return FFMap.OverlaySpawn.spawnPrefab(core.map, core.dong.x, core.dong.y, asset, worldM, id).then(res => {
            if (!res) { core.emit("onStatus", "asset not found: " + asset); return; }
            if (res.kind === "es") { this.spawnFx(id, res.index, worldM); return; }
            for (const im of res.meshes) core.edit.registerInst(id, im, 0);
            const n = core.edit.node(id);
            if (n) { n.spawned = res.meshes; if (res.fx) n.fx = true; }
            core.edit._boundsCache = {};
            core.gizmo.update();
            core.edit._shadowAfterMove(id);
        });
    }

    spawnFx(id, index, worldM) {
        const core = this.core;
        const fx = core.world.bullets && core.world.bullets.fx;
        const n = core.edit.node(id);
        if (n) n.fx = true;
        if (!fx) return;
        const e = worldM.elements;
        const h = fx.spawn(index, -e[12], e[13], e[14], { persist: true, follow: () => {
            const cur = core.edit.nodeWorld(id);
            const c = cur ? cur.elements : e;
            return { x: -c[12], y: c[13], z: c[14] };
        } });
        this.fxHandles[id] = h;
    }

    cloneInstance(nid, it, worldM) {
        const core = this.core;
        const n = core.edit.node(nid);
        const src = it.im.userData.ffIds ? it.im.userData.ffIds[it.index] : null;
        const sn = src ? core.edit.node(src) : null;
        if (sn && sn.asset) { n.asset = sn.asset; this.spawnAsset(nid, sn.asset, worldM); }
    }

    replayFx(id) {
        const h = this.fxHandles[id];
        if (!h) return false;
        const n = this.core.edit.node(id);
        const es = n && n.asset ? this.core.E.FFMap.Overlay.esEffectIndex(n.asset) : -1;
        if (es < 0) { if (h.reseed) h.reseed(); return true; }
        this.removeFx(id);
        this.spawnFx(id, es, this.core.edit.nodeWorld(id));
        return true;
    }

    removeFx(id) {
        const h = this.fxHandles[id];
        if (h) { h.kill ? h.kill() : h.stop(); delete this.fxHandles[id]; }
    }

    frame() {
        for (const id in this.fxHandles) {
            const h = this.fxHandles[id];
            const on = !this.core.edit.deleted[id];
            if (h.setPaused) h.setPaused(!on);
        }
    }
}
