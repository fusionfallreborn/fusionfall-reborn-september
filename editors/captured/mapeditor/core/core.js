import { Picker } from "./pick.js";
import { Gizmo } from "./gizmo.js";
import { buildDoc, seedFromDoc } from "./doc.js";
import { TerrainTool } from "./terrain.js";
import { NpcTool } from "./npcs.js";
import { CollisionTool } from "./collision.js";
import { Palette } from "./palette.js";
import { Thumbs } from "./thumbs.js";
import { CustomProps } from "./custom.js";
import { DongSession } from "./dongs.js";

const GRID = 512;

function waitFor(fn, ms) {
    return new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
            let v = null;
            try { v = fn(); } catch (e) { v = null; }
            if (v) return resolve(v);
            if (Date.now() - t0 > (ms || 120000)) return reject(new Error("timed out"));
            setTimeout(poll, 100);
        })();
    });
}

class Core {
    constructor(host) {
        this.host = host || {};
        this.FC = window.FFClient;
        this.E = this.FC.engine;
        this.THREE = this.E.THREE;
        this.world = null;
        this.map = null;
        this.dong = this.FC.editorParams;
        this.prefix = this.dong.prefix;
        this.st = null;
        this.graph = null;
        this.origin = null;
        this.loadedDoc = null;
        this.raw = null;
        this.sessions = {};
        this.session = null;
        this.preparing = null;
        this.edGroup = null;
        this.mode = "move";
        this.local = false;
        this.propsHidden = false;
        this.skyOn = true;
        this.shadowsOn = true;
        this.testPlay = false;
        this.dirty = false;
        this.textFocused = false;
        this.tool = "props";
        this._frame = this._frame.bind(this);
    }

    async boot() {
        const world = await waitFor(() => this.FC.world && this.FC.world.map && this.FC.world.camera ? this.FC.world : null);
        this.world = world;
        this.map = world.map;
        const THREE = this.THREE;
        this.edGroup = new THREE.Group();
        this.edGroup.name = "MapEditor";
        this.edGroup.scale.x = -1;
        world.scene.add(this.edGroup);
        this.map.setDongGate(null);
        if (this.map.setCulling) this.map.setCulling(false);
        await this.map._manifest();
        if (!this.map._loadable(this.dong.x, this.dong.y)) {
            this.host.onStatus && this.host.onStatus("no map bundle for " + this.prefix);
            this.dong = { x: 12, y: 3, prefix: this.E.FFMap.scenePrefix(12, 3) };
            this.prefix = this.dong.prefix;
            this.FC.editorParams = this.dong;
            this.E.FFMap.Overlay.configure({ editorDong: this.prefix });
            this.host.onDongFallback && this.host.onDongFallback(this.dong);
            const cx0 = (12.5) * GRID, cz0 = (3.5) * GRID;
            world.fcPos.set(-cx0, world.fcPos.y, cz0 - 90);
            world.player.position.set(-cx0, world.player.position.y, cz0);
        }
        this.host.onStatus && this.host.onStatus("streaming " + this.prefix);
        this._setEditable([this.prefix]);
        const st = await waitFor(() => this.map.dongState(this.dong.x, this.dong.y));
        this.picker = new Picker(this);
        this.gizmo = new Gizmo(this);
        this.terrain = new TerrainTool(this);
        this.npcs = new NpcTool(this);
        this.collision = new CollisionTool(this);
        this.palette = new Palette(this);
        this.thumbs = new Thumbs(this);
        this.custom = new CustomProps(this);
        await this.custom.init();
        this.activate(this._makeSession(this.dong.x, this.dong.y, st));
        this._wireInput();
        requestAnimationFrame(this._frame);
        this.host.onStatus && this.host.onStatus("loaded " + this.prefix);
        this.host.onReady && this.host.onReady(this.summary());
        return this;
    }

    _setEditable(list) {
        this.E.FFMap.Overlay.configure({ editorDongs: list });
        if (this.map.setKeepDongs) this.map.setKeepDongs(list);
    }

    _editableList() {
        const out = [];
        for (const p in this.sessions) out.push(p);
        if (out.indexOf(this.prefix) < 0) out.push(this.prefix);
        return out;
    }

