/* The UI editor's document model: the layout document itself, the selection,
 * and an undo/redo history of whole-document snapshots (documents are a few
 * KB, so snapshots are simpler and safer than inverse operations).
 *
 * The palette here is the editor's element vocabulary. Every entry mirrors an
 * element type of the client's ui/layout.js builder, and the defaults are real
 * game styles (the login screen's button skin, MessageArea input plates, the
 * CC checkbox art) so a freshly dropped element already looks like FusionFall.
 */

export const FORMAT = "ff-ui-layout";

export function newDoc(name, w, h) {
    return {
        format: FORMAT,
        version: 1,
        name: name,
        board: {
            x: Math.round((1024 - w) / 2),
            y: Math.round((768 - h) / 2),
            w: w, h: h
        },
        anchor: "Center",
        elements: []
    };
}

const CYAN = "rgb(216, 255, 255)";

// CachedElements.Buttons: the standard FFReborn button skin
const BUTTON_STYLE = () => ({
    slice: [7, 7, 7, 7],
    normal: "FFRGui/Common/bt_n.png",
    hover: "FFRGui/Common/bt_h.png",
    active: "FFRGui/Common/bt_h.png",
    fontSize: 12,
    textColor: "rgb(255, 255, 255)",
    hoverTextColor: "rgb(0, 25, 72)",
    activeTextColor: "rgb(0, 17, 61)",
    anchor: "MiddleCenter",
    sound: "default"
});

/* ------------------------------------------------------- tree helpers */
/* A `group` element nests children in its own coordinates; these walk the
 * tree so everything else can stay simple. */

export function walkTree(defs, fn, parent) {
    for (const el of (defs || [])) {
        fn(el, parent || null);
        if (el.type === "group") walkTree(el.children, fn, el);
    }
}

// { arr, index, parent } of where an id lives, or null
export function locate(doc, id) {
    const search = (arr, parent) => {
        for (let i = 0; i < arr.length; i++) {
            if (arr[i].id === id) return { arr, index: i, parent };
            if (arr[i].type === "group") {
                const hit = search(arr[i].children || (arr[i].children = []), arr[i]);
                if (hit) return hit;
            }
        }
        return null;
    };
    return search(doc.elements, null);
}

// the absolute offset a def's PARENT chain contributes
export function parentOffset(doc, id) {
    let out = null;
    const walk = (defs, ox, oy) => {
        for (const el of (defs || [])) {
            if (el.id === id) { out = { x: ox, y: oy }; return; }
            if (el.type === "group") {
                walk(el.children, ox + el.rect.x, oy + el.rect.y);
                if (out) return;
            }
        }
    };
    walk(doc.elements, 0, 0);
    return out || { x: 0, y: 0 };
}

