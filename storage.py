import hashlib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from config import (
    BASE_DIR,
    BOX_CACHE_DIR,
    DATA_DIR,
    LIBRARY_FILE,
    PORTABLE_ROOT,
    THUMBS_DIR,
    VIDEO_EXTENSIONS,
    is_direct_play,
)

META_CACHE_FILE = DATA_DIR / "meta_cache.json"
BOX_SUMMARIES_FILE = BOX_CACHE_DIR / "_summaries.json"

_NATURAL_SPLIT_RE = re.compile(r"(\d+)")
_WIN_ABS_RE = re.compile(r"^(?:[A-Za-z]:[/\\]|\\\\)")


def _is_windows_abs(path_str: str) -> bool:
    return bool(_WIN_ABS_RE.match((path_str or "").strip()))


def resolve_portable_path(stored_path: str) -> str:
    """Resolve a stored relative (POSIX) or absolute path against BASE_DIR on the current OS."""
    raw = (stored_path or "").strip()
    if not raw:
        return ""
    if not os.path.isabs(raw) and not _is_windows_abs(raw):
        joined = BASE_DIR / raw.replace("\\", "/")
        try:
            return str(joined.resolve())
        except OSError:
            return os.path.abspath(os.path.normpath(str(joined)))
    try:
        return str(Path(raw).resolve())
    except OSError:
        return os.path.abspath(os.path.normpath(raw))


def is_within_portable_root(path_str: str) -> bool:
    """Return True if path resolves inside PORTABLE_ROOT (BASE_DIR.parent)."""
    abs_path = resolve_portable_path(path_str)
    if not abs_path:
        return False
    try:
        root_abs = str(PORTABLE_ROOT.resolve())
        rel = os.path.relpath(abs_path, root_abs)
        return rel == "." or (not rel.startswith("..") and not os.path.isabs(rel) and not _is_windows_abs(rel))
    except Exception:
        return False


def to_portable_path(path_str: str) -> str:
    """Convert paths inside PORTABLE_ROOT to POSIX relative paths (relative to BASE_DIR)."""
    abs_path = resolve_portable_path(path_str)
    if not abs_path:
        return ""
    if is_within_portable_root(abs_path):
        rel = os.path.relpath(abs_path, str(BASE_DIR.resolve()))
        return rel.replace("\\", "/")
    return abs_path


def normalize_path(path_str: str) -> str:
    return os.path.normcase(resolve_portable_path(path_str))


def _portable_identity_key(path_str: str) -> str:
    abs_path = resolve_portable_path(path_str)
    if is_within_portable_root(abs_path):
        rel = os.path.relpath(abs_path, str(BASE_DIR.resolve())).replace("\\", "/")
        return f"portable:{rel.lower()}"
    return normalize_path(abs_path)


def _meta_cache_key(path_str: str) -> str:
    abs_path = resolve_portable_path(path_str)
    if is_within_portable_root(abs_path):
        return os.path.relpath(abs_path, str(BASE_DIR.resolve())).replace("\\", "/").lower()
    return normalize_path(abs_path)


def make_video_id(path_str: str) -> str:
    return hashlib.sha1(_portable_identity_key(path_str).encode("utf-8")).hexdigest()[:16]


def legacy_abs_video_id(abs_path_str: str) -> str:
    """Compute legacy OS-absolute-path video ID used prior to portable migration."""
    norm = os.path.normcase(os.path.abspath(os.path.normpath(abs_path_str.strip())))
    return hashlib.sha1(norm.encode("utf-8")).hexdigest()[:16]


def natural_sort_key(text: str):
    parts = _NATURAL_SPLIT_RE.split(text)
    return [int(p) if p.isdigit() else p.lower() for p in parts]


