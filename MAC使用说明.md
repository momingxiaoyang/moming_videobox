# VideoBox 跨平台（Windows + macOS）便携使用说明

整个 `VideoBox` 文件夹已使用**相对路径**关联上级目录中的所有视频，因此只要将整个父目录（例如 `secert/`）完整复制到其他 Windows 电脑、Mac 电脑或移动硬盘中，所有**收纳箱、收藏夹、点赞、评论、视频别名、旋转方向、封面缓存与播放设置**均可直接保留运行。

---

## 一、在 Mac 上如何使用（Mac 版）

### 方式 A：双击 `VideoBox_Mac.command`（推荐首次使用）
1. 将整个视频目录（包含 `VideoBox` 文件夹及各视频子文件夹）复制到 Mac 任意位置，或外接移动硬盘直接挂载到 Mac。
2. 由于跨系统复制（如 NTFS/exFAT U盘）可能会丢失可执行权限，首次运行前请打开 Mac「终端」，输入（或直接拖入）以下命令并回车：
   ```bash
   bash "/你的目录/VideoBox/VideoBox_Mac.command"
   ```
3. 首次启动会自动检测本机 `python3`，若缺少依赖会在 `VideoBox/.venv_mac` 内自动安装（仅首次需要联网配置一次，之后可完全离线运行），并顺便自动赋予 `VideoBox_Mac.command` 和 `VideoBox.app` 可执行权限。
4. 之后在 Mac 访达（Finder）中直接双击 **`VideoBox.app`** 或 **`VideoBox_Mac.command`** 即可启动桌面应用。

### macOS 提示说明
- **若提示「无法打开，因为无法验证开发者」**：在 Finder 中 **按住 Control 点击（右键）`VideoBox_Mac.command` 或 `VideoBox.app` -> 选择「打开」** 即可放行。
- **若系统未安装 Python 3**：请先安装 Homebrew（或从 python.org 下载 macOS Python 3.10+）：
  ```bash
  brew install python ffmpeg
  ```
- **独立环境**：Mac 版依赖默认保存在 `VideoBox/.venv_mac`，与 Windows 完全隔离，互不干扰。

---

## 二、在 Windows 上如何使用

- 直接双击 **`启动刷视频App.bat`**，或通过 `Win + S` 搜索 **`VideoBox`** 启动。
- 文件夹内的所有视频收纳箱均以 `../...` 相对路径保存，换盘符或复制到其他 Windows 电脑后无需重新导入。
