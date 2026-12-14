import { api } from "./env.js";
import { restRig, clipFromAnimator } from "./rigdoc.js";

const STYLE = { 0: "Adaptium", 1: "Blastons", 2: "Cosmix" };
const GROUP = { 0: "by level", 1: "world", 2: "event" };

/*
 * The clips the GAME plays, in the order it plays them in: the three idles
 * first, then the two that top and tail a summon, then the powers, then the
 * rock-paper-scissors faces.
 *
 * A nano's artwork carries a good deal more than this -- the emotes, five
 * dances, a spellcasting wind-up, and per-nano oddments -- and the editor asks
 * the model for ALL of them (spec.allClips). These fourteen are listed first
 * because they are the ones that are actually wired up; the rest follow in
 * alphabetical order.
 */
// every sound the panel plays goes through one voice slot, so a new one cuts the last
const EDITOR_VOICE = "nanoeditor";

const GAME_CLIPS = ["stand1", "stand2", "stand3", "discharge", "call", "withdraw",
                    "skill1", "skill2", "skill3", "win", "tie", "lose", "happy", "sad"];

/* "x0(RAND:1-3).wav" -> x01, x02, x03: every file a sound event can pick. */
function expandRand(name) {
    const s = String(name);
    const at = s.indexOf("(RAND:");
    if (at < 0) return [s];
    const close = s.indexOf(")", at);
    if (close < 0) return [s];
    const range = s.slice(at + 6, close).split("-");
    const lo = parseInt(range[0], 10), hi = parseInt(range[1], 10);
    if (!(hi >= lo) || hi - lo > 99) return [s];
    const out = [];
    for (let n = lo; n <= hi; n++) out.push(...expandRand(s.slice(0, at) + n + s.slice(close + 1)));
    return out;
}

/* The bare lower-case name of a sound, whatever path or extension it came with. */
function stemOf(name) {
    return String(name || "").toLowerCase().split(/[\^\/]/).pop().replace(/\.(ogg|wav|mp3|fbx|nif|kfm)$/, "");
}

export class Sources {
    constructor(E, stage) {
        this.E = E;
        this.THREE = E.THREE;
        this.stage = stage;
        this.listP = null;
        this.texP = null;
    }

    async list() {
        if (!this.listP) this.listP = api.nanos().then(d => {
            const props = d.props || {};
            const nanos = (d.nanos || []).map(n => Object.assign({
                kind: "nano",
                id2: "nano:" + n.id,
                label: n.name || ("Nano " + n.id),
                props: props[String(n.id)] || null
            }, n));
            return { nanos, props };
        });
        return this.listP;
    }

    /** Forget the stored properties, so the next draw reads them again. */
    forget() { this.listP = null; }

    async textures() {
        if (!this.texP) this.texP = api.textures().then(d => d.textures || []).catch(() => []).then(list => {
            // the engine caches a picture by NAME; a file written again under
            // the same name is fetched afresh only when its stamp moves on
            const OC = this.E.FFMap && this.E.FFMap.OverlayCustom;
            if (OC && OC.stampTexture) for (const t of list) OC.stampTexture(t.name, t.mtime || 0);
            return list;
        });
        return this.texP;
    }

    forgetTextures() { this.texP = null; }

    /*
     * One audio engine for the page, made when a sound is first wanted. It is
     * the game's own FFAudio, so a clip is found and decoded exactly the way
     * the world does it; the listener stays at the origin, where the model is.
     */
    audioFor() {
        if (this.audio) return this.audio;
        if (!this.E.FFAudio) return null;
        this.audio = new this.E.FFAudio({ sfxVolume: 0.8, voiceVolume: 0.8 });
        return this.audio;
    }

