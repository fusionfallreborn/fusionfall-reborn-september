function fmt(f) {
    const s = (Math.round(f * 10000) / 10000).toString();
    return s === "-0" ? "0" : s;
}
function vec(a) { return "[" + fmt(a[0]) + "," + fmt(a[1]) + "," + fmt(a[2]) + "]"; }

function trsText(trs) {
    return "\"pos\":" + vec(trs.pos) + ",\"rot\":" + vec(trs.rot) + ",\"scale\":" + vec(trs.scale);
}

function rawSection(raw, key) {
    if (!raw) return null;
    const needle = "\"" + key + "\":";
    let depth = 0, inStr = false, esc = false;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === "\"") inStr = false; continue; }
        if (ch === "\"") {
            if (depth === 1 && raw.startsWith(needle, i)) {
                let j = i + needle.length;
                while (j < raw.length && raw[j] === " ") j++;
                const open = raw[j];
                if (open !== "{" && open !== "[") {
                    let k = j;
                    while (k < raw.length && raw[k] !== "," && raw[k] !== "}") k++;
                    return raw.substring(j, k);
                }
                const close = open === "{" ? "}" : "]";
                let d = 0, s = false, e = false;
                for (let k = j; k < raw.length; k++) {
                    const c = raw[k];
                    if (s) { if (e) e = false; else if (c === "\\") e = true; else if (c === "\"") s = false; continue; }
                    if (c === "\"") s = true;
                    else if (c === open) d++;
                    else if (c === close) { d--; if (d === 0) return raw.substring(j, k + 1); }
                }
                return null;
            }
            inStr = true;
            continue;
        }
        if (ch === "{" || ch === "[") depth++;
        else if (ch === "}" || ch === "]") depth--;
    }
    return null;
}

export function buildDoc(core) {
    const ed = core.edit;
    const parts = [];
    parts.push("\"dong\":\"" + core.prefix + "\"");
    parts.push("\"version\":1");
    const ops = [];
    const g = core.graph;
    const seen = {};
    for (const id in ed.deleted) {
        if (ed.added[id] || id.indexOf("add:") === 0) continue;
        const n = g.nodes[id];
        if (!n) continue;
        ops.push("{\"op\":\"delete\",\"id\":\"" + id + "\"}");
        seen[id] = true;
    }
    for (const n of g.list) if (n.removed && !n.added && !seen[n.path] && ed.loadedDeleted && ed.loadedDeleted[n.path]) {
        ops.push("{\"op\":\"delete\",\"id\":\"" + n.path + "\"}");
        seen[n.path] = true;
    }
    for (const id in ed.edited) {
        if (ed.added[id] || id.indexOf("add:") === 0 || ed.deleted[id] || seen[id]) continue;
        const n = g.nodes[id];
        if (!n || n.removed) continue;
        const trs = ed.trsOf(id);
        if (!trs) continue;
        ops.push("{\"op\":\"trs\",\"id\":\"" + id + "\"," + trsText(trs) + "}");
    }
    for (const n of g.list) {
        if (!n.added || n.depth !== 1) continue;
        const id = n.path;
        if (ed.deleted[id]) continue;
        const trs = ed.trsOf(id);
        if (!trs) continue;
        let s = "{\"op\":\"add\",\"id\":\"" + id + "\",";
        if (n.custom) s += "\"custom\":\"" + n.custom.replace(/["\\]/g, "") + "\",";
        else if (n.asset) s += "\"asset\":\"" + n.asset.replace(/"/g, "") + "\",";
        else s += "\"srcId\":\"" + ((n.root && n.root.srcId) || "") + "\",";
        s += trsText(trs) + "}";
        ops.push(s);
    }
    parts.push("\"ops\":[" + ops.join(",") + "]");

    const t = core.terrain;
    const raw = core.raw;
    const carry = key => { const r = rawSection(raw, key); if (r) parts.push("\"" + key + "\":" + r); };
    if (t.heightsEdited()) parts.push("\"terrain\":" + t.encodeHeights()); else carry("terrain");
    if (t.splatEdited()) parts.push("\"splat\":" + t.encodeSplat()); else carry("splat");
    if (t.grassEdited()) parts.push("\"grass\":" + t.encodeGrass()); else carry("grass");
    const lm = t.encodeLmFlat();
    if (lm) parts.push("\"lmflat\":" + lm);
    const ls = t.layerSwaps();
    if (ls.length) parts.push("\"layerswap\":" + JSON.stringify(ls));

    const list = tbl => Object.keys(tbl).filter(id => !ed.deleted[id]);
    const ns = list(ed.noShadow); if (ns.length) parts.push("\"noshadow\":" + JSON.stringify(ns));
    const nc = list(ed.noCollision); if (nc.length) parts.push("\"nocollision\":" + JSON.stringify(nc));
    const hd = list(ed.hidden); if (hd.length) parts.push("\"hidden\":" + JSON.stringify(hd));
    const env = core.env.encode();
    if (env) parts.push("\"env\":" + env);
    const regs = core.regions.encode();
    if (regs) parts.push("\"regions\":" + regs);
    const wat = core.water.encode();
    if (wat) parts.push("\"water\":" + wat);
    const mo = {};
    let anyMo = false;
    for (const id in ed.materialOverrides) {
        if (ed.deleted[id]) continue;
        const l = (ed.materialOverrides[id] || []).filter(o => o && o.mat && Object.keys(o).length > 1);
        if (l.length) { mo[id] = l; anyMo = true; }
    }
    if (anyMo) parts.push("\"materials\":" + JSON.stringify(mo));
    const groups = ed.groups.filter(gr => gr.length >= 2);
    if (groups.length) parts.push("\"groups\":" + JSON.stringify(groups));
    return "{" + parts.join(",") + "}";
}

export function seedFromDoc(core, doc) {
    const ed = core.edit;
    ed.loadedDeleted = {};
    ed.addCounter = 0;
    if (!doc) { core.env.seed(null); core.regions.seed(null); core.water.seed(null); core.terrain.seed(null); return; }
    for (const op of doc.ops || []) {
        if (!op || typeof op.id !== "string") continue;
        if (op.op === "delete") { ed.loadedDeleted[op.id] = true; ed.deleted[op.id] = true; }
        else if (op.op === "trs" || op.op === "move") ed.edited[op.id] = true;
        else if (op.op === "add") {
            ed.added[op.id] = true;
            const m = /^add:(\d+)$/.exec(op.id);
            if (m) ed.addCounter = Math.max(ed.addCounter, parseInt(m[1], 10) + 1);
            const n = core.graph.nodes[op.id];
            if (n) { n.load = n.world.clone(); n.cur = n.world.clone(); }
        }
    }
    if (doc.materials && typeof doc.materials === "object") {
        for (const id in doc.materials) if (Array.isArray(doc.materials[id])) ed.materialOverrides[id] = doc.materials[id].map(o => Object.assign({}, o));
    }
    const set = (key, tbl) => { if (Array.isArray(doc[key])) for (const id of doc[key]) if (typeof id === "string") tbl[id] = true; };
    set("noshadow", ed.noShadow);
    set("nocollision", ed.noCollision);
    set("hidden", ed.hidden);
    ed.groups = Array.isArray(doc.groups) ? doc.groups.filter(g => Array.isArray(g) && g.length >= 2).map(g => g.slice()) : [];
    core.env.seed(doc.env || null);
    core.regions.seed(doc.regions || null);
    core.water.seed(doc.water || null);
    core.terrain.seed(doc);
}

export { rawSection };
