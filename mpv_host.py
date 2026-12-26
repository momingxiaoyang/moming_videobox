import atexit
import json
import math
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional

from config import BASE_DIR, DENOISE_MODEL_PATH, IS_MACOS, IS_WINDOWS

_DLL_CONFIGURED = False
_MPV_MOD = None
_MPV_CHECKED = False


def _configure_libmpv_paths() -> None:
    global _DLL_CONFIGURED
    if _DLL_CONFIGURED:
        return
    _DLL_CONFIGURED = True

    candidates = []
    if IS_WINDOWS:
        candidates.extend([BASE_DIR / "lib" / "win", BASE_DIR])
    elif IS_MACOS:
        candidates.extend([BASE_DIR / "lib" / "mac", BASE_DIR, Path("/opt/homebrew/lib"), Path("/usr/local/lib")])

    existing_dirs = [str(p) for p in candidates if p.is_dir()]
    if existing_dirs:
        os.environ["PATH"] = os.pathsep.join(existing_dirs + [os.environ.get("PATH", "")])
        if IS_WINDOWS and hasattr(os, "add_dll_directory"):
            for d in existing_dirs:
                try:
                    os.add_dll_directory(d)
                except OSError:
                    pass
        elif IS_MACOS:
            cur_dy = os.environ.get("DYLD_LIBRARY_PATH", "")
            os.environ["DYLD_LIBRARY_PATH"] = os.pathsep.join(existing_dirs + ([cur_dy] if cur_dy else []))


def is_mpv_available() -> bool:
    global _MPV_MOD, _MPV_CHECKED
    if _MPV_CHECKED:
        return _MPV_MOD is not None
    _MPV_CHECKED = True
    _configure_libmpv_paths()
    try:
        import mpv  # type: ignore

        _MPV_MOD = mpv
        return True
    except Exception:
        _MPV_MOD = None
        return False


def build_denoise_af(mode: str) -> str:
    """Build libmpv lavfi audio filter string for real-time noise suppression."""
    m = (mode or "off").strip().lower()
    if m == "mild":
        return "lavfi=[highpass=f=80,afftdn=nr=14:nf=-35]"
    if m == "ai":
        if DENOISE_MODEL_PATH.is_file():
            escaped = (
                str(DENOISE_MODEL_PATH.resolve())
                .replace("\\", "/")
                .replace(":", "\\:")
                .replace("'", "\\'")
            )
            return f"lavfi=[highpass=f=80,arnndn=m='{escaped}']"
        # Graceful DSP fallback if external model file is missing
        return "lavfi=[highpass=f=80,afftdn=nr=18:nf=-32]"
    return ""


def _norm_path(p: Optional[str]) -> str:
    if not p:
        return ""
    try:
        return os.path.normcase(os.path.abspath(os.path.normpath(p)))
    except Exception:
        return str(p).lower()


