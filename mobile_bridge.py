"""
Mobile Companion Bridge: LAN/USB interface discovery, QR PNG generation,
Windows Firewall / ADB reverse helpers, and live Werkzeug remote HTTP server.
"""

from __future__ import annotations

import ipaddress
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from io import BytesIO
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image
from werkzeug.serving import WSGIRequestHandler, make_server

from config import BASE_DIR, IS_MACOS, IS_WINDOWS, PORTABLE_ROOT, VIDEO_EXTENSIONS

_CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class _KeepAliveRequestHandler(WSGIRequestHandler):
    """Use HTTP/1.1 so mobile Wi-Fi browsers reuse persistent TCP connections."""
    protocol_version = "HTTP/1.1"

# ---------------------------------------------------------------------------
# Pure-Python QR Code Generator (ISO 18004, Byte mode, ECC-M, Versions 1..8)
# ---------------------------------------------------------------------------

_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator(ec_len: int) -> List[int]:
    poly = [1]
    for i in range(ec_len):
        nxt = [0] * (len(poly) + 1)
        root = _GF_EXP[i]
        for j, coef in enumerate(poly):
            nxt[j] ^= coef
            nxt[j + 1] ^= _gf_mul(coef, root)
        poly = nxt
    return poly


def _rs_remainder(data: List[int], ec_len: int) -> List[int]:
    gen = _rs_generator(ec_len)
    buf = list(data) + [0] * ec_len
    for i in range(len(data)):
        factor = buf[i]
        if factor != 0:
            for j, g in enumerate(gen):
                buf[i + j] ^= _gf_mul(g, factor)
    return buf[len(data):]


# Version specs for Error Correction Level M:
# version -> (size, total_data_bytes, ec_per_block, g1_blocks, g1_data, g2_blocks, g2_data, align_coords, rem_bits)
_QR_VER_M = {
    1: (21, 16, 10, 1, 16, 0, 0, [], 0),
    2: (25, 28, 16, 1, 28, 0, 0, [6, 18], 7),
    3: (29, 44, 26, 1, 44, 0, 0, [6, 22], 7),
    4: (33, 64, 18, 2, 32, 0, 0, [6, 26], 7),
    5: (37, 86, 24, 2, 43, 0, 0, [6, 30], 7),
    6: (41, 108, 16, 4, 27, 0, 0, [6, 34], 7),
    7: (45, 124, 18, 4, 31, 0, 0, [6, 22, 38], 0),
    8: (49, 154, 22, 2, 38, 2, 39, [6, 24, 42], 0),
}


