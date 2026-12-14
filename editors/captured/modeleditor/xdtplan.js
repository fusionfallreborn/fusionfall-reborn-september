import { api, esc, toast, modal, closeModal } from "./env.js";

/*
 * The rows a custom item would take in the tabledata, shown and copied.
 *
 * Nothing here writes the tabledata: the server works out the row the slot's
 * table would give the model (and, for hair, the creation cell that offers
 * it), and this puts that on screen with the JSON ready to copy. Two places
 * ask for it -- the fit window when a piece is handed over, and the Custom
 * inspector's "Show JSON schema" button -- so the modal lives here, once.
 */
export const HAT_TYPES = [
    [0, "Leaves the hair as it is (horns, a headband)"],
    [1, "Flattens the hair under it (a cap)"],
    [2, "Hides the hair (a helmet)"]
];
export const ANI_STYLES = [[0, "Melee"], [1, "Stick"], [2, "Pistol"], [3, "Rifle"], [4, "Rocket"], [6, "Bomb"]];
export const SEXES = [[0, "Everyone"], [1, "Male characters only"], [2, "Female characters only"]];

export function options(list, chosen) {
    return list.map(([v, label]) =>
        '<option value="' + v + '"' + (v === chosen ? " selected" : "") + ">" + esc(label) + "</option>").join("");
}

/*
 * Ask the server for the plan of a custom item model. `opts` carries what the
 * form said: name, and for hair `male`/`female`, for the rest `sex`, `level`,
 * `equipType` (hats) and `aniStyle` (weapons).
 */
export async function fetchPlan(name, slot, opts) {
    opts = opts || {};
    const label = (opts.name || "").trim() || name;
    if (slot === "hair")
        return { slot, plan: await api.hairStylePlan(name, label, opts.male !== false, opts.female !== false) };
    return {
        slot,
        plan: await api.accessoryPlan(name, label, slot, {
            sex: opts.sex | 0,
            level: Number(opts.level) || 1,
            equipType: opts.equipType | 0,
            aniStyle: opts.aniStyle | 0
        })
    };
}

export function showPlan(slot, plan) {
    if (slot === "hair") showHairPlan(plan);
    else showItemPlan(plan);
}

function copyButton(box, text) {
    box.querySelector("#mdl-plan-copy").addEventListener("click", () => {
        const area = box.querySelector("#mdl-plan-json");
        area.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        if (ok) toast("Copied.");
        else if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast("Copied."), () => { });
    });
    box.querySelector("#mdl-plan-ok").addEventListener("click", closeModal);
}

export function showItemPlan(plan) {
    const text = JSON.stringify({
        [plan.table]: {
            m_pItemData: { at: plan.itemRow.at, row: plan.itemRow.row },
            m_pItemStringData: { at: plan.stringRow.at, row: plan.stringRow.row },
            m_pItemMeshData: { at: plan.meshRow.at, row: plan.meshRow.row }
        }
    }, null, 2);

    const box = modal("<h3>" + esc(plan.name) + " is ready</h3>" +
        '<p class="mdl-note">The tabledata is yours to write; ' +
        "this is the row it wants, worked out from the table this site can read.</p>" +
        '<table class="mdl-kv"><tr><th>What</th><th>Where</th></tr>' +
        "<tr><td>Item</td><td>" + esc(plan.typeName) + " type " + plan.type + ", id " + plan.id + "</td></tr>" +
        "<tr><td>Item row</td><td>" + esc(plan.table) + ".m_pItemData[" + plan.itemRow.at + "]</td></tr>" +
        "<tr><td>Its name</td><td>m_pItemStringData[" + plan.stringRow.at + "] = " + esc(plan.name) + "</td></tr>" +
        "<tr><td>Its mesh</td><td>m_pItemMeshData[" + plan.meshRow.at + "] = " +
        esc(plan.meshRow.row.m_pstrMMeshModelString) + " on both bodies</td></tr>" +
        "<tr><td>Its icon</td><td>m_pItemIconData[" + plan.icon.at + "], borrowed from " +
        esc(plan.icon.borrowedFrom || "the last row") + "; give it one of its own from the Items list afterwards</td></tr>" +
        "<tr><td>Equip type</td><td>" + plan.itemRow.row.m_iEquipType + "</td></tr>" +
        "<tr><td>Handing it out</td><td>" + esc(plan.give) + "</td></tr>" +
        "<tr><td>Browser slices</td><td>" + plan.slices.map(esc).join("<br>") + "</td></tr>" +
        "</table>" +
        '<textarea class="mdl-input" id="mdl-plan-json" rows="10" readonly>' + esc(text) + "</textarea>" +
        '<p class="mdl-note">The model itself still has to reach the host that serves the game ' +
        "(Upload to server), and the game server reads its own tabledata at boot.</p>" +
        '<div class="actions"><button class="mdl-btn" id="mdl-plan-copy">Copy the rows</button>' +
        '<button class="mdl-btn on" id="mdl-plan-ok">Done</button></div>', true);
    copyButton(box, text);
}

/* The rows to add, in words and in JSON, with a button that puts the JSON on
 * the clipboard so it can go straight into the tabledata. */
export function showHairPlan(plan) {
    const offer = (plan.creation.offer || []).map(one =>
        "row " + one.row + " . " + one.column + " = " + plan.id + ", and " +
        one.column + " on row 1 counts up to " + one.count).join("<br>");

    const text = JSON.stringify({
        m_pHeadItemTable: {
            m_pItemData: { at: plan.head.itemRow.at, row: plan.head.itemRow.row },
            m_pItemStringData: { at: plan.head.stringRow.at, row: plan.head.stringRow.row },
            m_pItemMeshData: { at: plan.head.meshRow.at, row: plan.head.meshRow.row }
        },
        m_pCreationItemTable: { counts: plan.creation.counts, offer: plan.creation.offer }
    }, null, 2);

    const box = modal("<h3>" + esc(plan.name) + " is ready</h3>" +
        '<p class="mdl-note">The tabledata is yours to write; ' +
        "these are the rows it wants, worked out from the tables this site can read.</p>" +
        '<table class="mdl-kv"><tr><th>What</th><th>Where</th></tr>' +
        "<tr><td>Hair style id</td><td>" + plan.id + "</td></tr>" +
        "<tr><td>Head row</td><td>m_pHeadItemTable.m_pItemData[" + plan.head.itemRow.at + "]</td></tr>" +
        "<tr><td>Its name</td><td>m_pItemStringData[" + plan.head.stringRow.at + "] = " + esc(plan.name) + "</td></tr>" +
        "<tr><td>Its mesh</td><td>m_pItemMeshData[" + plan.head.meshRow.at + "] = " +
        esc(plan.head.meshRow.row.m_pstrMMeshModelString) + " on both bodies</td></tr>" +
        "<tr><td>Offered by</td><td>" + (offer || "nobody yet") + "</td></tr>" +
        "<tr><td>Browser slices</td><td>" + plan.slices.map(esc).join("<br>") + "</td></tr>" +
        "</table>" +
        '<textarea class="mdl-input" id="mdl-plan-json" rows="10" readonly>' + esc(text) + "</textarea>" +
        '<p class="mdl-note">The model itself still has to reach the host that serves the game ' +
        "(Upload to server), and the game server reads its own tabledata at boot.</p>" +
        '<div class="actions"><button class="mdl-btn" id="mdl-plan-copy">Copy the rows</button>' +
        '<button class="mdl-btn on" id="mdl-plan-ok">Done</button></div>', true);
    copyButton(box, text);
}
