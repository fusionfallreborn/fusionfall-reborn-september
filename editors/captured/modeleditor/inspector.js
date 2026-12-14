import { esc, fmtBytes, fmtNum, toast } from "./env.js";
import { openPicker, closePicker, iconImg, fillIcons } from "./itempick.js";
import { forgetIcon } from "../shared/gameicons.js";
import { HAT_TYPES, ANI_STYLES, SEXES, options } from "./xdtplan.js";

function section(title, body, open) {
    return '<details class="mdl-sec"' + (open === false ? "" : " open") + "><summary>" + esc(title) + "</summary><div class=\"secbody\">" + body + "</div></details>";
}

function rows(list) {
    let h = '<table class="mdl-kv">';
    for (const r of list) h += "<tr><th>" + esc(r[0]) + "</th><td>" + esc(r[1]) + "</td></tr>";
    return h + "</table>";
}

function dim(v) { return (Math.round(v * 1000) / 1000).toString(); }

/*
 * What a material multiplies its texture BY, when that is not simply white.
 * An exported .fbx often carries a black diffuse colour or black vertex
 * colours, and either one paints the model black with the picture invisible
 * underneath -- so the row says which, rather than leaving it a mystery.
 */
function tint(mat) {
    const parts = [];
    const c = mat && mat.color;
    if (c && (c.r < 0.99 || c.g < 0.99 || c.b < 0.99)) parts.push("colour " + c.getHexString());
    if (mat && mat.vertexColors) parts.push("vertex colours");
    return parts.length ? ", " + parts.join(", ") : "";
}

const SLOT_TYPE = { shirt: 1, pants: 2, shoes: 3, hat: 4, glass: 5, back: 6, weapon: 0, weaponL: 0 };
const SLOT_MESH = { shirt: "strShirtMesh", pants: "strPantsMesh", shoes: "strShoesMesh", hat: "strHatMesh",
                    glass: "strGlassMesh", back: "strBackMesh", weapon: "strRHandWpnMesh", weaponL: "strLHandWpnMesh" };
const SLOT_LABEL = { shirt: "Shirt", pants: "Pants", shoes: "Shoes", hat: "Hat", glass: "Glasses",
                     back: "Back", weapon: "Weapon", weaponL: "Left hand" };
// the option standing for a mesh no item has, so picking it changes nothing
/*
 * What a human NPC is painted with, worked out here as well as on the server.
 *
 * The server is the authority and its answer is what gets stored; this is the
 * same rule kept next to the sliders so a colour being dragged is painted at
 * the frame rate with nothing over the wire. Both fall back the same way: an
 * exact hair colour of 0 means the swatch, a second colour of 0 means there is
 * no second one and the first stands in for it.
 */
function packedRgb(packed, floor) {
    const p = packed | 0;
    return [Math.max(floor, (p >> 16) & 255) / 255,
            Math.max(floor, (p >> 8) & 255) / 255,
            Math.max(floor, p & 255) / 255];
}

function hnpcColors(look, palettes) {
    const skinPal = (palettes && palettes.skin) || [];
    const hairPal = (palettes && palettes.hair) || [];
    const hairRgb = Number(look.iHairColorRGB || 0) | 0;
    const eyeRgb = Number(look.iEyeColor || 0) | 0;
    const hair = hairRgb ? packedRgb(hairRgb, 25)
                         : (hairPal[Number(look.iHairColor || 0) | 0] || [1, 1, 1]);
    const eye = eyeRgb ? packedRgb(eyeRgb, 10) : [0.1, 0.1, 0.1];
    return {
        skin: skinPal[Number(look.iSkinColor || 0) | 0] || [1, 1, 1],
        hair,
        eye,
        hairRoot: look.iHairColor2 ? packedRgb(Number(look.iHairColor2) | 0, 25) : hair,
        eye2: look.iEyeColor2 ? packedRgb(Number(look.iEyeColor2) | 0, 10) : eye
    };
}

function packOf(hex) {
    const n = parseInt(String(hex || "").replace("#", ""), 16);
    return Number.isFinite(n) ? (n & 0xffffff) : 0;
}

function hexOf(packed) {
    const p = (packed | 0) & 0xffffff;
    return "#" + ("00000" + p.toString(16)).slice(-6);
}

function packRgb(rgb) {
    const b = c => Math.max(0, Math.min(255, Math.round((c || 0) * 255)));
    return (b(rgb[0]) << 16) | (b(rgb[1]) << 8) | b(rgb[2]);
}

/*
 * Where a second colour starts from. A copy of the first would look like
 * nothing happened, so it opens a visible step away: a light colour darkens, a
 * dark one lifts, and one that is nearly black comes back as grey -- 0 is how
 * "there is no second colour" is said, so it can never be that.
 */
function seedSecond(rgb) {
    const lum = rgb[0] * 0.3 + rgb[1] * 0.6 + rgb[2] * 0.1;
    const step = lum > 0.45
        ? rgb.map(c => c * 0.42)
        : rgb.map(c => c + (1 - c) * 0.55);
    return packRgb(step.map(c => Math.max(0.07, c)));
}

const MESH_PICK = "__mesh__";

const TEX_SIZES = [128, 256, 512, 1024, 2048];

export class Inspector {
    constructor(host, ctx) {
        this.host = host;
        this.ctx = ctx;
        this.entry = null;
        this.content = null;
        // a fix laid over every piece built on the same mesh, kept across the
        // redraws so it does not have to be ticked again on every save
        this.fitAlso = false;
        this.rigAlso = false;
    }

    clear(message) {
        closePicker();
        this.entry = null;
        this.content = null;
        this.host.innerHTML = '<div class="mdl-empty">' + esc(message || "Pick a model on the left.") + "</div>";
    }

    /*
     * Which folds are open, keyed by what the fold is CALLED.
     *
     * The panel is rebuilt from scratch every time the thing on the stage is
     * drawn again -- a texture swap, a saved fit, a rig fix being tried -- and
     * a rebuilt <details> goes back to whatever the markup says. That closes
     * the section the button that caused it lives in, which reads as the panel
     * shutting itself. The titles are stable, the order is not, so the state
     * travels by title.
     */
    folds() {
        const map = {};
        for (const d of this.host.querySelectorAll("details")) {
            const head = d.querySelector("summary");
            if (head) map[head.textContent] = d.open;
        }
        return map;
    }

    unfold(map) {
        for (const d of this.host.querySelectorAll("details")) {
            const head = d.querySelector("summary");
            if (head && map[head.textContent] !== undefined) d.open = map[head.textContent];
        }
    }

    show(entry, content) {
        closePicker();
        // only the SAME piece keeps its folds: moving to another model is
        // meant to come up the way that model opens
        const again = !!(this.entry && this.entry.id === entry.id);
        const folds = again ? this.folds() : null;
        const scroll = again ? this.host.scrollTop : 0;
        this.entry = entry;
        this.content = content;
        const stage = this.ctx.stage;
        const stats = stage.stats(content && content.statsObjects);
        const info = (content && content.info) || { title: entry.label, subtitle: "", rows: [] };

        let html = '<div class="mdl-ihead"><b>' + esc(info.title) + "</b><span>" + esc(info.subtitle || "") + "</span></div>";

        html += section("Model", rows(info.rows || []));

        const size = stats.size;
        html += section("Geometry", rows([
            ["Meshes", fmtNum(stats.meshes)],
            ["Triangles", fmtNum(stats.tris)],
            ["Vertices", fmtNum(stats.verts)],
            ["Materials", String(stats.materials.length)],
            ["Textures", String(stats.textures)],
            ["Size (x y z)", dim(size.x) + "  " + dim(size.y) + "  " + dim(size.z)],
            ["Ground to top", dim(size.y)]
        ]));

        if (content && content.clips && content.clips.length)
            html += section("Animation", this.clipsHtml(content.clips, content.playing, content.common));

        html += section("Parts", this.partsHtml(stats.parts), stats.parts.length <= 12);
        html += section("Materials", this.matsHtml(stats.materials, content), false);

        if (content && content.npcTarget) html += section("NPC properties", this.npcHtml(content));
        if (content && content.hnpcTarget && content.hnpcTarget.panel)
            html += section("Appearance", this.hnpcHtml(content));

        if (entry.kind === "item") html += section("Item and icon", this.itemHtml(entry, content));
        if (content && content.fitTarget) html += section("Fit and texture", this.fitHtml(content));
        if (content && content.tagRig) html += section("Exhaust", this.tagHtml(content));
        if (content && content.trailer) html += section("Sword trail", this.trailHtml(content));
        if (content && content.rigTarget) html += section("Rig weights", this.rigHtml(content), false);
        if (entry.kind === "view")
            html += section("Dropped file",
                '<p class="mdl-note">This one is only being looked at: it is not on the server and nothing was written. Add it as a model if you want to keep it.</p>' +
                '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-view-keep">Add as a model</button>' +
                '<button class="mdl-btn small danger" id="mdl-view-drop">Forget it</button></div>');
        if (entry.kind === "custom") html += section("Custom model", this.customHtml(entry));
        if (entry.kind === "custom" && this.customSlot(entry)) html += section("Tabledata", this.xdtHtml(entry), false);
        if (entry.kind === "npc" || entry.kind === "hnpc" || entry.kind === "npctype")
            html += section("Player hair", this.hairHtml(content), false);
        if (entry.kind === "npc" || entry.kind === "hnpc" || entry.kind === "npctype")
            html += section("Player accessory", this.accessoryHtml(content), false);
        if (entry.kind === "npc" || entry.kind === "hnpc" || entry.kind === "npctype")
            html += section("Used by", this.usesHtml(entry), false);

        this.host.innerHTML = html;
        if (folds) this.unfold(folds);
        this.wire();
        fillIcons(this.host);
        if (again) this.host.scrollTop = scroll;
    }

    /*
     * The clips, with the ones usually wanted up front.
     *
     * A body carries well over two hundred of them -- every emote, dance,
     * weapon set, swim and rope animation the game owns -- and a wall of two
     * hundred buttons is not a list anybody reads. The familiar handful sits
     * out in the open; the rest is behind a fold with a box to filter it,
     * which turns "has this one got a dance?" into typing three letters.
     */
    clipsHtml(clips, playing, common) {
        const one = c => '<button class="mdl-btn small clip' + (c === playing ? " on" : "") +
            '" data-clip="' + esc(c) + '">' + esc(c) + "</button>";
        const upto = common === undefined ? clips.length : Math.max(0, common | 0);

        let h = '<div class="mdl-clips">';
        for (const c of clips.slice(0, upto)) h += one(c);
        h += "</div>";

        const rest = clips.slice(upto);
        if (!rest.length) return h;

        h += '<details class="mdl-more"><summary>' + rest.length + ' more the body knows</summary>' +
             '<input class="mdl-input clipfind" placeholder="Filter" type="search">' +
             '<div class="mdl-clips find">';
        for (const c of rest) h += one(c);
        return h + "</div></details>";
    }

