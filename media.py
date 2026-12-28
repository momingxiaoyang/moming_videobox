import atexit
import ctypes
import os
import shutil
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, Optional, Set, Tuple

import av
from PIL import Image

from config import (
    COVER_IMAGE_EXTENSIONS,
    HLS_CACHE_DIR,
    HLS_CACHE_MAX_BYTES,
    HLS_SEGMENT_DURATION,
    SEEK_CACHE_DIR,
    SEEK_CACHE_MAX_BYTES,
    THUMBS_DIR,
    is_direct_play,
)


def _find_ffmpeg_exe() -> str:
    env_ff = (os.environ.get("VIDEOBOX_FFMPEG") or "").strip()
    if env_ff and os.path.isfile(env_ff):
        return env_ff
    on_path = shutil.which("ffmpeg")
    if on_path:
        return on_path
    try:
        import imageio_ffmpeg  # optional dev fallback
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return ""


FFMPEG_EXE = _find_ffmpeg_exe()
_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

_thumb_locks_guard = threading.Lock()
_thumb_locks: Dict[str, threading.Lock] = {}
_thumb_gen_semaphore = threading.Semaphore(3)

_seg_locks_guard = threading.Lock()
_seg_locks: Dict[Tuple[str, int], threading.Lock] = {}

_prefetch_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="hls_prefetch")
_pending_prefetch = set()
_pending_prefetch_lock = threading.Lock()

_active_ffmpeg_lock = threading.Lock()
_active_ffmpeg_procs: Dict[subprocess.Popen, Tuple[Optional[str], str]] = {}
_video_cancel_gen: Dict[str, int] = {}
_win_job_handle = None


def _init_win_job_object():
    global _win_job_handle
    if os.name != "nt" or _win_job_handle is not None:
        return _win_job_handle
    try:
        kernel32 = ctypes.windll.kernel32
        job = kernel32.CreateJobObjectW(None, None)
        if not job:
            return None

        class JOBOBJECT_BASIC_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("PerProcessUserTimeLimit", ctypes.c_int64),
                ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", ctypes.c_uint32),
                ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t),
                ("ActiveProcessLimit", ctypes.c_uint32),
                ("Affinity", ctypes.c_size_t),
                ("PriorityClass", ctypes.c_uint32),
                ("SchedulingClass", ctypes.c_uint32),
            ]

        class IO_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("ReadOperationCount", ctypes.c_uint64),
                ("WriteOperationCount", ctypes.c_uint64),
                ("OtherOperationCount", ctypes.c_uint64),
                ("ReadTransferCount", ctypes.c_uint64),
                ("WriteTransferCount", ctypes.c_uint64),
                ("OtherTransferCount", ctypes.c_uint64),
            ]

        class JOBOBJECT_EXTENDED_LIMIT_INFORMATION(ctypes.Structure):
            _fields_ = [
                ("BasicLimitInformation", JOBOBJECT_BASIC_LIMIT_INFORMATION),
                ("IoInfo", IO_COUNTERS),
                ("ProcessMemoryLimit", ctypes.c_size_t),
                ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t),
                ("PeakJobMemoryUsed", ctypes.c_size_t),
            ]

        info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION()
        info.BasicLimitInformation.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        # JobObjectExtendedLimitInformation = 9
        if kernel32.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info)):
            _win_job_handle = job
        else:
            kernel32.CloseHandle(job)
    except Exception:
        pass
    return _win_job_handle


def _assign_to_win_job(proc: subprocess.Popen) -> None:
    if os.name != "nt":
        return
    try:
        job = _init_win_job_object()
        if job and getattr(proc, "_handle", None):
            ctypes.windll.kernel32.AssignProcessToJobObject(job, int(proc._handle))
    except Exception:
        pass


def _norm_media_path(file_path: Optional[str]) -> str:
    if not file_path:
        return ""
    try:
        return os.path.normcase(os.path.abspath(os.path.normpath(file_path)))
    except Exception:
        return str(file_path).lower()


def _run_tracked_ffmpeg(
    cmd,
    file_path: str,
    video_id: Optional[str] = None,
    timeout: int = 30,
) -> None:
    norm_p = _norm_media_path(file_path)
    with _active_ffmpeg_lock:
        start_gen = _video_cancel_gen.get(video_id, 0) if video_id else 0

    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
        creationflags=_CREATE_NO_WINDOW,
    )
    _assign_to_win_job(proc)
    with _active_ffmpeg_lock:
        if video_id and _video_cancel_gen.get(video_id, 0) != start_gen:
            try:
                proc.kill()
                proc.wait(timeout=0.5)
            except Exception:
                pass
            raise RuntimeError("ffmpeg cancelled")
        _active_ffmpeg_procs[proc] = (video_id, norm_p)

    try:
        _, err_bytes = proc.communicate(timeout=timeout)
        if proc.returncode != 0:
            raise subprocess.CalledProcessError(proc.returncode, cmd, stderr=err_bytes)
    except subprocess.TimeoutExpired:
        try:
            proc.kill()
            proc.wait(timeout=1.0)
        except Exception:
            pass
        raise
    finally:
        with _active_ffmpeg_lock:
            _active_ffmpeg_procs.pop(proc, None)


