import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PORTABLE_ROOT = BASE_DIR.parent
DATA_DIR = BASE_DIR / "data"
THUMBS_DIR = DATA_DIR / "thumbs"
HLS_CACHE_DIR = DATA_DIR / "hls_cache"
SEEK_CACHE_DIR = DATA_DIR / "seek_cache"
BOX_CACHE_DIR = DATA_DIR / "box_cache"
LIBRARY_FILE = DATA_DIR / "library.json"
DENOISE_MODEL_PATH = BASE_DIR / "lib" / "models" / "bd.rnnn"
DENOISE_MODES = ("off", "mild", "ai")

IS_WINDOWS = os.name == "nt"
IS_MACOS = sys.platform == "darwin"

for _d in (DATA_DIR, THUMBS_DIR, HLS_CACHE_DIR, SEEK_CACHE_DIR, BOX_CACHE_DIR):
    _d.mkdir(parents=True, exist_ok=True)

# Broad coverage of virtually all local video file formats.
VIDEO_EXTENSIONS = {
    ".mp4", ".m4v", ".mov", ".webm", ".mkv", ".avi", ".flv", ".wmv",
    ".ts", ".m2ts", ".mts", ".vob", ".mpg", ".mpeg", ".3gp", ".3g2",
    ".ogv", ".asf", ".divx", ".f4v", ".mxf", ".rmvb", ".rm", ".dat",
    ".wtv", ".dv", ".nut", ".y4m", ".bik", ".swf", ".trp", ".tp",
}

# Formats & codecs natively playable by the host WebView (<video>) without transcoding.
BROWSER_NATIVE_EXTS = {".mp4", ".m4v", ".mov"} if IS_MACOS else {".mp4", ".m4v", ".webm", ".mov"}
BROWSER_NATIVE_VIDEO_CODECS = {"h264", "vp8", "vp9", "av1"}
BROWSER_NATIVE_AUDIO_CODECS = {"aac", "mp3", "opus", "vorbis", "flac", "pcm_s16le", "pcm_u8", ""}


def is_direct_play(ext: str, vcodec: str, acodec: str) -> bool:
    ext_l = (ext or "").lower()
    if ext_l and not ext_l.startswith("."):
        ext_l = f".{ext_l}"
    vc = (vcodec or "").lower()
    ac = (acodec or "").lower()
    if IS_MACOS and ext_l == ".webm":
        return False
    return (
        ext_l in BROWSER_NATIVE_EXTS
        and vc in BROWSER_NATIVE_VIDEO_CODECS
        and ac in BROWSER_NATIVE_AUDIO_CODECS
    )

HLS_SEGMENT_DURATION = 4.0
HLS_CACHE_MAX_BYTES = 800 * 1024 * 1024  # 800 MB LRU cap
SEEK_CACHE_MAX_BYTES = 160 * 1024 * 1024  # 160 MB LRU cap
SPEED_OPTIONS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 3.0]
COVER_IMAGE_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp", ".bmp")
SUBTITLE_EXTENSIONS = {".srt", ".ass", ".ssa", ".vtt", ".sub", ".idx"}