    partsHtml(parts) {
        if (!parts.length) return '<p class="mdl-note">No drawable parts.</p>';
        let h = '<table class="mdl-kv parts"><tr><th>Part</th><th>Tris</th><th>Material</th></tr>';
        for (const p of parts)
            h += "<tr><td>" + esc(p.name) + (p.skinned ? ' <span class="tag">skinned</span>' : "") + "</td><td>" + fmtNum(p.tris) + "</td><td>" + esc(p.material) + "</td></tr>";
        return h + "</table>";
    }

    matsHtml(mats, content) {
        if (!mats.length) return '<p class="mdl-note">No materials.</p>';
        let h = "";
        const OC = this.ctx.custom.OC;
        const swappable = !!(content && content.swapTarget);
        const shadeable = !!(content && content.shaderTarget);
        const swaps = (content && content.swaps) || {};
        const shaders = (content && content.shaders) || {};
        // the export button says which row it belongs to, and the rows are this
        // list, so the list is kept for as long as the panel is on screen
        this.mats = mats;
        for (let i = 0; i < mats.length; i++) {
            const m = mats[i];
            const map = OC.mapOf(m.mat);
            const thumb = map ? this.ctx.stage.textureThumb(map) : null;
            const img = map && map.image ? map.image.width + " x " + map.image.height : "no texture";
            const key = (swappable || shadeable) ? OC.texKeyOf(m.mat) : "";
            h += '<div class="mdl-matrow">' +
                 (thumb ? '<img src="' + thumb + '">' : '<span class="noimg"></span>') +
                 "<div><b>" + esc(m.name || "(unnamed)") + "</b><span>" + esc(m.type) + " . " + esc(img) + "</span>" +
                 "<span>" + (m.mat.transparent ? "transparent" : "opaque") + (m.mat.side === 2 ? ", double sided" : "") + ", " + m.uses + " part" + (m.uses === 1 ? "" : "s") + esc(tint(m.mat)) + "</span>" +
                 (key && swappable ? this.swapHtml(key, swaps[key] || "") : "") +
                 (key && shadeable ? this.shaderHtml(key, shaders[key] || "", m.mat) : "") +
                 (content && content.viewMats ? this.viewPickHtml(i, m.mat) : "") +
                 (map ? '<button class="mdl-btn small matexp" data-mat="' + i + '">Export texture</button>' : "") +
                 "</div></div>";
        }
        if (swappable && !mats.some(m => OC.texKeyOf(m.mat)))
            h += '<p class="mdl-note">None of these name a texture to key a swap on: either the material has none, or an uploaded one is already standing in for it.</p>';
        return h;
    }

    /*
     * The picker on a dropped model's material row. A dropped file is only
     * looked at, so the choice is not keyed on a texture name and is not
     * saved: a picture off the shelf, one picked from disk (read in the
     * browser, never uploaded), or whatever the file authored.
     */
    viewPickHtml(index, mat) {
        const worn = mat.map && mat.map.name ? mat.map.name : "";
        const authored = mat.userData && mat.userData.ffViewAuthored;
        const opts = ['<option value="">' + (authored ? "as the file authored it" : (worn ? esc(worn) : "as loaded, no texture")) + "</option>"];
        for (const t of this.ctx.custom.textureList())
            opts.push('<option value="' + esc(t.name) + '">' + esc(t.name) + "</option>");
        opts.push('<option value="__file">Pick a picture from disk...</option>');
        return '<label class="matpick"><span>Texture</span><select class="mdl-input matview" data-mat="' +
               index + '">' + opts.join("") + "</select></label>";
    }

    // The other picker on a material row: which of the game's own shaders to
    // draw it with. The list comes from the engine, so it can only ever offer
    // what the engine can actually build.
    shaderHtml(key, chosen, mat) {
        const OC = this.ctx.custom.OC;
        const slot = mat && mat.userData ? mat.userData.ffSlot : null;
        const was = (slot && slot.shader) ? slot.shader : "the shader it ships with";
        const opts = ['<option value="">' + esc(was) + " (as shipped)</option>"];
        for (const sh of OC.CHAR_SHADERS || [])
            opts.push('<option value="' + esc(sh.id) + '"' + (sh.id === chosen ? " selected" : "") + ">" + esc(sh.label) + "</option>");
        return '<label class="matpick"><span>Shader</span><select class="mdl-input matshader" data-shader="' +
               esc(key) + '">' + opts.join("") + "</select></label>";
    }

    // The picker on a material row: what to draw it with instead of the texture
    // it came out of the bundle with.
    swapHtml(key, chosen) {
        const opts = ['<option value="">' + esc(key) + " (as shipped)</option>"];
        let known = false;
        for (const t of this.ctx.custom.textureList()) {
            if (t.name === chosen) known = true;
            opts.push('<option value="' + esc(t.name) + '"' + (t.name === chosen ? " selected" : "") + ">" + esc(t.name) + "</option>");
        }
        if (chosen && !known) opts.push('<option value="' + esc(chosen) + '" selected>' + esc(chosen) + "</option>");
        return '<label class="matpick"><span>Texture</span><select class="mdl-input matswap" data-swap="' +
               esc(key) + '">' + opts.join("") + "</select></label>";
    }

    /*
     * Dressing a human NPC. Every row is a pick, not a file name: the server
     * turns "this item" into the mesh and texture the NPC table wants, and says
     * what the look is now, which is what gets drawn. Nothing is written until
     * the look is kept.
     */
    hnpcHtml(content) {
        const t = content.hnpcTarget;
        const p = t.panel;
        const stored = p.stored || {};
        const items = this.ctx.items || [];
        const gender = p.gender === 2 ? 2 : 1;

        const where = t.scope === "type"
            ? "this NPC only, over the look it shares"
            : "everyone wearing this look";
        let h = p.own
            ? '<p class="mdl-note">A look made here, number ' + (p.num | 0) + ". Nothing in the tabledata backs it: what is set below is the whole of it, " +
              "and an NPC wears it by naming that number.</p>"
            : '<p class="mdl-note">Saved for ' + esc(where) + ". The tabledata stays as it is; only the pieces changed here are stored.</p>";

        if (p.own)
            h += '<div class="mdl-frow"><label>Name</label>' +
                 '<input class="mdl-input" id="mdl-hnpc-name" maxlength="48" value="' + esc(p.label || "") + '">' +
                 '<button class="mdl-btn small" id="mdl-hnpc-rename">Rename</button></div>';

        if (t.scope === "type") h += this.wearsHtml(p);

        const pick = (id, label, options, chosen, disabled) => {
            let o = "";
            for (const opt of options)
                o += '<option value="' + esc(String(opt[0])) + '"' + (String(opt[0]) === String(chosen) ? " selected" : "") + ">" + esc(opt[1]) + "</option>";
            return '<div class="mdl-frow"><label>' + esc(label) + '</label><select class="mdl-input hnpcfield" data-hnpc="' + id + '"' +
                (disabled ? " disabled" : "") + ">" + o + "</select></div>";
        };

        const styleOpts = list => list.map(s => [s.style, s.style + " . " + s.mesh]);

        h += pick("gender", "Body", [[0, "as the table has it"], [1, "male"], [2, "female"]],
                  Number(p.look.iGender || 0));
        h += pick("face", "Face", styleOpts(p.styles.face), this.styleOf(p, "face"));
        h += pick("hair", "Hair", styleOpts(p.styles.hair), this.styleOf(p, "hair"), p.hatRank === 2);
        if (p.hatRank === 2)
            h += '<p class="mdl-note">The hat this one wears takes the hair away. Take it off to choose one, and pick the hair again afterwards.</p>';

        // the pieces are picked from a list with their artwork on it, not from a
        // dropdown of several hundred names
        this.slotRows = {};
        for (const slot of ["shirt", "pants", "shoes", "hat", "glass", "weapon", "weaponL", "back"]) {
            const worn = p.worn[slot] || null;
            const mesh = String(p.look[SLOT_MESH[slot]] || "");
            const rows = [{ value: "", label: "nothing", icon: null }];
            if (mesh && !worn) rows.push({ value: MESH_PICK, label: mesh, icon: null, note: "only an NPC has this" });
            for (const it of items)
                if (it.type === SLOT_TYPE[slot] && (!it.gender || it.gender === gender))
                    rows.push({ value: it.id, label: it.label, icon: it.icon || null, note: it.level > 1 ? "level " + it.level : "" });

            const chosen = worn ? String(worn.id) : (mesh ? MESH_PICK : "");
            const on = rows.find(r => String(r.value) === chosen) || rows[0];
            this.slotRows[slot] = { rows, chosen };
            h += '<div class="mdl-frow"><label>' + esc(SLOT_LABEL[slot]) + "</label>" +
                 '<button class="mdl-input pickbtn" data-pick="' + slot + '">' + iconImg(on.icon, "pickicon") +
                 "<span>" + esc(on.label) + "</span></button></div>";
        }

        h += this.numRow("Skin", "iSkinColor", p.look.iSkinColor, 0, 19);
        h += this.numRow("Hair colour", "iHairColor", p.look.iHairColor, 0, 19);
        h += this.rgbRow("Exact hair", "iHairColorRGB", p.look.iHairColorRGB);
        h += this.rgbRow("2nd hair", "iHairColor2", p.look.iHairColor2);
        h += this.rgbRow("Eye colour", "iEyeColor", p.look.iEyeColor);
        h += this.rgbRow("2nd eye", "iEyeColor2", p.look.iEyeColor2);
        h += '<p class="mdl-note">Off means the swatch above for the exact hair colour, and one colour only for the ' +
             "second ones: the second hair colour paints the back and underneath and runs into the first at the front, " +
             "and the second eye colour gives one iris its own.</p>";
        if (!p.eyesTintable)
            h += '<p class="mdl-note">This face has its eyes painted into it, so no eye colour reaches them. ' +
                 "Pick a face from the list above and they become colourable.</p>";
        h += this.numRow("Height", "iHeight", p.look.iHeight, 0, 4);
        h += this.numRow("Build", "iShape", p.look.iShape, 0, 2);

        const taken = Object.keys(stored).length;
        h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-hnpc-save">Keep this look</button>' +
             (p.own
                 ? '<button class="mdl-btn small danger" id="mdl-hnpc-drop">Delete this look</button>'
                 : '<button class="mdl-btn small" id="mdl-hnpc-revert">Back to the table</button>') +
             '<button class="mdl-btn small" id="mdl-hnpc-clone">Make a copy</button>' +
             '<span class="mdl-note" id="mdl-hnpc-state">' +
             (p.own
                 ? taken + " field" + (taken === 1 ? "" : "s") + " set"
                 : (taken ? taken + " field" + (taken === 1 ? "" : "s") + " taken over" : "nothing taken over yet")) +
             "</span></div>";
        h += '<p class="mdl-note">A copy becomes a look of its own, dressed exactly as this one is right now -- including a change ' +
             "being tried out that has not been kept.</p>";
        return h;
    }