    _makeSession(x, y, st) {
        const sess = new DongSession(this, x, y, st);
        this.sessions[sess.prefix] = sess;
        this.bind(sess);
        sess.createTools();
        this.bind(sess);
        seedFromDoc(this, sess.loadedDoc);
        return sess;
    }

    bind(sess) {
        this.dong = { x: sess.x, y: sess.y, prefix: sess.prefix };
        this.prefix = sess.prefix;
        this.st = sess.st;
        this.graph = sess.graph;
        this.origin = sess.origin;
        this.raw = sess.raw;
        this.loadedDoc = sess.loadedDoc;
        this.edit = sess.edit;
        this.env = sess.env;
        this.regions = sess.regions;
        this.fxBoxes = sess.fxBoxes;
        this.water = sess.water;
        this.FC.editorParams = this.dong;
        if (this.terrain) this.terrain.bindDong(sess.prefix);
    }

    withSession(sess, fn) {
        const prev = this.session;
        this.bind(sess);
        try { return fn(); }
        finally { if (prev) this.bind(prev); }
    }

    activate(sess) {
        if (!sess) return;
        const prev = this.session;
        if (prev === sess) return;
        if (prev) prev.setVisible(false);
        this.session = sess;
        this.bind(sess);
        sess.setVisible(true);
        if (this.collision && this.collision.on) this.collision.setOn(true);
        if (this.npcs && this.npcs.json) this.npcs.rebind();
        if (this.propsHidden) this.setPropsHidden(true);
        this.emit("onReady", this.summary());
    }

    sessionFor(prefix) { return this.sessions[prefix] || null; }

    dongOf(obj) {
        let o = obj;
        while (o) {
            if (o.name && /^Map_\d\d_\d\d$/.test(o.name)) return o.name;
            o = o.parent;
        }
        return null;
    }

    async makeEditable(x, y) {
        const prefix = this.E.FFMap.scenePrefix(x, y);
        const have = this.sessions[prefix];
        if (have) return have;
        if (!this.dongExists(x, y)) {
            this.emit("onStatus", "no map bundle for " + prefix);
            return null;
        }
        if (this.terrain && this.terrain.dongDirty(prefix)) {
            this.emit("onStatus", "save first: " + prefix + " has unsaved terrain edits");
            return null;
        }
        if (this.preparing) return null;
        this.preparing = prefix;
        this.emit("onStatus", "opening " + prefix + " for editing");
        try {
            this._setEditable(this._editableList().concat([prefix]));
            await this.map.reloadDong(x, y);
            const st = await waitFor(() => this.map.dongState(x, y), 60000);
            const sess = this._makeSession(x, y, st);
            this.bind(this.session || sess);
            this.emit("onStatus", "editing " + prefix);
            this.emit("onEditing", this.editingList());
            return sess;
        } catch (e) {
            delete this.sessions[prefix];
            this._setEditable(this._editableList());
            if (this.session) this.bind(this.session);
            this.emit("onStatus", "could not open " + prefix + ": " + e.message);
            return null;
        } finally { this.preparing = null; }
    }

    async editAt(prefix, ids) {
        const m = /^Map_(\d\d)_(\d\d)$/.exec(prefix || "");
        if (!m) return;
        const sess = await this.makeEditable(parseInt(m[1], 10), parseInt(m[2], 10));
        if (!sess) return;
        this.activate(sess);
        if (ids && ids.length) this.edit.select(ids);
    }

    dropSession(prefix) {
        const sess = this.sessions[prefix];
        if (!sess || sess === this.session) return false;
        sess.setVisible(false);
        sess.resetTools();
        delete this.sessions[prefix];
        if (this.terrain) this.terrain.dropDong(prefix);
        this._setEditable(this._editableList());
        this.map.reloadDong(sess.x, sess.y);
        this.recomputeDirty();
        this.emit("onEditing", this.editingList());
        return true;
    }