export const PALETTE = [
    { type: "group", label: "Group (empty)", make: () => ({
        type: "group", rect: { x: 0, y: 0, w: 240, h: 160 }, children: []
    }) },
    { type: "sliced", label: "9-slice plate", make: () => ({
        type: "sliced", rect: { x: 0, y: 0, w: 240, h: 120 },
        texture: "FFRGui/Main/MessageArea.png", slice: [10, 10, 15, 15]
    }) },
    { type: "image", label: "Image (stretch)", make: () => ({
        type: "image", rect: { x: 0, y: 0, w: 128, h: 64 },
        texture: "FFRGui/Common/bt_n.png"
    }) },
    { type: "label", label: "Label", make: () => ({
        type: "label", rect: { x: 0, y: 0, w: 180, h: 18 },
        text: "label",
        style: { size: 11, color: CYAN, anchor: "MiddleLeft" }
    }) },
    { type: "button", label: "Button", make: () => ({
        type: "button", rect: { x: 0, y: 0, w: 160, h: 34 },
        text: "button", style: BUTTON_STYLE()
    }) },
    { type: "repeat", label: "Repeat button", make: () => ({
        type: "repeat", rect: { x: 0, y: 0, w: 24, h: 24 },
        text: "", style: BUTTON_STYLE()
    }) },
    { type: "field", label: "Text field", make: () => ({
        type: "field", rect: { x: 0, y: 0, w: 260, h: 30 },
        background: "FFRGui/Main/MessageArea.png", slice: [10, 10, 15, 15],
        placeholder: "", password: false, maxLength: 32,
        style: { size: 12, color: "rgb(255, 255, 255)" },
        hintStyle: { size: 11, color: "rgb(140, 170, 190)", anchor: "MiddleLeft" }
    }) },
    { type: "input", label: "Bare input", make: () => ({
        type: "input", rect: { x: 0, y: 0, w: 200, h: 22 },
        maxLength: 32,
        style: { size: 12, color: "rgb(255, 255, 255)" }
    }) },
    { type: "checkbox", label: "Checkbox", make: () => ({
        type: "checkbox", rect: { x: 0, y: 0, w: 160, h: 24 },
        text: "checkbox", value: false,
        style: {
            boxSize: 24,
            normal: "FFRGui/Main/CCCheckboxNormal.png",
            hover: "FFRGui/Main/CCCheckboxOver.png",
            onNormal: "FFRGui/Main/CCCheckboxChecked.png",
            onHover: "FFRGui/Main/CCCheckboxCkeckedOver.png",
            fontSize: 11, textColor: CYAN, onTextColor: CYAN
        }
    }) },
    { type: "toggle", label: "Toggle (art swap)", make: () => ({
        type: "toggle", rect: { x: 0, y: 0, w: 24, h: 24 }, value: false,
        style: {
            slice: [0, 0, 0, 0],
            normal: "FFRGui/Main/CCCheckboxNormal.png",
            hover: "FFRGui/Main/CCCheckboxOver.png",
            active: "FFRGui/Main/CCCheckboxOver.png",
            onNormal: "FFRGui/Main/CCCheckboxChecked.png",
            onHover: "FFRGui/Main/CCCheckboxCkeckedOver.png",
            onActive: "FFRGui/Main/CCCheckboxCkeckedOver.png"
        }
    }) },
    /* An xdt item as a cell. 67x67 is the bag's own square, and the default is
     * the first weapon in the table so a freshly dropped slot already shows a
     * frame and an icon rather than an empty box. */
    { type: "item", label: "Item slot", make: () => ({
        type: "item", rect: { x: 0, y: 0, w: 67, h: 67 },
        itemType: 0, itemId: 1, opt: 0, popup: true
    }) },
    { type: "slider", label: "Slider", make: () => ({
        type: "slider", rect: { x: 0, y: 0, w: 180, h: 28 },
        value: 0.5, min: 0, max: 1,
        style: {
            trackColor: "rgba(0, 0, 0, 0.55)", trackHeight: 6,
            thumbWidth: 13, thumbHeight: 27,
            thumb: "FFRGui/Main/setting_progressbar.png",
            thumbHover: "FFRGui/Main/setting_progressbar.png",
            sliced: true, thumbSlice: [0, 0, 0, 0]
        }
    }) }
];

export class EditorState {
    constructor(doc, savedName) {
        this.doc = doc;
        this.savedName = savedName || null;    // server file name once saved
        this.selection = [];
        this.undoStack = [];
        this.redoStack = [];
        this.dirty = false;
    }

    /* Every mutation goes through here: snapshot, mutate, mark dirty. The
     * mutator receives the live doc and edits it in place. */
    commit(label, fn) {
        this.undoStack.push(JSON.stringify(this.doc));
        if (this.undoStack.length > 100) this.undoStack.shift();
        this.redoStack.length = 0;
        fn(this.doc);
        this.dirty = true;
    }

    /* Live editing (the inspector typing a value): the document is mutated
     * directly while the user types, and the pre-typing snapshot -- taken at
     * the FIRST keystroke -- lands on the undo stack once, when the field is
     * committed. Undo then returns to before the typing began. */
    snapshotNow() {
        return JSON.stringify(this.doc);
    }

    commitSnapshot(snap) {
        this.undoStack.push(snap);
        if (this.undoStack.length > 100) this.undoStack.shift();
        this.redoStack.length = 0;
        this.dirty = true;
    }

    undo() {
        if (!this.undoStack.length) return false;
        this.redoStack.push(JSON.stringify(this.doc));
        this.doc = JSON.parse(this.undoStack.pop());
        this._afterHistory();
        return true;
    }

    redo() {
        if (!this.redoStack.length) return false;
        this.undoStack.push(JSON.stringify(this.doc));
        this.doc = JSON.parse(this.redoStack.pop());
        this._afterHistory();
        return true;
    }

    _afterHistory() {
        this.dirty = true;
        const ids = new Set(this.allIds());
        this.selection = this.selection.filter(id => ids.has(id));
    }

    find(id) {
        const hit = locate(this.doc, id);
        return hit ? hit.arr[hit.index] : null;
    }

    selected() {
        return this.selection.map(id => this.find(id)).filter(Boolean);
    }

    allIds() {
        const ids = [];
        walkTree(this.doc.elements, el => ids.push(el.id));
        return ids;
    }

    // Button, Button2, Button3... unique against everything in the tree
    uniqueId(base) {
        const clean = String(base || "Element").replace(/[^A-Za-z0-9_]/g, "") || "Element";
        const ids = new Set(this.allIds());
        if (!ids.has(clean)) return clean;
        let n = 2;
        while (ids.has(clean + n)) n++;
        return clean + n;
    }
}