    /*
     * Which shared look one NPC wears. A type normally wears whatever its own
     * table row names; pointing it at another one is stored beside its other
     * properties, which is how an NPC is moved onto a look made here without
     * the tabledata being rewritten.
     */
    wearsHtml(p) {
        const chars = this.ctx.characters;
        const looks = (chars && chars.hnpcs) || [];
        const wears = Number(p.wears || 0);
        let o = '<option value="0"' + (wears ? "" : " selected") + ">the one its table row names</option>";
        for (const l of looks)
            o += '<option value="' + (l.num | 0) + '"' + (wears === (l.num | 0) ? " selected" : "") + ">" +
                 esc(l.label) + " . " + (l.num | 0) + (l.own ? " . made here" : "") + "</option>";
        return '<div class="mdl-frow"><label>Look worn</label>' +
               '<select class="mdl-input" id="mdl-hnpc-wears">' + o + "</select></div>";
    }

    /*
     * A colour that may not be there at all. The button is what says whether it
     * is: turning it off stores 0, which is how every one of these fields says
     * "fall back to the other one".
     */
    rgbRow(label, field, value) {
        const v = Number(value || 0) & 0xffffff;
        const on = v > 0;
        return '<div class="mdl-frow"><label>' + esc(label) + "</label>" +
            '<input type="color" class="hnpcrgb" data-hnpc="rgb:' + field + '" value="' +
            hexOf(on ? v : 0x808080) + '"' + (on ? "" : " disabled") + ">" +
            '<button class="mdl-btn small' + (on ? " on" : "") + '" data-hnpcrgb="' + field + '">' +
            (on ? "on" : "off") + "</button></div>";
    }

    numRow(label, field, value, lo, hi) {
        const v = Number(value || 0);
        return '<div class="mdl-frow"><label>' + esc(label) + '</label>' +
            '<input type="range" class="hnpcnum" data-hnpc="num:' + field + '" min="' + lo + '" max="' + hi + '" step="1" value="' + v + '">' +
            '<span class="val">' + v + "</span></div>";
    }

    /* What a colour starts at when it is switched on: the one it stands in for,
     * or a step away from it for a second colour. */
    seedColor(t, field) {
        const c = hnpcColors((t.panel && t.panel.look) || {}, this.ctx.palettes);
        if (field === "iHairColorRGB") return packRgb(c.hair) || 0x808080;
        if (field === "iHairColor2") return seedSecond(c.hair);
        if (field === "iEyeColor") return 0x2a6fa8;
        if (field === "iEyeColor2") return seedSecond(c.eye);
        return 0x808080;
    }

    /* How much has been taken over, refreshed on its own: a colour kept while
     * it is being worked on leaves the rest of the panel where it is. */
    hnpcState(content) {
        const t = content && content.hnpcTarget;
        const el = this.host.querySelector("#mdl-hnpc-state");
        if (!t || !t.panel || !el) return;
        const taken = Object.keys(t.panel.stored || {}).length;
        el.textContent = t.panel.own
            ? taken + " field" + (taken === 1 ? "" : "s") + " set"
            : (taken ? taken + " field" + (taken === 1 ? "" : "s") + " taken over" : "nothing taken over yet");
    }

    // Which style a head is wearing, found by the mesh stem the row names: the
    // row keeps the resolved file, the picker offers the style behind it.
    styleOf(panel, which) {
        const mesh = String(panel.look[which === "hair" ? "strHairMesh" : "strFaceMesh"] || "");
        const stem = mesh.replace(/_type0[12].nif$/i, "").toLowerCase();
        const hit = (which === "hair" ? panel.styles.hair : panel.styles.face)
            .find(s => s.mesh.toLowerCase() === stem);
        return hit ? hit.style : "";
    }

    npcHtml(content) {
        const t = content.npcTarget || {};
        const where = t.scope === "type" ? "this NPC only" : "every NPC drawn with this model";
        let h = '<p class="mdl-note">Saved for ' + esc(where) + ". The table says " + dim(t.base) +
            "; a size set on a single NPC by the server still wins.</p>";
        h += '<div class="mdl-frow"><label>Size</label>' +
            '<input type="range" id="mdl-npc-scale" min="0.1" max="5" step="0.01" value="' + t.scale + '">' +
            '<input class="mdl-input num fitnum" type="number" id="mdl-npc-scalenum" min="0.1" max="20" step="0.01" value="' + t.scale + '"></div>';
        h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-npc-save">Save size</button>' +
            '<button class="mdl-btn small" id="mdl-npc-reset">Back to the table</button>' +
            '<span class="mdl-note" id="mdl-npc-state">not saved yet</span></div>';
        return h;
    }

    /*
     * Lifting this character's hair for the players.
     *
     * Only a modelled character has hair to lift: a human NPC is dressed out of
     * the player wardrobe, so its hair IS a style already and copying it would
     * only make a second row saying the same thing.
     */
    hairHtml(content) {
        if (content && content.hnpcTarget)
            return '<p class="mdl-note">This one is dressed from the player wardrobe, so the hair on it is ' +
                   "already a style a player can pick. Nothing to lift.</p>";
        return '<p class="mdl-note">Take the hair off this character and keep it as a model, then fit it to a ' +
               "body and hand it to the players as a hair style of their own. You choose which pieces of the " +
               "character are the hair on the next screen.</p>" +
               '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-hair-extract">Extract hair for player</button></div>';
    }

    /*
     * Lifting anything else off this character for the players: the hat it
     * has on, the thing on its back, what it holds. The same road as the
     * hair, only the piece ends up as an item in the slot you choose rather
     * than a hair style.
     */
    accessoryHtml(content) {
        if (content && content.hnpcTarget)
            return '<p class="mdl-note">This one is dressed from the player wardrobe, so everything on it is ' +
                   "already an item a player can wear. Nothing to lift.</p>";
        const slots = [["hat", "Hat"], ["glass", "Glasses"], ["back", "Back"], ["weapon", "Weapon"]];
        return '<p class="mdl-note">Take a piece of this character -- its hat, its glasses, what it carries on its ' +
               "back or in its hand -- keep it as a model, fit it to a body and hand it to the players as an item " +
               "of that slot. You choose which pieces of the character it is on the next screen.</p>" +
               '<div class="mdl-frow"><label>Worn as</label><select class="mdl-input" id="mdl-acc-slot">' +
               slots.map(sl => '<option value="' + sl[0] + '">' + sl[1] + "</option>").join("") + "</select></div>" +
               '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-acc-extract">Extract accessory for player</button></div>';
    }

    usesHtml(entry) {
        const model = entry.kind === "npctype" ? entry.model : entry;
        const list = (model && model.types) || [];
        if (!list.length) return '<p class="mdl-note">Nothing in the NPC table uses this look.</p>';
        const chars = this.ctx.characters;
        let h = '<div class="mdl-uses">';
        for (const t of list) {
            const row = chars && chars.byType ? chars.byType[t] : null;
            h += '<button class="mdl-chip" data-type="' + t + '">' + esc((row && row.name) || ("NPC " + t)) + ' <i>#' + t + "</i></button>";
        }
        return h + "</div>" + (model.uses > list.length ? '<p class="mdl-note">' + (model.uses - list.length) + " more not listed.</p>" : "");
    }

    /*
     * The item as a row in the tabledata, rather than as a model.
     *
     * Two things here reach past the overlays and into xdt.json itself. A COPY
     * is a genuinely new item -- its own type/id, its own name, mesh and icon
     * rows -- which is how a variant gets made without touching the piece it
     * came from. And an ICON put here is a picture on the web host, named by
     * the item's own icon row (m_pstrIconUrl), which the browser client and
     * this site draw; the native client only knows bundles and keeps the old
     * one. Both change the tabledata the site reads, so the game server needs
     * its usual copy of it before it agrees the item exists.
     */
    itemHtml(entry, content) {
        const url = (entry.icon && entry.icon.url) || "";
        let h = '<div class="mdl-frow"><label>Icon</label>' + iconImg(entry.icon, "iconnow") +
            '<span class="mdl-note">' + (url ? esc(url) : "out of the game's own bundle") + "</span></div>";
        h += '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-ic-export">Export the icon</button>' +
             '<button class="mdl-btn small on" id="mdl-ic-replace">Replace the icon</button>' +
             (url ? '<button class="mdl-btn small" id="mdl-ic-clear">Back to the bundle icon</button>' : "") +
             '</div>';
        h += '<p class="mdl-note">A .png put here lands in the asset folder&#39;s icons/ and is written into this' +
             ' item&#39;s own icon row. The browser client and the site draw it; the native one keeps the bundle icon.</p>';
        h += '<div class="mdl-frow gap"><button class="mdl-btn small warn" id="mdl-item-clone">Make a copy of this item</button>' +
             '<span class="mdl-note">a new id at the end of the ' + esc(entry.typeName || "item") + ' table</span></div>';
        return h;
    }

    /*
     * The other items drawn with this piece's mesh, and the offer to write the
     * correction to all of them.
     *
     * A recolour is a row of its own over a model another row already uses, so
     * it hangs off the bone the same way and is weighted the same way: whatever
     * was wrong with one of them is wrong with the lot.
     *
     * `what` names what travels, and nothing else does: the texture picker in
     * the same section is a different save and stays on the one piece, which is
     * the whole point of a recolour.
     */
    matesHtml(mates, id, checked, what) {
        if (!mates || !mates.length) return "";
        const names = mates.map(m => m.name).join(", ");
        const few = mates.length > 5
            ? mates.slice(0, 5).map(m => m.name).join(", ") + " and " + (mates.length - 5) + " more"
            : names;
        return '<div class="mdl-frow"><label class="chk" title="' + esc(names) + '">' +
               '<input type="checkbox" id="' + id + '"' + (checked ? " checked" : "") + "> " +
               "apply the " + esc(what) + " to the " + mates.length + " other " +
               (mates.length === 1 ? "piece" : "pieces") + " on this model</label></div>" +
               '<p class="mdl-note">' + esc(few) + "</p>";
    }