def _atomic_write_json(target: Path, payload: Any) -> None:
    tmp = target.with_suffix(target.suffix + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    os.replace(tmp, target)


def _read_json(target: Path, default: Any) -> Any:
    if not target.exists():
        return default
    try:
        with open(target, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


DEFAULT_PREFS = {
    "speed": 1.0,
    "long_press_speed": 2.0,  # 2.0 | 3.0 when holding ArrowRight
    "sort_by": "name",
    "sort_order": "asc",
    "play_mode": "sequence",  # sequence | loop | pause
    "volume": 0.9,
    "muted": False,
    "cover_mode": False,
    "hover_sound": False,     # whether hover preview plays audio (default muted)
    "fit_mode": "contain",    # contain | cover | fill | original
    "video_scale": 1.0,       # 0.5 ~ 2.0
    "rename_mode": "disk",    # disk | app
    "add_include_subfolders": True,
    "drawer_open": False,
    "auto_hide_hud": True,
    "auto_hide_delay": 2.5,   # 2.0 | 3.0 | 5.0 seconds
    "resume_playback": False,
    "resume_mode": "watch",        # "watch" (actual watched duration, default) | "position" (timeline pos)
    "resume_threshold_sec": 30,    # seconds required before saving resume position
    "seek_preview": True,
    "tray_resident": False,
    "denoise_mode": "off",    # off | mild | ai
    "sub_scale": 1.0,         # 0.5 ~ 2.0
    "sub_pos": 100,           # 60 ~ 100 (%)
    "remote_access_enabled": False,
    "remote_port": 18766,
    "remote_pin": "",
    "remote_secret": "",
    "remote_allow_interact": True,
    "remote_allow_manage": True,
    "remote_allow_file_write": False,
}


class LibraryStore:
    """Thread-safe persistent store for video storage boxes, preferences, and video metadata cache."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._data = _read_json(
            LIBRARY_FILE,
            {
                "boxes": [],
                "preferences": dict(DEFAULT_PREFS),
                "video_rotations": {},
                "video_stretches": {},
                "video_colors": {},
                "playback_positions": {},
                "video_watch_stats": {},
                "recent_history": [],
                "video_aliases": {},
                "favorites": [],
                "video_likes": {},
                "video_comments": {},
                "user_profile": {"name": "我", "avatar": "😎"},
            },
        )
        if "boxes" not in self._data or not isinstance(self._data["boxes"], list):
            self._data["boxes"] = []
        for dict_key in ("video_rotations", "video_stretches", "video_colors", "playback_positions", "video_watch_stats", "video_aliases", "video_likes", "video_comments"):
            if dict_key not in self._data or not isinstance(self._data[dict_key], dict):
                self._data[dict_key] = {}
        if "recent_history" not in self._data or not isinstance(self._data["recent_history"], list):
            self._data["recent_history"] = []
        if "favorites" not in self._data or not isinstance(self._data["favorites"], list):
            self._data["favorites"] = []
        else:
            # Deduplicate favorites while preserving order
            seen_favs = set()
            deduped = []
            for fid in self._data["favorites"]:
                if isinstance(fid, str) and fid not in seen_favs:
                    seen_favs.add(fid)
                    deduped.append(fid)
            self._data["favorites"] = deduped
        if "user_profile" not in self._data or not isinstance(self._data["user_profile"], dict):
            self._data["user_profile"] = {"name": "我", "avatar": "😎"}
        else:
            self._data["user_profile"].setdefault("name", "我")
            self._data["user_profile"].setdefault("avatar", "😎")
        prefs = dict(DEFAULT_PREFS)
        prefs.update(self._data.get("preferences") or {})
        self._data["preferences"] = prefs

        self._meta_cache: Optional[Dict[str, Dict[str, Any]]] = None
        self._summaries: Dict[str, Dict[str, Any]] = _read_json(BOX_SUMMARIES_FILE, {})
        if not isinstance(self._summaries, dict):
            self._summaries = {}
        self._raw_box_caches: Dict[str, Dict[str, Any]] = {}
        self._video_index: Dict[str, str] = {}  # video_id -> absolute path

    def _ensure_meta_cache(self) -> Dict[str, Dict[str, Any]]:
        with self._lock:
            if self._meta_cache is None:
                loaded = _read_json(META_CACHE_FILE, {})
                self._meta_cache = loaded if isinstance(loaded, dict) else {}
            return self._meta_cache

    def _save_summaries(self) -> None:
        try:
            _atomic_write_json(BOX_SUMMARIES_FILE, self._summaries)
        except Exception:
            pass

    def _save_library(self) -> None:
        _atomic_write_json(LIBRARY_FILE, self._data)

    def _save_meta_cache(self) -> None:
        _atomic_write_json(META_CACHE_FILE, self._ensure_meta_cache())

    def get_preferences(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._data["preferences"])

    def update_preferences(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            prefs = self._data["preferences"]
            for key in DEFAULT_PREFS:
                if key in patch:
                    prefs[key] = patch[key]
            self._save_library()
            return dict(prefs)

    def get_all_video_rotations(self) -> Dict[str, int]:
        with self._lock:
            return dict(self._data["video_rotations"])

    def get_video_rotation(self, video_id: str) -> int:
        with self._lock:
            return int(self._data["video_rotations"].get(video_id, 0))

    def set_video_rotation(self, video_id: str, rotation: int) -> int:
        rot = int(rotation) % 360
        if rot not in (0, 90, 180, 270):
            rot = (round(rot / 90) * 90) % 360
        with self._lock:
            rotations = self._data["video_rotations"]
            if rot == 0:
                rotations.pop(video_id, None)
            else:
                rotations[video_id] = rot
            self._save_library()
            return rot

    def get_all_video_stretches(self) -> Dict[str, Dict[str, float]]:
        with self._lock:
            out: Dict[str, Dict[str, float]] = {}
            for vid, val in (self._data.get("video_stretches") or {}).items():
                if isinstance(val, dict):
                    out[vid] = {
                        "x": round(max(0.4, min(2.5, float(val.get("x", 1.0)))), 2),
                        "y": round(max(0.4, min(2.5, float(val.get("y", 1.0)))), 2),
                    }
            return out

    def get_video_stretch(self, video_id: str) -> Dict[str, float]:
        with self._lock:
            val = (self._data.get("video_stretches") or {}).get(video_id)
            if isinstance(val, dict):
                return {
                    "x": round(max(0.4, min(2.5, float(val.get("x", 1.0)))), 2),
                    "y": round(max(0.4, min(2.5, float(val.get("y", 1.0)))), 2),
                }
            return {"x": 1.0, "y": 1.0}

    def set_video_stretch(self, video_id: str, x: float = 1.0, y: float = 1.0) -> Dict[str, float]:
        sx = round(max(0.4, min(2.5, float(x))), 2)
        sy = round(max(0.4, min(2.5, float(y))), 2)
        with self._lock:
            stretches = self._data.setdefault("video_stretches", {})
            if abs(sx - 1.0) < 0.005 and abs(sy - 1.0) < 0.005:
                stretches.pop(video_id, None)
                res = {"x": 1.0, "y": 1.0}
            else:
                res = {"x": sx, "y": sy}
                stretches[video_id] = dict(res)
            self._save_library()
            return res

    def get_all_video_colors(self) -> Dict[str, Dict[str, int]]:
        with self._lock:
            out: Dict[str, Dict[str, int]] = {}
            for vid, val in (self._data.get("video_colors") or {}).items():
                if isinstance(val, dict):
                    out[vid] = {
                        "brightness": max(-50, min(50, int(val.get("brightness", 0) or 0))),
                        "contrast": max(-50, min(50, int(val.get("contrast", 0) or 0))),
                        "saturation": max(-50, min(50, int(val.get("saturation", 0) or 0))),
                    }
            return out

    def get_video_color(self, video_id: str) -> Dict[str, int]:
        with self._lock:
            val = (self._data.get("video_colors") or {}).get(video_id)
            if isinstance(val, dict):
                return {
                    "brightness": max(-50, min(50, int(val.get("brightness", 0) or 0))),
                    "contrast": max(-50, min(50, int(val.get("contrast", 0) or 0))),
                    "saturation": max(-50, min(50, int(val.get("saturation", 0) or 0))),
                }
            return {"brightness": 0, "contrast": 0, "saturation": 0}

    def set_video_color(
        self, video_id: str, brightness: int = 0, contrast: int = 0, saturation: int = 0
    ) -> Dict[str, int]:
        b = max(-50, min(50, int(brightness or 0)))
        c = max(-50, min(50, int(contrast or 0)))
        s = max(-50, min(50, int(saturation or 0)))
        with self._lock:
            colors = self._data.setdefault("video_colors", {})
            if b == 0 and c == 0 and s == 0:
                colors.pop(video_id, None)
                res = {"brightness": 0, "contrast": 0, "saturation": 0}
            else:
                res = {"brightness": b, "contrast": c, "saturation": s}
                colors[video_id] = dict(res)
            self._save_library()
            return res

    def get_all_playback_positions(self) -> Dict[str, Dict[str, Any]]:
        with self._lock:
            out: Dict[str, Dict[str, Any]] = {}
            for vid, val in (self._data.get("playback_positions") or {}).items():
                if isinstance(val, dict):
                    out[vid] = {
                        "pos": float(val.get("pos", 0.0) or 0.0),
                        "duration": float(val.get("duration", 0.0) or 0.0),
                        "updated_at": float(val.get("updated_at", 0.0) or 0.0),
                    }
            return out

    def get_playback_position(self, video_id: str) -> Dict[str, float]:
        with self._lock:
            val = (self._data.get("playback_positions") or {}).get(video_id)
            if isinstance(val, dict):
                return {
                    "pos": float(val.get("pos", 0.0) or 0.0),
                    "duration": float(val.get("duration", 0.0) or 0.0),
                    "updated_at": float(val.get("updated_at", 0.0) or 0.0),
                }
            return {"pos": 0.0, "duration": 0.0, "updated_at": 0.0}

    def set_playback_position(
        self,
        video_id: str,
        pos: float,
        duration: float = 0.0,
        ended: bool = False,
        record_recent: bool = True,
        watch_delta: float = 0.0,
        session_watch_sec: float = 0.0,
        count_play: bool = False,
    ) -> Dict[str, Any]:
        p = max(0.0, float(pos or 0.0))
        dur = max(0.0, float(duration or 0.0))
        clean_delta = max(0.0, min(60.0, float(watch_delta or 0.0)))
        sess_watch = max(0.0, float(session_watch_sec or 0.0))
        now = time.time()
        with self._lock:
            prefs = self._data.get("preferences") or {}
            save_enabled = bool(prefs.get("resume_playback", False))
            resume_mode = str(prefs.get("resume_mode") or "watch").strip().lower()
            if resume_mode not in ("watch", "position"):
                resume_mode = "watch"
            threshold_sec = max(1.0, float(prefs.get("resume_threshold_sec", 30) or 30))

            stats = self._data.setdefault("video_watch_stats", {})
            stat = stats.get(video_id)
            if not isinstance(stat, dict):
                stat = {"total_watch_sec": 0.0, "play_count": 0, "last_watched_at": 0.0}
                stats[video_id] = stat
            if clean_delta > 0.0:
                stat["total_watch_sec"] = round(float(stat.get("total_watch_sec", 0.0) or 0.0) + clean_delta, 2)
            if count_play or int(stat.get("play_count", 0) or 0) == 0:
                stat["play_count"] = int(stat.get("play_count", 0) or 0) + (1 if count_play or record_recent else 0)
            stat["last_watched_at"] = now
            file_path = self._video_index.get(video_id)
            if file_path and os.path.isfile(file_path):
                stat["path"] = to_portable_path(file_path)

            positions = self._data.setdefault("playback_positions", {})
            finished = ended or (dur > 15.0 and p >= dur * 0.95)
            qualifies = (p >= threshold_sec) if resume_mode == "position" else (sess_watch >= threshold_sec and p >= 3.0)

            changed_pos = False
            if not save_enabled:
                saved = {"pos": 0.0, "duration": round(dur, 2), "updated_at": now}
            elif finished:
                if video_id in positions:
                    positions.pop(video_id, None)
                    changed_pos = True
                saved = {"pos": 0.0, "duration": round(dur, 2), "updated_at": now}
            elif qualifies:
                saved = {"pos": round(p, 2), "duration": round(dur, 2), "updated_at": now}
                positions[video_id] = saved
                changed_pos = True
            else:
                existing = positions.get(video_id) if isinstance(positions.get(video_id), dict) else {}
                saved = {
                    "pos": float(existing.get("pos", 0.0) or 0.0),
                    "duration": round(dur, 2),
                    "updated_at": now,
                }

            if record_recent:
                self._upsert_recent_locked(video_id, saved["pos"], dur, now, total_watch_sec=stat["total_watch_sec"])
            if changed_pos or record_recent or clean_delta > 0.0 or count_play:
                self._save_library()
            return {
                **saved,
                "qualified": bool(save_enabled and qualifies and not finished),
                "total_watch_sec": float(stat.get("total_watch_sec", 0.0) or 0.0),
                "play_count": int(stat.get("play_count", 0) or 0),
            }

    def _upsert_recent_locked(
        self, video_id: str, pos: float, duration: float, played_at: float, total_watch_sec: float = 0.0
    ) -> None:
        file_path = self._video_index.get(video_id)
        if not file_path or not os.path.isfile(file_path):
            return
        hist = [h for h in (self._data.get("recent_history") or []) if isinstance(h, dict) and h.get("video_id") != video_id]
        portable_p = to_portable_path(file_path)
        entry = {
            "video_id": video_id,
            "path": portable_p,
            "name": self._data.get("video_aliases", {}).get(video_id) or os.path.splitext(os.path.basename(file_path))[0],
            "played_at": played_at,
            "pos": round(pos, 2),
            "duration": round(duration, 2),
            "total_watch_sec": round(float(total_watch_sec or 0.0), 2),
        }
        hist.insert(0, entry)
        self._data["recent_history"] = hist[:60]

    def list_recent_videos(self) -> List[Dict[str, Any]]:
        with self._lock:
            hist = list(self._data.get("recent_history") or [])
            positions = dict(self._data.get("playback_positions") or {})
            watch_stats = dict(self._data.get("video_watch_stats") or {})
        out: List[Dict[str, Any]] = []
        for h in hist:
            raw_path = h.get("path") or ""
            abs_path = resolve_portable_path(raw_path)
            if not abs_path or not os.path.isfile(abs_path):
                continue
            rec = self._build_external_video_record(abs_path, box_name="最近播放", box_id=None)
            if not rec:
                continue
            vid = rec["id"]
            pos_info = positions.get(vid) or {}
            wstat = watch_stats.get(vid) if isinstance(watch_stats.get(vid), dict) else {}
            rec["played_at"] = float(h.get("played_at") or rec["mtime"])
            rec["resume_pos"] = float(pos_info.get("pos", h.get("pos", 0.0)) or 0.0)
            rec["total_watch_sec"] = float(wstat.get("total_watch_sec", h.get("total_watch_sec", 0.0)) or 0.0)
            rec["play_count"] = int(wstat.get("play_count", 0) or 0)
            out.append(rec)
        return out

    def list_watch_leaderboard(self, limit: int = 100) -> List[Dict[str, Any]]:
        with self._lock:
            watch_stats = dict(self._data.get("video_watch_stats") or {})
            positions = dict(self._data.get("playback_positions") or {})
            hist = list(self._data.get("recent_history") or [])
        hist_paths = {h.get("video_id"): h.get("path") for h in hist if isinstance(h, dict)}
        ranked = sorted(
            [
                (vid, st)
                for vid, st in watch_stats.items()
                if isinstance(st, dict) and float(st.get("total_watch_sec", 0.0) or 0.0) > 0.0
            ],
            key=lambda kv: (-float(kv[1].get("total_watch_sec", 0.0) or 0.0), -float(kv[1].get("last_watched_at", 0.0) or 0.0)),
        )
        out: List[Dict[str, Any]] = []
        for vid, st in ranked[: max(1, int(limit or 100))]:
            raw_path = st.get("path") or hist_paths.get(vid) or ""
            abs_path = resolve_portable_path(raw_path) if raw_path else self._video_index.get(vid, "")
            if not abs_path or not os.path.isfile(abs_path):
                continue
            rec = self._build_external_video_record(abs_path, box_name="观看时长榜", box_id=None)
            if not rec:
                continue
            pos_info = positions.get(vid) or {}
            rec["played_at"] = float(st.get("last_watched_at") or rec["mtime"])
            rec["resume_pos"] = float(pos_info.get("pos", 0.0) or 0.0)
            rec["total_watch_sec"] = float(st.get("total_watch_sec", 0.0) or 0.0)
            rec["play_count"] = int(st.get("play_count", 0) or 0)
            out.append(rec)
        return out

    def clear_recent_videos(self) -> None:
        with self._lock:
            self._data["recent_history"] = []
            self._save_library()

    def get_user_profile(self) -> Dict[str, Any]:
        with self._lock:
            return dict(self._data["user_profile"])

    def update_user_profile(self, name: Optional[str] = None, avatar: Optional[str] = None) -> Dict[str, Any]:
        with self._lock:
            profile = self._data["user_profile"]
            if name is not None:
                clean = name.strip()
                if clean:
                    profile["name"] = clean[:24]
            if avatar is not None:
                clean_av = avatar.strip()
                if clean_av:
                    profile["avatar"] = clean_av[:16]
            self._save_library()
            return dict(profile)

    def get_social_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "favorites": list(self._data["favorites"]),
                "video_likes": dict(self._data["video_likes"]),
                "comment_counts": {k: len(v) for k, v in self._data["video_comments"].items() if v},
                "user_profile": dict(self._data["user_profile"]),
            }

    def toggle_favorite(self, video_id: str, favorite: Optional[bool] = None) -> Dict[str, Any]:
        with self._lock:
            favs = self._data["favorites"]
            exists = video_id in favs
            target = (not exists) if favorite is None else bool(favorite)
            if target and not exists:
                favs.insert(0, video_id)
                self._save_library()
            elif not target and exists:
                self._data["favorites"] = [fid for fid in favs if fid != video_id]
                self._save_library()
            return {
                "video_id": video_id,
                "is_favorite": target,
                "favorites_count": len(self._data["favorites"]),
            }

    def list_favorite_videos(self) -> List[Dict[str, Any]]:
        with self._lock:
            fav_ids = list(self._data["favorites"])
        if not fav_ids:
            return []

        fav_set = set(fav_ids)
        found_map: Dict[str, Dict[str, Any]] = {}
        for box in self.list_boxes():
            scan = self.get_box_scan(box["id"], refresh=False)
            for v in scan["videos"]:
                vid = v["id"]
                if vid in fav_set and vid not in found_map:
                    found_map[vid] = v

        return [found_map[fid] for fid in fav_ids if fid in found_map]

    def like_video(self, video_id: str, delta: int = 1) -> Dict[str, Any]:
        step = max(-100, min(int(delta), 100))
        with self._lock:
            likes = self._data["video_likes"]
            cur_val = int(likes.get(video_id, 0))
            new_val = max(0, cur_val + step)
            if new_val > 0:
                likes[video_id] = new_val
            else:
                likes.pop(video_id, None)
            if new_val != cur_val:
                self._save_library()
            return {"video_id": video_id, "likes": new_val}

    def get_comments(self, video_id: str) -> List[Dict[str, Any]]:
        with self._lock:
            return [dict(c) for c in self._data["video_comments"].get(video_id, [])]

    def add_comment(
        self,
        video_id: str,
        content: str,
        author: Optional[str] = None,
        avatar: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean = (content or "").strip()
        if not clean:
            raise ValueError("评论内容不能为空")
        with self._lock:
            profile = self._data["user_profile"]
            comment = {
                "id": f"cmt_{uuid.uuid4().hex[:10]}",
                "author": (author or "").strip() or profile.get("name", "我"),
                "avatar": (avatar or "").strip() or profile.get("avatar", "😎"),
                "created_at": time.time(),
                "content": clean,
            }
            comments = self._data["video_comments"].setdefault(video_id, [])
            comments.insert(0, comment)
            self._save_library()
            return {"comment": dict(comment), "comment_count": len(comments)}

    def delete_comment(self, video_id: str, comment_id: str) -> Dict[str, Any]:
        with self._lock:
            comments = self._data["video_comments"].get(video_id, [])
            new_list = [c for c in comments if c.get("id") != comment_id]
            if len(new_list) != len(comments):
                if new_list:
                    self._data["video_comments"][video_id] = new_list
                else:
                    self._data["video_comments"].pop(video_id, None)
                self._save_library()
            return {"video_id": video_id, "comment_count": len(new_list)}

    def _format_box(self, raw_box: Dict[str, Any]) -> Dict[str, Any]:
        stored = raw_box.get("path", "")
        resolved = resolve_portable_path(stored)
        portable = to_portable_path(resolved) if is_within_portable_root(resolved) else stored
        is_rel = bool(portable) and not os.path.isabs(portable) and not _is_windows_abs(portable)
        return {
            **raw_box,
            "path": resolved,
            "portable_path": portable,
            "is_relative": is_rel,
            "pinned": bool(raw_box.get("pinned", False)),
            "include_in_random": bool(raw_box.get("include_in_random", True)),
        }

    def list_boxes(self) -> List[Dict[str, Any]]:
        with self._lock:
            pinned = [self._format_box(b) for b in self._data["boxes"] if b.get("pinned")]
            unpinned = [self._format_box(b) for b in self._data["boxes"] if not b.get("pinned")]
            return pinned + unpinned

    def set_box_random(self, box_id: str, include: Optional[bool] = None) -> Optional[Dict[str, Any]]:
        with self._lock:
            for b in self._data["boxes"]:
                if b["id"] == box_id:
                    cur = bool(b.get("include_in_random", True))
                    b["include_in_random"] = (not cur) if include is None else bool(include)
                    self._save_library()
                    return self._format_box(b)
            return None

    def set_boxes_random_pool(self, included_ids: List[str]) -> List[Dict[str, Any]]:
        allowed = set(included_ids)
        with self._lock:
            for b in self._data["boxes"]:
                b["include_in_random"] = b["id"] in allowed
            self._save_library()
            return self.list_boxes()

    def get_random_pool_videos(self) -> Dict[str, Any]:
        boxes = self.list_boxes()
        included = [b for b in boxes if b.get("include_in_random", True)]
        videos: List[Dict[str, Any]] = []
        for box in included:
            scan = self.get_box_scan(box["id"], refresh=False)
            videos.extend(scan["videos"])
        return {
            "total_box_count": len(boxes),
            "included_box_count": len(included),
            "videos": videos,
        }

    def pin_box(self, box_id: str, pinned: Optional[bool] = None) -> Optional[Dict[str, Any]]:
        with self._lock:
            target = None
            others = []
            for b in self._data["boxes"]:
                if b["id"] == box_id:
                    target = b
                else:
                    others.append(b)
            if target is None:
                return None

            new_pinned = (not bool(target.get("pinned"))) if pinned is None else bool(pinned)
            target["pinned"] = new_pinned

            pinned_others = [b for b in others if b.get("pinned")]
            unpinned_others = [b for b in others if not b.get("pinned")]
            if new_pinned:
                self._data["boxes"] = [target] + pinned_others + unpinned_others
            else:
                self._data["boxes"] = pinned_others + [target] + unpinned_others
            self._save_library()
            return self._format_box(target)

    def reorder_boxes(self, ordered_ids: List[str]) -> List[Dict[str, Any]]:
        with self._lock:
            by_id = {b["id"]: b for b in self._data["boxes"]}
            seen = set()
            reordered: List[Dict[str, Any]] = []
            for bid in ordered_ids:
                if bid in by_id and bid not in seen:
                    reordered.append(by_id[bid])
                    seen.add(bid)
            for b in self._data["boxes"]:
                if b["id"] not in seen:
                    reordered.append(b)
            pinned = [b for b in reordered if b.get("pinned")]
            unpinned = [b for b in reordered if not b.get("pinned")]
            self._data["boxes"] = pinned + unpinned
            self._save_library()
            return self.list_boxes()

    def get_box(self, box_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            for b in self._data["boxes"]:
                if b["id"] == box_id:
                    return self._format_box(b)
            return None

    def add_box(
        self,
        folder_path: str,
        name: Optional[str] = None,
        include_subfolders: bool = True,
    ) -> Dict[str, Any]:
        abs_path = resolve_portable_path(folder_path)
        if not abs_path or not os.path.isdir(abs_path):
            raise ValueError(f"文件夹不存在: {abs_path or folder_path}")

        norm = normalize_path(abs_path)
        stored_path = to_portable_path(abs_path)
        with self._lock:
            for existing in self._data["boxes"]:
                if normalize_path(existing["path"]) == norm:
                    return self._format_box(existing)

            display_name = (name or "").strip() or Path(abs_path).name or abs_path
            box = {
                "id": f"box_{uuid.uuid4().hex[:10]}",
                "name": display_name,
                "path": stored_path,
                "include_subfolders": bool(include_subfolders),
                "include_in_random": True,
                "created_at": time.time(),
            }
            self._data["boxes"].append(box)
            self._save_library()
            return self._format_box(box)

    def add_boxes_batch(
        self,
        folders: List[Dict[str, Any]],
        include_subfolders: bool = True,
    ) -> List[Dict[str, Any]]:
        added: List[Dict[str, Any]] = []
        with self._lock:
            existing_norms = {normalize_path(b["path"]): b for b in self._data["boxes"]}
            for item in folders:
                folder_path = item.get("path", "")
                abs_path = resolve_portable_path(folder_path)
                if not abs_path or not os.path.isdir(abs_path):
                    continue
                norm = normalize_path(abs_path)
                if norm in existing_norms:
                    continue
                display_name = (item.get("name") or "").strip() or Path(abs_path).name or abs_path
                box = {
                    "id": f"box_{uuid.uuid4().hex[:10]}",
                    "name": display_name,
                    "path": to_portable_path(abs_path),
                    "include_subfolders": bool(include_subfolders),
                    "include_in_random": True,
                    "created_at": time.time(),
                }
                self._data["boxes"].append(box)
                existing_norms[norm] = box
                added.append(self._format_box(box))
            if added:
                self._save_library()
        return added

    def rename_box(self, box_id: str, new_name: str) -> Optional[Dict[str, Any]]:
        clean = new_name.strip()
        if not clean:
            raise ValueError("收纳箱名称不能为空")
        with self._lock:
            for b in self._data["boxes"]:
                if b["id"] == box_id:
                    b["name"] = clean
                    self._save_library()
                    return self._format_box(b)
            return None

    def _box_cache_path(self, box_id: str) -> Path:
        return BOX_CACHE_DIR / f"{box_id}.json"

    def _save_box_cache(self, box_id: str, scan_result: Dict[str, Any]) -> None:
        raw_videos = scan_result.get("videos") or []
        portable_videos = []
        for v in raw_videos:
            item = dict(v)
            item.pop("path", None)  # Reconstructed dynamically on load from box path + rel_path
            if "rel_path" in item:
                item["rel_path"] = str(item["rel_path"]).replace("\\", "/")
            portable_videos.append(item)

        vids = sort_videos(portable_videos, "name", "asc")
        summary = {
            "exists": bool(scan_result.get("exists", True)),
            "video_count": int(scan_result.get("video_count", 0)),
            "total_size": int(scan_result.get("total_size", 0)),
            "preview_thumbs": [v["thumb_url"] for v in vids[:4]],
        }
        payload = {
            "box_id": box_id,
            "cached_at": time.time(),
            **summary,
            "videos": portable_videos,
        }
        try:
            _atomic_write_json(self._box_cache_path(box_id), payload)
        except Exception:
            pass
        with self._lock:
            self._raw_box_caches[box_id] = {
                "box_id": box_id,
                "cached_at": payload["cached_at"],
                **summary,
                "videos": [dict(x) for x in portable_videos],
            }
            self._summaries[box_id] = summary
            self._save_summaries()

    def _load_box_cache(self, box_id: str) -> Optional[Dict[str, Any]]:
        box = self.get_box(box_id)
        if not box:
            return None
        with self._lock:
            raw = self._raw_box_caches.get(box_id)
        if raw is None:
            cache_path = self._box_cache_path(box_id)
            if not cache_path.exists():
                return None
            raw = _read_json(cache_path, None)
            if not isinstance(raw, dict) or not isinstance(raw.get("videos"), list):
                return None
            with self._lock:
                self._raw_box_caches[box_id] = raw

        videos = [dict(v) for v in raw["videos"] if isinstance(v, dict)]
        data = raw
        box_root = box["path"]
        exists = os.path.isdir(box_root)
        with self._lock:
            aliases = self._data["video_aliases"]
            fav_set = set(self._data["favorites"])
            likes_map = self._data["video_likes"]
            comments_map = self._data["video_comments"]
            watch_map = self._data.get("video_watch_stats") or {}
            for v in videos:
                rel_p = str(v.get("rel_path") or "").replace("\\", "/")
                if rel_p:
                    v["rel_path"] = rel_p
                    vp = os.path.abspath(os.path.normpath(os.path.join(box_root, rel_p.replace("/", os.sep))))
                else:
                    vp = resolve_portable_path(v.get("path", ""))
                v["path"] = vp
                vid = v.get("id")
                if vid and vp:
                    self._video_index[vid] = vp
                v["box_name"] = box["name"]
                if v.get("vcodec") is not None:
                    v["direct_play"] = is_direct_play(v.get("ext", ""), v.get("vcodec", ""), v.get("acodec", ""))
                orig = v.get("original_name") or v.get("name") or ""
                v["original_name"] = orig
                alias = aliases.get(vid)
                v["name"] = alias if alias else orig
                v["has_alias"] = bool(alias)
                v["is_favorite"] = vid in fav_set
                v["likes"] = int(likes_map.get(vid, 0))
                v["comment_count"] = len(comments_map.get(vid, []))
                wstat = watch_map.get(vid) if isinstance(watch_map.get(vid), dict) else {}
                v["total_watch_sec"] = float(wstat.get("total_watch_sec", 0.0) or 0.0)
                v["play_count"] = int(wstat.get("play_count", 0) or 0)

        return {
            "box": box,
            "exists": exists,
            "video_count": int(data.get("video_count", len(videos))),
            "total_size": int(data.get("total_size", 0)),
            "preview_thumbs": data.get("preview_thumbs") or [],
            "videos": videos,
            "cached": True,
            "cached_at": data.get("cached_at", 0),
        }

    def get_box_scan(self, box_id: str, refresh: bool = False) -> Dict[str, Any]:
        if not refresh:
            cached = self._load_box_cache(box_id)
            if cached is not None:
                return cached
        return self.scan_box_videos(box_id, probe_missing=False)

    def get_box_summary(self, box_id: str, refresh: bool = False) -> Dict[str, Any]:
        box = self.get_box(box_id)
        if not box:
            raise KeyError("收纳箱不存在")
        if not refresh:
            fast = self._summaries.get(box_id)
            if isinstance(fast, dict):
                return {
                    **box,
                    "pinned": bool(box.get("pinned", False)),
                    "include_in_random": bool(box.get("include_in_random", True)),
                    "exists": bool(fast.get("exists", True)),
                    "video_count": int(fast.get("video_count", 0)),
                    "total_size": int(fast.get("total_size", 0)),
                    "preview_thumbs": fast.get("preview_thumbs") or [],
                }
            cached = self._load_box_cache(box_id)
            if cached is not None:
                summary = {
                    "exists": cached["exists"],
                    "video_count": cached["video_count"],
                    "total_size": cached["total_size"],
                    "preview_thumbs": cached["preview_thumbs"],
                }
                with self._lock:
                    self._summaries[box_id] = summary
                    self._save_summaries()
                return {
                    **box,
                    "pinned": bool(box.get("pinned", False)),
                    "include_in_random": bool(box.get("include_in_random", True)),
                    **summary,
                }
        scan = self.scan_box_videos(box_id, probe_missing=False)
        vids = sort_videos(scan["videos"], "name", "asc")
        summary = {
            "exists": scan["exists"],
            "video_count": scan["video_count"],
            "total_size": scan["total_size"],
            "preview_thumbs": [v["thumb_url"] for v in vids[:4]],
        }
        return {
            **box,
            "pinned": bool(box.get("pinned", False)),
            "include_in_random": bool(box.get("include_in_random", True)),
            **summary,
        }

    def update_box_cache_meta(self, box_id: str, updated_map: Dict[str, Dict[str, Any]]) -> None:
        if not updated_map:
            return
        cache_path = self._box_cache_path(box_id)
        if not cache_path.exists():
            return
        data = _read_json(cache_path, None)
        if not isinstance(data, dict) or not isinstance(data.get("videos"), list):
            return
        changed = False
        for v in data["videos"]:
            upd = updated_map.get(v.get("id"))
            if upd:
                v.update(upd)
                changed = True
        if changed:
            with self._lock:
                self._raw_box_caches.pop(box_id, None)
            try:
                _atomic_write_json(cache_path, data)
            except Exception:
                pass

    def delete_box(self, box_id: str) -> bool:
        with self._lock:
            before = len(self._data["boxes"])
            self._data["boxes"] = [b for b in self._data["boxes"] if b["id"] != box_id]
            changed = len(self._data["boxes"]) != before
            if changed:
                self._save_library()
        if changed:
            try:
                self._box_cache_path(box_id).unlink(missing_ok=True)
            except Exception:
                pass
            with self._lock:
                self._raw_box_caches.pop(box_id, None)
                self._summaries.pop(box_id, None)
                self._save_summaries()
        return changed

    def get_video_path(self, video_id: str) -> Optional[str]:
        with self._lock:
            path = self._video_index.get(video_id)
            if path and os.path.isfile(path):
                return path
        # Fallback: load from box caches first (fast), then scan if still missing
        for box in self.list_boxes():
            self.get_box_scan(box["id"], refresh=False)
        with self._lock:
            path = self._video_index.get(video_id)
            if path and os.path.isfile(path):
                return path
        for box in self.list_boxes():
            self.scan_box_videos(box["id"], probe_missing=False)
        with self._lock:
            path = self._video_index.get(video_id)
            return path if path and os.path.isfile(path) else None

    def get_cached_meta(self, path_str: str, size: int, mtime: float) -> Optional[Dict[str, Any]]:
        key = _meta_cache_key(path_str)
        legacy_key = normalize_path(path_str)
        with self._lock:
            cache = self._ensure_meta_cache()
            entry = cache.get(key) or cache.get(legacy_key)
            if entry and entry.get("size") == size and abs(entry.get("mtime", 0) - mtime) < 0.01:
                out = dict(entry)
                if out.get("vcodec") is not None:
                    ext = os.path.splitext(path_str)[1].lower()
                    out["direct_play"] = is_direct_play(ext, out.get("vcodec", ""), out.get("acodec", ""))
                return out
            return None

    def set_cached_meta_batch(self, entries: Dict[str, Dict[str, Any]]) -> None:
        if not entries:
            return
        with self._lock:
            cache = self._ensure_meta_cache()
            for path_str, meta in entries.items():
                cache[_meta_cache_key(path_str)] = meta
            self._save_meta_cache()

    def scan_box_videos(
        self,
        box_id: str,
        probe_missing: bool = False,
        prober=None,
    ) -> Dict[str, Any]:
        box = self.get_box(box_id)
        if not box:
            raise KeyError("收纳箱不存在")

        root = box["path"]
        exists = os.path.isdir(root)
        videos: List[Dict[str, Any]] = []
        new_meta: Dict[str, Dict[str, Any]] = {}
        total_size = 0

        if exists:
            include_sub = box.get("include_subfolders", True)
            file_paths: List[str] = []
            if include_sub:
                for dirpath, _, filenames in os.walk(root):
                    for fn in filenames:
                        ext = os.path.splitext(fn)[1].lower()
                        if ext in VIDEO_EXTENSIONS:
                            file_paths.append(os.path.join(dirpath, fn))
            else:
                try:
                    with os.scandir(root) as it:
                        for entry in it:
                            if entry.is_file():
                                ext = os.path.splitext(entry.name)[1].lower()
                                if ext in VIDEO_EXTENSIONS:
                                    file_paths.append(entry.path)
                except OSError:
                    pass

            for fp in file_paths:
                try:
                    st = os.stat(fp)
                except OSError:
                    continue
                size = st.st_size
                mtime = st.st_mtime
                total_size += size
                vid = make_video_id(fp)
                with self._lock:
                    self._video_index[vid] = fp

                meta = self.get_cached_meta(fp, size, mtime)
                if meta is None and probe_missing and prober is not None:
                    probed = prober(fp)
                    meta = {
                        "size": size,
                        "mtime": mtime,
                        **probed,
                    }
                    new_meta[fp] = meta

                ext = os.path.splitext(fp)[1].lower()
                rel_path = os.path.relpath(fp, root).replace("\\", "/")
                orig_stem = os.path.splitext(os.path.basename(fp))[0]
                with self._lock:
                    alias = self._data["video_aliases"].get(vid)
                    is_fav = vid in self._data["favorites"]
                    likes_cnt = int(self._data["video_likes"].get(vid, 0))
                    cmt_cnt = len(self._data["video_comments"].get(vid, []))
                    wstat = (self._data.get("video_watch_stats") or {}).get(vid)
                    watch_sec = float(wstat.get("total_watch_sec", 0.0) or 0.0) if isinstance(wstat, dict) else 0.0
                    play_cnt = int(wstat.get("play_count", 0) or 0) if isinstance(wstat, dict) else 0
                videos.append({
                    "id": vid,
                    "box_id": box_id,
                    "box_name": box["name"],
                    "name": alias if alias else orig_stem,
                    "original_name": orig_stem,
                    "has_alias": bool(alias),
                    "is_favorite": is_fav,
                    "likes": likes_cnt,
                    "comment_count": cmt_cnt,
                    "total_watch_sec": watch_sec,
                    "play_count": play_cnt,
                    "filename": os.path.basename(fp),
                    "rel_path": rel_path,
                    "path": fp,
                    "ext": ext.lstrip(".").upper(),
                    "size": size,
                    "mtime": mtime,
                    "duration": meta.get("duration") if meta else None,
                    "width": meta.get("width") if meta else None,
                    "height": meta.get("height") if meta else None,
                    "vcodec": meta.get("vcodec") if meta else None,
                    "acodec": meta.get("acodec") if meta else None,
                    "direct_play": meta.get("direct_play") if meta else None,
                    "thumb_url": f"/api/thumb/{vid}",
                })

            if new_meta:
                self.set_cached_meta_batch(new_meta)

        result = {
            "box": box,
            "exists": exists,
            "video_count": len(videos),
            "total_size": total_size,
            "videos": videos,
            "cached": False,
        }
        self._save_box_cache(box_id, result)
        return result

    def rename_video(self, video_id: str, new_name: str, mode: str = "app") -> Dict[str, Any]:
        """Rename a video either as an in-app alias ('app') or by renaming the file on disk ('disk')."""
        file_path = self.get_video_path(video_id)
        if not file_path or not os.path.isfile(file_path):
            raise FileNotFoundError("视频文件不存在")

        clean = (new_name or "").strip()
        orig_filename = os.path.basename(file_path)
        orig_stem, ext = os.path.splitext(orig_filename)

        if mode == "app":
            with self._lock:
                aliases = self._data["video_aliases"]
                if not clean or clean == orig_stem:
                    aliases.pop(video_id, None)
                    has_alias = False
                    final_name = orig_stem
                else:
                    aliases[video_id] = clean
                    has_alias = True
                    final_name = clean
                self._save_library()
            return {
                "id": video_id,
                "new_id": video_id,
                "name": final_name,
                "original_name": orig_stem,
                "has_alias": has_alias,
                "filename": orig_filename,
                "path": file_path,
                "thumb_url": f"/api/thumb/{video_id}",
                "mode": "app",
            }

        if mode != "disk":
            raise ValueError("不支持的命名模式")

        clean = clean.rstrip(". ")
        if not clean or clean in (".", "..") or re.search(r'[<>:"/\\|?*\x00-\x1f]', clean):
            raise ValueError('文件名不能为空且不能包含 <>:"/\\|?* 等非法字符')

        new_filename = f"{clean}{ext}"
        new_path = os.path.join(os.path.dirname(file_path), new_filename)
        same_ci = normalize_path(file_path) == normalize_path(new_path)

        if os.path.abspath(file_path) == os.path.abspath(new_path):
            with self._lock:
                self._data["video_aliases"].pop(video_id, None)
                self._save_library()
            return {
                "id": video_id,
                "new_id": video_id,
                "name": clean,
                "original_name": clean,
                "has_alias": False,
                "filename": new_filename,
                "path": new_path,
                "thumb_url": f"/api/thumb/{video_id}",
                "mode": "disk",
            }

        if os.path.exists(new_path) and not same_ci:
            raise ValueError(f"同目录下已存在同名文件: {new_filename}")

        try:
            os.rename(file_path, new_path)
        except PermissionError:
            raise ValueError("原视频文件正在被占用，请先暂停/关闭占用程序后再覆盖文件名")
        except OSError as exc:
            raise ValueError(f"重命名文件失败: {exc}")

        new_id = make_video_id(new_path)
        with self._lock:
            self._video_index.pop(video_id, None)
            self._video_index[new_id] = new_path
            self._data["video_aliases"].pop(video_id, None)
            self._data["video_aliases"].pop(new_id, None)

            rotations = self._data["video_rotations"]
            if video_id in rotations and new_id != video_id:
                rotations[new_id] = rotations.pop(video_id)

            stretches = self._data.setdefault("video_stretches", {})
            if video_id in stretches and new_id != video_id:
                stretches[new_id] = stretches.pop(video_id)

            colors = self._data.setdefault("video_colors", {})
            if video_id in colors and new_id != video_id:
                colors[new_id] = colors.pop(video_id)
            self._raw_box_caches.clear()

            positions = self._data.setdefault("playback_positions", {})
            if video_id in positions and new_id != video_id:
                positions[new_id] = positions.pop(video_id)

            wstats = self._data.setdefault("video_watch_stats", {})
            if video_id in wstats and new_id != video_id:
                old_ws = wstats.pop(video_id)
                if isinstance(old_ws, dict):
                    old_ws["path"] = to_portable_path(new_path)
                    wstats[new_id] = old_ws

            if new_id != video_id:
                new_portable = to_portable_path(new_path)
                new_alias = os.path.splitext(os.path.basename(new_path))[0]
                for h in (self._data.get("recent_history") or []):
                    if isinstance(h, dict) and h.get("video_id") == video_id:
                        h["video_id"] = new_id
                        h["path"] = new_portable
                        h["name"] = new_alias

            if new_id != video_id:
                favs = self._data["favorites"]
                if video_id in favs:
                    new_favs = [new_id if fid == video_id else fid for fid in favs]
                    seen = set()
                    self._data["favorites"] = [x for x in new_favs if not (x in seen or seen.add(x))]

                likes = self._data["video_likes"]
                if video_id in likes:
                    likes[new_id] = int(likes.get(new_id, 0)) + int(likes.pop(video_id, 0))

                comments = self._data["video_comments"]
                if video_id in comments:
                    comments[new_id] = comments.pop(video_id) + comments.get(new_id, [])

            old_meta_key = _meta_cache_key(file_path)
            new_meta_key = _meta_cache_key(new_path)
            meta_cache = self._ensure_meta_cache()
            if old_meta_key in meta_cache and new_meta_key != old_meta_key:
                meta_cache[new_meta_key] = meta_cache.pop(old_meta_key)
                self._save_meta_cache()

            self._save_library()

        if new_id != video_id:
            for suffix in ("", "_cover"):
                old_thumb = THUMBS_DIR / f"{video_id}{suffix}.jpg"
                new_thumb = THUMBS_DIR / f"{new_id}{suffix}.jpg"
                if old_thumb.exists() and not new_thumb.exists():
                    try:
                        os.replace(old_thumb, new_thumb)
                    except OSError:
                        pass

        for box in self.list_boxes():
            cp = self._box_cache_path(box["id"])
            if not cp.exists():
                continue
            cdata = _read_json(cp, None)
            if not isinstance(cdata, dict) or not isinstance(cdata.get("videos"), list):
                continue
            hit = False
            for v in cdata["videos"]:
                if v.get("id") == video_id:
                    v["id"] = new_id
                    v["name"] = clean
                    v["original_name"] = clean
                    v["has_alias"] = False
                    v["filename"] = new_filename
                    v["path"] = new_path
                    v["rel_path"] = os.path.relpath(new_path, box["path"]).replace("\\", "/")
                    v["thumb_url"] = f"/api/thumb/{new_id}"
                    hit = True
            if hit:
                vids_sorted = sort_videos(cdata["videos"], "name", "asc")
                cdata["preview_thumbs"] = [x["thumb_url"] for x in vids_sorted[:4]]
                try:
                    _atomic_write_json(cp, cdata)
                except Exception:
                    pass

        return {
            "id": video_id,
            "new_id": new_id,
            "name": clean,
            "original_name": clean,
            "has_alias": False,
            "filename": new_filename,
            "path": new_path,
            "thumb_url": f"/api/thumb/{new_id}",
            "mode": "disk",
        }

    def search_all_boxes(self, query: str) -> Dict[str, Any]:
        terms = [t.lower() for t in query.strip().split() if t.strip()]
        boxes = self.list_boxes()
        matched_videos: List[Dict[str, Any]] = []
        matched_boxes: Dict[str, Dict[str, Any]] = {}

        for box in boxes:
            scan = self.get_box_scan(box["id"], refresh=False)
            box_name_lower = box["name"].lower()
            for v in scan["videos"]:
                if not terms:
                    ok = True
                else:
                    haystack = f"{v['name']} {v['filename']} {v['rel_path']} {box_name_lower}".lower()
                    ok = all(t in haystack for t in terms)
                if ok:
                    matched_videos.append(v)
                    if box["id"] not in matched_boxes:
                        matched_boxes[box["id"]] = {
                            "id": box["id"],
                            "name": box["name"],
                            "count": 0,
                        }
                    matched_boxes[box["id"]]["count"] += 1

        return {
            "query": query.strip(),
            "total": len(matched_videos),
            "boxes": list(matched_boxes.values()),
            "videos": matched_videos,
        }

    def list_cached_video_ids(self) -> Set[str]:
        """Collect known video IDs from saved box caches, index, favorites, and recent history."""
        ids: Set[str] = set()
        with self._lock:
            ids.update(self._video_index.keys())
            ids.update(self._data.get("favorites") or [])
            for h in (self._data.get("recent_history") or []):
                if isinstance(h, dict) and h.get("video_id"):
                    ids.add(h["video_id"])
            box_ids = [b["id"] for b in self._data.get("boxes", [])]
        for bid in box_ids:
            try:
                raw = self._raw_box_caches.get(bid)
                if raw is None:
                    cp = self._box_cache_path(bid)
                    if cp.is_file():
                        raw = _read_json(cp, None)
                if isinstance(raw, dict):
                    for v in raw.get("videos") or []:
                        if isinstance(v, dict) and v.get("id"):
                            ids.add(v["id"])
            except Exception:
                pass
        return ids

    def preview_batch_folders(self, parent_path: str) -> List[Dict[str, Any]]:
        abs_parent = resolve_portable_path(parent_path)
        if not abs_parent or not os.path.isdir(abs_parent):
            raise ValueError(f"文件夹不存在: {abs_parent or parent_path}")

        with self._lock:
            existing_norms = {normalize_path(b["path"]) for b in self._data["boxes"]}

        results: List[Dict[str, Any]] = []
        try:
            entries = sorted(os.scandir(abs_parent), key=lambda e: natural_sort_key(e.name))
        except OSError as exc:
            raise ValueError(f"无法读取目录: {exc}")

        for entry in entries:
            if not entry.is_dir():
                continue
            count = 0
            total_size = 0
            try:
                for dirpath, _, filenames in os.walk(entry.path):
                    for fn in filenames:
                        if os.path.splitext(fn)[1].lower() in VIDEO_EXTENSIONS:
                            count += 1
                            try:
                                total_size += os.path.getsize(os.path.join(dirpath, fn))
                            except OSError:
                                pass
            except OSError:
                continue

            results.append({
                "name": entry.name,
                "path": entry.path,
                "video_count": count,
                "total_size": total_size,
                "already_exists": normalize_path(entry.path) in existing_norms,
            })

        return results

    def deep_refresh_boxes(self, min_videos: int = 1) -> Dict[str, Any]:
        """Discover newly added video folders under all box parent dirs and PORTABLE_ROOT."""
        existing_boxes = self.list_boxes()
        existing_norms = {normalize_path(b["path"]) for b in existing_boxes}
        excluded_norms = {normalize_path(str(BASE_DIR))}
        ignored_names = {
            "$recycle.bin",
            "system volume information",
            "__pycache__",
            "node_modules",
            ".git",
            ".venv",
            ".venv_mac",
            "videobox.app",
        }

        ancestor_norms = set()
        for b in existing_boxes:
            cur = Path(b["path"]).parent
            while True:
                ancestor_norms.add(normalize_path(str(cur)))
                if cur.parent == cur:
                    break
                cur = cur.parent

        portable_root_abs = os.path.abspath(str(PORTABLE_ROOT.resolve()))
        portable_root_norm = normalize_path(portable_root_abs)
        raw_roots = [portable_root_abs] + [os.path.dirname(b["path"]) for b in existing_boxes]
        search_roots: List[str] = []
        seen_roots = set()
        for r in raw_roots:
            if not r or not os.path.isdir(r):
                continue
            rn = normalize_path(r)
            if rn in seen_roots or rn in excluded_norms:
                continue
            # Never auto-walk raw filesystem drive roots like C:\ or /
            p_obj = Path(r)
            if p_obj.parent == p_obj and rn != portable_root_norm:
                continue
            seen_roots.add(rn)
            search_roots.append(os.path.abspath(r))

        def _is_ignored(name: str, norm_path: str) -> bool:
            low = name.lower()
            return low.startswith(".") or low in ignored_names or norm_path in excluded_norms

        def _inspect_dir(dir_path: str, depth: int, discovered: Dict[str, Dict[str, Any]]) -> None:
            norm = normalize_path(dir_path)
            if norm in excluded_norms or norm in existing_norms or norm in discovered:
                return

            try:
                entries = sorted(os.scandir(dir_path), key=lambda e: natural_sort_key(e.name))
            except OSError:
                return

            child_dirs = []
            direct_videos = 0
            for entry in entries:
                if entry.is_file():
                    if os.path.splitext(entry.name)[1].lower() in VIDEO_EXTENSIONS:
                        direct_videos += 1
                elif entry.is_dir():
                    cn = normalize_path(entry.path)
                    if not _is_ignored(entry.name, cn):
                        child_dirs.append(entry.path)

            if norm in ancestor_norms:
                if depth < 3:
                    for cd in child_dirs:
                        _inspect_dir(cd, depth + 1, discovered)
                return

            if direct_videos > 0:
                total_videos = direct_videos
                if total_videos < min_videos:
                    # Also count inside subfolders in case direct_videos < min_videos
                    for cd in child_dirs:
                        for _, _, fns in os.walk(cd):
                            total_videos += sum(1 for fn in fns if os.path.splitext(fn)[1].lower() in VIDEO_EXTENSIONS)
                if total_videos >= min_videos:
                    discovered[norm] = {
                        "path": os.path.abspath(dir_path),
                        "name": Path(dir_path).name or dir_path,
                        "video_count": total_videos,
                    }
                return

            # No direct videos here: inspect child dirs recursively up to depth 3
            if depth < 3 and child_dirs:
                for cd in child_dirs:
                    _inspect_dir(cd, depth + 1, discovered)
                return

            # At max depth, count all nested videos and add if populated
            total_nested = 0
            for _, _, fns in os.walk(dir_path):
                total_nested += sum(1 for fn in fns if os.path.splitext(fn)[1].lower() in VIDEO_EXTENSIONS)
            if total_nested >= min_videos:
                discovered[norm] = {
                    "path": os.path.abspath(dir_path),
                    "name": Path(dir_path).name or dir_path,
                    "video_count": total_nested,
                }

        discovered: Dict[str, Dict[str, Any]] = {}
        for root_dir in search_roots:
            ancestor_norms.add(normalize_path(root_dir))
            _inspect_dir(root_dir, 0, discovered)

        candidates = list(discovered.values())
        added = self.add_boxes_batch(candidates, include_subfolders=True) if candidates else []

        # Refresh existing + newly added box caches
        all_boxes = self.list_boxes()
        for b in all_boxes:
            self.scan_box_videos(b["id"], probe_missing=False)

        total_new_videos = sum(int(c.get("video_count", 0)) for c in candidates)
        return {
            "added_boxes": added,
            "added_count": len(added),
            "total_new_videos": total_new_videos,
            "scanned_roots": search_roots,
            "total_boxes": len(all_boxes),
        }

    def _build_external_video_record(self, fp: str, box_name: str, box_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
        try:
            st = os.stat(fp)
        except OSError:
            return None
        size = st.st_size
        mtime = st.st_mtime
        ctime = st.st_ctime
        vid = make_video_id(fp)
        with self._lock:
            self._video_index[vid] = fp
            alias = self._data["video_aliases"].get(vid)
            is_fav = vid in self._data["favorites"]
            likes_cnt = int(self._data["video_likes"].get(vid, 0))
            cmt_cnt = len(self._data["video_comments"].get(vid, []))
            wstat = (self._data.get("video_watch_stats") or {}).get(vid)
            watch_sec = float(wstat.get("total_watch_sec", 0.0) or 0.0) if isinstance(wstat, dict) else 0.0
            play_cnt = int(wstat.get("play_count", 0) or 0) if isinstance(wstat, dict) else 0
        meta = self.get_cached_meta(fp, size, mtime)
        ext = os.path.splitext(fp)[1].lower()
        orig_stem = os.path.splitext(os.path.basename(fp))[0]
        return {
            "id": vid,
            "box_id": box_id,
            "box_name": box_name,
            "name": alias if alias else orig_stem,
            "original_name": orig_stem,
            "has_alias": bool(alias),
            "is_favorite": is_fav,
            "likes": likes_cnt,
            "comment_count": cmt_cnt,
            "total_watch_sec": watch_sec,
            "play_count": play_cnt,
            "filename": os.path.basename(fp),
            "rel_path": os.path.basename(fp),
            "path": fp,
            "ext": ext.lstrip(".").upper(),
            "size": size,
            "mtime": mtime,
            "ctime": ctime,
            "duration": meta.get("duration") if meta else None,
            "width": meta.get("width") if meta else None,
            "height": meta.get("height") if meta else None,
            "vcodec": meta.get("vcodec") if meta else None,
            "acodec": meta.get("acodec") if meta else None,
            "direct_play": meta.get("direct_play") if meta else None,
            "thumb_url": f"/api/thumb/{vid}",
        }

    def resolve_open_file_queue(self, file_path: str) -> Dict[str, Any]:
        """Build a temporary folder playback queue around an externally opened video (never persisted to library)."""
        abs_file = resolve_portable_path(file_path)
        if not abs_file or not os.path.isfile(abs_file):
            raise FileNotFoundError(f"视频文件不存在: {file_path}")

        target_vid = make_video_id(abs_file)
        target_norm = normalize_path(abs_file)
        parent_dir = os.path.dirname(abs_file)
        parent_name = Path(parent_dir).name or parent_dir

        sibling_paths: List[str] = []
        seen_norms = set()
        try:
            with os.scandir(parent_dir) as it:
                for entry in it:
                    if entry.is_file() and os.path.splitext(entry.name)[1].lower() in VIDEO_EXTENSIONS:
                        fp = str(Path(entry.path).resolve())
                        fn = normalize_path(fp)
                        if fn not in seen_norms:
                            seen_norms.add(fn)
                            sibling_paths.append(fp)
        except OSError:
            pass

        if target_norm not in seen_norms:
            sibling_paths.append(abs_file)

        items: List[Dict[str, Any]] = []
        for fp in sibling_paths:
            rec = self._build_external_video_record(fp, box_name=parent_name, box_id=None)
            if rec:
                items.append(rec)

        sort_by = "name"
        sort_order = "asc"
        time_field = "mtime"
        sort_source = "default"
        try:
            from window_host import detect_explorer_folder_sort

            detected = detect_explorer_folder_sort(parent_dir)
            if detected:
                sort_by = detected.get("sort_by", "name") or "name"
                sort_order = detected.get("sort_order", "asc") or "asc"
                time_field = detected.get("time_field", "mtime") or "mtime"
                sort_source = detected.get("source", "explorer") or "explorer"
        except Exception:
            pass

        if sort_by == "duration":
            missing_dur = [it for it in items if it.get("duration") is None]
            if missing_dur:
                try:
                    import time as _t
                    import media

                    deadline = _t.perf_counter() + 1.2
                    for it in missing_dur[:80]:
                        if _t.perf_counter() > deadline:
                            break
                        try:
                            meta = media.probe_video(it["path"])
                            dur = float(meta.get("duration") or 0.0)
                            it["duration"] = dur
                            it["width"] = int(meta.get("width") or 0) or None
                            it["height"] = int(meta.get("height") or 0) or None
                        except Exception:
                            pass
                except Exception:
                    pass

        if sort_by == "time" and time_field == "ctime":
            items = sorted(
                items,
                key=lambda v: (v.get("ctime") or v.get("mtime") or 0, natural_sort_key(v["filename"])),
                reverse=(sort_order == "desc"),
            )
        else:
            items = sort_videos(items, sort_by=sort_by, sort_order=sort_order)

        idx = next((i for i, v in enumerate(items) if v["id"] == target_vid), 0)
        return {
            "box_id": None,
            "box_name": parent_name,
            "dir_path": parent_dir,
            "videos": items,
            "target_video_id": target_vid,
            "start_index": idx,
            "sort_by": sort_by,
            "sort_order": sort_order,
            "time_field": time_field,
            "sort_source": sort_source,
            "external": True,
        }


def sort_videos(videos: List[Dict[str, Any]], sort_by: str = "name", sort_order: str = "asc") -> List[Dict[str, Any]]:
    reverse = (sort_order == "desc")
    if sort_by == "time":
        return sorted(videos, key=lambda v: (v.get("mtime") or 0, natural_sort_key(v["filename"])), reverse=reverse)
    if sort_by == "size":
        return sorted(videos, key=lambda v: (v.get("size") or 0, natural_sort_key(v["filename"])), reverse=reverse)
    if sort_by == "likes":
        return sorted(videos, key=lambda v: (int(v.get("likes") or 0), natural_sort_key(v.get("name") or v["filename"])), reverse=reverse)
    if sort_by == "watch_time":
        return sorted(videos, key=lambda v: (float(v.get("total_watch_sec") or 0.0), natural_sort_key(v.get("name") or v["filename"])), reverse=reverse)
    if sort_by == "duration":
        return sorted(
            videos,
            key=lambda v: (
                v.get("duration") is None,
                -(v.get("duration") or 0.0) if reverse else (v.get("duration") or 0.0),
                natural_sort_key(v["filename"]),
            ),
        )
    # Default: natural display name sort
    return sorted(videos, key=lambda v: natural_sort_key(v.get("name") or v["filename"]), reverse=reverse)
