import argparse
import atexit
import gzip
import hashlib
import hmac
from io import BytesIO
import json
import mimetypes
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import webbrowser
from pathlib import Path
from typing import Optional

from flask import Flask, Response, jsonify, redirect, render_template, request, send_file

from config import (
    BASE_DIR,
    BOX_CACHE_DIR,
    DATA_DIR,
    DENOISE_MODEL_PATH,
    HLS_CACHE_DIR,
    IS_MACOS,
    IS_WINDOWS,
    SEEK_CACHE_DIR,
    SPEED_OPTIONS,
    SUBTITLE_EXTENSIONS,
    THUMBS_DIR,
    VIDEO_EXTENSIONS,
)
from mpv_host import mpv_registry
from mobile_bridge import (
    RemoteServerManager,
    add_firewall_rule_elevated,
    enable_adb_reverse,
    get_adb_status,
    get_firewall_status,
    list_network_endpoints,
    list_pc_directory,
    make_qr_png_bytes,
)
from storage import LibraryStore, make_video_id, resolve_portable_path, sort_videos
from window_host import (
    apply_frameless_chrome as _apply_frameless_chrome,
    apply_window_icon as _apply_window_icon,
    focus_main_window as _win_focus_main,
    perform_window_action,
    set_windows_app_id as _set_windows_app_id,
    toggle_window_fullscreen,
)

_media_mod = None
_media_lock = threading.Lock()


def _media():
    global _media_mod
    if _media_mod is None:
        with _media_lock:
            if _media_mod is None:
                import media as m
                _media_mod = m
    return _media_mod

app = Flask(
    __name__,
    template_folder=str(BASE_DIR / "templates"),
    static_folder=str(BASE_DIR / "static"),
)
app.config["JSON_AS_ASCII"] = False
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 0


@app.after_request
def _optimize_http_response(resp):
    path = request.path or ""
    if path in ("/", "/m") or path.startswith("/static/js/") or path.startswith("/static/css/"):
        resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"

    if (
        resp.status_code == 200
        and "Content-Encoding" not in resp.headers
        and "gzip" in (request.headers.get("Accept-Encoding") or "").lower()
        and not path.startswith(("/api/video/", "/api/hls/", "/api/thumb/"))
    ):
        ctype = (resp.mimetype or "").lower()
        if ctype.startswith(("text/", "application/json", "application/javascript", "application/manifest+json")):
            if resp.direct_passthrough:
                resp.direct_passthrough = False
            raw = resp.get_data()
            if len(raw) >= 512:
                gz = gzip.compress(raw, compresslevel=5)
                resp.set_data(gz)
                resp.headers["Content-Encoding"] = "gzip"
                resp.headers["Content-Length"] = str(len(gz))
                resp.headers["Vary"] = "Accept-Encoding"
                resp.headers.pop("Accept-Ranges", None)
    return resp

store = LibraryStore()
remote_bridge = RemoteServerManager()
_main_window = None
_main_window_lock = threading.Lock()
_app_shutting_down = False
_main_window_closed = False
_force_quit_requested = False
_tray_icon = None
_server_url = ""
_running_port = 0
_mini_windows = {}
_mini_windows_lock = threading.Lock()
_mini_spawn_count = 0
_secondary_windows = {}
_secondary_windows_lock = threading.Lock()
_secondary_spawn_count = 0
_secondary_by_video = {}
_secondary_spawning_vids = set()
_open_lock = threading.Lock()
_open_seq = 0
_open_payload = None
_open_payloads_by_seq = {}


def _focus_main_window() -> None:
    _win_focus_main(_main_window)


def _resolve_window(win_id: str = ""):
    wid = (win_id or "").strip()
    if wid and wid != "main":
        with _mini_windows_lock:
            w = _mini_windows.get(wid)
        if w is not None:
            return w
        with _secondary_windows_lock:
            w = _secondary_windows.get(wid)
        if w is not None:
            return w
    return _main_window


def _focus_existing_secondary_window(target_vid: str, switch_if_needed: bool = False) -> bool:
    entry = None
    with _secondary_windows_lock:
        cand = _secondary_by_video.get(target_vid)
        if cand and cand.get("win_id") in _secondary_windows:
            entry = dict(cand)
    if not entry or entry.get("win") is None:
        return False
    w = entry["win"]

    def _do_focus():
        _win_focus_main(w)
        if switch_if_needed:
            try:
                w.evaluate_js(f"window.__vbEnsureOpenVideo && window.__vbEnsureOpenVideo({json.dumps(target_vid)})")
            except Exception:
                pass

    threading.Thread(target=_do_focus, daemon=True).start()
    return True


def _claim_or_focus_secondary_slot(file_path: str):
    abs_file = resolve_portable_path(file_path)
    if not abs_file or not os.path.isfile(abs_file):
        raise FileNotFoundError(f"视频文件不存在: {file_path}")
    vid = make_video_id(abs_file)
    now = time.monotonic()

    existing_entry = None
    with _secondary_windows_lock:
        cand = _secondary_by_video.get(vid)
        if cand and cand.get("win_id") in _secondary_windows:
            existing_entry = dict(cand)
        elif vid in _secondary_spawning_vids:
            return "spawning", vid
        else:
            _secondary_spawning_vids.add(vid)
            return "spawn", vid

    if existing_entry:
        is_recent_dup = (now - float(existing_entry.get("opened_at") or 0.0)) < 4.0
        _focus_existing_secondary_window(vid, switch_if_needed=not is_recent_dup)
    return "focused", vid


def _open_secondary_for_path(file_path: str, spawn_async: bool = True) -> dict:
    status, target_vid = _claim_or_focus_secondary_slot(file_path)
    if status != "spawn":
        if status == "spawning":
            def _wait_focus():
                for _ in range(25):
                    if _focus_existing_secondary_window(target_vid, switch_if_needed=False):
                        return
                    time.sleep(0.1)

            threading.Thread(target=_wait_focus, daemon=True).start()
        return {
            "ok": True,
            "deduped": True,
            "target_video_id": target_vid,
            "spawned": False,
        }
    try:
        payload = _queue_open_file(file_path, notify_existing_main=False)
        if _server_url:
            if spawn_async:
                threading.Thread(target=_spawn_secondary_window, args=(payload,), daemon=True).start()
            else:
                _spawn_secondary_window(payload)
            spawned = True
        else:
            with _secondary_windows_lock:
                _secondary_spawning_vids.discard(target_vid)
            spawned = False
        return {
            "ok": True,
            "deduped": False,
            "seq": payload["seq"],
            "target_video_id": payload["target_video_id"],
            "count": len(payload["videos"]),
            "spawned": spawned,
        }
    except Exception:
        with _secondary_windows_lock:
            _secondary_spawning_vids.discard(target_vid)
        raise


def _queue_open_file(file_path: str, notify_existing_main: bool = False) -> dict:
    global _open_seq, _open_payload
    queue = store.resolve_open_file_queue(file_path)
    with _open_lock:
        _open_seq += 1
        payload = {"seq": _open_seq, **queue}
        _open_payloads_by_seq[_open_seq] = payload
        if notify_existing_main:
            _open_payload = payload

    if notify_existing_main and _main_window is not None:
        def _notify():
            _focus_main_window()
            try:
                _main_window.evaluate_js("window.__vbCheckPendingOpen && window.__vbCheckPendingOpen()")
            except Exception:
                pass

        threading.Thread(target=_notify, daemon=True).start()
    return payload


_RUNNING_PORT_FILE = DATA_DIR / ".running_port"


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def _read_running_port() -> Optional[int]:
    try:
        if _RUNNING_PORT_FILE.is_file():
            raw = _RUNNING_PORT_FILE.read_text(encoding="utf-8").strip()
            p = int(raw)
            if 1 <= p <= 65535:
                return p
    except Exception:
        pass
    return None


def _write_running_port(port: int) -> None:
    try:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        _RUNNING_PORT_FILE.write_text(str(port), encoding="utf-8")
    except Exception:
        pass


def _cleanup_running_port(expected_port: int) -> None:
    try:
        if _read_running_port() == expected_port:
            _RUNNING_PORT_FILE.unlink(missing_ok=True)
    except Exception:
        pass