    /*
     * Every sound file the nano's bundle keeps under the nano's name. The
     * stock nanos sit in Nano/FutureNano as sound/<nano>_<what>.wav; a custom
     * one keeps a folder of its own in FFRShared. Nothing here says which clip
     * plays them -- that is what the clip events are for.
     */
    async bundleSounds(bundle, entry, prefixes) {
        const short = stemOf(entry.mesh && entry.mesh.model || "").replace(/^nano_/, "");
        // the files are not always named after the model: Buttercup's voice is
        // "Btrcup_*", so the names the clips fire are the surest lead
        const needles = [short, entry.name || ""].concat(prefixes || [])
            .map(s => String(s).toLowerCase().trim() + "_").filter(s => s.length >= 4);
        if (!needles.length) return [];
        // a stock nano's voice sits beside its model, or in Nano.resourceFile
        // when the model lives elsewhere (Buttercup's is in Tutorial); a custom
        // nano's is read out of FFRSound, the way the game finds it
        const bundles = [];
        for (const b of [bundle, entry.custom ? "FFRSound.resourceFile" : "Nano.resourceFile"])
            if (b && bundles.indexOf(b) < 0) bundles.push(b);
        const out = [], seen = new Set();
        for (const b of bundles) {
            let got;
            try { got = await this.E.FFBundles.get(b); }
            catch (e) { continue; }
            const container = (got && got.container) || {};
            for (const key of Object.keys(container)) {
                // the container names a sound either by file (sound/x.wav) or by
                // bare object name; the latter is told apart by the object's class
                const ext = /\.(wav|ogg|mp3)$/i.exec(key);
                if (!ext) {
                    const ref = container[key];
                    const obj = ref && !ref.fileId && got.asset && got.asset.byPath ? got.asset.byPath[ref.pathId] : null;
                    if (!obj || obj.classId !== 83) continue;
                }
                const stem = stemOf(key);
                if (!needles.some(n => stem.indexOf(n) === 0)) continue;
                if (seen.has(stem)) continue;
                seen.add(stem);
                out.push({ key, stem, bundle: b, file: key.split(/[\^\/]/).pop(), play: stem + (ext ? ext[0] : ".wav") });
            }
        }
        out.sort((a, b) => a.stem.localeCompare(b.stem));
        return out;
    }

    /* The .fbx reader, made on first use; the shared vendor copy the model editor uses. */
    async ensureLoader() {
        if (this.loader) return this.loader;
        window.FFThree = this.THREE;
        const mod = await import("/shared/vendor/fbx.js?v=" + (window.__nanedV || Date.now()));
        this.loader = new mod.FBXLoader();
        return this.loader;
    }

    /* The spec the engine loads a nano from, straight off the table row. */
    specOf(entry, extra) {
        return Object.assign({
            id: entry.id,
            number: entry.number,
            name: entry.name,
            style: entry.style,
            mesh: [entry.mesh.model, entry.mesh.texture, entry.mesh.texture2],
            swaps: (entry.props && entry.props.swaps) || null,
            allClips: true
        }, extra || {});
    }

    /*
     * A nano loaded off the stage, for what it KNOWS rather than what it looks
     * like: its rest pose and its clips, in document shape, which is what a
     * borrow needs. `ignoreOverlay` reads the bundle model even when a stored
     * model stands in for it -- so a nano's original artwork can lend its own
     * clips to the model that replaced it.
     */
    async lendable(entry, ignoreOverlay) {
        const THREE = this.THREE;
        const holder = new THREE.Group();
        const model = new this.E.FFNano.Model(holder);
        model.forGui = true;
        const ok = await model.load(this.specOf(entry, { freshOverlay: !ignoreOverlay, ignoreOverlay: !!ignoreOverlay }));
        if (!ok) { model.clear(); return null; }
        const rest = restRig(model.rig.root);
        const clips = {};
        const held = (model.animator && model.animator.clips) || {};
        for (const name of Object.keys(held)) clips[name] = clipFromAnimator(held[name], entry.name + " / " + name);
        model.clear();
        return { rest, clips, bundle: model.bundle };
    }

