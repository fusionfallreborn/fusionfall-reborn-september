# Security Guide: FusionFall Reborn Singleplayer & Local Server

This repository is designed **localhost-first**: the desktop launcher and default scripts bind strictly to `127.0.0.1` so your private game world and SQLite save database never leave your computer.

## 1. Local Singleplayer Safety Defaults

- **Loopback-only networking:** The Electron launcher (`launcher/main.js` + `launcher/gateway.js`) binds the HTTP asset server, WebSocket bridge, login TCP port, and shard TCP port strictly to `127.0.0.1`.
- **Origin verification:** Both `launcher/gateway.js` and `gateway/websocket-gateway.py` validate the browser `Origin` header on every WebSocket upgrade request, rejecting cross-site connections with HTTP `403`.
- **Strict path traversal guards:** Static file handlers reject null bytes, `..` segments, and resolved paths outside `game/`.
- **Offline Chromium profile:** Unused Chromium background subsystems (`MediaRouter`, `OptimizationHints`, `Translate`, component updater, sync) are disabled in `launcher/main.js`.
- **Password hashing:** Account passwords inside `saves/save.db` are hashed with vendored salted **bcrypt**. The read-only **Save Data Inspector** and JSON exporter intentionally omit password hash columns.
- **No hardcoded admin accounts:** `adminaccounts=` is blank and `testingautoadmin=false` by default (can be opted into inside **Settings** strictly for your local singleplayer world).

## 2. Hardening Compiled Into the C++ Server

- **Compiler flags:** `-O2`, `-fPIE`, `-D_FORTIFY_SOURCE=2`, `-fstack-protector-strong`, `-Wl,-z,relro`, `-Wl,-z,now` on Linux; `--dynamicbase`, `--nxcompat`, `--high-entropy-va` on Windows.
- **Linux syscall sandbox:** Optional `seccomp` filter (`sandbox=true` in `config.ini`).
- **Gateway limits:** Strict RFC 6455 masked client frames, `1 MiB` max frame limit, keepalive pings, TCP backpressure pause/resume, and connection caps.
- **Server-side authority & stability fixes:**
  - Coordinate, speed, era, and warp proximity checks
  - Atomic SQLite transactions (`BEGIN IMMEDIATE`) for trades, stalls, dyes, inventory moves, mail, and character-slot swaps
  - Shard handoff ticket IP binding (`bindshardsessionip=true`)
  - 1-second weapon-swap cooldown
  - Heal Potion I–III server-side level gates (`Lv 20 / 25 / 30`)
  - Dead chunk entity reference guards and `delay=0` timer/AI crash guards

## 3. Packet Obfuscation Note (If Opening Beyond `127.0.0.1`)

- The captured September 2026 WebGL2 client derives game-layer packet keys using OpenFusion's standard public `splitmix64` seed embedded in client JavaScript. That layer is **obfuscation only, not transport encryption**.
- On `127.0.0.1` (default singleplayer), traffic never touches the network.
- If you ever host for friends on a LAN or private server, **always** place a TLS-terminating reverse proxy (`https://` and `wss://`) in front of the gateway, keep TCP login/shard ports bound to `127.0.0.1`, keep `testingautoadmin=false`, set an explicit `--origin` allowlist, and advise players never to reuse passwords from other sites.

## 4. Verifying Releases & Reporting Issues

- Always compare downloaded release archives against `SHA256SUMS.txt` published alongside each GitHub Release. See [docs/SIGNING-AND-VERIFICATION.md](docs/SIGNING-AND-VERIFICATION.md).
- Before submitting pull requests or publishing forks, run:
  ```bash
  python -B tools/verify-integrity.py
  python -B tools/security-scan.py
  ```
- Never commit `*.db`, `*.db-wal`, `*.db-shm`, `config.ini`, `.env`, `.pem`, `.key`, `.pfx`, or personal save files.
- To report a security issue, open a private security advisory on GitHub or open an issue without posting private credentials or exploit payloads against third-party servers.

## 5. Official Website, Zero-Credential Policy & Release Verification

- **Sole Official Project Website:** [https://fusionfallreborn.com/](https://fusionfallreborn.com/) (bidirectionally linked from [`github.com/fusionfallreborn`](https://github.com/fusionfallreborn))
- **Zero-Account & Zero-Payment Policy:** `fusionfallreborn.com` collects **zero accounts, zero passwords, zero emails, and zero payments**. There is no registration form or store checkout anywhere on `fusionfallreborn.com`.
- **Local Zero-Upload SHA-256 Checksum Verifier:** [https://fusionfallreborn.com/tools/verify-download/](https://fusionfallreborn.com/tools/verify-download/)
- **Published Windows v1.7.1 Release Record (`814,176,298` bytes, commit `3fd65f5e756aeefa0c13d39f407428f0c7e79cca`):** [https://fusionfallreborn.com/releases/windows-1-7-1/](https://fusionfallreborn.com/releases/windows-1-7-1/)
- **How to Spot a Fake Site or Unverified Download:** [https://fusionfallreborn.com/official/](https://fusionfallreborn.com/official/) · [Which Site Is Real?](https://fusionfallreborn.com/which-site-is-real/)
- **Public SHA-256 Verification Manifest (GitHub Gist):** [https://gist.github.com/fusionfallreborn/9247837ccca4a694fe305ebed857b26a](https://gist.github.com/fusionfallreborn/9247837ccca4a694fe305ebed857b26a)

```text
5bb059f84da3b01c5565d5debc6a6424ad0b42521b9dd0e8405a8089bafd60c9  FusionFall-Reborn-December-v1.7.1-win64.zip
```
