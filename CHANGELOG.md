# 更新日志 (CHANGELOG)

每次功能更新与优化都会按时间倒序记录在此文件中，也可在应用左上角点击「📜」按钮随时查看。

---

## [v5.6.2] 2027-01-01 02:35
### 修复连续多次点击同一个视频时弹出多个重复窗口的问题
- **同一视频窗口去重与置前聚焦**（[app.py](file:///G:/secert/VideoBox/app.py)、[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 新增按视频 ID 追踪已打开/正在创建的临时播放副窗口（`_secondary_by_video` 与 `_secondary_spawning_vids`）：当首次点击还在加载期间再次双击同一视频，或该视频对应窗口已经打开时，不再重复创建第二个窗口，而是直接将已有窗口置前激活；不同视频仍可各自独立打开。
- **修复冷启动并发互斥锁竞态**（[app.py](file:///G:/secert/VideoBox/app.py)）：
  - 为 `_acquire_startup_mutex` / `_release_startup_mutex` 补全 `WaitForSingleObject` 与 `ReleaseMutex`，防止应用尚未启动时连续点击同一视频同时拉起两个独立后端进程。

---

## [v5.6.1] 2026-12-31 00:30
### 外部打开单个视频时自动同步 Windows 文件夹的当前排序顺序
- **读取打开文件夹的实时排序列与升降序**（[window_host.py](file:///G:/secert/VideoBox/window_host.py)、[storage.py](file:///G:/secert/VideoBox/storage.py)）：
  - 通过 Windows COM（`Shell.Application`）在毫秒级读取当前匹配该文件夹的 Windows 资源管理器窗口排序列（`SortColumns`），自动同步「名称」「修改日期 / 日期 / 创建日期」「大小」「视频时长」的升序与降序；优先匹配当前前台资源管理器窗口。
  - 若文件夹按「时长」排序且外部目录尚未缓存时长，将在 `1.2s` 预算内快速探测视频时长后排序；非资源管理器打开或无对应窗口时平滑回退至默认名称升序。
- **临时收纳箱排序隔离**（[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 外部双击打开的临时播放队列与右侧临时收纳箱抽屉严格同步该文件夹排序，且不会覆盖主程序保存的全局默认排序设置。

---

## [v5.6] 2026-12-30 23:45
### 播放器 UI 轻量化重构（方案 A：去重 + 统一播放工具箱）
- **精简右侧互动栏**（[index.html](file:///G:/secert/VideoBox/templates/index.html)、[app.css](file:///G:/secert/VideoBox/static/css/app.css)）：
  - 将右侧竖排按钮从 `11` 个精简至 `5` 个核心互动按钮（点赞、评论、收藏、上一个、下一个），移除原先与底部栏重复的收纳箱、排序、倍速、旋转、自适应、定位按钮，大幅减少画面遮挡。
- **底部栏瘦身 + 新增「🎛 播放工具箱」二级面板**（[index.html](file:///G:/secert/VideoBox/templates/index.html)、[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 底部右侧仅保留高频控制：`音量`、`倍速`、`🎛 工具箱`、`📦 收纳箱`、`⛶ 全屏`。
  - 连播模式、排序、A-B 循环、小窗播放、文件夹定位以及旋转/画幅色彩/环境降噪/字幕音轨全部收纳到统一的 `#popover-toolbox` 面板中（支持「← 工具箱」一键返回与激活状态高亮提醒），保留全部快捷键，界面更轻便清爽。

---

## [v5.5.1] 2026-12-30 23:22
### 修复鼠标拖动进度条时误触发拖动整个窗口的问题
- **严格限制仅顶部标题栏可拖动窗口**（[app.py](file:///G:/secert/VideoBox/app.py)、[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 在 `webview.create_window`（主窗口、临时副窗口、独立小窗）显式关闭 `easy_drag=False`，彻底禁用 `pywebview` 在无边框模式下注入的全局页面拖拽拦截，确保桌面窗口**只能通过顶部包含最小化/最大化/关闭按钮的标题栏区域拖动**（以及窗口四边调整大小）。
  - 为播放器进度条 `#progress-wrapper` 的 `mousedown` 增加左键校验与冒泡拦截（`e.preventDefault()` + `e.stopPropagation()`），确保鼠标拖拽进度条流畅精准调整播放进度。

---

## [v5.5] 2026-12-28 21:30
### iOS 控制中心媒体卡片、画中画悬浮与后台播放 / 共享音频适配
- **接入完整 `MediaSession` 媒体会话**（[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)）：
  - 播放视频时自动向 iOS 控制中心与锁屏「正在播放」卡片写入视频标题、所属收纳箱名称、绝对路径缩略图封面及实时播放进度条（`MediaMetadata` + `setPositionState`）。
  - 完整注册控制中心按钮事件：`play` / `pause` / `seekbackward`（快退 10 秒）/ `seekforward`（快进 10 秒）/ `seekto`（拖动控制中心进度条）/ `previoustrack` / `nexttrack`，解决原先控制中心卡片空白无标题、无法后台点播恢复的问题。
- **AirPlay / 音频共享与画中画 / 原生全屏后台续播**（[mobile.html](file:///G:/secert/VideoBox/templates/mobile.html)、[mobile.css](file:///G:/secert/VideoBox/static/css/mobile.css)、[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)）：
  - 为移动播放器 `<video>` 启用 `x-webkit-airplay="allow"`，支持控制中心隔空播放（AirPlay）与多人共享音频。
  - 在播放器顶部新增 **`🖼 画中画`**（优先调用 Safari `webkitSetPresentationMode('picture-in-picture')` 并兼容标准 PiP）与 **`⛶ 原生`**（调用 `webkitEnterFullscreen()`）按钮，支持返回手机桌面小窗续播或锁屏后在控制中心恢复后台音频。

---

## [v5.4] 2026-12-28 21:00
### 手机伴侣 Wi-Fi / 热点极速加载优化
- **HTTP/1.1 长连接复用 & Windows 移动热点识别**（[mobile_bridge.py](file:///G:/secert/VideoBox/mobile_bridge.py)）：
  - 将远程服务底层 `WSGIRequestHandler` 升级为 **`HTTP/1.1` Keep-Alive**（替换原先 `HTTP/1.0` 每张缩略图都要重建 TCP 握手的开销），并自动识别 Windows 移动热点 `192.168.137.*` / Wi-Fi Direct 网卡。
- **Gzip 传输压缩、缩略图缓存与轻量首屏接口**（[app.py](file:///G:/secert/VideoBox/app.py)）：
  - 对 JSON / HTML / CSS / JS 响应自动启用 `gzip` 压缩；为 `/api/thumb/<id>` 开启 `10` 分钟本地缓存（`max-age=600`，避免滑动与返回重复拉图）；`/api/state?lite=1` 跳过全量视频历史与色彩字典大幅减小首屏包体。
- **移动首屏分批懒加载与 `hls.js` 按需加载**（[mobile.html](file:///G:/secert/VideoBox/templates/mobile.html)、[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)）：
  - 首屏不再预加载 `404 KB` 的 `hls.min.js`（iPhone Safari 原生支持 HLS，安卓端仅在需要转码时按需动态加载）。
  - 收纳箱列表（每次 `14` 个）与视频列表（每次 `20` 个）改为 `IntersectionObserver` 滚动渐进渲染，避免首屏并发上百个缩略图请求堵塞 Wi-Fi 连接池。

---

## [v5.3] 2026-12-28 18:35
### 记忆播放阈值模式自定义、每条视频观看时长统计与观看时长排行榜
- **断点续播新增触发方式与自定义阈值**（[storage.py](file:///G:/secert/VideoBox/storage.py)、[index.html](file:///G:/secert/VideoBox/templates/index.html)、[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 在设置中心新增 `resume_mode` 与 `resume_threshold_sec`（默认 **`30` 秒**，可自由设置 `1 ~ 3600` 秒）：
    - **实际观看时长模式（默认）**：仅按用户当前真实累计观看的播放时间计算，达到设定秒数才记忆断点（快速拖动进度条不会误记）。
    - **进度条位置模式**：只要当前视频进度条时间超过设定秒数（含直接拖动进度条跳过阈值），即刻记忆该断点位置。
- **全视频实际观看时长累计与排行榜**（[storage.py](file:///G:/secert/VideoBox/storage.py)、[app.py](file:///G:/secert/VideoBox/app.py)、[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)）：
  - 新增 `video_watch_stats` 持久化记录每部视频的用户实际观看秒数与播放次数（电脑端与手机伴侣端观看均计入，文件磁盘重命名时自动迁移），并在历史卡片与网格中展示 `⏱ 已看 X分Y秒`。
  - 在「🕒 最近播放」视图新增 **「🏆 观看时长排行榜」** 切换标签及 `/api/watch-leaderboard` 接口（`sort_videos` 同步支持 `watch_time` 排序），直观查看每个视频的累计播放耗时排名。

---

## [v5.2] 2026-12-28 18:10
### 重构主/副窗口隔离与多开机制
- **外部打开 MP4 自动新建独立副窗口，不再覆盖主窗口**（[app.py](file:///G:/secert/VideoBox/app.py)、[vb_window.js](file:///G:/secert/VideoBox/static/js/vb_window.js)）：
  - 将桌面端窗口拆分为 **主窗口（`main`，完整管理并访问所有收纳箱）** 与 **副窗口（`ext_*`，`mode=external`）**。
  - 当已开启主窗口查看全部收纳箱时，若从资源管理器双击或右键打开其他 MP4/视频文件，`_try_forward_to_running_instance` 会通知后台派生全新独立的**副窗口**并绑定专属 `win_id` 的 `libmpv` 与窗口句柄（最小化/最大化/全屏/关闭/拖拽/缩放互不干扰），主窗口内容完全不被覆盖。
  - 若先通过双击 MP4 启动了副窗口，之后再直接打开 VideoBox 主程序（不带文件路径参数），会自动唤醒/新建**主窗口**展示全部收纳箱；关闭副窗口仅释放其自身播放器，不会影响主窗口。
- **副窗口严格权限隔离**（[index.html](file:///G:/secert/VideoBox/templates/index.html)、[app.css](file:///G:/secert/VideoBox/static/css/app.css)、[app.js](file:///G:/secert/VideoBox/static/js/app.js)）：
  - 副窗口强制运行在 `html.external-only` 隔离模式：隐藏全部收纳箱、随机刷、全局搜索、收藏夹、最近播放、手机连接及添加收纳箱入口，仅加载并展示当前视频所在文件夹生成的临时收纳箱，无法访问用户的其他已有收纳箱。

---

## [v5.1] 2026-12-28 09:30
### 升级手机伴侣远程控制电脑与下载保存到手机能力
- **手机端完整远程控制电脑 VideoBox**（[mobile_bridge.py](file:///G:/secert/VideoBox/mobile_bridge.py)、[app.py](file:///G:/secert/VideoBox/app.py)、[mobile.html](file:///G:/secert/VideoBox/templates/mobile.html)、[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)）：
  - 新增**电脑磁盘与文件夹浏览器**（`GET /api/mobile/fs/list`）：手机端可直接浏览电脑盘符与各级目录，一键「添加当前文件夹为收纳箱」或「批量扫描导入子文件夹」，并支持一键**深度刷新**（自动发现父目录新增的视频文件夹）。
  - 支持手机端管理已有收纳箱（单个刷新、置顶/取消置顶、加入/移出随机刷、重命名、上/下调整排序、移出收纳箱），所有操作自动同步刷新电脑端桌面窗口列表；播放页新增「📺 投电脑」按钮可直接推送视频到电脑端播放。
  - 在电脑端「手机连接中心」提供细粒度权限开关：`allow_interact`、`allow_manage` 与 `allow_file_write`。
- **手机端下载保存视频（iOS / 安卓直存与 MP4 兼容转码导出）**（[app.py](file:///G:/secert/VideoBox/app.py)、[media.py](file:///G:/secert/VideoBox/media.py)）：
  - 新增 `/api/video/<video_id>/download` 下载接口（RFC 5987 中文文件名支持，支持高速直下原视频文件），并新增 `export_mobile_mp4()` 支持将 MKV/WebM/AVI 等格式通过 PyAV 转为 iPhone 相册可直接存储的 `H.264 + AAC (+faststart)` `.mp4` 文件。
  - 手机视频网格卡片与全屏播放页新增「⬇ 保存」弹窗，提供原画直接下载与 MP4 转码下载入口及 iOS/Android 保存引导。

---

## [v5.0] 2026-12-28 09:15
### 新增手机伴侣端（iOS / 安卓 · Wi-Fi 局域网与 USB 有线直连 + PWA）
- **新增电脑端「📱 手机访问 (Wi-Fi / USB)」连接中心**（[mobile_bridge.py](file:///G:/secert/VideoBox/mobile_bridge.py)、[app.py](file:///G:/secert/VideoBox/app.py)、[index.html](file:///G:/secert/VideoBox/templates/index.html)）：
  - **独立可热启停远程服务**：在不影响电脑端本地安全隔离的前提下，支持在客户端内实时开启/关闭 `0.0.0.0:<port>`（默认 `18766`）手机伴侣访问服务，无需重启软件。
  - **多通道智能识别与扫码直连**：自动识别电脑当前 `🔌 USB 有线直连`（Apple Mobile Device Ethernet / Android RNDIS 共享网卡）、`📶 Wi-Fi 局域网` 与 `🖧 有线局域网`，内置纯 Python + Pillow 二维码生成器，手机扫码即可免输 IP 与密码自动验证登录；同步支持可选 **ADB USB 反向映射** 与 **Windows 防火墙一键放行**。
  - **多层安全隔离保护**：手机访问强制通过 4-6 位访问密码或签名会话 Cookie (`HttpOnly`) 验证，且强制只读保护电脑本地视频（彻底屏蔽磁盘删改、重命名及桌面窗口/系统级控制接口）。
- **全新移动端触屏界面与 PWA 支持**（[mobile.html](file:///G:/secert/VideoBox/templates/mobile.html)、[mobile.css](file:///G:/secert/VideoBox/static/css/mobile.css)、[mobile.js](file:///G:/secert/VideoBox/static/js/mobile.js)、[manifest.webmanifest](file:///G:/secert/VideoBox/static/manifest.webmanifest)）：
  - 专为 iPhone Safari / Android Chrome 适配安全区（刘海屏/灵动岛与底部手势条），支持「添加到主屏幕 (PWA)」像原生 App 一样独立全屏启动。
  - 提供「收纳箱 / 随机刷 / 收藏·最近 / 设置·安装」四大移动端分页、全局搜索、封面模式，以及**上下滑动切视频、双击点赞、评论抽屉、旋转与铺满自适应**的竖屏刷片播放器。
- **内置 PyAV HLS 实时转码兜底**（[media.py](file:///G:/secert/VideoBox/media.py)）：
  - 新增内存级 `_render_hls_segment_pyav()`，即使在未随包携带独立 `ffmpeg.exe` 的绿色便携版下，手机端观看 MKV / WebM / AVI 等 iOS/浏览器非原生格式时也可自动切到实时 `H.264 + AAC` MPEG-TS HLS 流无缝播放。

---

## [v4.9.2] 2026-12-26 23:05
### 修复单击窗口边缘/标题栏后窗口粘连跟随鼠标移动问题
- **按住移动门槛识别（避免单击误触发 Win32 拖拽/缩放）**（[vb_window.js](file:///G:/secert/VideoBox/static/js/vb_window.js)、[mini_player.html](file:///G:/secert/VideoBox/templates/mini_player.html)）：
  - 新增统一手势绑定 `bindPointerGesture()`：在主窗口与多开小窗的 `8` 向边缘缩放热区及标题栏拖拽区，必须按住左键并移动超过阈值（边缘 `2px`、标题栏 `4px`）才会发起原生窗口拖拽/缩放，单纯鼠标左键单击不会再进入缩放或拖拽。
- **Win32 物理按键与真实坐标校验兜底**（[window_host.py](file:///G:/secert/VideoBox/window_host.py)）：
  - 在 `perform_window_action` 执行 `"drag"` / `"resize"` 前通过 `GetAsyncKeyState`（兼容左右手鼠标主按键切换 `SM_SWAPBUTTON`）校验物理鼠标主键是否仍处于按住状态；若按键已松开则直接忽略，不再投递 `WM_NCLBUTTONDOWN`（`0x00A1`）导致模态缩放循环锁死鼠标。
  - 为 `PostMessageW(0x00A1)` 补充通过 `GetCursorPos` 获取的真实屏幕坐标 `lParam`（替换原先的 `0`），使边缘拖拽缩放手感和位置完全跟手准确。

---

## [v4.9.1] 2026-12-26 22:55
### 修复全屏退出后顶部最小化/最大化/关闭按钮消失问题
- **WinForms 全屏状态同步竞态修复**（[window_host.py](file:///G:/secert/VideoBox/window_host.py)、[app.py](file:///G:/secert/VideoBox/app.py)）：
  - 修复 `pywebview` `BrowserForm.toggle_fullscreen()` 退出全屏时先还原窗口再置回 `is_fullscreen = False` 导致 `Resize` 事件将 `html.is-fullscreen` 误锁死为 `true`、进而隐藏顶部标题栏及右上角三枚交互键（`— □ ×`）的缺陷。
  - 新增 `toggle_window_fullscreen(target_win, mode)`：进入全屏前清零 `MaximizedBounds` 确保全屏贴边覆盖，并在切换完成后读取权威窗口状态回写前端及直接返回 HTTP JSON，同时为 `Resize` 回调补充 `140ms` 二次校准。
- **播放返回、Esc 键与样式双重兜底**（[app.js](file:///G:/secert/VideoBox/static/js/app.js)、[app.css](file:///G:/secert/VideoBox/static/css/app.css)）：
  - 修复原生 `libmpv` 全屏下按 `Esc` 未触发退出原生全屏而直接退回收纳箱首页导致标题栏丢失的问题；现支持 `Esc` 优先退出原生/HTML5 全屏，且 `closePlayer()` 返回首页及非播放态按 `Esc` 均会自动恢复窗口与标题栏显示。
  - 将全屏隐藏标题栏的 CSS 规则严格限定为 `html.desktop-frameless.is-fullscreen body.player-open .app-titlebar`，确保收纳箱列表界面永远完整显示顶部最小化/最大化/关闭按钮。

---

## [v4.9] 2026-12-26 21:25
### 全面性能优化、播放功能补全与工程重构
- **绿色便携包瘦身 ~100 MB & 缓存自动回收**：
  - 移除冗余的 `imageio-ffmpeg` 依赖（不再随包携带双份 FFmpeg 二进制），改用内存中的 **PyAV (`av`)** 直接解码生成进度条悬停预览帧（`get_or_create_seek_preview` 消除进程冷启动延迟），并新增 `cleanup_stale_caches()` 在桌面端 `libmpv` 启动后自动在后台清理遗留的 `hls_cache` 旧版切片及超过 7 天的孤立废封面。
- **播放器刚需能力补全（基于原生 `libmpv`）**：
  - **多音轨 & 字幕轨切换与样式调节**：自动匹配同目录 `.srt/.ass/.vtt`（`sub-auto=fuzzy`），新增底栏「💬 字幕/音轨」浮层支持切换音轨、开启/关闭字幕及实时滑块调节字幕字号与垂直位置。
  - **实时画面色彩微调（单视频记忆）**：在「📐 自适应」面板新增「🎨 画面色彩」分页，支持硬件级实时调节**亮度、对比度、饱和度**（`-50 ~ +50`），持久化保存并于磁盘重命名时自动迁移（浏览器模式同步支持 CSS `filter`）。
  - **A-B 片段循环**：底栏新增「🔁 A-B」按钮，一键标记起点 A 与终点 B 区间循环播放。
  - **音量快捷调节**：主播放器悬停音量区支持滚轮微调音量（`±5%`）；独立小窗新增 `↑ / ↓` 方向键与滚轮调节音量。
- **模块化重构、搜索内存缓存 & macOS 暗色外观**：
  - 将桌面端跨平台窗体与 Win32 Chrome 逻辑独立拆分至 [window_host.py](file:///G:/secert/VideoBox/window_host.py) 与 [vb_window.js](file:///G:/secert/VideoBox/static/js/vb_window.js)（同步补充 macOS `NSAppearanceNameDarkAqua` 暗色标题栏支持）；在 [storage.py](file:///G:/secert/VideoBox/storage.py) 中新增收纳箱分箱扫描内存缓存 `_raw_box_caches`，连续全局搜索不再重复读取磁盘 JSON。

---

## [v4.8] 2026-12-26 20:15
### 界面与窗口边缘美化（自定义暗色无边框标题栏）
- **彻底告别 Windows 浅色主题自带的白色标题栏**：
  - 在 [app.py](file:///G:/secert/VideoBox/app.py) 中为桌面主窗口与多开独立小窗启用 `frameless=True + shadow=True` 无边框阴影窗口，并在 `before_show` 与 `shown` 阶段通过 Win32 `DwmSetWindowAttribute` 强制开启暗色窗框/圆角并保留任务栏最小化/最大化与工作区不遮挡任务栏边界（`MaximizedBounds = WorkingArea`）。
  - 在 [index.html](file:///G:/secert/VideoBox/templates/index.html)、[app.css](file:///G:/secert/VideoBox/static/css/app.css) 与 [app.js](file:///G:/secert/VideoBox/static/js/app.js) 中打造一体化 `34px` 暗色玻璃自定义标题栏（含粉色应用图标、实时播放片名显示、拖拽移动/双击最大化/最小化/关闭按钮）、四边与四角 `8` 向原生级流畅缩放热区，以及全周细腻微光描边（最大化与全屏时自动隐藏以实现贴边沉浸；播放层、弹窗、拖拽遮罩与吐司均自动避让标题栏不遮挡）。
  - 同步优化多开小窗 [mini_player.html](file:///G:/secert/VideoBox/templates/mini_player.html)，升级为悬浮微光边框与一体式拖动/最小化/关闭控制，观感更统一精致。

---

## [v4.7] 2026-12-26 20:05
### 功能精简
- **移除实验性 `DeepFilterNet3` 档位**：
  - 经过实测对比，DeepFilterNet3 会过度抑制非人声的背景声音与环境音且需额外携带 `25.7 MB` 二进制及离线音轨缓存，决定下线该试验档位：删除 `lib/win/deep-filter.exe`、`data/denoise_cache/`、`prepare_deepfilter_audio()`、`/api/video/<id>/denoise-prepare` 及相关 UI 选项。
  - 保留更轻量直观的三档实时降噪开关（**关闭 / 温和降底噪 `highpass+afftdn` / 轻量 AI `RNNoise` `arnndn`**）。

---

## [v4.6] 2026-12-26 20:05
### 音频体验升级（实验性接入对比）：DeepFilterNet3 高保真 AI 降噪
- **新增第 4 档高保真 AI 降噪「🚀 DeepFilterNet3（Rust 独立引擎）」**：
  - 针对内置 DSP 滤镜（`afftdn`）在抑制底噪时容易连带削弱人声高频的问题，引入 `Rikorose/DeepFilterNet v0.5.6` 官方编译的独立 Rust 二进制组件 `lib/win/deep-filter.exe`（约 `25.7 MB`，零 Python/PyTorch 依赖）。
  - 在 [media.py](file:///G:/secert/VideoBox/media.py) 中新增 `prepare_deepfilter_audio()`（自动通过 `-D` 帧延迟补偿对齐音画同步，生成并 LRU 缓存于 `data/denoise_cache/`，上限 `300 MB`）；实测 30s 48kHz 双声道视频处理耗时约 `2.1s`（约 `14.4x` 实时速度）。
  - 在 [mpv_host.py](file:///G:/secert/VideoBox/mpv_host.py) 与 [app.py](file:///G:/secert/VideoBox/app.py) 中通过 `libmpv` `audio_add` + `aid` 动态挂载并热切换外部降噪音轨，无需中断视频画面即可实时在 **「原声 / 温和降底噪 / 轻量 RNNoise / DeepFilterNet3」** 四档间 A/B 试听对比，并在设置中心显示引擎状态、处理耗时与缓存清理开关。

---

## [v4.5.1] 2026-12-26 19:52
### 问题修复
- **修复桌面主窗口点击关闭按钮无法关闭的 Bug**：
  - 修复 [app.py](file:///G:/secert/VideoBox/app.py) 中 `pywebview` `events.closing` 回调返回值逻辑反转问题（`pywebview` 的 `Event.set()` 以返回 `False` 表示取消关闭、`None`/`True` 才允许正常关闭）：常规关闭时改为返回 `None` 正常退出；仅在开启「托盘常驻」时异步停播并隐藏窗口后返回 `False` 保留至右下角托盘。

---

## [v4.5] 2026-12-26 19:50
### 音频体验升级：实时环境降噪（录制杂音抑制）
- **新增三档实时音频降噪（默认关闭，支持播放中热切换）**：
  - 在主播放器底栏「🎙 原声」弹出菜单、独立小窗底栏及左下角「⚙ 设置」中新增降噪模式切换并持久化偏好（默认 `off`）：
    - **关闭（原声直出）**：不做任何滤波处理，保持原音轨。
    - **温和降底噪（`highpass=f=80 + afftdn`）**：保留自然环境音和音乐，过滤低频嗡嗡声、电风扇与电流底噪。
    - **强力 AI 人声提取（`highpass=f=80 + arnndn` + RNNoise `bd.rnnn`）**：随包集成约 `293 KB` 的开源 `RNNoise` 模型（`lib/models/bd.rnnn`），纯 CPU 毫秒级实时抑制室内/户外录制杂音并突出人声；在 `--web` 网页回退模式下同步提供轻量 Web Audio 高通滤波兜底。
- **便携打包同步与默认设置调整**：
  - 在 [build_portable.py](file:///G:/secert/VideoBox/build_portable.py) 中同步打包 `lib/models/bd.rnnn` 至绿色版目录；同步将「自动保存播放进度（断点续播）」默认设为关闭，用户可在「⚙ 设置」按需开启。

---

## [v4.4] 2026-12-26 11:30
### 播放交互与观影纯净度升级
- **无操作自动隐藏 HUD 与鼠标指针（观影纯净模式）**：
  - 在 [app.js](file:///G:/secert/VideoBox/static/js/app.js)、[app.css](file:///G:/secert/VideoBox/static/css/app.css) 与 [mini_player.html](file:///G:/secert/VideoBox/templates/mini_player.html) 中新增主播放器与多开小窗的鼠标静止自动隐藏控制：暂停时、展开收纳箱/弹窗、悬停弹层及拖动进度条期间保持显示，静止超过设定时长（`2s / 2.5s / 3s / 5s` 可调）后平滑淡出操作浮层与光标。
- **断点续播记忆 & 🕒 最近播放列表（默认关闭，可在设置中开启）**：
  - 在 [storage.py](file:///G:/secert/VideoBox/storage.py) 与 [app.py](file:///G:/secert/VideoBox/app.py) 中新增 `playback_positions`、`recent_history` 及 `/api/video/<id>/progress`、`/api/recent` 接口；磁盘重命名视频时自动迁移历史与断点进度；为照顾不喜欢自动记忆进度的用户，**「自动保存播放进度（断点续播）」默认设为关闭**，在左下角「⚙ 设置」中开启后即可自动记录进度（超过 3 秒且 `< 95%`）并支持下次续播与「从头播放」胶囊提示。
  - 左侧边栏新增「🕒 最近播放」视图，展示最近看过的视频卡片、续播时间标签及一键「连续播放 / 清空记录」。
- **拖拽即播 & 外挂字幕动态加载**：
  - 在 [app.py](file:///G:/secert/VideoBox/app.py) 与 [mpv_host.py](file:///G:/secert/VideoBox/mpv_host.py) 中接入 `pywebview` 原生 `DOMEventHandler` `drop` 事件与 `player.sub_add()`，支持将电脑中的视频文件、文件夹（打开同目录队列）及 `.srt`/`.ass`/`.ssa`/`.vtt`/`.sub`/`.idx` 外挂字幕直接拖入窗口播放或挂载（附全屏拖放提示遮罩）。
- **进度条悬停画面缩略图预览**：
  - 在 [media.py](file:///G:/secert/VideoBox/media.py) 与 [app.py](file:///G:/secert/VideoBox/app.py) 中新增 `GET /api/video/<id>/seek-thumb?t=...`（按 `2s` 时间桶量化提取 `240px` 轻量预览帧，写入 `data/seek_cache/` 并按 `160 MB` 上限自动 LRU 淘汰），配合前端 `85ms` 防抖悬停预览卡实现毫秒级画面预览。

### 轻量化启动、设置中心与绿色免装环境分发
- **独立绿色免装环境打包（零 Python / Anaconda 依赖）**：
  - 新增 [build_portable.py](file:///G:/secert/VideoBox/build_portable.py) 一键整合官方 Python 3.12 Embeddable、离线二进制依赖包与 `lib/win/libmpv-2.dll` 输出至 `dist/VideoBox_Portable/`（不含个人 `data/library.json`）；同步升级 [VideoBoxLauncher.cs](file:///G:/secert/VideoBox/VideoBoxLauncher.cs) 与 `VideoBox.exe` 优先加载 `.\runtime\pythonw.exe`，复制到任意 Windows 电脑双击即可使用。
- **外部打开超轻启动（`/api/player-config`） & 懒加载**：
  - 新增轻量配置接口 `GET /api/player-config`（跳过多收纳箱汇总扫描），外部双击视频启动后仅在切换回库视图时按需异步加载收纳箱列表。
- **可选系统托盘常驻模式（Windows `NotifyIcon`）**：
  - 设置开启「关闭窗口时最小化到系统托盘常驻」后，关闭主窗口将停止视频解码并驻留右下角粉色托盘图标，再次双击视频可在 `50ms` 内秒弹唤醒主界面，右键托盘菜单提供「打开主界面」与「彻底退出 VideoBox」。
- **统一设置中心弹窗（左下角「⚙ 设置」）**：
  - 集成播放纯净度开关与延迟设置、断点续播、进度条预览、托盘常驻、实时运行环境诊断、Windows 打开方式/Icaros 注册与默认应用快捷跳转、各缓存体积统计与一键清理。

---

## [v4.3] 2026-12-26 01:36
### 稳定性修复
- **修复双击视频偶尔打不开的竞态问题**：
  - 修复关闭窗口瞬间立即双击下一个视频时的单实例竞态：在 [app.py](file:///G:/secert/VideoBox/app.py) 中新增 `_app_shutting_down` / `_main_window_closed` 状态，窗口进入关闭流程即清理 `.running_port` 并使 `/api/ping` 与 `/api/open-file` 返回 `503`，同时关闭残留小窗，防止新请求被转发给正在退出的旧进程。
  - 在 [VideoBoxLauncher.cs](file:///G:/secert/VideoBox/VideoBoxLauncher.cs) 与 [app.py](file:///G:/secert/VideoBox/app.py) 中加入 `Local\VideoBox_Starting_Lock` 冷启动互斥协调与 `503` 短暂退避重试，避免快速连击或刚关闭再打开时发生 WebView2 `UserDataFolder` 冲突；同时完善 Windows `CommandLineToArgvW` 参数转义、`Process.Start` 兜底及 `data/last_error.log` 启动异常记录。

---

## [v4.2] 2026-12-26 01:28
### 启动提速与丝滑体验优化
- **双击 / 打开方式直接秒开视频（零开场遮罩 · 同步预起播）**：
  - 在 [app.py](file:///G:/secert/VideoBox/app.py) 的 `_on_main_shown()` 中，桌面窗口刚出现的瞬间即同步挂载并启动 `libmpv` 预加载目标视频，不再等待 WebView2 网页与前端脚本全部就绪后再起播。
  - 在 [index.html](file:///G:/secert/VideoBox/templates/index.html) 与 [app.js](file:///G:/secert/VideoBox/static/js/app.js) 中，当检测到外部直接打开视频时跳过开场 `#app-splash` 动画与首帧背景闪白/闪灰，直接内联注入队列并异步加载背景收纳箱库，HUD 操作界面以 `160ms` 柔和淡入叠加在已开始播放的视频上方，同时接管预加载进度条与状态无闪烁衔接。
  - 常规打开主界面时开场动画同步压缩至 `~320ms`，整体更轻快。

---

## [v4.1] 2026-12-26 01:22
### 问题修复
- **修复 `libmpv` 播放时黑屏仅听声音、看不到画面与操作界面的问题**：
  - 修复 [app.css](file:///G:/secert/VideoBox/static/css/app.css) 与 [app.js](file:///G:/secert/VideoBox/static/js/app.js) 中误将包含 `#player-overlay` 的 `#app` 整体隐藏、且未同步将 `html` 背景设为透明的问题（同步修复 [mini_player.html](file:///G:/secert/VideoBox/templates/mini_player.html) 小窗 `html` 透明），现在 `libmpv` 视频画面与顶部/底部/右侧操作 HUD 均正常清晰叠加显示。
- **修复 Windows 任务栏底部仍显示 Anaconda/Spyder 图标的问题**：
  - 在 [app.py](file:///G:/secert/VideoBox/app.py) 创建桌面窗口前调用 Win32 `SetCurrentProcessExplicitAppUserModelID`，并在主窗口与多开小窗显示后主动通过 `WM_SETICON` 绑定 `videobox.ico` 大/小图标，确保任务栏图标与窗口图标统一为粉色 VideoBox 图标。

---

## [v4.0] 2026-12-26 01:18
### 核心播放引擎升级（`libmpv` 原生硬解内核）
- **全面接入便携版 `libmpv` (`mpv v0.42` + `D3D11VA` GPU 硬件解码)**：
  - 新增 [mpv_host.py](file:///G:/secert/VideoBox/mpv_host.py) 并将便携运行库放置于 `lib/win/libmpv-2.dll`：主播放器与多开小窗均通过将 `libmpv` 原生画面无缝嵌入透明 WebView2 控制层下方进行渲染。
  - **彻底告别 `.mp4` / `.mkv` / `.flv` / `.rmvb` 等全格式实时转码与拖动进度条卡顿**：任意格式与编码（含 HEVC/H.265、AV1 等）均原生直接解码播放，拖动进度条毫秒级响应，也不再产生后台 `ffmpeg.exe` 占用锁死原文件的问题。
- **全功能原生 GPU 渲染同步**：
  - 播放/暂停、精确/关键帧拖拽定位、倍速（`0.5x~3x` 与长按右键 `2x/3x`）、单视频记忆旋转（`0°/90°/180°/270°`）、单视频记忆拉伸与压缩比例（`video-aspect-override`）、自适应/铺满/拉伸/原始尺寸/缩放、音量静音、单集循环、全屏与多开小窗全部由 `libmpv` 原生接管，同时保留网页端/Mac 浏览器模式原有 `<video>` / HLS 自动回退。

---

## [v3.5] 2026-12-26 00:56
### 问题修复
- **彻底解决非原生格式视频被 `ffmpeg-win-x86_64-v9.0.2.exe` 占用导致无法重命名/修改/删除的问题**：
  - 在 [media.py](file:///G:/secert/VideoBox/media.py) 中使用可追踪的 `Popen` 子进程与 Windows 作业对象（`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`）托管所有 `ffmpeg` 转码与预取进程，新增 `cancel_video_ffmpeg()` 与 `kill_all_ffmpeg()`。
  - 在切换视频 / 关闭播放器（`POST /api/media/release`）、覆盖磁盘文件重命名前（[app.py](file:///G:/secert/VideoBox/app.py) `api_rename_video`）以及退出应用程序时立即终止对应或全部后台 `ffmpeg` 进程并释放文件句柄，不再残留占用锁定。

---

## [v3.4] 2026-12-26 00:52
### 新增与优化
- **新增视频「拉伸与压缩比例」调整（单视频记忆）**：
  - 在播放器「📐 自适应」设置面板中新增 **↔ 宽度比例（横向压缩/拉伸 40%~250%）** 与 **↕ 高度比例（纵向压缩/拉伸 40%~250%）** 独立滑块，以及 **`原比例`、`16:9`、`4:3`、`9:16`、`21:9`** 一键画幅矫正预设按钮，并兼容多角度旋转及小窗播放同步生效。
  - 在 [storage.py](file:///G:/secert/VideoBox/storage.py) 与 [app.py](file:///G:/secert/VideoBox/app.py) 中新增 `video_stretches` 持久化与 `PATCH /api/video/<video_id>/stretch` 接口（覆盖原文件名重命名时同步迁移），自动记住每个视频的比例矫正设置。
- **外部打开视频时彻底隔离其余收纳箱**：
  - 通过双击视频或 Windows 右键「打开方式」启动时，右侧收纳箱抽屉、左侧收纳箱栏与概览页面均**仅显示当前打开视频所在的临时文件夹**，不再显示主库中其他的已有收纳箱；点击返回也将留在该临时文件夹列表，关闭程序后临时收纳箱自动清除。

---

## [v3.3] 2026-12-26 00:44
### 问题修复
- **修复双击视频打开后界面不显示但有声音的问题**：
  - 修复 `VideoBox.exe`（[VideoBoxLauncher.cs](file:///C:/Users/Administrator/.gemini/antigravity/brain/f406a91c-af40-45f1-b69f-1c1530dc1a9d/scratch/VideoBoxLauncher.cs)）在调用 `CreateProcessW` 时错误设置 `STARTUPINFO.wShowWindow = SW_HIDE` 导致 WinForms / `pywebview` 继承隐藏窗口状态（仅播放声音不显窗口）的 Bug，改为 `SW_SHOWNORMAL` 并仅针对控制台设置 `CREATE_NO_WINDOW`。
  - 增强热切换唤醒置顶能力：在 `VideoBox.exe` 转发前调用 `AllowSetForegroundWindow(ASFW_ANY)`，并在 [app.py](file:///G:/secert/VideoBox/app.py) 的 `_focus_main_window()` 中通过 `IsIconic` 还原、`ShowWindow(SW_SHOW)` 与 `SetForegroundWindow` 确保最小化或被遮挡的窗口立即前置显示。

---

## [v3.2] 2026-12-26 00:36
### 性能优化（消除鼠标转圈与冷启动提速）
- **彻底解决默认打开视频时鼠标指针持续转圈（`AppStarting`）的问题**：
  - 升级原生启动器 `VideoBox.exe`（[VideoBoxLauncher.cs](file:///C:/Users/Administrator/.gemini/antigravity/brain/f406a91c-af40-45f1-b69f-1c1530dc1a9d/scratch/VideoBoxLauncher.cs)）：启动后主动初始化 Win32 消息队列并执行短时 `GetMessage` 空闲信号（立即满足 Windows `WaitForInputIdle`），同时通过 `CreateProcessW` 携带 `STARTF_FORCEOFFFEEDBACK | DETACHED_PROCESS` 启动后台 `pythonw.exe`，使资源管理器在点击瞬间停止鼠标转圈，不再等待长达 5 秒的系统反馈超时。
- **双击打开视频提速 ~2.7 秒 & 热唤醒免启动 Python**：
  - 修复 [app.py](file:///G:/secert/VideoBox/app.py) 中 `_try_forward_to_running_instance` 与 `_find_free_port` 对未监听的 `127.0.0.1:18765` 执行阻塞 `connect` 触发 Windows 2 秒 TCP SYN 超时重传的问题，改为 `<1ms` 的本地 `socket.bind` 端口占探与 `data/.running_port` 端口记录，冷启动耗时直降约 2.7 秒。
  - 当播放器已在后台运行时，`VideoBox.exe` 直接在原生 C# 中通过本地 HTTP 转发 `/api/open-file` 切换视频，无需额外拉起 `pythonw.exe` 进程，实现毫秒级响应。

---

## [v3.1] 2026-12-26 00:29
### 系统集成增强
- **完善视频缩略图类型识别（`PerceivedType = "video"`）**：
  - 在 [register_windows_assoc.py](file:///G:/secert/VideoBox/register_windows_assoc.py) 中为 `VideoBox.VideoFile` 注册 `PerceivedType = "video"`，并在检测到系统已安装 **Icaros**（`Xanashi.Icaros`）时自动为 `VideoBox.VideoFile` 及全部视频扩展名启用 FFmpeg 缩略图解析（含 HEVC/H.265 `.mp4`、`.mkv`、`.flv`、`.rmvb` 等系统原本无法显示封面的格式）。

---

## [v3.0] 2026-12-26 00:26
### 性能优化与体验升级
- **外部打开视频「临时文件夹收纳箱」机制（默认关闭 · 关闭程序即销毁）**：
  - 通过 Windows「打开方式 / 其他应用」打开本地视频时，播放器右侧收纳箱**默认保持关闭**（不影响主库原有的记住状态）。
  - 若主动展开右侧收纳箱，会以**当前打开视频所在的文件夹**作为临时收纳箱展示同目录其他视频方便切换，但**不会写入正式收纳箱列表或 `library.json`**；退出播放或关闭程序后该临时收纳箱自动消失。
- **启动速度大幅优化 & 极速渲染**：
  - **后端懒加载与摘要单文件索引**：`app.py` 延迟后台预热重型媒体库（`PyAV`/`Pillow`/`ffmpeg`），`storage.py` 改为懒加载 1.6MB 的 `meta_cache.json`，并新增轻量级分箱摘要索引 `data/box_cache/_summaries.json`，启动 `/api/state` 无需全量解析所有分箱视频列表即可毫秒级返回。
  - **前端分批渐进概览 & 异步脚本**：首页「全部收纳箱」升级为 `IntersectionObserver` 分批懒加载（首屏仅渲染 16 张卡片 + 异步图像解码），外链脚本添加 `defer` 不再阻塞首帧。
- **新增精致开场启动动画（Splash Screen）**：
  - 在 [templates/index.html](file:///G:/secert/VideoBox/templates/index.html) 内联首帧启动遮罩 `#app-splash`（粉红发光播放标识脉冲入场 + 渐变流动条），外部直接打开视频时极速淡出无缝起播。

---

## [v2.9] 2026-12-26 00:15
### 系统集成优化
- **新增原生图标启动器 `VideoBox.exe`，修复右键「打开方式」显示 Python 图标的问题**：
  - 编译内置 `static/videobox.ico` 多分辨率图标的轻量 Windows 启动器 `VideoBox.exe`（仅 ~24 KB，无黑框启动并自动定位本机 `pythonw.exe` 传入 `"%1"`）。
  - 升级 [register_windows_assoc.py](file:///G:/secert/VideoBox/register_windows_assoc.py)，将 `VideoBox.VideoFile`（含 `DefaultIcon`、`Application\ApplicationIcon`、`shell\open\Icon`）及 `Applications\VideoBox.exe` 全部绑定到 `VideoBox.exe`，并调用 `SHChangeNotify` / `ie4uinit` 刷新资源管理器图标缓存。

---

## [v2.8] 2026-12-26 00:10
### 系统集成
- **支持作为 Windows 视频「打开方式」与「默认播放器」**：
  - [app.py](file:///G:/secert/VideoBox/app.py) 与 [storage.py](file:///G:/secert/VideoBox/storage.py) 新增外部视频文件路径参数接入与单实例唤醒机制（`GET /api/ping`、`POST /api/open-file`、`GET /api/open-file/pending`）：从资源管理器右键或双击视频时自动打开主界面即刻播放；若 VideoBox 已在运行中，则自动将新视频转发至现有窗口播放，无需重复打开多个主窗口。
  - 若打开的视频位于已有收纳箱内则直接定位该收纳箱连播；若位于收纳箱外部文件夹（如桌面或下载目录），自动加载同目录视频支持上下切换。
  - 新增 [register_windows_assoc.py](file:///G:/secert/VideoBox/register_windows_assoc.py) 及一键批处理 [设为Windows视频打开方式_注册.bat](file:///G:/secert/VideoBox/设为Windows视频打开方式_注册.bat) / [取消Windows打开方式关联_卸载.bat](file:///G:/secert/VideoBox/取消Windows打开方式关联_卸载.bat)，免管理员权限将 **VideoBox 视频收纳箱** 注册到当前用户 `OpenWithProgids` 与 Windows「默认应用」（关联全部支持的视频扩展名）。

---

## [v2.7] 2026-12-20 22:35
### 播放操控升级
- **右方向键（`→`）支持「点按快进 5 秒 · 长按 2x / 3x 倍速快进」**：
  - **点按（短按释放）右方向键**：保持原有快进 `+5s` 功能。
  - **长按右方向键（按住 ≥ 220ms）**：自动切换为高倍速播放并展示顶部悬浮提示「⚡ 长按 → · 2x/3x 倍速快进中」，松开按键后即时恢复原有播放倍速（主播放器与多开小窗均同步支持）。
- **支持自定义长按倍速（2x / 3x）**：
  - 在播放器「倍速」菜单中新增「**长按右方向键 → 快进倍速**」切换项（`⚡ 2x 倍速` / `🚀 3x 倍速`，默认 `2x`），设置持久化保存至 `data/library.json`。

---

## [v2.6] 2026-12-02 23:52
### 新增与优化
- **封面模式悬停自动播放**：
  - 修复开启「🖼 封面模式」后鼠标悬停视频卡片不自动预览播放的问题；现在无论是否开启封面模式（且兼容全格式转码预览），鼠标悬停视频卡片或封面均可自动播放预览。
- **右上角悬停预览声音开关（喇叭图标）**：
  - 在全部收纳箱、收纳箱详情、全局搜索与我的收藏夹右上角新增 **🔇 / 🔊** 喇叭按钮（**默认无声**，持久化记忆状态）；点亮喇叭后，鼠标悬停预览视频时同步播放正常声音，熄灭则保持静音。
- **多窗口「🪟 小窗播放」功能（支持同时播放多个视频）**：
  - **播放器右下角**：新增「**🪟 小窗播放**」按钮，按照当前视频画面等大小（按比例与屏幕安全边界自适应）弹出独立小窗继续播放，支持置顶、旋转、点赞、收藏、进度条拖拽、倍速、循环与音量控制。
  - **选片界面右键菜单**：在任意视频卡片右键菜单新增「**🪟 小窗播放（新窗口）**」，可同时打开多个独立小窗并行播放不同视频。

---

## [v2.5] 2026-12-02 19:33
### 新增功能
- **左上角「我的收纳箱 ↻」新增右键「🔍 深度刷新」**：
  - 右键点击左侧「**我的收纳箱**」标题或「**↻**」刷新按钮，可选择「**↻ 普通刷新**」或「**🔍 深度刷新**」。
  - 深度刷新会自动扫描**所有已添加收纳箱的父目录**以及**便携根目录（`secert`）**，智能跳过应用自身目录（`VideoBox`）、空目录及已收录的收纳箱目录，若发现包含视频的新增文件夹则自动以相对路径新增为视频收纳箱，并同步刷新缩略图与缓存。

---

## [v2.4] 2026-12-02 19:18
### 跨平台便携化 & Mac 版本
- **整体迁移至 `G:\secert\VideoBox`（全相对路径关联）**：
  - 所有位于父目录 `G:\secert` 下的收纳箱路径均以跨系统兼容的 `../...` 相对路径保存在 `data/library.json` 与 `data/meta_cache.json` 中，并将 `video_id`、收藏、点赞、评论、视频别名、旋转方向、缩略图缓存及分箱缓存统一迁移为基于相对路径的可移植标识。
  - 将整个父目录复制到其他盘符、其他 Windows 电脑或 Mac 电脑时，无需重新扫描或导入即可保留全部数据直接运行。
- **新增 Mac 版本（macOS 兼容与双启动入口）**：
  - 新增 **`VideoBox.app`** 应用包与 **`VideoBox_Mac.command`** 启动脚本（附带 [requirements.txt](file:///G:/secert/VideoBox/requirements.txt) 与 [MAC使用说明.md](file:///G:/secert/VideoBox/MAC使用说明.md)），支持首次运行自动初始化 `.venv_mac` 虚拟环境与 `AppIcon.icns` 图标。
  - 适配 macOS Finder 定位（`open -R`）、原生目录选择器（`osascript` 回退）、Safari/WKWebView 原生 HLS（`application/vnd.apple.mpegurl`）播放，并按当前系统动态判定格式直放兼容性。
- **升级 Windows 启动器与快捷方式**：
  - [启动刷视频App.bat](file:///G:/secert/VideoBox/启动刷视频App.bat) 自动探测本机 `pythonw` / `Anaconda` / `Python`，`Win+S` 开始菜单快捷方式同步更新指向 `G:\secert\VideoBox`。

---

## [v2.3] 2026-12-02 18:52
### 问题修复
- **修复切换/替换视频封面后刷新不更新的问题**：
  - 后端 [media.py](file:///c:/Users/Administrator/AppData/voice_app/VideoBox/media.py) 新增缓存新鲜度校验 `_is_thumb_stale`（自动检测视频文件或同目录封面图修改时间变化）与 `invalidate_thumbnails` 清理函数。
  - 修复 [app.py](file:///c:/Users/Administrator/AppData/voice_app/VideoBox/app.py) 中 `/api/thumb/<video_id>` 缓存头（由 `max-age=604800` 调整为 `no-cache, must-revalidate` + 条件请求），并在全局刷新、收纳箱刷新与收藏夹刷新（`?refresh=1`）时清除对应缩略图缓存。
  - 前端 [app.js](file:///c:/Users/Administrator/AppData/voice_app/VideoBox/static/js/app.js) 点击「↻ 刷新」时递增缩略图缓存版本号 `thumbBust` 并同步重新渲染当前收纳箱、收藏夹、全局搜索、首页概览与右侧抽屉。

---

## [v2.2] 2026-12-02 18:19
### 体验优化
- **优化点赞交互（左键点赞 · 右键取消点赞）**：
  - 在播放器右侧操作栏点赞按钮上支持 **左键点击点赞（`+1`）**、**右键点击取消点赞（`-1`，最低归零）**，并同步切换红心 `❤️` / 白心 `🤍` 状态图标与提示文字。
  - 在视频卡片右键菜单中也同步新增「**🤍 取消点赞 (-1)**」快捷入口（当点赞数大于 `0` 时展示）。

---

## [v2.1] 2026-12-02 15:58
### 体验优化
- **优化「🎲 随机刷」回溯历史逻辑**：
  - 在「随机刷」模式下维护本次会话的播放历史栈（`randomHistory`）：往下滑 / 点击「下一个」时记录随机抽取的视频；**往上滑 / 点击「上一个」时准确返回到刚才看过的上一个视频**（而非重新随机抽取），再次往下滑也可顺着历史前进到底端后再继续随机抽取新视频。

---

## [v2.0] 2026-12-02 15:54
### 新增功能
- **⭐ 收藏夹（单次收藏防重复）**：
  - 播放器右侧栏及视频右键菜单新增「**⭐ 收藏**」操作；每个视频只能被收藏一次，重复点击为取消收藏，状态持久化保存至 `data/library.json`。
  - 左侧导航新增「**⭐ 我的收藏夹**」专属视图，支持搜索、封面模式切换、排序与一键短视频连播，视频缩略图右上角显示已收藏星标。
- **❤️ 点赞与按点赞量排序**：
  - 播放器右侧栏及视频右键菜单新增「**❤️ 点赞**」按钮，支持多次点赞累加计数，且卡片及播放器即时刷新点赞数。
  - 收纳箱列表、收藏夹、全局搜索及播放器排序弹出层统一新增「**❤️ 点赞**」排序（支持正序/逆序，按点赞量高低快速筛选热门视频）。
- **💬 视频评论系统（头像 · 姓名 · 时间 · 内容）**：
  - 播放器右侧栏新增「**💬 评论**」按钮（快捷键 `C`），点击即在右侧面板切换至视频评论区，每条评论展示 **评论者头像、姓名、评论时间与评论内容**，并支持删除评论及切换回收纳箱列表。
  - 支持点击评论头像切换表情头像及编辑评论昵称，个人信息自动持久化记忆；覆盖原文件重命名时同步迁移收藏、点赞与评论数据。

---

## [v1.9] 2026-12-02 14:16
### 界面优化
- **轻量化「全部收纳箱」卡片**：移除首页每个收纳箱卡片底部拥挤的一排操作按钮（查看视频、置顶、打开目录、重命名、删除），仅保留封面拼图、名称与路径展示；所有操作统一收拢至 **鼠标右键菜单**（新增「🎬 查看视频」入口），界面更简洁清爽。

---

## [v1.8] 2026-12-02 13:33
### 问题修复
- **修复重命名方式默认与持久化问题**：
  - 将视频重命名的默认模式调整为「**💾 覆盖原视频名称**」。
  - 在切换命名方式单选框时立即保存 `rename_mode` 偏好（无论随后点击确定还是取消都会记住选择），并同步关闭 HTML/JS/CSS 的 WebView 缓存以避免更新后加载旧版前端脚本。

---

## [v1.7] 2026-12-02 13:22
### 性能与体验优化
- **记住用户操作选择**：
  - 视频重命名弹窗自动记忆用户上次选择的模式（例如选择过一次「覆盖原视频名称」后，下次重命名默认选中该模式）。
  - 同步记忆添加文件夹时「包含子文件夹」勾选状态及播放器「右侧收纳箱抽屉」展开/收起状态。
- **收纳箱缓存与零卡顿打开**：
  - 新增本地分箱缓存目录 `data/box_cache/<box_id>.json`，持久化缓存每个收纳箱的视频列表、数量、大小、封面预览及后台探测到的时长/编码信息；下次启动 App 或打开同一收纳箱时直接毫秒级读取，不再重复遍历磁盘。
  - 主视频网格与全局搜索网格升级为 `48` 项分批渐进渲染，并配合缩略图生成并发限流（避免同时并发读盘引发磁盘卡顿），点击「↻ 刷新」时按需重新扫描目录。

---

## [v1.6] 2026-12-02 13:09
### 新增功能
- **左上角「🎲 随机刷」模式**：
  - 在左上角导航区新增「**🎲 随机刷**」按钮，点击即可跨所有已加入随机池的收纳箱随机刷视频，且播放过程中「下一个」与「上一个」均为随机抽取。
  - **默认全员加入**：已有收纳箱与之后新建/批量导入的收纳箱默认全部加入随机刷池。
  - **灵活添加与移出**：在左侧收纳箱右键菜单新增「**🎲 移出随机刷 / 加入随机刷**」快速切换，也可右键点击「🎲 随机刷」按钮或点击其右侧「⚙」管理按钮批量勾选/取消参与随机刷的收纳箱。

---

## [v1.5] 2026-12-02 12:57
### 新增功能
- **开始菜单快捷方式与专属图标（支持 `Win + S` 搜索）**：
  - 生成多尺寸应用图标 [videobox.ico](static/videobox.ico) 并绑定至桌面窗口及任务栏。
  - 在 Windows 开始菜单程序目录创建快捷方式 `VideoBox 视频收纳箱.lnk`（无控制台黑框直接启动），按下 `Win + S` 搜索 `videobox` 或 `视频收纳箱` 即可快速打开应用。

---

## [v1.4] 2026-12-02 12:55
### 新增功能
- **视频重命名（支持 App 记忆 / 覆盖原文件名）**：
  - 在视频网格卡片右上角悬停按钮 `✏️`、视频卡片右键菜单、播放器右侧抽屉卡片右键菜单以及播放界面左下角标题旁均新增「重命名视频」入口。
  - **仅记忆在 App 中**：不修改硬盘原文件，仅保存应用内别名（支持一键「恢复原名」），且支持全局搜索与按名称排序。
  - **覆盖原视频名称**：直接重命名本地磁盘上的视频文件（自动保留原扩展名），并同步迁移缩略图缓存、元数据缓存与单视频旋转角度记忆；校验非法字符与同名冲突。

---

## [v1.3] 2026-12-02 12:32
### 新增与优化
- **按视频时长排序**：在收纳箱视频列表、全局搜索结果及播放器排序菜单中新增「时长正序 / 逆序」排序；未探测时长的视频在后台自动探测完成后会自动重排。
- **左侧收纳箱右键菜单**：在左侧收纳箱列表（及首页收纳箱卡片）鼠标右键可弹出快捷菜单，支持 **置顶 / 取消置顶**、**直接刷视频**、**上移 / 下移**、**重命名**、**打开文件夹** 与 **删除收纳箱**（仅移除记录，不删除本地文件）。
- **自定义排序收纳箱**：支持在左侧收纳箱列表与首页卡片直接 **拖拽排序**，同时支持通过右键菜单上移/下移；排序与置顶状态会永久保存，并同步至播放器右侧收纳箱切换栏。
- **更新日志记录**：新增 [CHANGELOG.md](CHANGELOG.md) 与应用内「📜 更新日志」查看弹窗，持续记录每次更新的时间与内容。

---

## [v1.2] 2026-12-01 19:01
### 新增功能
- **多方位视频旋转（单视频记忆）**：播放界面新增旋转控制（`0°`、`90°`、`180°`、`270°` 及左转/右转 `90°` 快捷键 `R`），每个视频的旋转角度独立记忆并持久化保存。
- **自适应播放与尺寸调整**：新增「智能自适应 (`contain`)」、「铺满窗口 (`cover`)」、「拉伸铺满 (`fill`)」、「原始尺寸 (`original`)」四种模式及 `50% ~ 200%` 自由缩放滑块；监听窗口尺寸与右侧抽屉开关变化，旋转后同样自动计算最佳铺满比例。

---

## [v1.1] 2026-12-01 18:06
### 新增与修复
- **修复右侧收纳箱卡片重叠问题**：重构右侧抽屉卡片比例布局（固定 3:4 比例容器 + `min-height: 0` + `grid-auto-rows: max-content`）并引入分批渐进加载，视频数量较多时依然清晰不重叠。
- **新增全局搜索**：支持跨所有已保存的收纳箱进行空格多关键词搜索（快捷键 `Ctrl+K`），支持按收纳箱筛选、排序及一键「刷搜索结果」。
- **新增封面模式**：默认关闭并记忆开关状态；开启后优先按「同目录同名封面图 → 视频内嵌封面流（`attached_pic` / MKV 图片附件）→ 视频首帧」展示。

---

## [v1.0] 2026-12-01 17:40
### 初始版本发布
- **全格式视频播放引擎**：基于 `av` (PyAV) + `imageio-ffmpeg` + `hls.js`，原生格式走 HTTP `206` 分段直放，其余封装/编码（MKV/AVI/FLV/WMV/RMVB/TS 等）走按需 HLS 实时切片，支持拖动进度条与 `0.5x ~ 3.0x` 倍速。
- **收纳箱永久保存与批量导入**：支持单文件夹添加与父目录扫描批量导入子文件夹。
- **短视频刷片交互**：实现视频网格浏览、滚轮/键盘上下切换短视频播放、右侧收纳箱抽屉及顶部切换不同收纳箱。
