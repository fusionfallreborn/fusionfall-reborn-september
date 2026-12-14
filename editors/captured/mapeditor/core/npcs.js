const GRID = 512;
const DEG = Math.PI / 180;
const NPC_ID_OFFSET = 1;

export class NpcTool {
    constructor(core) {
        this.core = core;
        this.THREE = core.THREE;
        this.active = false;
        this.json = null;
        this.spawned = {};
        this.selected = null;
        this.moved = {};
        this.show = {};
        this.showMisc = false;
        this.dirty = false;
        this.boxes = {};
    }

    field() { return this.core.world.npcs; }

    load(json) {
        this.json = json;
        this.spawned = {};
        this.moved = {};
        this.show = {};
        this.dirty = false;
    }

    setActive(on) {
        this.active = !!on;
        if (this.active) this.spawnDong(); else this.despawnAll();
        this.core.emit("onState", this.core.summary());
    }

    rebind() {
        this.despawnAll();
        if (this.active) this.spawnDong();
    }

    inDong(e) {
        const x = e.iX * 0.01, z = e.iY * 0.01;
        const d = this.core.dong;
        return x >= d.x * GRID && x < (d.x + 1) * GRID && z >= d.y * GRID && z < (d.y + 1) * GRID;
    }

    entries() {
        const out = [];
        if (!this.json || !this.json.NPCs) return out;
        for (const key in this.json.NPCs) {
            const e = this.json.NPCs[key];
            if (!e || e.iMapNum !== undefined) continue;
            if (!this.inDong(e)) continue;
            out.push({ key: key, e: e });
        }
        return out;
    }

    appearFor(key, e) {
        const row = this.rowFor(e.iNPCType);
        return { iNPC_ID: (parseInt(key, 10) + NPC_ID_OFFSET), iNPCType: e.iNPCType | 0, iHP: row ? (row.hp | 0) || 100 : 100,
                 iX: e.iX | 0, iY: e.iY | 0, iZ: e.iZ | 0, iAngle: e.iAngle | 0, iBarkerType: 0,
                 fCustomScale: typeof e.fScale === "number" && e.fScale > 0 ? e.fScale : 0, iConditionBitFlag: 0 };
    }

    rowFor(type) {
        const f = this.field();
        try { return f && f.rowOf ? f.rowOf(type) : (window.FFClient.npcRow ? window.FFClient.npcRow(type) : null); } catch (e) { return null; }
    }

    spawnDong() {
        const f = this.field();
        if (!f || !this.json) return;
        for (const it of this.entries()) this.spawnOne(it.key, it.e);
    }

    spawnOne(key, e) {
        const f = this.field();
        const id = parseInt(key, 10) + NPC_ID_OFFSET;
        f.add(this.appearFor(key, e));
        this.spawned[key] = id;
        this.show[key] = e.iShow === 0 ? false : true;
        this.ensureBox(key);
    }

    npcOf(key) {
        const f = this.field();
        const id = this.spawned[key];
        return f && f.npcs ? f.npcs.get(id) : null;
    }

    despawnAll() {
        const f = this.field();
        for (const key in this.spawned) { if (f) f.remove(this.spawned[key]); this.dropBox(key); }
        this.spawned = {};
        this.selected = null;
    }

