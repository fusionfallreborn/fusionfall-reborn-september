# FusionFall Reborn Recovered Web Frontends, Staff Panels, Wiki & Media Archive

This directory preserves the recovered website frontend bundles, staff/admin Nuxt page modules, captured HTML snapshots, wiki JSON dataset, promo media/fonts, and complete HTTP API contract documentation from the FusionFall Reborn web archive.

## Directory Layout

- **`nuxt-frontend/_nuxt/`** (`119` files): All compiled Nuxt 3 JavaScript and CSS frontend chunks covering **all `61` website routes**:
  - **5 Editor host routes:** `/admin/mapeditor`, `/admin/modeleditor`, `/admin/nanoeditor`, `/admin/effecteditor`, `/admin/uieditor`
  - **19 Additional Staff & Live-Ops Admin Panel frontends:**
    - *Server & Player Ops:* `/admin`, `/admin/servers`, `/admin/online` (with `/api/admin/teleport`), `/admin/players`, `/admin/inventory`, `/admin/items` (with `/api/admin/itemowners`), `/admin/stalls` (Player Stores monitor), `/admin/mail` (GM mail with taros/items), `/admin/chat` (live chat tail & search), `/admin/logs`
    - *Moderation Queues:* `/admin/punished`, `/admin/names` (character name review), `/admin/bios` (bio review), `/admin/comments`, `/admin/forum`
    - *Content & Media:* `/admin/news`, `/admin/news/new`, `/admin/news/:slug()`, `/admin/videos`
  - **37 Public Portal, Wiki & Community routes:** `/`, `/about-game/*`, `/account/*`, `/servers`, `/play`, `/help/*`, `/legal/*`, `/wiki/*` (`items`, `missions`, `mobs`, `nanos`, `npcs`), `/community/leaderboard`, `/community/player/:server/:id`, `/card/:server/:id`, `/community/forum/*`, `/community/news/*`, `/community/videos`
- **`html/`**: Captured static HTML snapshots of the public portal, wiki, leaderboard, news, forum, FAQ, status, and legal pages.
- **`wiki-data/`** (`1,341` JSON files): Captured `/api/wiki/*` JSON dataset for items, missions, mobs, nanos, and NPCs.
- **`assets/`** (`media/`, `img/`, `fonts/`) (`46` files): Captured promo video (`assets/media/video/ffr-001-0284-111-edb377ba.mp4`), promotional artwork (`beka-event-ffr-02-5396c5ff.png`, `server-boost-ffr-02-6177033e.png`, `ff_launch_bg.png`, `reborn_server_bg.png`, story/overview art), and website fonts (`ChaletBook-Regular.ttf`, etc.).
- **`contracts/`**:
  - `CONTRACTS.md` & `contracts.json`: Complete static extraction of **228 HTTP call sites** across **189 method/path families** (including all **96 `/api/admin/*`** endpoints).
  - `editor-invocations.json`: Call sites for every editor API wrapper.
  - `router-references.json`: Extracted Nuxt router table listing all 61 routes and chunk mappings.
  - `API-AUDIT.md`: Architecture and workflow notes for all public and admin client contracts.

## Provenance & Boundaries
- Only public anonymous frontend assets, public API responses, and static client contract analyses are included.
- No private backend source code, account databases, session cookies, credentials, or private keys are included.
