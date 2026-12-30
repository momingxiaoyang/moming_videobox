"""
Desktop Window Host Helpers (Windows Win32/WinForms Dark Frameless Chrome + macOS Dark Appearance).
"""

from __future__ import annotations

import ctypes
import os
import threading
from pathlib import Path
from typing import Any, Dict, Optional

from config import BASE_DIR, IS_MACOS, IS_WINDOWS


class _WinPoint(ctypes.Structure):
    _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]


def _is_primary_mouse_down(user32) -> bool:
    try:
        swapped = bool(user32.GetSystemMetrics(23))  # SM_SWAPBUTTON
        vk = 0x02 if swapped else 0x01  # VK_RBUTTON : VK_LBUTTON
        return bool(user32.GetAsyncKeyState(vk) & 0x8000)
    except Exception:
        return True


def _cursor_lparam(user32) -> int:
    pt = _WinPoint()
    if user32.GetCursorPos(ctypes.byref(pt)):
        return ((pt.y & 0xFFFF) << 16) | (pt.x & 0xFFFF)
    return 0

_HT_RESIZE_MAP = {
    "w": 10,   # HTLEFT
    "e": 11,   # HTRIGHT
    "n": 12,   # HTTOP
    "nw": 13,  # HTTOPLEFT
    "ne": 14,  # HTTOPRIGHT
    "s": 15,   # HTBOTTOM
    "sw": 16,  # HTBOTTOMLEFT
    "se": 17,  # HTBOTTOMRIGHT
}


def set_windows_app_id() -> None:
    if not IS_WINDOWS:
        return
    try:
        import ctypes
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("VideoBox.Desktop.Player.v4")
    except Exception:
        pass


def safe_eval_js(win_obj, script: str) -> None:
    if win_obj is None:
        return
    try:
        win_obj.evaluate_js(script)
    except Exception:
        pass


def apply_window_icon(win_obj) -> None:
    if not IS_WINDOWS or win_obj is None:
        return
    ico_path = BASE_DIR / "static" / "videobox.ico"
    if not ico_path.is_file():
        return
    try:
        import ctypes
        import webview.platforms.winforms as wf
        from System import Action
        from System.Drawing import Icon

        form = wf.BrowserView.instances.get(win_obj.uid)
        if form is None:
            return

        def _set():
            try:
                ico = Icon(str(ico_path))
                form.ShowIcon = True
                form.ShowInTaskbar = True
                form.Icon = ico
                hwnd = int(form.Handle.ToInt64())
                big_h = ctypes.windll.user32.LoadImageW(None, str(ico_path), 1, 48, 48, 0x0010)
                small_h = ctypes.windll.user32.LoadImageW(None, str(ico_path), 1, 16, 16, 0x0010)
                if big_h:
                    ctypes.windll.user32.SendMessageW(hwnd, 0x0080, 1, big_h)
                if small_h:
                    ctypes.windll.user32.SendMessageW(hwnd, 0x0080, 0, small_h)
            except Exception:
                pass

        if form.InvokeRequired:
            form.Invoke(Action(_set))
        else:
            _set()
    except Exception:
        pass


def apply_macos_dark_chrome(win_obj) -> None:
    """Apply Dark Aqua appearance on macOS desktop windows when PyObjC/AppKit is present."""
    if not IS_MACOS or win_obj is None:
        return
    try:
        import AppKit  # type: ignore

        app_inst = AppKit.NSApplication.sharedApplication()
        dark = AppKit.NSAppearance.appearanceNamed_(AppKit.NSAppearanceNameDarkAqua)
        if dark is not None:
            app_inst.setAppearance_(dark)
            for ns_win in app_inst.windows():
                try:
                    ns_win.setAppearance_(dark)
                    ns_win.setTitlebarAppearsTransparent_(True)
                except Exception:
                    pass
    except Exception:
        pass


