import { Editor } from "./edit.js";
import { EnvTool } from "./env.js";
import { RegionTool } from "./regions.js";
import { FxBoxes } from "./fxboxes.js";
import { WaterTool } from "./water.js";

export class DongSession {
    constructor(core, x, y, st) {
        this.core = core;
        this.x = x;
        this.y = y;
        this.prefix = core.E.FFMap.scenePrefix(x, y);
        this.dirty = false;
        this.attach(st);
    }

    attach(st) {
        this.st = st;
        const ov = st && st.overlay ? st.overlay : {};
        this.graph = ov.graph || null;
        this.origin = ov.origin || null;
        this.loadedDoc = ov.doc || null;
        this.raw = this.core.E.FFMap.Overlay.rawFor(this.prefix);
    }

    createTools() {
        const core = this.core;
        this.edit = new Editor(core);
        this.env = new EnvTool(core);
        this.regions = new RegionTool(core);
        this.fxBoxes = new FxBoxes(core);
        this.water = new WaterTool(core);
    }

    resetTools() {
        this.edit.reset();
        this.regions.reset();
        this.fxBoxes.reset();
        this.water.reset();
    }

    setVisible(on) {
        if (this.edit && this.edit.boxHelper) this.edit.boxHelper.visible = !!on && this.edit.selection.length > 0;
        if (this.fxBoxes && this.fxBoxes.group) this.fxBoxes.group.visible = !!on;
        if (this.regions && this.regions.group) this.regions.group.visible = !!on;
    }

    info() {
        return { prefix: this.prefix, x: this.x, y: this.y, dirty: !!this.dirty,
                 active: this.core.session === this, selection: this.edit ? this.edit.selection.length : 0 };
    }
}