    fitHtml(content) {
        const target = content.fitTarget || {};
        const body = target.gender === 2 ? "female body" : "male body";
        let head = "";
        if (target.custom) {
            head = '<p class="mdl-note">Saved on the model itself, per body (this is the ' + esc(body) +
                '). Its texture is the material further down.</p>';
        } else {
            const chosen = target.texture || "";
            const opts = ['<option value="">the texture in the bundle</option>'];
            for (const t of this.ctx.custom.textureList())
                opts.push('<option value="' + esc(t.name) + '"' + (t.name === chosen ? " selected" : "") + '>' + esc(t.name) + '</option>');
            if (chosen && !this.ctx.custom.textureList().some(t => t.name === chosen))
                opts.push('<option value="' + esc(chosen) + '" selected>' + esc(chosen) + '</option>');
            head = '<div class="mdl-frow"><label>Texture</label><select class="mdl-input" id="mdl-item-tex">' + opts.join("") + '</select></div>' +
                '<p class="mdl-note">Both are saved per body (this is the ' + esc(body) +
                ") and land in the game's asset folder, so every character wearing the piece picks them up.</p>";
        }

        if (!content.fitter) return head;

        // a garment has no bone to hang off, so say what the sliders reach
        if (target.skinned)
            head += '<p class="mdl-note">This piece is sewn to the body: the whole garment is moved over' +
                ' the character as one, so it keeps bending with them, and Size grows it around its own' +
                ' middle rather than around the floor.</p>';

        const fit = content.fitter.get();
        const row = (label, field, index, min, max, step, value) =>
            '<div class="mdl-frow"><label>' + esc(label) + '</label>' +
            '<input type="range" data-fit="' + field + '" data-fi="' + index + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '">' +
            '<input class="mdl-input num fitnum" type="number" data-fit="' + field + '" data-fi="' + index + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '"></div>';

        let h = head;
        h += row("Right", "pos", 0, -0.5, 0.5, 0.002, fit.pos[0]);
        h += row("Up", "pos", 1, -0.5, 0.5, 0.002, fit.pos[1]);
        h += row("Forward", "pos", 2, -0.5, 0.5, 0.002, fit.pos[2]);
        h += row("Pitch", "rot", 0, -180, 180, 1, fit.rot[0]);
        h += row("Yaw", "rot", 1, -180, 180, 1, fit.rot[1]);
        h += row("Roll", "rot", 2, -180, 180, 1, fit.rot[2]);
        h += row("Size", "scale", 0, 0.2, 3, 0.01, fit.scale);
        h += this.matesHtml(target.mates, "mdl-fit-also", this.fitAlso, "fit");
        if (target.mates && target.mates.length && !target.custom)
            h += '<p class="mdl-note">Only the seven numbers above travel. The texture stays on this piece.</p>';
        h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-fit-save">Save fit</button>' +
             '<button class="mdl-btn small" id="mdl-fit-both">Save for both bodies</button>' +
             '<button class="mdl-btn small" id="mdl-fit-reset">Reset</button>' +
             '<span class="mdl-note" id="mdl-fit-state">not saved yet</span></div>';
        return h;
    }

    /*
     * The ribbon a swung blade drags.
     *
     * Every melee model carries two no-draw tag nodes -- Stag01 at the tip,
     * Stag02 at the base -- and while a swing plays the client hangs a strip
     * off that pair: five edge lines a frame into a ring buffer, bowed outwards
     * by a fast swing, drawn with the game's swordtail gradient. The game gave
     * all seven hundred weapons the SAME pink additive streak; this is the
     * per-weapon version of it, and every number here is one the client already
     * had as a constant.
     *
     * What is on the mannequin is that same code with these numbers, kept on
     * rather than pulsed by a swing, so it can be looked at while it is tuned.
     * Only a weapon swung by hand has the tag nodes, so this is the only place
     * the section appears.
     */
    trailHtml(content) {
        const t = content.trailer.get();
        const stored = !!(content.trailTarget && content.trailTarget.stored);

        const row = (label, field, min, max, step, value, note) =>
            '<div class="mdl-frow"><label>' + esc(label) + '</label>' +
            '<input type="range" data-trail="' + field + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '">' +
            '<input class="mdl-input num fitnum" type="number" data-trail="' + field + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + value + '">' +
            (note ? '<span class="mdl-note">' + esc(note) + "</span>" : "") + "</div>";

        const tags = (content.trailTarget && content.trailTarget.tags) | 0;
        const placed = content.trailer.placed();
        let h = '<p class="mdl-note">Drawn on the mannequin the whole time so it can be' +
            ' looked at; in game it only appears while a swing is playing.</p>';
        if (tags < 2 && !placed)
            h += '<p class="mdl-note warn">This model carries no Stag01 / Stag02 pair for the ribbon to' +
                ' hang off. Tick "place the two points myself" below to give it one.</p>';

        h += '<div class="mdl-frow"><label>Trail</label><label class="chk">' +
             '<input type="checkbox" id="mdl-trail-on"' + (t.on ? " checked" : "") + "> this weapon drags one</label></div>";
        h += '<div class="mdl-frow"><label>Colour</label>' +
             '<input type="color" id="mdl-trail-col" value="' + esc(t.color) + '">' +
             '<input class="mdl-input num" id="mdl-trail-hex" maxlength="7" value="' + esc(t.color) + '">' +
             '<span class="mdl-note">#ffb9f3 is the game\'s own</span></div>';
        h += row("Brightness", "bright", 0, 8, 0.05, t.bright, "2 = the game's own doubling");
        h += row("Width", "width", 0.05, 4, 0.05, t.width, "1 = tip to base");
        h += row("Length", "len", 4, 90, 1, t.len, "edge lines kept");
        h += row("Arc", "arc", 0, 6, 0.05, t.arc, "how far a fast swing bows out");

        const blends = [["add", "adds light"], ["alpha", "see through"]];
        let opts = "";
        for (const [key, word] of blends)
            opts += '<option value="' + key + '"' + (t.blend === key ? " selected" : "") + ">" + esc(word) + "</option>";
        h += '<div class="mdl-frow"><label>Blend</label><select class="mdl-input" id="mdl-trail-blend">' + opts +
             '</select><span class="mdl-note">a dark trail needs the see-through one</span></div>';

        const texs = ['<option value="">the game&#39;s swordtail gradient</option>'];
        let known = false;
        for (const one of this.ctx.custom.textureList()) {
            if (one.name === t.tex) known = true;
            texs.push('<option value="' + esc(one.name) + '"' + (one.name === t.tex ? " selected" : "") + ">" + esc(one.name) + "</option>");
        }
        if (t.tex && !known) texs.push('<option value="' + esc(t.tex) + '" selected>' + esc(t.tex) + "</option>");
        h += '<div class="mdl-frow"><label>Texture</label><select class="mdl-input" id="mdl-trail-tex">' + texs.join("") + "</select></div>";

        h += '<div class="mdl-frow"><label>Points</label><label class="chk">' +
             '<input type="checkbox" id="mdl-trail-place"' + (placed ? " checked" : "") + "> place the two points myself</label></div>";
        // the rows are always here and only hidden, so ticking the box does not
        // have to redraw the panel -- a redraw comes from the server and would
        // throw away everything else in this section that is not saved yet
        // the reach is the model's own: these are measured against the weapon's
        // geometry, and the models are authored in units that differ by orders
        // of magnitude -- a fixed range either cannot reach the tip of a big
        // blade or moves a small one in a single pixel
        const pts = content.trailer.points();
        const reach = content.trailer.reach();
        const step = Math.max(0.001, Math.round(reach / 400 * 1000) / 1000);
        const axis = ["Right", "Up", "Forward"];
        h += '<div id="mdl-trail-pts" class="mdl-ptblock' + (placed ? "" : " off") + '">';
        for (const [which, word] of [["tip", "Top"], ["base", "Bottom"]]) {
            h += '<div class="mdl-tag"><div class="mdl-frow"><label>' + word + " of the ribbon</label></div>";
            for (let a = 0; a < 3; a++)
                h += '<div class="mdl-frow"><label>' + axis[a] + "</label>" +
                    '<input type="range" data-pt="' + which + '" data-pa="' + a + '" min="' + -reach + '" max="' + reach + '" step="' + step + '" value="' + pts[which][a] + '">' +
                    '<input class="mdl-input num fitnum" type="number" data-pt="' + which + '" data-pa="' + a + '" min="-200" max="200" step="' + step + '" value="' + pts[which][a] + '"></div>';
            h += "</div>";
        }
        h += '<p class="mdl-note">In the held weapon\'s own space, drawn as two beads with a line' +
             ' between them. The sliders reach ' + reach + ' either way, which is this model\'s own size;' +
             ' typing goes as far as 200. What is saved REPLACES the model\'s own pair' +
             (tags >= 2 ? ", which this model does have." : ".") + "</p></div>";

        h += '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-trail-swing">Swing it</button>' +
             '<button class="mdl-btn small on" id="mdl-trail-save">Save</button>' +
             '<button class="mdl-btn small" id="mdl-trail-off">Back to the game&#39;s own</button>' +
             '<span class="mdl-note" id="mdl-trail-state">' +
             (stored ? "saved" : "the game's own") + "</span></div>";
        return h;
    }

    /*
     * Where a ride burns.
     *
     * The points start as whatever the model carries -- the tag01/tag02 nodes
     * the game spawns the trail at -- so a ride that already burns opens with
     * its own points to nudge, and one that never did (every hovercar) opens
     * empty and takes as many as it needs. The effect column is the ES[] number
     * to burn there; left at 0 it is the one the ride's mesh name picks, which
     * is what the game does on its own.
     */
    tagHtml(content) {
        const rig = content.tagRig;
        const list = rig.get();
        const axis = ["Right", "Up", "Forward"];

        let h = '<p class="mdl-note">Drawn where the model says its exhaust is. What is saved' +
            ' REPLACES that list, so a ride with no point of its own can be given one.</p>';

        if (!list.length) h += '<p class="mdl-note">No point yet. This ride burns nothing.</p>';

        for (let i = 0; i < list.length; i++) {
            const p = list[i];
            h += '<div class="mdl-tag"><div class="mdl-frow"><label>Point ' + (i + 1) + '</label>' +
                '<span class="spacer"></span>' +
                '<button class="mdl-btn small danger" data-tagdel="' + i + '">Remove</button></div>';
            for (let a = 0; a < 3; a++)
                h += '<div class="mdl-frow"><label>' + axis[a] + '</label>' +
                    '<input type="range" data-tag="' + i + '" data-ax="' + a + '" min="-2" max="2" step="0.005" value="' + p.pos[a] + '">' +
                    '<input class="mdl-input num fitnum" type="number" data-tag="' + i + '" data-ax="' + a + '" min="-2" max="2" step="0.005" value="' + p.pos[a] + '"></div>';
            h += '<div class="mdl-frow"><label>Effect</label>' +
                '<input class="mdl-input num" type="number" data-tagfx="' + i + '" min="0" max="99999" step="1" value="' + (p.fx || 0) + '">' +
                '<span class="mdl-note">0 = ES[' + rig.fallback + '], the one the model picks</span></div></div>';
        }

        h += '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-tag-add">Add a point</button>' +
             '<button class="mdl-btn small on" id="mdl-tag-save">Save</button>' +
             '<button class="mdl-btn small" id="mdl-tag-reset">Back to the model&#39;s own</button>' +
             '<span class="mdl-note" id="mdl-tag-state">not saved yet</span></div>';
        return h;
    }