def cancel_video_ffmpeg(video_id: Optional[str] = None, file_path: Optional[str] = None) -> int:
    """Terminate any in-flight ffmpeg processes holding a file so rename/delete/switch never blocks."""
    norm_p = _norm_media_path(file_path)
    targets = []
    with _active_ffmpeg_lock:
        if video_id:
            _video_cancel_gen[video_id] = _video_cancel_gen.get(video_id, 0) + 1
        for proc, (p_vid, p_path) in list(_active_ffmpeg_procs.items()):
            if (video_id and p_vid == video_id) or (norm_p and p_path == norm_p):
                targets.append(proc)

    killed = 0
    for proc in targets:
        try:
            if proc.poll() is None:
                proc.kill()
                killed += 1
        except Exception:
            pass
    for proc in targets:
        try:
            proc.wait(timeout=0.8)
        except Exception:
            pass
    return killed


def kill_all_ffmpeg() -> int:
    """Terminate all active ffmpeg child processes (called on app exit)."""
    with _active_ffmpeg_lock:
        targets = list(_active_ffmpeg_procs.keys())
    killed = 0
    for proc in targets:
        try:
            if proc.poll() is None:
                proc.kill()
                killed += 1
        except Exception:
            pass
    for proc in targets:
        try:
            proc.wait(timeout=0.8)
        except Exception:
            pass
    return killed


atexit.register(kill_all_ffmpeg)


def _get_thumb_lock(video_id: str) -> threading.Lock:
    with _thumb_locks_guard:
        if video_id not in _thumb_locks:
            _thumb_locks[video_id] = threading.Lock()
        return _thumb_locks[video_id]


def _get_seg_lock(video_id: str, seg_idx: int) -> threading.Lock:
    key = (video_id, seg_idx)
    with _seg_locks_guard:
        if key not in _seg_locks:
            _seg_locks[key] = threading.Lock()
        return _seg_locks[key]


def _is_attached_pic(stream, all_video_streams=None) -> bool:
    try:
        if bool(stream.disposition & av.stream.Disposition.attached_pic):
            return True
    except Exception:
        pass
    try:
        if all_video_streams and len(all_video_streams) > 1:
            cname = (stream.codec_context.name or "").lower()
            if cname in ("mjpeg", "png", "webp", "bmp") and stream.frames <= 1:
                return True
    except Exception:
        pass
    return False


def _is_image_attachment(stream) -> bool:
    try:
        if stream.type != "attachment":
            return False
        fname = (stream.metadata.get("filename") or "").lower()
        return any(fname.endswith(ext) for ext in COVER_IMAGE_EXTENSIONS)
    except Exception:
        return False


def find_sidecar_cover(file_path: str) -> Optional[Path]:
    """Find an adjacent cover image file matching the video's stem or filename."""
    p = Path(file_path)
    parent = p.parent
    stem = p.stem
    name = p.name
    candidates = []
    for ext in COVER_IMAGE_EXTENSIONS:
        candidates.append(parent / f"{stem}{ext}")
        candidates.append(parent / f"{name}{ext}")
        candidates.append(parent / f"{stem}-cover{ext}")
        candidates.append(parent / f"{stem}-poster{ext}")
        candidates.append(parent / f"{stem}_cover{ext}")
    for c in candidates:
        if c.is_file():
            return c
    return None


def probe_video(file_path: str) -> Dict[str, Any]:
    """Inspect container/codecs/duration/dimensions via PyAV with fast fallback."""
    ext = os.path.splitext(file_path)[1].lower()
    duration = 0.0
    width = 0
    height = 0
    vcodec = ""
    acodec = ""

    try:
        with av.open(file_path, mode="r") as container:
            if container.duration and container.duration > 0:
                duration = float(container.duration / av.time_base)
            all_v = [s for s in container.streams if s.type == "video"]
            vstreams = [s for s in all_v if not _is_attached_pic(s, all_v)] or all_v
            astreams = [s for s in container.streams if s.type == "audio"]
            if vstreams:
                vs = vstreams[0]
                vcodec = (vs.codec_context.name or "").lower()
                width = int(vs.codec_context.width or 0)
                height = int(vs.codec_context.height or 0)
                if duration <= 0 and vs.duration and vs.time_base:
                    duration = float(vs.duration * vs.time_base)
            if astreams:
                acodec = (astreams[0].codec_context.name or "").lower()
    except Exception:
        pass

    direct_play = is_direct_play(ext, vcodec, acodec)

    return {
        "duration": round(duration, 3) if duration > 0 else 0.0,
        "width": width,
        "height": height,
        "vcodec": vcodec,
        "acodec": acodec,
        "has_audio": bool(acodec),
        "direct_play": direct_play,
    }