def apply_frameless_chrome(win_obj, is_main: bool = True) -> None:
    """Apply dark DWM attributes, rounded corners, taskbar styles, and taskbar-safe maximize bounds."""
    if IS_MACOS:
        apply_macos_dark_chrome(win_obj)
        return
    if not IS_WINDOWS or win_obj is None:
        return
    try:
        import ctypes
        import webview.platforms.winforms as wf
        import System.Windows.Forms as WinForms
        from System import Action
        from System.Drawing import Color, Rectangle

        form = wf.BrowserView.instances.get(win_obj.uid)
        if form is None:
            return

        dwmapi = ctypes.windll.dwmapi
        user32 = ctypes.windll.user32

        def _apply():
            try:
                form.BackColor = Color.FromArgb(11, 13, 20)
                hwnd = int(form.Handle.ToInt64())

                dark = ctypes.c_int(1)
                for attr in (20, 19):
                    dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), ctypes.c_uint(attr), ctypes.byref(dark), 4)

                corner = ctypes.c_int(2)  # DWMWCP_ROUND (Win11)
                dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), ctypes.c_uint(33), ctypes.byref(corner), 4)
                border_col = ctypes.c_int(0x003B2824)
                dwmapi.DwmSetWindowAttribute(ctypes.c_void_p(hwnd), ctypes.c_uint(34), ctypes.byref(border_col), 4)

                style = user32.GetWindowLongW(hwnd, -16)  # GWL_STYLE
                user32.SetWindowLongW(hwnd, -16, style | 0x00030000 | 0x00080000)

                if not bool(getattr(form, "is_fullscreen", False)):
                    wa = WinForms.Screen.FromControl(form).WorkingArea
                    form.MaximizedBounds = Rectangle(0, 0, wa.Width, wa.Height)

                if not getattr(form, "_vb_chrome_bound", False):
                    form._vb_chrome_bound = True

                    def _sync_chrome_state():
                        try:
                            is_fs = bool(getattr(form, "is_fullscreen", False))
                            is_max = (form.WindowState == WinForms.FormWindowState.Maximized) and not is_fs
                            js = f"window.__vbSetWinChromeState && window.__vbSetWinChromeState({str(is_max).lower()}, {str(is_fs).lower()})"
                            threading.Thread(target=lambda: safe_eval_js(win_obj, js), daemon=True).start()
                        except Exception:
                            pass

                    def _on_win_resize(_s, _e):
                        try:
                            if getattr(form, "_vb_in_fs_toggle", False):
                                return
                            is_fs = bool(getattr(form, "is_fullscreen", False))
                            if not is_fs:
                                wa_cur = WinForms.Screen.FromControl(form).WorkingArea
                                target_rect = Rectangle(0, 0, wa_cur.Width, wa_cur.Height)
                                if form.MaximizedBounds != target_rect:
                                    form.MaximizedBounds = target_rect
                            _sync_chrome_state()
                            # Re-verify after WinForms toggle_fullscreen completes its property flip
                            def _late_sync():
                                try:
                                    if getattr(form, "_vb_in_fs_toggle", False):
                                        return
                                    if form.InvokeRequired:
                                        form.Invoke(Action(_sync_chrome_state))
                                    else:
                                        _sync_chrome_state()
                                except Exception:
                                    pass
                            threading.Timer(0.14, _late_sync).start()
                        except Exception:
                            pass

                    form.Resize += _on_win_resize
            except Exception:
                pass

        if form.InvokeRequired:
            form.Invoke(Action(_apply))
        else:
            _apply()
    except Exception:
        pass


def focus_main_window(win_obj) -> None:
    if win_obj is None:
        return
    try:
        win_obj.restore()
    except Exception:
        pass
    try:
        win_obj.show()
    except Exception:
        pass
    if IS_WINDOWS:
        try:
            import ctypes
            import webview.platforms.winforms as wf
            form = wf.BrowserView.instances.get(win_obj.uid)
            if form is not None:
                from System import Action

                def _bring_front():
                    try:
                        hwnd = int(form.Handle.ToInt64())
                        user32 = ctypes.windll.user32
                        if user32.IsIconic(hwnd):
                            user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                        else:
                            user32.ShowWindow(hwnd, 5)  # SW_SHOW
                        form.Activate()
                        user32.SetForegroundWindow(hwnd)
                    except Exception:
                        pass

                form.Invoke(Action(_bring_front))
        except Exception:
            pass