    editingList() {
        const out = [];
        for (const p in this.sessions) {
            const s = this.sessions[p];
            const info = s.info();
            info.dirty = !!s.dirty || (this.terrain ? this.terrain.dongDirty(p) : false);
            out.push(info);
        }
        out.sort((a, b) => a.prefix.localeCompare(b.prefix));
        return out;
    }

    recomputeDirty() {
        let d = false;
        for (const p in this.sessions) if (this.sessions[p].dirty) { d = true; break; }
        if (!d && this.terrain && this.terrain.dirtyDongs().length) d = true;
        if (d !== this.dirty) { this.dirty = d; this.emit("onDirty", d); }
        return d;
    }

    summary() {
        return { dong: this.dong, prefix: this.prefix, mode: this.mode, local: this.local,
                 propsHidden: this.propsHidden, skyOn: this.skyOn, shadowsOn: this.shadowsOn,
                 testPlay: this.testPlay, dirty: this.dirty, tool: this.tool,
                 editing: this.editingList(),
                 selection: this.edit ? this.edit.selectionInfo() : [] };
    }

    emit(name, arg) {
        const f = this.host[name];
        if (typeof f === "function") { try { f(arg); } catch (e) { console.error(e); } }
    }

    markDirty() {
        if (this.session) this.session.dirty = true;
        if (!this.dirty) { this.dirty = true; this.emit("onDirty", true); }
        this.emit("onEditing", this.editingList());
    }

    canvas() { return this.world.renderer.domElement; }

    gameCam() {
        const c = this.world.camera;
        const p = c.position;
        return { x: -p.x, y: p.y, z: p.z };
    }

    rayAt(clientX, clientY) {
        const r = this.canvas().getBoundingClientRect();
        const nx = ((clientX - r.left) / r.width) * 2 - 1;
        const ny = -(((clientY - r.top) / r.height) * 2 - 1);
        const ray = new this.THREE.Raycaster();
        ray.far = 3000;
        ray.setFromCamera(new this.THREE.Vector2(nx, ny), this.world.camera);
        return ray;
    }

    worldToScreen(gx, gy, gz) {
        const v = new this.THREE.Vector3(-gx, gy, gz).project(this.world.camera);
        const r = this.canvas().getBoundingClientRect();
        return { x: (v.x + 1) * 0.5 * r.width, y: (1 - v.y) * 0.5 * r.height, z: v.z,
                 on: v.z > -1 && v.z < 1 };
    }

    _wireInput() {
        const el = this.canvas();
        this._onDown = e => this._mouseDown(e);
        this._onMove = e => this._mouseMove(e);
        this._onUp = e => this._mouseUp(e);
        this._onWheel = e => this._wheel(e);
        this._onKey = e => this._keyDown(e);
        this._onKeyUp = e => this._keyUp(e);
        el.addEventListener("mousedown", this._onDown, true);
        window.addEventListener("mousemove", this._onMove, true);
        window.addEventListener("mouseup", this._onUp, true);
        el.addEventListener("wheel", this._onWheel, { capture: true, passive: false });
        window.addEventListener("keydown", this._onKey, true);
        window.addEventListener("keyup", this._onKeyUp, true);
        el.addEventListener("dragover", e => { e.preventDefault(); this.palette.dragOver(e); });
        el.addEventListener("drop", e => { e.preventDefault(); this.palette.drop(e); });
        el.addEventListener("dragleave", () => this.palette.dragLeave());
        this.ctrl = false; this.shift = false; this.alt = false;
    }

    _mouseDown(e) {
        if (e.button !== 0) return;
        if (this.testPlay) return;
        this.mouseX = e.clientX; this.mouseY = e.clientY;
        if (this.tool === "terrain") { this.terrain.down(e); e.stopImmediatePropagation(); return; }
        if (this.alt) { this.edit.beginNudgeDrag(e); e.stopImmediatePropagation(); return; }
        if (!this.ctrl && this.gizmo.tryBegin(e)) { e.stopImmediatePropagation(); return; }
        if (this.edit.npcTarget() && this.edit.selection.length === 0 && this.npcs.pick(e)) { e.stopImmediatePropagation(); return; }
        this.picker.click(e);
        e.stopImmediatePropagation();
    }