    async build(entry) {
        const THREE = this.THREE;
        const holder = new THREE.Group();
        const model = new this.E.FFNano.Model(holder);

        const swaps = (entry.props && entry.props.swaps) || null;
        const [ok, docRes] = await Promise.all([
            model.load(this.specOf(entry, { freshOverlay: true })),
            api.model(entry.id).catch(() => null)
        ]);
        if (!ok) { model.clear(); return null; }
        const doc = docRes && docRes.doc ? docRes.doc : null;
        // the rest pose, taken before any clip moves a bone: it is what a
        // retarget measures against, and it is gone once the animator runs
        const rest = restRig(model.rig.root);

        const held = Object.keys((model.animator && model.animator.clips) || {});
        const clips = GAME_CLIPS.filter(name => held.indexOf(name) >= 0);
        const spare = held.filter(name => clips.indexOf(name) < 0).sort();
        const wired = clips.length;
        for (const name of spare) clips.push(name);

        const want = clips.length ? clips[0] : "";
        if (want) model.setMotion(want, 0);

        const tunes = entry.tunes || [];

        /*
         * The sounds. What the game plays is written into the clips as events
         * (a summon's "NanSummon0(RAND:1-3)", a dance's "_SFX_Dance"), so those
         * are read off the clips the model holds, with the clip and the moment
         * each one fires at. The nano's bundle is then asked for every sound
         * file under its name, which turns up the ones no clip ever plays.
         */
        const played = new Map();
        const clipMap = (model.animator && model.animator.clips) || {};
        for (const name of clips) {
            const clip = clipMap[name];
            for (const ev of (clip && clip.events) || []) {
                if (ev.fn !== "sound" || !ev.data) continue;
                const file = String(ev.data);
                let rec = played.get(file.toLowerCase());
                if (!rec) played.set(file.toLowerCase(), rec = { file, at: [] });
                rec.at.push({ clip: name, time: Math.round((ev.time || 0) * 100) / 100 });
            }
        }
        const covered = new Set();
        for (const rec of played.values()) for (const n of expandRand(rec.file)) covered.add(stemOf(n));
        const prefixes = [];
        for (const rec of played.values()) {
            const m = /^(.*?)_nan/i.exec(stemOf(rec.file));
            if (m && m[1] && prefixes.indexOf(m[1]) < 0) prefixes.push(m[1]);
        }
        const shelf = await this.bundleSounds(model.bundle, entry, prefixes);
        const sounds = {
            bundle: model.bundle || "",
            played: Array.from(played.values()),
            extra: shelf.filter(s => !covered.has(s.stem))
        };

        const state = { soundsOn: true, paused: false, kept: new Map() };
        const playSound = async (file, fromBundle) => {
            const audio = this.audioFor();
            if (!audio || !file) return false;
            const c = audio._ctx();
            if (c && c.state !== "running") { try { await c.resume(); } catch (e) { } }
            const bundles = [];
            for (const b of [fromBundle, model.bundle]) if (b && bundles.indexOf(b) < 0) bundles.push(b);
            // one voice: whatever is still sounding is cut the moment the next
            // one starts, so a clip's laps and a change of clip never stack
            audio.playSfx(file, 0, 0, 0, {
                bundles: bundles.length ? bundles : null, force: true,
                voiceKey: EDITOR_VOICE, voiceNow: true
            });
            return true;
        };
        const stopSounds = () => {
            const audio = this.audio;
            if (audio && audio._cutVoice) audio._cutVoice(EDITOR_VOICE);
        };

        return {
            objects: [holder],
            model,
            clips,
            wired,
            playing: want || null,
            sounds,
            rest,
            doc,
            overlayModel: !!(doc && doc.model),
            bundle: model.bundle || "",
            soundsOn: state.soundsOn,
            setSoundsOn: on => { state.soundsOn = !!on; },
            playSound,
            /*
             * The transport the sound timeline drives: pause, scrub to a
             * second, read the clock, and rewrite a clip's sound events in
             * place so a change is heard on the very next lap, before it is
             * saved. The clip's own events are kept aside for a revert.
             */
            pause: on => { state.paused = !!on; },
            isPaused: () => !!state.paused,
            time: () => {
                const cur = model.animator && model.animator.cur;
                if (!cur) return 0;
                return cur.t % Math.max(1e-6, cur.clip.length);
            },
            clipLength: name => {
                const c = model.animator && model.animator.clips[name];
                return c ? c.length : 0;
            },
            scrub: t => {
                const an = model.animator;
                if (!an || !an.cur) return;
                an.prev = null;
                an.cur.t = Math.max(0, +t || 0);
                an.update(0, null);
            },
            clipSounds: name => {
                const c = model.animator && model.animator.clips[name];
                return c ? c.events.filter(e => e.fn === "sound").map(e => ({ time: e.time, file: e.data })) : [];
            },
            setClipSounds: (name, list) => {
                const c = model.animator && model.animator.clips[name];
                if (!c) return;
                if (!state.kept.has(name)) state.kept.set(name, c.events.slice());
                c.events = c.events.filter(e => e.fn !== "sound")
                    .concat(list.map(e => ({ time: +e.time || 0, fn: "sound", data: String(e.file || "") })))
                    .sort((a, b) => a.time - b.time);
            },
            revertClipSounds: name => {
                const c = model.animator && model.animator.clips[name];
                if (c && state.kept.has(name)) { c.events = state.kept.get(name).slice(); state.kept.delete(name); }
            },
            swapTarget: { id: entry.id },
            swaps: swaps,
            /*
             * The animator is driven directly rather than through the model's
             * own update, and that is the whole of the looping.
             *
             * NanoModel.update exists to play the game: it watches for the
             * "end" event every clip carries and drops back into an idle,
             * which is right in the world and wrong here -- an editor wants to
             * watch one motion over and over. Asking for the picked clip again
             * afterwards did not fix it either, it made it worse: the fallback
             * had already started a crossfade into a stand, so every lap went
             * through two blends and a visible hitch.
             *
             * Left to itself the animator wraps its own time (t % length), so
             * the clip repeats seamlessly and nothing interrupts it. A motion
             * the artwork never meant to loop -- a summon, a withdrawal --
             * still snaps at the wrap, because its last pose is not its first.
             */
            onFrame: dt => {
                if (!model.animator || state.paused) return;
                // the sound events are fired here so they can be heard; the
                // "end" events go by, which is what keeps the clip looping
                model.animator.update(dt, ev => {
                    if (ev.fn === "sound" && state.soundsOn) playSound(ev.data);
                });
            },
            stopSounds,
            dispose: () => { stopSounds(); model.clear(); },
            play: name => {
                if (!model.animator || !model.animator.has(name)) return;
                // the sound of the clip being left is cut at once
                stopSounds();
                model.setMotion(name, 0.15);
            },
            info: {
                title: entry.name || ("Nano " + entry.id),
                subtitle: (entry.type || "nano") + " . id " + entry.id,
                rows: [
                    ["Name", entry.name || "-"],
                    ["Type", entry.type || "-"],
                    ["Description", entry.description || "-"],
                    ["Style", STYLE[entry.style] || String(entry.style)],
                    ["Listed", GROUP[entry.group] !== undefined ? GROUP[entry.group] : "hidden from the book"],
                    ["Level", String(entry.level)],
                    ["Battery", String(entry.battery)],
                    ["Model", entry.mesh.model || "-"],
                    ["Texture", entry.mesh.texture || "-"],
                    ["Second texture", entry.mesh.texture2 || "-"],
                    ["Source", entry.custom
                        ? "FFRShared, a custom model (number " + entry.number + ")"
                        : "the game's nano bundles (number " + entry.number + ")"],
                    ["Powers", tunes.length
                        ? tunes.map(t => t.name || ("tune " + t.number)).join(", ")
                        : "none in the table"],
                    ["Clips", clips.length + " in the artwork, " + wired + " of them wired to the game"]
                ]
            },
            tunes
        };
    }
}