def _encode_qr_matrix(text: str) -> List[List[int]]:
    raw = text.encode("utf-8")
    # Overhead in Byte mode for V1..V8: 4-bit mode + 8-bit length + 4-bit terminator -> 2 bytes
    needed_bytes = len(raw) + 2
    ver = None
    for v in range(1, 9):
        if needed_bytes <= _QR_VER_M[v][1]:
            ver = v
            break
    if ver is None:
        raw = raw[: _QR_VER_M[8][1] - 2]
        ver = 8

    size, total_data, ec_len, g1_b, g1_d, g2_b, g2_d, align, _rem = _QR_VER_M[ver]

    # Build bitstream: Byte mode (0100), 8-bit byte count, payload bytes, terminator + padding
    bits: List[int] = []

    def _push(val: int, width: int) -> None:
        for shift in range(width - 1, -1, -1):
            bits.append((val >> shift) & 1)

    _push(0b0100, 4)
    _push(len(raw), 8)
    for b in raw:
        _push(b, 8)
    term_len = min(4, total_data * 8 - len(bits))
    _push(0, term_len)
    while len(bits) % 8 != 0:
        bits.append(0)

    codewords: List[int] = []
    for i in range(0, len(bits), 8):
        val = 0
        for b in bits[i : i + 8]:
            val = (val << 1) | b
        codewords.append(val)
    pad_bytes = (0xEC, 0x11)
    pi = 0
    while len(codewords) < total_data:
        codewords.append(pad_bytes[pi % 2])
        pi += 1

    # Split into blocks and compute RS ECC
    data_blocks: List[List[int]] = []
    ecc_blocks: List[List[int]] = []
    idx = 0
    for _ in range(g1_b):
        blk = codewords[idx : idx + g1_d]
        idx += g1_d
        data_blocks.append(blk)
        ecc_blocks.append(_rs_remainder(blk, ec_len))
    for _ in range(g2_b):
        blk = codewords[idx : idx + g2_d]
        idx += g2_d
        data_blocks.append(blk)
        ecc_blocks.append(_rs_remainder(blk, ec_len))

    final_bytes: List[int] = []
    max_d = max(len(b) for b in data_blocks)
    for col in range(max_d):
        for blk in data_blocks:
            if col < len(blk):
                final_bytes.append(blk[col])
    for col in range(ec_len):
        for eblk in ecc_blocks:
            final_bytes.append(eblk[col])

    # Build module grid (-1=unset, 0=light, 1=dark) & function mask
    grid = [[-1] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    def _set_func(r: int, c: int, dark: int) -> None:
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] = dark
            func[r][c] = True

    def _place_finder(top: int, left: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = top + dr, left + dc
                if not (0 <= r < size and 0 <= c < size):
                    continue
                if dr in (-1, 7) or dc in (-1, 7):
                    _set_func(r, c, 0)
                elif dr in (0, 6) or dc in (0, 6) or (2 <= dr <= 4 and 2 <= dc <= 4):
                    _set_func(r, c, 1)
                else:
                    _set_func(r, c, 0)

    _place_finder(0, 0)
    _place_finder(0, size - 7)
    _place_finder(size - 7, 0)

    # Alignment patterns
    for ar in align:
        for ac in align:
            if func[ar][ac]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    dark = 1 if (abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)) else 0
                    _set_func(ar + dr, ac + dc, dark)

    # Timing patterns
    for i in range(8, size - 8):
        bit = 1 if (i % 2 == 0) else 0
        if not func[6][i]:
            _set_func(6, i, bit)
        if not func[i][6]:
            _set_func(i, 6, bit)

    # Dark module & reserve format strips
    _set_func(size - 8, 8, 1)
    for i in range(9):
        if i != 6:
            func[8][i] = True
            func[i][8] = True
    for i in range(8):
        func[8][size - 1 - i] = True
        func[size - 1 - i][8] = True

    # Version info for V >= 7
    if ver >= 7:
        rem = ver
        for _ in range(12):
            rem = (rem << 1) ^ (0x1F25 if (rem >> 11) & 1 else 0)
        vinfo = (ver << 12) | rem
        for i in range(18):
            bit = (vinfo >> i) & 1
            r = i // 3
            c = size - 11 + (i % 3)
            _set_func(r, c, bit)
            _set_func(c, r, bit)

    # Zig-zag data placement
    all_bits: List[int] = []
    for byte in final_bytes:
        for shift in range(7, -1, -1):
            all_bits.append((byte >> shift) & 1)

    bit_idx = 0
    upward = True
    col = size - 1
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for c in (col, col - 1):
                if not func[r][c]:
                    val = all_bits[bit_idx] if bit_idx < len(all_bits) else 0
                    grid[r][c] = val
                    bit_idx += 1
        upward = not upward
        col -= 2

    def _mask_cond(mask: int, r: int, c: int) -> bool:
        if mask == 0:
            return (r + c) % 2 == 0
        if mask == 1:
            return r % 2 == 0
        if mask == 2:
            return c % 3 == 0
        if mask == 3:
            return (r + c) % 3 == 0
        if mask == 4:
            return (r // 2 + c // 3) % 2 == 0
        if mask == 5:
            return (r * c) % 2 + (r * c) % 3 == 0
        if mask == 6:
            return ((r * c) % 2 + (r * c) % 3) % 2 == 0
        return ((r + c) % 2 + (r * c) % 3) % 2 == 0

    def _apply_format(mat: List[List[int]], mask: int) -> None:
        # Level M = 0b00
        fmt_data = (0b00 << 3) | mask
        rem = fmt_data << 10
        for b in range(14, 9, -1):
            if (rem >> b) & 1:
                rem ^= 0x537 << (b - 10)
        fmt = ((fmt_data << 10) | rem) ^ 0x5412
        for i in range(15):
            bit = (fmt >> i) & 1
            # Strip 1 around top-left finder (bit 14 at (8,0) .. bit 0 at (0,8))
            if i >= 9:
                mat[8][14 - i] = bit
            elif i == 8:
                mat[8][7] = bit
            elif i == 7:
                mat[8][8] = bit
            elif i == 6:
                mat[7][8] = bit
            else:
                mat[i][8] = bit

            # Strip 2 bottom-left & top-right (bit 14 at (size-1,8) .. bit 0 at (8,size-1))
            if i >= 8:
                mat[size - 1 - (14 - i)][8] = bit
            else:
                mat[8][size - 1 - i] = bit

    def _penalty(mat: List[List[int]]) -> int:
        score = 0
        for r in range(size):
            run_c = mat[r][0]
            run_l = 1
            for c in range(1, size):
                if mat[r][c] == run_c:
                    run_l += 1
                else:
                    if run_l >= 5:
                        score += 3 + (run_l - 5)
                    run_c = mat[r][c]
                    run_l = 1
            if run_l >= 5:
                score += 3 + (run_l - 5)
        for c in range(size):
            run_c = mat[0][c]
            run_l = 1
            for r in range(1, size):
                if mat[r][c] == run_c:
                    run_l += 1
                else:
                    if run_l >= 5:
                        score += 3 + (run_l - 5)
                    run_c = mat[r][c]
                    run_l = 1
            if run_l >= 5:
                score += 3 + (run_l - 5)
        for r in range(size - 1):
            for c in range(size - 1):
                v = mat[r][c]
                if mat[r][c + 1] == v and mat[r + 1][c] == v and mat[r + 1][c + 1] == v:
                    score += 3
        pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]
        pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
        for r in range(size):
            for c in range(size - 10):
                sl = mat[r][c : c + 11]
                if sl == pat1 or sl == pat2:
                    score += 40
        for c in range(size):
            for r in range(size - 10):
                sl = [mat[r + k][c] for k in range(11)]
                if sl == pat1 or sl == pat2:
                    score += 40
        dark_cnt = sum(sum(row) for row in mat)
        pct = (dark_cnt * 100) // (size * size)
        prev5 = abs(pct - (pct % 5) - 50) // 5
        next5 = abs(pct - (pct % 5) + 5 - 50) // 5
        score += min(prev5, next5) * 10
        return score

    best_mat = None
    best_score = 10**9
    for m in range(8):
        cand = [row[:] for row in grid]
        for r in range(size):
            for c in range(size):
                if not func[r][c] and _mask_cond(m, r, c):
                    cand[r][c] ^= 1
        _apply_format(cand, m)
        sc = _penalty(cand)
        if sc < best_score:
            best_score = sc
            best_mat = cand

    return best_mat or grid