    _mouseMove(e) {
        this.mouseX = e.clientX; this.mouseY = e.clientY;
        if (this.testPlay) return;
        if (this.tool === "terrain") { this.terrain.move(e); return; }
        if (this.edit.nudging) { this.edit.nudgeDrag(e); return; }
        if (this.gizmo.dragging) { this.gizmo.drag(e); return; }
        this.gizmo.hover(e);
    }

    _mouseUp(e) {
        if (e.button !== 0) return;
        if (this.tool === "terrain") { this.terrain.up(e); return; }
        if (this.edit.nudging) { this.edit.endNudgeDrag(); return; }
        if (this.gizmo.dragging) this.gizmo.end(e);
    }

    _wheel(e) {
        if (this.testPlay || this.tool === "terrain") return;
        if (!this.edit.selection.length) return;
        const d = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaY / 100;
        this.edit.pushPull(-d * 10);
        e.preventDefault();
        e.stopImmediatePropagation();
    }

    _isText(e) {
        const t = e.target;
        return !!(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable));
    }

    _keyUp(e) {
        if (e.key === "Control") this.ctrl = false;
        if (e.key === "Shift") this.shift = false;
        if (e.key === "Alt") this.alt = false;
        if (this.tool === "terrain") this.terrain.keyUp(e);
    }

    _keyDown(e) {
        if (e.ffRelayed) return;
        if (e.key === "Control") this.ctrl = true;
        if (e.key === "Shift") this.shift = true;
        if (e.key === "Alt") { this.alt = true; e.preventDefault(); }
        if (this._isText(e) || this.textFocused) return;
        const c = e.code;
        const handled = this.handleKey(c, e);
        if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
    }

    handleKey(c, e) {
        if (this.testPlay) {
            if (c === "Escape") { this.setTestPlay(false); return true; }
            return false;
        }
        if (e.ctrlKey) {
            if (c === "KeyZ") { this.tool === "terrain" ? this.terrain.undo() : this.edit.undo(); return true; }
            if (c === "KeyY") { this.edit.redo(); return true; }
            if (c === "KeyC" || c === "KeyD") { this.edit.cloneSelected(); return true; }
            if (c === "KeyS") { this.emit("onSaveRequest"); return true; }
            return false;
        }
        if (c === "Tab") { this.emit("onTogglePanel", "maps"); return true; }
        if (c === "F1") { this.emit("onTogglePanel", "diag"); return true; }
        if (c === "KeyC") { this.collision.toggle(); return true; }
        if (c === "KeyH") { this.setPropsHidden(!this.propsHidden); return true; }
        if (this.tool === "terrain") return this.terrain.key(c, e);
        if (c === "KeyF") { this.edit.frameSelection(); return true; }
        if (c === "KeyR" || c === "KeyG") { this.setMode(this.mode === "move" ? "rotate" : this.mode === "rotate" ? "scale" : "move"); return true; }
        if (c === "KeyX") { this.setLocal(!this.local); return true; }
        if (c === "Delete") { this.edit.deleteSelected(); return true; }
        if (c === "Escape" || c === "Quote") { this.edit.clearSelection(); if (this.water.selected >= 0) this.water.select(-1); return true; }
        if (c === "KeyI") { this.edit.dumpSelected(); return true; }
        if (this.edit.selection.length) {
            const step = e.shiftKey ? 0.8 : 0.2;
            if (c === "ArrowLeft") { this.edit.nudge(0, 0, -step); return true; }
            if (c === "ArrowRight") { this.edit.nudge(0, 0, step); return true; }
            if (c === "ArrowUp") { this.edit.nudge(step, 0, 0); return true; }
            if (c === "ArrowDown") { this.edit.nudge(-step, 0, 0); return true; }
            if (c === "PageUp") { this.edit.nudge(0, step, 0); return true; }
            if (c === "PageDown") { this.edit.nudge(0, -step, 0); return true; }
        }
        return false;
    }

    setMode(m) { this.mode = m; this.gizmo.refresh(); this.emit("onState", this.summary()); }
    setLocal(on) { this.local = !!on; this.gizmo.refresh(); this.emit("onState", this.summary()); }

    setTool(t) {
        if (this.tool === t) return;
        if (t === "terrain") this.edit.clearSelection();
        this.tool = t;
        this.terrain.setActive(t === "terrain");
        this.emit("onState", this.summary());
    }

    setPropsHidden(on) {
        this.propsHidden = !!on;
        for (const p in this.sessions) {
            const g = this.sessions[p].st ? this.sessions[p].st.group : null;
            if (!g) continue;
            g.traverse(o => {
                if (o.isMesh && /^(prop|nifprop|animprop|padprop|ringprop|platprop|launchprop)$/.test(o.userData.ffKind || ""))
                    o.layers.set(this.propsHidden ? 7 : 0);
            });
        }
        this.emit("onState", this.summary());
    }

    setSky(on) {
        this.skyOn = !!on;
        const sky = this.map.sky;
        if (sky) {
            if (sky.dome && sky.dome.mesh) sky.dome.mesh.visible = this.skyOn;
            for (const k of ["clouds", "bodies", "birds", "motes", "lightning"]) {
                const part = sky[k];
                if (part && part.group) part.group.visible = this.skyOn;
                else if (part && part.mesh) part.mesh.visible = this.skyOn;
            }
        }
        if (!this.skyOn) { this.world.scene.background = new this.THREE.Color(0x2a3a48); this.world.scene.fog = null; this.map.uFogDensity.value = 0; }
        else this._ambT = 0;
        this.emit("onState", this.summary());
    }

    setShadows(on) {
        this.shadowsOn = !!on;
        this.edit.setShadowsOn(this.shadowsOn);
        this.emit("onState", this.summary());
    }

    setTestPlay(on) {
        on = !!on;
        if (this.testPlay === on) return;
        this.testPlay = on;
        const w = this.world;
        if (on) {
            this.edit.clearSelection();
            this.gizmo.hide();
            this._savedCam = { pos: w.fcPos.clone(), yaw: w.fcYaw, pitch: w.fcPitch };
            const cam = this.gameCam();
            const gy = this.map.groundAt ? null : null;
            w.player.position.set(-cam.x, cam.y, cam.z);
            w.setFreecam(false);
            w.setHudOff(false);
        } else {
            w.setFreecam(true);
            w.setHudOff(true);
            if (this._savedCam) { w.fcPos.copy(this._savedCam.pos); w.fcYaw = this._savedCam.yaw; w.fcPitch = this._savedCam.pitch; }
        }
        this.emit("onState", this.summary());
    }

    resetCamera() {
        const w = this.world;
        const cx = (this.dong.x + 0.5) * GRID, cz = (this.dong.y + 0.5) * GRID;
        const gy = this.terrain.groundAt(cx, cz);
        w.fcPos.set(-cx, (gy === null ? 0 : gy) + 45, cz - 90);
        w.fcYaw = 0; w.fcPitch = -0.45;
    }

    flyTo(gx, gy, gz, dist) {
        const w = this.world;
        dist = dist || 12;
        const yaw = w.fcYaw, pitch = Math.min(-0.2, w.fcPitch);
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        const fx = Math.sin(yaw) * cp, fy = sp, fz = Math.cos(yaw) * cp;
        w.fcPos.set(-gx - fx * dist, gy - fy * dist, gz - fz * dist);
        w.fcPitch = pitch;
    }

    materialInfo(id) {
        const mats = this.edit.materialsOf(id);
        const ov = this.edit.materialOverrides[id] || [];
        for (const m of mats) {
            for (const t of m.textures) { t.thumb = this.thumbs.texture(t.tex); delete t.tex; }
            const o = ov.find(x => x.mat === m.name);
            m.override = o || null;
        }
        return mats;
    }

    playFx(id) {
        const fx = this.st && this.st.anim && this.st.anim.fx;
        let n = 0;
        if (fx && fx.replay) n = fx.replay(id);
        if (this.palette.replayFx(id)) n++;
        this.emit("onStatus", n ? "played " + id : "nothing to play for " + id);
    }

    setCameraTuning(sens, speed) {
        if (speed) this.world.fcSpeed = speed;
        if (sens) this.lookSens = sens;
    }

    _frame() {
        if (!this.world) return;
        try {
            const now = performance.now();
            if (this.skyOn && now - (this._ambT || 0) > 250) {
                this._ambT = now;
                const cam = this.gameCam();
                this.map.applyAmbience({ x: cam.x, z: cam.z });
            }
            this.gizmo.update();
            this.edit.frame();
            this.regions.frame();
            this.water.frame();
            this.npcs.frame();
            this.collision.frame();
            this.terrain.frame();
            this.env.frame();
            this.palette.frame();
            this.thumbs.frame();
            this.fxBoxes.frame();
        } catch (e) { console.error(e); }
        requestAnimationFrame(this._frame);
    }

    dongExists(x, y) { return this.map ? this.map._loadable(x, y) : true; }

    async switchDong(x, y) {
        const prefix = this.E.FFMap.scenePrefix(x, y);
        if (!this.dongExists(x, y)) {
            this.host.onStatus && this.host.onStatus("no map bundle for " + prefix);
            return false;
        }
        const w = this.world;
        const cx = (x + 0.5) * GRID, cz = (y + 0.5) * GRID;
        w.player.position.set(-cx, w.player.position.y, cz);
        this.map.update({ x: cx, z: cz });
        let sess = this.sessions[prefix];
        if (!sess) {
            this.gizmo.hide();
            await this.E.FFMap.Overlay.refreshManifest();
            this.host.onStatus && this.host.onStatus("streaming " + prefix);
            sess = await this.makeEditable(x, y);
            if (!sess) return false;
        }
        this.thumbs.cancelAll();
        this.activate(sess);
        this.resetCamera();
        this.host.onStatus && this.host.onStatus("loaded " + prefix);
        return true;
    }

    async reloadDong() {
        const sess = this.session;
        this.edit.clearSelection();
        this.gizmo.hide();
        const FFO = this.E.FFMap.Overlay;
        FFO.clearLive(this.prefix);
        await FFO.refreshManifest();
        await this.map.reloadDong(sess.x, sess.y);
        const st = await waitFor(() => this.map.dongState(sess.x, sess.y));
        sess.attach(st);
        sess.resetTools();
        this.bind(sess);
        this.terrain.resetDong(sess.prefix);
        seedFromDoc(this, sess.loadedDoc);
        sess.dirty = false;
        this.recomputeDirty();
        this.emit("onReady", this.summary());
        this.emit("onEditing", this.editingList());
    }

    buildDoc() { return buildDoc(this); }

    docsToSave() {
        const out = [];
        const done = {};
        for (const p in this.sessions) {
            const s = this.sessions[p];
            if (!s.dirty && !this.terrain.dongDirty(p) && s !== this.session) continue;
            out.push({ prefix: p, json: this.withSession(s, () => buildDoc(this)) });
            done[p] = true;
        }
        for (const sp of this.terrain.spillDocs()) if (!done[sp.prefix]) out.push(sp);
        return out;
    }

    savedDoc(prefix, doc, raw) {
        const s = this.sessions[prefix];
        if (s) {
            s.loadedDoc = doc;
            s.raw = raw || JSON.stringify(doc);
            s.dirty = false;
            if (s === this.session) { this.loadedDoc = s.loadedDoc; this.raw = s.raw; }
        }
        this.E.FFMap.Overlay.register(prefix);
    }

    saved() {
        this.terrain.clearDirty();
        this.recomputeDirty();
        this.emit("onEditing", this.editingList());
    }

    destroy() {
        const el = this.canvas();
        el.removeEventListener("mousedown", this._onDown, true);
        window.removeEventListener("mousemove", this._onMove, true);
        window.removeEventListener("mouseup", this._onUp, true);
        el.removeEventListener("wheel", this._onWheel, true);
        window.removeEventListener("keydown", this._onKey, true);
        window.removeEventListener("keyup", this._onKeyUp, true);
        this.world = null;
    }
}

window.__mapedBoot = function (host) {
    if (host && host.v) window.__mapedV = host.v;
    const core = new Core(host);
    window.__mapedCore = core;
    return core.boot();
};
