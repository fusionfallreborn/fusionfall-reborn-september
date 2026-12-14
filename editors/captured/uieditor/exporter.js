/* Turning a layout document into the artifacts that leave the editor:
 *
 *  - a generated Content module for the HTML5 client, in the same
 *    "GENERATED LAYOUT -- DO NOT HAND-EDIT" convention as the hand-ported
 *    screens. It embeds the document and renders it through the client's own
 *    ui/layout.js builder -- the exact code path the editor previewed with --
 *    so dropping it into client/screens/<x>/contents/ is the whole install.
 *  - the raw document JSON, for backup and for moving layouts between hosts.
 */

// "my cool panel-2" -> "MyCoolPanel2", a legal identifier chunk
export function pascalName(name) {
    const words = String(name || "Layout").split(/[^A-Za-z0-9]+/).filter(Boolean);
    let out = words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join("");
    if (!out) out = "Layout";
    if (/^[0-9]/.test(out)) out = "L" + out;
    return out;
}

export function contentModuleText(doc) {
    const name = pascalName(doc.name);
    const json = JSON.stringify(doc, null, 4)
        // keep the embedded document readable but safe inside a JS file
        .replace(/<\/script/gi, "<\\/script");
    return `/* GENERATED LAYOUT -- DO NOT HAND-EDIT.
 *
 * Produced by the admin panel's UI editor from the "${doc.name}" document.
 * To change the layout, open it in the editor and export again; behaviour
 * belongs in ../handlers/, wired to the built elements by id
 * (created.byId.<ElementId>).
 *
 * Renders through ui/layout.js -- the same builder the editor previewed
 * with, so this file draws exactly what the editor showed.
 */

import { buildLayout, collectAssets } from "../../../ui/layout.js";

export const DOC = ${json.replace(/\n/g, "\n")};

export const BOARD = DOC.board;
export const ANCHOR = DOC.anchor;

// everything this Content draws with, pulled before its elements are built
export const ASSETS = collectAssets(DOC);

export function create${name}Content(stage) {
    return buildLayout(DOC, stage);
}
`;
}

export function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
}