def make_qr_png_bytes(text: str, box_size: int = 8, border: int = 3) -> bytes:
    """Render a crisp white-margin QR Code PNG for mobile scanning."""
    mat = _encode_qr_matrix(text)
    n = len(mat)
    dim = (n + border * 2) * box_size
    img = Image.new("RGB", (dim, dim), (255, 255, 255))
    px = img.load()
    for r in range(n):
        for c in range(n):
            if mat[r][c]:
                y0 = (r + border) * box_size
                x0 = (c + border) * box_size
                for yy in range(y0, y0 + box_size):
                    for xx in range(x0, x0 + box_size):
                        px[xx, yy] = (14, 16, 24)
    buf = BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Network Adapter Discovery (USB Tethering / Wi-Fi / LAN) & ADB Helper
# ---------------------------------------------------------------------------

def _classify_adapter(name: str, ip: str) -> Tuple[str, str, int]:
    """Return (kind, label, sort_priority)."""
    low = (name or "").lower()
    if (
        "apple mobile device" in low
        or "rndis" in low
        or "remote ndis" in low
        or "usb" in low
        or "tethering" in low
        or "iphone" in low
        or "android" in low
        or ip.startswith("172.20.10.")
    ):
        return ("usb", "🔌 USB 有线直连", 0)
    if (
        "vethernet" in low
        or "vmware" in low
        or "virtualbox" in low
        or "vbox" in low
        or "wsl" in low
        or "hyper-v" in low
        or "tailscale" in low
        or "zerotier" in low
        or "wireguard" in low
        or "utun" in low
        or "loopback" in low
        or "bluetooth" in low
        or "蓝牙" in low
    ):
        return ("virtual", "🌐 虚拟/VPN网卡", 3)
    if ip.startswith("192.168.137.") or "wi-fi direct" in low or "hosted network" in low:
        return ("wifi", "📡 电脑移动热点 (Wi-Fi)", 1)
    if (
        "wlan" in low
        or "wi-fi" in low
        or "wifi" in low
        or "wireless" in low
        or "无线" in low
        or "airport" in low
    ):
        return ("wifi", "📶 Wi-Fi 局域网", 1)
    return ("lan", "🖧 有线局域网", 2)