def _save_pil_thumb(img: Image.Image, dest: Path, max_dim: int = 480) -> None:
    if img.mode != "RGB":
        img = img.convert("RGB")
    img.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    tmp = dest.with_suffix(".jpg.tmp")
    img.save(tmp, format="JPEG", quality=84, optimize=True)
    os.replace(tmp, dest)


def invalidate_thumbnails(video_ids=None) -> int:
    """Delete cached JPEG thumbnails for specific video IDs, or all cached thumbs if None."""
    removed = 0
    if not THUMBS_DIR.exists():
        return 0
    if video_ids is None:
        for p in THUMBS_DIR.glob("*.jpg"):
            try:
                p.unlink(missing_ok=True)
                removed += 1
            except OSError:
                pass
        return removed
    for vid in video_ids:
        for suffix in ("", "_cover"):
            p = THUMBS_DIR / f"{vid}{suffix}.jpg"
            try:
                if p.exists():
                    p.unlink(missing_ok=True)
                    removed += 1
            except OSError:
                pass
    return removed


def _is_thumb_stale(dest: Path, file_path: str, cover_mode: bool) -> bool:
    """Return True when thumbnail is missing or older than the video or its sidecar cover."""
    try:
        st = dest.stat()
        if st.st_size <= 0:
            return True
        thumb_mtime = st.st_mtime
    except OSError:
        return True

    try:
        vst = os.stat(file_path)
        if max(vst.st_mtime, vst.st_ctime) > thumb_mtime + 0.01:
            return True
    except OSError:
        pass

    if cover_mode:
        sidecar = find_sidecar_cover(file_path)
        if sidecar is not None:
            try:
                sst = sidecar.stat()
                if max(sst.st_mtime, sst.st_ctime) > thumb_mtime + 0.01:
                    return True
            except OSError:
                pass
    return False


def get_or_create_thumbnail(
    video_id: str,
    file_path: str,
    duration_hint: Optional[float] = None,
    cover_mode: bool = False,
    force: bool = False,
) -> Optional[Path]:
    """Generate and cache a JPEG thumbnail (content frame or cover art) for any video format."""
    suffix = "_cover" if cover_mode else ""
    dest = THUMBS_DIR / f"{video_id}{suffix}.jpg"
    if not force and not _is_thumb_stale(dest, file_path, cover_mode):
        return dest

    lock = _get_thumb_lock(f"{video_id}{suffix}")
    with lock:
        if not force and not _is_thumb_stale(dest, file_path, cover_mode):
            return dest

        with _thumb_gen_semaphore:
            if not force and not _is_thumb_stale(dest, file_path, cover_mode):
                return dest
            return _extract_thumbnail_locked(file_path, dest, duration_hint, cover_mode)