def perform_window_action(target_win, action: str, edge: str = "") -> Dict[str, Any]:
    if target_win is None or not IS_WINDOWS:
        return {"ok": False, "code": 400}
    try:
        import ctypes
        import webview.platforms.winforms as wf
        import System.Windows.Forms as WinForms
        from System import Action
        from System.Drawing import Rectangle

        form = wf.BrowserView.instances.get(target_win.uid)
        if form is None:
            return {"ok": False, "code": 404}

        result: Dict[str, Any] = {"ok": True}

        def _exec():
            try:
                user32 = ctypes.windll.user32
                hwnd = int(form.Handle.ToInt64())
                if action == "minimize":
                    form.WindowState = WinForms.FormWindowState.Minimized
                elif action == "toggle_maximize":
                    wa = WinForms.Screen.FromControl(form).WorkingArea
                    form.MaximizedBounds = Rectangle(0, 0, wa.Width, wa.Height)
                    if form.WindowState == WinForms.FormWindowState.Maximized:
                        form.WindowState = WinForms.FormWindowState.Normal
                        result["maximized"] = False
                    else:
                        form.WindowState = WinForms.FormWindowState.Maximized
                        result["maximized"] = True
                elif action == "close":
                    form.Close()
                elif action == "drag":
                    if form.WindowState == WinForms.FormWindowState.Normal and _is_primary_mouse_down(user32):
                        user32.ReleaseCapture()
                        user32.PostMessageW(hwnd, 0x00A1, 2, _cursor_lparam(user32))
                    else:
                        result["ignored"] = True
                elif action == "resize":
                    ht = _HT_RESIZE_MAP.get((edge or "").strip().lower())
                    if ht and form.WindowState == WinForms.FormWindowState.Normal and _is_primary_mouse_down(user32):
                        user32.ReleaseCapture()
                        user32.PostMessageW(hwnd, 0x00A1, ht, _cursor_lparam(user32))
                    else:
                        result["ignored"] = True
            except Exception:
                pass

        form.Invoke(Action(_exec))
        return result
    except Exception:
        return {"ok": False, "code": 500}


def toggle_window_fullscreen(target_win, mode: str = "toggle") -> Dict[str, Any]:
    """Toggle/enter/exit WinForms fullscreen without leaving stale JS fullscreen state."""
    if target_win is None:
        return {"ok": False, "handled": "browser"}
    mode_norm = (mode or "toggle").strip().lower()
    if not IS_WINDOWS:
        try:
            target_win.toggle_fullscreen()
            return {"ok": True, "handled": "native"}
        except Exception:
            return {"ok": False, "handled": "browser"}
    try:
        import webview.platforms.winforms as wf
        import System.Windows.Forms as WinForms
        from System import Action
        from System.Drawing import Rectangle

        form = wf.BrowserView.instances.get(target_win.uid)
        if form is None:
            target_win.toggle_fullscreen()
            return {"ok": True, "handled": "native"}

        state: Dict[str, Any] = {"toggled": False, "is_fullscreen": False, "is_maximized": False}

        def _pre():
            try:
                cur_fs = bool(getattr(form, "is_fullscreen", False))
                should_toggle = (
                    mode_norm == "toggle"
                    or (mode_norm == "enter" and not cur_fs)
                    or (mode_norm == "exit" and cur_fs)
                )
                state["toggled"] = should_toggle
                if should_toggle:
                    form._vb_in_fs_toggle = True
                    if not cur_fs:
                        form.MaximizedBounds = Rectangle.Empty
                else:
                    state["is_fullscreen"] = cur_fs
                    state["is_maximized"] = (form.WindowState == WinForms.FormWindowState.Maximized) and not cur_fs
            except Exception:
                pass

        if form.InvokeRequired:
            form.Invoke(Action(_pre))
        else:
            _pre()

        if state["toggled"]:
            try:
                target_win.toggle_fullscreen()
            finally:
                def _post():
                    try:
                        form._vb_in_fs_toggle = False
                        is_fs = bool(getattr(form, "is_fullscreen", False))
                        is_max = (form.WindowState == WinForms.FormWindowState.Maximized) and not is_fs
                        if not is_fs:
                            wa = WinForms.Screen.FromControl(form).WorkingArea
                            form.MaximizedBounds = Rectangle(0, 0, wa.Width, wa.Height)
                        state["is_fullscreen"] = is_fs
                        state["is_maximized"] = is_max
                    except Exception:
                        pass

                if form.InvokeRequired:
                    form.Invoke(Action(_post))
                else:
                    _post()

        js = f"window.__vbSetWinChromeState && window.__vbSetWinChromeState({str(state['is_maximized']).lower()}, {str(state['is_fullscreen']).lower()})"
        threading.Thread(target=lambda: safe_eval_js(target_win, js), daemon=True).start()
        return {
            "ok": True,
            "handled": "native",
            "is_fullscreen": state["is_fullscreen"],
            "is_maximized": state["is_maximized"],
        }
    except Exception:
        try:
            target_win.toggle_fullscreen()
            return {"ok": True, "handled": "native"}
        except Exception:
            return {"ok": False, "handled": "browser"}