    ensureBox(key) {
        const THREE = this.THREE;
        if (this.boxes[key]) return this.boxes[key];
        const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1),
            new THREE.MeshBasicMaterial({ color: 0x55ff88, transparent: true, opacity: 0.001, depthTest: false, fog: false }));
        m.userData.ffEditor = { npc: key };
        m.userData.ffNpcBox = true;
        m.renderOrder = 8980;
        this.core.edGroup.add(m);
        this.boxes[key] = m;
        return m;
    }

    dropBox(key) {
        const b = this.boxes[key];
        if (!b) return;
        this.core.edGroup.remove(b);
        b.geometry.dispose(); b.material.dispose();
        delete this.boxes[key];
    }

    list() {
        const out = [];
        for (const it of this.entries()) {
            const row = this.rowFor(it.e.iNPCType);
            const name = row && row.name ? row.name : ("type " + it.e.iNPCType);
            const misc = /^Location/i.test(name);
            if (misc && !this.showMisc) continue;
            out.push({ key: it.key, id: parseInt(it.key, 10), type: it.e.iNPCType | 0, name: name, x: it.e.iX * 0.01, y: it.e.iZ * 0.01, z: it.e.iY * 0.01,
                       show: it.e.iShow !== 0, scale: typeof it.e.fScale === "number" ? it.e.fScale : 1, effect: it.e.iEffect | 0, misc: misc,
                       selected: it.key === this.selected });
        }
        return out;
    }

    pick(e) {
        const boxes = Object.values(this.boxes);
        if (!boxes.length) return false;
        const hit = this.core.picker.cast(e, { extra: boxes, editor: true, propsOnly: true });
        const d = this.core.picker.describe(hit);
        if (!d || d.kind !== "editor" || !d.tag || d.tag.npc === undefined) return false;
        this.select(d.tag.npc);
        return true;
    }

    select(key) {
        this.selected = key;
        this.core.edit.selection = [];
        this.core.emit("onSelection", []);
        this.core.emit("onNpcSelect", this.info(key));
    }

    info(key) {
        if (!key || !this.json) return null;
        const e = this.json.NPCs[key];
        if (!e) return null;
        const npc = this.npcOf(key);
        const p = npc ? npc.group.position : { x: -e.iX * 0.01, y: e.iZ * 0.01, z: e.iY * 0.01 };
        const yaw = npc ? npc.group.rotation.y : -((e.iAngle | 0) + 180) * DEG;
        const row = this.rowFor(e.iNPCType);
        return { key: key, id: parseInt(key, 10), type: e.iNPCType | 0, name: row && row.name ? row.name : "", pos: [-p.x, p.y, p.z],
                 angle: Math.round(-yaw / DEG - 180), scale: typeof e.fScale === "number" ? e.fScale : 1, effect: e.iEffect | 0,
                 show: e.iShow !== 0 };
    }

    flyTo(key) {
        const i = this.info(key);
        if (i) this.core.flyTo(i.pos[0], i.pos[1], i.pos[2], 10);
    }

    setPose(key, pos, angle, quiet) {
        const npc = this.npcOf(key);
        if (npc) {
            npc.group.position.set(-pos[0], pos[1], pos[2]);
            if (npc.serverStart) npc.serverStart.copy(npc.group.position);
            if (npc.target) npc.target.copy(npc.group.position);
            const yaw = -((angle | 0) + 180) * DEG;
            npc.yaw = yaw; npc.targetYaw = yaw; npc.group.rotation.y = yaw;
        }
        const e = this.json.NPCs[key];
        e.iX = Math.round(pos[0] * 100); e.iY = Math.round(pos[2] * 100); e.iZ = Math.round(pos[1] * 100);
        e.iAngle = angle | 0;
        this.moved[key] = true;
        this.dirty = true;
        this.core.markDirty();
        if (!quiet) this.core.emit("onNpcSelect", this.info(key));
    }

    nudge(key, dx, dy, dz) {
        const i = this.info(key);
        if (!i) return;
        this.setPose(key, [i.pos[0] + dx, i.pos[1] + dy, i.pos[2] + dz], i.angle);
    }

    setType(key, type) {
        const e = this.json.NPCs[key];
        if (!e) return;
        e.iNPCType = type | 0;
        this.respawn(key);
        this.dirty = true;
        this.core.markDirty();
    }

    setScale(key, s) {
        const e = this.json.NPCs[key];
        if (!e) return;
        if (Math.abs(s - 1) > 0.01) e.fScale = s; else delete e.fScale;
        this.respawn(key);
        this.dirty = true;
        this.core.markDirty();
    }

    setEffect(key, n) {
        const e = this.json.NPCs[key];
        if (!e) return;
        if (n | 0) e.iEffect = n | 0; else delete e.iEffect;
        this.dirty = true;
        this.core.markDirty();
        this.core.emit("onNpcSelect", this.info(key));
    }

    setShow(key, on) {
        const e = this.json.NPCs[key];
        if (!e) return;
        if (on) { if (e.iShow !== undefined) e.iShow = 1; } else e.iShow = 0;
        this.show[key] = !!on;
        this.dirty = true;
        this.core.markDirty();
        this.core.emit("onNpcSelect", this.info(key));
    }

    respawn(key) {
        const f = this.field();
        const e = this.json.NPCs[key];
        if (this.spawned[key] !== undefined && f) f.remove(this.spawned[key]);
        this.spawnOne(key, e);
        this.core.emit("onNpcSelect", this.info(key));
    }

    nextFreeId() {
        let max = 0;
        for (const k in this.json.NPCs) { const n = parseInt(k, 10); if (n > max) max = n; }
        return max + 1;
    }

    clone(key) {
        const src = this.json.NPCs[key];
        if (!src) return null;
        const nk = String(this.nextFreeId());
        this.json.NPCs[nk] = JSON.parse(JSON.stringify(src));
        this.spawnOne(nk, this.json.NPCs[nk]);
        this.moved[nk] = true;
        this.dirty = true;
        this.core.markDirty();
        this.select(nk);
        return nk;
    }

    remove(key) {
        const f = this.field();
        if (this.spawned[key] !== undefined && f) f.remove(this.spawned[key]);
        delete this.spawned[key];
        this.dropBox(key);
        delete this.json.NPCs[key];
        if (this.selected === key) this.select(null);
        this.dirty = true;
        this.core.markDirty();
    }

    exportJson() { return this.json; }

    frame() {
        if (!this.active) return;
        for (const key in this.boxes) {
            const b = this.boxes[key];
            const npc = this.npcOf(key);
            if (!npc) { b.visible = false; continue; }
            const p = npc.group.position;
            b.position.set(-p.x, p.y + 1, p.z);
            b.visible = true;
            const hidden = this.show[key] === false;
            b.material.opacity = hidden || key === this.selected ? 0.35 : 0.001;
            b.material.color.setHex(key === this.selected ? 0xffd21a : hidden ? 0xff4444 : 0x55ff88);
        }
    }
}