def _try_forward_to_running_instance(port: int, file_path: Optional[str]) -> bool:
    candidates = []
    recorded = _read_running_port()
    for p in (recorded, port):
        if p and p not in candidates:
            candidates.append(p)

    for cand in candidates:
        # Fast <1ms check: if bind succeeds, nothing is listening (avoids 2s Windows TCP SYN stall)
        if _is_port_free(cand):
            continue
        base = f"http://127.0.0.1:{cand}"
        try:
            with urllib.request.urlopen(f"{base}/api/ping", timeout=0.6) as resp:
                info = json.loads(resp.read().decode("utf-8"))
            if info.get("app") != "VideoBox" or not info.get("ok") or info.get("closing"):
                continue
            if file_path:
                req = urllib.request.Request(
                    f"{base}/api/open-file",
                    data=json.dumps({"path": file_path, "spawn_window": True}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
            else:
                req = urllib.request.Request(
                    f"{base}/api/open-main",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
            with urllib.request.urlopen(req, timeout=2.5) as resp2:
                res = json.loads(resp2.read().decode("utf-8"))
            if res.get("ok"):
                return True
        except Exception:
            continue
    return False


def _pick_folder_dialog() -> Optional[str]:
    global _main_window
    if _main_window is not None:
        try:
            import webview
            dialog_type = getattr(getattr(webview, "FileDialog", None), "FOLDER", getattr(webview, "FOLDER_DIALOG", 20))
            result = _main_window.create_file_dialog(dialog_type)
            if result and len(result) > 0:
                return str(result[0])
            return None
        except Exception:
            pass

    if IS_MACOS:
        try:
            proc = subprocess.run(
                [
                    "osascript",
                    "-e",
                    'POSIX path of (choose folder with prompt "选择视频文件夹")',
                ],
                capture_output=True,
                text=True,
                timeout=120,
            )
            selected = (proc.stdout or "").strip()
            return selected or None
        except Exception:
            pass

    # Fallback using tkinter in a dedicated STA-friendly call
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        selected = filedialog.askdirectory(title="选择视频文件夹")
        root.destroy()
        return selected or None
    except Exception:
        return None


def _reveal_in_file_manager(target: str, is_dir: bool = False) -> None:
    if IS_WINDOWS:
        norm = os.path.normpath(target)
        if is_dir:
            subprocess.Popen(["explorer", norm])
        else:
            subprocess.Popen(["explorer", "/select,", norm])
    elif IS_MACOS:
        if is_dir:
            subprocess.Popen(["open", target])
        else:
            subprocess.Popen(["open", "-R", target])
    else:
        subprocess.Popen(["xdg-open", target if is_dir else os.path.dirname(target)])


def _guess_video_mime(file_path: str) -> str:
    ext = os.path.splitext(file_path)[1].lower()
    if ext in (".mp4", ".m4v", ".mov"):
        return "video/mp4"
    if ext == ".webm":
        return "video/webm"
    if ext == ".ogv":
        return "video/ogg"
    guessed, _ = mimetypes.guess_type(file_path)
    return guessed or "application/octet-stream"


def _ensure_remote_security_prefs():
    prefs = store.get_preferences()
    patch = {}
    pin = str(prefs.get("remote_pin") or "").strip()
    secret = str(prefs.get("remote_secret") or "").strip()
    port = int(prefs.get("remote_port") or 18766)
    if not pin:
        pin = f"{secrets.randbelow(10000):04d}"
        patch["remote_pin"] = pin
    if not secret:
        secret = secrets.token_hex(16)
        patch["remote_secret"] = secret
    if patch:
        prefs = store.update_preferences(patch)
    qr_token = hmac.new(secret.encode("utf-8"), f"qr:{pin}".encode("utf-8"), hashlib.sha256).hexdigest()[:12]
    return {
        "enabled": bool(prefs.get("remote_access_enabled", False)),
        "port": max(1024, min(65535, port)),
        "pin": pin,
        "secret": secret,
        "qr_token": qr_token,
        "allow_interact": bool(prefs.get("remote_allow_interact", True)),
        "allow_manage": bool(prefs.get("remote_allow_manage", True)),
        "allow_file_write": bool(prefs.get("remote_allow_file_write", False)),
    }


def _sign_mobile_session(secret: str) -> str:
    ts = str(int(time.time()))
    sig = hmac.new(secret.encode("utf-8"), f"sess:{ts}".encode("utf-8"), hashlib.sha256).hexdigest()[:24]
    return f"{ts}.{sig}"


def _verify_mobile_session(cookie_val: str, secret: str) -> bool:
    if not cookie_val or "." not in cookie_val or not secret:
        return False
    try:
        ts_str, sig = cookie_val.split(".", 1)
        ts = int(ts_str)
        if abs(time.time() - ts) > 7 * 86400:
            return False
        expected = hmac.new(secret.encode("utf-8"), f"sess:{ts_str}".encode("utf-8"), hashlib.sha256).hexdigest()[:24]
        return hmac.compare_digest(sig, expected)
    except Exception:
        return False


def _is_remote_request() -> bool:
    rport = remote_bridge.current_port()
    srv_port = 0
    try:
        srv_port = int(request.environ.get("SERVER_PORT") or 0)
    except (ValueError, TypeError):
        srv_port = 0
    if rport and srv_port == rport:
        return True
    addr = (request.remote_addr or "").strip()
    if addr and addr not in ("127.0.0.1", "::1"):
        return True
    return False


_REMOTE_READ_PREFIXES = (
    "/static/",
    "/api/thumb/",
    "/api/video/",
    "/api/hls/",
    "/api/boxes/",
)
_REMOTE_READ_EXACT = {
    "/m",
    "/manifest.webmanifest",
    "/api/mobile/ping",
    "/api/mobile/status",
    "/api/mobile/auth",
    "/api/mobile/logout",
    "/api/state",
    "/api/search",
    "/api/favorites",
    "/api/recent",
    "/api/watch-leaderboard",
    "/api/random-feed",
}
_REMOTE_INTERACT_RE = re.compile(
    r"^/api/video/[^/]+/(?:favorite|like|comments|progress|rotation|stretch)$"
)
_REMOTE_MANAGE_RE = re.compile(
    r"^(?:/api/boxes(?:/(?:batch-preview|batch|deep-refresh|reorder|[^/]+(?:/(?:pin|random|probe))?))?|/api/mobile/pc/play|/api/video/[^/]+/comments/[^/]+)$"
)
_REMOTE_READ_RE = re.compile(
    r"^(?:/api/boxes/[^/]+/videos|/api/thumb/[^/]+|/api/video/[^/]+/(?:seek-thumb|stream-info|raw|download|comments)|/api/hls/[^/]+/(?:playlist\.m3u8|seg_\d+\.ts))$"
)
_REMOTE_RENAME_RE = re.compile(r"^/api/video/[^/]+/rename$")


def _notify_desktop_reload() -> None:
    if _main_window is None:
        return
    def _run():
        try:
            _main_window.evaluate_js("window.__vbReloadLibrary && window.__vbReloadLibrary()")
        except Exception:
            pass
    threading.Thread(target=_run, daemon=True).start()


@app.before_request
def _enforce_remote_security():
    if not _is_remote_request():
        return None
    remote_bridge.note_client(request.remote_addr or "", request.headers.get("User-Agent", ""))
    path = request.path or "/"
    if path == "/":
        qs = request.query_string.decode("utf-8", errors="ignore")
        return redirect(f"/m?{qs}" if qs else "/m", code=302)

    if path in ("/m", "/manifest.webmanifest", "/api/mobile/ping", "/api/mobile/auth", "/api/mobile/logout") or path.startswith("/static/"):
        return None

    cfg = _ensure_remote_security_prefs()
    sess = request.cookies.get("vb_mobile_session", "")
    tok = request.headers.get("X-VB-Token", "")
    authed = _verify_mobile_session(sess, cfg["secret"]) or (
        bool(tok) and hmac.compare_digest(tok, cfg["qr_token"])
    )
    if not authed:
        return jsonify({"error": "请输入访问密码完成验证", "need_auth": True}), 401

    if request.method == "GET":
        if path == "/api/mobile/fs/list":
            if not cfg["allow_manage"]:
                return jsonify({"error": "电脑端未开启手机远程管理权限"}), 403
            return None
        if path in _REMOTE_READ_EXACT or _REMOTE_READ_RE.match(path):
            return None
        return jsonify({"error": "手机端无权访问该电脑接口"}), 403

    if request.method in ("POST", "PATCH") and _REMOTE_INTERACT_RE.match(path):
        if not cfg["allow_interact"]:
            return jsonify({"error": "电脑端当前开启了仅浏览模式，暂不允许修改互动数据"}), 403
        return None

    if request.method in ("POST", "PATCH", "PUT", "DELETE") and _REMOTE_MANAGE_RE.match(path):
        if not cfg["allow_manage"]:
            return jsonify({"error": "电脑端未开启手机远程管理电脑功能权限"}), 403
        return None

    if request.method == "PATCH" and _REMOTE_RENAME_RE.match(path):
        data = request.get_json(silent=True) or {}
        mode = (data.get("mode") or "app").strip().lower()
        if mode == "disk" and not cfg["allow_file_write"]:
            return jsonify({"error": "电脑端未允许手机修改硬盘原文件名"}), 403
        if not cfg["allow_manage"] and not cfg["allow_file_write"]:
            return jsonify({"error": "电脑端未开启手机重命名权限"}), 403
        return None

    return jsonify({"error": "手机端无权执行此系统级操作"}), 403


@app.route("/")
def index():
    mode = (request.args.get("mode") or "").strip().lower()
    win_id = (request.args.get("win_id") or "main").strip() or "main"
    try:
        ext_seq = int(request.args.get("ext_seq") or 0)
    except (ValueError, TypeError):
        ext_seq = 0

    is_external_only = mode == "external"
    boot_open = None
    if is_external_only:
        with _open_lock:
            if ext_seq and ext_seq in _open_payloads_by_seq:
                boot_open = dict(_open_payloads_by_seq[ext_seq])
            elif _open_payload:
                boot_open = dict(_open_payload)
    has_ext = bool(is_external_only and boot_open and boot_open.get("videos"))
    return render_template(
        "index.html",
        external_open=has_ext,
        external_only=is_external_only,
        win_id=win_id,
        native_mpv=mpv_registry.is_active_backend(),
        desktop_frameless=bool(IS_WINDOWS and (_main_window is not None or is_external_only)),
        boot_open=boot_open,
    )


@app.route("/api/state")
def api_state():
    refresh = request.args.get("refresh", "0") == "1"
    lite = request.args.get("lite", "0") == "1"
    if refresh:
        _media().invalidate_thumbnails(None)
    boxes = store.list_boxes()
    summaries = [store.get_box_summary(box["id"], refresh=refresh) for box in boxes]
    if lite:
        return jsonify({
            "boxes": summaries,
            "preferences": {"cover_mode": bool(store.get_preferences().get("cover_mode", False))},
        })
    social = store.get_social_snapshot()
    return jsonify({
        "boxes": summaries,
        "preferences": store.get_preferences(),
        "video_rotations": store.get_all_video_rotations(),
        "video_stretches": store.get_all_video_stretches(),
        "video_colors": store.get_all_video_colors(),
        "playback_positions": store.get_all_playback_positions(),
        "favorites_count": len(social["favorites"]),
        "user_profile": social["user_profile"],
        "speed_options": SPEED_OPTIONS,
    })


@app.route("/api/player-config")
def api_player_config():
    """Lightweight boot config for instant external video playback (skips 71-box summary scan)."""
    social = store.get_social_snapshot()
    return jsonify({
        "preferences": store.get_preferences(),
        "video_rotations": store.get_all_video_rotations(),
        "video_stretches": store.get_all_video_stretches(),
        "video_colors": store.get_all_video_colors(),
        "playback_positions": store.get_all_playback_positions(),
        "favorites_count": len(social["favorites"]),
        "user_profile": social["user_profile"],
        "speed_options": SPEED_OPTIONS,
    })


@app.route("/api/dialog/pick-folder", methods=["POST"])
def api_pick_folder():
    selected = _pick_folder_dialog()
    if not selected:
        return jsonify({"cancelled": True, "path": None})
    return jsonify({"cancelled": False, "path": selected})


@app.route("/api/boxes", methods=["POST"])
def api_add_box():
    data = request.get_json(silent=True) or {}
    folder_path = (data.get("path") or "").strip()
    name = data.get("name")
    include_subfolders = bool(data.get("include_subfolders", True))
    if not folder_path:
        return jsonify({"error": "请提供文件夹路径"}), 400
    try:
        box = store.add_box(folder_path, name=name, include_subfolders=include_subfolders)
        scan = store.scan_box_videos(box["id"], probe_missing=False)
        vids = sort_videos(scan["videos"], "name", "asc")
        return jsonify({
            "box": {
                **box,
                "exists": scan["exists"],
                "video_count": scan["video_count"],
                "total_size": scan["total_size"],
                "preview_thumbs": [v["thumb_url"] for v in vids[:4]],
            }
        })
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/boxes/batch-preview", methods=["POST"])
def api_batch_preview():
    data = request.get_json(silent=True) or {}
    parent_path = (data.get("path") or "").strip()
    if not parent_path:
        return jsonify({"error": "请提供父文件夹路径"}), 400
    try:
        subfolders = store.preview_batch_folders(parent_path)
        return jsonify({"parent_path": parent_path, "subfolders": subfolders})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/boxes/batch", methods=["POST"])
def api_batch_add():
    data = request.get_json(silent=True) or {}
    folders = data.get("folders") or []
    include_subfolders = bool(data.get("include_subfolders", True))
    if not isinstance(folders, list) or not folders:
        return jsonify({"error": "没有选择任何子文件夹"}), 400
    added = store.add_boxes_batch(folders, include_subfolders=include_subfolders)
    return jsonify({"added": added, "count": len(added)})


@app.route("/api/boxes/deep-refresh", methods=["POST"])
def api_deep_refresh():
    data = request.get_json(silent=True) or {}
    min_videos = max(1, int(data.get("min_videos", 1)))
    _media().invalidate_thumbnails(None)
    result = store.deep_refresh_boxes(min_videos=min_videos)
    return jsonify(result)


@app.route("/api/boxes/<box_id>", methods=["PATCH"])
def api_rename_box(box_id: str):
    data = request.get_json(silent=True) or {}
    new_name = (data.get("name") or "").strip()
    try:
        updated = store.rename_box(box_id, new_name)
        if not updated:
            return jsonify({"error": "收纳箱不存在"}), 404
        return jsonify({"box": updated})
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/boxes/<box_id>", methods=["DELETE"])
def api_delete_box(box_id: str):
    ok = store.delete_box(box_id)
    if not ok:
        return jsonify({"error": "收纳箱不存在"}), 404
    return jsonify({"ok": True})


@app.route("/api/boxes/<box_id>/pin", methods=["POST"])
def api_pin_box(box_id: str):
    data = request.get_json(silent=True) or {}
    pinned = data.get("pinned", None)
    updated = store.pin_box(box_id, pinned=pinned)
    if not updated:
        return jsonify({"error": "收纳箱不存在"}), 404
    return jsonify({"box": updated})


@app.route("/api/boxes/reorder", methods=["PUT"])
def api_reorder_boxes():
    data = request.get_json(silent=True) or {}
    ordered_ids = data.get("ordered_ids") or []
    if not isinstance(ordered_ids, list):
        return jsonify({"error": "ordered_ids 参数无效"}), 400
    boxes = store.reorder_boxes([str(x) for x in ordered_ids])
    return jsonify({"boxes": boxes})


@app.route("/api/boxes/<box_id>/random", methods=["POST"])
def api_toggle_box_random(box_id: str):
    data = request.get_json(silent=True) or {}
    include = data.get("include", None)
    updated = store.set_box_random(box_id, include=include)
    if not updated:
        return jsonify({"error": "收纳箱不存在"}), 404
    return jsonify({"box": updated})


@app.route("/api/boxes/random-pool", methods=["PUT"])
def api_set_random_pool():
    data = request.get_json(silent=True) or {}
    included_ids = data.get("included_ids") or []
    if not isinstance(included_ids, list):
        return jsonify({"error": "included_ids 参数无效"}), 400
    boxes = store.set_boxes_random_pool([str(x) for x in included_ids])
    return jsonify({"boxes": boxes})


@app.route("/api/random-feed")
def api_random_feed():
    return jsonify(store.get_random_pool_videos())


@app.route("/api/changelog")
def api_changelog():
    log_path = BASE_DIR / "CHANGELOG.md"
    if not log_path.exists():
        return jsonify({"content": "暂无更新日志"})
    return jsonify({"content": log_path.read_text(encoding="utf-8")})


@app.route("/api/boxes/<box_id>/videos")
def api_box_videos(box_id: str):
    sort_by = request.args.get("sort_by", "name")
    sort_order = request.args.get("sort_order", "asc")
    refresh = request.args.get("refresh", "0") == "1"
    try:
        scan = store.get_box_scan(box_id, refresh=refresh)
    except KeyError:
        return jsonify({"error": "收纳箱不存在"}), 404

    if refresh:
        _media().invalidate_thumbnails([v["id"] for v in scan["videos"]])

    videos = sort_videos(scan["videos"], sort_by=sort_by, sort_order=sort_order)
    return jsonify({
        "box": scan["box"],
        "exists": scan["exists"],
        "video_count": scan["video_count"],
        "total_size": scan["total_size"],
        "cached": bool(scan.get("cached", False)),
        "cached_at": scan.get("cached_at", 0),
        "videos": videos,
    })


@app.route("/api/boxes/<box_id>/probe", methods=["POST"])
def api_probe_box_videos(box_id: str):
    data = request.get_json(silent=True) or {}
    limit = max(1, min(int(data.get("limit", 24)), 80))
    try:
        scan = store.get_box_scan(box_id, refresh=False)
    except KeyError:
        return jsonify({"error": "收纳箱不存在"}), 404

    updated = {}
    new_cache = {}
    checked = 0
    for v in scan["videos"]:
        if v["duration"] is not None:
            continue
        if checked >= limit:
            break
        checked += 1
        probed = _media().probe_video(v["path"])
        meta = {"size": v["size"], "mtime": v["mtime"], **probed}
        new_cache[v["path"]] = meta
        updated[v["id"]] = probed

    if new_cache:
        store.set_cached_meta_batch(new_cache)
    if updated:
        store.update_box_cache_meta(box_id, updated)

    remaining = sum(1 for v in scan["videos"] if v["duration"] is None) - len(updated)
    return jsonify({"updated": updated, "remaining": max(0, remaining)})


@app.route("/api/search")
def api_search():
    query = request.args.get("q", "")
    sort_by = request.args.get("sort_by", "name")
    sort_order = request.args.get("sort_order", "asc")
    res = store.search_all_boxes(query)
    res["videos"] = sort_videos(res["videos"], sort_by=sort_by, sort_order=sort_order)
    return jsonify(res)


@app.route("/api/preferences", methods=["PATCH"])
def api_update_prefs():
    data = request.get_json(silent=True) or {}
    prefs = store.update_preferences(data)
    if "tray_resident" in data and IS_WINDOWS:
        _sync_tray_icon(bool(prefs.get("tray_resident")))
    return jsonify({"preferences": prefs})


@app.route("/api/video/<video_id>/seek-thumb")
def api_seek_thumb(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path or not os.path.isfile(file_path):
        return _placeholder_thumb()
    try:
        t_sec = float(request.args.get("t", 0.0) or 0.0)
    except (ValueError, TypeError):
        t_sec = 0.0
    thumb = _media().get_or_create_seek_preview(video_id, file_path, t_sec)
    if thumb and thumb.is_file():
        try:
            data = thumb.read_bytes()
            resp = send_file(BytesIO(data), mimetype="image/jpeg", max_age=3600)
            return resp
        except OSError:
            pass
    return _placeholder_thumb()


@app.route("/api/thumb/<video_id>")
def api_thumb(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return _placeholder_thumb()

    cover_mode = request.args.get("mode", "") == "cover"
    force = request.args.get("refresh", "0") == "1" or request.args.get("force", "0") == "1"
    try:
        st = os.stat(file_path)
        meta = store.get_cached_meta(file_path, st.st_size, st.st_mtime)
        dur = meta.get("duration") if meta else None
    except OSError:
        dur = None

    thumb = _media().get_or_create_thumbnail(video_id, file_path, duration_hint=dur, cover_mode=cover_mode, force=force)
    if thumb and thumb.exists():
        try:
            thumb_stat = thumb.stat()
            data = thumb.read_bytes()
            resp = send_file(
                BytesIO(data),
                mimetype="image/jpeg",
                last_modified=thumb_stat.st_mtime,
                conditional=True,
                max_age=0 if force else 600,
            )
            resp.headers["Cache-Control"] = "no-cache, must-revalidate" if force else "private, max-age=600"
            return resp
        except OSError:
            pass
    return _placeholder_thumb()


def _placeholder_thumb():
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270" viewBox="0 0 480 270">'
        '<rect width="480" height="270" fill="#1e202b"/>'
        '<circle cx="240" cy="135" r="34" fill="#2c2f40"/>'
        '<polygon points="230,118 260,135 230,152" fill="#8b92a8"/>'
        "</svg>"
    )
    return Response(svg, mimetype="image/svg+xml")


def _ensure_video_meta(file_path: str) -> dict:
    st = os.stat(file_path)
    meta = store.get_cached_meta(file_path, st.st_size, st.st_mtime)
    if meta is None:
        probed = _media().probe_video(file_path)
        meta = {"size": st.st_size, "mtime": st.st_mtime, **probed}
        store.set_cached_meta_batch({file_path: meta})
    return meta


@app.route("/api/video/<video_id>/stream-info")
def api_stream_info(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return jsonify({"error": "视频文件不存在"}), 404
    meta = _ensure_video_meta(file_path)
    social = store.get_social_snapshot()
    active_mpv = mpv_registry.is_active_backend()
    host = mpv_registry.get_host("main") if active_mpv else None
    mpv_prestarted = bool(host is not None and host._active_video_id == video_id)
    prefs = store.get_preferences()
    resume_pos = 0.0
    if prefs.get("resume_playback", False):
        pos_info = store.get_playback_position(video_id)
        resume_pos = float(pos_info.get("pos", 0.0) or 0.0)
    return jsonify({
        "id": video_id,
        "duration": meta.get("duration", 0.0),
        "width": meta.get("width", 0),
        "height": meta.get("height", 0),
        "vcodec": meta.get("vcodec", ""),
        "acodec": meta.get("acodec", ""),
        "has_audio": meta.get("has_audio", True),
        "direct_play": bool(meta.get("direct_play", False)),
        "native_mpv": active_mpv,
        "mpv_prestarted": mpv_prestarted,
        "mpv_state": host.get_snapshot() if mpv_prestarted else None,
        "rotation": store.get_video_rotation(video_id),
        "stretch": store.get_video_stretch(video_id),
        "color": store.get_video_color(video_id),
        "resume_pos": resume_pos,
        "is_favorite": video_id in social["favorites"],
        "likes": int(social["video_likes"].get(video_id, 0)),
        "comment_count": int(social["comment_counts"].get(video_id, 0)),
        "raw_url": f"/api/video/{video_id}/raw",
        "hls_url": f"/api/hls/{video_id}/playlist.m3u8",
        "ext": os.path.splitext(file_path)[1].lower(),
    })


@app.route("/api/favorites")
def api_favorites():
    refresh = request.args.get("refresh", "0") == "1"
    videos = store.list_favorite_videos()
    if refresh:
        _media().invalidate_thumbnails([v["id"] for v in videos])
    # Default favorite view preserves favorited order unless sorted explicitly, or apply sort
    return jsonify({
        "count": len(videos),
        "videos": videos,
    })


@app.route("/api/video/<video_id>/progress", methods=["POST"])
def api_save_progress(video_id: str):
    data = request.get_json(silent=True) or {}
    try:
        pos = float(data.get("pos", 0.0) or 0.0)
        dur = float(data.get("duration", 0.0) or 0.0)
        ended = bool(data.get("ended", False))
        record_recent = bool(data.get("record_recent", True))
        watch_delta = float(data.get("watch_delta", 0.0) or 0.0)
        session_watch_sec = float(data.get("session_watch_sec", 0.0) or 0.0)
        count_play = bool(data.get("count_play", False))
        saved = store.set_playback_position(
            video_id,
            pos,
            duration=dur,
            ended=ended,
            record_recent=record_recent,
            watch_delta=watch_delta,
            session_watch_sec=session_watch_sec,
            count_play=count_play,
        )
        return jsonify({"ok": True, "progress": saved})
    except (ValueError, TypeError):
        return jsonify({"error": "无效的进度参数"}), 400


@app.route("/api/recent", methods=["GET", "DELETE"])
def api_recent_videos():
    if request.method == "DELETE":
        store.clear_recent_videos()
        return jsonify({"ok": True, "videos": []})
    mode = (request.args.get("mode") or "recent").strip().lower()
    if mode == "leaderboard":
        videos = store.list_watch_leaderboard(limit=100)
    else:
        videos = store.list_recent_videos()
    return jsonify({"count": len(videos), "videos": videos, "mode": mode})


@app.route("/api/watch-leaderboard")
def api_watch_leaderboard():
    limit = max(1, min(int(request.args.get("limit", 100) or 100), 300))
    videos = store.list_watch_leaderboard(limit=limit)
    return jsonify({"count": len(videos), "videos": videos})


def _dir_size_bytes(path: Path) -> int:
    if not path.exists():
        return 0
    total = 0
    for p in path.rglob("*"):
        if p.is_file():
            try:
                total += p.stat().st_size
            except OSError:
                pass
    return total


@app.route("/api/settings/diagnostics")
def api_settings_diagnostics():
    host = mpv_registry.get_host("main")
    mpv_info = host.get_diagnostics() if host else {"available": mpv_registry.is_active_backend(), "attached": False, "version": "", "hwdec": ""}
    runtime_py = (BASE_DIR / "runtime" / "pythonw.exe").is_file()
    assoc_registered = False
    icaros_installed = False
    if IS_WINDOWS:
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\VideoBox.VideoFile"):
                assoc_registered = True
        except OSError:
            pass
        try:
            import register_windows_assoc as rwa
            import winreg
            icaros_installed = rwa._is_icaros_installed(winreg)
        except Exception:
            pass
    return jsonify({
        "is_windows": IS_WINDOWS,
        "is_macos": IS_MACOS,
        "portable_runtime": runtime_py,
        "python_exe": sys.executable,
        "mpv": mpv_info,
        "assoc_registered": assoc_registered,
        "icaros_installed": icaros_installed,
        "denoise_model_ready": DENOISE_MODEL_PATH.is_file(),
        "caches": {
            "thumbs": _dir_size_bytes(THUMBS_DIR),
            "hls_cache": _dir_size_bytes(HLS_CACHE_DIR),
            "seek_cache": _dir_size_bytes(SEEK_CACHE_DIR),
            "box_cache": _dir_size_bytes(BOX_CACHE_DIR),
        },
    })


@app.route("/api/settings/clear-cache", methods=["POST"])
def api_settings_clear_cache():
    data = request.get_json(silent=True) or {}
    targets = data.get("targets") or ["hls_cache", "seek_cache"]
    removed = 0
    mapping = {
        "thumbs": THUMBS_DIR,
        "hls_cache": HLS_CACHE_DIR,
        "seek_cache": SEEK_CACHE_DIR,
        "box_cache": BOX_CACHE_DIR,
    }
    for t in targets:
        d = mapping.get(t)
        if not d or not d.exists():
            continue
        for p in list(d.rglob("*")):
            if p.is_file():
                try:
                    p.unlink()
                    removed += 1
                except OSError:
                    pass
    if "box_cache" in targets:
        store._summaries = {}
    return jsonify({"ok": True, "removed": removed})


@app.route("/api/settings/register-assoc", methods=["POST"])
def api_settings_register_assoc():
    if not IS_WINDOWS:
        return jsonify({"error": "仅支持 Windows 系统"}), 400
    try:
        import register_windows_assoc as rwa
        res = rwa.register()
        return jsonify({"ok": True, **res})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/settings/open-default-apps", methods=["POST"])
def api_settings_open_default_apps():
    if not IS_WINDOWS:
        return jsonify({"error": "仅支持 Windows 系统"}), 400
    try:
        os.startfile("ms-settings:defaultapps")
        return jsonify({"ok": True})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/app/quit", methods=["POST"])
def api_app_quit():
    _quit_application()
    return jsonify({"ok": True})


@app.route("/api/video/<video_id>/favorite", methods=["POST"])
def api_toggle_favorite(video_id: str):
    data = request.get_json(silent=True) or {}
    fav = data.get("favorite", None)
    return jsonify(store.toggle_favorite(video_id, favorite=fav))


@app.route("/api/video/<video_id>/like", methods=["POST"])
def api_like_video(video_id: str):
    data = request.get_json(silent=True) or {}
    delta = data.get("delta", 1)
    try:
        return jsonify(store.like_video(video_id, delta=int(delta)))
    except (ValueError, TypeError):
        return jsonify({"error": "点赞参数无效"}), 400


@app.route("/api/video/<video_id>/comments")
def api_get_comments(video_id: str):
    return jsonify({"comments": store.get_comments(video_id)})


@app.route("/api/video/<video_id>/comments", methods=["POST"])
def api_add_comment(video_id: str):
    data = request.get_json(silent=True) or {}
    try:
        res = store.add_comment(
            video_id=video_id,
            content=data.get("content", ""),
            author=data.get("author"),
            avatar=data.get("avatar"),
        )
        return jsonify(res)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/video/<video_id>/comments/<comment_id>", methods=["DELETE"])
def api_delete_comment(video_id: str, comment_id: str):
    return jsonify(store.delete_comment(video_id, comment_id))


@app.route("/api/user-profile", methods=["PATCH"])
def api_update_user_profile():
    data = request.get_json(silent=True) or {}
    profile = store.update_user_profile(
        name=data.get("name"),
        avatar=data.get("avatar"),
    )
    return jsonify({"user_profile": profile})


@app.route("/api/video/<video_id>/rotation", methods=["PATCH"])
def api_set_video_rotation(video_id: str):
    data = request.get_json(silent=True) or {}
    if "rotation" not in data:
        return jsonify({"error": "缺少 rotation 参数"}), 400
    try:
        rot = store.set_video_rotation(video_id, int(data["rotation"]))
        return jsonify({"video_id": video_id, "rotation": rot})
    except (ValueError, TypeError):
        return jsonify({"error": "无效的旋转角度"}), 400


@app.route("/api/video/<video_id>/stretch", methods=["PATCH"])
def api_set_video_stretch(video_id: str):
    data = request.get_json(silent=True) or {}
    cur = store.get_video_stretch(video_id)
    try:
        sx = float(data.get("x", cur["x"]))
        sy = float(data.get("y", cur["y"]))
        stretch = store.set_video_stretch(video_id, sx, sy)
        return jsonify({"video_id": video_id, "stretch": stretch})
    except (ValueError, TypeError):
        return jsonify({"error": "无效的拉伸比例参数"}), 400


@app.route("/api/video/<video_id>/color", methods=["PATCH"])
def api_set_video_color(video_id: str):
    data = request.get_json(silent=True) or {}
    cur = store.get_video_color(video_id)
    try:
        color = store.set_video_color(
            video_id,
            brightness=int(data.get("brightness", cur["brightness"])),
            contrast=int(data.get("contrast", cur["contrast"])),
            saturation=int(data.get("saturation", cur["saturation"])),
        )
        return jsonify({"video_id": video_id, "color": color})
    except (ValueError, TypeError):
        return jsonify({"error": "无效的色彩调节参数"}), 400


@app.route("/api/video/<video_id>/rename", methods=["PATCH"])
def api_rename_video(video_id: str):
    data = request.get_json(silent=True) or {}
    new_name = data.get("name", "")
    mode = (data.get("mode") or "app").strip()
    if mode == "disk":
        old_path = store.get_video_path(video_id)
        if old_path:
            try:
                mpv_registry.release_path(old_path)
            except Exception:
                pass
        try:
            _media().cancel_video_ffmpeg(video_id=video_id, file_path=old_path)
        except Exception:
            pass
    try:
        result = store.rename_video(video_id, new_name=new_name, mode=mode)
        return jsonify({"video": result})
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400


@app.route("/api/media/release", methods=["POST"])
def api_media_release():
    data = request.get_json(silent=True) or {}
    if data.get("all"):
        mpv_registry.terminate_all()
        killed = _media().kill_all_ffmpeg()
        return jsonify({"ok": True, "killed": killed})
    win_id = (data.get("win_id") or "").strip()
    if win_id:
        host = mpv_registry.get_host(win_id)
        if host is not None:
            if win_id == "main":
                host.control("stop", {})
            else:
                mpv_registry.remove_host(win_id)
        return jsonify({"ok": True, "win_id": win_id})
    vid = (data.get("video_id") or "").strip()
    killed = 0
    if vid:
        killed = _media().cancel_video_ffmpeg(video_id=vid, file_path=store.get_video_path(vid))
    return jsonify({"ok": True, "killed": killed})


@app.route("/api/mpv/status")
def api_mpv_status():
    active = mpv_registry.is_active_backend()
    host = mpv_registry.get_host("main") if active else None
    return jsonify({
        "available": active,
        "attached": bool(host is not None),
        "state": host.get_snapshot() if host else None,
    })


@app.route("/api/mpv/tracks")
def api_mpv_tracks():
    if not mpv_registry.is_active_backend():
        return jsonify({"audio": [], "sub": [], "aid": None, "sid": None, "sub_scale": 1.0, "sub_pos": 100})
    win_id = (request.args.get("win_id") or "").strip()
    host_key = win_id if win_id else "main"
    host = mpv_registry.get_host(host_key)
    if host is None:
        return jsonify({"audio": [], "sub": [], "aid": None, "sid": None, "sub_scale": 1.0, "sub_pos": 100})
    return jsonify(host.get_tracks())


@app.route("/api/mpv/load", methods=["POST"])
def api_mpv_load():
    if not mpv_registry.is_active_backend():
        return jsonify({"ok": False, "error": "libmpv 不可用"}), 503
    data = request.get_json(silent=True) or {}
    win_id = (data.get("win_id") or "").strip()
    host_key = win_id if win_id else "main"
    host = mpv_registry.get_host(host_key)
    if host is None:
        return jsonify({"ok": False, "error": "播放宿主未就绪"}), 503

    video_id = (data.get("video_id") or "").strip()
    file_path = store.get_video_path(video_id)
    if not file_path or not os.path.isfile(file_path):
        return jsonify({"ok": False, "error": "视频文件不存在"}), 404

    prefs = store.get_preferences()
    ok = host.load_file(
        file_path=file_path,
        video_id=video_id,
        start_time=float(data.get("start_time", 0.0) or 0.0),
        paused=bool(data.get("paused", False)),
        speed=float(data.get("speed", 1.0) or 1.0),
        volume=float(data.get("volume", 0.9) if data.get("volume") is not None else 0.9),
        muted=bool(data.get("muted", False)),
        loop=bool(data.get("loop", False)),
        rotation=int(data.get("rotation", 0) or 0),
        stretch=data.get("stretch"),
        fit_mode=str(data.get("fit_mode") or "contain"),
        video_scale=float(data.get("video_scale", 1.0) or 1.0),
        bounds=data.get("bounds"),
        video_w=int(data.get("video_w", 0) or 0),
        video_h=int(data.get("video_h", 0) or 0),
        denoise_mode=str(data.get("denoise_mode") or prefs.get("denoise_mode") or "off"),
        color=data.get("color") or store.get_video_color(video_id),
        sub_scale=float(data.get("sub_scale", prefs.get("sub_scale", 1.0)) or 1.0),
        sub_pos=int(data.get("sub_pos", prefs.get("sub_pos", 100)) if data.get("sub_pos") is not None else prefs.get("sub_pos", 100)),
    )
    if not ok:
        return jsonify({"ok": False, "error": "libmpv 加载视频失败"}), 500
    return jsonify({"ok": True})


@app.route("/api/mpv/control", methods=["POST"])
def api_mpv_control():
    if not mpv_registry.is_active_backend():
        return jsonify({"ok": False, "error": "libmpv 不可用"}), 503
    data = request.get_json(silent=True) or {}
    win_id = (data.get("win_id") or "").strip()
    host_key = win_id if win_id else "main"
    host = mpv_registry.get_host(host_key)
    if host is None:
        return jsonify({"ok": False, "error": "播放宿主未就绪"}), 503
    action = (data.get("action") or "").strip()
    return jsonify(host.control(action, data))


@app.route("/api/video/<video_id>/raw")
def api_video_raw(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path or not os.path.isfile(file_path):
        return jsonify({"error": "视频文件不存在"}), 404

    file_size = os.path.getsize(file_path)
    mime = _guess_video_mime(file_path)
    range_header = request.headers.get("Range")

    if not range_header:
        return send_file(file_path, mimetype=mime, conditional=True)

    # Parse HTTP Range: bytes=start-end
    try:
        unit, rng = range_header.strip().split("=", 1)
        if unit != "bytes":
            return Response(status=416)
        start_str, end_str = rng.split("-", 1)
        if start_str == "":
            suffix = int(end_str)
            start = max(0, file_size - suffix)
            end = file_size - 1
        else:
            start = int(start_str)
            end = int(end_str) if end_str else file_size - 1
        if start < 0 or start >= file_size:
            resp = Response(status=416)
            resp.headers["Content-Range"] = f"bytes */{file_size}"
            return resp
        end = min(end, file_size - 1)
    except Exception:
        return Response(status=416)

    length = end - start + 1
    chunk_size = 256 * 1024

    def generate():
        with open(file_path, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                to_read = min(chunk_size, remaining)
                data = f.read(to_read)
                if not data:
                    break
                remaining -= len(data)
                yield data

    resp = Response(generate(), status=206, mimetype=mime, direct_passthrough=True)
    resp.headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    resp.headers["Accept-Ranges"] = "bytes"
    resp.headers["Content-Length"] = str(length)
    return resp


@app.route("/api/hls/<video_id>/playlist.m3u8")
def api_hls_playlist(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return Response("Not Found", status=404)
    meta = _ensure_video_meta(file_path)
    playlist = _media().build_hls_playlist(video_id, meta.get("duration") or 0.0)
    resp = Response(playlist, mimetype="application/vnd.apple.mpegurl")
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/hls/<video_id>/seg_<int:seg_idx>.ts")
def api_hls_segment(video_id: str, seg_idx: int):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return Response("Not Found", status=404)
    meta = _ensure_video_meta(file_path)
    try:
        seg_path = _media().get_or_render_hls_segment(
            video_id=video_id,
            file_path=file_path,
            seg_idx=seg_idx,
            duration=meta.get("duration") or 0.0,
            has_audio=bool(meta.get("has_audio", True)),
            prefetch_next=True,
        )
        return send_file(str(seg_path), mimetype="video/mp2t")
    except Exception as exc:
        return Response(f"Transcode error: {exc}", status=500)


@app.route("/api/video/<video_id>/reveal", methods=["POST"])
def api_reveal_video(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return jsonify({"error": "文件不存在"}), 404
    _reveal_in_file_manager(file_path, is_dir=False)
    return jsonify({"ok": True})


@app.route("/api/boxes/<box_id>/reveal", methods=["POST"])
def api_reveal_box(box_id: str):
    box = store.get_box(box_id)
    if not box or not os.path.isdir(box["path"]):
        return jsonify({"error": "文件夹不存在"}), 404
    _reveal_in_file_manager(box["path"], is_dir=True)
    return jsonify({"ok": True})


def _compute_mini_window_size(
    vw: int,
    vh: int,
    rotation: int = 0,
    target_w: Optional[float] = None,
    target_h: Optional[float] = None,
):
    """Compute mini window outer (width, height) matching the video's display size cleanly."""
    screen_w, screen_h = 1440, 900
    try:
        import webview
        if getattr(webview, "screens", None):
            sc = webview.screens[0]
            screen_w = int(getattr(sc, "width", 1440) or 1440)
            screen_h = int(getattr(sc, "height", 900) or 900)
    except Exception:
        pass

    max_inner_w = max(480, int(screen_w * 0.85))
    max_inner_h = max(360, int(screen_h * 0.85))
    min_inner_w, min_inner_h = 280, 200

    rot = ((int(rotation or 0) % 360) + 360) % 360
    right_angle = rot in (90, 270)
    raw_w = int(vw or 0)
    raw_h = int(vh or 0)
    if raw_w <= 0 or raw_h <= 0:
        eff_w, eff_h = 640, 360
    elif right_angle:
        eff_w, eff_h = raw_h, raw_w
    else:
        eff_w, eff_h = raw_w, raw_h

    if target_w and target_h and target_w > 40 and target_h > 40:
        inner_w = float(target_w)
        inner_h = float(target_h)
    else:
        inner_w = float(eff_w)
        inner_h = float(eff_h)
        cap_w = min(980, max_inner_w)
        cap_h = min(780, max_inner_h)
        if inner_w > cap_w or inner_h > cap_h:
            scale = min(cap_w / inner_w, cap_h / inner_h)
            inner_w *= scale
            inner_h *= scale
        elif inner_w < min_inner_w and inner_h < min_inner_h:
            scale = min(min_inner_w / inner_w, min_inner_h / inner_h)
            inner_w *= scale
            inner_h *= scale

    # Clamp while preserving aspect ratio
    if inner_w > max_inner_w or inner_h > max_inner_h:
        s = min(max_inner_w / inner_w, max_inner_h / inner_h)
        inner_w *= s
        inner_h *= s

    frame_w = 16 if IS_WINDOWS else 0
    frame_h = 39 if IS_WINDOWS else 28
    win_w = max(280, int(round(inner_w)) + frame_w)
    win_h = max(220, int(round(inner_h)) + frame_h)
    return win_w, win_h, screen_w, screen_h


@app.route("/mini/<video_id>")
def page_mini_player(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path:
        return Response("视频文件不存在", status=404)
    alias = store._data.get("video_aliases", {}).get(video_id)
    video_name = alias or os.path.splitext(os.path.basename(file_path))[0]
    prefs = store.get_preferences()
    return render_template(
        "mini_player.html",
        video_id=video_id,
        video_name=video_name,
        win_id=request.args.get("win_id", ""),
        start_time=float(request.args.get("t", 0) or 0),
        rotation=int(request.args.get("rot", store.get_video_rotation(video_id)) or 0),
        speed=float(request.args.get("speed", prefs.get("speed", 1.0)) or 1.0),
        volume=float(request.args.get("vol", prefs.get("volume", 0.9)) or 0.9),
        muted=request.args.get("muted", "1" if prefs.get("muted") else "0") == "1",
        desktop_frameless=bool(IS_WINDOWS and _main_window is not None and request.args.get("win_id", "")),
    )


@app.route("/api/mini-window", methods=["POST"])
def api_open_mini_window():
    global _mini_spawn_count
    data = request.get_json(silent=True) or {}
    video_id = (data.get("video_id") or "").strip()
    file_path = store.get_video_path(video_id)
    if not file_path or not os.path.isfile(file_path):
        return jsonify({"error": "视频文件不存在"}), 404

    meta = _ensure_video_meta(file_path)
    rot = int(data.get("rotation") if data.get("rotation") is not None else store.get_video_rotation(video_id))
    win_w, win_h, screen_w, screen_h = _compute_mini_window_size(
        vw=int(meta.get("width") or 0),
        vh=int(meta.get("height") or 0),
        rotation=rot,
        target_w=data.get("target_w"),
        target_h=data.get("target_h"),
    )

    prefs = store.get_preferences()
    start_t = max(0.0, float(data.get("start_time", 0) or 0))
    speed = float(data.get("speed", prefs.get("speed", 1.0)) or 1.0)
    vol = float(data.get("volume", prefs.get("volume", 0.9)) or 0.9)
    muted = bool(data.get("muted", prefs.get("muted", False)))

    alias = store._data.get("video_aliases", {}).get(video_id)
    video_name = alias or os.path.splitext(os.path.basename(file_path))[0]
    win_id = uuid.uuid4().hex[:8]
    mini_path = (
        f"/mini/{video_id}?win_id={win_id}&t={start_t:.2f}&rot={rot}"
        f"&speed={speed}&vol={vol}&muted={1 if muted else 0}"
    )

    if _main_window is not None and _server_url:
        try:
            import webview

            with _mini_windows_lock:
                _mini_spawn_count += 1
                idx = (_mini_spawn_count - 1) % 7
            x = min(max(40, 80 + idx * 42), max(40, screen_w - win_w - 20))
            y = min(max(40, 60 + idx * 36), max(40, screen_h - win_h - 40))

            def _spawn_native():
                try:
                    w = webview.create_window(
                        title=f"🎬 {video_name} - VideoBox 小窗",
                        url=f"{_server_url}{mini_path}",
                        width=win_w,
                        height=win_h,
                        x=x,
                        y=y,
                        resizable=True,
                        min_size=(260, 200),
                        frameless=IS_WINDOWS,
                        easy_drag=False,
                        shadow=IS_WINDOWS,
                        background_color="#0b0d14",
                    )
                    if w is not None:
                        with _mini_windows_lock:
                            _mini_windows[win_id] = w

                        w.events.before_show += lambda: _apply_frameless_chrome(w, is_main=False)
                        if mpv_registry.is_active_backend():
                            mini_host = mpv_registry.register_window(win_id, w, initial_visible=True)
                            def _on_mini_shown():
                                _apply_window_icon(w)
                                _apply_frameless_chrome(w, is_main=False)
                                mini_host.attach()
                            w.events.shown += _on_mini_shown
                        else:
                            def _on_mini_shown_plain():
                                _apply_window_icon(w)
                                _apply_frameless_chrome(w, is_main=False)
                            w.events.shown += _on_mini_shown_plain

                        def _on_closed():
                            mpv_registry.remove_host(win_id)
                            with _mini_windows_lock:
                                _mini_windows.pop(win_id, None)

                        w.events.closed += _on_closed
                except Exception:
                    pass

            threading.Thread(target=_spawn_native, daemon=True).start()
            return jsonify({
                "ok": True,
                "handled": "native",
                "win_id": win_id,
                "width": win_w,
                "height": win_h,
                "mini_url": mini_path,
            })
        except Exception:
            pass

    return jsonify({
        "ok": True,
        "handled": "browser",
        "win_id": win_id,
        "width": win_w,
        "height": win_h,
        "mini_url": mini_path,
    })


@app.route("/api/mini-window/<win_id>/topmost", methods=["POST"])
def api_mini_window_topmost(win_id: str):
    data = request.get_json(silent=True) or {}
    on_top = bool(data.get("on_top", False))
    with _mini_windows_lock:
        w = _mini_windows.get(win_id)
    if w is None:
        return jsonify({"ok": False, "error": "小窗不存在"}), 404
    try:
        w.on_top = on_top
        return jsonify({"ok": True, "on_top": on_top})
    except Exception as exc:
        return jsonify({"ok": False, "error": str(exc)}), 500


@app.route("/api/ping")
def api_ping():
    if _app_shutting_down:
        return jsonify({"app": "VideoBox", "ok": False, "closing": True}), 503
    return jsonify({"app": "VideoBox", "ok": True, "has_main": _main_window is not None})


@app.route("/api/open-main", methods=["POST"])
def api_open_main():
    if _app_shutting_down:
        return jsonify({"ok": False, "error": "应用正在关闭"}), 503
    with _main_window_lock:
        has_main = _main_window is not None
    if has_main:
        threading.Thread(target=_focus_main_window, daemon=True).start()
        return jsonify({"ok": True, "action": "focused"})
    if _server_url:
        threading.Thread(target=_spawn_main_window, daemon=True).start()
        return jsonify({"ok": True, "action": "spawned"})
    return jsonify({"ok": False, "error": "服务尚未就绪"}), 503


@app.route("/api/open-file", methods=["POST"])
def api_open_file():
    if _app_shutting_down:
        return jsonify({"ok": False, "error": "应用正在关闭"}), 503
    data = request.get_json(silent=True) or {}
    file_path = (data.get("path") or "").strip()
    if not file_path:
        return jsonify({"error": "缺少文件路径"}), 400
    spawn_win = bool(data.get("spawn_window", True))
    try:
        if spawn_win:
            return jsonify(_open_secondary_for_path(file_path, spawn_async=True))
        payload = _queue_open_file(file_path, notify_existing_main=True)
        return jsonify({
            "ok": True,
            "seq": payload["seq"],
            "target_video_id": payload["target_video_id"],
            "count": len(payload["videos"]),
            "spawned": False,
        })
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404


@app.route("/api/open-file/pending")
def api_open_file_pending():
    after_seq = int(request.args.get("after_seq", 0) or 0)
    with _open_lock:
        payload = dict(_open_payload) if _open_payload else None
        cur_seq = _open_seq
    if payload and payload["seq"] > after_seq:
        return jsonify({"has_new": True, **payload})
    return jsonify({"has_new": False, "seq": cur_seq})


@app.route("/api/window/fullscreen", methods=["POST"])
def api_toggle_fullscreen():
    data = request.get_json(silent=True) or {}
    win_id = (data.get("win_id") or "").strip()
    target_win = _resolve_window(win_id)
    if target_win is not None:
        res = toggle_window_fullscreen(target_win, mode=str(data.get("action") or "toggle"))
        if res.get("ok"):
            return jsonify(res)
    return jsonify({"ok": True, "handled": "browser"})


@app.route("/api/window/action", methods=["POST"])
def api_window_action():
    data = request.get_json(silent=True) or {}
    action = (data.get("action") or "").strip().lower()
    win_id = (data.get("win_id") or "").strip()
    target_win = _resolve_window(win_id)
    res = perform_window_action(target_win, action, edge=str(data.get("edge") or ""))
    code = int(res.pop("code", 200))
    return jsonify(res), code


@app.after_request
def _sync_desktop_after_remote_manage(resp):
    if _is_remote_request() and request.method in ("POST", "PATCH", "PUT", "DELETE") and resp.status_code < 400:
        if _REMOTE_MANAGE_RE.match(request.path or "") or _REMOTE_RENAME_RE.match(request.path or ""):
            if request.path != "/api/mobile/pc/play":
                _notify_desktop_reload()
    return resp


@app.route("/api/video/<video_id>/download")
def api_download_video(video_id: str):
    file_path = store.get_video_path(video_id)
    if not file_path or not os.path.isfile(file_path):
        return jsonify({"error": "视频文件不存在"}), 404

    fmt = (request.args.get("format") or "raw").strip().lower()
    orig_name = os.path.basename(file_path)
    stem, ext = os.path.splitext(orig_name)
    alias = (store.get_video_alias(video_id) or "").strip() if hasattr(store, "get_video_alias") else ""
    safe_stem = re.sub(r'[\\/:*?"<>|]+', "_", alias or stem).strip() or stem or "video"

    if fmt == "mp4":
        meta = _ensure_video_meta(file_path)
        already_mp4 = (
            ext.lower() in (".mp4", ".m4v", ".mov")
            and (meta.get("vcodec") or "").lower() in ("h264", "hevc")
            and (meta.get("acodec") or "").lower() in ("aac", "mp3", "")
        )
        if not already_mp4:
            try:
                exported = _media().export_mobile_mp4(
                    video_id, file_path, has_audio=bool(meta.get("has_audio", True))
                )
                return send_file(
                    str(exported),
                    mimetype="video/mp4",
                    as_attachment=True,
                    download_name=f"{safe_stem}.mp4",
                    conditional=True,
                )
            except Exception as exc:
                return jsonify({"error": f"MP4 兼容转码导出失败: {exc}"}), 500
        return send_file(
            file_path,
            mimetype="video/mp4",
            as_attachment=True,
            download_name=f"{safe_stem}{ext.lower()}",
            conditional=True,
        )

    return send_file(
        file_path,
        mimetype=_guess_video_mime(file_path),
        as_attachment=True,
        download_name=f"{safe_stem}{ext}",
        conditional=True,
    )


@app.route("/api/mobile/fs/list")
def api_mobile_fs_list():
    path_arg = (request.args.get("path") or "").strip()
    try:
        return jsonify(list_pc_directory(path_arg))
    except FileNotFoundError as exc:
        return jsonify({"error": str(exc)}), 404
    except PermissionError as exc:
        return jsonify({"error": str(exc)}), 403
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/api/mobile/pc/play", methods=["POST"])
def api_mobile_pc_play():
    data = request.get_json(silent=True) or {}
    vid = (data.get("video_id") or "").strip()
    fpath = store.get_video_path(vid)
    if not fpath or not os.path.isfile(fpath):
        return jsonify({"error": "视频文件不存在"}), 404
    try:
        if _main_window is not None:
            _queue_open_file(fpath, notify_existing_main=True)
        elif _server_url:
            payload = _queue_open_file(fpath, notify_existing_main=False)
            threading.Thread(target=_spawn_secondary_window, args=(payload,), daemon=True).start()
        return jsonify({"ok": True})
    except Exception as exc:
        return jsonify({"error": str(exc)}), 500


@app.route("/manifest.webmanifest")
def api_manifest():
    return send_file(str(BASE_DIR / "static" / "manifest.webmanifest"), mimetype="application/manifest+json")


@app.route("/m")
def mobile_page():
    cfg = _ensure_remote_security_prefs()
    token_arg = (request.args.get("t") or "").strip()
    if token_arg and hmac.compare_digest(token_arg, cfg["qr_token"]):
        resp = redirect("/m", code=302)
        resp.set_cookie(
            "vb_mobile_session",
            _sign_mobile_session(cfg["secret"]),
            max_age=7 * 86400,
            httponly=True,
            samesite="Lax",
            path="/",
        )
        return resp

    if _is_remote_request():
        authed = _verify_mobile_session(request.cookies.get("vb_mobile_session", ""), cfg["secret"])
    else:
        authed = True
    return render_template(
        "mobile.html",
        authenticated=authed,
        allow_interact=cfg["allow_interact"],
        allow_manage=cfg["allow_manage"],
        allow_file_write=cfg["allow_file_write"],
    )


@app.route("/api/mobile/ping")
def api_mobile_ping():
    return jsonify({"ok": True, "app": "VideoBoxMobile"})


@app.route("/api/mobile/status")
def api_mobile_status():
    cfg = _ensure_remote_security_prefs()
    is_rem = _is_remote_request()
    authed = (
        _verify_mobile_session(request.cookies.get("vb_mobile_session", ""), cfg["secret"])
        if is_rem
        else True
    )
    return jsonify({
        "authenticated": authed,
        "allow_interact": cfg["allow_interact"],
        "allow_manage": cfg["allow_manage"],
        "allow_file_write": cfg["allow_file_write"],
        "client_mode": "remote" if is_rem else "local",
    })


@app.route("/api/mobile/auth", methods=["POST"])
def api_mobile_auth():
    cfg = _ensure_remote_security_prefs()
    data = request.get_json(silent=True) or {}
    pin = str(data.get("pin") or "").strip()
    tok = str(data.get("token") or "").strip()
    ok = (bool(pin) and hmac.compare_digest(pin, cfg["pin"])) or (
        bool(tok) and hmac.compare_digest(tok, cfg["qr_token"])
    )
    if not ok:
        return jsonify({"ok": False, "error": "访问密码错误"}), 401
    resp = jsonify({
        "ok": True,
        "allow_interact": cfg["allow_interact"],
        "allow_manage": cfg["allow_manage"],
        "allow_file_write": cfg["allow_file_write"],
    })
    resp.set_cookie(
        "vb_mobile_session",
        _sign_mobile_session(cfg["secret"]),
        max_age=7 * 86400,
        httponly=True,
        samesite="Lax",
        path="/",
    )
    return resp


@app.route("/api/mobile/logout", methods=["POST"])
def api_mobile_logout():
    resp = jsonify({"ok": True})
    resp.delete_cookie("vb_mobile_session", path="/")
    return resp


def _build_bridge_status_payload():
    cfg = _ensure_remote_security_prefs()
    running = remote_bridge.is_running()
    active_port = remote_bridge.current_port() or cfg["port"]
    endpoints = list_network_endpoints(active_port, cfg["qr_token"])
    adb_info = get_adb_status()
    if adb_info.get("available"):
        adb_base = f"http://127.0.0.1:{active_port}/m"
        adb_info["url"] = adb_base
        adb_info["qr_url"] = f"{adb_base}?t={cfg['qr_token']}"
    fw = get_firewall_status(active_port)
    return {
        "enabled": cfg["enabled"],
        "running": running,
        "port": active_port,
        "pin": cfg["pin"],
        "token": cfg["qr_token"],
        "allow_interact": cfg["allow_interact"],
        "allow_manage": cfg["allow_manage"],
        "allow_file_write": cfg["allow_file_write"],
        "last_error": remote_bridge.last_error(),
        "endpoints": endpoints,
        "adb": adb_info,
        "firewall": fw,
        "active_clients": remote_bridge.active_clients(),
        "local_preview_url": f"/m",
    }


@app.route("/api/mobile/bridge/status")
def api_mobile_bridge_status():
    return jsonify(_build_bridge_status_payload())


@app.route("/api/mobile/bridge/toggle", methods=["POST"])
def api_mobile_bridge_toggle():
    data = request.get_json(silent=True) or {}
    cfg = _ensure_remote_security_prefs()
    patch = {}
    if "enabled" in data:
        patch["remote_access_enabled"] = bool(data["enabled"])
    if "allow_interact" in data:
        patch["remote_allow_interact"] = bool(data["allow_interact"])
    if "allow_manage" in data:
        patch["remote_allow_manage"] = bool(data["allow_manage"])
    if "allow_file_write" in data:
        patch["remote_allow_file_write"] = bool(data["allow_file_write"])
    if "port" in data:
        try:
            p = max(1024, min(65535, int(data["port"])))
            patch["remote_port"] = p
        except (ValueError, TypeError):
            return jsonify({"error": "端口号无效（需 1024-65535）"}), 400
    if "pin" in data:
        new_pin = str(data["pin"] or "").strip()
        if not re.match(r"^\d{4,6}$", new_pin):
            return jsonify({"error": "访问密码需为 4-6 位数字"}), 400
        patch["remote_pin"] = new_pin
        patch["remote_secret"] = secrets.token_hex(16)
    elif data.get("regenerate_pin"):
        patch["remote_pin"] = f"{secrets.randbelow(10000):04d}"
        patch["remote_secret"] = secrets.token_hex(16)
    elif data.get("reset_sessions"):
        patch["remote_secret"] = secrets.token_hex(16)

    if patch:
        store.update_preferences(patch)

    cfg = _ensure_remote_security_prefs()
    err = ""
    if cfg["enabled"]:
        ok, err = remote_bridge.start(app, cfg["port"])
        if not ok:
            store.update_preferences({"remote_access_enabled": False})
            return jsonify({"ok": False, "error": err, **_build_bridge_status_payload()}), 500
    else:
        remote_bridge.stop()

    return jsonify({"ok": True, **_build_bridge_status_payload()})


@app.route("/api/mobile/bridge/qr.png")
def api_mobile_bridge_qr():
    target_url = (request.args.get("url") or "").strip()
    if not target_url:
        cfg = _ensure_remote_security_prefs()
        port = remote_bridge.current_port() or cfg["port"]
        eps = list_network_endpoints(port, cfg["qr_token"])
        target_url = eps[0]["qr_url"] if eps else f"http://127.0.0.1:{port}/m?t={cfg['qr_token']}"
    png = make_qr_png_bytes(target_url, box_size=8, border=3)
    resp = send_file(BytesIO(png), mimetype="image/png", max_age=0)
    resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/mobile/bridge/firewall", methods=["POST"])
def api_mobile_bridge_firewall():
    cfg = _ensure_remote_security_prefs()
    port = remote_bridge.current_port() or cfg["port"]
    res = add_firewall_rule_elevated(port)
    return jsonify({**res, "firewall": get_firewall_status(port)})


@app.route("/api/mobile/bridge/adb-reverse", methods=["POST"])
def api_mobile_bridge_adb_reverse():
    cfg = _ensure_remote_security_prefs()
    port = remote_bridge.current_port() or cfg["port"]
    res = enable_adb_reverse(port)
    return jsonify({**res, "adb": get_adb_status()})


def _find_free_port(preferred: int = 18765) -> int:
    if _is_port_free(preferred):
        return preferred
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _notify_js_toast(msg: str) -> None:
    if _main_window is None:
        return
    try:
        raw = json.dumps(msg, ensure_ascii=False)
        _main_window.evaluate_js(f"window.__vbExternalToast && window.__vbExternalToast({raw})")
    except Exception:
        pass


def _sync_tray_icon(enabled: bool) -> None:
    global _tray_icon
    if not IS_WINDOWS or _main_window is None:
        return
    try:
        import webview.platforms.winforms as wf
        import System.Windows.Forms as WinForms
        from System import Action
        from System.Drawing import Icon

        form = wf.BrowserView.instances.get(_main_window.uid)
        if form is None:
            return

        def _apply():
            global _tray_icon
            try:
                if not enabled:
                    if _tray_icon is not None:
                        _tray_icon.Visible = False
                        _tray_icon.Dispose()
                        _tray_icon = None
                    return

                if _tray_icon is not None:
                    _tray_icon.Visible = True
                    return

                ico_path = BASE_DIR / "static" / "videobox.ico"
                tray = WinForms.NotifyIcon()
                tray.Text = "VideoBox 视频收纳箱"
                if ico_path.is_file():
                    tray.Icon = Icon(str(ico_path))
                else:
                    tray.Icon = form.Icon

                menu = WinForms.ContextMenuStrip()
                item_show = WinForms.ToolStripMenuItem("打开主界面")
                item_show.Click += lambda *_: _focus_main_window()
                item_quit = WinForms.ToolStripMenuItem("彻底退出 VideoBox")
                item_quit.Click += lambda *_: threading.Thread(target=_quit_application, daemon=True).start()
                menu.Items.Add(item_show)
                menu.Items.Add(WinForms.ToolStripSeparator())
                menu.Items.Add(item_quit)
                tray.ContextMenuStrip = menu
                tray.DoubleClick += lambda *_: _focus_main_window()
                tray.Visible = True
                _tray_icon = tray
            except Exception:
                pass

        form.Invoke(Action(_apply))
    except Exception:
        pass


def _quit_application() -> None:
    global _force_quit_requested, _app_shutting_down, _tray_icon
    _force_quit_requested = True
    _app_shutting_down = True
    if IS_WINDOWS and _tray_icon is not None:
        try:
            _tray_icon.Visible = False
            _tray_icon.Dispose()
            _tray_icon = None
        except Exception:
            pass
    with _secondary_windows_lock:
        secs = list(_secondary_windows.values())
    for sw in secs:
        try:
            sw.destroy()
        except Exception:
            pass
    with _mini_windows_lock:
        minis = list(_mini_windows.values())
    for mw in minis:
        try:
            mw.destroy()
        except Exception:
            pass
    if IS_WINDOWS and _main_window is not None:
        try:
            import webview.platforms.winforms as wf
            from System import Action
            form = wf.BrowserView.instances.get(_main_window.uid)
            if form is not None:
                form.Invoke(Action(lambda: form.Close()))
                return
        except Exception:
            pass
    if _main_window is not None:
        try:
            _main_window.destroy()
        except Exception:
            pass


def _handle_dropped_paths(paths, target_win_id: str = "main") -> None:
    for p in paths:
        if not p:
            continue
        if os.path.isfile(p):
            ext = os.path.splitext(p)[1].lower()
            if ext in SUBTITLE_EXTENSIONS:
                host = mpv_registry.get_host(target_win_id or "main")
                if host and host.load_subtitle(p):
                    _notify_js_toast(f"已加载外挂字幕: {os.path.basename(p)}")
                else:
                    _notify_js_toast("请先播放视频后再拖入外挂字幕（需桌面版内核）")
                return
            if ext in VIDEO_EXTENSIONS:
                if (target_win_id or "main") == "main" and _main_window is not None:
                    _queue_open_file(p, notify_existing_main=True)
                else:
                    try:
                        _open_secondary_for_path(p, spawn_async=False)
                    except FileNotFoundError:
                        pass
                return
        elif os.path.isdir(p):
            first_vid = None
            try:
                with os.scandir(p) as it:
                    for entry in sorted(it, key=lambda e: e.name.lower()):
                        if entry.is_file() and os.path.splitext(entry.name)[1].lower() in VIDEO_EXTENSIONS:
                            first_vid = entry.path
                            break
            except OSError:
                pass
            if first_vid:
                if (target_win_id or "main") == "main" and _main_window is not None:
                    _queue_open_file(first_vid, notify_existing_main=True)
                else:
                    try:
                        _open_secondary_for_path(first_vid, spawn_async=False)
                    except FileNotFoundError:
                        pass
                return
            _notify_js_toast("该文件夹内暂未检测到视频文件")
            return


def _maybe_shutdown_if_no_windows() -> None:
    global _app_shutting_down, _tray_icon
    with _main_window_lock:
        has_main = _main_window is not None
    with _secondary_windows_lock:
        has_sec = bool(_secondary_windows)
    if has_main or has_sec:
        return
    _app_shutting_down = True
    if _running_port:
        _cleanup_running_port(_running_port)
    if _tray_icon is not None:
        try:
            _tray_icon.Visible = False
            _tray_icon.Dispose()
        except Exception:
            pass
        _tray_icon = None
    with _mini_windows_lock:
        minis = list(_mini_windows.values())
        _mini_windows.clear()
    for mw in minis:
        try:
            mw.destroy()
        except Exception:
            pass


def _bind_drop_handler(win_obj, target_win_id: str) -> None:
    try:
        from webview.dom import DOMEventHandler

        def _on_drop(e):
            files = (e or {}).get("dataTransfer", {}).get("files") or []
            paths = [
                f.get("pywebviewFullPath")
                for f in files
                if isinstance(f, dict) and f.get("pywebviewFullPath")
            ]
            if paths:
                threading.Thread(target=_handle_dropped_paths, args=(paths, target_win_id), daemon=True).start()

        win_obj.dom.document.events.drop += DOMEventHandler(
            _on_drop, prevent_default=True, stop_propagation=True
        )
    except Exception:
        pass


def _load_video_into_mpv_host(host, vid: str) -> None:
    try:
        fpath = store.get_video_path(vid)
        if not fpath or not os.path.isfile(fpath):
            return
        prefs = store.get_preferences()
        start_t = 0.0
        if prefs.get("resume_playback", False):
            pos_info = store.get_playback_position(vid)
            saved_pos = float(pos_info.get("pos", 0.0) or 0.0)
            saved_dur = float(pos_info.get("duration", 0.0) or 0.0)
            if saved_pos >= 5.0 and (saved_dur <= 0.0 or saved_pos < saved_dur * 0.95):
                start_t = saved_pos
        host.load_file(
            file_path=fpath,
            video_id=vid,
            start_time=start_t,
            paused=False,
            speed=float(prefs.get("speed", 1.0) or 1.0),
            volume=float(prefs.get("volume", 0.9) if prefs.get("volume") is not None else 0.9),
            muted=bool(prefs.get("muted", False)),
            loop=prefs.get("play_mode") == "loop",
            rotation=store.get_video_rotation(vid),
            stretch=store.get_video_stretch(vid),
            fit_mode=str(prefs.get("fit_mode") or "contain"),
            video_scale=float(prefs.get("video_scale", 1.0) or 1.0),
            denoise_mode=str(prefs.get("denoise_mode") or "off"),
            color=store.get_video_color(vid),
            sub_scale=float(prefs.get("sub_scale", 1.0) or 1.0),
            sub_pos=int(prefs.get("sub_pos", 100) if prefs.get("sub_pos") is not None else 100),
        )
    except Exception:
        pass


def _spawn_main_window():
    global _main_window, _main_window_closed
    import webview

    with _main_window_lock:
        if _main_window is not None:
            _focus_main_window()
            return _main_window
        _main_window_closed = False
        w = webview.create_window(
            title="视频收纳箱 · 短视频播放器",
            url=f"{_server_url}/?win_id=main",
            width=1400,
            height=880,
            min_size=(960, 620),
            frameless=IS_WINDOWS,
            easy_drag=False,
            shadow=IS_WINDOWS,
            background_color="#0b0d14",
        )
        _main_window = w

    w.events.before_show += lambda: _apply_frameless_chrome(w, is_main=True)
    main_host = (
        mpv_registry.register_window("main", w, initial_visible=False)
        if mpv_registry.is_active_backend()
        else None
    )

    def _on_main_shown():
        if IS_WINDOWS:
            _apply_window_icon(w)
            _apply_frameless_chrome(w, is_main=True)
            _win_focus_main(w)
            if store.get_preferences().get("tray_resident"):
                _sync_tray_icon(True)
        elif IS_MACOS:
            _apply_frameless_chrome(w, is_main=True)
        if main_host is not None:
            main_host.attach()

    def _on_main_closing():
        if (
            not _force_quit_requested
            and IS_WINDOWS
            and bool(store.get_preferences().get("tray_resident", False))
        ):
            def _tray_hide_async():
                try:
                    if main_host is not None:
                        main_host.control("stop", {})
                except Exception:
                    pass
                try:
                    w.evaluate_js("window.__vbOnHideToTray && window.__vbOnHideToTray()")
                except Exception:
                    pass
                _sync_tray_icon(True)

            threading.Thread(target=_tray_hide_async, daemon=True).start()
            try:
                w.hide()
            except Exception:
                pass
            return False
        return None

    def _on_main_closed():
        global _main_window, _main_window_closed
        with _main_window_lock:
            if _main_window is w:
                _main_window = None
        _main_window_closed = True
        mpv_registry.remove_host("main")
        _maybe_shutdown_if_no_windows()

    w.events.shown += _on_main_shown
    w.events.loaded += lambda: _bind_drop_handler(w, "main")
    w.events.closing += _on_main_closing
    w.events.closed += _on_main_closed
    return w


def _spawn_secondary_window(payload: dict):
    global _secondary_spawn_count
    import webview

    seq = int(payload["seq"])
    win_id = f"ext_{uuid.uuid4().hex[:6]}"
    target_vid = payload.get("target_video_id") or ""
    box_name = payload.get("box_name") or "临时文件夹"

    try:
        with _secondary_windows_lock:
            _secondary_spawn_count += 1
            idx = (_secondary_spawn_count - 1) % 6

        w = webview.create_window(
            title=f"▶ {box_name} · VideoBox 临时播放",
            url=f"{_server_url}/?mode=external&ext_seq={seq}&win_id={win_id}",
            width=1240,
            height=780,
            x=90 + idx * 36 if _secondary_spawn_count > 1 else None,
            y=60 + idx * 30 if _secondary_spawn_count > 1 else None,
            min_size=(760, 500),
            frameless=IS_WINDOWS,
            easy_drag=False,
            shadow=IS_WINDOWS,
            background_color="#000000",
        )
        with _secondary_windows_lock:
            _secondary_windows[win_id] = w
            if target_vid:
                _secondary_by_video[target_vid] = {
                    "win": w,
                    "win_id": win_id,
                    "opened_at": time.monotonic(),
                }
                _secondary_spawning_vids.discard(target_vid)
    except Exception:
        if target_vid:
            with _secondary_windows_lock:
                _secondary_spawning_vids.discard(target_vid)
        raise

    w.events.before_show += lambda: _apply_frameless_chrome(w, is_main=False)
    sec_host = (
        mpv_registry.register_window(win_id, w, initial_visible=bool(target_vid))
        if mpv_registry.is_active_backend()
        else None
    )

    def _on_sec_shown():
        if IS_WINDOWS:
            _apply_window_icon(w)
            _apply_frameless_chrome(w, is_main=False)
            _win_focus_main(w)
        elif IS_MACOS:
            _apply_frameless_chrome(w, is_main=False)
        if sec_host is not None and sec_host.attach() and target_vid:
            _load_video_into_mpv_host(sec_host, target_vid)

    def _on_sec_closed():
        mpv_registry.remove_host(win_id)
        with _secondary_windows_lock:
            _secondary_windows.pop(win_id, None)
            stale_vids = [k for k, info in _secondary_by_video.items() if info.get("win_id") == win_id]
            for k in stale_vids:
                _secondary_by_video.pop(k, None)
        with _open_lock:
            _open_payloads_by_seq.pop(seq, None)
        _maybe_shutdown_if_no_windows()

    w.events.shown += _on_sec_shown
    w.events.loaded += lambda: _bind_drop_handler(w, win_id)
    w.events.closed += _on_sec_closed
    return w


def _acquire_startup_mutex():
    if not IS_WINDOWS:
        return None
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        h = k32.CreateMutexW(None, False, "Local\\VideoBox_Starting_Lock")
        if not h:
            return None
        # Properly serialize simultaneous cold starts so the 2nd launch waits & forwards cleanly
        wait_rc = k32.WaitForSingleObject(h, 8000)
        if wait_rc in (0, 0x80):
            return h
        k32.CloseHandle(h)
        return None
    except Exception:
        return None


def _release_startup_mutex(handle) -> None:
    if not IS_WINDOWS or not handle:
        return
    try:
        import ctypes
        k32 = ctypes.windll.kernel32
        try:
            k32.ReleaseMutex(handle)
        except Exception:
            pass
        k32.CloseHandle(handle)
    except Exception:
        pass


def main() -> None:
    global _main_window, _server_url, _running_port, _app_shutting_down, _main_window_closed
    parser = argparse.ArgumentParser(description="视频收纳箱 · 短视频播放器")
    parser.add_argument("file_path", nargs="?", default=None, help="要立即播放的本地视频文件路径")
    parser.add_argument("--web", action="store_true", help="仅启动服务并在浏览器中打开")
    parser.add_argument("--port", type=int, default=0, help="指定监听端口")
    args = parser.parse_args()

    startup_mutex = _acquire_startup_mutex()
    target_file = (args.file_path or "").strip() or None
    preferred_port = args.port or 18765
    if _try_forward_to_running_instance(preferred_port, target_file):
        _release_startup_mutex(startup_mutex)
        return

    init_payload = None
    if target_file:
        try:
            init_payload = _queue_open_file(target_file, notify_existing_main=False)
            init_vid = init_payload.get("target_video_id") if init_payload else ""
            if init_vid:
                with _secondary_windows_lock:
                    _secondary_spawning_vids.add(init_vid)
        except FileNotFoundError:
            init_payload = None

    port = args.port or _find_free_port(18765)
    _running_port = port
    url = f"http://127.0.0.1:{port}"
    _server_url = url
    _write_running_port(port)
    atexit.register(_cleanup_running_port, port)

    if args.web:
        _release_startup_mutex(startup_mutex)
        open_url = f"{url}/?mode=external&ext_seq={init_payload['seq']}" if init_payload else url
        threading.Timer(0.6, lambda: webbrowser.open(open_url)).start()
        app.run(host="127.0.0.1", port=port, threaded=True, use_reloader=False)
        return

    server_thread = threading.Thread(
        target=lambda: app.run(host="127.0.0.1", port=port, threaded=True, use_reloader=False),
        daemon=True,
    )
    server_thread.start()
    threading.Thread(target=_media, daemon=True).start()

    try:
        init_cfg = _ensure_remote_security_prefs()
        if init_cfg["enabled"]:
            remote_bridge.start(app, init_cfg["port"])
    except Exception:
        pass

    try:
        import time as _t
        import webview

        _set_windows_app_id()
        mpv_registry.enable_desktop_mode()

        if init_payload is not None:
            _spawn_secondary_window(init_payload)
        else:
            _spawn_main_window()

        if mpv_registry.is_active_backend():
            def _bg_cache_gc():
                _t.sleep(3.5)
                if _app_shutting_down:
                    return
                try:
                    active_ids = store.list_cached_video_ids()
                    _media().cleanup_stale_caches(is_desktop_mpv=True, active_video_ids=active_ids)
                except Exception:
                    pass

            threading.Thread(target=_bg_cache_gc, daemon=True).start()

        # Wait briefly until Flask port is bound before releasing startup lock so rapid clicks forward cleanly
        for _ in range(25):
            if not _is_port_free(port):
                break
            _t.sleep(0.02)
        _release_startup_mutex(startup_mutex)
        startup_mutex = None

        ico_path = BASE_DIR / "static" / "videobox.ico"
        start_kwargs = {}
        if IS_WINDOWS and ico_path.exists():
            start_kwargs["icon"] = str(ico_path)
        webview.start(**start_kwargs)
    except Exception as exc:
        try:
            import traceback
            (DATA_DIR / "last_error.log").write_text(traceback.format_exc(), encoding="utf-8")
        except Exception:
            pass
        print(f"[VideoBox] Desktop WebView fallback to browser ({exc})", file=sys.stderr)
        webbrowser.open(url)
        server_thread.join()
    finally:
        _app_shutting_down = True
        _main_window_closed = True
        remote_bridge.stop()
        _release_startup_mutex(startup_mutex)
        _cleanup_running_port(port)
        try:
            mpv_registry.terminate_all()
        except Exception:
            pass
        try:
            _media().kill_all_ffmpeg()
        except Exception:
            pass


if __name__ == "__main__":
    main()