_EXPLORER_SORT_COL_MAP = {
    "system.itemnamedisplay": ("name", "mtime"),
    "system.filename": ("name", "mtime"),
    "system.datemodified": ("time", "mtime"),
    "system.itemdate": ("time", "mtime"),
    "system.datecreated": ("time", "ctime"),
    "system.size": ("size", "mtime"),
    "system.media.duration": ("duration", "mtime"),
}


def parse_explorer_sort_columns(raw_sort: str) -> Optional[Dict[str, str]]:
    """Parse Windows Explorer IShellFolderViewDual3.SortColumns string into VideoBox sort params."""
    text = (raw_sort or "").strip()
    if not text:
        return None
    if text.lower().startswith("prop:"):
        text = text[5:]
    first_col = text.split(";", 1)[0].strip()
    if not first_col:
        return None
    order = "asc"
    if first_col.startswith("-"):
        order = "desc"
        first_col = first_col[1:].strip()
    elif first_col.startswith("+"):
        first_col = first_col[1:].strip()
    mapped = _EXPLORER_SORT_COL_MAP.get(first_col.lower())
    if not mapped:
        return None
    sort_by, time_field = mapped
    return {
        "sort_by": sort_by,
        "sort_order": order,
        "time_field": time_field,
        "raw_column": first_col,
        "source": "explorer",
    }


def detect_explorer_folder_sort(dir_path: str) -> Optional[Dict[str, str]]:
    """Read live Windows Explorer sort column & direction for an open folder matching dir_path."""
    if not IS_WINDOWS or not dir_path:
        return None
    try:
        from pathlib import Path
        import ctypes
        import clr
        import System

        clr.AddReference("Microsoft.VisualBasic")
        from Microsoft.VisualBasic import CallType, Interaction

        norm_targets = {os.path.normcase(os.path.abspath(dir_path))}
        try:
            norm_targets.add(os.path.normcase(str(Path(dir_path).resolve())))
        except Exception:
            pass

        fg_hwnd = 0
        fg_root = 0
        try:
            user32 = ctypes.windll.user32
            fg_hwnd = int(user32.GetForegroundWindow() or 0)
            if fg_hwnd:
                fg_root = int(user32.GetAncestor(fg_hwnd, 2) or 0)
        except Exception:
            pass

        sh_type = System.Type.GetTypeFromProgID("Shell.Application")
        if sh_type is None:
            return None
        sh = System.Activator.CreateInstance(sh_type)
        wins = Interaction.CallByName(sh, "Windows", CallType.Method)
        cnt = int(Interaction.CallByName(wins, "Count", CallType.Get))

        best_match: Optional[Dict[str, str]] = None
        for i in range(cnt):
            try:
                w = Interaction.CallByName(wins, "Item", CallType.Method, System.Int32(i))
                doc = Interaction.CallByName(w, "Document", CallType.Get)
                if doc is None:
                    continue
                folder = Interaction.CallByName(doc, "Folder", CallType.Get)
                self_item = Interaction.CallByName(folder, "Self", CallType.Get)
                fpath = str(Interaction.CallByName(self_item, "Path", CallType.Get) or "")
                if not fpath:
                    continue
                cand_norms = {os.path.normcase(os.path.abspath(fpath))}
                try:
                    cand_norms.add(os.path.normcase(str(Path(fpath).resolve())))
                except Exception:
                    pass
                if not (norm_targets & cand_norms):
                    continue
                raw_sort = str(Interaction.CallByName(doc, "SortColumns", CallType.Get) or "")
                parsed = parse_explorer_sort_columns(raw_sort)
                if not parsed:
                    continue
                hwnd = int(Interaction.CallByName(w, "HWND", CallType.Get) or 0)
                if hwnd and (hwnd == fg_hwnd or hwnd == fg_root):
                    return parsed
                best_match = parsed
            except Exception:
                continue
        return best_match
    except Exception:
        return None
