#!/usr/bin/env python3
"""Localhost-only studio server for the recovered FusionFall Reborn editors.

Serves the five recovered browser editors (mapeditor, modeleditor, nanoeditor,
effecteditor, uieditor) plus /shared/, /ui/, and the repository's local game/
assets on 127.0.0.1, saving edits as isolated JSON/image drafts under
editors/.drafts/ without modifying live files or executing system commands.
"""
from __future__ import annotations

import argparse
import base64
import http.server
import json
import mimetypes
from pathlib import Path
import re
import socketserver
import sys
import time
import urllib.parse

REPO_ROOT = Path(__file__).resolve().parents[1]
EDITORS_ROOT = Path(__file__).resolve().parent
CAPTURED_ROOT = EDITORS_ROOT / "captured"
GAME_ROOT = REPO_ROOT / "game"
SERVER_TDATA = REPO_ROOT / "server" / "tdata"
DRAFTS_ROOT = EDITORS_ROOT / ".drafts"

SAFE_NAME = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
SAFE_IMAGE = re.compile(r"^[A-Za-z0-9._-]{1,120}\.(png|jpg|jpeg|webp)$", re.IGNORECASE)
DATA_IMG = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$")

EDITORS = ("mapeditor", "modeleditor", "nanoeditor", "effecteditor", "uieditor")

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("image/webp", ".webp")


def _safe_name(name: str, image: bool = False) -> str:
    if not isinstance(name, str) or name in (".", "..") or not SAFE_NAME.fullmatch(name):
        raise ValueError("Invalid asset name")
    if image and not SAFE_IMAGE.fullmatch(name):
        raise ValueError("Image filename must end in .png, .jpg, .jpeg, or .webp")
    return name


def _read_json(path: Path, default=None):
    if path.is_file():
        return json.loads(path.read_text(encoding="utf-8"))
    return default


def _write_json(path: Path, payload) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    return int(time.time())


def _save_image_data_url(directory: Path, name: str, data_url: str) -> dict:
    clean = _safe_name(name, image=True)
    m = DATA_IMG.fullmatch(data_url or "")
    if not m:
        raise ValueError("Image data must be a base64 PNG, JPEG, or WebP data URL")
    raw = base64.b64decode(m.group(2), validate=True)
    if len(raw) > 16 * 1024 * 1024:
        raise ValueError("Image exceeds 16 MiB local draft limit")
    directory.mkdir(parents=True, exist_ok=True)
    (directory / clean).write_bytes(raw)
    return {"name": clean, "bytes": len(raw), "savedAt": int(time.time())}


def _list_files(directory: Path, suffix: str | None = None) -> list[dict]:
    if not directory.is_dir():
        return []
    out = []
    for p in sorted(directory.iterdir()):
        if not p.is_file():
            continue
        if suffix and not p.name.lower().endswith(suffix):
            continue
        st = p.stat()
        out.append({"name": p.name, "bytes": st.st_size, "mtime": int(st.st_mtime)})
    return out


