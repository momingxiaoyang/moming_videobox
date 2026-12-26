<div align="center">

# 🎬 VideoBox · 视频收纳箱

**全格式 · `libmpv` GPU 硬解 · 短视频刷片式本地视频管理与桌面播放器**

![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20%7C%20macOS-1f212e?style=flat-square&logo=windows)
![Engine](https://img.shields.io/badge/Engine-libmpv%20%2B%20PyAV%20%2B%20Edge%20WebView2-fe2c55?style=flat-square)
![Portable](https://img.shields.io/badge/Portable%20Bundle-244.1%20MB%20Zero--Install-2ea44f?style=flat-square)
![Formats](https://img.shields.io/badge/Video%20Formats-32%2B%20Native-3b82f6?style=flat-square)

支持以文件夹为「收纳箱」组织海量本地视频，通过 **Windows 原生暗色无边框窗体 + `libmpv` GPU 硬件解码** 实现即点即播、零转码毫秒拖拽、多开独立小窗与短视频沉浸刷片体验。

</div>

---

## 📸 界面预览（图文展示）

### 1. 主界面 & 一体化暗色无边框窗体
> 定制 `34px` 暗色玻璃标题栏与四周微光描边（彻底告别 Windows 浅色系统白条），左侧支持随机刷、全局搜索、收藏夹、最近播放与深层子目录自动发现。

![VideoBox 主界面收纳箱概览](docs/images/overview.png)

### 2. 沉浸刷片播放器 & 实时画面色彩/字幕/降噪控制
> 支持滚轮 / `↑` `↓` 刷片、`A-B` 片段循环、多音轨/字幕轨切换、单视频记忆旋转/拉伸压缩、硬件级亮度/对比度/饱和度微调，以及鼠标静止自动隐藏控制栏与光标。

![VideoBox 播放器 HUD 与实时调色面板](docs/images/player_hud.png)

### 3. 统一设置中心 & 运行环境诊断
> 一站式开关自动隐藏 HUD、断点续播（默认关闭）、进度条 PyAV 悬停缩略图预览、实时降噪、Windows 托盘常驻秒唤醒、系统关联注册及一键缓存清理。

![VideoBox 设置中心与环境诊断](docs/images/settings_modal.png)

---

## 📦 应用体量与存储开销（实测）

| 组成部分 | 文件数 | 实测占用 | 说明 |
| --- | :---: | :---: | --- |
| **应用源码、UI 与启动器**<br>（`.py` / `VideoBox.exe` / `static/` / `templates/` / `VideoBox.app`） | 36 | **`~1.16 MB`** | 前端页面、模块化脚本、Flask 服务与 C# 原生启动器 |
| **原生播放与 AI 降噪引擎**<br>（`lib/win/libmpv-2.dll` + `lib/models/bd.rnnn`） | 2 | **`117.84 MB`** | `libmpv` GPU 硬解核心 + 开源 `RNNoise` 模型（`~293 KB`） |
| **洁净应用本体小计**（不含个人库与打包目录） | 38 | **`119.00 MB`** | 源码与原生媒体运行库本体 |
| **个人媒体库元数据与缩略图缓存**（`data/`） | 按片量 | 按片量增长 | 示例实测：`71` 个收纳箱 / `4,955` 个视频仅占 **`58.31 MB`**（启动自动回收旧版 `hls_cache` 与过期孤立缓存） |
| **独立绿色免装分发包**（`dist/VideoBox_Portable/`） | 837 | **`244.09 MB`** | 内置完整 Python 3.12 Embeddable + 所有运行依赖 + `libmpv`（已用 PyAV 替代双份 FFmpeg 瘦身 **`~100.5 MB`**），**无需安装 Python/Anaconda**，整包复制双击即用 |

---

## 🏗 技术架构与运行流程

```mermaid
flowchart LR
    Explorer["Windows 资源管理器 / 双击视频 / 拖入文件"] --> Launcher["VideoBox.exe (C# 原生启动器)\n优先加载 ./runtime · 消除转圈 · 单实例热转发"]
    Launcher --> App["app.py (Flask 轻量后端)"]
    App --> WinHost["window_host.py\n暗色无边框标题栏 · 8向缩放 · 托盘常驻"]
    App --> Store["storage.py\n分箱记忆缓存 · 相对路径 · 偏好与社交记录"]
    App --> Media["media.py (PyAV 进程内抽帧)\n缩略图 · 进度条预览 · 过期缓存自动回收"]
    App --> MpvHost["mpv_host.py -> libmpv GPU 硬解\nA-B循环 · 旋转/拉伸 · 调色 · 音轨字幕 · RNNoise"]
    WinHost --> WebView["Edge WebView2 透明交互层\n(vb_window.js + app.js + mini_player.html)"]
    MpvHost -. "HWND 透明叠层渲染" .-> WebView
```

---

## ✨ 全功能一览

### 1. `libmpv` 原生硬解 · 零转码毫秒响应
- **32+ 全格式即点即播**：原生支持 `.mp4`、`.mkv`、`.avi`、`.flv`、`.mov`、`.wmv`、`.rmvb`、`.ts`、`.webm`、`.m2ts` 等格式（含 HEVC/H.265、AV1），通过 `D3D11VA` / `VideoToolbox` GPU 硬件加速直出；无 `libmpv` 或 `--web` 浏览器模式下自动回退 HLS/HTML5。
- **双击秒开 & 轻量预起播**：从外部双击视频启动时跳过冗长开场遮罩，窗体显示瞬间同步预加载 `libmpv` 并走轻量 `/api/player-config`（跳过后台多箱扫描）。
- **进程内 PyAV 进度条悬停预览**：悬停进度条实时提取 2 秒量化预览帧，无需拉起外部 `ffmpeg.exe` 子进程，预览响应快且智能 LRU 控容。

### 2. 短视频刷片、多开小窗与观影控制
- **沉浸式刷片 & 随机刷**：滚轮 / `↑` `↓` 快速切集；左上角「🎲 随机刷」支持右键管理参与抽片的收纳箱，并记忆历史队列（上滑准确回到刚才看过的视频）。
- **多开独立小窗**：右下角或右键视频均可弹出独立小窗并行播放，支持窗口置顶、独立倍速/旋转/降噪/点赞/收藏，支持 `↑`/`↓` 键与鼠标滚轮调节音量。
- **单视频记忆级画面调节**：
  - **多方位旋转**：`0° / 90° / 180° / 270°`（快捷键 `R`）。
  - **拉伸与压缩矫正**：支持横向宽度（`40%~250%`）、纵向高度（`40%~250%`）微调及 `原比例 / 16:9 / 4:3 / 9:16 / 21:9` 一键 preset。
  - **实时画面色彩**：支持硬件实时调节**亮度、对比度、饱和度**（`-50 ~ +50`），单视频持久化保存。
  - **自适应视口**：智能自适应（`contain`）、铺满窗口（`cover`）、拉伸铺满（`fill`）、原始尺寸（`original`）及 `50%~200%` 自由缩放。
- **字幕、音轨、A-B 循环与环境降噪**：
  - **音轨/字幕**：自动匹配同目录 `.srt/.ass/.vtt`（`sub-auto=fuzzy`）并支持直接**拖入外挂字幕**；底栏「💬 字幕/音轨」支持多音轨/字幕切换、字号与垂直位置滑块调节。
  - **A-B 片段循环**：底栏「🔁 A-B」一键设置起点 `A` 与终点 `B` 区间重复播放。
  - **三档实时音频降噪**：`关闭（原声直出）/ 温和降底噪 (highpass+afftdn) / 强力 AI 人声提取 (RNNoise)`，播放中热切换。
- **观影纯净度 & 断点记忆**：
  - 鼠标静止自动淡出操作 HUD 与光标（延迟 `2s~5s` 可调）；
  - 可选**自动保存播放进度（断点续播，默认关闭）**与 **🕒 最近播放**视图；
  - 支持从桌面/资源管理器直接**拖拽视频、文件夹或外挂字幕**进窗口立即打开。

### 3. 高效收纳箱管理与系统集成
- **组织、缓存与搜索**：单文件夹添加、父目录批量导入、**↻ 深度刷新**自动发现新增子文件夹；右键置顶/排序/删除；磁盘 + 内存分箱扫描缓存，支持 `Ctrl + K` 全局多空格关键词搜索。
- **封面模式 & 悬停预览**：记忆式开关「🖼 封面模式」（自动识别同目录封面图 / 视频内嵌封面 / 首帧）；卡片鼠标悬停自动预览播放，右上角可一键切换悬停静音/有声（默认静音）。
- **点赞、收藏、评论与安全改名**：防重复收藏夹、左键点赞（`+1`）/ 右键取消（`-1`）、本地头像评论区；支持「覆盖原文件（自动释放播放锁并迁移所有记忆数据）」或「仅记忆在 App 中」。
- **一体化无边框窗体 & 绿色便携**：定制暗色标题栏与 8 向边缘缩放（兼容 macOS `Dark Aqua`）；可选 **Windows 系统托盘常驻**实现关闭最小化秒唤醒；支持免管理员权限注册 Windows「打开方式 / 默认应用」及 **Icaros** 全格式封面缩略图。

---

## ⌨ 快捷键一览

| 按键 | 功能 |
| --- | --- |
| `Space` | 播放 / 暂停 |
| `↑` / `↓` / 滚轮 | 主窗口：上一个 / 下一个视频 · 独立小窗：`↑`/`↓`/滚轮调音量 |
| 悬停音量区 + 滚轮 | 主窗口快速调节音量（`±5%`） |
| `←` | 快退 5 秒 |
| `→`（短按 / 长按） | 短按快进 5 秒 · 长按 `2x / 3x` 倍速快进（可在倍速菜单切换） |
| `R` | 顺时针旋转 90° |
| `B` | 打开 / 收起右侧收纳箱抽屉 |
| `C` | 打开视频评论区 |
| `M` | 静音 / 取消静音 |
| `F` | 切换全屏（自动隐藏暗色标题栏与边框） |
| `Ctrl + K` | 打开全局搜索 |
| `Esc` | 关闭浮层 / 退出全屏 / 返回列表 |

---

## 📁 项目结构

```text
VideoBox/
├── app.py                          # Flask 后端路由、pywebview 桌面生命周期与单实例控制
├── window_host.py                  # Windows 无边框暗色窗体、8 向缩放、托盘与 macOS 暗色适配
├── mpv_host.py                     # libmpv 原生硬解宿主、视口/调色/字幕/音轨/降噪/A-B 循环管理
├── storage.py                      # 收纳箱持久化、相对路径解析、内存缓存与社交/进度记录
├── media.py                        # PyAV 进程内缩略图/悬停预览抽帧与过期缓存自动回收
├── config.py                       # 全局路径、32+ 支持格式扩展名与播放配置常量
├── register_windows_assoc.py       # Windows 打开方式、默认应用及 Icaros 缩略图注册脚本
├── build_portable.py               # 一键构建 244MB 绿色免装独立分发包 (dist/VideoBox_Portable)
├── VideoBoxLauncher.cs             # 原生 Windows 启动器源码（优先 ./runtime，防鼠标转圈）
├── VideoBox.exe                    # 编译后的轻量原生启动器（内置应用图标）
├── lib/models/bd.rnnn              # 随仓开源 RNNoise 音频降噪模型（~293 KB）
├── docs/images/                    # README 图文演示截图
├── templates/
│   ├── index.html                  # 主界面模板（暗色标题栏、设置中心与播放 HUD）
│   └── mini_player.html            # 多开独立小窗播放器模板（暗色边框与自动隐藏 HUD）
├── static/
│   ├── css/app.css                 # 暗色沉浸式样式与自定义窗口边缘样式
│   ├── js/
│   │   ├── vb_window.js            # 自定义无边框窗体拖拽、缩放与状态同步模块
│   │   └── app.js                  # 前端交互、播放器控制与视图渲染逻辑
│   └── videobox.ico / .png         # 多分辨率应用图标资源
├── 启动刷视频App.bat                # Windows 一键启动脚本
├── 设为Windows视频打开方式_注册.bat  # 注册为系统打开方式 / 默认应用候选
├── 取消Windows打开方式关联_卸载.bat  # 卸载系统关联注册表项
├── VideoBox.app / VideoBox_Mac.command / MAC使用说明.md
├── requirements.txt
└── CHANGELOG.md                    # 完整版本更新日志
```

---

## 🚀 安装与运行

### 方式一：一键打包绿色免装独立版（推荐分发）
无需目标电脑预先安装 Python 或 Anaconda，直接运行：

```bash
python build_portable.py
```

脚本将自动拉取官方 Python 3.12 Embeddable 运行库、装配精简依赖（不含 `imageio-ffmpeg` 冗余包）及 `lib/win/libmpv-2.dll`、`lib/models/bd.rnnn`，输出干净的绿色便携包到 `dist/VideoBox_Portable/`（约 **`244.1 MB`**，不含个人媒体记录），整包复制到任意 Windows 10/11 电脑双击 `VideoBox.exe` 即可运行。

### 方式二：源码环境运行

1. **安装 Python 依赖**（推荐 Python 3.10+）：
   ```bash
   pip install -r requirements.txt
   ```
2. **放置 `libmpv` 运行库（强烈推荐）**：
   因 `libmpv-2.dll` 体积超过 GitHub 单文件 100 MB 限制，仓库未提交二进制 DLL：
   - **Windows**：从 [shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake/releases) 下载 `mpv-dev-x86_64-*.7z`，将其中的 `libmpv-2.dll` 解压放到 `VideoBox/lib/win/libmpv-2.dll`；
   - **macOS**：执行 `brew install mpv` 安装 `libmpv.dylib`（或放入 `lib/mac/`），详见 [MAC使用说明.md](MAC使用说明.md)。
3. **启动与系统集成**：
   - 双击 `VideoBox.exe` 或 `启动刷视频App.bat` 启动桌面端（`python app.py --web` 可仅在浏览器打开）；
   - 双击 `设为Windows视频打开方式_注册.bat`（或直接在「⚙ 设置」点击注册，无需管理员权限），即可设为 Windows 默认播放器或配合 [Icaros](https://github.com/Xanashi/Icaros) 开启全格式缩略图预览。

---

## 📜 更新日志

详细迭代记录请查看 [CHANGELOG.md](CHANGELOG.md)。