    /*
     * Skinned clothing that tears at a joint.
     *
     * Plenty of the original garments were weighted by hand and a few of them
     * badly: single vertices around an elbow or a knee left at a flat 1.0 on
     * the wrong side of the joint, so the sleeve spikes when the arm bends.
     * There is no fit to nudge for that -- the piece follows the body -- so the
     * repair is to borrow the blend from a garment that was weighted properly
     * and re-lay it over this one's own vertices.
     *
     * Only the bones INSIDE a limb are touched (upper arm / forearm / hand, and
     * thigh / calf / foot). A vertex holding any weight on the torso is left
     * exactly as it was, which is what keeps the collar, the shoulders and the
     * waist from moving. Trying it out draws it and writes nothing; the piece
     * only changes for the game once it is saved.
     */
    rigHtml(content) {
        const t = content.rigTarget;
        const body = t.gender === 2 ? "female body" : "male body";
        const items = this.ctx.items || [];
        const pool = items.filter(it => it.type === t.type && it.id !== t.id &&
                                        (!it.gender || it.gender === t.gender));

        const asked = t.preview && t.preview !== "none" ? t.preview.split(":") : null;
        const now = asked
            ? { id: asked[1], match: asked[2], joints: asked[3], strength: Number(asked[4]), band: asked[5] }
            : (t.preview === "none" ? { id: "" } : (t.saved || {}));

        const chosen = Number(now.id) ? String(now.id) : "";
        const opts = ['<option value="">nothing, draw it as the bundle has it</option>'];
        for (const it of pool)
            opts.push('<option value="' + it.id + '"' + (String(it.id) === chosen ? " selected" : "") + ">" +
                      esc(it.label) + "</option>");

        const named = id => {
            const hit = items.find(it => it.type === t.type && String(it.id) === String(id));
            return hit ? hit.label : ("item " + t.type + ":" + id);
        };

        const says = how => how.match === "smooth" ? "relaxed" : ("borrowing " + named(how.id));

        let state;
        if (asked) state = "trying it " + says(now) + ", not saved";
        else if (t.preview === "none") state = t.saved ? "drawn without it, not saved" : "nothing saved";
        else if (t.saved) state = "saved, " + says(t.saved);
        else state = "nothing saved";

        const method = now.match || "smooth";

        let h = '<p class="mdl-note">For a piece that tears or spikes where it bends. Plenty of the original ' +
            'clothing was weighted by hand with every vertex pinned to one bone and nothing blended between them, ' +
            'so a shoulder pulls apart and an elbow folds like a hinge. Relaxing evens those out using the piece\'s ' +
            'own shape; borrowing takes the blend from a garment that was weighted properly instead.</p>';

        h += this.rigPick("Method", "match", method, [
            ["smooth", "relax this piece's own weights"],
            ["limb", "borrow, matched along the limb"],
            ["surface", "borrow, matched at the nearest point"]
        ]);
        h += '<div class="mdl-frow"><label>Borrow from</label>' +
             '<select class="mdl-input" id="mdl-rig-ref"' + (pool.length ? "" : " disabled") + ">" +
             opts.join("") + "</select></div>";
        h += this.rigPick("Where", "joints", now.joints || "whole", [
            ["whole", "everywhere the piece bends"],
            ["elbows", "elbows and knees only"],
            ["all", "the limbs, wrists and ankles included"]
        ]);
        h += this.rigPick("Blend", "band", now.band || "even", [
            ["even", "as it comes out"],
            ["tight", "tighter, keeps more of the shape"],
            ["soft", "softer, rounder at the bend"]
        ]);
        const strength = now.strength > 0 ? now.strength : 1;
        h += '<div class="mdl-frow"><label>Strength</label>' +
             '<input type="range" id="mdl-rig-strength" min="0.1" max="1" step="0.05" value="' + strength + '">' +
             '<span class="mdl-note" id="mdl-rig-amount">' + Math.round(strength * 100) + "%</span></div>";
        const spread = now.spread > 0 ? now.spread : 2;
        h += '<div class="mdl-frow"><label>Spread</label>' +
             '<input type="range" id="mdl-rig-spread" min="1" max="8" step="1" value="' + spread + '">' +
             '<span class="mdl-note" id="mdl-rig-rings">' + spread + " rings</span></div>";
        h += this.matesHtml(t.mates, "mdl-rig-also", this.rigAlso, "fix");
        h += '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-rig-try">Try to fix</button>' +
             '<button class="mdl-btn small on" id="mdl-rig-save">Save</button>' +
             '<button class="mdl-btn small" id="mdl-rig-off">Back to the bundle</button>' +
             '<span class="mdl-note" id="mdl-rig-state">' + esc(state) + "</span></div>";
        h += '<p class="mdl-note">Relaxing needs nothing to borrow from and cannot pull a limb out of shape, so it is ' +
             'the one to reach for first; borrowing is for a piece whose own weights are too coarse to relax into ' +
             'anything. If an arm comes out thin or twisted, the blend has been carried too far down it: try Tight, ' +
             'a lower strength, or the other way of matching. Saved per body (this is the ' + esc(body) + ') and ' +
             'read by the web client when it dresses anybody wearing the piece. The downloadable client cannot do ' +
             'it: it hands the mesh to Unity with the weights the bundle carries.</p>';
        return h;
    }

    rigValue(field, fallback) {
        const el = this.host.querySelector('select.rigopt[data-rig="' + field + '"]');
        return el ? el.value : fallback;
    }

    rigPick(label, field, chosen, options) {
        let o = "";
        for (const [value, text] of options)
            o += '<option value="' + esc(value) + '"' + (value === chosen ? " selected" : "") + ">" + esc(text) + "</option>";
        return '<div class="mdl-frow"><label>' + esc(label) + '</label>' +
               '<select class="mdl-input rigopt" data-rig="' + field + '">' + o + "</select></div>";
    }

    /* The slot a custom model is worn on, or null when it is not an item. */
    customSlot(entry) {
        const meta = ((this.ctx.custom.props[entry.name] || {}).meta) || {};
        if ((meta.kind || "prop") !== "item") return null;
        const slot = meta.slot || "hat";
        return ["hair", "hat", "glass", "back", "weapon"].indexOf(slot) >= 0 ? slot : null;
    }

    /*
     * The form behind "Show JSON schema": what the item row would say about
     * itself beyond its mesh. The weapon style is the one already on the model
     * (Held as, above), so it is not asked twice.
     */
    xdtHtml(entry) {
        const slot = this.customSlot(entry);
        const label = String(entry.label || entry.name || "");
        let h = '<div class="mdl-frow"><label>Name</label><input class="mdl-input" id="mdl-xdt-name" maxlength="' + (slot === "hair" ? 32 : 64) + '" value="' + esc(slot === "hair" ? label.toUpperCase().slice(0, 32) : label.slice(0, 64)) + '"></div>';
        if (slot === "hair") {
            h += '<div class="mdl-frow"><label class="chk"><input type="checkbox" id="mdl-xdt-male" checked> offer it to male characters</label></div>' +
                 '<div class="mdl-frow"><label class="chk"><input type="checkbox" id="mdl-xdt-female" checked> offer it to female characters</label></div>';
        } else {
            h += '<div class="mdl-frow"><label>Worn by</label><select class="mdl-input" id="mdl-xdt-sex">' + options(SEXES, 0) + "</select></div>" +
                 '<div class="mdl-frow"><label>Level</label><input class="mdl-input num" id="mdl-xdt-level" type="number" min="1" max="36" step="1" value="1"></div>';
            if (slot === "hat")
                h += '<div class="mdl-frow"><label>The hair</label><select class="mdl-input" id="mdl-xdt-hattype">' + options(HAT_TYPES, 0) + "</select></div>";
        }
        h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-xdt-json">Show JSON schema</button></div>' +
             '<p class="mdl-note">The rows the tabledata would take for this model, in the table of its slot, with the numbers ' +
             "they would carry, ready to copy. Nothing is written.</p>";
        return h;
    }