def _extract_thumbnail_locked(
    file_path: str,
    dest: Path,
    duration_hint: Optional[float],
    cover_mode: bool,
) -> Optional[Path]:
    if cover_mode:
        # 1a) Check adjacent sidecar cover image (e.g. movie.jpg / movie.png / movie-poster.jpg)
        sidecar = find_sidecar_cover(file_path)
        if sidecar is not None:
            try:
                with Image.open(sidecar) as simg:
                    _save_pil_thumb(simg, dest, max_dim=720)
                return dest
            except Exception:
                pass

    # 1b) Try PyAV: embedded cover / attached_pic / attachment (if cover_mode) or video stream
    try:
        with av.open(file_path, mode="r") as container:
            all_v = [s for s in container.streams if s.type == "video"]
            if cover_mode:
                for att in container.streams:
                    if _is_image_attachment(att) and getattr(att, "extradata", None):
                        try:
                            with Image.open(BytesIO(bytes(att.extradata))) as aimg:
                                _save_pil_thumb(aimg, dest, max_dim=720)
                            return dest
                        except Exception:
                            pass

                pic_streams = [s for s in all_v if _is_attached_pic(s, all_v)]
                for ps in pic_streams:
                    try:
                        for frame in container.decode(ps):
                            _save_pil_thumb(frame.to_image(), dest, max_dim=720)
                            return dest
                    except Exception:
                        pass

            vstreams = [s for s in all_v if not _is_attached_pic(s, all_v)] or all_v
            if vstreams:
                vs = vstreams[0]
                vs.thread_type = "AUTO"
                dur = duration_hint or 0.0
                if dur <= 0 and container.duration and container.duration > 0:
                    dur = float(container.duration / av.time_base)
                target_sec = 0.0 if cover_mode else (min(max(dur * 0.12, 1.0), max(dur - 0.5, 0.0)) if dur > 1.5 else 0.0)
                if target_sec > 0.2:
                    try:
                        container.seek(int(target_sec * av.time_base), any_frame=False, backward=True)
                    except Exception:
                        pass
                for frame in container.decode(vs):
                    _save_pil_thumb(frame.to_image(), dest, max_dim=720 if cover_mode else 480)
                    return dest
    except Exception:
        pass

    # 2) Fallback: ffmpeg CLI if present (handles exotic formats like rmvb/wmv/ts/flv)
    if FFMPEG_EXE:
        try:
            seek_sec = 0.0 if cover_mode else (min(max((duration_hint or 0.0) * 0.12, 1.0), 10.0) if (duration_hint or 0.0) > 2.0 else 0.0)
            tmp = dest.with_suffix(".ff.jpg")
            cmd = [
                FFMPEG_EXE,
                "-y",
                "-hide_banner",
                "-loglevel", "error",
            ]
            if seek_sec > 0:
                cmd += ["-ss", f"{seek_sec:.2f}"]
            cmd += [
                "-i", file_path,
                "-frames:v", "1",
                "-vf", "scale='min(720,iw)':-2" if cover_mode else "scale='min(480,iw)':-2",
                "-q:v", "4",
                str(tmp),
            ]
            _run_tracked_ffmpeg(cmd, file_path=file_path, video_id=None, timeout=15)
            if tmp.exists() and tmp.stat().st_size > 0:
                os.replace(tmp, dest)
                return dest
        except Exception:
            try:
                tmp = dest.with_suffix(".ff.jpg")
                if tmp.exists():
                    tmp.unlink()
            except Exception:
                pass

    return None


