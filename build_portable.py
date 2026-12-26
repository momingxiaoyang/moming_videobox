#!/usr/bin/env python3
"""
VideoBox Standalone Green Portable Packager (Windows x64).

Builds a self-contained portable directory (default: ./dist/VideoBox_Portable)
using the official Python 3.12 Embeddable package + binary wheels + libmpv-2.dll
so VideoBox.exe runs on any Windows 10/11 PC without pre-installed Python or Anaconda.

Also supports `--in-place-runtime` to install the embeddable runtime directly into
`./runtime` alongside the working directory.
"""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_PY_VERSION = "3.12.8"
EMBED_URL_TEMPLATE = (
    "https://www.python.org/ftp/python/{ver}/python-{ver}-embed-amd64.zip"
)

ROOT_FILES = [
    "app.py",
    "config.py",
    "media.py",
    "mpv_host.py",
    "storage.py",
    "window_host.py",
    "register_windows_assoc.py",
    "build_portable.py",
    "requirements.txt",
    "VideoBox.exe",
    "VideoBoxLauncher.cs",
    "README.md",
    "CHANGELOG.md",
    "启动刷视频App.bat",
    "设为Windows视频打开方式_注册.bat",
    "取消Windows打开方式关联_卸载.bat",
]

ROOT_DIRS = [
    "templates",
    "static",
]


def download_embed_python(py_version: str, cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    zip_name = f"python-{py_version}-embed-amd64.zip"
    cached_zip = cache_dir / zip_name
    if cached_zip.exists() and cached_zip.stat().st_size > 5 * 1024 * 1024:
        print(f"[build_portable] Using cached embeddable Python: {cached_zip}")
        return cached_zip

    url = EMBED_URL_TEMPLATE.format(ver=py_version)
    print(f"[build_portable] Downloading {url} ...")
    tmp_zip = cache_dir / f"{zip_name}.tmp"
    urllib.request.urlretrieve(url, tmp_zip)
    tmp_zip.replace(cached_zip)
    print(f"[build_portable] Downloaded -> {cached_zip} ({cached_zip.stat().st_size:,} bytes)")
    return cached_zip


def prepare_embed_runtime(runtime_dir: Path, zip_path: Path, py_version: str) -> None:
    if runtime_dir.exists():
        print(f"[build_portable] Cleaning existing runtime dir: {runtime_dir}")
        shutil.rmtree(runtime_dir)
    runtime_dir.mkdir(parents=True, exist_ok=True)

    print(f"[build_portable] Extracting embeddable Python into {runtime_dir} ...")
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(runtime_dir)

    major_minor = "".join(py_version.split(".")[:2])  # e.g. "312"
    pth_file = runtime_dir / f"python{major_minor}._pth"
    pth_lines = [
        f"python{major_minor}.zip",
        ".",
        r"Lib\site-packages",
        "..",
        "",
        "import site",
        "",
    ]
    pth_file.write_text("\n".join(pth_lines), encoding="utf-8")
    print(f"[build_portable] Configured {pth_file.name}")

    site_packages = runtime_dir / "Lib" / "site-packages"
    site_packages.mkdir(parents=True, exist_ok=True)

    req_file = BASE_DIR / "requirements.txt"
    pip_cmd = [
        sys.executable,
        "-m",
        "pip",
        "install",
        "--ignore-installed",
        "--no-warn-script-location",
        "--target",
        str(site_packages),
        "-r",
        str(req_file),
    ]
    print("[build_portable] Installing dependencies into runtime/Lib/site-packages ...")
    subprocess.run(pip_cmd, check=True)

    # Prune heavy pip/dist-info clutter if harmless, keep package metadata needed by importlib.metadata
    pycache_count = 0
    for pycache in runtime_dir.rglob("__pycache__"):
        if pycache.is_dir():
            shutil.rmtree(pycache, ignore_errors=True)
            pycache_count += 1
    print(f"[build_portable] Cleaned {pycache_count} __pycache__ folders in runtime")


def copy_app_payload(dest_dir: Path) -> None:
    print(f"[build_portable] Copying VideoBox application files into {dest_dir} ...")
    dest_dir.mkdir(parents=True, exist_ok=True)

    for rel in ROOT_FILES:
        src = BASE_DIR / rel
        if src.exists():
            shutil.copy2(src, dest_dir / rel)

    for d in ROOT_DIRS:
        src_dir = BASE_DIR / d
        dst_dir = dest_dir / d
        if dst_dir.exists():
            shutil.rmtree(dst_dir)
        if src_dir.exists():
            shutil.copytree(
                src_dir,
                dst_dir,
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "*.pyo"),
            )

    # Copy Windows libmpv DLLs and RNNoise audio denoise models
    src_lib_win = BASE_DIR / "lib" / "win"
    dst_lib_win = dest_dir / "lib" / "win"
    dst_lib_win.mkdir(parents=True, exist_ok=True)
    if src_lib_win.exists():
        for item in src_lib_win.iterdir():
            if item.is_file():
                shutil.copy2(item, dst_lib_win / item.name)

    src_models = BASE_DIR / "lib" / "models"
    dst_models = dest_dir / "lib" / "models"
    if src_models.exists():
        dst_models.mkdir(parents=True, exist_ok=True)
        for item in src_models.iterdir():
            if item.is_file():
                shutil.copy2(item, dst_models / item.name)

    # Ensure clean empty data directory (zero personal library leak)
    (dest_dir / "data").mkdir(parents=True, exist_ok=True)


