import argparse
import ctypes
import os
import shutil
import subprocess
import sys
from pathlib import Path

from config import BASE_DIR, VIDEO_EXTENSIONS

PROG_ID = "VideoBox.VideoFile"
APP_EXE_REG = r"Software\Classes\Applications\VideoBox.exe"
APP_KEY = r"Software\VideoBox"
CAP_KEY = r"Software\VideoBox\Capabilities"
REG_APPS_KEY = r"Software\RegisteredApplications"
THUMB_SHELL_EX_GUID = "{e357fccd-a995-4576-b01f-234630154e96}"
ICAROS_THUMB_CLSID = "{c5aec3ec-e812-4677-a9a7-4fee1f9aa000}"
APP_NAME = "VideoBox 视频收纳箱"
APP_DESC = "全格式本地短视频收纳箱播放器（支持任意格式、小窗多开、长按倍速、收藏点赞评论）"


def _find_pythonw() -> str:
    exe = Path(sys.executable)
    cand = exe.with_name("pythonw.exe")
    if cand.is_file():
        return str(cand)
    found = shutil.which("pythonw")
    if found and "\\Microsoft\\WindowsApps\\" not in found:
        return found
    return str(exe)


def _notify_shell() -> None:
    try:
        ctypes.windll.shell32.SHChangeNotify(0x08000000, 0x0000, None, None)
    except Exception:
        pass
    try:
        subprocess.run(
            ["ie4uinit.exe", "-show"],
            capture_output=True,
            timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except Exception:
        pass


def _delete_tree(winreg, root, subkey: str) -> None:
    try:
        with winreg.OpenKey(root, subkey, 0, winreg.KEY_ALL_ACCESS) as key:
            while True:
                try:
                    child = winreg.EnumKey(key, 0)
                    _delete_tree(winreg, root, f"{subkey}\\{child}")
                except OSError:
                    break
        winreg.DeleteKey(root, subkey)
    except FileNotFoundError:
        pass
    except OSError:
        pass


def _is_icaros_installed(winreg) -> bool:
    for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            with winreg.OpenKey(hive, f"SOFTWARE\\Classes\\CLSID\\{ICAROS_THUMB_CLSID}"):
                return True
        except OSError:
            pass
    return False


def register(root=None) -> dict:
    import winreg

    if root is None:
        root = winreg.HKEY_CURRENT_USER

    pyw_exe = _find_pythonw()
    try:
        (BASE_DIR / ".win_pythonw.txt").write_text(pyw_exe, encoding="utf-8")
    except OSError:
        pass

    app_py = str((BASE_DIR / "app.py").resolve())
    ico_path = str((BASE_DIR / "static" / "videobox.ico").resolve())
    launcher_exe = (BASE_DIR / "VideoBox.exe").resolve()

    if launcher_exe.is_file():
        open_cmd = f'"{launcher_exe}" "%1"'
        icon_ref = f"{launcher_exe},0"
    else:
        open_cmd = f'"{pyw_exe}" "{app_py}" "%1"'
        icon_ref = f"{ico_path},0"

    # 1. ProgID definition (with DefaultIcon, Application subkey, PerceivedType, and shell Icon for Windows 10/11 Open With)
    with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}") as k:
        winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "VideoBox 视频文件")
        winreg.SetValueEx(k, "FriendlyTypeName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "PerceivedType", 0, winreg.REG_SZ, "video")
    with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}\\DefaultIcon") as k:
        winreg.SetValueEx(k, "", 0, winreg.REG_SZ, icon_ref)
    with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}\\Application") as k:
        winreg.SetValueEx(k, "ApplicationName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "ApplicationDescription", 0, winreg.REG_SZ, APP_DESC)
        winreg.SetValueEx(k, "ApplicationIcon", 0, winreg.REG_SZ, icon_ref)
    with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}\\shell\\open") as k:
        winreg.SetValueEx(k, "FriendlyAppName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "Icon", 0, winreg.REG_SZ, icon_ref)
    with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}\\shell\\open\\command") as k:
        winreg.SetValueEx(k, "", 0, winreg.REG_SZ, open_cmd)

    # 2. Applications\VideoBox.exe entry (ensures Windows Explorer shows embedded VideoBox icon cleanly)
    with winreg.CreateKey(root, APP_EXE_REG) as k:
        winreg.SetValueEx(k, "FriendlyAppName", 0, winreg.REG_SZ, APP_NAME)
    with winreg.CreateKey(root, f"{APP_EXE_REG}\\DefaultIcon") as k:
        winreg.SetValueEx(k, "", 0, winreg.REG_SZ, icon_ref)
    with winreg.CreateKey(root, f"{APP_EXE_REG}\\shell\\open") as k:
        winreg.SetValueEx(k, "FriendlyAppName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "Icon", 0, winreg.REG_SZ, icon_ref)
    with winreg.CreateKey(root, f"{APP_EXE_REG}\\shell\\open\\command") as k:
        winreg.SetValueEx(k, "", 0, winreg.REG_SZ, open_cmd)

    # 3. Capabilities & Default Apps registration
    with winreg.CreateKey(root, CAP_KEY) as k:
        winreg.SetValueEx(k, "ApplicationName", 0, winreg.REG_SZ, APP_NAME)
        winreg.SetValueEx(k, "ApplicationDescription", 0, winreg.REG_SZ, APP_DESC)
        winreg.SetValueEx(k, "ApplicationIcon", 0, winreg.REG_SZ, icon_ref)

    exts = sorted(VIDEO_EXTENSIONS)
    with winreg.CreateKey(root, f"{CAP_KEY}\\FileAssociations") as k:
        for ext in exts:
            winreg.SetValueEx(k, ext, 0, winreg.REG_SZ, PROG_ID)

    with winreg.CreateKey(root, REG_APPS_KEY) as k:
        winreg.SetValueEx(k, "VideoBox", 0, winreg.REG_SZ, CAP_KEY)

    # 4. OpenWithProgids so VideoBox shows up immediately in right-click "Open with"
    icaros_active = _is_icaros_installed(winreg)
    for ext in exts:
        with winreg.CreateKey(root, f"Software\\Classes\\{ext}\\OpenWithProgids") as k:
            winreg.SetValueEx(k, PROG_ID, 0, winreg.REG_SZ, "")
        if icaros_active:
            with winreg.CreateKey(root, f"Software\\Classes\\{ext}\\ShellEx\\{THUMB_SHELL_EX_GUID}") as k:
                winreg.SetValueEx(k, "", 0, winreg.REG_SZ, ICAROS_THUMB_CLSID)

    # 5. If Icaros FFmpeg Thumbnail Provider is installed, bind it to VideoBox.VideoFile & all video formats
    if icaros_active:
        with winreg.CreateKey(root, f"Software\\Classes\\{PROG_ID}\\ShellEx\\{THUMB_SHELL_EX_GUID}") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, ICAROS_THUMB_CLSID)
        with winreg.CreateKey(root, r"Software\Icaros") as k:
            winreg.SetValueEx(k, "Cache", 0, winreg.REG_DWORD, 2)
            winreg.SetValueEx(k, "FrameThresh", 0, winreg.REG_DWORD, 8)
            winreg.SetValueEx(k, "UseCoverArt", 0, winreg.REG_DWORD, 1)

    _notify_shell()
    return {"command": open_cmd, "icon": icon_ref, "extensions": len(exts), "icaros_thumb": icaros_active}