class MpvHostInstance:
    """Native libmpv video surface embedded behind a transparent WebView2 WinForms control."""

    def __init__(self, target_key: str, window, initial_visible: bool = False) -> None:
        self.target_key = target_key
        self.window = window
        self.initial_visible = initial_visible
        self.panel = None
        self.form = None
        self.player = None
        self._lock = threading.RLock()
        self._ready = threading.Event()
        self._terminated = False
        self._active_path = ""
        self._active_video_id = ""
        self._last_time_push = 0.0
        self._meta_w = 0
        self._meta_h = 0
        self._state: Dict[str, Any] = {
            "time_pos": 0.0,
            "duration": 0.0,
            "paused": False,
            "eof": False,
            "width": 0,
            "height": 0,
            "ready": False,
        }

    def attach(self) -> bool:
        if self._terminated or not is_mpv_available():
            return False
        if self._ready.is_set() and self.player is not None:
            return True

        try:
            if IS_WINDOWS:
                import clr  # type: ignore
                import System  # type: ignore
                import System.Windows.Forms as WinForms  # type: ignore
                from System.Drawing import Color  # type: ignore
                import webview.platforms.winforms as wf

                form = wf.BrowserView.instances.get(self.window.uid)
                if form is None:
                    return False

                attach_done = threading.Event()
                attach_err = []

                def _create_on_ui():
                    try:
                        panel = WinForms.Panel()
                        panel.BackColor = Color.Black
                        panel.Visible = bool(self.initial_visible)
                        panel.Dock = getattr(WinForms.DockStyle, "None")
                        panel.SetBounds(0, 0, max(1, form.ClientSize.Width), max(1, form.ClientSize.Height))
                        form.Controls.Add(panel)
                        panel.SendToBack()
                        form.webview.DefaultBackgroundColor = Color.Transparent
                        form.webview.BringToFront()

                        wid = int(panel.Handle.ToInt64())
                        p = _MPV_MOD.MPV(
                            wid=wid,
                            vo="gpu",
                            hwdec="auto-safe",
                            keep_open="yes",
                            idle="yes",
                            osc=False,
                            input_default_bindings=False,
                            input_vo_keyboard=False,
                            demuxer_max_bytes="64MiB",
                            hr_seek="yes",
                            sub_auto="fuzzy",
                            sub_file_paths="",
                        )
                        self.form = form
                        self.panel = panel
                        self.player = p
                    except Exception as exc:
                        attach_err.append(exc)
                    finally:
                        attach_done.set()

                form.Invoke(System.Action(_create_on_ui))
                attach_done.wait(timeout=5.0)
                if attach_err or self.player is None:
                    return False
                self._bind_observers()
                self._ready.set()
                return True
        except Exception:
            return False
        return False

    def _emit_to_js(self, payload: Dict[str, Any]) -> None:
        if self._terminated or self.window is None:
            return
        try:
            raw = json.dumps(payload, ensure_ascii=False)
            self.window.evaluate_js(f"window.__vbMpvEvent && window.__vbMpvEvent({raw})")
        except Exception:
            pass

    def _bind_observers(self) -> None:
        p = self.player
        if p is None:
            return

        @p.property_observer("time-pos")
        def _on_time(_name, val):
            if val is None or self._terminated:
                return
            t = float(val)
            self._state["time_pos"] = t
            now = time.monotonic()
            if now - self._last_time_push >= 0.08:
                self._last_time_push = now
                self._emit_to_js({"type": "time", "time": t, "duration": self._state["duration"]})

        @p.property_observer("duration")
        def _on_duration(_name, val):
            if val is None or self._terminated:
                return
            d = float(val)
            self._state["duration"] = d
            self._emit_to_js({"type": "duration", "duration": d})

        @p.property_observer("pause")
        def _on_pause(_name, val):
            if val is None or self._terminated:
                return
            paused = bool(val)
            self._state["paused"] = paused
            self._emit_to_js({"type": "pause", "paused": paused})

        @p.property_observer("eof-reached")
        def _on_eof(_name, val):
            if self._terminated:
                return
            eof = bool(val)
            self._state["eof"] = eof
            if eof:
                self._emit_to_js({"type": "ended"})

        @p.property_observer("width")
        def _on_w(_name, val):
            if val:
                self._state["width"] = int(val)

        @p.property_observer("height")
        def _on_h(_name, val):
            if val:
                self._state["height"] = int(val)
                self._emit_to_js({
                    "type": "meta",
                    "width": self._state["width"],
                    "height": self._state["height"],
                    "duration": self._state["duration"],
                })

        @p.event_callback("playback-restart")
        def _on_restart(_ev):
            if self._terminated:
                return
            self._state["ready"] = True
            self._emit_to_js({
                "type": "ready",
                "width": self._state["width"],
                "height": self._state["height"],
                "duration": self._state["duration"],
                "paused": self._state["paused"],
            })

        @p.event_callback("file-loaded")
        def _on_loaded(_ev):
            if self._terminated:
                return
            self._state["ready"] = True
            self._emit_to_js({
                "type": "ready",
                "width": self._state["width"],
                "height": self._state["height"],
                "duration": self._state["duration"],
                "paused": self._state["paused"],
            })

    def ensure_ready(self, timeout: float = 3.5) -> bool:
        if self._terminated:
            return False
        if not self._ready.is_set():
            self.attach()
            self._ready.wait(timeout=timeout)
        return self._ready.is_set() and self.player is not None

    def set_bounds(self, x: float, y: float, w: float, h: float, visible: Optional[bool] = None) -> None:
        if not IS_WINDOWS or self.panel is None or self.form is None or self._terminated:
            return
        try:
            import System  # type: ignore

            def _apply():
                try:
                    scale = float(getattr(self.form, "_scale", 1.0) or 1.0)
                    ix = int(round(float(x) * scale))
                    iy = int(round(float(y) * scale))
                    iw = max(1, int(round(float(w) * scale)))
                    ih = max(1, int(round(float(h) * scale)))
                    self.panel.SetBounds(ix, iy, iw, ih)
                    if visible is not None:
                        self.panel.Visible = bool(visible)
                    if self.panel.Visible:
                        self.panel.SendToBack()
                        self.form.webview.BringToFront()
                except Exception:
                    pass

            self.form.Invoke(System.Action(_apply))
        except Exception:
            pass

    def set_visible(self, visible: bool) -> None:
        if not IS_WINDOWS or self.panel is None or self.form is None or self._terminated:
            return
        try:
            import System  # type: ignore

            def _apply():
                try:
                    self.panel.Visible = bool(visible)
                    if visible:
                        self.panel.SendToBack()
                        self.form.webview.BringToFront()
                except Exception:
                    pass

            self.form.Invoke(System.Action(_apply))
        except Exception:
            pass

    def apply_viewport(
        self,
        rotation: int = 0,
        stretch: Optional[Dict[str, float]] = None,
        fit_mode: str = "contain",
        video_scale: float = 1.0,
        video_w: int = 0,
        video_h: int = 0,
    ) -> None:
        if not self.ensure_ready(timeout=1.5):
            return
        p = self.player
        with self._lock:
            rot = ((int(rotation or 0) % 360) + 360) % 360
            sx = max(0.4, min(2.5, float((stretch or {}).get("x", 1.0))))
            sy = max(0.4, min(2.5, float((stretch or {}).get("y", 1.0))))
            scale = max(0.5, min(2.0, float(video_scale or 1.0)))

            vw = int(video_w or self._state.get("width") or self._meta_w or 0)
            vh = int(video_h or self._state.get("height") or self._meta_h or 0)
            if vw <= 0 or vh <= 0:
                vw, vh = 16, 9

            try:
                p.video_rotate = rot
                if abs(sx - 1.0) < 0.005 and abs(sy - 1.0) < 0.005:
                    p.video_aspect_override = "-1"
                else:
                    ratio = (vw * sx) / (vh * sy)
                    p.video_aspect_override = f"{ratio:.6f}"

                p.video_zoom = math.log2(scale)
                if fit_mode == "fill":
                    p.keepaspect = False
                    p.panscan = 0.0
                    p.video_unscaled = "no"
                elif fit_mode == "cover":
                    p.keepaspect = True
                    p.panscan = 1.0
                    p.video_unscaled = "no"
                elif fit_mode == "original":
                    p.keepaspect = True
                    p.panscan = 0.0
                    p.video_unscaled = "yes"
                else:
                    p.keepaspect = True
                    p.panscan = 0.0
                    p.video_unscaled = "no"
            except Exception:
                pass

    def apply_color(self, brightness: int = 0, contrast: int = 0, saturation: int = 0) -> None:
        if self.player is None:
            return
        try:
            self.player.brightness = max(-50, min(50, int(brightness or 0)))
            self.player.contrast = max(-50, min(50, int(contrast or 0)))
            self.player.saturation = max(-50, min(50, int(saturation or 0)))
        except Exception:
            pass

    def apply_sub_style(self, scale: float = 1.0, pos: int = 100) -> None:
        if self.player is None:
            return
        try:
            self.player.sub_scale = round(max(0.5, min(2.0, float(scale or 1.0))), 2)
            self.player.sub_pos = max(60, min(100, int(pos if pos is not None else 100)))
        except Exception:
            pass

    def get_tracks(self) -> Dict[str, Any]:
        if self.player is None:
            return {"audio": [], "sub": [], "aid": None, "sid": None, "sub_scale": 1.0, "sub_pos": 100}
        with self._lock:
            p = self.player
            tracks = list(getattr(p, "track_list", None) or [])
            audio_list = []
            sub_list = []
            for t in tracks:
                ttype = t.get("type")
                item = {
                    "id": t.get("id"),
                    "title": t.get("title") or "",
                    "lang": t.get("lang") or "",
                    "codec": t.get("codec") or "",
                    "external": bool(t.get("external")),
                    "selected": bool(t.get("selected")),
                }
                if ttype == "audio":
                    audio_list.append(item)
                elif ttype == "sub":
                    sub_list.append(item)
            try:
                cur_aid = getattr(p, "aid", None)
            except Exception:
                cur_aid = None
            try:
                cur_sid = getattr(p, "sid", None)
            except Exception:
                cur_sid = None
            return {
                "audio": audio_list,
                "sub": sub_list,
                "aid": cur_aid,
                "sid": cur_sid,
                "sub_scale": float(getattr(p, "sub_scale", 1.0) or 1.0),
                "sub_pos": int(getattr(p, "sub_pos", 100) or 100),
            }

    def load_file(
        self,
        file_path: str,
        video_id: str = "",
        start_time: float = 0.0,
        paused: bool = False,
        speed: float = 1.0,
        volume: float = 0.9,
        muted: bool = False,
        loop: bool = False,
        rotation: int = 0,
        stretch: Optional[Dict[str, float]] = None,
        fit_mode: str = "contain",
        video_scale: float = 1.0,
        bounds: Optional[Dict[str, Any]] = None,
        video_w: int = 0,
        video_h: int = 0,
        denoise_mode: str = "off",
        color: Optional[Dict[str, Any]] = None,
        sub_scale: float = 1.0,
        sub_pos: int = 100,
    ) -> bool:
        if not self.ensure_ready(timeout=4.0):
            return False

        p = self.player
        with self._lock:
            self._active_path = _norm_path(file_path)
            self._active_video_id = video_id
            self._meta_w = int(video_w or 0)
            self._meta_h = int(video_h or 0)
            self._state.update({
                "time_pos": float(start_time or 0.0),
                "duration": 0.0,
                "paused": bool(paused),
                "eof": False,
                "width": int(video_w or 0),
                "height": int(video_h or 0),
                "ready": False,
            })

            if bounds and bounds.get("w") and bounds.get("h"):
                self.set_bounds(bounds["x"], bounds["y"], bounds["w"], bounds["h"], visible=True)
            else:
                self.set_visible(True)

            try:
                p.speed = max(0.25, min(4.0, float(speed or 1.0)))
                p.volume = max(0.0, min(100.0, float(volume if volume is not None else 0.9) * 100.0))
                p.mute = bool(muted)
                p.loop_file = "inf" if loop else "no"
                p.pause = bool(paused)
                p.start = f"+{float(start_time):.3f}" if start_time and float(start_time) > 0.05 else "none"
                p.af = build_denoise_af(denoise_mode)
                self._state["denoise_mode"] = (denoise_mode or "off").strip().lower()
                p.ab_loop_a = "no"
                p.ab_loop_b = "no"
                col = color or {}
                self.apply_color(
                    brightness=int(col.get("brightness", 0) or 0),
                    contrast=int(col.get("contrast", 0) or 0),
                    saturation=int(col.get("saturation", 0) or 0),
                )
                self.apply_sub_style(scale=sub_scale, pos=sub_pos)
                self.apply_viewport(
                    rotation=rotation,
                    stretch=stretch,
                    fit_mode=fit_mode,
                    video_scale=video_scale,
                    video_w=video_w,
                    video_h=video_h,
                )
                p.play(file_path)
                return True
            except Exception:
                return False

    def control(self, action: str, data: Dict[str, Any]) -> Dict[str, Any]:
        if action == "stop":
            if self.player is not None:
                try:
                    self.player.command("stop")
                except Exception:
                    pass
            self._active_path = ""
            self._active_video_id = ""
            self.set_visible(False)
            return {"ok": True}

        if action == "bounds":
            self.set_bounds(
                data.get("x", 0),
                data.get("y", 0),
                data.get("w", 1),
                data.get("h", 1),
                visible=data.get("visible"),
            )
            return {"ok": True}

        if not self.ensure_ready(timeout=2.0):
            return {"ok": False, "error": "mpv not ready"}

        p = self.player
        with self._lock:
            try:
                if action == "play":
                    if self._state.get("eof"):
                        p.seek(0, reference="absolute", precision="exact")
                    p.pause = False
                elif action == "pause":
                    p.pause = True
                elif action == "toggle":
                    if self._state.get("eof"):
                        p.seek(0, reference="absolute", precision="exact")
                        p.pause = False
                    else:
                        p.pause = not bool(p.pause)
                elif action == "seek":
                    sec = max(0.0, float(data.get("time", 0.0)))
                    exact = bool(data.get("exact", True))
                    p.seek(sec, reference="absolute", precision="exact" if exact else "keyframes")
                    self._state["time_pos"] = sec
                    self._state["eof"] = False
                elif action == "seek_rel":
                    delta = float(data.get("delta", 0.0))
                    p.seek(delta, reference="relative", precision="keyframes")
                elif action == "speed":
                    p.speed = max(0.25, min(4.0, float(data.get("speed", 1.0))))
                elif action == "volume":
                    p.volume = max(0.0, min(100.0, float(data.get("volume", 0.9)) * 100.0))
                elif action == "mute":
                    p.mute = bool(data.get("muted", False))
                elif action == "loop":
                    p.loop_file = "inf" if data.get("loop") else "no"
                elif action == "denoise":
                    dmode = str(data.get("mode", "off") or "off").strip().lower()
                    p.af = build_denoise_af(dmode)
                    self._state["denoise_mode"] = dmode
                elif action == "color":
                    self.apply_color(
                        brightness=int(data.get("brightness", 0) or 0),
                        contrast=int(data.get("contrast", 0) or 0),
                        saturation=int(data.get("saturation", 0) or 0),
                    )
                elif action == "set_audio_track":
                    aid = data.get("aid")
                    p.aid = "no" if aid in (None, "", "no", False) else int(aid)
                elif action == "set_sub_track":
                    sid = data.get("sid")
                    p.sid = "no" if sid in (None, "", "no", False) else int(sid)
                elif action == "sub_style":
                    self.apply_sub_style(
                        scale=float(data.get("scale", 1.0) or 1.0),
                        pos=int(data.get("pos", 100) if data.get("pos") is not None else 100),
                    )
                elif action == "ab_loop":
                    a_val = data.get("a")
                    b_val = data.get("b")
                    p.ab_loop_a = float(a_val) if a_val is not None else "no"
                    p.ab_loop_b = float(b_val) if b_val is not None else "no"
                elif action == "viewport":
                    self.apply_viewport(
                        rotation=int(data.get("rotation", 0)),
                        stretch=data.get("stretch"),
                        fit_mode=str(data.get("fit_mode", "contain")),
                        video_scale=float(data.get("video_scale", 1.0)),
                        video_w=int(data.get("video_w", 0) or 0),
                        video_h=int(data.get("video_h", 0) or 0),
                    )
                return {"ok": True, "state": dict(self._state)}
            except Exception as exc:
                return {"ok": False, "error": str(exc)}

    def release_if_path(self, file_path: str) -> Optional[Dict[str, Any]]:
        norm = _norm_path(file_path)
        if not norm or self._active_path != norm or self.player is None:
            return None
        with self._lock:
            snap = {
                "pos": float(self._state.get("time_pos") or 0.0),
                "paused": bool(self._state.get("paused")),
            }
            try:
                self.player.command("stop")
            except Exception:
                pass
            self._active_path = ""
            self._active_video_id = ""
            return snap

    def load_subtitle(self, sub_path: str) -> bool:
        if not self.ensure_ready(timeout=1.5) or self.player is None:
            return False
        with self._lock:
            try:
                self.player.sub_add(sub_path)
                return True
            except Exception:
                return False

    def get_diagnostics(self) -> Dict[str, Any]:
        info = {
            "available": is_mpv_available(),
            "attached": self.player is not None,
            "version": "",
            "hwdec": "",
        }
        if self.player is not None:
            try:
                info["version"] = str(getattr(self.player, "mpv_version", "") or "")
            except Exception:
                pass
            try:
                info["hwdec"] = str(getattr(self.player, "hwdec_current", "") or "")
            except Exception:
                pass
        return info

    def get_snapshot(self) -> Dict[str, Any]:
        return dict(self._state)

    def terminate(self) -> None:
        self._terminated = True
        p = self.player
        self.player = None
        self._active_path = ""
        if p is not None:
            try:
                p.terminate()
            except Exception:
                pass


class MpvRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hosts: Dict[str, MpvHostInstance] = {}
        self._desktop_mode = False

    def enable_desktop_mode(self) -> None:
        self._desktop_mode = True

    def is_active_backend(self) -> bool:
        return bool(self._desktop_mode and IS_WINDOWS and is_mpv_available())

    def register_window(self, key: str, window, initial_visible: bool = False) -> MpvHostInstance:
        with self._lock:
            inst = MpvHostInstance(key, window, initial_visible=initial_visible)
            self._hosts[key] = inst
            return inst

    def get_host(self, key: str) -> Optional[MpvHostInstance]:
        with self._lock:
            return self._hosts.get(key)

    def remove_host(self, key: str) -> None:
        with self._lock:
            inst = self._hosts.pop(key, None)
        if inst is not None:
            inst.terminate()

    def release_path(self, file_path: str) -> None:
        with self._lock:
            hosts = list(self._hosts.values())
        for h in hosts:
            h.release_if_path(file_path)

    def terminate_all(self) -> None:
        with self._lock:
            hosts = list(self._hosts.values())
            self._hosts.clear()
        for h in hosts:
            h.terminate()


mpv_registry = MpvRegistry()
atexit.register(mpv_registry.terminate_all)