def verify_isolated_runtime(target_root: Path) -> None:
    py_exe = target_root / "runtime" / "python.exe"
    pyw_exe = target_root / "runtime" / "pythonw.exe"
    if not py_exe.exists() or not pyw_exe.exists():
        raise RuntimeError(f"Missing runtime python executables under {target_root / 'runtime'}")

    check_code = (
        "import sys; "
        "import config, storage, media, mpv_host, app; "
        "import flask, webview, clr, av, PIL; "
        "assert mpv_host.is_mpv_available(), 'libmpv not loaded'; "
        "print('ISOLATED_OK', sys.executable, len(sys.path), mpv_host.is_mpv_available())"
    )
    clean_env = {
        "SystemRoot": os.environ.get("SystemRoot", r"C:\Windows"),
        "WINDIR": os.environ.get("WINDIR", r"C:\Windows"),
        "TEMP": os.environ.get("TEMP", tempfile.gettempdir()),
        "TMP": os.environ.get("TMP", tempfile.gettempdir()),
        "USERPROFILE": os.environ.get("USERPROFILE", ""),
        "APPDATA": os.environ.get("APPDATA", ""),
        "LOCALAPPDATA": os.environ.get("LOCALAPPDATA", ""),
        "PATH": f"{target_root / 'runtime'};{os.environ.get('SystemRoot', r'C:\\Windows')}\\System32",
        "PYTHONNOUSERSITE": "1",
    }
    print(f"[build_portable] Verifying isolated runtime imports in {target_root} ...")
    res = subprocess.run(
        [str(py_exe), "-c", check_code],
        cwd=str(target_root),
        env=clean_env,
        capture_output=True,
        text=True,
        check=True,
    )
    print("[build_portable]", res.stdout.strip())


def main() -> int:
    parser = argparse.ArgumentParser(description="Build standalone green portable VideoBox package")
    parser.add_argument(
        "--dest",
        default=str(BASE_DIR / "dist" / "VideoBox_Portable"),
        help="Destination directory for portable bundle",
    )
    parser.add_argument(
        "--in-place-runtime",
        action="store_true",
        help="Install runtime/ directly inside the current VideoBox folder instead of building dist/",
    )
    parser.add_argument(
        "--python-version",
        default=DEFAULT_PY_VERSION,
        help="Official Windows embeddable Python 3.12 version (default: 3.12.8)",
    )
    args = parser.parse_args()

    cache_dir = Path(tempfile.gettempdir()) / "videobox_portable_cache"
    zip_path = download_embed_python(args.python_version, cache_dir)

    if args.in_place_runtime:
        target_root = BASE_DIR
        prepare_embed_runtime(target_root / "runtime", zip_path, args.python_version)
    else:
        target_root = Path(args.dest).resolve()
        copy_app_payload(target_root)
        prepare_embed_runtime(target_root / "runtime", zip_path, args.python_version)

    verify_isolated_runtime(target_root)

    # Calculate final size
    total_bytes = sum(p.stat().st_size for p in target_root.rglob("*") if p.is_file())
    print(f"[build_portable] DONE! Bundle ready at: {target_root}")
    print(f"[build_portable] Total portable size: {total_bytes / (1024 * 1024):.1f} MB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