def unregister(root=None) -> None:
    import winreg

    if root is None:
        root = winreg.HKEY_CURRENT_USER

    for ext in VIDEO_EXTENSIONS:
        try:
            with winreg.OpenKey(root, f"Software\\Classes\\{ext}\\OpenWithProgids", 0, winreg.KEY_SET_VALUE) as k:
                winreg.DeleteValue(k, PROG_ID)
        except OSError:
            pass
        try:
            with winreg.OpenKey(root, f"Software\\Classes\\{ext}\\ShellEx\\{THUMB_SHELL_EX_GUID}", 0, winreg.KEY_READ) as k:
                val, _ = winreg.QueryValueEx(k, "")
            if str(val).lower() == ICAROS_THUMB_CLSID.lower():
                _delete_tree(winreg, root, f"Software\\Classes\\{ext}\\ShellEx\\{THUMB_SHELL_EX_GUID}")
        except OSError:
            pass

    try:
        with winreg.OpenKey(root, REG_APPS_KEY, 0, winreg.KEY_SET_VALUE) as k:
            winreg.DeleteValue(k, "VideoBox")
    except OSError:
        pass

    _delete_tree(winreg, root, APP_KEY)
    _delete_tree(winreg, root, APP_EXE_REG)
    _delete_tree(winreg, root, f"Software\\Classes\\{PROG_ID}")
    _notify_shell()


def main() -> None:
    if os.name != "nt":
        print("此脚本仅用于 Windows 文件关联注册。")
        return
    parser = argparse.ArgumentParser(description="注册/取消 VideoBox 作为 Windows 视频打开方式与默认播放器")
    parser.add_argument("--unregister", action="store_true", help="取消 Windows 视频打开方式关联")
    args = parser.parse_args()

    if args.unregister:
        unregister()
        print("已取消 VideoBox 的 Windows 视频文件打开方式关联。")
    else:
        info = register()
        print("成功注册 VideoBox 为 Windows 视频打开方式与默认应用候选！")
        print(f"启动命令: {info['command']}")
        print(f"应用图标: {info['icon']}")
        print(f"已关联视频格式数: {info['extensions']} 种")
        print(f"FFmpeg 缩略图扩展 (Icaros): {'已激活（全格式/HEVC 支持系统封面缩略图）' if info['icaros_thumb'] else '未安装（使用系统自带缩略图）'}")


if __name__ == "__main__":
    main()