def _discover_ipv4_adapters() -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    seen_ips = set()

    if IS_WINDOWS:
        try:
            proc = subprocess.run(
                ["ipconfig"],
                capture_output=True,
                timeout=3,
                creationflags=_CREATE_NO_WINDOW,
            )
            raw = proc.stdout or b""
            try:
                txt = raw.decode("utf-8")
            except UnicodeDecodeError:
                txt = raw.decode("mbcs", errors="replace")

            cur_name = ""
            for line in txt.splitlines():
                if not line.strip():
                    continue
                if not line[0].isspace() and line.rstrip().endswith(":"):
                    cur_name = line.rstrip()[:-1].strip()
                    continue
                low = line.lower()
                if "ipv4" in low or "ip address" in low:
                    m = re.search(r"(\d{1,3}(?:\.\d{1,3}){3})", line)
                    if not m:
                        continue
                    ip = m.group(1)
                    try:
                        addr = ipaddress.IPv4Address(ip)
                    except ValueError:
                        continue
                    if addr.is_loopback or addr.is_link_local or addr.is_unspecified:
                        continue
                    if ip in seen_ips:
                        continue
                    seen_ips.add(ip)
                    kind, label, prio = _classify_adapter(cur_name, ip)
                    results.append({
                        "ip": ip,
                        "adapter": cur_name or "网络适配器",
                        "kind": kind,
                        "label": label,
                        "priority": prio,
                    })
        except Exception:
            pass
    elif IS_MACOS:
        try:
            out = subprocess.check_output(["ifconfig"], text=True, timeout=3)
            cur_name = ""
            for line in out.splitlines():
                if not line.startswith("\t") and not line.startswith(" ") and ":" in line:
                    cur_name = line.split(":", 1)[0].strip()
                    continue
                m = re.search(r"\binet\s+(\d{1,3}(?:\.\d{1,3}){3})\b", line)
                if not m:
                    continue
                ip = m.group(1)
                try:
                    addr = ipaddress.IPv4Address(ip)
                except ValueError:
                    continue
                if addr.is_loopback or addr.is_link_local or addr.is_unspecified or ip in seen_ips:
                    continue
                seen_ips.add(ip)
                # Map en0/enX via common macOS names
                kind, label, prio = _classify_adapter(cur_name, ip)
                if cur_name == "en0" and kind == "lan":
                    kind, label, prio = ("wifi", "📶 Wi-Fi / 主网卡 (en0)", 1)
                results.append({
                    "ip": ip,
                    "adapter": cur_name,
                    "kind": kind,
                    "label": label,
                    "priority": prio,
                })
        except Exception:
            pass

    if not results:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.connect(("8.8.8.8", 80))
                ip = s.getsockname()[0]
                if ip and not ip.startswith("127.") and ip not in seen_ips:
                    results.append({
                        "ip": ip,
                        "adapter": "默认出口网卡",
                        "kind": "wifi",
                        "label": "📶 局域网默认地址",
                        "priority": 1,
                    })
        except Exception:
            pass

    results.sort(key=lambda item: (item["priority"], item["ip"]))
    return results


def list_network_endpoints(port: int, token: str) -> List[Dict[str, Any]]:
    adapters = _discover_ipv4_adapters()
    endpoints: List[Dict[str, Any]] = []
    for item in adapters:
        ip = item["ip"]
        base_url = f"http://{ip}:{port}/m"
        qr_url = f"{base_url}?t={token}" if token else base_url
        endpoints.append({
            **item,
            "url": base_url,
            "qr_url": qr_url,
        })
    return endpoints


def _find_adb_exe() -> Optional[str]:
    on_path = shutil.which("adb")
    if on_path:
        return on_path
    candidates = [
        BASE_DIR / "lib" / "win" / "adb.exe",
        BASE_DIR / "lib" / "adb" / "adb.exe",
        Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk" / "platform-tools" / "adb.exe",
    ]
    for c in candidates:
        if c.is_file():
            return str(c)
    return None


def get_adb_status() -> Dict[str, Any]:
    adb = _find_adb_exe()
    if not adb:
        return {"available": False, "devices": []}
    try:
        proc = subprocess.run(
            [adb, "devices"],
            capture_output=True,
            text=True,
            timeout=2.5,
            creationflags=_CREATE_NO_WINDOW,
        )
        devices = []
        for line in (proc.stdout or "").splitlines()[1:]:
            parts = line.strip().split()
            if len(parts) >= 2 and parts[1] == "device":
                devices.append(parts[0])
        return {"available": True, "adb_path": adb, "devices": devices}
    except Exception:
        return {"available": True, "adb_path": adb, "devices": []}