def build_hls_playlist(video_id: str, duration: float) -> str:
    """Build an on-demand VOD HLS playlist covering the full video duration."""
    safe_dur = max(float(duration or 0.0), HLS_SEGMENT_DURATION)
    seg_count = max(1, int((safe_dur + HLS_SEGMENT_DURATION - 0.001) // HLS_SEGMENT_DURATION))
    target_int = int(HLS_SEGMENT_DURATION) + 1

    lines = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        f"#EXT-X-TARGETDURATION:{target_int}",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-PLAYLIST-TYPE:VOD",
    ]
    for idx in range(seg_count):
        start = idx * HLS_SEGMENT_DURATION
        seg_len = min(HLS_SEGMENT_DURATION, max(0.25, safe_dur - start))
        lines.append(f"#EXTINF:{seg_len:.3f},")
        lines.append(f"/api/hls/{video_id}/seg_{idx}.ts")
    lines.append("#EXT-X-ENDLIST")
    return "\n".join(lines) + "\n"


def _prune_hls_cache_if_needed() -> None:
    try:
        files = []
        total = 0
        for p in HLS_CACHE_DIR.rglob("*.ts"):
            try:
                st = p.stat()
                total += st.st_size
                files.append((st.st_atime, st.st_size, p))
            except OSError:
                continue
        if total <= HLS_CACHE_MAX_BYTES:
            return
        files.sort(key=lambda x: x[0])
        target_cap = int(HLS_CACHE_MAX_BYTES * 0.75)
        for _, sz, p in files:
            if total <= target_cap:
                break
            try:
                p.unlink()
                total -= sz
            except OSError:
                pass
    except Exception:
        pass


def _render_hls_segment_pyav(
    file_path: str,
    tmp_path: Path,
    start: float,
    seg_len: float,
    has_audio: bool = True,
) -> None:
    """In-process PyAV MPEG-TS HLS segment transcoder fallback when ffmpeg.exe is absent."""
    from fractions import Fraction

    end = start + seg_len
    with av.open(file_path) as in_ctx:
        if not in_ctx.streams.video:
            raise RuntimeError("No video stream found")
        v_in = in_ctx.streams.video[0]
        a_in = in_ctx.streams.audio[0] if (has_audio and in_ctx.streams.audio) else None

        in_w = int(v_in.codec_context.width or 1280)
        in_h = int(v_in.codec_context.height or 720)
        scale = min(1.0, 1280.0 / float(max(in_w, in_h, 1)))
        out_w = max(2, int(in_w * scale) // 2 * 2)
        out_h = max(2, int(in_h * scale) // 2 * 2)

        avg_rate = v_in.average_rate or v_in.base_rate or Fraction(30, 1)
        try:
            fps_val = float(avg_rate)
            if fps_val < 10.0 or fps_val > 60.0:
                fps_frac = Fraction(30, 1)
            else:
                fps_frac = Fraction(avg_rate).limit_denominator(1001)
        except Exception:
            fps_frac = Fraction(30, 1)

        if start > 0.05:
            try:
                in_ctx.seek(int(start * av.time_base), any_frame=False, backward=True)
            except Exception:
                pass

        with av.open(str(tmp_path), mode="w", format="mpegts") as out_ctx:
            v_out = out_ctx.add_stream("libx264", rate=fps_frac)
            v_out.width = out_w
            v_out.height = out_h
            v_out.pix_fmt = "yuv420p"
            v_out.time_base = Fraction(1, 90000)
            v_out.options = {
                "preset": "ultrafast",
                "tune": "zerolatency",
                "crf": "23",
                "g": "30",
            }

            a_out = None
            resampler = None
            if a_in is not None:
                try:
                    a_out = out_ctx.add_stream("aac", rate=44100)
                    a_out.layout = "stereo"
                    a_out.time_base = Fraction(1, 44100)
                    a_out.bit_rate = 128000
                    resampler = av.AudioResampler(format="fltp", layout="stereo", rate=44100)
                except Exception:
                    a_out = None
                    resampler = None

            demux_streams = [v_in] + ([a_in] if a_in is not None and a_out is not None else [])
            last_v_pts = -1
            next_a_pts = int(round(start * 44100))
            v_count = 0
            v_done = False
            a_done = a_out is None

            for packet in in_ctx.demux(demux_streams):
                if packet.dts is None and packet.pts is None and packet.size == 0:
                    continue
                is_video = packet.stream == v_in
                if is_video and v_done:
                    if a_done:
                        break
                    continue
                if not is_video and a_done:
                    if v_done:
                        break
                    continue

                for frame in packet.decode():
                    if frame.pts is not None and packet.stream.time_base is not None:
                        pts_sec = float(frame.pts * packet.stream.time_base)
                    else:
                        pts_sec = start + (v_count / float(fps_frac) if is_video else 0.0)

                    if pts_sec < start - 0.03:
                        continue
                    if pts_sec >= end:
                        if is_video:
                            v_done = True
                        else:
                            a_done = True
                        break

                    if is_video:
                        vf_frame = frame.reformat(width=out_w, height=out_h, format="yuv420p")
                        pts_90k = max(last_v_pts + 1, int(round(pts_sec * 90000)))
                        last_v_pts = pts_90k
                        vf_frame.pts = pts_90k
                        vf_frame.time_base = Fraction(1, 90000)
                        if v_count == 0:
                            vf_frame.pict_type = av.video.frame.PictureType.I
                        else:
                            vf_frame.pict_type = av.video.frame.PictureType.NONE
                        v_count += 1
                        for out_pkt in v_out.encode(vf_frame):
                            out_ctx.mux(out_pkt)
                    elif a_out is not None and resampler is not None:
                        for af in resampler.resample(frame):
                            af.pts = next_a_pts
                            af.time_base = Fraction(1, 44100)
                            next_a_pts += af.samples
                            for out_pkt in a_out.encode(af):
                                out_ctx.mux(out_pkt)

                if v_done and a_done:
                    break

            for out_pkt in v_out.encode(None):
                out_ctx.mux(out_pkt)
            if a_out is not None:
                for out_pkt in a_out.encode(None):
                    out_ctx.mux(out_pkt)


def get_or_render_hls_segment(
    video_id: str,
    file_path: str,
    seg_idx: int,
    duration: float,
    has_audio: bool = True,
    prefetch_next: bool = True,
) -> Path:
    """Transcode/remux a single MPEG-TS segment on demand for universal format playback."""
    seg_dir = HLS_CACHE_DIR / video_id
    seg_dir.mkdir(parents=True, exist_ok=True)
    seg_path = seg_dir / f"seg_{seg_idx:05d}.ts"

    if seg_path.exists() and seg_path.stat().st_size > 0:
        os.utime(seg_path, None)
        if prefetch_next:
            _schedule_prefetch(video_id, file_path, seg_idx + 1, duration, has_audio)
        return seg_path

    lock = _get_seg_lock(video_id, seg_idx)
    with lock:
        if seg_path.exists() and seg_path.stat().st_size > 0:
            os.utime(seg_path, None)
            return seg_path

        start = seg_idx * HLS_SEGMENT_DURATION
        safe_dur = max(float(duration or 0.0), HLS_SEGMENT_DURATION)
        seg_len = min(HLS_SEGMENT_DURATION, max(0.3, safe_dur - start))

        tmp_path = seg_dir / f"seg_{seg_idx:05d}.{os.getpid()}.{threading.get_ident()}.tmp.ts"
        try:
            if FFMPEG_EXE:
                vf = "scale=w='trunc(iw*min(1,1920/max(iw,ih))/2)*2':h='trunc(ih*min(1,1920/max(iw,ih))/2)*2'"
                cmd = [
                    FFMPEG_EXE,
                    "-y",
                    "-hide_banner",
                    "-loglevel", "error",
                    "-ss", f"{start:.3f}",
                    "-i", file_path,
                    "-t", f"{seg_len:.3f}",
                    "-map", "0:v:0",
                    "-map", "0:a:0?",
                    "-vf", vf,
                    "-c:v", "libx264",
                    "-preset", "ultrafast",
                    "-tune", "zerolatency",
                    "-crf", "22",
                    "-pix_fmt", "yuv420p",
                    "-g", "30",
                    "-keyint_min", "30",
                ]
                if has_audio:
                    cmd += ["-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "44100"]
                else:
                    cmd += ["-an"]

                cmd += [
                    "-output_ts_offset", f"{start:.3f}",
                    "-muxdelay", "0",
                    "-f", "mpegts",
                    str(tmp_path),
                ]
                _run_tracked_ffmpeg(cmd, file_path=file_path, video_id=video_id, timeout=30)
            else:
                _render_hls_segment_pyav(file_path, tmp_path, start, seg_len, has_audio=has_audio)

            if tmp_path.exists() and tmp_path.stat().st_size > 0:
                os.replace(tmp_path, seg_path)
            else:
                raise RuntimeError("Empty HLS segment produced")
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass

        _prune_hls_cache_if_needed()

    if prefetch_next:
        _schedule_prefetch(video_id, file_path, seg_idx + 1, duration, has_audio)
    return seg_path


def export_mobile_mp4(video_id: str, file_path: str, has_audio: bool = True) -> Path:
    """Create (and cache) an iOS/Android compatible H.264+AAC MP4 file with faststart for mobile saving."""
    export_dir = HLS_CACHE_DIR / "_exports"
    export_dir.mkdir(parents=True, exist_ok=True)
    out_path = export_dir / f"{video_id}.mp4"
    try:
        src_mtime = os.stat(file_path).st_mtime
        if out_path.is_file() and out_path.stat().st_size > 0 and out_path.stat().st_mtime >= src_mtime:
            os.utime(out_path, None)
            return out_path
    except OSError:
        pass

    lock = _get_seg_lock(f"export:{video_id}", 0)
    with lock:
        if out_path.is_file() and out_path.stat().st_size > 0:
            return out_path
        tmp_path = export_dir / f"{video_id}.{os.getpid()}.{threading.get_ident()}.tmp.mp4"
        try:
            if FFMPEG_EXE:
                cmd = [
                    FFMPEG_EXE,
                    "-y",
                    "-hide_banner",
                    "-loglevel", "error",
                    "-i", file_path,
                    "-map", "0:v:0",
                    "-map", "0:a:0?",
                    "-c:v", "libx264",
                    "-preset", "veryfast",
                    "-crf", "21",
                    "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart",
                ]
                if has_audio:
                    cmd += ["-c:a", "aac", "-b:a", "160k", "-ac", "2", "-ar", "44100"]
                else:
                    cmd += ["-an"]
                cmd.append(str(tmp_path))
                _run_tracked_ffmpeg(cmd, file_path=file_path, video_id=f"export:{video_id}", timeout=300)
            else:
                from fractions import Fraction
                with av.open(file_path) as in_ctx:
                    if not in_ctx.streams.video:
                        raise RuntimeError("No video stream")
                    v_in = in_ctx.streams.video[0]
                    a_in = in_ctx.streams.audio[0] if (has_audio and in_ctx.streams.audio) else None
                    in_w = int(v_in.codec_context.width or 1280)
                    in_h = int(v_in.codec_context.height or 720)
                    scale = min(1.0, 1920.0 / float(max(in_w, in_h, 1)))
                    out_w = max(2, int(in_w * scale) // 2 * 2)
                    out_h = max(2, int(in_h * scale) // 2 * 2)
                    avg_rate = v_in.average_rate or v_in.base_rate or Fraction(30, 1)
                    try:
                        fv = float(avg_rate)
                        fps_frac = Fraction(30, 1) if (fv < 10.0 or fv > 60.0) else Fraction(avg_rate).limit_denominator(1001)
                    except Exception:
                        fps_frac = Fraction(30, 1)

                    with av.open(str(tmp_path), mode="w", format="mp4", options={"movflags": "+faststart"}) as out_ctx:
                        v_out = out_ctx.add_stream("libx264", rate=fps_frac)
                        v_out.width = out_w
                        v_out.height = out_h
                        v_out.pix_fmt = "yuv420p"
                        v_out.time_base = Fraction(1, 90000)
                        v_out.options = {"preset": "veryfast", "crf": "21"}

                        a_out = None
                        resampler = None
                        if a_in is not None:
                            try:
                                a_out = out_ctx.add_stream("aac", rate=44100)
                                a_out.layout = "stereo"
                                a_out.time_base = Fraction(1, 44100)
                                a_out.bit_rate = 160000
                                resampler = av.AudioResampler(format="fltp", layout="stereo", rate=44100)
                            except Exception:
                                a_out = None
                                resampler = None

                        streams = [v_in] + ([a_in] if a_in is not None and a_out is not None else [])
                        last_v_pts = -1
                        next_a_pts = 0
                        v_count = 0
                        for pkt in in_ctx.demux(streams):
                            if pkt.dts is None and pkt.pts is None and pkt.size == 0:
                                continue
                            is_v = pkt.stream == v_in
                            for frame in pkt.decode():
                                if is_v:
                                    vf_frame = frame.reformat(width=out_w, height=out_h, format="yuv420p")
                                    if frame.pts is not None and pkt.stream.time_base is not None:
                                        p90 = int(round(float(frame.pts * pkt.stream.time_base) * 90000))
                                    else:
                                        p90 = int(round((v_count / float(fps_frac)) * 90000))
                                    last_v_pts = max(last_v_pts + 1, p90)
                                    vf_frame.pts = last_v_pts
                                    vf_frame.time_base = Fraction(1, 90000)
                                    vf_frame.pict_type = av.video.frame.PictureType.NONE
                                    v_count += 1
                                    for op in v_out.encode(vf_frame):
                                        out_ctx.mux(op)
                                elif a_out is not None and resampler is not None:
                                    for af in resampler.resample(frame):
                                        af.pts = next_a_pts
                                        af.time_base = Fraction(1, 44100)
                                        next_a_pts += af.samples
                                        for op in a_out.encode(af):
                                            out_ctx.mux(op)

                        for op in v_out.encode(None):
                            out_ctx.mux(op)
                        if a_out is not None:
                            for op in a_out.encode(None):
                                out_ctx.mux(op)

            if tmp_path.exists() and tmp_path.stat().st_size > 0:
                os.replace(tmp_path, out_path)
            else:
                raise RuntimeError("MP4 export produced empty file")
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
    _prune_hls_cache_if_needed()
    return out_path


def _schedule_prefetch(
    video_id: str,
    file_path: str,
    next_idx: int,
    duration: float,
    has_audio: bool,
) -> None:
    if next_idx * HLS_SEGMENT_DURATION >= max(duration, 0.0):
        return
    seg_path = HLS_CACHE_DIR / video_id / f"seg_{next_idx:05d}.ts"
    if seg_path.exists():
        return
    key = (video_id, next_idx)
    with _pending_prefetch_lock:
        if key in _pending_prefetch:
            return
        _pending_prefetch.add(key)

    with _active_ffmpeg_lock:
        scheduled_gen = _video_cancel_gen.get(video_id, 0)

    def _run():
        try:
            with _active_ffmpeg_lock:
                if _video_cancel_gen.get(video_id, 0) != scheduled_gen:
                    return
            get_or_render_hls_segment(
                video_id, file_path, next_idx, duration, has_audio=has_audio, prefetch_next=False
            )
        except Exception:
            pass
        finally:
            with _pending_prefetch_lock:
                _pending_prefetch.discard(key)

    _prefetch_pool.submit(_run)


def _prune_seek_cache_if_needed() -> None:
    try:
        files = []
        total = 0
        for p in SEEK_CACHE_DIR.rglob("*.jpg"):
            try:
                st = p.stat()
                total += st.st_size
                files.append((st.st_atime, st.st_size, p))
            except OSError:
                continue
        if total <= SEEK_CACHE_MAX_BYTES:
            return
        files.sort(key=lambda x: x[0])
        target_cap = int(SEEK_CACHE_MAX_BYTES * 0.7)
        for _, sz, p in files:
            if total <= target_cap:
                break
            try:
                p.unlink()
                total -= sz
            except OSError:
                pass
    except Exception:
        pass


def get_or_create_seek_preview(video_id: str, file_path: str, target_sec: float) -> Optional[Path]:
    """Extract a lightweight 240px JPEG preview frame quantized to 2s buckets using fast in-process PyAV."""
    bucket = max(0, int(round(max(0.0, float(target_sec or 0.0)) / 2.0) * 2))
    vdir = SEEK_CACHE_DIR / video_id
    vdir.mkdir(parents=True, exist_ok=True)
    dest = vdir / f"t_{bucket:06d}.jpg"
    if dest.is_file() and dest.stat().st_size > 0:
        try:
            os.utime(dest, None)
        except OSError:
            pass
        return dest

    lock = _get_thumb_lock(f"seek:{video_id}:{bucket}")
    with lock:
        if dest.is_file() and dest.stat().st_size > 0:
            return dest
        tmp = vdir / f"t_{bucket:06d}.{threading.get_ident()}.tmp.jpg"
        # 1) Fast in-process PyAV decode (avoids spawning external ffmpeg process)
        try:
            with av.open(file_path, mode="r") as container:
                all_v = [s for s in container.streams if s.type == "video"]
                vstreams = [s for s in all_v if not _is_attached_pic(s, all_v)] or all_v
                if vstreams:
                    vs = vstreams[0]
                    vs.thread_type = "AUTO"
                    if bucket > 0:
                        try:
                            container.seek(int(bucket * av.time_base), any_frame=False, backward=True)
                        except Exception:
                            pass
                    for frame in container.decode(vs):
                        _save_pil_thumb(frame.to_image(), tmp, max_dim=240)
                        if tmp.is_file() and tmp.stat().st_size > 0:
                            os.replace(tmp, dest)
                            _prune_seek_cache_if_needed()
                            return dest
                        break
        except Exception:
            pass
        finally:
            if tmp.exists():
                try:
                    tmp.unlink()
                except OSError:
                    pass

        # 2) Optional CLI fallback if ffmpeg exists on system
        if FFMPEG_EXE:
            cmd = [
                FFMPEG_EXE,
                "-y",
                "-hide_banner",
                "-loglevel", "error",
                "-ss", f"{bucket:.2f}",
                "-i", file_path,
                "-frames:v", "1",
                "-vf", "scale='min(240,iw)':-2",
                "-q:v", "6",
                str(tmp),
            ]
            try:
                _run_tracked_ffmpeg(cmd, file_path=file_path, video_id=f"seek:{video_id}", timeout=8)
                if tmp.is_file() and tmp.stat().st_size > 0:
                    os.replace(tmp, dest)
                    _prune_seek_cache_if_needed()
                    return dest
            except Exception:
                pass
            finally:
                if tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
    return None


def cleanup_stale_caches(
    is_desktop_mpv: bool = False,
    active_video_ids: Optional[Set[str]] = None,
    hls_max_age_sec: float = 3600.0,
    orphan_max_age_sec: float = 7 * 86400.0,
) -> Dict[str, int]:
    """Reclaim legacy HLS transcoding segments when libmpv is active, and stale orphan thumbnails."""
    now = time.time()
    hls_removed = 0
    orphan_removed = 0

    if is_desktop_mpv and HLS_CACHE_DIR.exists():
        for p in list(HLS_CACHE_DIR.rglob("*")):
            if p.is_file():
                try:
                    if now - p.stat().st_mtime > hls_max_age_sec:
                        p.unlink()
                        hls_removed += 1
                except OSError:
                    pass
        for d in sorted([x for x in HLS_CACHE_DIR.rglob("*") if x.is_dir()], reverse=True):
            try:
                if not any(d.iterdir()):
                    d.rmdir()
            except OSError:
                pass

    if active_video_ids is not None:
        if THUMBS_DIR.exists():
            for p in list(THUMBS_DIR.glob("*.jpg")):
                vid = p.stem.removesuffix("_cover")
                if vid not in active_video_ids:
                    try:
                        if now - p.stat().st_mtime > orphan_max_age_sec:
                            p.unlink()
                            orphan_removed += 1
                    except OSError:
                        pass
        if SEEK_CACHE_DIR.exists():
            for vdir in list(SEEK_CACHE_DIR.iterdir()):
                if vdir.is_dir() and vdir.name not in active_video_ids:
                    try:
                        if now - vdir.stat().st_mtime > orphan_max_age_sec:
                            shutil.rmtree(vdir, ignore_errors=True)
                            orphan_removed += 1
                    except OSError:
                        pass

    return {"hls_removed": hls_removed, "orphan_removed": orphan_removed}