    customHtml(entry) {
        const custom = this.ctx.custom;
        const p = custom.props[entry.name] || {};
        const meta = p.meta || {};
        const mats = custom.materials(entry.name);
        const texes = custom.textureList();
        const kinds = custom.shaderKinds();

        let h = '<div class="mdl-frow"><label>Kind</label><select class="mdl-input" id="mdl-kind">' +
            this.ctx.kindOptions(meta.kind || "prop") + "</select></div>";
        if ((meta.kind || "prop") === "item") {
            const slots = [["hat", "Hat"], ["glass", "Glasses"], ["weapon", "Weapon"], ["back", "Back"], ["hair", "Hair"]];
            h += '<div class="mdl-frow"><label>Worn on</label><select class="mdl-input" id="mdl-slot">' +
                slots.map(sl => '<option value="' + sl[0] + '"' + ((meta.slot || "hat") === sl[0] ? " selected" : "") + ">" + sl[1] + "</option>").join("") +
                "</select></div>";
            if ((meta.slot || "hat") === "weapon") {
                    h += '<div class="mdl-frow"><label>Held as</label><select class="mdl-input" id="mdl-anistyle">' +
                    options(ANI_STYLES, meta.aniStyle | 0) + "</select></div>" +
                    '<p class="mdl-note">Which set of clips the body uses for it, the way a weapon\'s equip type picks one in game.</p>';
            }
        }
        h += '<div class="mdl-frow"><label>Scale</label><input class="mdl-input num" id="mdl-scale" type="number" step="0.05" min="0.01" value="' + (meta.scale || 1) + '"><button class="mdl-btn small" id="mdl-scale-go">Apply</button></div>';
        h += '<p class="mdl-note">Applying rescales the stored mesh, so the map editor places it at the new size.</p>';

        for (const m of mats) {
            const opts = ['<option value="">no texture</option>'];
            for (const t of texes) opts.push('<option value="' + esc(t.name) + '"' + (t.name === m.texture ? " selected" : "") + ">" + esc(t.name) + "</option>");
            if (m.texture && !texes.some(t => t.name === m.texture)) opts.push('<option value="' + esc(m.texture) + '" selected>' + esc(m.texture) + "</option>");
            const kindOpts = kinds.map(k => '<option value="' + esc(k) + '"' + (k === m.shader ? " selected" : "") + ">" + esc(k) + "</option>").join("");

            h += '<div class="mdl-mat" data-mat="' + m.index + '">' +
                 '<div class="head">' + (m.thumb ? '<img src="' + m.thumb + '">' : '<span class="noimg"></span>') +
                 '<input class="mdl-input" data-f="name" value="' + esc(m.name) + '"></div>' +
                 '<div class="mdl-frow"><label>Shader</label><select class="mdl-input" data-f="shader">' + kindOpts + "</select></div>" +
                 '<div class="mdl-frow"><label>Texture</label><select class="mdl-input" data-f="texture">' + opts.join("") + "</select></div>" +
                 '<div class="mdl-frow"><label>Tint</label><input type="color" data-f="color" value="' + esc(m.color) + '">' +
                 '<label class="chk"><input type="checkbox" data-f="doubleSide"' + (m.doubleSide ? " checked" : "") + "> both sides</label></div>" +
                 '<div class="mdl-frow"><label class="chk"><input type="checkbox" data-f="transparent"' + (m.transparent ? " checked" : "") + '> see through</label>' +
                 '<input type="range" min="0" max="1" step="0.05" data-f="opacity" value="' + m.opacity + '"><span class="val">' + m.opacity + "</span></div>" +
                 "</div>";
        }

        h += '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-addtex">Upload texture</button>' +
             '<button class="mdl-btn small warn" id="mdl-replace">Replace mesh</button>' +
             '<button class="mdl-btn small danger" id="mdl-delete">Delete model</button></div>';
        if ((meta.kind || "prop") === "item" && meta.slot === "hair")
            h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-hair-fit">Fit it to a body</button></div>' +
                 '<p class="mdl-note">The window that puts it on a head and hands it to the players as a hair style.</p>';
        else if ((meta.kind || "prop") === "item" && ["hat", "glass", "back", "weapon"].indexOf(meta.slot || "hat") >= 0)
            h += '<div class="mdl-frow gap"><button class="mdl-btn small on" id="mdl-acc-fit">Fit it to a body</button></div>' +
                 '<p class="mdl-note">The window that puts it on a body, lets you nudge it against the animations, ' +
                 "and hands it to the players as an item of its slot.</p>";
        return h;
    }