def enable_adb_reverse(port: int) -> Dict[str, Any]:
    adb = _find_adb_exe()
    if not adb:
        return {"ok": False, "error": "本机未找到 adb 工具；安卓用户可直接使用「USB 网络共享」连接，无需 ADB"}
    try:
        proc = subprocess.run(
            [adb, "reverse", f"tcp:{port}", f"tcp:{port}"],
            capture_output=True,
            text=True,
            timeout=4,
            creationflags=_CREATE_NO_WINDOW,
        )
        if proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "ADB 反向映射失败").strip()
            return {"ok": False, "error": err}
        return {"ok": True, "port": port}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def get_firewall_status(port: int) -> Dict[str, Any]:
    if not IS_WINDOWS:
        return {"supported": False, "rule_exists": True}
    rule_name = f"VideoBox_Mobile_{port}"
    try:
        proc = subprocess.run(
            ["netsh", "advfirewall", "firewall", "show", "rule", f"name={rule_name}"],
            capture_output=True,
            timeout=2.5,
            creationflags=_CREATE_NO_WINDOW,
        )
        return {"supported": True, "rule_name": rule_name, "rule_exists": proc.returncode == 0}
    except Exception:
        return {"supported": True, "rule_name": rule_name, "rule_exists": False}


def add_firewall_rule_elevated(port: int) -> Dict[str, Any]:
    if not IS_WINDOWS:
        return {"ok": True}
    import ctypes

    rule_name = f"VideoBox_Mobile_{port}"
    # Remove stale rule if any then add inbound TCP allow rule for private/domain/public LAN/USB adapters
    ps_cmd = (
        f"netsh advfirewall firewall delete rule name='{rule_name}' >$null 2>&1; "
        f"netsh advfirewall firewall add rule name='{rule_name}' dir=in action=allow "
        f"protocol=TCP localport={int(port)} profile=private,domain,public"
    )
    try:
        rc = ctypes.windll.shell32.ShellExecuteW(
            None,
            "runas",
            "powershell.exe",
            f'-NoProfile -WindowStyle Hidden -Command "{ps_cmd}"',
            None,
            0,
        )
        if rc <= 32:
            return {"ok": False, "error": "用户取消或权限不足"}
        return {"ok": True, "rule_name": rule_name}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


# ---------------------------------------------------------------------------
# Dedicated Live Remote HTTP Server Manager (0.0.0.0:<remote_port>)
# ---------------------------------------------------------------------------

