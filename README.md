# FusionFall Reborn (September Pure WebGL2 Build): Play FusionFall Free Offline or in Browser + 5 Content Editors & Web/Wiki Archive

<p align="center">
  <strong>Dedicated pure WebGL2 / Three.js browser and offline edition of FusionFall Reborn (September 2026 baseline, zero December WASM engine overhead) with all 5 recovered browser Content Editors and the complete Web, Staff Admin &amp; Wiki archive.</strong><br>
  Download FusionFall Reborn and play FusionFall free on localhost: includes the standalone Windows desktop launcher, bundled C++17 OpenFusion server fork, pure WebGL2 / Three.js game client, all 393 original high-resolution UnityWeb game bundles, Levels 1-36, 229 Monster Cards, a built-in Save Data Inspector, <strong>5 recovered 3D/UI Content Editors</strong> (<code>editors/</code>: Map, Model, Nano, Effect &amp; UI Studio + loopback <code>studio-server.py</code>), <strong>119 compiled Nuxt 3 bundles</strong> covering <strong>61 routes</strong> (24 <code>/admin/*</code> staff panels + 37 public/wiki screens), <strong>1,341 Wiki JSONs</strong>, <strong>46 promo media/artwork/font files</strong>, and the <strong>228-call-site HTTP API contract audit</strong> (<code>web-archive/</code>).
</p>

<p align="center">
  <a href="https://fusionfallreborn.com/">
    <img src="https://img.shields.io/badge/Official%20Site-fusionfallreborn.com-00b4d8?style=for-the-badge" alt="FusionFall Reborn Official Website fusionfallreborn.com">
  </a>
  <a href="https://github.com/fusionfallreborn/fusionfall-reborn-september/releases/tag/v1.0.1">
    <img src="https://img.shields.io/badge/Download-September%20WebGL2%20v1.0.1-4cc71e?style=for-the-badge" alt="Download FusionFall Reborn September WebGL2 Release">
  </a>
  <img src="https://img.shields.io/badge/Engine-Pure%20WebGL2%20%2B%20Three.js-0f86cf?style=for-the-badge" alt="Pure WebGL2 and Three.js Engine">
  <a href="#5-recovered-content-editors-staff-admin-frontends--wiki-archive">
    <img src="https://img.shields.io/badge/Tools-5%20Browser%20Editors%20%2B%20Web%20Archive-f59e0b?style=for-the-badge" alt="5 Browser Content Editors and Web Archive">
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20Browser%20%7C%20Linux%20Server-1b9aaa?style=for-the-badge" alt="Platform Windows x64 Browser and Linux">
  <img src="https://img.shields.io/badge/Levels-1--36%20Unlocked-3de9ff?style=for-the-badge" alt="Levels 1 to 36">
  <img src="https://img.shields.io/badge/Code%20License-MIT-86e83f?style=for-the-badge" alt="MIT License">
</p>

<p align="center">
  <a href="#quick-download-play-fusionfall-in-3-steps-windows-10--11-x64"><strong>Download &amp; Play Free</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#screenshots"><strong>Screenshots</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#5-recovered-content-editors-staff-admin-frontends--wiki-archive"><strong>5 Editors &amp; Web Archive</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#what-is-included-and-what-is-not"><strong>Features</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#running-or-building-from-source"><strong>Build &amp; Studio Launch</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#frequently-asked-questions"><strong>FAQ</strong></a>
</p>

> **Official Website & Release Verification ([fusionfallreborn.com](https://fusionfallreborn.com/)):** **[fusionfallreborn.com](https://fusionfallreborn.com/)** is the sole official website for this open-source GitHub project — **[Download Windows v1.7.1](https://fusionfallreborn.com/download/)** &middot; **[Interactive 3D Character & Nano Wiki](https://fusionfallreborn.com/wiki/3d-models/)** &middot; **[Decompilation & 5 Modding Editors](https://fusionfallreborn.com/open-source-decomp-and-modding/)** &middot; **[How to Spot a Fake (`/official/`)](https://fusionfallreborn.com/official/)** &middot; **[Which Site Is Real? (Domain & SHA-256 Check)](https://fusionfallreborn.com/which-site-is-real/)** *(`fusionfallreborn.com` never collects logins or payments and publishes 60+ MB of public MIT code here on GitHub, unaffiliated with any closed-source `.net` sites; for zero-install WebGL2 browser multiplayer with friends, visit **[FusionFall Forever at fusionfall.org](https://fusionfall.org/play-fusionfall/)** & **[Player Safety](https://fusionfall.org/fusionfall-safety/)**)*.  


> **Pure WebGL2 September vs. December WASM:** This repository is the dedicated **pure WebGL2 / Three.js September edition** (pure JS renderer, classic September UI, original high-resolution UnityWeb textures, straightforward browser-first modding, plus all 5 Content Editors & Web/Wiki archive). Looking for the **December C++20 WebAssembly SIMD128 build** with December Nanos, hollow-cuff gauntlets, Player Stores, hourly events, 247 achievements, titles, and raw December captures? See **[fusionfallreborn/fusionfall-reborn](https://github.com/fusionfallreborn/fusionfall-reborn)**.

<p align="center">
  <img src="docs/screenshots/launcher-home.jpg" alt="FusionFall Reborn Singleplayer Launcher Home Screen" width="900">
</p>

---

## Quick Download: Play FusionFall in 3 Steps (Windows 10 / 11 x64)

Looking to **download FusionFall** or **download FusionFall Reborn** for instant offline singleplayer without configuring a database, web host, or account server?

1. Open the **[Releases page](https://github.com/fusionfallreborn/fusionfall-reborn-september/releases/tag/v1.0.1)** and download **`FusionFall-Reborn-Singleplayer-v1.0.1-win64.zip`**.
2. Extract the entire ZIP to a normal writable folder (for example `C:\Games\FusionFall-Reborn\`; avoid `Program Files` so portable saves stay next to the `.exe`).
3. Double-click **`FusionFall Reborn.exe`**, wait ~2–3 seconds until all three green status lights turn on, and click **PLAY NOW**.
   - On the in-game login screen, click **CREATE A NEW ACCOUNT** and pick any username (4+ characters) and password (8+ characters). Your account is saved locally on your PC inside `saves\save.db` with bcrypt password hashing.
   - Prefer Chrome, Edge, or Firefox? Click **Play in Browser** (or press `Ctrl+Shift+B`) to play in your default desktop browser while the launcher runs your local server.

> **First-run Windows SmartScreen notice:** Because this is a free, community open-source release without a commercial EV code-signing certificate yet, Windows Defender SmartScreen may display *"Windows protected your PC"*. Verify your download against **`SHA256SUMS.txt`** from the same release first (see [Signing & Checksum Verification](docs/SIGNING-AND-VERIFICATION.md)), then choose **More info → Run anyway** if the hash matches.

---

## Screenshots

| Live 3D World (Future Sector V) | Character Creation (HQ Toon Shader) |
| :---: | :---: |
| ![FusionFall Reborn 3D Sector V Overworld](docs/screenshots/world-sector-v.jpg) | ![FusionFall Reborn Character Creation](docs/screenshots/character-creation.jpg) |

| Built-In Save Data Inspector | Uncluttered Settings & Low-Resource Mode |
| :---: | :---: |
| ![Local Save Data Inspector](docs/screenshots/launcher-save-inspector.jpg) | ![Launcher Settings Panel](docs/screenshots/launcher-settings.jpg) |

| Classic `~` Skip Tutorial Dialog | Future Overworld `~` Skip Future Dialog |
| :---: | :---: |
| ![Skip Tutorial Dialog](docs/screenshots/skip-tutorial-dialog.jpg) | ![Skip Future Zone Dialog](docs/screenshots/skip-future-dialog.jpg) |

---

## 5 Recovered Content Editors, Staff Admin Frontends & Wiki Archive

Alongside the pure WebGL2 September game build, this repository preserves the complete browser modding studio and static public web/wiki/admin frontend archive for modders and preservationists.

### 1. Browser Content Creation Studio (`editors/`)
Launch all five recovered FusionFall Reborn editors locally on `127.0.0.1` (`powershell -ExecutionPolicy Bypass -File .\scripts\start-admin-editors.ps1` or `python3 -B editors/studio-server.py`, then open `http://127.0.0.1:8788/`):

| Editor / Tool | Path | What You Can Build & Edit |
| :--- | :--- | :--- |
| **World & Map Overlay Editor** | `editors/captured/mapeditor/` | Terrain splats, water planes, sky & lighting presets, regions, FX boxes, custom props (includes the 1,511-entry `props_catalog.json` & `engine/p3wr9db.js`), collision, and NPC placements |
| **Models & Items Editor** | `editors/captured/modeleditor/` | Item fits, FBX imports, hair rigging & weight painting, weapon trails, icon presets, textures, and Human NPC appearance recipes |
| **Nano Editor** | `editors/captured/nanoeditor/` | Animated 3D Nano previews, clip retargeting, rig documents, texture swaps, and sound-event bindings |
| **Effects Editor** | `editors/captured/effecteditor/` | Particle/VFX property overrides, custom effect definitions, presets, and textures with live mannequin preview |
| **UI Layout Editor** | `editors/captured/uieditor/` | Visual HUD & menu layout canvas with all **11 recovered screen templates** (`world-hud`, `inventory`, `journal`, `worldmap`, `nanocom-menu`, `email`, `game-guide`, `gmpanel`, `item-collection`, `settings`, `catalog`) |
| **Shared 3D Toolkit & Local Server** | `editors/captured/shared/` & `editors/studio-server.py` | Reusable Three.js viewport (`stage.js`), FBX loader (`fbx.js`), transform gizmos, drop uploader, and loopback-only draft server saving safely to `editors/.drafts/` |

### 2. Recovered Website, Staff Admin Frontends, Wiki & Promo Media (`web-archive/`)
- **119 Compiled Nuxt 3 Frontend Bundles (`web-archive/nuxt-frontend/_nuxt/`):** Preserves the compiled Vue/JS frontends for **all 61 website routes**, including **19 additional `/admin/*` staff & live-ops panels** beyond the 5 editors (Server Status, Online Players + Teleport, Players, Inventory, Item Owners, Live Player Stores/Stalls monitor, GM Mail with taros & items, Live Chat Tail & Search, Logs, Punishments/Spam, Character Name Approval queue, Bio Moderation queue, Comments & Forum moderation, News/Patch Notes composer, and Video manager) plus **37 public portal, wiki, leaderboard, forum & player-card routes** (`/card/:server/:id`).
- **1,341 Captured Wiki JSON Files (`web-archive/wiki-data/`):** Structured `/api/wiki/*` data for items, missions, mobs, Nanos, and NPCs alongside static HTML page snapshots (`web-archive/html/`).
- **46 Promo Media, Artwork & Font Files (`web-archive/assets/`):** Includes the captured promo video (`ffr-001-0284-111-edb377ba.mp4`), official event/boost artwork (`beka-event`, `server-boost`, launch & server backgrounds, story/overview art), and website fonts (`ChaletBook-Regular.ttf`).
- **Full API Contract & Router Audit (`web-archive/contracts/`):** `CONTRACTS.md`, `contracts.json`, `editor-invocations.json`, `router-references.json`, and `API-AUDIT.md` documenting all **228 client HTTP call sites** across **189 endpoint families** (including **96 `/api/admin/*` endpoints**).

---

## What Is Included (and What Is Not)

This repository contains **only** the local pure WebGL2 game stack, loopback content editors, and static public archive (**no live-server backend code, no nginx/Apache configs, no external analytics, and no live-server credentials**):

- **Desktop Launcher (`launcher/`):** Custom Electron shell inspired by the classic FusionFall launcher aesthetic (`Jefferies` & `ChaletBook` fonts, frameless dark-glass top bar, Computress sidebar, instant **Play in Window** or **Open in Browser**, live **Save Data Inspector** with WAL-safe backups, JSON export, and server log drawer).
- **OpenFusion / OpenFusionFall Server Fork (`server/`):** Clean, standalone C++17 game server derived from [OpenFusion](https://github.com/OpenFusionProject/OpenFusion) with **Reborn** table data, SQLite WAL storage, bcrypt authentication, security hardening, and crash/exploit fixes.
- **Localhost Pure WebGL2 Game Client & Files (`game/`):** Clean September 2026 WebGL2 / Three.js client (`build 2026-09-01-px1`) with reproducible bug-fix patches (`tools/patches/clean-patches.json`), WASM LZMA bundle worker, modular runtime scripts (`game/runtime/`), and all **393 original UnityWeb `.unity3d` / `.resourceFile` bundles** (`527.41 MiB`).
- **5 Recovered Browser Content Editors & Local Studio (`editors/`):** All five recovered FusionFall Reborn content creation editors (**World & Map Overlay Editor**, **Models & Items Editor**, **Nano Editor**, **Effects Editor**, and **UI Layout Editor** with 11 screen templates) plus their `/shared/` 3D/FBX/gizmo toolkit and a loopback-only Python draft server (`editors/studio-server.py`).
- **Recovered Web, Staff Admin & Wiki Archive (`web-archive/`):** All **119** compiled Nuxt 3 frontend bundles covering **61** routes (including **24 `/admin/*`** staff/GM/moderation/stalls/mail/chat/news dashboards and **37** public/wiki/community/profile/card screens), **1,341** captured Wiki JSON files, promotional video/artwork/fonts (`web-archive/assets/`), and the complete **228-call-site HTTP API contract audit** (`web-archive/contracts/CONTRACTS.md`).
- **Loopback WebSocket Bridge (`gateway/`):** Zero-dependency Python 3 alternative to Electron if you want to run the server headlessly on Windows or Linux and connect from any WebGL2 browser on `127.0.0.1`.

### Key Gameplay Features

- **Pure Classic FusionFall Reborn (Base Experience):** Levels **1–36** fully unlocked (`contentcap=36`), covering the Future and the Past, all 296 warps, 10 S.C.A.M.P.E.R. stops, 35 Monkey Skyway stops, 32 Infected Zone races, 138 instances, 840 crates, 348 eggs, 42 Nanos, and 2,636 mission task rows, with **no** unfaithful overhaul mods mixed in.
- **229 Synced Monster Cards (IDs 1–250):** 1:1 parity between `server/tdata/xdt.json` and client tables (`9` bosses at 25 kills, `77` Mob Leaders at 50 kills, `143` normal mobs at 250 kills), plus live card search and lazy DOM rendering.
- **Base-Game Bug Fixes & Parity Backports:**
  - **Classic `~` Skip Tutorial & Skip Future UI:** Press **`~`** (tilde/backquote) inside Dexter's Ship, the 3D Tutorial, or the Future overworld for an authentic FusionFall `systemDialogBox` popup to **Skip Tutorial** (start in Future Sector V at Level 1 with Buttercup) or **Skip to Past / Skip Future** (jump to Level 4 with Buttercup, Numbuh Two, Eddy, and Eduardo + one-click warp to the Time Lab to pick your guide). Configurable via `allowskipfuture=true` in `server.ini`.
  - Fixed HQ desktop GPU toon shader (`ToonMaterial` GLSL `ffTexHQ`), `TOON OUTLINE` toggle in **Options → Graphics**, Nano model loading, and full in-world HUD styling.
  - Multi-threaded Web Worker WASM LZMA bundle decompression (cached automatically in IndexedDB after first load).
  - Repeatable Fusion & drop lairs, permanent vehicles, character-select slot reordering, Costume Dye enter-view sync + UI fixes, Nano Book layout polish, stock hair motion, Croc Pot preserving enchantments, 1-second weapon-swap cooldown, Heal Potion level gates (`20/25/30`), 4.5 s corpse linger, and mobile/tablet touch-control support.
  - Full item-by-item list in [PARITY-AND-PATCHES.md](PARITY-AND-PATCHES.md) and [docs/UNITY-PARITY-MATRIX.md](docs/UNITY-PARITY-MATRIX.md).
- **Localhost-Only & 100% Portable Saves:**
  - Binds strictly to **`127.0.0.1`** with RFC 6455 `Origin` validation and WebSocket frame limits.
  - Saves automatically to `saves\save.db` right next to `FusionFall Reborn.exe` (falls back to `%APPDATA%` only if extracted into a read-only directory).
  - Auto-saves every 15 seconds (configurable in **Settings**), checkpoints SQLite WAL cleanly on exit, and never exposes password hashes in the inspector or JSON exports.
- **Resource-Optimized for Everyday PCs:**
  - Trims unused Chromium subsystems (`MediaRouter`, `OptimizationHints`, `Translate`, `BackForwardCache`, background updates/sync) and caps V8 heap growth.
  - Pauses all launcher backdrop compositing and idle glow animations while you are inside the 3D `PLAY` view.
  - Streams game bundles with `ETag` / `304 Not Modified`, `immutable` cache headers, and TCP-to-WebSocket backpressure pause/resume.
  - Strips 54 unused Electron UI locale `.pak` files (`~35 MB` smaller download).
  - Optional **Low-Resource Graphics Mode** toggle inside **Settings** for older laptops and integrated GPUs.

---

## System Requirements

| Component | Minimum | Recommended |
| :--- | :--- | :--- |
| **OS (Desktop Launcher)** | Windows 10 64-bit | Windows 10 / 11 64-bit |
| **OS (Server + Browser Mode)** | Windows 10 / Linux x86_64 | Windows 10+ / Ubuntu 22.04+ |
| **CPU** | Dual-core 2.0 GHz x64 | Quad-core 2.5 GHz+ x64 |
| **RAM** | 4 GB (enable Low-Resource Mode) | 8 GB+ |
| **GPU** | Any WebGL2-capable GPU (OpenGL ES 3.0 / D3D11) | Dedicated or modern integrated GPU |
| **Storage** | 1.5 GB free (incl. IndexedDB bundle cache) | 2 GB SSD |

*Measured baseline idle footprint on Windows x64:* bundled `fusion.exe` server (`14,676` tracked entities, `2,538` chunks) uses **`~154 MB` RAM**; Electron launcher shell uses **`~481 MB` RAM** before opening the 3D scene (`~800 MB–1.3 GB` total once active in Future Sector V).

---

## Repository Structure

```text
fusionfall-reborn-september/
├── launcher/        # Standalone Electron singleplayer launcher, Node WS gateway & Save Inspector
│   └── assets/      # Classic FusionFall launcher backdrop, buttons, banner & local fonts
├── server/          # C++17 OpenFusion Reborn server fork (src/, tdata/, sql/, vendor/)
├── game/            # Pure WebGL2 / Three.js game client & all 393 original UnityWeb bundles
│   ├── play/        # Minimal localhost game boot shell & patched reborn-client.js
│   ├── bundles/     # 393 .unity3d / .resourceFile game archives (527.41 MiB) + manifests
│   ├── client/      # Client JSON tables (fwyh8m/), sealed UI styles & pristine zqv4mt8.js
│   ├── engine/      # WASM LZMA Web Workers, shaders.json & game fonts
│   ├── runtime/     # 29 modular JS/CSS runtime helpers (HUD, mobile, cards, resume, audio)
│   ├── maps/        # Map overlay definitions
│   └── overlays/    # Item/NPC/Nano prop & texture overlays
├── editors/         # 5 recovered Reborn content editors (map/model/nano/effect/UI), /shared/ 3D toolkit & loopback studio-server.py
├── web-archive/     # 119 Nuxt 3 frontend bundles (61 routes / 24 /admin/* screens), 1,341 Wiki JSONs, promo media & API contracts
├── gateway/         # Zero-dependency Python 3 loopback WebSocket & HTTP server (optional)
├── config/          # Example loopback server & gateway configs
├── scripts/         # Build & local startup scripts for Windows and Linux (incl. start-admin-editors)
├── tools/           # Integrity check, hygiene scanner, protocol smoke test & bundle rebuilder
└── docs/            # Detailed setup, build, save data, signing, protocol & troubleshooting docs
```

---

## Running or Building From Source

Full step-by-step instructions (including Linux, Zig `0.13.0`, MinGW, GCC/Clang, and creating your own portable `.zip`) are in **[docs/INSTALL-AND-BUILD.md](docs/INSTALL-AND-BUILD.md)**.

### Quick Windows Source Build

```powershell
# 1. Clone the September Pure WebGL2 repository
git clone https://github.com/fusionfallreborn/fusionfall-reborn-september.git
cd fusionfall-reborn-september

# 2. Verify all game bundles, JSON tables, Monster Cards & patched client hash
python -B tools/verify-integrity.py
python -B tools/security-scan.py

# 3. Compile the C++17 OpenFusion server fork (requires Zig 0.13.0 or MinGW-w64)
powershell -ExecutionPolicy Bypass -File .\scripts\build-server.ps1 -Target windows

# 4a. Run via the Electron desktop launcher (requires Node.js 22+)
cd launcher
npm install
npm start

# 4b. Or run headless with Python 3 and open http://127.0.0.1:8080/play/ in any WebGL2 browser
.\scripts\start-windows.ps1 -OpenBrowser

# 4c. Launch the 5 recovered Content Editors locally at http://127.0.0.1:8788/
powershell -ExecutionPolicy Bypass -File .\scripts\start-admin-editors.ps1
```

### Quick Linux Local Server Build

```bash
./scripts/build-server.sh
./scripts/start-linux.sh
# Then open http://127.0.0.1:8080/play/ in any WebGL2 browser
```

### Package a Standalone Windows x64 Release

```powershell
powershell -ExecutionPolicy Bypass -File .\launcher\package-win64.ps1 -Zip
```

### Reproducibly Rebuild `game/play/reborn-client.js`

```bash
python -B tools/rebuild-client-bundle.py --input game/client/zqv4mt8.js
python -B tools/rebuild-client-bundle.py --verify
```

---

## Documentation Index

- **[Installation & Build Guide](docs/INSTALL-AND-BUILD.md):** Windows & Linux setup, compiling `fusion`, packaging Electron.
- **[Launcher, Saves & Controls Guide](docs/LAUNCHER-AND-SAVES.md):** Where `save.db` lives, WAL backups, JSON exports, keyboard shortcuts & singleplayer GM commands.
- **[Signing & Verification Guide](docs/SIGNING-AND-VERIFICATION.md):** How to verify `SHA256SUMS.txt`, SmartScreen details & Authenticode signing for maintainers.
- **[Troubleshooting & FAQ](docs/TROUBLESHOOTING.md):** Solutions for first-load timing, graphics settings, ports & save recovery.
- **[Architecture Overview](docs/ARCHITECTURE.md):** How the launcher, loopback gateway, C++ server, and WebGL2 client fit together.
- **[Protocol Changes](docs/PROTOCOL-CHANGES.md):** Clean packet additions on top of OpenFusion (`char-select` reorder, costume dye sync, etc.).
- **[Parity Matrix](docs/UNITY-PARITY-MATRIX.md)** & **[Patch Notes](PARITY-AND-PATCHES.md):** Unity Reborn comparison and every applied bug-fix group.
- **[Security Guide](SECURITY.md):** Threat model, loopback isolation, hardening & password hashing.
- **[Changelog](CHANGELOG.md):** Release history (`v1.0.1`).

---

## Frequently Asked Questions

- **Does this need an internet connection to play?**  
  No. Once downloaded and extracted, the server, WebSocket bridge, game bundles, and SQLite database all run offline on `127.0.0.1`.
- **Where is my progress saved?**  
  Inside `saves\save.db` next to `FusionFall Reborn.exe`. You can click **SAVE DATA** inside the launcher at any time (or press `Ctrl+Shift+S`) to view the exact file path, inspect every hero/item/Nano/mission/Monster Card, or create a one-click backup.
- **Can I enable GM / admin commands for singleplayer exploration?**  
  Yes. Open **SETTINGS** in the launcher, check **Enable GM / Admin commands**, and click **Save Changes**. That enables `/level`, `/taros`, `/summon`, `/goto`, and related OpenFusion commands on your private loopback server.
- **Why does the very first Tutorial load take longer than subsequent loads?**  
  The first time you enter the Tutorial, the browser decompresses the `26 MB` original LZMA `Tutorial.resourceFile` archive inside a Web Worker and caches the result locally in IndexedDB. Every load after that is fast.
- **Is this derived from OpenFusion / OpenFusionFall?**  
  Yes. The C++17 `server/` fork is derived from the MIT-licensed [OpenFusion](https://github.com/OpenFusionProject/OpenFusion) server emulator, configured with Reborn table data and isolated fixes for the September 2026 WebGL2 client.

---

## Licensing & Attribution

- **Open-Source Code (MIT):** The C++17 OpenFusion server fork (`server/src/`), Electron launcher & Node gateway (`launcher/`), Python loopback gateway (`gateway/`), build/launch scripts (`scripts/`), runtime helper modules (`game/runtime/`), and verification tools (`tools/`) are licensed under the **MIT License**. See [LICENSE.md](LICENSE.md).
- **Original Game Assets:** Original *Cartoon Network Universe: FusionFall* art, 3D models, textures, audio, fonts, and table data belong to their respective copyright holders (Cartoon Network / Warner Bros. Discovery, Grigon Entertainment, and original FusionFall Reborn contributors) and are **not** covered by the MIT License. Provided strictly for non-commercial archival, preservation, and private local singleplayer play.
