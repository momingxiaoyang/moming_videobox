#!/bin/bash
set -e

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

# Restore executable flags cleanly if copied across Windows NTFS/exFAT
chmod +x "$APP_DIR/VideoBox_Mac.command" "$APP_DIR/VideoBox.app/Contents/MacOS/VideoBox" 2>/dev/null || true

find_python() {
    for candidate in         "/opt/homebrew/bin/python3"         "/usr/local/bin/python3"         "$(command -v python3 2>/dev/null || true)"         "/usr/bin/python3"; do
        if [ -n "$candidate" ] && [ -x "$candidate" ]; then
            echo "$candidate"
            return 0
        fi
    done
    return 1
}

VENV_PY="$APP_DIR/.venv_mac/bin/python"
if [ -x "$VENV_PY" ]; then
    exec "$VENV_PY" "$APP_DIR/app.py" "$@"
fi

SYS_PY="$(find_python || true)"
if [ -z "$SYS_PY" ]; then
    echo "[VideoBox] 未检测到 Python 3，请先运行: brew install python ffmpeg"
    osascript -e 'display alert "未检测到 Python 3" message "请先在终端安装 Python 3（例如: brew install python ffmpeg）后再启动 VideoBox。" as warning' 2>/dev/null || true
    exit 1
fi

if "$SYS_PY" -c "import flask, av, PIL, imageio_ffmpeg" 2>/dev/null; then
    exec "$SYS_PY" "$APP_DIR/app.py" "$@"
fi

echo "[VideoBox] 首次在 Mac 运行，正在准备独立环境 (.venv_mac)..."
"$SYS_PY" -m venv "$APP_DIR/.venv_mac"
"$APP_DIR/.venv_mac/bin/python" -m pip install --upgrade pip
"$APP_DIR/.venv_mac/bin/pip" install -r "$APP_DIR/requirements.txt"
exec "$APP_DIR/.venv_mac/bin/python" "$APP_DIR/app.py" "$@"
