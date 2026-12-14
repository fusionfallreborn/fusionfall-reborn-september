import { h, esc } from "./env.js";

export function section(title, open, body, extra) {
    const d = h("details", { class: "efx-sec", open: open !== false }, [
        h("summary", null, [h("span", { text: title }), extra || null]),
        h("div", { class: "secbody" }, body)
    ]);
    d.dataset.title = title;
    return d;
}

export function kv(rows) {
    const t = h("table", { class: "efx-kv" });
    for (const r of rows) t.appendChild(h("tr", null, [h("th", { text: r[0] }), h("td", typeof r[1] === "string" ? { text: r[1] } : null, typeof r[1] === "string" ? null : [r[1]])]));
    return t;
}

export function note(text) { return h("p", { class: "efx-note", text }); }

function fmt(v) {
    if (typeof v !== "number" || !isFinite(v)) return "";
    return String(Math.round(v * 1000) / 1000);
}

export function numField(label, value, opts, onChange) {
    const o = opts || {};
    const step = o.step === undefined ? 0.01 : o.step;
    const range = h("input", { type: "range", min: o.min === undefined ? 0 : o.min, max: o.max === undefined ? 10 : o.max, step, value: fmt(value) });
    const box = h("input", { type: "number", step, value: fmt(value), class: "efx-input efx-num" });
    range.addEventListener("input", () => { box.value = range.value; onChange(+range.value); });
    box.addEventListener("change", () => {
        const v = parseFloat(box.value);
        if (!isFinite(v)) return;
        range.value = v;
        onChange(v);
    });
    const el = h("label", { class: "efx-field" }, [h("span", { text: label, title: o.title || "" }), range, box]);
    return { el, set: v => { range.value = fmt(v); box.value = fmt(v); } };
}

export function vecField(label, v, onChange, step) {
    const cur = { x: v ? v.x || 0 : 0, y: v ? v.y || 0 : 0, z: v ? v.z || 0 : 0 };
    const inputs = ["x", "y", "z"].map(k => {
        const i = h("input", { type: "number", step: step || 0.05, value: fmt(cur[k]), class: "efx-input efx-num", title: k });
        i.addEventListener("change", () => {
            const n = parseFloat(i.value);
            if (!isFinite(n)) return;
            cur[k] = n;
            onChange({ x: cur.x, y: cur.y, z: cur.z });
        });
        return i;
    });
    const el = h("div", { class: "efx-field vec" }, [h("span", { text: label }), ...inputs]);
    return { el, set: n => { ["x", "y", "z"].forEach((k, j) => { cur[k] = n ? n[k] || 0 : 0; inputs[j].value = fmt(cur[k]); }); } };
}

export function boolField(label, value, onChange) {
    const cb = h("input", { type: "checkbox" });
    cb.checked = !!value;
    cb.addEventListener("change", () => onChange(cb.checked));
    const el = h("label", { class: "efx-field check" }, [cb, h("span", { text: label })]);
    return { el, set: v => { cb.checked = !!v; } };
}

export function selectField(label, value, options, onChange) {
    const sel = h("select", { class: "efx-input" });
    for (const o of options) sel.appendChild(h("option", { value: String(o[0]), text: o[1] }));
    sel.value = String(value);
    if (sel.value !== String(value) && options.length) sel.value = String(options[0][0]);
    sel.addEventListener("change", () => onChange(sel.value));
    const el = h("label", { class: "efx-field" }, [h("span", { text: label }), sel]);
    return { el, sel, set: v => { sel.value = String(v); } };
}

export function textField(label, value, onChange, placeholder) {
    const i = h("input", { type: "text", class: "efx-input", value: value || "", placeholder: placeholder || "" });
    i.addEventListener("change", () => onChange(i.value.trim()));
    const el = h("label", { class: "efx-field" }, [h("span", { text: label }), i]);
    return { el, input: i };
}

function to255(x) { return Math.max(0, Math.min(255, Math.round((x || 0) * 255))); }

export function hexOf(c) {
    return "#" + [c[0], c[1], c[2]].map(x => to255(x).toString(16).padStart(2, "0")).join("");
}

export function rgbOf(hex) {
    const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || "");
    if (!m) return [1, 1, 1];
    return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
}

export function colorField(label, rgba, onChange) {
    const cur = [rgba[0], rgba[1], rgba[2], rgba[3]];
    const pick = h("input", { type: "color", value: hexOf(cur), class: "efx-color" });
    const alpha = h("input", { type: "number", min: 0, max: 1, step: 0.01, value: fmt(cur[3]), class: "efx-input efx-num", title: "alpha" });
    pick.addEventListener("input", () => { const c = rgbOf(pick.value); cur[0] = c[0]; cur[1] = c[1]; cur[2] = c[2]; onChange(cur.slice()); });
    alpha.addEventListener("change", () => { const a = parseFloat(alpha.value); if (isFinite(a)) { cur[3] = Math.max(0, Math.min(1, a)); onChange(cur.slice()); } });
    const el = h("div", { class: "efx-field color" }, [h("span", { text: label }), pick, alpha]);
    return { el };
}

export function usesList(uses) {
    if (!uses || !uses.length) return note("Nothing in the tabledata names this effect. It may still be spawned by a bullet type, an item trail or a script.");
    const ul = h("ul", { class: "efx-uses" });
    for (const u of uses)
        ul.appendChild(h("li", { class: u.kind === "more" ? "more" : "" }, [
            h("b", { text: u.label }),
            u.field ? h("span", { text: " · " + u.field }) : null
        ]));
    return ul;
}

export function safeHtml(s) { return esc(s); }