class RemoteServerManager:
    """Manages an optional 0.0.0.0 Werkzeug HTTP server alongside local desktop localhost."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._server = None
        self._thread: Optional[threading.Thread] = None
        self._port: int = 0
        self._last_error: str = ""
        self._clients_lock = threading.Lock()
        self._clients: Dict[str, Dict[str, Any]] = {}

    def start(self, flask_app, port: int) -> Tuple[bool, str]:
        with self._lock:
            if self._server is not None and self._port == port:
                return True, ""
            if self._server is not None:
                self._stop_locked()

            try:
                srv = make_server(
                    "0.0.0.0",
                    int(port),
                    flask_app,
                    threaded=True,
                    request_handler=_KeepAliveRequestHandler,
                )
            except OSError as exc:
                self._last_error = f"端口 {port} 已被占用或无权监听 ({exc})"
                return False, self._last_error
            except Exception as exc:
                self._last_error = str(exc)
                return False, self._last_error

            self._server = srv
            self._port = int(port)
            self._last_error = ""
            t = threading.Thread(target=srv.serve_forever, daemon=True, name=f"videobox-remote-{port}")
            t.start()
            self._thread = t
            return True, ""

    def _stop_locked(self) -> None:
        srv = self._server
        self._server = None
        self._port = 0
        if srv is not None:
            try:
                srv.shutdown()
            except Exception:
                pass
            try:
                srv.server_close()
            except Exception:
                pass

    def stop(self) -> None:
        with self._lock:
            self._stop_locked()

    def is_running(self) -> bool:
        with self._lock:
            return self._server is not None

    def current_port(self) -> int:
        with self._lock:
            return self._port if self._server is not None else 0

    def last_error(self) -> str:
        with self._lock:
            return self._last_error

    def note_client(self, ip: str, user_agent: str) -> None:
        now = time.time()
        ua = user_agent or ""
        if "iPhone" in ua:
            dev = "iPhone"
        elif "iPad" in ua:
            dev = "iPad"
        elif "Android" in ua:
            dev = "Android 手机"
        else:
            dev = "移动设备"
        key = f"{ip}|{dev}"
        with self._clients_lock:
            self._clients[key] = {
                "ip": ip,
                "device": dev,
                "last_seen": now,
            }
            if len(self._clients) > 24:
                stale = [k for k, v in self._clients.items() if now - v["last_seen"] > 600]
                for k in stale:
                    self._clients.pop(k, None)

    def active_clients(self, max_age_sec: float = 300.0) -> List[Dict[str, Any]]:
        now = time.time()
        with self._clients_lock:
            active = [
                dict(v)
                for v in self._clients.values()
                if now - float(v.get("last_seen", 0)) <= max_age_sec
            ]
        active.sort(key=lambda x: x["last_seen"], reverse=True)
        return active


# ---------------------------------------------------------------------------
# PC Directory Browser for Remote Box Addition (Mobile Companion)
# ---------------------------------------------------------------------------

_SKIP_DIR_NAMES = {
    "$recycle.bin",
    "system volume information",
    "recovery",
    "$windows.~bt",
    "__pycache__",
    ".git",
    "node_modules",
}


def list_pc_directory(dir_path: str = "") -> Dict[str, Any]:
    """List PC drives/shortcuts (when dir_path is empty) or subdirectories + video count."""
    raw = (dir_path or "").strip()
    if not raw:
        items: List[Dict[str, Any]] = []
        seen = set()

        def _add_root(label: str, path_obj: Path, kind: str = "shortcut") -> None:
            try:
                p_str = str(path_obj.resolve()) if path_obj.exists() else str(path_obj)
            except Exception:
                p_str = str(path_obj)
            norm = os.path.normcase(p_str)
            if norm in seen or not os.path.isdir(p_str):
                return
            seen.add(norm)
            items.append({"name": label, "path": p_str, "kind": kind})

        _add_root(f"📦 VideoBox 所在目录 ({PORTABLE_ROOT.name})", PORTABLE_ROOT, "shortcut")
        home = Path.home()
        _add_root("🎬 本机视频目录 (Videos)", home / "Videos", "shortcut")
        _add_root("📥 本机下载目录 (Downloads)", home / "Downloads", "shortcut")

        if IS_WINDOWS:
            import ctypes
            try:
                mask = ctypes.windll.kernel32.GetLogicalDrives()
                for i in range(26):
                    if mask & (1 << i):
                        drv = f"{chr(65 + i)}:\\"
                        if os.path.isdir(drv):
                            _add_root(f"💾 本地磁盘 ({drv[:2]})", Path(drv), "drive")
            except Exception:
                pass
        else:
            _add_root("🏠 用户主目录", home, "shortcut")
            vols = Path("/Volumes")
            if vols.is_dir():
                for child in sorted(vols.iterdir()):
                    if child.is_dir():
                        _add_root(f"💾 {child.name}", child, "drive")
            _add_root("根目录 /", Path("/"), "drive")

        return {
            "current_path": "",
            "parent_path": "",
            "direct_video_count": 0,
            "dirs": items,
        }

    target = os.path.abspath(os.path.normpath(raw))
    if not os.path.isdir(target):
        raise FileNotFoundError("电脑端目录不存在或无法访问")

    parent_p = os.path.dirname(target.rstrip("\\/")) if len(target.rstrip("\\/")) > 2 else ""
    if IS_WINDOWS and re.match(r"^[A-Za-z]:\\?$", target):
        parent_p = ""
    elif not IS_WINDOWS and target == "/":
        parent_p = ""

    dirs: List[Dict[str, Any]] = []
    direct_videos = 0
    try:
        with os.scandir(target) as it:
            for entry in it:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        name = entry.name
                        if name.startswith(".") or name.lower() in _SKIP_DIR_NAMES:
                            continue
                        dirs.append({
                            "name": name,
                            "path": entry.path,
                            "kind": "dir",
                        })
                    elif entry.is_file(follow_symlinks=False):
                        ext = os.path.splitext(entry.name)[1].lower()
                        if ext in VIDEO_EXTENSIONS:
                            direct_videos += 1
                except OSError:
                    continue
    except PermissionError as exc:
        raise PermissionError(f"无权访问目录: {exc}")

    dirs.sort(key=lambda d: d["name"].lower())
    return {
        "current_path": target,
        "parent_path": parent_p,
        "direct_video_count": direct_videos,
        "dirs": dirs[:500],
    }