    wire() {
        const host = this.host;
        const ctx = this.ctx;
        const entry = this.entry;

        const find = host.querySelector(".clipfind");
        if (find) find.addEventListener("input", () => {
            const want = find.value.trim().toLowerCase();
            host.querySelectorAll(".mdl-clips.find button.clip").forEach(b => {
                b.style.display = !want || b.dataset.clip.toLowerCase().indexOf(want) >= 0 ? "" : "none";
            });
        });

        host.querySelectorAll("button.clip").forEach(b => b.addEventListener("click", () => {
            if (this.content) this.content.playing = b.dataset.clip;
            if (this.content && this.content.play) this.content.play(b.dataset.clip);
            host.querySelectorAll("button.clip").forEach(o => o.classList.toggle("on", o === b));
        }));

        host.querySelectorAll("button[data-type]").forEach(b => b.addEventListener("click", () => {
            ctx.onNpcType(Number(b.dataset.type));
        }));

        const lift = host.querySelector("#mdl-hair-extract");
        if (lift) lift.addEventListener("click", () => ctx.onExtractHair(entry, this.content));

        const fitHair = host.querySelector("#mdl-hair-fit");
        if (fitHair) fitHair.addEventListener("click", () => ctx.onFitHair(entry.name));

        const liftAcc = host.querySelector("#mdl-acc-extract");
        if (liftAcc) liftAcc.addEventListener("click", () => {
            const sel = host.querySelector("#mdl-acc-slot");
            ctx.onExtractAccessory(entry, this.content, sel ? sel.value : "hat");
        });

        const fitAcc = host.querySelector("#mdl-acc-fit");
        if (fitAcc) fitAcc.addEventListener("click", () => ctx.onFitAccessory(entry.name));

        const xdtJson = host.querySelector("#mdl-xdt-json");
        if (xdtJson) xdtJson.addEventListener("click", async () => {
            const val = id => { const el = host.querySelector(id); return el ? el.value : ""; };
            const on = id => { const el = host.querySelector(id); return el ? el.checked : true; };
            const opts = {
                name: val("#mdl-xdt-name"),
                male: on("#mdl-xdt-male"), female: on("#mdl-xdt-female"),
                sex: Number(val("#mdl-xdt-sex")) | 0,
                level: Number(val("#mdl-xdt-level")) || 1,
                equipType: Number(val("#mdl-xdt-hattype")) | 0,
                aniStyle: Number(val("#mdl-anistyle")) | 0
            };
            if (!opts.name.trim()) { toast("Give the item a name.", "err"); return; }
            if (!opts.male && !opts.female) { toast("Pick at least one body to offer it to.", "err"); return; }
            xdtJson.disabled = true;
            try { await ctx.onXdtPlan(entry, this.customSlot(entry), opts); }
            catch (e) { toast("The rows could not be worked out: " + e.message, "err"); }
            xdtJson.disabled = false;
        });

        const keep = host.querySelector("#mdl-view-keep");
        if (keep) keep.addEventListener("click", () => ctx.onKeepViewed(entry));
        const drop = host.querySelector("#mdl-view-drop");
        if (drop) drop.addEventListener("click", () => ctx.onForgetViewed(entry));

        const del = host.querySelector("#mdl-delete");
        if (del) del.addEventListener("click", () => ctx.onDeleteCustom(entry));
        const rep = host.querySelector("#mdl-replace");
        if (rep) rep.addEventListener("click", () => ctx.onReplaceCustom(entry));
        const addtex = host.querySelector("#mdl-addtex");
        if (addtex) addtex.addEventListener("click", () => ctx.onUploadTexture());

        const content = this.content;
        const texSel = host.querySelector("#mdl-item-tex");
        if (texSel && content) texSel.addEventListener("change", async () => {
            texSel.disabled = true;
            try { await ctx.onItemTexture(content, texSel.value); }
            catch (err) { toast(err.message, "err"); texSel.disabled = false; }
        });

        host.querySelectorAll("select.matswap").forEach(sel => sel.addEventListener("change", async () => {
            sel.disabled = true;
            try { await ctx.onSwapTexture(content, sel.dataset.swap, sel.value); }
            catch (err) { toast(err.message, "err"); sel.disabled = false; }
        }));

        host.querySelectorAll("select.matview").forEach(sel => sel.addEventListener("change", async () => {
            const m = (this.mats || [])[Number(sel.dataset.mat)];
            if (!m) return;
            const apply = async pick => {
                sel.disabled = true;
                try { await ctx.onViewTexture(content, m.mat, pick); }
                catch (err) { toast(err.message, "err"); sel.disabled = false; }
            };
            if (sel.value !== "__file") { await apply(sel.value); return; }
            const input = document.createElement("input");
            input.type = "file";
            input.accept = "image/*";
            input.addEventListener("change", () => { if (input.files && input.files[0]) apply(input.files[0]); else sel.value = ""; });
            input.click();
        }));

        host.querySelectorAll("select.matshader").forEach(sel => sel.addEventListener("change", async () => {
            sel.disabled = true;
            try { await ctx.onSwapShader(content, sel.dataset.shader, sel.value); }
            catch (err) { toast(err.message, "err"); sel.disabled = false; }
        }));

        host.querySelectorAll("button.matexp").forEach(btn => btn.addEventListener("click", () => {
            const m = (this.mats || [])[Number(btn.dataset.mat)];
            if (m) ctx.onExportTexture(m);
        }));

        if (content && content.hnpcTarget && content.hnpcTarget.panel) {
            const state = host.querySelector("#mdl-hnpc-state");
            const say = msg => { if (state) state.textContent = msg; };

            const edit = async (what, el, keepPanel) => {
                if (el) el.disabled = true;
                if (!keepPanel) say("drawing...");
                try {
                    await ctx.onHnpcEdit(content, what, keepPanel);
                    return true;
                } catch (err) {
                    toast(err.message, "err");
                    say("not changed");
                    return false;
                } finally {
                    if (el) el.disabled = false;
                }
            };

            // A colour is painted straight onto the model as it is dragged --
            // the builder repaints from a plain set of colours, so there is no
            // reason to wait to be told what it looks like. The look is read off
            // the target rather than off the panel this was drawn from, because
            // a colour kept while the panel stays put leaves that one behind.
            const paint = over => {
                if (!content.setColors) return;
                const held = (t.panel && t.panel.look) || {};
                content.setColors(hnpcColors(Object.assign({}, held, over), ctx.palettes));
            };

            host.querySelectorAll("button[data-pick]").forEach(btn => btn.addEventListener("click", () => {
                const slot = btn.dataset.pick;
                const held = this.slotRows[slot];
                if (!held) return;
                openPicker(btn, held.rows, held.chosen, value => {
                    if (String(value) === String(held.chosen) || value === MESH_PICK) return;
                    edit({ slot, item: value === "" ? null : { type: SLOT_TYPE[slot], id: Number(value) } }, btn);
                });
            }));

            host.querySelectorAll("select.hnpcfield").forEach(sel => sel.addEventListener("change", () => {
                const key = sel.dataset.hnpc;
                const v = sel.value;
                if (v === MESH_PICK) return;
                if (key === "gender") edit({ set: { iGender: Number(v) } }, sel);
                else if (key === "face") edit({ face: Number(v) }, sel);
                else if (key === "hair") edit({ hair: Number(v) }, sel);
                else if (key.indexOf("slot:") === 0) {
                    const slot = key.slice(5);
                    edit({ slot, item: v === "" ? null : { type: SLOT_TYPE[slot], id: Number(v) } }, sel);
                }
            }));

            host.querySelectorAll("input.hnpcnum").forEach(el => {
                const out = el.nextElementSibling;
                const field = el.dataset.hnpc.slice(4);
                const colour = field === "iSkinColor" || field === "iHairColor";
                el.addEventListener("input", () => {
                    if (out) out.textContent = el.value;
                    if (colour) paint({ [field]: Number(el.value) });
                });
                el.addEventListener("change", () => edit({ set: { [field]: Number(el.value) } }, el, colour));
            });

            host.querySelectorAll("input.hnpcrgb").forEach(el => {
                const field = el.dataset.hnpc.slice(4);
                el.addEventListener("input", () => paint({ [field]: packOf(el.value) }));
                el.addEventListener("change", () => edit({ set: { [field]: packOf(el.value) } }, el, true));
            });

            host.querySelectorAll("button[data-hnpcrgb]").forEach(btn => btn.addEventListener("click", () => {
                const field = btn.dataset.hnpcrgb;
                const on = btn.classList.contains("on");
                edit({ set: { [field]: on ? 0 : this.seedColor(t, field) } }, btn);
            }));

            const save = host.querySelector("#mdl-hnpc-save");
            if (save) save.addEventListener("click", async () => {
                save.disabled = true;
                try { await ctx.onHnpcKeep(content); say("kept"); }
                catch (err) { toast(err.message, "err"); }
                save.disabled = false;
            });
            const revert = host.querySelector("#mdl-hnpc-revert");
            if (revert) revert.addEventListener("click", async () => {
                revert.disabled = true;
                try { await ctx.onHnpcRevert(content); }
                catch (err) { toast(err.message, "err"); }
                revert.disabled = false;
            });

            const clone = host.querySelector("#mdl-hnpc-clone");
            if (clone) clone.addEventListener("click", async () => {
                clone.disabled = true;
                try { await ctx.onHnpcClone(content); }
                catch (err) { toast(err.message, "err"); clone.disabled = false; }
            });

            const drop = host.querySelector("#mdl-hnpc-drop");
            if (drop) drop.addEventListener("click", async () => {
                drop.disabled = true;
                try { await ctx.onHnpcDelete(content); }
                catch (err) { toast(err.message, "err"); drop.disabled = false; }
            });

            const nameBox = host.querySelector("#mdl-hnpc-name");
            const rename = host.querySelector("#mdl-hnpc-rename");
            if (rename && nameBox) {
                const send = async () => {
                    rename.disabled = true;
                    try { await ctx.onHnpcRename(content, nameBox.value); say("named"); }
                    catch (err) { toast(err.message, "err"); }
                    rename.disabled = false;
                };
                rename.addEventListener("click", send);
                nameBox.addEventListener("keydown", e => { if (e.key === "Enter") send(); });
            }

            const wears = host.querySelector("#mdl-hnpc-wears");
            if (wears) wears.addEventListener("change", async () => {
                wears.disabled = true;
                try { await ctx.onHnpcWears(content, Number(wears.value)); }
                catch (err) { toast(err.message, "err"); wears.disabled = false; }
            });
        }

        if (content && content.npcTarget) {
            const range = host.querySelector("#mdl-npc-scale");
            const num = host.querySelector("#mdl-npc-scalenum");
            const state = host.querySelector("#mdl-npc-state");
            let scale = content.npcTarget.scale;
            const show = v => {
                scale = v > 0 ? v : 1;
                if (range) range.value = Math.min(5, Math.max(0.1, scale));
                if (num) num.value = scale;
                if (content.setScale) content.setScale(scale);
            };
            for (const el of [range, num]) if (el) el.addEventListener("input", () => show(Number(el.value)));

            const save = host.querySelector("#mdl-npc-save");
            if (save) save.addEventListener("click", async () => {
                save.disabled = true;
                try {
                    await ctx.onSaveNpcScale(content, scale);
                    if (state) state.textContent = "saved";
                } catch (err) { toast(err.message, "err"); }
                save.disabled = false;
            });
            const reset = host.querySelector("#mdl-npc-reset");
            if (reset) reset.addEventListener("click", async () => {
                show(content.npcTarget.base);
                try { await ctx.onSaveNpcScale(content, content.npcTarget.base); }
                catch (err) { toast(err.message, "err"); }
                if (state) state.textContent = "back to the table's size";
            });
        }

        if (content && content.fitter) {
            const state = host.querySelector("#mdl-fit-state");
            const push = (field, index, value, from) => {
                content.fitter.set(field, index, value);
                for (const el of host.querySelectorAll('[data-fit="' + field + '"][data-fi="' + index + '"]'))
                    if (el !== from) el.value = value;
                if (state) state.textContent = "not saved yet";
            };
            for (const el of host.querySelectorAll("[data-fit]")) {
                const field = el.dataset.fit;
                const index = Number(el.dataset.fi);
                const send = () => {
                    const v = Number(el.value);
                    if (Number.isFinite(v)) push(field, index, v, el);
                };
                el.addEventListener("input", send);
                el.addEventListener("change", send);
            }
            const also = host.querySelector("#mdl-fit-also");
            if (also) also.addEventListener("change", () => { this.fitAlso = also.checked; });

            const saveWith = (el, both) => {
                if (!el) return;
                el.addEventListener("click", async () => {
                    el.disabled = true;
                    try {
                        await ctx.onSaveFit(content, both, !!(also && also.checked));
                        if (state) state.textContent = both ? "saved for both bodies" : "saved";
                    } catch (e) { toast(e.message, "err"); }
                    el.disabled = false;
                });
            };
            saveWith(host.querySelector("#mdl-fit-save"), false);
            saveWith(host.querySelector("#mdl-fit-both"), true);
            const reset = host.querySelector("#mdl-fit-reset");
            if (reset) reset.addEventListener("click", () => {
                content.fitter.reset();
                for (const el of host.querySelectorAll("[data-fit]"))
                    el.value = el.dataset.fit === "scale" ? 1 : 0;
                if (state) state.textContent = "not saved yet";
            });
        }

        if (entry.kind === "item") {
            const shot = host.querySelector("#mdl-ic-export");
            if (shot) shot.addEventListener("click", () => ctx.onExportIcon(entry));
            const swap = host.querySelector("#mdl-ic-replace");
            if (swap) swap.addEventListener("click", () => {
                const pick = document.createElement("input");
                pick.type = "file";
                pick.accept = "image/png";
                pick.addEventListener("change", () => {
                    const file = pick.files && pick.files[0];
                    if (!file) return;
                    const read = new FileReader();
                    read.onload = async () => {
                        forgetIcon(entry.icon);
                        try { await ctx.onItemIcon(content, entry, file.name, String(read.result)); }
                        catch (e) { toast(e.message, "err"); }
                    };
                    read.readAsDataURL(file);
                });
                pick.click();
            });
            const back = host.querySelector("#mdl-ic-clear");
            if (back) back.addEventListener("click", async () => {
                forgetIcon(entry.icon);
                try { await ctx.onItemIcon(content, entry, "", ""); }
                catch (e) { toast(e.message, "err"); }
            });
            const copy = host.querySelector("#mdl-item-clone");
            if (copy) copy.addEventListener("click", () => ctx.onCloneItem(entry));
        }

        if (content && content.tagRig) {
            const rig = content.tagRig;
            const state = host.querySelector("#mdl-tag-state");
            const touched = () => { if (state) state.textContent = "not saved yet"; };

            for (const el of host.querySelectorAll("[data-tag]")) {
                const i = Number(el.dataset.tag), ax = Number(el.dataset.ax);
                const send = () => {
                    const v = Number(el.value);
                    if (!Number.isFinite(v)) return;
                    rig.set(i, ax, v);
                    for (const other of host.querySelectorAll('[data-tag="' + i + '"][data-ax="' + ax + '"]'))
                        if (other !== el) other.value = v;
                    touched();
                };
                el.addEventListener("input", send);
                el.addEventListener("change", send);
            }
            for (const el of host.querySelectorAll("[data-tagfx]")) {
                el.addEventListener("change", () => {
                    rig.setFx(Number(el.dataset.tagfx), Number(el.value) | 0);
                    touched();
                });
            }
            for (const el of host.querySelectorAll("[data-tagdel]")) {
                el.addEventListener("click", () => {
                    rig.remove(Number(el.dataset.tagdel));
                    this.show(entry, content);
                });
            }
            const add = host.querySelector("#mdl-tag-add");
            if (add) add.addEventListener("click", () => {
                if (!rig.add()) { toast("That is as many points as one ride takes.", "err"); return; }
                this.show(entry, content);
            });
            const save = host.querySelector("#mdl-tag-save");
            if (save) save.addEventListener("click", async () => {
                save.disabled = true;
                try {
                    await ctx.onSaveTags(content);
                    if (state) state.textContent = "saved";
                } catch (e) { toast(e.message, "err"); }
                save.disabled = false;
            });
            const back = host.querySelector("#mdl-tag-reset");
            if (back) back.addEventListener("click", async () => {
                back.disabled = true;
                try { await ctx.onSaveTags(content, true); }
                catch (e) { toast(e.message, "err"); }
                back.disabled = false;
            });
        }

        if (content && content.rigTarget) {
            const ref = host.querySelector("#mdl-rig-ref");
            const state = host.querySelector("#mdl-rig-state");
            const strength = host.querySelector("#mdl-rig-strength");
            const amount = host.querySelector("#mdl-rig-amount");
            if (strength && amount) strength.addEventListener("input", () => {
                amount.textContent = Math.round(Number(strength.value) * 100) + "%";
            });
            const spread = host.querySelector("#mdl-rig-spread");
            const rings = host.querySelector("#mdl-rig-rings");
            if (spread && rings) spread.addEventListener("input", () => {
                rings.textContent = spread.value + (spread.value === "1" ? " ring" : " rings");
            });

            // the panel is redrawn after every save, so the choice to spread
            // the fix across the model's other pieces is remembered here
            const also = host.querySelector("#mdl-rig-also");
            if (also) also.addEventListener("change", () => { this.rigAlso = also.checked; });

            // every knob travels together: the answer is one reference, and a
            // half-applied one would draw something nobody asked for
            const asked = () => ({
                id: ref ? ref.value : "",
                match: this.rigValue("match", "limb"),
                joints: this.rigValue("joints", "elbows"),
                band: this.rigValue("band", "even"),
                strength: strength ? Number(strength.value) : 1,
                spread: spread ? Number(spread.value) : 2,
                also: !!(also && also.checked)
            });

            const run = (el, what) => {
                if (!el) return;
                el.addEventListener("click", async () => {
                    el.disabled = true;
                    try { await ctx.onRigFix(content, what, asked()); }
                    catch (e) { toast(e.message, "err"); if (state) state.textContent = "not changed"; }
                    el.disabled = false;
                });
            };
            run(host.querySelector("#mdl-rig-try"), "try");
            run(host.querySelector("#mdl-rig-save"), "save");
            run(host.querySelector("#mdl-rig-off"), "off");
        }

        if (content && content.trailer) {
            const trail = content.trailer;
            const state = host.querySelector("#mdl-trail-state");
            const touched = () => { if (state) state.textContent = "not saved yet"; };
            const put = (field, value) => { trail.set(field, value); touched(); };

            for (const el of host.querySelectorAll("[data-trail]")) {
                const field = el.dataset.trail;
                const send = () => {
                    const v = Number(el.value);
                    if (!Number.isFinite(v)) return;
                    put(field, v);
                    for (const other of host.querySelectorAll('[data-trail="' + field + '"]'))
                        if (other !== el) other.value = v;
                };
                el.addEventListener("input", send);
                el.addEventListener("change", send);
            }

            const on = host.querySelector("#mdl-trail-on");
            if (on) on.addEventListener("change", () => put("on", on.checked));

            // the picker and the text box are the same colour: whichever is
            // used, the other follows, and a half-typed one is left alone
            const col = host.querySelector("#mdl-trail-col");
            const hex = host.querySelector("#mdl-trail-hex");
            if (col) col.addEventListener("input", () => {
                if (hex) hex.value = col.value;
                put("color", col.value);
            });
            if (hex) hex.addEventListener("input", () => {
                const said = hex.value.trim().toLowerCase();
                if (!/^#[0-9a-f]{6}$/.test(said)) return;
                if (col) col.value = said;
                put("color", said);
            });

            const rows = host.querySelector("#mdl-trail-pts");
            const place = host.querySelector("#mdl-trail-place");
            if (place) place.addEventListener("change", () => {
                trail.place(place.checked);
                if (rows) rows.classList.toggle("off", !place.checked);
                const now = trail.points();
                for (const el of host.querySelectorAll("[data-pt]"))
                    el.value = now[el.dataset.pt][Number(el.dataset.pa)];
                touched();
            });

            for (const el of host.querySelectorAll("[data-pt]")) {
                const which = el.dataset.pt, ax = Number(el.dataset.pa);
                const send = () => {
                    const v = Number(el.value);
                    if (!Number.isFinite(v)) return;
                    trail.setPoint(which, ax, v);
                    for (const other of host.querySelectorAll('[data-pt="' + which + '"][data-pa="' + ax + '"]'))
                        if (other !== el) other.value = v;
                    touched();
                };
                el.addEventListener("input", send);
                el.addEventListener("change", send);
            }

            const blend = host.querySelector("#mdl-trail-blend");
            if (blend) blend.addEventListener("change", () => put("blend", blend.value));
            const tex = host.querySelector("#mdl-trail-tex");
            if (tex) tex.addEventListener("change", () => put("tex", tex.value));

            const swing = host.querySelector("#mdl-trail-swing");
            if (swing && content.play) swing.addEventListener("click", () => content.play("attack1"));

            const save = host.querySelector("#mdl-trail-save");
            if (save) save.addEventListener("click", async () => {
                save.disabled = true;
                try {
                    await ctx.onSaveTrail(content, false);
                    if (state) state.textContent = trail.idle() ? "the game's own" : "saved";
                } catch (e) { toast(e.message, "err"); }
                save.disabled = false;
            });
            const off = host.querySelector("#mdl-trail-off");
            if (off) off.addEventListener("click", async () => {
                off.disabled = true;
                try { await ctx.onSaveTrail(content, true); }
                catch (e) { toast(e.message, "err"); }
                off.disabled = false;
            });
        }

        const slotSel = host.querySelector("#mdl-slot");
        if (slotSel) slotSel.addEventListener("change", async () => {
            try { await ctx.custom.setSlot(entry.name, slotSel.value); ctx.reload(); }
            catch (e) { toast(e.message, "err"); }
        });

        const styleSel = host.querySelector("#mdl-anistyle");
        if (styleSel) styleSel.addEventListener("change", async () => {
            try { await ctx.custom.setAniStyle(entry.name, Number(styleSel.value)); ctx.reload(); }
            catch (e) { toast(e.message, "err"); }
        });

        const kindSel = host.querySelector("#mdl-kind");
        if (kindSel) kindSel.addEventListener("change", async () => {
            try { await ctx.custom.setKind(entry.name, kindSel.value); toast(entry.name + " is a " + ctx.kindName(kindSel.value) + " now"); ctx.reload(); }
            catch (e) { toast(e.message, "err"); }
        });

        const scaleGo = host.querySelector("#mdl-scale-go");
        if (scaleGo) scaleGo.addEventListener("click", async () => {
            const v = Number(host.querySelector("#mdl-scale").value);
            if (!(v > 0)) { toast("Scale has to be a positive number.", "err"); return; }
            scaleGo.disabled = true;
            try {
                const changed = await ctx.custom.setScale(entry.name, v);
                if (changed) { toast("Rescaled " + entry.name); ctx.reload(); }
            } catch (e) { toast(e.message, "err"); }
            scaleGo.disabled = false;
        });

        // A hair item on the body is not drawn with the material edited here:
        // the loose piece wears a CLONE painted in the mannequin's hair colour,
        // and a rigged piece is built by the game's own builder from the stored
        // rows. A live edit reaches neither, so hair is drawn again instead.
        const metaNow = (ctx.custom.props[entry.name] || {}).meta || {};
        const drawnApart = metaNow.kind === "item" && metaNow.slot === "hair";
        host.querySelectorAll(".mdl-mat").forEach(box => {
            const index = Number(box.dataset.mat);
            const send = async (patch, live) => {
                try {
                    const res = await ctx.custom.setMaterial(entry.name, index, patch);
                    if (res === "rebuilt" || !live || drawnApart) ctx.reload();
                } catch (e) { toast(e.message, "err"); }
            };
            box.querySelectorAll("[data-f]").forEach(el => {
                const field = el.dataset.f;
                if (field === "opacity") {
                    const val = box.querySelector(".val");
                    el.addEventListener("input", () => { val.textContent = el.value; });
                    el.addEventListener("change", () => send({ opacity: Number(el.value) }, true));
                    return;
                }
                if (el.type === "checkbox") { el.addEventListener("change", () => send({ [field]: el.checked }, true)); return; }
                if (el.type === "color") { el.addEventListener("change", () => send({ color: el.value }, true)); return; }
                if (el.tagName === "SELECT") { el.addEventListener("change", () => send({ [field]: el.value }, field !== "shader")); return; }
                el.addEventListener("change", () => send({ [field]: el.value }, true));
            });
        });
    }

    showTexture(tex) {
        this.entry = null;
        this.content = null;
        let opts = "";
        for (const px of TEX_SIZES) opts += '<option value="' + px + '">' + px + " x " + px + "</option>";
        this.host.innerHTML = '<div class="mdl-ihead"><b>' + esc(tex.name) + "</b><span>uploaded texture</span></div>" +
            section("Texture", rows([
                ["File", tex.name],
                ["Size", fmtBytes(tex.bytes)],
                ["Address", "/api/admin/asset/custom/textures/" + tex.name]
            ])) +
            section("Resolution",
                '<div class="mdl-frow"><label>Pixels</label><select class="mdl-input" id="mdl-texres">' + opts + "</select></div>" +
                '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-texresize">Apply</button></div>' +
                '<p class="mdl-note" id="mdl-texpx">Reading the picture...</p>' +
                '<p class="mdl-note">The file itself is rewritten at that size, so everything drawn with it follows. Going up cannot bring back detail the picture no longer has.</p>') +
            section("Used by", '<p class="mdl-note" id="mdl-texuses">Looking...</p>') +
            '<div class="mdl-frow gap"><button class="mdl-btn small" id="mdl-texexp">Export texture</button>' +
            '<button class="mdl-btn small danger" id="mdl-textdel">Delete texture</button></div>' +
            '<p class="mdl-note">Export saves the file as it is on the server. A model still pointing at a deleted texture falls back to its tint.</p>';
        const b = this.host.querySelector("#mdl-textdel");
        if (b) b.addEventListener("click", () => this.ctx.onDeleteTexture(tex));
        const x = this.host.querySelector("#mdl-texexp");
        if (x) x.addEventListener("click", async () => {
            x.disabled = true;
            try { await this.ctx.onExportTextureFile(tex); }
            finally { x.disabled = false; }
        });
        const res = this.host.querySelector("#mdl-texres");
        const apply = this.host.querySelector("#mdl-texresize");
        if (apply) apply.addEventListener("click", async () => {
            apply.disabled = true;
            try { await this.ctx.onResizeTexture(tex, Number(res.value)); }
            finally { apply.disabled = false; }
        });
        if (res) res.addEventListener("change", () => { res.dataset.picked = "1"; });
        this.fillTexturePixels(tex, res);
        this.fillTextureUses(tex);
    }

    /*
     * The size the picture is at right now, which the panel only learns by
     * loading it. The picker starts on the nearest offered size, so applying
     * without touching it does not silently resize anything.
     */
    fillTexturePixels(tex, res) {
        const host = this.host;
        const img = new Image();
        img.onload = () => {
            const slot = host.querySelector("#mdl-texpx");
            if (!slot || slot !== this.host.querySelector("#mdl-texpx")) return;
            slot.textContent = "Now " + img.naturalWidth + " x " + img.naturalHeight + ".";
            if (!res || res.dataset.picked) return;
            const big = Math.max(img.naturalWidth, img.naturalHeight);
            let near = TEX_SIZES[0];
            for (const px of TEX_SIZES) if (Math.abs(px - big) < Math.abs(near - big)) near = px;
            res.value = String(near);
        };
        img.onerror = () => {
            const slot = host.querySelector("#mdl-texpx");
            if (slot) slot.textContent = "The picture could not be read.";
        };
        img.src = this.ctx.custom.textureUrl(tex.name) + "?cb=" + (tex.mtime || 0);
    }

    // Asked for after the panel is on screen: the answer needs the item and
    // character lists, and waiting for those would hold up the texture itself.
    async fillTextureUses(tex) {
        const host = this.host;
        const slot = host.querySelector("#mdl-texuses");
        if (!slot) return;
        let uses = [];
        try { uses = await this.ctx.onTextureUses(tex); }
        catch (e) { slot.textContent = "Could not look: " + e.message; return; }
        if (slot !== host.querySelector("#mdl-texuses")) return;

        if (!uses.length) {
            slot.textContent = "Nothing is drawn with it yet.";
            return;
        }
        let h = '<div class="mdl-uses">';
        for (let i = 0; i < uses.length; i++)
            h += '<button class="mdl-chip" data-use="' + i + '"' + (uses[i].entry ? "" : " disabled") + ">" +
                 esc(uses[i].label) + " <i>" + esc(uses[i].note) + "</i></button>";
        h += "</div>";
        const box = document.createElement("div");
        box.id = "mdl-texuses";
        box.innerHTML = h;
        slot.replaceWith(box);
        box.querySelectorAll("button[data-use]").forEach(b => b.addEventListener("click", () => {
            this.ctx.onOpenUse(uses[Number(b.dataset.use)]);
        }));
    }
}
