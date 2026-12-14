# FusionFall Reborn Content Editors & Local Studio

This directory preserves the five recovered FusionFall Reborn browser-based content editors plus their shared 3D/FBX/UI toolkit, paired with a standalone, loopback-only Python draft server (`studio-server.py`) for local modding.

## What Is Included

### 1. Five Recovered Editor Frontends (`captured/`)
- **`captured/mapeditor/`**: Full 3D World & NPC Map Overlay Editor (`terrain`, `water`, `env`, `dongs`, `npcs`, `regions`, `fxboxes`, `collision`, `gizmo`, `palette`, `custom`, `panels`, `doc`, `edit`).
- **`captured/modeleditor/`**: 3D Models, Items, Weapons, Hair Rigging & Human-NPC Appearance Editor (`fbx`, `hairextract`, `hairrig`, `hairweights`, `hairwin`, `xdtplan`, `itempick`, `inspector`, `thumbs`, `custom`).
- **`captured/nanoeditor/`**: 3D Nano Model, Rig Document, Animation Retargeting & Sound-Event Editor (`retarget`, `rigdoc`, `inspector`, `sources`).
- **`captured/effecteditor/`**: 3D Particle/VFX Property, Preset & Texture Editor with live Mannequin preview (`fields`, `presets`, `inspector`, `sources`).
- **`captured/uieditor/`**: Visual HUD & Interface Layout Editor (`canvas.html`, `canvas.js`, `inspector.js`, `exporter.js`, `assetpicker.js`, `itempicker.js`, `state.js`) plus all **11** recovered screen layout JSON templates (`world-hud`, `inventory`, `journal`, `worldmap`, `nanocom-menu`, `email`, `game-guide`, `gmpanel`, `item-collection`, `settings`, `catalog`).
- **`captured/shared/`**: Shared Three.js viewport, FBX loader, transform gizmos, icon helper, drop uploader (`stage.js`, `fbxparts.js`, `vendor/fbx.js`, `vendor/transformcontrols.js`, `gameicons.js`, `dropfiles.js`, `assetkey.js`).

### 2. Localhost-Only Draft Studio Server (`studio-server.py` & `index.html`)
- Runs strictly on `127.0.0.1` (refuses non-loopback binds).
- Serves all five editors alongside local `game/` assets and saves edits as isolated local drafts under `editors/.drafts/` (gitignored).
- Never modifies live files, never executes system commands, and contains no production authentication or server infrastructure.

## Quick Start (Localhost)

From the repository root:

```bash
python3 -B editors/studio-server.py --port 8788
```

Or on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-admin-editors.ps1
```

Then open `http://127.0.0.1:8788/` in your browser.

## Notes
- Some original editor features (such as server-side item cloning or proprietary dress-recipe compilation) depended on private server endpoints that were not exposed publicly; `studio-server.py` returns an explicit HTTP `501` for unsupported routes rather than faking writes.
- See `../web-archive/contracts/CONTRACTS.md` for the full list of 228 captured client HTTP call sites across 189 endpoint families.