def _editor_host_html(editor_name: str) -> bytes:
    titles = {
        "mapeditor": "World & Map Overlay Editor",
        "modeleditor": "Models & Items Editor",
        "nanoeditor": "Nano Editor",
        "effecteditor": "Effects Editor",
        "uieditor": "UI Layout Editor",
    }
    title = titles.get(editor_name, editor_name)
    html = f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>FusionFall Reborn Studio - {title}</title>
  <link rel="stylesheet" href="/{editor_name}/editor.css">
  <style>
    html, body {{ margin: 0; padding: 0; width: 100%; height: 100%; background: #0b1422; color: #e8f3ff; font-family: system-ui, sans-serif; }}
    #editor-root {{ width: 100%; height: 100%; }}
  </style>
</head>
<body>
  <div id="editor-root"></div>
  <script type="module">
    import * as mod from "/{editor_name}/main.js";
    const root = document.getElementById("editor-root");
    const mount = mod.mount || mod.default || mod.init || mod.start;
    if (typeof mount === "function") {{
      mount(root);
    }}
  </script>
</body>
</html>
"""
    return html.encode("utf-8")


class StudioHandler(http.server.BaseHTTPRequestHandler):
    server_version = "FFRebornLocalStudio/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write(f"[studio] {self.address_string()} - {fmt % args}\n")

    def _send_bytes(self, status: int, data: bytes, ctype: str):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _send_json(self, status: int, obj):
        self._send_bytes(status, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8")

    def _read_body_json(self):
        length = int(self.headers.get("Content-Length") or "0")
        if length <= 0:
            return {}
        if length > 32 * 1024 * 1024:
            raise ValueError("Request body exceeds 32 MiB limit")
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8")) if raw else {}

    def _serve_file(self, path: Path):
        if not path.is_file():
            self._send_json(404, {"error": "Not found"})
            return
        ctype, _ = mimetypes.guess_type(str(path))
        self._send_bytes(200, path.read_bytes(), ctype or "application/octet-stream")

    def _resolve_static(self, req_path: str) -> Path | None:
        clean = urllib.parse.unquote(req_path).lstrip("/")
        if not clean:
            return EDITORS_ROOT / "index.html"
        parts = Path(clean).parts
        if any(p in ("..", "") for p in parts):
            return None
        top = parts[0]
        if top in (*EDITORS, "shared", "ui"):
            cand = CAPTURED_ROOT.joinpath(*parts)
            return cand if cand.is_file() else None
        if top.lower() == "game":
            rel = parts[1:]
            for base in (DRAFTS_ROOT / "game", GAME_ROOT, CAPTURED_ROOT / "game"):
                cand = base.joinpath(*rel)
                if cand.is_file():
                    return cand
        return None

    def _handle_api(self, method: str, path: str, query: dict[str, str]):
        parts = [urllib.parse.unquote(p) for p in path.strip("/").split("/")]
        if len(parts) < 3 or parts[:2] != ["api", "admin"]:
            self._send_json(404, {"error": "Unknown API route"})
            return
        area = parts[2]
        tail = parts[3:]
        body = self._read_body_json() if method in ("POST", "PUT", "PATCH") else {}

        if area == "me" and method == "GET":
            self._send_json(200, {"ok": True, "user": "localhost", "mode": "local-draft-studio"})
            return
        if area == "assetkey" and method == "GET":
            self._send_json(200, {"key": ""})
            return

        # --- Map / World Overlay Editor ---
        if area == "mapeditor":
            ov_dir = DRAFTS_ROOT / "overlays" / "maps"
            prop_dir = DRAFTS_ROOT / "overlays" / "custom" / "props"
            tex_dir = DRAFTS_ROOT / "overlays" / "custom" / "textures"
            if tail == ["status"] and method == "GET":
                self._send_json(200, {
                    "ok": True,
                    "mode": "local-draft",
                    "mapsDir": "editors/.drafts/overlays/maps",
                    "tdataDir": "server/tdata",
                })
                return
            if tail == ["overlays"] and method == "GET":
                items = []
                seen = set()
                for base in (ov_dir, GAME_ROOT / "overlays" / "maps"):
                    if base.is_dir():
                        for p in sorted(base.glob("*.json")):
                            if p.stem not in seen:
                                seen.add(p.stem)
                                st = p.stat()
                                items.append({"prefix": p.stem, "bytes": st.st_size, "mtime": int(st.st_mtime)})
                self._send_json(200, {"overlays": items})
                return
            if len(tail) == 2 and tail[0] == "overlays":
                prefix = _safe_name(tail[1])
                draft_f = ov_dir / f"{prefix}.json"
                base_f = GAME_ROOT / "overlays" / "maps" / f"{prefix}.json"
                if method == "GET":
                    doc = _read_json(draft_f, _read_json(base_f, None))
                    self._send_json(200, {"prefix": prefix, "doc": doc})
                    return
                if method == "POST":
                    rev = _write_json(draft_f, body.get("doc", body))
                    self._send_json(200, {"ok": True, "prefix": prefix, "savedAt": rev})
                    return
                if method == "DELETE":
                    if draft_f.exists():
                        draft_f.unlink()
                    self._send_json(200, {"ok": True, "prefix": prefix, "deleted": True})
                    return
            if tail == ["npcs"]:
                npc_draft = DRAFTS_ROOT / "overlays" / "npcs.json"
                if method == "GET":
                    data = _read_json(npc_draft, _read_json(SERVER_TDATA / "NPCs.json", {}))
                    self._send_json(200, {"npcs": data})
                    return
                if method == "POST":
                    rev = _write_json(npc_draft, body.get("npcs", body))
                    self._send_json(200, {"ok": True, "savedAt": rev})
                    return
            if len(tail) == 2 and tail[0] == "collision" and method == "POST":
                prefix = _safe_name(tail[1])
                rev = _write_json(DRAFTS_ROOT / "overlays" / "collision" / f"{prefix}.json", body.get("doc", body))
                self._send_json(200, {"ok": True, "prefix": prefix, "savedAt": rev})
                return
            if tail == ["custom", "props"]:
                if method == "GET":
                    self._send_json(200, {"props": _list_files(prop_dir, ".json")})
                    return
                if method == "POST":
                    nm = _safe_name(body.get("name", ""))
                    rev = _write_json(prop_dir / f"{nm}.json", body.get("meta", {}))
                    if "mesh" in body:
                        _write_json(prop_dir / f"{nm}.mesh.json", body["mesh"])
                    self._send_json(200, {"ok": True, "name": nm, "savedAt": rev})
                    return
            if tail == ["custom", "textures"]:
                if method == "GET":
                    self._send_json(200, {"textures": _list_files(tex_dir)})
                    return
                if method == "POST":
                    res = _save_image_data_url(tex_dir, body.get("name", ""), body.get("data", ""))
                    self._send_json(200, {"ok": True, **res})
                    return
            if tail == ["restart"] and method == "POST":
                self._send_json(501, {"error": "Local studio does not execute system restarts; restart your local OpenFusion server manually."})
                return

        # --- UI Layout Editor ---
        if area == "uilayouts":
            ui_dir = DRAFTS_ROOT / "uilayouts"
            screens_dir = CAPTURED_ROOT / "uieditor" / "screens"
            if not tail and method == "GET":
                docs = []
                if ui_dir.is_dir():
                    for p in sorted(ui_dir.glob("*.json")):
                        d = _read_json(p, {})
                        docs.append({"name": p.stem, "mtime": int(p.stat().st_mtime), "board": d.get("board")})
                screens = _read_json(screens_dir / "catalog.json", [])
                self._send_json(200, {"docs": docs, "screens": screens})
                return
            if not tail and method == "POST":
                nm = _safe_name(body.get("name", ""))
                doc = body.get("doc", {})
                rev = _write_json(ui_dir / f"{nm}.json", doc)
                self._send_json(200, {"ok": True, "name": nm, "doc": doc, "savedAt": rev})
                return
            if len(tail) == 1:
                nm = _safe_name(tail[0])
                f = ui_dir / f"{nm}.json"
                if method == "GET":
                    doc = _read_json(f, _read_json(screens_dir / f"{nm}.json", None))
                    if doc is None:
                        self._send_json(404, {"error": "Layout not found"})
                        return
                    self._send_json(200, {"name": nm, "doc": doc})
                    return
                if method == "DELETE":
                    if f.exists():
                        f.unlink()
                    self._send_json(200, {"ok": True, "name": nm, "deleted": True})
                    return

        # --- Nano Editor ---
        if area == "nanoeditor":
            nano_dir = DRAFTS_ROOT / "nanos"
            tex_dir = DRAFTS_ROOT / "overlays" / "custom" / "textures"
            if tail == ["nanos"] and method == "GET":
                base = _read_json(GAME_ROOT / "client" / "fwyh8m" / "nano-xdt.json", {})
                props = _read_json(nano_dir / "props.json", {})
                self._send_json(200, {"nanos": base, "props": props})
                return
            if tail == ["textures"]:
                if method == "GET":
                    self._send_json(200, {"textures": _list_files(tex_dir)})
                    return
                if method == "POST":
                    self._send_json(200, {"ok": True, **_save_image_data_url(tex_dir, body.get("name", ""), body.get("data", ""))})
                    return
            if tail == ["props"] and method == "POST":
                props = _read_json(nano_dir / "props.json", {})
                nid = str(body.get("id", ""))
                props[nid] = body
                rev = _write_json(nano_dir / "props.json", props)
                self._send_json(200, {"ok": True, "props": props[nid], "savedAt": rev})
                return
            if tail == ["model"]:
                nid = _safe_name(str(query.get("id") or body.get("id") or "0"))
                mf = nano_dir / f"model_{nid}.json"
                if method == "GET":
                    self._send_json(200, {"id": nid, "doc": _read_json(mf, {})})
                    return
                if method == "POST":
                    rev = _write_json(mf, body)
                    self._send_json(200, {"ok": True, "id": nid, "savedAt": rev})
                    return

        # --- Effect Editor ---
        if area == "effecteditor":
            efx_dir = DRAFTS_ROOT / "effects"
            tex_dir = DRAFTS_ROOT / "overlays" / "custom" / "textures"
            if tail == ["effects"] and method == "GET":
                self._send_json(200, {"effects": [], "props": _read_json(efx_dir / "props.json", {})})
                return
            if tail == ["textures"]:
                if method == "GET":
                    self._send_json(200, {"textures": _list_files(tex_dir)})
                    return
                if method == "POST":
                    self._send_json(200, {"ok": True, **_save_image_data_url(tex_dir, body.get("name", ""), body.get("data", ""))})
                    return
            if tail in (["props"], ["new"]) and method == "POST":
                props = _read_json(efx_dir / "props.json", {})
                eid = str(body.get("id") or body.get("name") or int(time.time()))
                props[eid] = body.get("doc", body)
                rev = _write_json(efx_dir / "props.json", props)
                self._send_json(200, {"ok": True, "id": eid, "props": props[eid], "savedAt": rev})
                return

        # --- Model / Item Editor ---
        if area == "modeleditor":
            mdl_dir = DRAFTS_ROOT / "models"
            tex_dir = DRAFTS_ROOT / "overlays" / "custom" / "textures"
            icon_dir = DRAFTS_ROOT / "overlays" / "custom" / "icons"
            prop_dir = DRAFTS_ROOT / "overlays" / "custom" / "props"
            if tail == ["items"] and method == "GET":
                self._send_json(200, _read_json(GAME_ROOT / "client" / "fwyh8m" / "item-xdt.json", {}))
                return
            if tail == ["characters"] and method == "GET":
                self._send_json(200, _read_json(GAME_ROOT / "client" / "fwyh8m" / "avatar-xdt.json", {}))
                return
            if tail == ["custom", "textures"]:
                if method == "GET":
                    self._send_json(200, {"textures": _list_files(tex_dir)})
                    return
                if method == "POST":
                    self._send_json(200, {"ok": True, **_save_image_data_url(tex_dir, body.get("name", ""), body.get("data", ""))})
                    return
            if tail == ["custom", "icons"]:
                if method == "GET":
                    self._send_json(200, {"icons": _list_files(icon_dir)})
                    return
                if method == "POST":
                    self._send_json(200, {"ok": True, **_save_image_data_url(icon_dir, body.get("name", ""), body.get("data", ""))})
                    return
            if tail == ["custom", "props"]:
                if method == "GET":
                    self._send_json(200, {"props": _list_files(prop_dir, ".json")})
                    return
                if method == "POST":
                    nm = _safe_name(body.get("name", ""))
                    rev = _write_json(prop_dir / f"{nm}.json", body.get("meta", {}))
                    if "mesh" in body:
                        _write_json(prop_dir / f"{nm}.mesh.json", body["mesh"])
                    self._send_json(200, {"ok": True, "name": nm, "savedAt": rev})
                    return
            if len(tail) == 1 and tail[0] in ("itemfit", "itemtex", "itemrig", "itemtrail", "itemtags", "modelprops", "npcprops", "iconpresets"):
                f = mdl_dir / f"{tail[0]}.json"
                if method == "GET":
                    self._send_json(200, _read_json(f, {}))
                    return
                if method == "POST":
                    cur = _read_json(f, {})
                    key = f"{body.get('type', 'all')}:{body.get('id', 'default')}"
                    cur[key] = body
                    rev = _write_json(f, cur)
                    self._send_json(200, {"ok": True, "savedAt": rev})
                    return

        self._send_json(501, {"error": f"Endpoint not implemented in local draft studio: {method} {path}"})

    def _dispatch(self, method: str):
        parsed = urllib.parse.urlsplit(self.path)
        req_path = parsed.path
        query = dict(urllib.parse.parse_qsl(parsed.query))
        try:
            if req_path.startswith("/api/"):
                self._handle_api(method, req_path, query)
                return
            if method not in ("GET", "HEAD"):
                self._send_json(405, {"error": "Method not allowed"})
                return
            for ed in EDITORS:
                if req_path in (f"/{ed}", f"/{ed}/"):
                    self._send_bytes(200, _editor_host_html(ed), "text/html; charset=utf-8")
                    return
            target = self._resolve_static(req_path)
            if target:
                self._serve_file(target)
            else:
                self._send_json(404, {"error": "Not found"})
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})

    def do_GET(self): self._dispatch("GET")
    def do_HEAD(self): self._dispatch("HEAD")
    def do_POST(self): self._dispatch("POST")
    def do_DELETE(self): self._dispatch("DELETE")


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True


def main() -> int:
    parser = argparse.ArgumentParser(description="FusionFall Reborn Local Content Studio Server (127.0.0.1)")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1 loopback only)")
    parser.add_argument("--port", type=int, default=8788, help="Bind port (default: 8788)")
    args = parser.parse_args()
    if args.host not in ("127.0.0.1", "localhost", "::1"):
        print("Refusing non-loopback bind; local studio is designed for 127.0.0.1 only.", file=sys.stderr)
        return 2
    DRAFTS_ROOT.mkdir(parents=True, exist_ok=True)
    srv = ThreadingHTTPServer((args.host, args.port), StudioHandler)
    print(f"FusionFall Reborn Local Content Studio running at http://{args.host}:{args.port}/")
    print(f"Drafts saved locally under: {DRAFTS_ROOT}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
