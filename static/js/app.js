(() => {
  "use strict";

  const SPEED_LIST = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 3];
  const VB_WIN_ID = window.__VB_WIN_ID__ || "main";
  const IS_EXTERNAL_WINDOW = Boolean(window.__VB_EXTERNAL_ONLY__);

  const state = {
    boxes: [],
    preferences: {
      speed: 1.0,
      long_press_speed: 2.0, // 2.0 | 3.0 when holding ArrowRight
      sort_by: "name",
      sort_order: "asc",
      play_mode: "sequence", // sequence | loop | pause
      volume: 0.9,
      muted: false,
      cover_mode: false,
      hover_sound: false,    // hover preview sound (default muted)
      fit_mode: "contain",   // contain | cover | fill | original
      video_scale: 1.0,
      rename_mode: "disk",   // disk | app
      add_include_subfolders: true,
      drawer_open: false,
      auto_hide_hud: true,
      auto_hide_delay: 2.5,
      resume_playback: false,
      resume_mode: "watch",
      resume_threshold_sec: 30,
      seek_preview: true,
      tray_resident: false,
      denoise_mode: "off",
      sub_scale: 1.0,
      sub_pos: 100,
    },
    boxCache: {},            // box_id -> { box, videos, exists, total_size, video_count }
    thumbBust: 0,            // cache-buster bumped on manual refresh so updated covers reload
    videoRotations: {},      // video_id -> 0|90|180|270
    currentRotation: 0,
    videoStretches: {},      // video_id -> { x, y }
    currentStretch: { x: 1.0, y: 1.0 },
    videoColors: {},         // video_id -> { brightness, contrast, saturation }
    currentColor: { brightness: 0, contrast: 0, saturation: 0 },
    abLoop: { a: null, b: null },
    playbackPositions: {},   // video_id -> { pos, duration, updated_at }
    recentVideos: [],
    recentViewMode: "recent", // recent | leaderboard
    watchSession: { videoId: null, totalSec: 0, lastTickAt: 0, pendingDelta: 0, countedPlay: false },
    libraryLoaded: false,
    activeView: "overview", // overview | box-grid | global-search | favorites | recent
    currentBoxId: null,
    currentBoxData: null, // { box, videos, exists, total_size }
    gridVideosRaw: [],    // unsorted from server or sorted
    gridVideosSorted: [],
    searchQuery: "",
    probeAbortId: 0,

    // Favorites & Social state
    favoritesCount: 0,
    favoritesRaw: [],
    favoritesSorted: [],
    favoritesSearch: "",
    userProfile: { name: "我", avatar: "😎" },

    // Global search state
    globalQuery: "",
    globalSearchRaw: [],
    globalSearchSorted: [],
    globalSearchBoxes: [],
    globalFilterBoxId: "all",
    globalSearchToken: 0,

    // Player state
    playerOpen: false,
    lastOpenSeq: 0,
    externalSession: false,
    tempBox: null, // { id: "__temp_dir__", name, path, video_count, videos }
    tempBoxSort: null, // { sort_by, sort_order, time_field, sort_source }
    randomFeedMode: false,
    randomHistory: [],
    randomHistoryPos: -1,
    playingBoxId: null,
    queue: [],
    currentIndex: -1,
    currentVideo: null,
    drawerOpen: false,
    drawerMode: "boxes", // boxes | comments
    drawerBoxId: null,
    drawerVideos: [],
    currentComments: [],
    hls: null,
    activeHlsVideoId: null,
    nativeMpvActive: false,
    mpvAdoptedPrestart: false,
    mpv: { time: 0, duration: 0, paused: false, width: 0, height: 0, ready: false },
    loadToken: 0,
    wheelLockUntil: 0,
    isDraggingProgress: false,
    durationFallback: 0,

    // Modals
    batchCandidates: [],
    renameBoxId: null,
  };

  const rightHoldState = {
    down: false,
    longActive: false,
    timer: null,
    wasPaused: false,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);
  const el = {
    navOverview: $("nav-overview"),
    navRandomFeed: $("nav-random-feed"),
    randomPoolBadge: $("random-pool-badge"),
    navGlobalSearch: $("nav-global-search"),
    globalSearchBadge: $("global-search-badge"),
    navFavorites: $("nav-favorites"),
    favoritesBadge: $("favorites-badge"),
    navRecent: $("nav-recent"),
    recentBadge: $("recent-badge"),
    sidebarGlobalSearch: $("sidebar-global-search"),
    sidebarGlobalSearchClear: $("sidebar-global-search-clear"),
    toggleCoverMode: $("toggle-cover-mode"),
    totalBoxesBadge: $("total-boxes-badge"),
    sidebarBoxList: $("sidebar-box-list"),
    viewOverview: $("view-overview"),
    viewBoxGrid: $("view-box-grid"),
    viewGlobalSearch: $("view-global-search"),
    viewFavorites: $("view-favorites"),
    viewRecent: $("view-recent"),
    recentStats: $("recent-stats"),
    recentEmpty: $("recent-empty"),
    recentVideoGrid: $("recent-video-grid"),
    overviewEmpty: $("overview-empty"),
    overviewGrid: $("overview-grid"),
    overviewGlobalSearch: $("overview-global-search"),

    globalSearchInput: $("global-search-input"),
    globalSearchClear: $("global-search-clear"),
    globalSearchStats: $("global-search-stats"),
    globalSearchBoxFilters: $("global-search-box-filters"),
    globalSearchEmpty: $("global-search-empty"),
    globalEmptyTitle: $("global-empty-title"),
    globalEmptyDesc: $("global-empty-desc"),
    globalVideoGrid: $("global-video-grid"),

    favoritesStats: $("favorites-stats"),
    favoritesSearchInput: $("favorites-search-input"),
    favoritesSearchClear: $("favorites-search-clear"),
    favoritesSortGroup: $("favorites-sort-group"),
    favoritesEmpty: $("favorites-empty"),
    favoritesVideoGrid: $("favorites-video-grid"),
    globalSortGroup: $("global-sort-group"),

    boxGridTitle: $("box-grid-title"),
    boxGridStats: $("box-grid-stats"),
    boxGridPath: $("box-grid-path"),
    boxGridEmpty: $("box-grid-empty"),
    boxGridEmptyDesc: $("box-grid-empty-desc"),
    videoGrid: $("video-grid"),
    gridSearchInput: $("grid-search-input"),
    gridSearchClear: $("grid-search-clear"),
    gridSortGroup: $("grid-sort-group"),

    playerOverlay: $("player-overlay"),
    playerStage: $("player-stage"),
    videoContainer: $("video-container"),
    mainVideo: $("main-video"),
    playerLoading: $("player-loading"),
    playerLoadingText: $("player-loading-text"),
    centerFlash: $("player-center-flash"),
    boostBadge: $("player-boost-badge"),
    playerResumePill: $("player-resume-pill"),
    playerResumeText: $("player-resume-text"),
    btnResumeRestart: $("btn-resume-restart"),
    playerQueueBadge: $("player-queue-badge"),
    playerTranscodeBadge: $("player-transcode-badge"),
    playerBoxTag: $("player-box-tag"),
    playerDateTag: $("player-date-tag"),
    playerVideoTitle: $("player-video-title"),
    playerMetaTags: $("player-meta-tags"),

    btnSideLike: $("btn-side-like"),
    sideLikeCount: $("side-like-count"),
    btnSideComment: $("btn-side-comment"),
    sideCommentCount: $("side-comment-count"),
    btnSideFav: $("btn-side-fav"),
    sideFavLabel: $("side-fav-label"),
    popoverToolbox: $("popover-toolbox"),
    popoverSpeed: $("popover-speed"),
    speedOptionsList: $("speed-options-list"),
    popoverRotate: $("popover-rotate"),
    popoverFit: $("popover-fit"),
    popoverDenoise: $("popover-denoise"),
    popoverTracks: $("popover-tracks"),
    videoScaleSlider: $("video-scale-slider"),
    scaleValueLabel: $("scale-value-label"),
    videoStretchX: $("video-stretch-x"),
    videoStretchY: $("video-stretch-y"),
    stretchXLabel: $("stretch-x-label"),
    stretchYLabel: $("stretch-y-label"),
    colorBrightness: $("color-brightness"),
    colorContrast: $("color-contrast"),
    colorSaturation: $("color-saturation"),
    colorBrightnessLabel: $("color-brightness-label"),
    colorContrastLabel: $("color-contrast-label"),
    colorSaturationLabel: $("color-saturation-label"),
    tracksAudioList: $("tracks-audio-list"),
    tracksSubList: $("tracks-sub-list"),
    subScaleSlider: $("sub-scale-slider"),
    subScaleLabel: $("sub-scale-label"),
    subPosSlider: $("sub-pos-slider"),
    subPosLabel: $("sub-pos-label"),
    popoverSort: $("popover-sort"),
    btnReshuffle: $("btn-reshuffle"),

    progressWrapper: $("progress-wrapper"),
    progressBuffered: $("progress-buffered"),
    progressFilled: $("progress-filled"),
    progressThumb: $("progress-thumb"),
    progressPreviewCard: $("progress-preview-card"),
    progressPreviewImg: $("progress-preview-img"),
    progressPreviewTime: $("progress-preview-time"),
    progressTooltip: $("progress-tooltip"),
    dndDropOverlay: $("dnd-drop-overlay"),
    btnPlayPause: $("btn-play-pause"),
    timeCurrent: $("time-current"),
    timeTotal: $("time-total"),
    ctrlVideoFormat: $("ctrl-video-format"),
    btnCtrlMode: $("btn-ctrl-mode"),
    btnCtrlAb: $("btn-ctrl-ab"),
    btnCtrlSort: $("btn-ctrl-sort"),
    btnCtrlSpeed: $("btn-ctrl-speed"),
    btnCtrlRotate: $("btn-ctrl-rotate"),
    btnCtrlFit: $("btn-ctrl-fit"),
    btnCtrlDenoise: $("btn-ctrl-denoise"),
    btnCtrlTracks: $("btn-ctrl-tracks"),
    btnCtrlToolbox: $("btn-ctrl-toolbox"),
    btnMute: $("btn-mute"),
    volumeSlider: $("volume-slider"),
    btnCtrlDrawer: $("btn-ctrl-drawer"),

    playerDrawer: $("player-drawer"),
    tabDrawerBoxes: $("tab-drawer-boxes"),
    tabDrawerComments: $("tab-drawer-comments"),
    drawerCommentBadge: $("drawer-comment-badge"),
    drawerBoxesPane: $("drawer-boxes-pane"),
    drawerCommentsPane: $("drawer-comments-pane"),
    btnDrawerLocate: $("btn-drawer-locate"),
    drawerBoxTabs: $("drawer-box-tabs"),
    drawerBoxMeta: $("drawer-box-meta"),
    drawerVideoGrid: $("drawer-video-grid"),

    btnCommentAvatar: $("btn-comment-avatar"),
    inputCommentAuthor: $("input-comment-author"),
    commentsList: $("comments-list"),
    inputCommentContent: $("input-comment-content"),
    btnSendComment: $("btn-send-comment"),
  };

  // ========================================================
  // Utilities
  // ========================================================
  function toast(msg) {
    const box = $("toast-container");
    const node = document.createElement("div");
    node.className = "toast";
    node.textContent = msg;
    box.appendChild(node);
    setTimeout(() => node.remove(), 2600);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `请求失败 (${res.status})`);
    }
    return data;
  }

  function formatDuration(sec) {
    if (!sec || !isFinite(sec) || sec <= 0) return "--:--";
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    let idx = 0;
    let val = bytes;
    while (val >= 1024 && idx < units.length - 1) {
      val /= 1024;
      idx++;
    }
    return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
  }

  function formatDate(ts) {
    if (!ts) return "";
    const d = new Date(ts * 1000);
    const now = new Date();
    const diffDays = Math.floor((now - d) / 86400000);
    if (diffDays === 0) return "今天";
    if (diffDays === 1) return "昨天";
    if (diffDays > 1 && diffDays < 7) return `${diffDays}天前`;
    const m = d.getMonth() + 1;
    const day = d.getDate();
    if (d.getFullYear() === now.getFullYear()) return `${m}月${day}日`;
    return `${d.getFullYear()}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function formatDateTime(ts) {
    if (!ts) return "";
    const d = typeof ts === "number" ? new Date(ts * 1000) : new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${y}-${m}-${day} ${hh}:${mm}`;
  }

  function naturalCompare(a, b) {
    return a.localeCompare(b, "zh-Hans-CN", { numeric: true, sensitivity: "base" });
  }

  function shuffleCopy(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  function getActiveSortPrefs() {
    if ((IS_EXTERNAL_WINDOW || state.externalSession) && state.tempBox && state.tempBoxSort) {
      return state.tempBoxSort;
    }
    return {
      sort_by: state.preferences.sort_by || "name",
      sort_order: state.preferences.sort_order || "asc",
      time_field: "mtime",
      sort_source: "prefs",
    };
  }

  function sortVideoList(videos, sortBy, sortOrder, timeField = "mtime") {
    if (sortBy === "random") {
      return shuffleCopy(videos);
    }
    const sign = sortOrder === "desc" ? -1 : 1;
    return videos.slice().sort((a, b) => {
      if (sortBy === "time") {
        const av = timeField === "ctime" ? (a.ctime || a.mtime || 0) : (a.mtime || 0);
        const bv = timeField === "ctime" ? (b.ctime || b.mtime || 0) : (b.mtime || 0);
        const diff = av - bv;
        if (diff !== 0) return diff * sign;
      } else if (sortBy === "size") {
        const diff = (a.size || 0) - (b.size || 0);
        if (diff !== 0) return diff * sign;
      } else if (sortBy === "duration") {
        const aMissing = a.duration === null || a.duration === undefined;
        const bMissing = b.duration === null || b.duration === undefined;
        if (aMissing !== bMissing) return aMissing ? 1 : -1;
        const diff = (a.duration || 0) - (b.duration || 0);
        if (diff !== 0) return diff * sign;
      } else if (sortBy === "likes") {
        const diff = (a.likes || 0) - (b.likes || 0);
        if (diff !== 0) return diff * sign;
      }
      return naturalCompare(a.name || a.filename, b.name || b.filename) * sign;
    });
  }

  function getSortShortLabel(sortBy, sortOrder) {
    if (sortBy === "random") return "随机";
    const arrow = sortOrder === "desc" ? "↓" : "↑";
    if (sortBy === "time") return `时间${arrow}`;
    if (sortBy === "size") return `大小${arrow}`;
    if (sortBy === "duration") return `时长${arrow}`;
    if (sortBy === "likes") return `点赞${arrow}`;
    return `名称${arrow}`;
  }

  function getSortFullLabel(sortBy, sortOrder) {
    if (sortBy === "random") return "🎲 随机播放";
    const dir = sortOrder === "desc" ? "逆序" : "正序";
    if (sortBy === "time") return `🕒 时间${dir}`;
    if (sortBy === "size") return `💾 大小${dir}`;
    if (sortBy === "duration") return `⏱ 时长${dir}`;
    if (sortBy === "likes") return `❤️ 点赞${dir}`;
    return `🔤 名称${dir}`;
  }

  function getBoxName(boxId) {
    if (state.tempBox && boxId === state.tempBox.id) {
      return state.tempBox.name;
    }
    const found = state.boxes.find((b) => b.id === boxId);
    return found ? found.name : "收纳箱";
  }

  function getVisibleBoxes() {
    if ((IS_EXTERNAL_WINDOW || state.externalSession) && state.tempBox) {
      return [state.tempBox];
    }
    if (IS_EXTERNAL_WINDOW) return [];
    return state.boxes;
  }

  function getThumbUrl(urlOrVideo) {
    const base = typeof urlOrVideo === "string" ? urlOrVideo : (urlOrVideo && urlOrVideo.thumb_url) || "";
    if (!base) return "";
    const params = [];
    if (state.preferences.cover_mode) params.push("mode=cover");
    if (state.thumbBust) params.push(`t=${state.thumbBust}`);
    if (!params.length) return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}${params.join("&")}`;
  }

  // ========================================================
  // State & Navigation
  // ========================================================
  async function loadPlayerConfig() {
    const data = await api("/api/player-config");
    state.videoRotations = data.video_rotations || {};
    state.videoStretches = data.video_stretches || {};
    state.videoColors = data.video_colors || {};
    state.playbackPositions = data.playback_positions || {};
    state.favoritesCount = data.favorites_count || 0;
    state.userProfile = { ...state.userProfile, ...(data.user_profile || {}) };
    state.preferences = { ...state.preferences, ...(data.preferences || {}) };
    applyPreferencesUI();
    applyUserProfileUI();
  }

  async function ensureLibraryLoaded() {
    if (IS_EXTERNAL_WINDOW || state.libraryLoaded) return;
    await loadInitialState(false);
  }

  async function loadInitialState(refresh = false) {
    if (IS_EXTERNAL_WINDOW) {
      state.libraryLoaded = true;
      renderSidebar();
      if (state.tempBox) {
        openBoxGrid(state.tempBox.id);
      }
      return;
    }
    if (refresh) {
      state.boxCache = {};
      state.thumbBust = Date.now();
    }
    const data = await api(`/api/state${refresh ? "?refresh=1" : ""}`);
    state.libraryLoaded = true;
    state.boxes = data.boxes || [];
    state.videoRotations = data.video_rotations || {};
    state.videoStretches = data.video_stretches || {};
    state.videoColors = data.video_colors || {};
    state.playbackPositions = data.playback_positions || {};
    state.favoritesCount = data.favorites_count || 0;
    state.userProfile = { ...state.userProfile, ...(data.user_profile || {}) };
    state.preferences = { ...state.preferences, ...(data.preferences || {}) };
    applyPreferencesUI();
    applyUserProfileUI();
    renderSidebar();
    renderOverview();
    if (state.activeView === "favorites") {
      await fetchAndRenderFavorites(refresh);
    } else if (state.activeView === "recent") {
      await fetchAndRenderRecent();
    } else if (refresh && state.activeView === "box-grid" && state.currentBoxId) {
      await fetchAndRenderBoxGrid(state.currentBoxId, true);
    } else if (refresh && state.activeView === "global-search" && state.globalQuery.trim()) {
      await performGlobalSearch(state.globalQuery);
    }
    if (refresh && state.playerOpen) {
      if (state.currentVideo) {
        el.mainVideo.poster = state.preferences.cover_mode ? getThumbUrl(state.currentVideo) : "";
      }
      if (state.drawerOpen && state.drawerMode === "boxes" && state.drawerBoxId) {
        await loadDrawerBox(state.drawerBoxId);
      }
    }
  }

  async function savePreference(patch) {
    state.preferences = { ...state.preferences, ...patch };
    applyPreferencesUI();
    try {
      await api("/api/preferences", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
    } catch (_) {}
  }

  function toggleCoverMode(force) {
    const next = typeof force === "boolean" ? force : !state.preferences.cover_mode;
    savePreference({ cover_mode: next });
    renderOverview();
    if (state.activeView === "box-grid") {
      renderVideoGrid();
    } else if (state.activeView === "global-search") {
      renderGlobalSearchGrid();
    } else if (state.activeView === "favorites") {
      renderFavoritesGrid();
    }
    if (state.playerOpen && state.drawerOpen) {
      renderDrawerVideos();
    }
    toast(next ? "已开启封面模式（优先显示视频封面）" : "已关闭封面模式（显示视频画面帧）");
  }

  function toggleHoverSound(force) {
    const next = typeof force === "boolean" ? force : !state.preferences.hover_sound;
    savePreference({ hover_sound: next });
    toast(next ? "🔊 已开启悬停预览声音" : "🔇 已关闭悬停预览声音（静音）");
  }

  function applyPreferencesUI() {
    const { speed, long_press_speed, sort_by, sort_order, play_mode, volume, muted, cover_mode, hover_sound } = state.preferences;

    // Cover Mode UI
    const isCover = Boolean(cover_mode);
    el.toggleCoverMode.checked = isCover;
    document.querySelectorAll(".cover-mode-btn").forEach((btn) => {
      btn.classList.toggle("active", isCover);
      btn.textContent = isCover ? "🖼 封面模式: 开" : "🖼 封面模式: 关";
    });

    // Hover Preview Speaker UI
    const isHoverSound = Boolean(hover_sound);
    document.querySelectorAll(".hover-sound-btn").forEach((btn) => {
      btn.classList.toggle("active", isHoverSound);
      btn.textContent = isHoverSound ? "🔊" : "🔇";
      btn.title = isHoverSound
        ? "悬停预览声音：开启（点击关闭静音）"
        : "悬停预览声音：关闭（默认无声，点击开启）";
    });

    // Speed UI
    const speedStr = `${Number(speed)}x`;
    el.btnCtrlSpeed.textContent = `${speedStr} 倍速`;
    if (!rightHoldState.longActive) {
      setPlayerSpeed(Number(speed) || 1.0);
    }

    el.speedOptionsList.innerHTML = "";
    SPEED_LIST.forEach((sp) => {
      const btn = document.createElement("button");
      btn.className = `speed-opt-btn ${Math.abs(Number(speed) - sp) < 0.01 ? "active" : ""}`;
      btn.textContent = `${sp}x`;
      btn.onclick = () => {
        setPlaybackSpeed(sp);
        el.popoverSpeed.classList.add("hidden");
      };
      el.speedOptionsList.appendChild(btn);
    });

    const holdSpeed = Number(long_press_speed) === 3 ? 3 : 2;
    document.querySelectorAll(".hold-speed-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.holdSpeed) === holdSpeed);
    });

    // Denoise UI
    syncDenoiseUI(state.preferences.denoise_mode || "off");

    // Sort UI (in external folder mode, reflect the detected/active folder sort without overwriting main prefs)
    const activeSort = getActiveSortPrefs();
    el.btnCtrlSort.textContent = getSortFullLabel(activeSort.sort_by, activeSort.sort_order);
    el.btnCtrlSort.classList.toggle("active", activeSort.sort_by !== "name" || activeSort.sort_order !== "asc");
    document.querySelectorAll(".sort-opt-btn").forEach((btn) => {
      const match = btn.dataset.sort === activeSort.sort_by && (activeSort.sort_by === "random" || btn.dataset.order === activeSort.sort_order);
      btn.classList.toggle("active", match);
    });
    el.btnReshuffle.classList.toggle("hidden", activeSort.sort_by !== "random");

    // Grid, Favorites & Global Search sort pills
    const gridSort = (state.tempBox && state.currentBoxId === state.tempBox.id && state.tempBoxSort)
      ? state.tempBoxSort
      : { sort_by, sort_order };
    [el.gridSortGroup, el.globalSortGroup, el.favoritesSortGroup].forEach((group) => {
      if (!group) return;
      const useSort = group === el.gridSortGroup ? gridSort : { sort_by, sort_order };
      group.querySelectorAll(".sort-pill").forEach((pill) => {
        const s = pill.dataset.sort;
        const isActive = s === useSort.sort_by;
        pill.classList.toggle("active", isActive);
        const dirSpan = pill.querySelector(".dir");
        if (dirSpan) {
          dirSpan.textContent = isActive ? (useSort.sort_order === "desc" ? "↓" : "↑") : "";
        }
      });
    });

    // Play mode
    const modeMap = {
      sequence: "🔁 顺序连播",
      loop: "🔂 单集循环",
      pause: "⏸ 播完暂停",
    };
    el.btnCtrlMode.textContent = modeMap[play_mode] || modeMap.sequence;
    el.btnCtrlMode.classList.toggle("active", play_mode !== "sequence");
    el.mainVideo.loop = play_mode === "loop";

    // Volume
    el.mainVideo.volume = Number(volume ?? 0.9);
    el.mainVideo.muted = Boolean(muted);
    if (state.nativeMpvActive) {
      mpvControl("loop", { loop: play_mode === "loop" });
      mpvControl("volume", { volume: Number(volume ?? 0.9) });
      mpvControl("mute", { muted: Boolean(muted) });
    }
    el.volumeSlider.value = muted ? 0 : Number(volume ?? 0.9);
    el.btnMute.textContent = muted || Number(volume) === 0 ? "🔇" : "🔊";

    // Fit & Scale UI
    const fitMode = state.preferences.fit_mode || "contain";
    const scaleVal = Math.max(0.5, Math.min(2.0, Number(state.preferences.video_scale ?? 1.0)));
    updateStretchUI();
    document.querySelectorAll(".fit-opt-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.fit === fitMode);
    });
    el.videoScaleSlider.value = String(scaleVal);
    el.scaleValueLabel.textContent = `${Math.round(scaleVal * 100)}%`;

    updateRotationUI();
    syncToolboxBadge();
    if (state.playerOpen) {
      updateVideoViewport();
    }
  }

  function updateStretchUI() {
    const sx = Math.max(0.4, Math.min(2.5, Number(state.currentStretch?.x ?? 1.0)));
    const sy = Math.max(0.4, Math.min(2.5, Number(state.currentStretch?.y ?? 1.0)));
    if (el.videoStretchX) el.videoStretchX.value = String(sx);
    if (el.videoStretchY) el.videoStretchY.value = String(sy);
    if (el.stretchXLabel) el.stretchXLabel.textContent = `${Math.round(sx * 100)}%`;
    if (el.stretchYLabel) el.stretchYLabel.textContent = `${Math.round(sy * 100)}%`;

    const fitMode = state.preferences.fit_mode || "contain";
    const scaleVal = Math.max(0.5, Math.min(2.0, Number(state.preferences.video_scale ?? 1.0)));
    const fitFullMap = { contain: "📐 自适应", cover: "⛶ 铺满窗口", fill: "↔ 拉伸铺满", original: "🎞 原始尺寸" };
    const isStretched = Math.abs(sx - 1.0) >= 0.01 || Math.abs(sy - 1.0) >= 0.01;
    let label = fitFullMap[fitMode] || "📐 自适应";
    if (scaleVal !== 1.0) label += ` ${Math.round(scaleVal * 100)}%`;
    if (isStretched) label += ` (${Math.round(sx * 100)}:${Math.round(sy * 100)})`;
    if (el.btnCtrlFit) {
      el.btnCtrlFit.textContent = label;
      el.btnCtrlFit.classList.toggle("active", isStretched || scaleVal !== 1.0 || fitMode !== "contain");
    }
    syncToolboxBadge();
  }

  function updateRotationUI() {
    const rot = state.currentRotation || 0;
    el.btnCtrlRotate.textContent = `🔄 ${rot}°`;
    el.btnCtrlRotate.classList.toggle("active", rot !== 0);
    document.querySelectorAll(".rotate-opt-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.rot) === rot);
    });
    syncToolboxBadge();
  }

  function syncToolboxBadge() {
    if (!el.btnCtrlToolbox) return;
    const p = state.preferences || {};
    const activeSort = getActiveSortPrefs();
    const sx = Number(state.currentStretch?.x ?? 1.0);
    const sy = Number(state.currentStretch?.y ?? 1.0);
    const hasCustom =
      (state.currentRotation || 0) !== 0 ||
      (p.denoise_mode || "off") !== "off" ||
      (p.fit_mode || "contain") !== "contain" ||
      Math.abs(Number(p.video_scale ?? 1.0) - 1.0) >= 0.01 ||
      Math.abs(sx - 1.0) >= 0.01 ||
      Math.abs(sy - 1.0) >= 0.01 ||
      (p.play_mode || "sequence") !== "sequence" ||
      (activeSort.sort_by || "name") !== "name" ||
      (state.abLoop && state.abLoop.a !== null);
    el.btnCtrlToolbox.classList.toggle("active", Boolean(hasCustom));
  }

  let _mpvBoundsRaf = 0;
  let _mpvViewportTimer = 0;
  let _mpvDragSeekAt = 0;

  function mpvControl(action, extra = {}) {
    return api("/api/mpv/control", {
      method: "POST",
      body: JSON.stringify({ target: VB_WIN_ID === "main" ? "main" : "secondary", win_id: VB_WIN_ID, action, ...extra }),
    }).catch(() => {});
  }

  function syncMpvBounds() {
    if (!state.nativeMpvActive || !state.playerOpen || !el.videoContainer) return;
    if (_mpvBoundsRaf) cancelAnimationFrame(_mpvBoundsRaf);
    _mpvBoundsRaf = requestAnimationFrame(() => {
      _mpvBoundsRaf = 0;
      if (!state.nativeMpvActive || !state.playerOpen) return;
      const r = el.videoContainer.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) {
        mpvControl("bounds", { x: r.left, y: r.top, w: r.width, h: r.height, visible: true });
      }
    });
  }

  function getPlayerTime() {
    return state.nativeMpvActive ? (Number(state.mpv.time) || 0) : (el.mainVideo.currentTime || 0);
  }

  function isPlayerPaused() {
    return state.nativeMpvActive ? Boolean(state.mpv.paused) : el.mainVideo.paused;
  }

  function setPlayerPlay() {
    if (state.nativeMpvActive) {
      state.mpv.paused = false;
      el.btnPlayPause.textContent = "⏸";
      mpvControl("play");
    } else {
      el.mainVideo.play().catch(() => {});
    }
  }

  function setPlayerPause() {
    if (state.nativeMpvActive) {
      state.mpv.paused = true;
      el.btnPlayPause.textContent = "▶";
      mpvControl("pause");
    } else {
      el.mainVideo.pause();
    }
  }

  function setPlayerSpeed(spd) {
    const val = Number(spd) || 1.0;
    if (state.nativeMpvActive) {
      mpvControl("speed", { speed: val });
    } else {
      el.mainVideo.playbackRate = val;
    }
  }

  function seekPlayerTo(sec, exact = true) {
    const target = Math.max(0, Number(sec) || 0);
    if (state.nativeMpvActive) {
      state.mpv.time = target;
      mpvControl("seek", { time: target, exact: Boolean(exact) });
    } else {
      el.mainVideo.currentTime = target;
    }
  }

  window.__vbMpvEvent = (ev) => {
    if (!ev || !state.playerOpen || !state.nativeMpvActive) return;
    if (ev.type === "ready" || ev.type === "meta") {
      if (ev.width) state.mpv.width = ev.width;
      if (ev.height) state.mpv.height = ev.height;
      if (ev.duration) {
        state.mpv.duration = ev.duration;
        el.timeTotal.textContent = formatDuration(ev.duration);
      }
      if (ev.type === "ready") {
        state.mpv.ready = true;
        el.playerLoading.classList.add("hidden");
        el.btnPlayPause.textContent = state.mpv.paused ? "▶" : "⏸";
      }
      updateVideoViewport();
    } else if (ev.type === "duration") {
      if (ev.duration) {
        state.mpv.duration = ev.duration;
        el.timeTotal.textContent = formatDuration(ev.duration);
      }
    } else if (ev.type === "time") {
      state.mpv.time = Number(ev.time || 0);
      if (ev.duration) state.mpv.duration = ev.duration;
      if (!state.isDraggingProgress) {
        const dur = getEffectiveDuration();
        const cur = state.mpv.time;
        el.timeCurrent.textContent = formatDuration(cur);
        if (dur > 0) {
          el.timeTotal.textContent = formatDuration(dur);
          const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
          el.progressFilled.style.width = `${pct}%`;
          el.progressThumb.style.left = `${pct}%`;
        }
      }
    } else if (ev.type === "pause") {
      state.mpv.paused = Boolean(ev.paused);
      el.btnPlayPause.textContent = state.mpv.paused ? "▶" : "⏸";
      if (state.mpv.paused) {
        wakeHud(true);
        saveCurrentProgress(false);
      } else {
        scheduleHudHide();
      }
    } else if (ev.type === "ended") {
      saveCurrentProgress(true);
      const mode = state.preferences.play_mode;
      if (mode === "loop") {
        seekPlayerTo(0, true);
        setPlayerPlay();
      } else if (mode === "sequence") {
        stepVideo(1);
      } else {
        state.mpv.paused = true;
        el.btnPlayPause.textContent = "▶";
        wakeHud(true);
      }
    }
  };

  function updateVideoViewport() {
    if (!state.playerOpen) return;
    if (state.nativeMpvActive) {
      syncMpvBounds();
      if (_mpvViewportTimer) clearTimeout(_mpvViewportTimer);
      _mpvViewportTimer = setTimeout(() => {
        if (!state.nativeMpvActive || !state.playerOpen) return;
        const vw = state.mpv.width || (state.currentVideo && state.currentVideo.width) || 16;
        const vh = state.mpv.height || (state.currentVideo && state.currentVideo.height) || 9;
        mpvControl("viewport", {
          rotation: ((state.currentRotation || 0) % 360 + 360) % 360,
          stretch: state.currentStretch || { x: 1.0, y: 1.0 },
          fit_mode: state.preferences.fit_mode || "contain",
          video_scale: Math.max(0.5, Math.min(2.0, Number(state.preferences.video_scale ?? 1.0))),
          video_w: vw,
          video_h: vh,
        });
      }, 16);
      return;
    }
    const cw = el.videoContainer.clientWidth;
    const ch = el.videoContainer.clientHeight;
    if (!cw || !ch) return;

    const rot = ((state.currentRotation || 0) % 360 + 360) % 360;
    const isRightAngle = rot === 90 || rot === 270;

    let vw = el.mainVideo.videoWidth || (state.currentVideo && state.currentVideo.width) || 16;
    let vh = el.mainVideo.videoHeight || (state.currentVideo && state.currentVideo.height) || 9;
    if (vw <= 0 || vh <= 0) {
      vw = 16;
      vh = 9;
    }

    const sx = Math.max(0.4, Math.min(2.5, Number(state.currentStretch?.x ?? 1.0)));
    const sy = Math.max(0.4, Math.min(2.5, Number(state.currentStretch?.y ?? 1.0)));
    const vwS = vw * sx;
    const vhS = vh * sy;

    const effW = isRightAngle ? vhS : vwS;
    const effH = isRightAngle ? vwS : vhS;

    const fitMode = state.preferences.fit_mode || "contain";
    const scale = Math.max(0.5, Math.min(2.0, Number(state.preferences.video_scale ?? 1.0)));

    let targetW = cw;
    let targetH = ch;
    let objectFit = "fill";

    if (fitMode === "fill") {
      targetW = (isRightAngle ? ch : cw) * scale;
      targetH = (isRightAngle ? cw : ch) * scale;
      objectFit = "fill";
    } else if (fitMode === "cover") {
      const ratio = Math.max(cw / effW, ch / effH) * scale;
      targetW = vwS * ratio;
      targetH = vhS * ratio;
      objectFit = "fill";
    } else if (fitMode === "original") {
      const ratio = scale;
      targetW = vwS * ratio;
      targetH = vhS * ratio;
      objectFit = "fill";
    } else {
      // contain: optimal adaptive fit inside current window without cropping
      const ratio = Math.min(cw / effW, ch / effH) * scale;
      targetW = vwS * ratio;
      targetH = vhS * ratio;
      objectFit = "fill";
    }

    el.mainVideo.style.width = `${Math.round(targetW)}px`;
    el.mainVideo.style.height = `${Math.round(targetH)}px`;
    el.mainVideo.style.objectFit = objectFit;
    el.mainVideo.style.transform = `rotate(${rot}deg)`;
    const c = state.currentColor || { brightness: 0, contrast: 0, saturation: 0 };
    if (c.brightness || c.contrast || c.saturation) {
      const bf = (1 + (c.brightness || 0) / 100).toFixed(2);
      const cf = (1 + (c.contrast || 0) / 100).toFixed(2);
      const sf = (1 + (c.saturation || 0) / 100).toFixed(2);
      el.mainVideo.style.filter = `brightness(${bf}) contrast(${cf}) saturate(${sf})`;
    } else {
      el.mainVideo.style.filter = "";
    }
  }

  function updateColorUI() {
    const c = state.currentColor || { brightness: 0, contrast: 0, saturation: 0 };
    if (el.colorBrightness) el.colorBrightness.value = String(c.brightness || 0);
    if (el.colorContrast) el.colorContrast.value = String(c.contrast || 0);
    if (el.colorSaturation) el.colorSaturation.value = String(c.saturation || 0);
    if (el.colorBrightnessLabel) el.colorBrightnessLabel.textContent = String(c.brightness || 0);
    if (el.colorContrastLabel) el.colorContrastLabel.textContent = String(c.contrast || 0);
    if (el.colorSaturationLabel) el.colorSaturationLabel.textContent = String(c.saturation || 0);
  }

  let _colorSaveTimer = 0;
  function setVideoColor(brightness, contrast, saturation, persist = true) {
    const b = Math.max(-50, Math.min(50, Math.round(Number(brightness) || 0)));
    const ct = Math.max(-50, Math.min(50, Math.round(Number(contrast) || 0)));
    const s = Math.max(-50, Math.min(50, Math.round(Number(saturation) || 0)));
    state.currentColor = { brightness: b, contrast: ct, saturation: s };
    if (state.currentVideo) {
      const vid = state.currentVideo.id;
      if (b === 0 && ct === 0 && s === 0) {
        delete state.videoColors[vid];
      } else {
        state.videoColors[vid] = { brightness: b, contrast: ct, saturation: s };
      }
      if (persist) {
        clearTimeout(_colorSaveTimer);
        _colorSaveTimer = setTimeout(() => {
          api(`/api/video/${vid}/color`, {
            method: "PATCH",
            body: JSON.stringify({ brightness: b, contrast: ct, saturation: s }),
          }).catch(() => {});
        }, 120);
      }
    }
    updateColorUI();
    if (state.nativeMpvActive && state.playerOpen) {
      mpvControl("color", { brightness: b, contrast: ct, saturation: s });
    } else {
      updateVideoViewport();
    }
  }

  async function setVideoStretch(sxRaw, syRaw, persist = true) {
    const sx = Math.round(Math.max(0.4, Math.min(2.5, Number(sxRaw) || 1.0)) * 100) / 100;
    const sy = Math.round(Math.max(0.4, Math.min(2.5, Number(syRaw) || 1.0)) * 100) / 100;
    state.currentStretch = { x: sx, y: sy };
    if (state.currentVideo) {
      const vid = state.currentVideo.id;
      if (Math.abs(sx - 1.0) < 0.005 && Math.abs(sy - 1.0) < 0.005) {
        delete state.videoStretches[vid];
      } else {
        state.videoStretches[vid] = { x: sx, y: sy };
      }
      updateStretchUI();
      updateVideoViewport();
      if (persist) {
        try {
          await api(`/api/video/${vid}/stretch`, {
            method: "PATCH",
            body: JSON.stringify({ x: sx, y: sy }),
          });
        } catch (_) {}
      }
    } else {
      updateStretchUI();
      updateVideoViewport();
    }
  }

  async function setVideoRotation(rot) {
    const cleanRot = ((Number(rot) || 0) % 360 + 360) % 360;
    state.currentRotation = cleanRot;
    if (state.currentVideo) {
      const vid = state.currentVideo.id;
      if (cleanRot === 0) {
        delete state.videoRotations[vid];
      } else {
        state.videoRotations[vid] = cleanRot;
      }
      updateRotationUI();
      updateVideoViewport();
      try {
        await api(`/api/video/${vid}/rotation`, {
          method: "PATCH",
          body: JSON.stringify({ rotation: cleanRot }),
        });
      } catch (_) {}
    } else {
      updateRotationUI();
      updateVideoViewport();
    }
  }

  let draggingBoxId = null;

  async function persistBoxOrder(orderedIds) {
    try {
      const res = await api("/api/boxes/reorder", {
        method: "PUT",
        body: JSON.stringify({ ordered_ids: orderedIds }),
      });
      // Preserve summary stats already loaded on state.boxes
      const byId = new Map(state.boxes.map((b) => [b.id, b]));
      state.boxes = (res.boxes || []).map((b) => ({ ...(byId.get(b.id) || {}), ...b }));
      renderSidebar();
      renderOverview();
      if (state.playerOpen && state.drawerOpen) {
        renderDrawerTabs();
      }
    } catch (err) {
      toast(err.message);
    }
  }

  async function reorderBoxesRelative(sourceId, targetId, placeAfter) {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const ids = state.boxes.map((b) => b.id).filter((id) => id !== sourceId);
    let targetIdx = ids.indexOf(targetId);
    if (targetIdx < 0) return;
    if (placeAfter) targetIdx += 1;
    ids.splice(targetIdx, 0, sourceId);
    await persistBoxOrder(ids);
  }

  async function togglePinBox(box) {
    try {
      const res = await api(`/api/boxes/${box.id}/pin`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const updated = res.box;
      await loadInitialState();
      toast(updated.pinned ? `已置顶收纳箱: ${updated.name}` : `已取消置顶: ${updated.name}`);
      if (state.playerOpen && state.drawerOpen) {
        renderDrawerTabs();
      }
    } catch (err) {
      toast(err.message);
    }
  }

  async function moveBoxStep(boxId, delta) {
    const idx = state.boxes.findIndex((b) => b.id === boxId);
    if (idx < 0) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= state.boxes.length) return;
    const ids = state.boxes.map((b) => b.id);
    [ids[idx], ids[nextIdx]] = [ids[nextIdx], ids[idx]];
    await persistBoxOrder(ids);
  }

  async function toggleBoxRandom(box) {
    try {
      const res = await api(`/api/boxes/${box.id}/random`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      const updated = res.box;
      const ref = state.boxes.find((b) => b.id === box.id);
      if (ref) ref.include_in_random = Boolean(updated.include_in_random);
      renderSidebar();
      toast(
        updated.include_in_random
          ? `已将“${updated.name}”加入随机刷`
          : `已将“${updated.name}”移出随机刷`
      );
    } catch (err) {
      toast(err.message);
    }
  }

  async function startRandomFeed() {
    try {
      const data = await api("/api/random-feed");
      const pool = shuffleCopy(data.videos || []);
      if (!pool.length) {
        toast("当前参与随机刷的收纳箱内没有可播放的视频");
        return;
      }
      state.randomFeedMode = true;
      openPlayer(pool[0].box_id, pool, 0, true);
      toast(`已进入随机刷模式（共 ${data.included_box_count} 个收纳箱 · ${pool.length} 个视频）`);
    } catch (err) {
      toast(`随机刷启动失败: ${err.message}`);
    }
  }

  function renderSidebar() {
    const visibleBoxes = getVisibleBoxes();
    el.totalBoxesBadge.textContent = String(visibleBoxes.length);
    const randomIncluded = visibleBoxes.filter((b) => b.include_in_random !== false).length;
    el.randomPoolBadge.textContent = `${randomIncluded}/${visibleBoxes.length}`;
    if (el.favoritesBadge) {
      el.favoritesBadge.textContent = String(state.favoritesCount || 0);
    }
    if (el.recentBadge) {
      el.recentBadge.textContent = String(state.recentVideos.length || 0);
    }
    el.navOverview.classList.toggle("active", state.activeView === "overview");
    if (el.navFavorites) {
      el.navFavorites.classList.toggle("active", state.activeView === "favorites");
    }
    if (el.navRecent) {
      el.navRecent.classList.toggle("active", state.activeView === "recent");
    }
    el.navGlobalSearch.classList.toggle("active", state.activeView === "global-search");
    el.sidebarBoxList.innerHTML = "";

    visibleBoxes.forEach((box) => {
      const item = document.createElement("div");
      const isActive = state.activeView === "box-grid" && state.currentBoxId === box.id;
      const inRandom = box.include_in_random !== false;
      item.className = `sidebar-box-item ${isActive ? "active" : ""} ${box.pinned ? "pinned" : ""}`;
      item.title = box.is_temp
        ? `${box.name}（临时）\n${box.path}`
        : `${box.name}\n${box.path}\n随机刷: ${inRandom ? "已加入" : "已移出"}\n（右键可置顶/移出随机刷/删除，拖拽可调整顺序）`;
      item.draggable = !box.is_temp;
      item.dataset.boxId = box.id;

      const icon = document.createElement("span");
      icon.textContent = box.is_temp ? "📂" : (box.exists ? (box.pinned ? "📌" : "📁") : "⚠️");

      const name = document.createElement("span");
      name.className = "sidebar-box-name";
      name.textContent = box.is_temp ? `${box.name}（临时）` : box.name;

      const count = document.createElement("span");
      count.className = "sidebar-box-count";
      count.textContent = box.video_count;

      const playBtn = document.createElement("button");
      playBtn.className = "sidebar-box-play";
      playBtn.title = "直接进入短视频播放";
      playBtn.textContent = "▶";
      playBtn.onclick = (e) => {
        e.stopPropagation();
        openBoxAndPlay(box.id);
      };

      item.append(icon, name);
      if (!box.is_temp && !inRandom) {
        const noRnd = document.createElement("span");
        noRnd.className = "no-random-tag";
        noRnd.textContent = "未抽";
        noRnd.title = "该收纳箱已移出随机刷";
        item.appendChild(noRnd);
      }
      item.append(count, playBtn);
      item.onclick = () => openBoxGrid(box.id);
      if (!box.is_temp) {
        item.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openBoxContextMenu(box, e.clientX, e.clientY);
        });
      }

      item.addEventListener("dragstart", (e) => {
        draggingBoxId = box.id;
        item.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", box.id);
      });
      item.addEventListener("dragend", () => {
        draggingBoxId = null;
        el.sidebarBoxList.querySelectorAll(".sidebar-box-item").forEach((n) => {
          n.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
      });
      item.addEventListener("dragover", (e) => {
        if (!draggingBoxId || draggingBoxId === box.id) return;
        e.preventDefault();
        const rect = item.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        item.classList.toggle("drag-over-top", !after);
        item.classList.toggle("drag-over-bottom", after);
      });
      item.addEventListener("dragleave", () => {
        item.classList.remove("drag-over-top", "drag-over-bottom");
      });
      item.addEventListener("drop", (e) => {
        e.preventDefault();
        const rect = item.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        item.classList.remove("drag-over-top", "drag-over-bottom");
        if (draggingBoxId && draggingBoxId !== box.id) {
          reorderBoxesRelative(draggingBoxId, box.id, after);
        }
      });

      el.sidebarBoxList.appendChild(item);
    });
  }

  function showView(viewName) {
    if (IS_EXTERNAL_WINDOW && viewName !== "box-grid" && state.tempBox) {
      viewName = "box-grid";
      state.currentBoxId = state.tempBox.id;
    }
    state.activeView = viewName;
    el.viewOverview.classList.toggle("active", viewName === "overview");
    el.viewBoxGrid.classList.toggle("active", viewName === "box-grid");
    el.viewGlobalSearch.classList.toggle("active", viewName === "global-search");
    if (el.viewFavorites) {
      el.viewFavorites.classList.toggle("active", viewName === "favorites");
    }
    if (el.viewRecent) {
      el.viewRecent.classList.toggle("active", viewName === "recent");
    }
    renderSidebar();
    if (!IS_EXTERNAL_WINDOW && !state.libraryLoaded && viewName !== "box-grid") {
      ensureLibraryLoaded().catch(() => {});
    }
  }

  // ========================================================
  // Overview View (Progressive Chunked Rendering)
  // ========================================================
  let overviewObserver = null;

  function _createOverviewBoxCard(box) {
    const card = document.createElement("div");
    card.className = "box-card";
    card.draggable = !box.is_temp;
    card.dataset.boxId = box.id;

    if (!box.is_temp) {
      card.addEventListener("dragstart", (e) => {
        draggingBoxId = box.id;
        card.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", box.id);
      });
      card.addEventListener("dragend", () => {
        draggingBoxId = null;
        el.overviewGrid.querySelectorAll(".box-card").forEach((c) => c.classList.remove("dragging", "drag-over"));
      });
      card.addEventListener("dragover", (e) => {
        if (!draggingBoxId || draggingBoxId === box.id) return;
        e.preventDefault();
        card.classList.add("drag-over");
      });
      card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
      card.addEventListener("drop", (e) => {
        e.preventDefault();
        card.classList.remove("drag-over");
        if (draggingBoxId && draggingBoxId !== box.id) {
          const rect = card.getBoundingClientRect();
          const after = e.clientX > rect.left + rect.width / 2;
          reorderBoxesRelative(draggingBoxId, box.id, after);
        }
      });
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openBoxContextMenu(box, e.clientX, e.clientY);
      });
    }

    const collage = document.createElement("div");
    const thumbs = box.preview_thumbs || [];
    collage.className = `box-collage ${thumbs.length === 1 ? "single" : ""}`;
    collage.onclick = () => openBoxGrid(box.id);

    if (thumbs.length === 0) {
      collage.innerHTML = `<div class="box-collage-empty"><div>${box.exists ? "🎬" : "⚠️"}</div><span>${box.exists ? "暂无视频" : "文件夹不可访问"}</span></div>`;
    } else {
      const showList = thumbs.slice(0, 4);
      showList.forEach((url) => {
        const img = document.createElement("img");
        img.src = getThumbUrl(url);
        img.loading = "lazy";
        img.decoding = "async";
        collage.appendChild(img);
      });
    }

    const overlay = document.createElement("div");
    overlay.className = "box-collage-overlay";

    const pill = document.createElement("span");
    pill.className = "box-count-pill";
    pill.textContent = `${box.pinned ? "📌 " : ""}${box.video_count} 个视频 · ${formatBytes(box.total_size)}`;

    const playBtn = document.createElement("button");
    playBtn.className = "box-quick-play";
    playBtn.textContent = "▶ 刷视频";
    playBtn.onclick = (e) => {
      e.stopPropagation();
      openBoxAndPlay(box.id);
    };

    overlay.append(pill, playBtn);
    collage.appendChild(overlay);

    const body = document.createElement("div");
    body.className = "box-card-body";

    const title = document.createElement("div");
    title.className = "box-card-title";
    title.textContent = `${box.pinned ? "📌 " : ""}${box.name}`;
    title.onclick = () => openBoxGrid(box.id);

    const path = document.createElement("div");
    path.className = "box-card-path";
    path.textContent = box.path;
    path.title = `${box.path}\n（右键点击卡片可置顶 / 打开目录 / 重命名 / 删除）`;

    body.append(title, path);
    card.append(collage, body);
    return card;
  }

  function renderOverview() {
    if (overviewObserver) {
      overviewObserver.disconnect();
      overviewObserver = null;
    }
    el.overviewGrid.innerHTML = "";
    const visibleBoxes = getVisibleBoxes();
    const hasBoxes = visibleBoxes.length > 0;
    el.overviewEmpty.classList.toggle("hidden", hasBoxes);
    el.overviewGrid.classList.toggle("hidden", !hasBoxes);
    if (!hasBoxes) return;

    const total = visibleBoxes.length;
    const BATCH = 16;
    let rendered = 0;

    const appendBatch = (targetEnd) => {
      const end = Math.min(total, targetEnd);
      if (rendered >= end) return;
      const sentinel = el.overviewGrid.querySelector(".overview-sentinel");
      const frag = document.createDocumentFragment();
      for (let i = rendered; i < end; i++) {
        frag.appendChild(_createOverviewBoxCard(visibleBoxes[i]));
      }
      rendered = end;
      if (sentinel) {
        el.overviewGrid.insertBefore(frag, sentinel);
        if (rendered >= total) sentinel.remove();
      } else {
        el.overviewGrid.appendChild(frag);
      }
    };

    appendBatch(BATCH);

    if (rendered < total) {
      const sentinel = document.createElement("div");
      sentinel.className = "overview-sentinel";
      sentinel.style.gridColumn = "1 / -1";
      sentinel.style.height = "28px";
      el.overviewGrid.appendChild(sentinel);

      overviewObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            appendBatch(rendered + BATCH);
          }
        },
        { root: el.viewOverview, rootMargin: "400px" }
      );
      overviewObserver.observe(sentinel);
    }
  }

  // ========================================================
  // Box Detail Grid View (Image 1)
  // ========================================================
  async function openBoxGrid(boxId) {
    state.currentBoxId = boxId;
    state.searchQuery = "";
    el.gridSearchInput.value = "";
    el.gridSearchClear.classList.add("hidden");
    showView("box-grid");
    await fetchAndRenderBoxGrid(boxId);
  }

  async function _getBoxDataCached(boxId, forceRefresh = false) {
    if (!forceRefresh && state.boxCache[boxId]) {
      return state.boxCache[boxId];
    }
    const data = await api(`/api/boxes/${boxId}/videos${forceRefresh ? "?refresh=1" : ""}`);
    state.boxCache[boxId] = data;
    return data;
  }

  async function openBoxAndPlay(boxId) {
    if (state.tempBox && boxId === state.tempBox.id) {
      const eff = state.tempBoxSort || { sort_by: "name", sort_order: "asc", time_field: "mtime" };
      const videos = sortVideoList(state.tempBox.videos || [], eff.sort_by, eff.sort_order, eff.time_field);
      if (!videos.length) {
        toast("当前文件夹没有可播放的视频");
        return;
      }
      openPlayer(boxId, videos, 0, { externalSession: true });
      return;
    }
    try {
      const data = await _getBoxDataCached(boxId, false);
      const videos = sortVideoList(data.videos || [], state.preferences.sort_by, state.preferences.sort_order);
      if (!videos.length) {
        toast("该收纳箱内没有可播放的视频");
        openBoxGrid(boxId);
        return;
      }
      openPlayer(boxId, videos, 0);
    } catch (err) {
      toast(err.message);
    }
  }

  async function fetchAndRenderBoxGrid(boxId, forceRefresh = false) {
    if (state.tempBox && boxId === state.tempBox.id) {
      if (forceRefresh) {
        state.thumbBust = Date.now();
      }
      state.currentBoxData = {
        box: state.tempBox,
        videos: state.tempBox.videos || [],
        exists: true,
        video_count: (state.tempBox.videos || []).length,
        total_size: state.tempBox.total_size || 0,
      };
      state.gridVideosRaw = state.tempBox.videos || [];
      el.boxGridTitle.textContent = `📂 ${state.tempBox.name}（临时）`;
      el.boxGridPath.textContent = `${state.tempBox.path}  ·  当前外部打开文件夹（关闭程序后消失）`;
      el.boxGridStats.textContent = `${state.gridVideosRaw.length} 个视频 · ${formatBytes(state.tempBox.total_size || 0)}`;
      applyGridSortAndFilter();
      if (forceRefresh && state.playerOpen && state.drawerOpen && state.drawerMode === "boxes" && state.drawerBoxId === boxId) {
        await loadDrawerBox(boxId);
      }
      return;
    }
    try {
      if (forceRefresh) {
        state.thumbBust = Date.now();
      }
      const data = await _getBoxDataCached(boxId, forceRefresh);
      state.currentBoxData = data;
      state.gridVideosRaw = data.videos || [];
      el.boxGridTitle.textContent = data.box.name;
      el.boxGridPath.textContent = data.box.is_relative
        ? `${data.box.path}  ·  相对关联: ${data.box.portable_path}`
        : data.box.path;
      el.boxGridStats.textContent = `${data.video_count} 个视频 · ${formatBytes(data.total_size)}`;

      // Sync summary back to overview cache
      const boxRef = state.boxes.find((b) => b.id === boxId);
      if (boxRef) {
        boxRef.video_count = data.video_count;
        boxRef.total_size = data.total_size;
        boxRef.exists = data.exists;
        if (forceRefresh) {
          const sortedPreview = sortVideoList(data.videos || [], "name", "asc");
          boxRef.preview_thumbs = sortedPreview.slice(0, 4).map((v) => v.thumb_url);
          renderOverview();
        }
      }

      applyGridSortAndFilter();
      if (forceRefresh && state.playerOpen && state.drawerOpen && state.drawerMode === "boxes" && state.drawerBoxId === boxId) {
        await loadDrawerBox(boxId);
      }
      probeBoxMetadataInBackground(boxId);
    } catch (err) {
      toast(err.message);
    }
  }

  function applyGridSortAndFilter() {
    const isTempGrid = Boolean(state.tempBox && state.currentBoxId === state.tempBox.id && state.tempBoxSort);
    const effSort = isTempGrid ? state.tempBoxSort : state.preferences;
    const { sort_by, sort_order, time_field } = effSort;
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.gridVideosRaw;
    if (q) {
      list = list.filter(
        (v) => (v.name || "").toLowerCase().includes(q) || v.filename.toLowerCase().includes(q)
      );
    }
    state.gridVideosSorted = sortVideoList(list, sort_by, sort_order, time_field || "mtime");
    renderVideoGrid();
  }

  const gridObservers = new WeakMap();

  function _createVideoCardElement(video, idx, defaultBoxName, onPlayItem, options = {}) {
    const card = document.createElement("div");
    card.className = "video-card";
    card.dataset.videoId = video.id;

    const thumbWrap = document.createElement("div");
    thumbWrap.className = "video-thumb-wrap";

    const img = document.createElement("img");
    img.className = "video-thumb-img";
    img.src = getThumbUrl(video);
    img.loading = "lazy";
    img.alt = video.name;

    const grad = document.createElement("div");
    grad.className = "video-thumb-gradient";

    const leftBadge = document.createElement("div");
    leftBadge.className = "thumb-badge-left";
    leftBadge.textContent = `${video.ext} · ${formatBytes(video.size)}`;

    const rightBadge = document.createElement("div");
    rightBadge.className = "thumb-badge-right";
    rightBadge.textContent = formatDuration(video.duration);

    const editBtn = document.createElement("button");
    editBtn.className = "video-card-edit-btn";
    editBtn.title = "重命名视频";
    editBtn.textContent = "✏️";
    editBtn.onclick = (e) => {
      e.stopPropagation();
      openRenameVideoModal(video);
    };

    thumbWrap.append(img, grad, leftBadge, rightBadge, editBtn);
    if (options && options.showRankBadge) {
      const rankBadge = document.createElement("div");
      rankBadge.className = "thumb-badge-rank";
      const medal = idx === 0 ? "🥇" : (idx === 1 ? "🥈" : (idx === 2 ? "🥉" : "🏆"));
      rankBadge.textContent = `${medal} #${idx + 1}`;
      thumbWrap.appendChild(rankBadge);
    }
    if (video.is_favorite) {
      const favBadge = document.createElement("div");
      favBadge.className = "thumb-badge-fav";
      favBadge.textContent = "⭐";
      favBadge.title = "已收藏";
      thumbWrap.appendChild(favBadge);
    }

    // Hover preview for videos (works in BOTH Cover Mode and normal mode; audio respects hover_sound setting)
    let hoverTimer = null;
    let hoverCancelled = false;
    let previewVideo = null;
    let previewHls = null;

    const cleanupPreview = () => {
      hoverCancelled = true;
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      if (previewHls) {
        try { previewHls.destroy(); } catch (_) {}
        previewHls = null;
      }
      if (previewVideo) {
        previewVideo.pause();
        previewVideo.removeAttribute("src");
        previewVideo.load();
        previewVideo.remove();
        previewVideo = null;
      }
    };

    const startHoverPlay = (vidEl) => {
      vidEl.play().catch(() => {
        if (!hoverCancelled && vidEl && !vidEl.muted) {
          vidEl.muted = true;
          vidEl.play().catch(() => {});
        }
      });
    };

    thumbWrap.addEventListener("mouseenter", () => {
      hoverCancelled = false;
      hoverTimer = setTimeout(async () => {
        if (hoverCancelled) return;
        const vid = document.createElement("video");
        vid.className = "video-hover-preview";
        vid.muted = !Boolean(state.preferences.hover_sound);
        vid.volume = Number(state.preferences.volume ?? 0.9);
        vid.autoplay = true;
        vid.loop = true;
        vid.playsInline = true;
        previewVideo = vid;
        thumbWrap.insertBefore(vid, grad);

        if (video.direct_play) {
          vid.src = `/api/video/${video.id}/raw`;
          startHoverPlay(vid);
          return;
        }

        try {
          const info = await api(`/api/video/${video.id}/stream-info`);
          if (hoverCancelled || previewVideo !== vid) return;
          Object.assign(video, info);
          if (info.direct_play) {
            vid.src = info.raw_url;
            startHoverPlay(vid);
          } else if (window.Hls && window.Hls.isSupported()) {
            const hls = new window.Hls({ maxBufferLength: 10, enableWorker: true });
            previewHls = hls;
            hls.loadSource(info.hls_url);
            hls.attachMedia(vid);
            hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
              if (!hoverCancelled && previewVideo === vid) startHoverPlay(vid);
            });
          } else if (vid.canPlayType("application/vnd.apple.mpegurl")) {
            vid.src = info.hls_url;
            startHoverPlay(vid);
          } else {
            vid.src = info.raw_url;
            startHoverPlay(vid);
          }
        } catch (_) {
          if (!hoverCancelled && previewVideo === vid) {
            cleanupPreview();
          }
        }
      }, 360);
    });
    thumbWrap.addEventListener("mouseleave", cleanupPreview);

    const title = document.createElement("div");
    title.className = "video-card-title";
    title.textContent = video.name;
    title.title = video.has_alias ? `${video.name}\n原文件名: ${video.filename}` : video.filename;

    const meta = document.createElement("div");
    meta.className = "video-card-meta";
    const boxLabel = video.box_name || defaultBoxName || getBoxName(video.box_id);
    const metaParts = [`@${boxLabel}`, formatDate(video.mtime)];
    if ((video.total_watch_sec || 0) >= 1) {
      metaParts.push(`⏱ 已看 ${formatWatchHuman(video.total_watch_sec)}`);
    }
    if ((video.likes || 0) > 0) metaParts.push(`❤️ ${video.likes}`);
    if ((video.comment_count || 0) > 0) metaParts.push(`💬 ${video.comment_count}`);
    meta.textContent = metaParts.join(" · ");

    card.append(thumbWrap, title, meta);
    card.onclick = () => onPlayItem(idx);
    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openVideoContextMenu(video, () => onPlayItem(idx), e.clientX, e.clientY);
    });
    return card;
  }

  function renderVideoCardList(container, videos, defaultBoxName, onPlayItem, options = {}) {
    const prevObs = gridObservers.get(container);
    if (prevObs) {
      prevObs.disconnect();
      gridObservers.delete(container);
    }
    container.innerHTML = "";
    const total = videos.length;
    if (!total) return;

    const BATCH = 48;
    let rendered = 0;

    const appendBatch = (targetEnd) => {
      const end = Math.min(total, targetEnd);
      if (rendered >= end) return;
      const sentinel = container.querySelector(".grid-sentinel");
      const frag = document.createDocumentFragment();
      for (let i = rendered; i < end; i++) {
        frag.appendChild(_createVideoCardElement(videos[i], i, defaultBoxName, onPlayItem, options));
      }
      rendered = end;
      if (sentinel) {
        container.insertBefore(frag, sentinel);
        if (rendered >= total) {
          sentinel.remove();
          const obs = gridObservers.get(container);
          if (obs) {
            obs.disconnect();
            gridObservers.delete(container);
          }
        }
      } else {
        container.appendChild(frag);
      }
    };

    appendBatch(BATCH);

    if (rendered < total) {
      const sentinel = document.createElement("div");
      sentinel.className = "grid-sentinel";
      sentinel.style.gridColumn = "1 / -1";
      sentinel.style.height = "24px";
      container.appendChild(sentinel);

      const obs = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            appendBatch(rendered + BATCH);
          }
        },
        { root: container.closest(".view") || null, rootMargin: "420px" }
      );
      obs.observe(sentinel);
      gridObservers.set(container, obs);
    }
  }

  function renderVideoGrid() {
    const videos = state.gridVideosSorted;
    const isEmpty = videos.length === 0;
    el.boxGridEmpty.classList.toggle("hidden", !isEmpty);
    el.videoGrid.classList.toggle("hidden", isEmpty);
    if (isEmpty && state.currentBoxData && !state.currentBoxData.exists) {
      el.boxGridEmptyDesc.textContent = "文件夹路径当前不可访问，请检查磁盘或路径是否已移动。";
    } else if (isEmpty && state.searchQuery.trim()) {
      el.boxGridEmptyDesc.textContent = "没有匹配当前搜索关键词的视频。";
    } else {
      el.boxGridEmptyDesc.textContent = "支持 MP4、MKV、AVI、FLV、WMV、MOV、RMVB、TS 等任意视频格式。";
    }

    const boxName = state.currentBoxData ? state.currentBoxData.box.name : "";
    renderVideoCardList(el.videoGrid, videos, boxName, (idx) => {
      openPlayer(state.currentBoxId, videos, idx);
    });
  }

  // ========================================================
  // Global Search View
  // ========================================================
  function openGlobalSearchView(initialQuery = null) {
    if (initialQuery !== null) {
      state.globalQuery = initialQuery;
      el.globalSearchInput.value = initialQuery;
      el.sidebarGlobalSearch.value = initialQuery;
      el.overviewGlobalSearch.value = initialQuery;
    }
    const q = state.globalQuery.trim();
    el.globalSearchClear.classList.toggle("hidden", !q);
    el.sidebarGlobalSearchClear.classList.toggle("hidden", !q);
    showView("global-search");
    if (q) {
      performGlobalSearch(q);
    } else {
      renderGlobalSearchGrid();
    }
  }

  async function performGlobalSearch(query) {
    const clean = query.trim();
    state.globalQuery = clean;
    el.globalSearchClear.classList.toggle("hidden", !clean);
    el.sidebarGlobalSearchClear.classList.toggle("hidden", !clean);

    if (!clean) {
      state.globalSearchRaw = [];
      state.globalSearchSorted = [];
      state.globalSearchBoxes = [];
      state.globalFilterBoxId = "all";
      el.globalSearchBadge.classList.add("hidden");
      renderGlobalSearchGrid();
      return;
    }

    const token = ++state.globalSearchToken;
    el.globalSearchStats.textContent = "正在搜索全部收纳箱...";
    try {
      const res = await api(`/api/search?q=${encodeURIComponent(clean)}`);
      if (token !== state.globalSearchToken) return;
      state.globalSearchRaw = res.videos || [];
      state.globalSearchBoxes = res.boxes || [];
      state.globalFilterBoxId = "all";
      el.globalSearchBadge.textContent = String(res.total || 0);
      el.globalSearchBadge.classList.remove("hidden");
      renderGlobalSearchFilters();
      renderGlobalSearchGrid();
    } catch (err) {
      if (token === state.globalSearchToken) {
        toast(`全局搜索失败: ${err.message}`);
      }
    }
  }

  function renderGlobalSearchFilters() {
    const wrap = el.globalSearchBoxFilters;
    wrap.innerHTML = "";
    if (!state.globalSearchBoxes.length) {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");

    const allBtn = document.createElement("button");
    allBtn.className = `filter-chip ${state.globalFilterBoxId === "all" ? "active" : ""}`;
    allBtn.textContent = `全部 (${state.globalSearchRaw.length})`;
    allBtn.onclick = () => {
      state.globalFilterBoxId = "all";
      renderGlobalSearchFilters();
      renderGlobalSearchGrid();
    };
    wrap.appendChild(allBtn);

    state.globalSearchBoxes.forEach((b) => {
      const btn = document.createElement("button");
      btn.className = `filter-chip ${state.globalFilterBoxId === b.id ? "active" : ""}`;
      btn.textContent = `📁 ${b.name} (${b.count})`;
      btn.onclick = () => {
        state.globalFilterBoxId = b.id;
        renderGlobalSearchFilters();
        renderGlobalSearchGrid();
      };
      wrap.appendChild(btn);
    });
  }

  function renderGlobalSearchGrid() {
    const q = state.globalQuery.trim();
    if (!q) {
      el.globalSearchStats.textContent = "请输入关键词搜索";
      el.globalSearchBoxFilters.classList.add("hidden");
      el.globalVideoGrid.classList.add("hidden");
      el.globalSearchEmpty.classList.remove("hidden");
      el.globalEmptyTitle.textContent = "输入关键词开始全局搜索";
      el.globalEmptyDesc.textContent = "支持按文件名、子目录或收纳箱名称进行搜索，结果可直接进入短视频连播。";
      return;
    }

    let filtered = state.globalSearchRaw;
    if (state.globalFilterBoxId !== "all") {
      filtered = filtered.filter((v) => v.box_id === state.globalFilterBoxId);
    }

    const { sort_by, sort_order } = state.preferences;
    state.globalSearchSorted = sortVideoList(filtered, sort_by, sort_order);

    const boxCount = state.globalSearchBoxes.length;
    el.globalSearchStats.textContent = `共在 ${boxCount} 个收纳箱找到 ${state.globalSearchRaw.length} 个视频`;

    const isEmpty = state.globalSearchSorted.length === 0;
    el.globalSearchEmpty.classList.toggle("hidden", !isEmpty);
    el.globalVideoGrid.classList.toggle("hidden", isEmpty);

    if (isEmpty) {
      el.globalEmptyTitle.textContent = `未找到包含“${q}”的视频`;
      el.globalEmptyDesc.textContent = "请尝试更换关键词，或点击左侧刷新收纳箱后再搜索。";
      return;
    }

    const list = state.globalSearchSorted;
    renderVideoCardList(el.globalVideoGrid, list, "", (idx) => {
      const target = list[idx];
      openPlayer(target ? target.box_id : null, list, idx);
    });
  }

  // ========================================================
  // Favorites View & Social Sync Helpers
  // ========================================================
  function syncVideoSocialData(videoId, patch) {
    const applyPatch = (v) => {
      if (v && v.id === videoId) Object.assign(v, patch);
    };
    state.gridVideosRaw.forEach(applyPatch);
    state.gridVideosSorted.forEach(applyPatch);
    state.globalSearchRaw.forEach(applyPatch);
    state.globalSearchSorted.forEach(applyPatch);
    state.favoritesRaw.forEach(applyPatch);
    state.favoritesSorted.forEach(applyPatch);
    state.queue.forEach(applyPatch);
    state.drawerVideos.forEach(applyPatch);
    Object.values(state.boxCache).forEach((cached) => {
      if (cached && Array.isArray(cached.videos)) {
        cached.videos.forEach(applyPatch);
      }
    });
    if (state.currentVideo && state.currentVideo.id === videoId) {
      Object.assign(state.currentVideo, patch);
      updatePlayerSocialUI();
    }

    // Patch visible cards in DOM
    document.querySelectorAll(`.video-card[data-video-id="${videoId}"]`).forEach((card) => {
      const ref =
        state.gridVideosSorted.find((v) => v.id === videoId) ||
        state.globalSearchSorted.find((v) => v.id === videoId) ||
        state.favoritesSorted.find((v) => v.id === videoId);
      if (!ref) return;
      const thumbWrap = card.querySelector(".video-thumb-wrap");
      if (thumbWrap) {
        let favBadge = thumbWrap.querySelector(".thumb-badge-fav");
        if (ref.is_favorite && !favBadge) {
          favBadge = document.createElement("div");
          favBadge.className = "thumb-badge-fav";
          favBadge.textContent = "⭐";
          favBadge.title = "已收藏";
          thumbWrap.appendChild(favBadge);
        } else if (!ref.is_favorite && favBadge) {
          favBadge.remove();
        }
      }
      const meta = card.querySelector(".video-card-meta");
      if (meta) {
        const boxLabel = ref.box_name || getBoxName(ref.box_id);
        const metaParts = [`@${boxLabel}`, formatDate(ref.mtime)];
        if ((ref.likes || 0) > 0) metaParts.push(`❤️ ${ref.likes}`);
        if ((ref.comment_count || 0) > 0) metaParts.push(`💬 ${ref.comment_count}`);
        meta.textContent = metaParts.join(" · ");
      }
    });
  }

  async function openFavoritesView() {
    showView("favorites");
    await fetchAndRenderFavorites();
  }

  async function fetchAndRenderFavorites(forceRefresh = false) {
    el.favoritesStats.textContent = "正在加载收藏夹...";
    try {
      if (forceRefresh) {
        state.thumbBust = Date.now();
      }
      const res = await api(`/api/favorites${forceRefresh ? "?refresh=1" : ""}`);
      state.favoritesRaw = res.videos || [];
      state.favoritesCount = res.count || state.favoritesRaw.length;
      renderSidebar();
      renderFavoritesGrid();
    } catch (err) {
      toast(`加载收藏夹失败: ${err.message}`);
    }
  }

  function renderFavoritesGrid() {
    const q = state.favoritesSearch.trim().toLowerCase();
    let list = state.favoritesRaw;
    if (q) {
      list = list.filter(
        (v) =>
          (v.name || "").toLowerCase().includes(q) ||
          (v.filename || "").toLowerCase().includes(q) ||
          (v.box_name || "").toLowerCase().includes(q)
      );
    }
    const { sort_by, sort_order } = state.preferences;
    state.favoritesSorted = sortVideoList(list, sort_by, sort_order);

    const totalSize = state.favoritesRaw.reduce((acc, v) => acc + (v.size || 0), 0);
    el.favoritesStats.textContent = `共收藏 ${state.favoritesRaw.length} 个视频 · ${formatBytes(totalSize)}`;

    const isEmpty = state.favoritesSorted.length === 0;
    el.favoritesEmpty.classList.toggle("hidden", !isEmpty);
    el.favoritesVideoGrid.classList.toggle("hidden", isEmpty);

    if (isEmpty) return;
    renderVideoCardList(el.favoritesVideoGrid, state.favoritesSorted, "", (idx) => {
      const target = state.favoritesSorted[idx];
      openPlayer(target ? target.box_id : null, state.favoritesSorted, idx);
    });
  }

  function formatWatchHuman(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    if (s < 60) return `${s}秒`;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}小时${m}分`;
    return r > 0 ? `${m}分${r}秒` : `${m}分钟`;
  }

  async function openRecentView() {
    showView("recent");
    await fetchAndRenderRecent();
  }

  async function fetchAndRenderRecent() {
    const isRank = state.recentViewMode === "leaderboard";
    if ($("btn-recent-tab-history")) $("btn-recent-tab-history").classList.toggle("active", !isRank);
    if ($("btn-recent-tab-rank")) $("btn-recent-tab-rank").classList.toggle("active", isRank);
    if (el.recentStats) el.recentStats.textContent = isRank ? "正在加载观看时长排行榜..." : "正在加载最近播放...";
    try {
      const res = await api(`/api/recent?mode=${encodeURIComponent(state.recentViewMode)}`);
      state.recentVideos = res.videos || [];
      renderSidebar();
      const totalWatch = state.recentVideos.reduce((acc, v) => acc + (Number(v.total_watch_sec) || 0), 0);
      if (el.recentStats) {
        el.recentStats.textContent = isRank
          ? `观看时长榜 Top ${state.recentVideos.length} · 总观看 ${formatWatchHuman(totalWatch)}`
          : `最近播放 ${state.recentVideos.length} 个视频 · 累计 ${formatWatchHuman(totalWatch)}`;
      }
      const isEmpty = state.recentVideos.length === 0;
      if (el.recentEmpty) el.recentEmpty.classList.toggle("hidden", !isEmpty);
      if (el.recentVideoGrid) el.recentVideoGrid.classList.toggle("hidden", isEmpty);
      if (!isEmpty && el.recentVideoGrid) {
        renderVideoCardList(el.recentVideoGrid, state.recentVideos, isRank ? "观看时长榜" : "最近播放", (idx) => {
          openPlayer(null, state.recentVideos, idx);
        }, { showRankBadge: isRank });
      }
    } catch (err) {
      toast(`加载最近播放失败: ${err.message}`);
    }
  }
  if ($("btn-recent-tab-history")) {
    $("btn-recent-tab-history").onclick = () => {
      state.recentViewMode = "recent";
      fetchAndRenderRecent();
    };
  }
  if ($("btn-recent-tab-rank")) {
    $("btn-recent-tab-rank").onclick = () => {
      state.recentViewMode = "leaderboard";
      fetchAndRenderRecent();
    };
  }

  async function probeBoxMetadataInBackground(boxId) {
    const token = ++state.probeAbortId;
    while (token === state.probeAbortId && state.currentBoxId === boxId) {
      const hasMissing = state.gridVideosRaw.some((v) => v.duration === null || v.duration === undefined);
      if (!hasMissing) break;
      try {
        const res = await api(`/api/boxes/${boxId}/probe`, {
          method: "POST",
          body: JSON.stringify({ limit: 24 }),
        });
        if (token !== state.probeAbortId || state.currentBoxId !== boxId) break;
        const updated = res.updated || {};
        const keys = Object.keys(updated);
        if (!keys.length) break;

        state.gridVideosRaw.forEach((v) => {
          if (updated[v.id]) Object.assign(v, updated[v.id]);
        });
        state.gridVideosSorted.forEach((v) => {
          if (updated[v.id]) {
            Object.assign(v, updated[v.id]);
            const card = el.videoGrid.querySelector(`.video-card[data-video-id="${v.id}"] .thumb-badge-right`);
            if (card) card.textContent = formatDuration(v.duration);
          }
        });
        if (state.preferences.sort_by === "duration") {
          applyGridSortAndFilter();
        }
        if (!res.remaining) break;
      } catch (_) {
        break;
      }
    }
  }

  // ========================================================
  // Immersive Short-Video Player (Image 2 & Image 3)
  // ========================================================
  function openPlayer(boxId, videos, startIndex, optsOrRandom = false) {
    const opts = typeof optsOrRandom === "boolean" ? { isRandomFeed: optsOrRandom } : (optsOrRandom || {});
    state.playerOpen = true;
    state.randomFeedMode = Boolean(opts.isRandomFeed);
    const isTemp = Boolean(opts.externalSession) || Boolean(state.tempBox && boxId === state.tempBox.id);
    state.externalSession = isTemp;
    if (!state.externalSession) {
      state.tempBox = null;
    }
    state.playingBoxId = boxId;
    state.queue = videos.slice();
    state.currentIndex = Math.max(0, Math.min(startIndex, state.queue.length - 1));
    if (state.randomFeedMode && state.queue[state.currentIndex]) {
      state.randomHistory = [state.queue[state.currentIndex].id];
      state.randomHistoryPos = 0;
    } else {
      state.randomHistory = [];
      state.randomHistoryPos = -1;
    }
    document.body.classList.add("player-open");
    el.playerOverlay.classList.remove("hidden");
    playIndex(state.currentIndex);

    // Prepare drawer box (closed by default when opened externally; otherwise restore user's remembered drawer state)
    state.drawerOpen = opts.forceDrawerClosed ? false : Boolean(state.preferences.drawer_open);
    el.playerDrawer.classList.toggle("hidden", !state.drawerOpen);
    el.btnCtrlDrawer.classList.toggle("active", state.drawerOpen);
    state.drawerBoxId = boxId;
    if (state.drawerOpen) {
      switchDrawerMode(state.drawerMode || "boxes", true);
    }
  }

  let _hudHideTimer = 0;
  let _resumePillTimer = 0;
  let _lastProgressSaveAt = 0;

  function _hasOpenPopover() {
    return (
      (el.popoverToolbox && !el.popoverToolbox.classList.contains("hidden")) ||
      !el.popoverSpeed.classList.contains("hidden") ||
      !el.popoverSort.classList.contains("hidden") ||
      !el.popoverRotate.classList.contains("hidden") ||
      !el.popoverFit.classList.contains("hidden") ||
      (el.popoverDenoise && !el.popoverDenoise.classList.contains("hidden")) ||
      (el.popoverTracks && !el.popoverTracks.classList.contains("hidden"))
    );
  }

  function wakeHud(keepAwake = false) {
    if (el.playerStage) el.playerStage.classList.remove("hud-idle");
    if (_hudHideTimer) {
      clearTimeout(_hudHideTimer);
      _hudHideTimer = 0;
    }
    if (!keepAwake) scheduleHudHide();
  }

  function scheduleHudHide() {
    if (_hudHideTimer) {
      clearTimeout(_hudHideTimer);
      _hudHideTimer = 0;
    }
    if (!state.playerOpen || !state.preferences.auto_hide_hud) return;
    const delayMs = Math.max(1200, (Number(state.preferences.auto_hide_delay) || 2.5) * 1000);
    _hudHideTimer = setTimeout(() => {
      if (
        !state.playerOpen ||
        !state.preferences.auto_hide_hud ||
        isPlayerPaused() ||
        state.drawerOpen ||
        state.isDraggingProgress ||
        _hasOpenPopover()
      ) {
        return;
      }
      if (el.playerStage) el.playerStage.classList.add("hud-idle");
    }, delayMs);
  }

  function showResumePill(posSec) {
    if (!el.playerResumePill || !el.playerResumeText) return;
    el.playerResumeText.textContent = `⏪ 已从 ${formatDuration(posSec)} 续播`;
    el.playerResumePill.classList.remove("hidden");
    if (_resumePillTimer) clearTimeout(_resumePillTimer);
    _resumePillTimer = setTimeout(() => {
      el.playerResumePill.classList.add("hidden");
    }, 6500);
  }

  function hideResumePill() {
    if (_resumePillTimer) {
      clearTimeout(_resumePillTimer);
      _resumePillTimer = 0;
    }
    if (el.playerResumePill) el.playerResumePill.classList.add("hidden");
  }

  function resetWatchSession(videoId) {
    state.watchSession = {
      videoId: videoId || null,
      totalSec: 0,
      lastTickAt: 0,
      pendingDelta: 0,
      countedPlay: false,
    };
  }

  function tickWatchClock() {
    const ws = state.watchSession;
    if (!ws || !state.playerOpen || !state.currentVideo || ws.videoId !== state.currentVideo.id) {
      return;
    }
    const now = performance.now();
    if (!isPlayerPaused()) {
      if (ws.lastTickAt > 0) {
        const elapsed = Math.min(5.0, Math.max(0, (now - ws.lastTickAt) / 1000));
        ws.totalSec += elapsed;
        ws.pendingDelta += elapsed;
      }
      ws.lastTickAt = now;
    } else {
      ws.lastTickAt = 0;
    }
  }

  async function saveCurrentProgress(ended = false, useBeacon = false) {
    const vid = state.currentVideo && state.currentVideo.id;
    if (!vid) return;
    tickWatchClock();
    const ws = state.watchSession && state.watchSession.videoId === vid ? state.watchSession : null;
    const watchDelta = ws ? ws.pendingDelta : 0;
    const sessWatchSec = ws ? ws.totalSec : 0;
    const countPlay = Boolean(ws && !ws.countedPlay && (sessWatchSec >= 1 || ended));
    if (ws) {
      ws.pendingDelta = 0;
      if (countPlay) ws.countedPlay = true;
    }

    const pos = getPlayerTime();
    const dur = getEffectiveDuration();
    const savePosEnabled = Boolean(state.preferences.resume_playback);
    const resumeMode = String(state.preferences.resume_mode || "watch");
    const thresholdSec = Math.max(1, Number(state.preferences.resume_threshold_sec ?? 30));
    const finished = Boolean(ended || (dur > 15 && pos >= dur * 0.95));
    const qualifies = resumeMode === "position"
      ? pos >= thresholdSec
      : (sessWatchSec >= thresholdSec && pos >= 3);

    if (savePosEnabled) {
      if (finished) {
        delete state.playbackPositions[vid];
      } else if (qualifies) {
        state.playbackPositions[vid] = { pos, duration: dur };
      }
    } else {
      delete state.playbackPositions[vid];
    }

    if (!ended && watchDelta < 0.2 && !countPlay && !(savePosEnabled && qualifies)) {
      return;
    }

    const payload = {
      pos: (savePosEnabled && qualifies && !finished) ? pos : 0,
      duration: dur,
      ended: Boolean(ended),
      record_recent: true,
      watch_delta: Number(watchDelta.toFixed(2)),
      session_watch_sec: Number(sessWatchSec.toFixed(2)),
      count_play: countPlay,
    };

    if (useBeacon && navigator.sendBeacon) {
      try {
        navigator.sendBeacon(
          `/api/video/${vid}/progress`,
          new Blob([JSON.stringify(payload)], { type: "application/json" })
        );
        return;
      } catch (_) {}
    }
    try {
      const res = await fetch(`/api/video/${vid}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true,
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && data.progress && typeof data.progress.total_watch_sec === "number") {
          state.currentVideo.total_watch_sec = data.progress.total_watch_sec;
        }
      }
    } catch (_) {}
  }

  function closePlayer() {
    saveCurrentProgress(false);
    cancelRightArrowBoost(false);
    wakeHud(true);
    hideResumePill();
    state.playerOpen = false;
    state.randomFeedMode = false;
    state.randomHistory = [];
    state.randomHistoryPos = -1;
    state.loadToken++;
    destroyMediaPipeline(false);
    resetAbLoop(false);
    if (window.VideoBoxWindow) window.VideoBoxWindow.updateTitlebarText("VideoBox · 视频收纳箱");
    document.body.classList.remove("player-open");
    el.playerOverlay.classList.add("hidden");
    el.popoverSpeed.classList.add("hidden");
    el.popoverSort.classList.add("hidden");
    el.popoverRotate.classList.add("hidden");
    el.popoverFit.classList.add("hidden");
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    if (document.documentElement.classList.contains("is-fullscreen")) {
      toggleFullscreen("exit");
    }
    if ((IS_EXTERNAL_WINDOW || state.externalSession) && state.tempBox) {
      openBoxGrid(state.tempBox.id);
    }
  }

  function destroyMediaPipeline(keepMpvSurface = false) {
    if (state.activeHlsVideoId) {
      const releaseVid = state.activeHlsVideoId;
      state.activeHlsVideoId = null;
      fetch("/api/media/release", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ video_id: releaseVid }),
        keepalive: true,
      }).catch(() => {});
    }
    if (state.nativeMpvActive && !keepMpvSurface) {
      state.nativeMpvActive = false;
      document.documentElement.classList.remove("native-mpv-playing");
      document.body.classList.remove("native-mpv-playing");
      mpvControl("stop");
    }
    if (state.hls) {
      try { state.hls.destroy(); } catch (_) {}
      state.hls = null;
    }
    el.mainVideo.pause();
    el.mainVideo.removeAttribute("src");
    el.mainVideo.load();
  }

  async function playIndex(idx, animDir = null) {
    if (!state.queue.length) return;
    if (state.currentVideo) {
      saveCurrentProgress(false);
    }
    cancelRightArrowBoost(false);
    wakeHud(false);
    hideResumePill();
    if (idx < 0) idx = state.queue.length - 1;
    if (idx >= state.queue.length) idx = 0;

    state.currentIndex = idx;
    const video = state.queue[idx];
    state.currentVideo = video;
    resetWatchSession(video.id);
    if (state.randomFeedMode && video.box_id) {
      state.playingBoxId = video.box_id;
    }
    const myToken = ++state.loadToken;

    if (animDir) {
      el.mainVideo.classList.add(animDir === "up" ? "slide-out-up" : "slide-out-down");
      setTimeout(() => el.mainVideo.classList.remove("slide-out-up", "slide-out-down"), 220);
    }

    // Update overlay metadata immediately
    el.playerQueueBadge.textContent = state.randomFeedMode
      ? `🎲 随机刷 · ${idx + 1} / ${state.queue.length}`
      : `${idx + 1} / ${state.queue.length}`;
    el.playerBoxTag.textContent = `@${video.box_name || getBoxName(video.box_id || state.playingBoxId)}`;
    el.playerDateTag.textContent = `· ${formatDate(video.mtime)}`;
    el.playerVideoTitle.textContent = video.name;
    if (window.VideoBoxWindow) window.VideoBoxWindow.updateTitlebarText(`▶ ${video.name} · VideoBox`);
    resetAbLoop(false);
    el.ctrlVideoFormat.textContent = video.ext;
    el.playerMetaTags.textContent = `#${video.ext}  #${formatBytes(video.size)}`;
    el.progressFilled.style.width = "0%";
    el.progressThumb.style.left = "0%";
    el.progressBuffered.style.width = "0%";
    el.timeCurrent.textContent = "00:00";
    el.timeTotal.textContent = formatDuration(video.duration);
    const isAdoptingPrestart = !state.mpvAdoptedPrestart && document.documentElement.classList.contains("native-mpv-playing");
    if (!isAdoptingPrestart) {
      el.playerLoading.classList.remove("hidden");
      el.playerLoadingText.textContent = "正在加载视频...";
    } else {
      el.playerLoading.classList.add("hidden");
    }

    updatePlayerSocialUI();
    if (state.drawerOpen) {
      if (state.drawerMode === "comments") {
        loadVideoComments(video.id);
      } else {
        highlightPlayingInDrawer();
      }
    }

    destroyMediaPipeline(state.nativeMpvActive || document.documentElement.classList.contains("native-mpv-playing"));
    el.mainVideo.poster = state.preferences.cover_mode ? getThumbUrl(video) : "";
    state.currentRotation = Number(state.videoRotations[video.id] || 0);
    const savedSt = state.videoStretches[video.id];
    state.currentStretch = savedSt ? { x: Number(savedSt.x ?? 1.0), y: Number(savedSt.y ?? 1.0) } : { x: 1.0, y: 1.0 };
    const savedCol = state.videoColors[video.id];
    state.currentColor = savedCol
      ? { brightness: Number(savedCol.brightness || 0), contrast: Number(savedCol.contrast || 0), saturation: Number(savedCol.saturation || 0) }
      : { brightness: 0, contrast: 0, saturation: 0 };
    updateRotationUI();
    updateStretchUI();
    updateColorUI();
    updateVideoViewport();

    try {
      const info = await api(`/api/video/${video.id}/stream-info`);
      if (myToken !== state.loadToken || !state.playerOpen) return;

      Object.assign(video, info);
      if (info.rotation !== undefined) {
        state.currentRotation = Number(info.rotation || 0);
        if (state.currentRotation === 0) {
          delete state.videoRotations[video.id];
        } else {
          state.videoRotations[video.id] = state.currentRotation;
        }
        updateRotationUI();
      }
      if (info.stretch) {
        const sx = Number(info.stretch.x ?? 1.0);
        const sy = Number(info.stretch.y ?? 1.0);
        state.currentStretch = { x: sx, y: sy };
        if (Math.abs(sx - 1.0) < 0.005 && Math.abs(sy - 1.0) < 0.005) {
          delete state.videoStretches[video.id];
        } else {
          state.videoStretches[video.id] = { x: sx, y: sy };
        }
        updateStretchUI();
      }
      if (info.color) {
        const b = Number(info.color.brightness || 0);
        const c = Number(info.color.contrast || 0);
        const s = Number(info.color.saturation || 0);
        state.currentColor = { brightness: b, contrast: c, saturation: s };
        if (b === 0 && c === 0 && s === 0) delete state.videoColors[video.id];
        else state.videoColors[video.id] = { brightness: b, contrast: c, saturation: s };
        updateColorUI();
      }
      updateVideoViewport();
      updatePlayerSocialUI();
      state.durationFallback = info.duration || 0;
      el.timeTotal.textContent = formatDuration(info.duration);
      const resTag = info.width && info.height ? ` #${info.width}×${info.height}` : "";
      const codecTag = info.vcodec ? ` #${info.vcodec.toUpperCase()}` : "";
      el.playerMetaTags.textContent = `#${video.ext}${resTag}${codecTag}  #${formatBytes(video.size)}`;
      el.playerTranscodeBadge.classList.toggle("hidden", Boolean(info.direct_play || info.native_mpv));

      const savedPos = Number(info.resume_pos || 0);
      const canResume = Boolean(
        state.preferences.resume_playback &&
        savedPos >= 5.0 &&
        (info.duration <= 0 || savedPos < info.duration * 0.95)
      );

      if (info.native_mpv) {
        state.nativeMpvActive = true;
        document.documentElement.classList.add("native-mpv-playing");
        document.body.classList.add("native-mpv-playing");

        if (info.mpv_prestarted && !state.mpvAdoptedPrestart) {
          state.mpvAdoptedPrestart = true;
          const ms = info.mpv_state || {};
          state.mpv = {
            time: Number(ms.time_pos || 0),
            duration: Number(ms.duration || info.duration || 0),
            paused: Boolean(ms.paused),
            width: Number(ms.width || info.width || 0),
            height: Number(ms.height || info.height || 0),
            ready: Boolean(ms.ready),
          };
          el.playerLoading.classList.add("hidden");
          el.btnPlayPause.textContent = state.mpv.paused ? "▶" : "⏸";
          if (state.mpv.duration > 0) {
            el.timeTotal.textContent = formatDuration(state.mpv.duration);
          }
          el.timeCurrent.textContent = formatDuration(state.mpv.time);
          syncMpvBounds();
          updateVideoViewport();
          if (canResume) showResumePill(savedPos);
          fetch(`/api/video/${video.id}/progress`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pos: Math.max(savedPos, state.mpv.time), duration: info.duration || 0, record_recent: true }),
          }).catch(() => {});
          return;
        }
        state.mpvAdoptedPrestart = true;

        const startAt = canResume ? savedPos : 0;
        state.mpv = {
          time: startAt,
          duration: info.duration || 0,
          paused: false,
          width: info.width || 0,
          height: info.height || 0,
          ready: false,
        };
        const r = el.videoContainer.getBoundingClientRect();
        await api("/api/mpv/load", {
          method: "POST",
          body: JSON.stringify({
            target: VB_WIN_ID === "main" ? "main" : "secondary",
            win_id: VB_WIN_ID,
            video_id: video.id,
            start_time: startAt,
            paused: false,
            speed: Number(state.preferences.speed) || 1.0,
            volume: Number(state.preferences.volume ?? 0.9),
            muted: Boolean(state.preferences.muted),
            loop: state.preferences.play_mode === "loop",
            rotation: state.currentRotation || 0,
            stretch: state.currentStretch || { x: 1.0, y: 1.0 },
            fit_mode: state.preferences.fit_mode || "contain",
            video_scale: Math.max(0.5, Math.min(2.0, Number(state.preferences.video_scale ?? 1.0))),
            video_w: info.width || 0,
            video_h: info.height || 0,
            denoise_mode: state.preferences.denoise_mode || "off",
            color: state.currentColor || { brightness: 0, contrast: 0, saturation: 0 },
            sub_scale: Number(state.preferences.sub_scale || 1.0),
            sub_pos: Number(state.preferences.sub_pos ?? 100),
            bounds: { x: r.left, y: r.top, w: r.width, h: r.height },
          }),
        });
        if (myToken !== state.loadToken || !state.playerOpen) return;
        el.playerLoading.classList.add("hidden");
        el.btnPlayPause.textContent = "⏸";
        syncMpvBounds();
        if (canResume) showResumePill(savedPos);
        fetch(`/api/video/${video.id}/progress`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pos: startAt, duration: info.duration || 0, record_recent: true }),
        }).catch(() => {});
        return;
      }

      if (state.nativeMpvActive) {
        state.nativeMpvActive = false;
        document.documentElement.classList.remove("native-mpv-playing");
        document.body.classList.remove("native-mpv-playing");
        mpvControl("stop");
      }

      const applyHtmlStart = () => {
        if (canResume) {
          try { el.mainVideo.currentTime = savedPos; } catch (_) {}
          showResumePill(savedPos);
        }
        el.mainVideo.playbackRate = Number(state.preferences.speed) || 1.0;
        el.mainVideo.play().catch(() => {});
        fetch(`/api/video/${video.id}/progress`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pos: canResume ? savedPos : 0, duration: info.duration || 0, record_recent: true }),
        }).catch(() => {});
      };

      if (info.direct_play) {
        el.mainVideo.src = info.raw_url;
        el.mainVideo.addEventListener("loadedmetadata", applyHtmlStart, { once: true });
      } else if (window.Hls && window.Hls.isSupported()) {
        el.playerLoadingText.textContent = `正在转码适配 (${video.ext})...`;
        state.activeHlsVideoId = video.id;
        const hls = new window.Hls({
          maxBufferLength: 24,
          maxMaxBufferLength: 48,
          enableWorker: true,
        });
        state.hls = hls;
        hls.loadSource(info.hls_url);
        hls.attachMedia(el.mainVideo);
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          if (myToken !== state.loadToken) return;
          applyHtmlStart();
        });
        hls.on(window.Hls.Events.ERROR, (_, data) => {
          if (data.fatal && myToken === state.loadToken) {
            if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
              hls.startLoad();
            } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
            } else {
              el.playerLoading.classList.add("hidden");
              toast("该视频流解码异常，已尝试恢复");
            }
          }
        });
      } else if (el.mainVideo.canPlayType("application/vnd.apple.mpegurl")) {
        // Native HLS support (macOS Safari / WKWebView)
        el.playerLoadingText.textContent = `正在转码适配 (${video.ext})...`;
        el.mainVideo.src = info.hls_url;
        el.mainVideo.playbackRate = Number(state.preferences.speed) || 1.0;
        el.mainVideo.play().catch(() => {});
      } else {
        // Fallback direct
        el.mainVideo.src = info.raw_url;
        el.mainVideo.playbackRate = Number(state.preferences.speed) || 1.0;
        el.mainVideo.play().catch(() => {});
      }
    } catch (err) {
      if (myToken === state.loadToken) {
        el.playerLoading.classList.add("hidden");
        toast(`播放失败: ${err.message}`);
      }
    }
  }

  function stepVideo(delta) {
    if (!state.queue.length) return;
    const anim = delta > 0 ? "up" : "down";
    if (state.randomFeedMode) {
      if (delta < 0) {
        if (state.randomHistoryPos > 0) {
          state.randomHistoryPos -= 1;
          const prevId = state.randomHistory[state.randomHistoryPos];
          const prevIdx = state.queue.findIndex((v) => v.id === prevId);
          if (prevIdx >= 0) {
            playIndex(prevIdx, anim);
            return;
          }
        }
        toast("已经是本次随机刷的第一个视频");
        return;
      }

      // Moving forward in random mode: revisit forward history first before rolling a new random video
      if (state.randomHistoryPos >= 0 && state.randomHistoryPos < state.randomHistory.length - 1) {
        state.randomHistoryPos += 1;
        const nextHistoryId = state.randomHistory[state.randomHistoryPos];
        const histIdx = state.queue.findIndex((v) => v.id === nextHistoryId);
        if (histIdx >= 0) {
          playIndex(histIdx, anim);
          return;
        }
      }

      if (state.queue.length <= 1) return;
      let nextIdx = state.currentIndex;
      while (nextIdx === state.currentIndex) {
        nextIdx = Math.floor(Math.random() * state.queue.length);
      }
      if (state.randomHistoryPos < 0 && state.currentVideo) {
        state.randomHistory = [state.currentVideo.id];
        state.randomHistoryPos = 0;
      }
      if (state.queue[nextIdx]) {
        state.randomHistory.push(state.queue[nextIdx].id);
        state.randomHistoryPos = state.randomHistory.length - 1;
      }
      playIndex(nextIdx, anim);
      return;
    }
    playIndex(state.currentIndex + delta, anim);
  }

  function togglePlayPause() {
    if (isPlayerPaused()) {
      setPlayerPlay();
      flashCenterIcon("▶");
    } else {
      setPlayerPause();
      flashCenterIcon("⏸");
    }
  }

  function flashCenterIcon(symbol) {
    el.centerFlash.textContent = symbol;
    el.centerFlash.classList.remove("hidden");
    // Restart CSS animation
    el.centerFlash.style.animation = "none";
    void el.centerFlash.offsetWidth;
    el.centerFlash.style.animation = "";
    setTimeout(() => el.centerFlash.classList.add("hidden"), 440);
  }

  function setPlaybackSpeed(speed) {
    setPlayerSpeed(speed);
    savePreference({ speed });
  }

  function changePlayerSort(sortBy, sortOrder, forceReshuffle = false) {
    const currentVid = state.currentVideo ? state.currentVideo.id : null;
    const prevSortBy = getActiveSortPrefs().sort_by;
    if (state.externalSession && state.tempBox) {
      state.tempBoxSort = { sort_by: sortBy, sort_order: sortOrder, time_field: "mtime", sort_source: "manual" };
      applyPreferencesUI();
    } else {
      savePreference({ sort_by: sortBy, sort_order: sortOrder });
    }

    if (sortBy === "random") {
      if (forceReshuffle || prevSortBy === "random") {
        state.queue = shuffleCopy(state.queue);
      }
    } else {
      const eff = getActiveSortPrefs();
      state.queue = sortVideoList(state.queue, sortBy, sortOrder, eff.time_field || "mtime");
    }

    if (currentVid) {
      const newIdx = state.queue.findIndex((v) => v.id === currentVid);
      state.currentIndex = newIdx >= 0 ? newIdx : 0;
    } else {
      state.currentIndex = 0;
    }
    el.playerQueueBadge.textContent = `${state.currentIndex + 1} / ${state.queue.length}`;

    if (state.drawerOpen) {
      const eff = getActiveSortPrefs();
      state.drawerVideos = sortVideoList(state.drawerVideos, sortBy, sortOrder, eff.time_field || "mtime");
      renderDrawerVideos();
    }
    if (state.activeView === "box-grid") {
      applyGridSortAndFilter();
    } else if (state.activeView === "global-search") {
      renderGlobalSearchGrid();
    } else if (state.activeView === "favorites") {
      renderFavoritesGrid();
    }
  }

  // Video element events & adaptive viewport observer
  el.mainVideo.addEventListener("loadedmetadata", () => {
    el.mainVideo.playbackRate = Number(state.preferences.speed) || 1.0;
    updateVideoViewport();
  });
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => {
      if (state.playerOpen) updateVideoViewport();
    }).observe(el.videoContainer);
  }
  window.addEventListener("resize", () => {
    if (state.playerOpen) updateVideoViewport();
  });
  el.mainVideo.addEventListener("canplay", () => {
    el.playerLoading.classList.add("hidden");
    el.mainVideo.playbackRate = Number(state.preferences.speed) || 1.0;
  });
  el.mainVideo.addEventListener("waiting", () => {
    el.playerLoading.classList.remove("hidden");
  });
  el.mainVideo.addEventListener("playing", () => {
    el.playerLoading.classList.add("hidden");
    el.btnPlayPause.textContent = "⏸";
    scheduleHudHide();
  });
  el.mainVideo.addEventListener("pause", () => {
    el.btnPlayPause.textContent = "▶";
    wakeHud(true);
    saveCurrentProgress(false);
  });
  el.mainVideo.addEventListener("ended", () => {
    saveCurrentProgress(true);
    const mode = state.preferences.play_mode;
    if (mode === "loop") {
      el.mainVideo.currentTime = 0;
      el.mainVideo.play().catch(() => {});
    } else if (mode === "sequence") {
      stepVideo(1);
    } else {
      wakeHud(true);
    }
  });

  el.mainVideo.addEventListener("timeupdate", () => {
    if (state.isDraggingProgress) return;
    const dur = getEffectiveDuration();
    const cur = el.mainVideo.currentTime || 0;
    if (
      !state.nativeMpvActive &&
      state.abLoop.a !== null &&
      state.abLoop.b !== null &&
      cur >= state.abLoop.b
    ) {
      el.mainVideo.currentTime = state.abLoop.a;
      return;
    }
    el.timeCurrent.textContent = formatDuration(cur);
    if (dur > 0) {
      el.timeTotal.textContent = formatDuration(dur);
      const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
      el.progressFilled.style.width = `${pct}%`;
      el.progressThumb.style.left = `${pct}%`;
    }
  });

  el.mainVideo.addEventListener("progress", () => {
    const dur = getEffectiveDuration();
    if (dur > 0 && el.mainVideo.buffered.length > 0) {
      const end = el.mainVideo.buffered.end(el.mainVideo.buffered.length - 1);
      const pct = Math.max(0, Math.min(100, (end / dur) * 100));
      el.progressBuffered.style.width = `${pct}%`;
    }
  });

  function getEffectiveDuration() {
    if (state.nativeMpvActive) {
      const md = Number(state.mpv.duration || 0);
      if (md && isFinite(md) && md > 0) return md;
      return state.durationFallback || 0;
    }
    const d = el.mainVideo.duration;
    if (d && isFinite(d) && d > 0) return d;
    return state.durationFallback || 0;
  }

  // Interactive Scrubbing Progress Bar
  function seekFromPointerEvent(e, commit) {
    const rect = el.progressWrapper.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const dur = getEffectiveDuration();
    const targetSec = ratio * dur;
    el.progressFilled.style.width = `${ratio * 100}%`;
    el.progressThumb.style.left = `${ratio * 100}%`;
    el.timeCurrent.textContent = formatDuration(targetSec);
    if (dur > 0) {
      if (commit) {
        seekPlayerTo(targetSec, true);
      } else if (state.nativeMpvActive) {
        const now = performance.now();
        if (now - _mpvDragSeekAt >= 45) {
          _mpvDragSeekAt = now;
          seekPlayerTo(targetSec, false);
        }
      }
    }
  }

  el.progressWrapper.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    state.isDraggingProgress = true;
    el.progressWrapper.classList.add("dragging");
    seekFromPointerEvent(e, false);
  });
  window.addEventListener("mousemove", (e) => {
    if (state.isDraggingProgress) {
      seekFromPointerEvent(e, false);
    }
  });
  window.addEventListener("mouseup", (e) => {
    if (state.isDraggingProgress) {
      state.isDraggingProgress = false;
      el.progressWrapper.classList.remove("dragging");
      seekFromPointerEvent(e, true);
    }
  });
  let _seekPreviewDebounce = 0;
  let _lastSeekBucket = -1;

  el.progressWrapper.addEventListener("mousemove", (e) => {
    const dur = getEffectiveDuration();
    if (!dur) return;
    const rect = el.progressWrapper.getBoundingClientRect();
    const px = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const ratio = rect.width > 0 ? px / rect.width : 0;
    const targetSec = ratio * dur;
    const label = formatDuration(targetSec);
    el.progressTooltip.textContent = label;
    el.progressTooltip.style.left = `${ratio * 100}%`;
    el.progressTooltip.classList.remove("hidden");

    if (state.preferences.seek_preview !== false && state.currentVideo && el.progressPreviewCard) {
      el.progressPreviewTime.textContent = label;
      const clampedX = Math.max(82, Math.min(Math.max(82, rect.width - 82), px));
      el.progressPreviewCard.style.left = `${clampedX}px`;
      el.progressPreviewCard.classList.remove("hidden");
      const bucket = Math.max(0, Math.round(targetSec / 2) * 2);
      if (bucket !== _lastSeekBucket) {
        if (_seekPreviewDebounce) clearTimeout(_seekPreviewDebounce);
        const vid = state.currentVideo.id;
        _seekPreviewDebounce = setTimeout(() => {
          _lastSeekBucket = bucket;
          if (el.progressPreviewImg && state.currentVideo && state.currentVideo.id === vid) {
            el.progressPreviewImg.src = `/api/video/${vid}/seek-thumb?t=${bucket}`;
          }
        }, 85);
      }
    }
  });
  el.progressWrapper.addEventListener("mouseleave", () => {
    el.progressTooltip.classList.add("hidden");
    if (el.progressPreviewCard) el.progressPreviewCard.classList.add("hidden");
    if (_seekPreviewDebounce) {
      clearTimeout(_seekPreviewDebounce);
      _seekPreviewDebounce = 0;
    }
  });

  // Mouse Wheel inside Player Stage (Image 2 smooth switching)
  el.playerStage.addEventListener("wheel", (e) => {
    if (!state.playerOpen) return;
    // Ignore wheel if hovering bottom bar or popovers
    if (e.target.closest(".player-popover") || e.target.closest(".player-bottom-bar")) return;
    e.preventDefault();
    const now = Date.now();
    if (now < state.wheelLockUntil) return;
    if (Math.abs(e.deltaY) < 12) return;
    state.wheelLockUntil = now + 380;
    stepVideo(e.deltaY > 0 ? 1 : -1);
  }, { passive: false });

  // ========================================================
  // Right-Side Storage Drawer & Comments Panel
  // ========================================================
  const AVATAR_POOL = ["😎", "🎬", "🦊", "🐱", "🐼", "🚀", "🎧", "🌟", "🌸", "🔥"];

  function applyUserProfileUI() {
    if (el.btnCommentAvatar) {
      el.btnCommentAvatar.textContent = state.userProfile.avatar || "😎";
    }
    if (el.inputCommentAuthor) {
      el.inputCommentAuthor.value = state.userProfile.name || "我";
    }
  }

  function updatePlayerSocialUI() {
    const v = state.currentVideo;
    const likes = Number((v && v.likes) || 0);
    const isFav = Boolean(v && v.is_favorite);
    const commentCount = Number((v && v.comment_count) || 0);

    if (el.btnSideLike) {
      el.btnSideLike.classList.toggle("liked", likes > 0);
      const circle = el.btnSideLike.querySelector(".side-icon-circle");
      if (circle) circle.textContent = likes > 0 ? "❤️" : "🤍";
      el.sideLikeCount.textContent = likes > 0 ? String(likes) : "点赞";
    }
    if (el.btnSideFav) {
      el.btnSideFav.classList.toggle("favorited", isFav);
      const circle = el.btnSideFav.querySelector(".side-icon-circle");
      if (circle) circle.textContent = isFav ? "⭐" : "☆";
      el.sideFavLabel.textContent = isFav ? "已收藏" : "收藏";
    }
    if (el.btnSideComment) {
      el.sideCommentCount.textContent = commentCount > 0 ? String(commentCount) : "评论";
    }
    if (el.drawerCommentBadge) {
      el.drawerCommentBadge.textContent = String(commentCount);
    }
  }

  async function likeVideo(video, delta = 1) {
    if (!video) return;
    if (delta < 0 && Number(video.likes || 0) <= 0) {
      toast("当前还没有点赞");
      return;
    }
    try {
      const res = await api(`/api/video/${video.id}/like`, {
        method: "POST",
        body: JSON.stringify({ delta }),
      });
      syncVideoSocialData(video.id, { likes: res.likes });
      if (state.activeView === "box-grid" && state.preferences.sort_by === "likes") {
        applyGridSortAndFilter();
      } else if (state.activeView === "global-search" && state.preferences.sort_by === "likes") {
        renderGlobalSearchGrid();
      } else if (state.activeView === "favorites" && state.preferences.sort_by === "likes") {
        renderFavoritesGrid();
      }
      if (delta < 0) {
        toast(res.likes > 0 ? `已取消点赞 · 剩余 ❤️ ${res.likes}` : "已取消点赞");
      } else {
        toast(`已点赞 ❤️ ${res.likes}`);
      }
    } catch (err) {
      toast(`${delta < 0 ? "取消点赞" : "点赞"}失败: ${err.message}`);
    }
  }

  async function toggleFavoriteVideo(video) {
    if (!video) return;
    try {
      const res = await api(`/api/video/${video.id}/favorite`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      state.favoritesCount = Number(res.favorites_count || 0);
      syncVideoSocialData(video.id, { is_favorite: Boolean(res.is_favorite) });
      renderSidebar();
      if (state.activeView === "favorites") {
        await fetchAndRenderFavorites();
      }
      toast(res.is_favorite ? "⭐ 已加入收藏夹" : "已取消收藏");
    } catch (err) {
      toast(`收藏操作失败: ${err.message}`);
    }
  }

  function switchDrawerMode(mode, forceLoad = false) {
    const nextMode = mode === "comments" ? "comments" : "boxes";
    const changed = state.drawerMode !== nextMode;
    state.drawerMode = nextMode;
    el.tabDrawerBoxes.classList.toggle("active", nextMode === "boxes");
    el.tabDrawerComments.classList.toggle("active", nextMode === "comments");
    el.drawerBoxesPane.classList.toggle("hidden", nextMode !== "boxes");
    el.drawerCommentsPane.classList.toggle("hidden", nextMode !== "comments");
    el.btnDrawerLocate.classList.toggle("hidden", nextMode !== "boxes");
    if (el.btnSideComment) {
      el.btnSideComment.classList.toggle("active", state.drawerOpen && nextMode === "comments");
    }

    if (nextMode === "comments") {
      applyUserProfileUI();
      if (state.currentVideo && (changed || forceLoad)) {
        loadVideoComments(state.currentVideo.id);
      }
    } else if (changed || forceLoad) {
      const targetBox = state.drawerBoxId || state.playingBoxId || (state.boxes[0] && state.boxes[0].id);
      renderDrawerTabs();
      if (targetBox) {
        loadDrawerBox(targetBox);
      }
    }
  }

  async function loadVideoComments(videoId) {
    if (!videoId) return;
    el.commentsList.innerHTML = `<div class="comments-empty">加载评论中...</div>`;
    try {
      const res = await api(`/api/video/${videoId}/comments`);
      if (!state.currentVideo || state.currentVideo.id !== videoId) return;
      state.currentComments = res.comments || [];
      syncVideoSocialData(videoId, { comment_count: state.currentComments.length });
      renderCommentsList();
    } catch (err) {
      el.commentsList.innerHTML = `<div class="comments-empty">加载失败: ${escapeHtml(err.message)}</div>`;
    }
  }

  function renderCommentsList() {
    const list = state.currentComments || [];
    el.commentsList.innerHTML = "";
    if (!list.length) {
      el.commentsList.innerHTML = `<div class="comments-empty">暂无评论，快来写下第一条评论吧 💬</div>`;
      return;
    }
    list.forEach((c) => {
      const item = document.createElement("div");
      item.className = "comment-item";

      const avatar = document.createElement("div");
      avatar.className = "comment-avatar";
      avatar.textContent = c.avatar || "😎";

      const body = document.createElement("div");
      body.className = "comment-body";

      const header = document.createElement("div");
      header.className = "comment-header";

      const author = document.createElement("span");
      author.className = "comment-author-name";
      author.textContent = c.author || "我";

      const time = document.createElement("span");
      time.className = "comment-time";
      time.textContent = formatDateTime(c.created_at);

      const delBtn = document.createElement("button");
      delBtn.className = "comment-del-btn";
      delBtn.textContent = "删除";
      delBtn.onclick = () => deleteVideoComment(c.id);

      header.append(author, time, delBtn);

      const text = document.createElement("div");
      text.className = "comment-text";
      text.textContent = c.content || "";

      body.append(header, text);
      item.append(avatar, body);
      el.commentsList.appendChild(item);
    });
  }

  async function sendVideoComment() {
    if (!state.currentVideo) return;
    const content = el.inputCommentContent.value.trim();
    if (!content) {
      toast("请输入评论内容");
      return;
    }
    const author = el.inputCommentAuthor.value.trim() || state.userProfile.name || "我";
    const avatar = state.userProfile.avatar || "😎";
    const videoId = state.currentVideo.id;
    el.btnSendComment.disabled = true;
    try {
      if (author !== state.userProfile.name) {
        state.userProfile.name = author;
        await api("/api/user-profile", {
          method: "PATCH",
          body: JSON.stringify({ name: author }),
        }).catch(() => {});
      }
      const res = await api(`/api/video/${videoId}/comments`, {
        method: "POST",
        body: JSON.stringify({ content, author, avatar }),
      });
      el.inputCommentContent.value = "";
      state.currentComments = [res.comment, ...(state.currentComments || [])];
      syncVideoSocialData(videoId, { comment_count: res.comment_count });
      renderCommentsList();
      toast("评论已发布");
    } catch (err) {
      toast(`发送失败: ${err.message}`);
    } finally {
      el.btnSendComment.disabled = false;
    }
  }

  async function deleteVideoComment(commentId) {
    if (!state.currentVideo || !commentId) return;
    const videoId = state.currentVideo.id;
    try {
      const res = await api(`/api/video/${videoId}/comments/${commentId}`, {
        method: "DELETE",
      });
      state.currentComments = (state.currentComments || []).filter((c) => c.id !== commentId);
      syncVideoSocialData(videoId, { comment_count: res.comment_count });
      renderCommentsList();
      toast("评论已删除");
    } catch (err) {
      toast(`删除失败: ${err.message}`);
    }
  }

  function toggleDrawer(force, preferredMode = null) {
    const modeChanged = Boolean(preferredMode && preferredMode !== state.drawerMode);
    if (typeof force === "boolean") {
      state.drawerOpen = force;
    } else if (state.drawerOpen && modeChanged) {
      state.drawerOpen = true;
    } else {
      state.drawerOpen = !state.drawerOpen;
    }
    if (preferredMode) {
      state.drawerMode = preferredMode;
    }
    el.playerDrawer.classList.toggle("hidden", !state.drawerOpen);
    el.btnCtrlDrawer.classList.toggle("active", state.drawerOpen);
    if (el.btnSideComment) {
      el.btnSideComment.classList.toggle("active", state.drawerOpen && state.drawerMode === "comments");
    }
    if (!state.externalSession) {
      savePreference({ drawer_open: state.drawerOpen });
    }
    if (state.drawerOpen) {
      switchDrawerMode(state.drawerMode || "boxes", true);
    }
  }

  function renderDrawerTabs() {
    el.drawerBoxTabs.innerHTML = "";
    if (state.tempBox) {
      const tTab = document.createElement("button");
      tTab.className = `drawer-box-tab ${state.drawerBoxId === state.tempBox.id ? "active" : ""}`;
      tTab.textContent = `📂 ${state.tempBox.name}（临时）`;
      tTab.title = `当前打开视频所在文件夹（临时收纳箱，关闭程序后消失）\n${state.tempBox.path}`;
      tTab.onclick = () => loadDrawerBox(state.tempBox.id);
      el.drawerBoxTabs.appendChild(tTab);
    }
    if (state.externalSession) {
      // External open mode: ONLY show the current folder's videos, never expose other saved boxes
      return;
    }
    state.boxes.forEach((box) => {
      const tab = document.createElement("button");
      tab.className = `drawer-box-tab ${box.id === state.drawerBoxId ? "active" : ""}`;
      tab.textContent = `📁 ${box.name}`;
      tab.title = `${box.name} (${box.video_count}个视频)`;
      tab.onclick = () => loadDrawerBox(box.id);
      el.drawerBoxTabs.appendChild(tab);
    });
  }

  async function loadDrawerBox(boxId) {
    state.drawerBoxId = boxId;
    renderDrawerTabs();
    const { sort_by, sort_order } = state.preferences;

    if (state.tempBox && boxId === state.tempBox.id) {
      const effSort = (state.externalSession && state.tempBoxSort)
        ? state.tempBoxSort
        : { sort_by, sort_order, time_field: "mtime" };
      if (boxId === state.playingBoxId && effSort.sort_by === "random" && state.queue.length === (state.tempBox.videos || []).length) {
        state.drawerVideos = state.queue.slice();
      } else {
        state.drawerVideos = sortVideoList(
          state.tempBox.videos || [],
          effSort.sort_by,
          effSort.sort_order,
          effSort.time_field || "mtime"
        );
      }
      el.drawerBoxMeta.textContent = `📂 ${state.tempBox.name}（临时文件夹）· ${state.drawerVideos.length} 个视频`;
      renderDrawerVideos();
      return;
    }

    try {
      const data = await _getBoxDataCached(boxId, false);
      // If viewing the currently playing box in random mode, preserve the active queue order so "播放中" matches cleanly
      if (boxId === state.playingBoxId && sort_by === "random" && state.queue.length === (data.videos || []).length) {
        state.drawerVideos = state.queue.slice();
      } else {
        state.drawerVideos = sortVideoList(data.videos || [], sort_by, sort_order);
      }
      el.drawerBoxMeta.textContent = `${data.box.name} · ${data.video_count} 个视频`;
      renderDrawerVideos();
    } catch (err) {
      toast(err.message);
    }
  }

  let drawerRenderCount = 0;
  let drawerObserver = null;

  function _createDrawerCardElement(v, idx, playingId) {
    const card = document.createElement("div");
    const isPlaying = v.id === playingId;
    card.className = `drawer-card ${isPlaying ? "playing" : ""}`;
    card.dataset.videoId = v.id;

    const media = document.createElement("div");
    media.className = "drawer-card-media";

    const img = document.createElement("img");
    img.src = getThumbUrl(v);
    img.loading = "lazy";
    img.alt = v.name;

    const overlay = document.createElement("div");
    overlay.className = "drawer-card-overlay";

    const title = document.createElement("div");
    title.className = "drawer-card-title";
    title.textContent = v.name;
    title.title = v.filename;

    const dur = document.createElement("div");
    dur.className = "drawer-card-dur";
    dur.textContent = `${v.ext} · ${v.duration ? formatDuration(v.duration) : formatBytes(v.size)}`;

    overlay.append(title, dur);
    media.append(img, overlay);

    if (isPlaying) {
      const ind = document.createElement("div");
      ind.className = "playing-indicator";
      ind.innerHTML = `<div class="eq-bars"><span></span><span></span><span></span></div><span>播放中</span>`;
      media.appendChild(ind);
    }

    card.appendChild(media);
    const playFromDrawer = () => {
      state.randomFeedMode = false;
      state.randomHistory = [];
      state.randomHistoryPos = -1;
      state.playingBoxId = state.drawerBoxId;
      state.queue = state.drawerVideos.slice();
      playIndex(idx);
    };
    card.onclick = playFromDrawer;
    card.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openVideoContextMenu(v, playFromDrawer, e.clientX, e.clientY);
    });
    return card;
  }

  function _appendDrawerBatch(targetEnd) {
    const total = state.drawerVideos.length;
    if (drawerRenderCount >= total) return;
    const end = Math.min(total, targetEnd);
    const playingId = state.currentVideo ? state.currentVideo.id : null;
    const sentinel = el.drawerVideoGrid.querySelector(".drawer-sentinel");
    const frag = document.createDocumentFragment();
    for (let i = drawerRenderCount; i < end; i++) {
      frag.appendChild(_createDrawerCardElement(state.drawerVideos[i], i, playingId));
    }
    drawerRenderCount = end;
    if (sentinel) {
      el.drawerVideoGrid.insertBefore(frag, sentinel);
      if (drawerRenderCount >= total) {
        sentinel.remove();
        if (drawerObserver) {
          drawerObserver.disconnect();
          drawerObserver = null;
        }
      }
    } else {
      el.drawerVideoGrid.appendChild(frag);
    }
  }

  function renderDrawerVideos() {
    if (drawerObserver) {
      drawerObserver.disconnect();
      drawerObserver = null;
    }
    el.drawerVideoGrid.innerHTML = "";
    drawerRenderCount = 0;

    const total = state.drawerVideos.length;
    if (!total) return;

    const playingId = state.currentVideo ? state.currentVideo.id : null;
    const playingIdx = playingId ? state.drawerVideos.findIndex((v) => v.id === playingId) : -1;
    const initialCount = Math.max(90, playingIdx >= 0 ? playingIdx + 30 : 90);
    _appendDrawerBatch(initialCount);

    if (drawerRenderCount < total) {
      const sentinel = document.createElement("div");
      sentinel.className = "drawer-sentinel";
      sentinel.style.gridColumn = "1 / -1";
      sentinel.style.height = "24px";
      el.drawerVideoGrid.appendChild(sentinel);

      drawerObserver = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            _appendDrawerBatch(drawerRenderCount + 90);
          }
        },
        { root: el.drawerVideoGrid, rootMargin: "320px" }
      );
      drawerObserver.observe(sentinel);
    }
    scrollToPlayingInDrawer();
  }

  function highlightPlayingInDrawer() {
    const playingId = state.currentVideo ? state.currentVideo.id : null;
    if (playingId) {
      const idx = state.drawerVideos.findIndex((v) => v.id === playingId);
      if (idx >= drawerRenderCount) {
        _appendDrawerBatch(idx + 30);
      }
    }
    el.drawerVideoGrid.querySelectorAll(".drawer-card").forEach((card) => {
      const isPlaying = card.dataset.videoId === playingId;
      card.classList.toggle("playing", isPlaying);
      const media = card.querySelector(".drawer-card-media") || card;
      const existing = media.querySelector(".playing-indicator");
      if (isPlaying && !existing) {
        const ind = document.createElement("div");
        ind.className = "playing-indicator";
        ind.innerHTML = `<div class="eq-bars"><span></span><span></span><span></span></div><span>播放中</span>`;
        media.appendChild(ind);
      } else if (!isPlaying && existing) {
        existing.remove();
      }
    });
    scrollToPlayingInDrawer();
  }

  function scrollToPlayingInDrawer() {
    const active = el.drawerVideoGrid.querySelector(".drawer-card.playing");
    if (active) {
      active.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  // Horizontal wheel scroll on drawer box tabs
  el.drawerBoxTabs.addEventListener("wheel", (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      el.drawerBoxTabs.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  $("drawer-tabs-left").onclick = () => { el.drawerBoxTabs.scrollBy({ left: -160, behavior: "smooth" }); };
  $("drawer-tabs-right").onclick = () => { el.drawerBoxTabs.scrollBy({ left: 160, behavior: "smooth" }); };
  $("btn-drawer-locate").onclick = () => {
    if (state.playingBoxId && state.drawerBoxId !== state.playingBoxId) {
      loadDrawerBox(state.playingBoxId);
    } else {
      scrollToPlayingInDrawer();
    }
  };
  $("btn-drawer-close").onclick = () => toggleDrawer(false);

  // ========================================================
  // Add / Batch Add / Rename / Delete Storage Boxes
  // ========================================================
  function openModal(id) {
    $(id).classList.remove("hidden");
  }
  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  document.querySelectorAll("[data-close]").forEach((btn) => {
    btn.onclick = () => closeModal(btn.dataset.close);
  });

  async function pickFolder() {
    const res = await api("/api/dialog/pick-folder", { method: "POST" });
    return res.cancelled ? null : res.path;
  }

  function openAddBoxModal() {
    $("input-add-path").value = "";
    $("input-add-name").value = "";
    $("input-add-recursive").checked = Boolean(state.preferences.add_include_subfolders ?? true);
    openModal("modal-add-box");
  }

  $("btn-browse-single").onclick = async () => {
    try {
      const path = await pickFolder();
      if (path) {
        $("input-add-path").value = path;
        if (!$("input-add-name").value.trim()) {
          const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
          $("input-add-name").value = parts[parts.length - 1] || "";
        }
      }
    } catch (err) {
      toast(err.message);
    }
  };

  $("btn-confirm-add-box").onclick = async () => {
    const path = $("input-add-path").value.trim();
    const name = $("input-add-name").value.trim();
    const include_subfolders = $("input-add-recursive").checked;
    if (!path) {
      toast("请选择或输入文件夹路径");
      return;
    }
    try {
      savePreference({ add_include_subfolders: include_subfolders });
      const res = await api("/api/boxes", {
        method: "POST",
        body: JSON.stringify({ path, name, include_subfolders }),
      });
      closeModal("modal-add-box");
      await loadInitialState();
      toast(`已添加收纳箱: ${res.box.name}`);
      openBoxGrid(res.box.id);
    } catch (err) {
      toast(err.message);
    }
  };

  // Batch Add Modal
  function openBatchAddModal() {
    $("input-batch-path").value = "";
    $("batch-preview-section").classList.add("hidden");
    $("batch-list").innerHTML = "";
    $("btn-confirm-batch-add").disabled = true;
    state.batchCandidates = [];
    openModal("modal-batch-add");
  }

  $("btn-browse-batch").onclick = async () => {
    try {
      const path = await pickFolder();
      if (path) {
        $("input-batch-path").value = path;
        await scanBatchParent(path);
      }
    } catch (err) {
      toast(err.message);
    }
  };

  $("btn-scan-batch").onclick = async () => {
    const path = $("input-batch-path").value.trim();
    if (!path) {
      toast("请先选择或输入父文件夹路径");
      return;
    }
    await scanBatchParent(path);
  };

  async function scanBatchParent(parentPath) {
    try {
      const res = await api("/api/boxes/batch-preview", {
        method: "POST",
        body: JSON.stringify({ path: parentPath }),
      });
      state.batchCandidates = (res.subfolders || []).map((f) => ({
        ...f,
        selected: f.video_count > 0 && !f.already_exists,
      }));
      renderBatchList();
    } catch (err) {
      toast(err.message);
    }
  }

  function renderBatchList() {
    const listEl = $("batch-list");
    listEl.innerHTML = "";
    $("batch-preview-section").classList.remove("hidden");

    const total = state.batchCandidates.length;
    const withVideos = state.batchCandidates.filter((f) => f.video_count > 0).length;
    $("batch-summary-text").textContent = `共发现 ${total} 个子文件夹（其中 ${withVideos} 个包含视频）`;

    if (total === 0) {
      listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted)">该目录下没有子文件夹</div>`;
      $("btn-confirm-batch-add").disabled = true;
      return;
    }

    state.batchCandidates.forEach((item, idx) => {
      const row = document.createElement("label");
      row.className = `batch-item ${item.already_exists ? "disabled" : ""}`;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = item.selected;
      cb.disabled = item.already_exists;
      cb.onchange = () => {
        state.batchCandidates[idx].selected = cb.checked;
        updateBatchSubmitButton();
      };

      const info = document.createElement("div");
      info.className = "batch-item-info";
      info.innerHTML = `
        <div class="batch-item-name">📁 ${escapeHtml(item.name)}</div>
        <div class="batch-item-meta">${item.video_count} 个视频 · ${formatBytes(item.total_size)}</div>
      `;

      const tag = document.createElement("span");
      tag.className = `batch-tag ${item.already_exists ? "exists" : ""}`;
      tag.textContent = item.already_exists ? "已添加" : (item.video_count > 0 ? "可导入" : "无视频");

      row.append(cb, info, tag);
      listEl.appendChild(row);
    });
    updateBatchSubmitButton();
  }

  function updateBatchSubmitButton() {
    const count = state.batchCandidates.filter((f) => f.selected && !f.already_exists).length;
    const btn = $("btn-confirm-batch-add");
    btn.disabled = count === 0;
    btn.textContent = count > 0 ? `批量导入 (${count} 个收纳箱)` : "批量导入收纳箱";
  }

  $("btn-batch-select-nonempty").onclick = () => {
    state.batchCandidates.forEach((f) => { if (!f.already_exists) f.selected = f.video_count > 0; });
    renderBatchList();
  };
  $("btn-batch-select-all").onclick = () => {
    state.batchCandidates.forEach((f) => { if (!f.already_exists) f.selected = true; });
    renderBatchList();
  };
  $("btn-batch-select-none").onclick = () => {
    state.batchCandidates.forEach((f) => { f.selected = false; });
    renderBatchList();
  };

  $("btn-confirm-batch-add").onclick = async () => {
    const selected = state.batchCandidates
      .filter((f) => f.selected && !f.already_exists)
      .map((f) => ({ path: f.path, name: f.name }));
    if (!selected.length) return;
    try {
      const res = await api("/api/boxes/batch", {
        method: "POST",
        body: JSON.stringify({ folders: selected, include_subfolders: true }),
      });
      closeModal("modal-batch-add");
      await loadInitialState();
      toast(`成功批量添加 ${res.count} 个收纳箱`);
    } catch (err) {
      toast(err.message);
    }
  };

  function openRenameModal(box) {
    state.renameBoxId = box.id;
    $("input-rename-box").value = box.name;
    openModal("modal-rename-box");
    setTimeout(() => $("input-rename-box").focus(), 40);
  }

  $("btn-confirm-rename").onclick = async () => {
    const name = $("input-rename-box").value.trim();
    if (!name || !state.renameBoxId) return;
    try {
      await api(`/api/boxes/${state.renameBoxId}`, {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
      closeModal("modal-rename-box");
      await loadInitialState();
      toast("重命名成功");
    } catch (err) {
      toast(err.message);
    }
  };

  async function deleteBox(box) {
    if (!confirm(`确定从收纳箱列表中移除“${box.name}”吗？\n（仅移除列表记录，不会删除本地视频文件）`)) {
      return;
    }
    try {
      await api(`/api/boxes/${box.id}`, { method: "DELETE" });
      if (state.currentBoxId === box.id) {
        state.currentBoxId = null;
        showView("overview");
      }
      await loadInitialState();
      toast(`已移除收纳箱: ${box.name}`);
    } catch (err) {
      toast(err.message);
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ========================================================
  // Event Bindings & Shortcuts
  // ========================================================
  el.navOverview.onclick = () => showView("overview");
  el.navFavorites.onclick = () => openFavoritesView();
  if (el.navRecent) el.navRecent.onclick = () => openRecentView();
  $("btn-favorites-back").onclick = () => showView("overview");
  if ($("btn-recent-back")) $("btn-recent-back").onclick = () => showView("overview");
  if ($("btn-recent-clear")) {
    $("btn-recent-clear").onclick = async () => {
      await api("/api/recent", { method: "DELETE" });
      state.recentVideos = [];
      renderSidebar();
      await fetchAndRenderRecent();
      toast("已清空最近播放记录");
    };
  }
  if ($("btn-recent-play-all")) {
    $("btn-recent-play-all").onclick = () => {
      if (!state.recentVideos.length) {
        toast("暂无最近播放视频");
        return;
      }
      openPlayer(null, state.recentVideos, 0);
    };
  }
  if (el.btnResumeRestart) {
    el.btnResumeRestart.onclick = (e) => {
      e.stopPropagation();
      seekPlayerTo(0, true);
      hideResumePill();
      toast("已重头开始播放");
    };
  }
  el.navRandomFeed.onclick = () => startRandomFeed();
  el.navRandomFeed.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openRandomPoolModal();
  });
  $("btn-manage-random-pool").onclick = (e) => {
    e.stopPropagation();
    openRandomPoolModal();
  };
  el.navGlobalSearch.onclick = () => {
    openGlobalSearchView();
    setTimeout(() => el.globalSearchInput.focus(), 40);
  };
  $("btn-search-back").onclick = () => showView("overview");
  $("btn-back-overview").onclick = () => showView("overview");
  $("btn-refresh-all").onclick = () => loadInitialState(true).then(() => toast("已重新扫描所有收纳箱"));

  const refreshCtxMenu = $("refresh-context-menu");

  function openRefreshContextMenu(clientX, clientY) {
    closeBoxContextMenu();
    closeVideoContextMenu();
    refreshCtxMenu.classList.remove("hidden");
    const rect = refreshCtxMenu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(clientY, window.innerHeight - rect.height - 8);
    refreshCtxMenu.style.left = `${Math.max(8, x)}px`;
    refreshCtxMenu.style.top = `${Math.max(8, y)}px`;
  }

  function closeRefreshContextMenu() {
    if (refreshCtxMenu) refreshCtxMenu.classList.add("hidden");
  }

  async function runDeepRefresh() {
    toast("正在深度扫描父目录与根目录寻找新文件夹...");
    try {
      const res = await api("/api/boxes/deep-refresh", {
        method: "POST",
        body: JSON.stringify({ min_videos: 1 }),
      });
      state.boxCache = {};
      state.thumbBust = Date.now();
      await loadInitialState(false);
      if (state.activeView === "box-grid" && state.currentBoxId) {
        await fetchAndRenderBoxGrid(state.currentBoxId, false);
      } else if (state.activeView === "global-search" && state.globalQuery.trim()) {
        await performGlobalSearch(state.globalQuery);
      }
      if (res.added_count > 0) {
        const names = (res.added_boxes || []).slice(0, 4).map((b) => b.name).join("、");
        const suffix = res.added_count > 4 ? ` 等 ${res.added_count} 个` : "";
        toast(`深度刷新完成！已自动新增 ${res.added_count} 个收纳箱（${res.total_new_videos} 个视频）：${names}${suffix}`);
      } else {
        toast("深度刷新完成，暂未发现包含视频的新增文件夹");
      }
    } catch (err) {
      toast(`深度刷新失败: ${err.message}`);
    }
  }

  [$("btn-refresh-all"), $("nav-boxes-header")].forEach((node) => {
    if (!node) return;
    node.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openRefreshContextMenu(e.clientX, e.clientY);
    });
  });

  if (refreshCtxMenu) {
    refreshCtxMenu.querySelectorAll(".ctx-item").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const action = btn.dataset.raction;
        closeRefreshContextMenu();
        if (action === "normal") {
          loadInitialState(true).then(() => toast("已重新扫描所有收纳箱"));
        } else if (action === "deep") {
          runDeepRefresh();
        }
      };
    });
  }

  // Cover Mode toggles (remembered across app restarts)
  el.toggleCoverMode.addEventListener("change", (e) => {
    toggleCoverMode(Boolean(e.target.checked));
  });
  document.querySelectorAll(".cover-mode-btn").forEach((btn) => {
    btn.onclick = () => toggleCoverMode();
  });
  document.querySelectorAll(".hover-sound-btn").forEach((btn) => {
    btn.onclick = () => toggleHoverSound();
  });

  // Global search bindings
  let globalSearchDebounce = null;
  function triggerGlobalSearchInput(val, immediate = false) {
    el.sidebarGlobalSearch.value = val;
    el.overviewGlobalSearch.value = val;
    el.globalSearchInput.value = val;
    if (globalSearchDebounce) clearTimeout(globalSearchDebounce);
    if (immediate) {
      openGlobalSearchView(val);
    } else {
      globalSearchDebounce = setTimeout(() => {
        if (state.activeView !== "global-search") {
          showView("global-search");
        }
        performGlobalSearch(val);
      }, 240);
    }
  }

  el.sidebarGlobalSearch.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      triggerGlobalSearchInput(el.sidebarGlobalSearch.value, true);
    }
  });
  el.sidebarGlobalSearch.addEventListener("input", (e) => {
    el.sidebarGlobalSearchClear.classList.toggle("hidden", !e.target.value);
  });
  el.sidebarGlobalSearchClear.onclick = () => {
    triggerGlobalSearchInput("", true);
  };

  el.overviewGlobalSearch.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      triggerGlobalSearchInput(el.overviewGlobalSearch.value, true);
    }
  });

  el.globalSearchInput.addEventListener("input", (e) => {
    triggerGlobalSearchInput(e.target.value, false);
  });
  el.globalSearchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      triggerGlobalSearchInput(el.globalSearchInput.value, true);
    }
  });
  el.globalSearchClear.onclick = () => {
    triggerGlobalSearchInput("", true);
    el.globalSearchInput.focus();
  };

  $("btn-global-play-all").onclick = () => {
    if (!state.globalSearchSorted.length) {
      toast("当前没有可播放的搜索结果");
      return;
    }
    const first = state.globalSearchSorted[0];
    openPlayer(first.box_id, state.globalSearchSorted, 0);
  };

  $("btn-add-box").onclick = openAddBoxModal;
  $("btn-overview-add").onclick = openAddBoxModal;
  $("btn-empty-add").onclick = openAddBoxModal;

  $("btn-batch-add").onclick = openBatchAddModal;
  $("btn-overview-batch").onclick = openBatchAddModal;
  $("btn-empty-batch").onclick = openBatchAddModal;

  $("btn-grid-refresh").onclick = () => {
    if (state.currentBoxId) {
      fetchAndRenderBoxGrid(state.currentBoxId, true).then(() => toast("已重新扫描文件夹"));
    }
  };

  $("btn-grid-play-all").onclick = () => {
    if (!state.gridVideosSorted.length) {
      toast("当前列表没有可播放的视频");
      return;
    }
    openPlayer(state.currentBoxId, state.gridVideosSorted, 0);
  };

  el.gridSearchInput.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    el.gridSearchClear.classList.toggle("hidden", !state.searchQuery);
    applyGridSortAndFilter();
  });
  el.gridSearchClear.onclick = () => {
    state.searchQuery = "";
    el.gridSearchInput.value = "";
    el.gridSearchClear.classList.add("hidden");
    applyGridSortAndFilter();
  };

  function bindSortPillGroup(groupEl, onChanged) {
    if (!groupEl) return;
    groupEl.querySelectorAll(".sort-pill").forEach((pill) => {
      pill.onclick = () => {
        const target = pill.dataset.sort;
        let order = state.preferences.sort_order;
        if (target === "random") {
          order = "asc";
        } else if (state.preferences.sort_by === target) {
          order = order === "asc" ? "desc" : "asc";
        } else {
          order = target === "name" ? "asc" : "desc";
        }
        savePreference({ sort_by: target, sort_order: order });
        onChanged();
      };
    });
  }

  bindSortPillGroup(el.gridSortGroup, applyGridSortAndFilter);
  bindSortPillGroup(el.globalSortGroup, renderGlobalSearchGrid);
  bindSortPillGroup(el.favoritesSortGroup, renderFavoritesGrid);

  el.favoritesSearchInput.addEventListener("input", (e) => {
    state.favoritesSearch = e.target.value;
    el.favoritesSearchClear.classList.toggle("hidden", !state.favoritesSearch);
    renderFavoritesGrid();
  });
  el.favoritesSearchClear.onclick = () => {
    state.favoritesSearch = "";
    el.favoritesSearchInput.value = "";
    el.favoritesSearchClear.classList.add("hidden");
    renderFavoritesGrid();
  };
  $("btn-favorites-play-all").onclick = () => {
    if (!state.favoritesSorted.length) {
      toast("当前收藏夹没有可播放的视频");
      return;
    }
    const first = state.favoritesSorted[0];
    openPlayer(first ? first.box_id : null, state.favoritesSorted, 0);
  };

  // Player controls
  $("btn-player-exit").onclick = closePlayer;
  el.videoContainer.onclick = (e) => {
    if (e.target === el.videoContainer || e.target === el.mainVideo) {
      togglePlayPause();
    }
  };
  el.videoContainer.ondblclick = () => toggleFullscreen();

  el.btnPlayPause.onclick = togglePlayPause;
  $("btn-ctrl-next").onclick = () => stepVideo(1);
  $("btn-side-prev").onclick = () => stepVideo(-1);
  $("btn-side-next").onclick = () => stepVideo(1);

  el.btnSideLike.onclick = (e) => {
    e.stopPropagation();
    if (state.currentVideo) likeVideo(state.currentVideo, 1);
  };
  el.btnSideLike.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (state.currentVideo) likeVideo(state.currentVideo, -1);
  });
  el.btnSideFav.onclick = (e) => {
    e.stopPropagation();
    if (state.currentVideo) toggleFavoriteVideo(state.currentVideo);
  };
  el.btnSideComment.onclick = (e) => {
    e.stopPropagation();
    toggleDrawer(undefined, "comments");
  };

  el.tabDrawerBoxes.onclick = () => switchDrawerMode("boxes");
  el.tabDrawerComments.onclick = () => switchDrawerMode("comments");

  el.btnCommentAvatar.onclick = async () => {
    const idx = AVATAR_POOL.indexOf(state.userProfile.avatar);
    const nextAvatar = AVATAR_POOL[(idx + 1) % AVATAR_POOL.length];
    state.userProfile.avatar = nextAvatar;
    applyUserProfileUI();
    try {
      await api("/api/user-profile", {
        method: "PATCH",
        body: JSON.stringify({ avatar: nextAvatar }),
      });
    } catch (_) {}
  };
  el.inputCommentAuthor.addEventListener("change", async (e) => {
    const name = e.target.value.trim() || "我";
    state.userProfile.name = name;
    applyUserProfileUI();
    try {
      await api("/api/user-profile", {
        method: "PATCH",
        body: JSON.stringify({ name }),
      });
    } catch (_) {}
  });
  el.btnSendComment.onclick = sendVideoComment;
  el.inputCommentContent.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendVideoComment();
    }
  });

  $("btn-player-top-drawer").onclick = () => toggleDrawer(undefined, "boxes");
  el.btnCtrlDrawer.onclick = () => toggleDrawer(undefined, "boxes");

  $("btn-side-reveal").onclick = () => {
    if (state.currentVideo) {
      api(`/api/video/${state.currentVideo.id}/reveal`, { method: "POST" }).catch((err) => toast(err.message));
    }
  };

  el.btnCtrlMode.onclick = () => {
    const order = ["sequence", "loop", "pause"];
    const next = order[(order.indexOf(state.preferences.play_mode) + 1) % order.length];
    savePreference({ play_mode: next });
  };

  const DENOISE_META = {
    off: { label: "🎙 原声", toast: "已关闭降噪（原声直出）" },
    mild: { label: "🌬 温和降噪", toast: "已开启温和降底噪（保留背景音与音乐）" },
    ai: { label: "✨ AI 降噪", toast: "已开启强力 AI 人声提取（RNNoise）" },
  };

  let _webAudioFilter = null;
  function _syncWebAudioDenoise(mode) {
    if (state.nativeMpvActive) return;
    if (mode === "off" && !_webAudioFilter) return;
    try {
      if (!_webAudioFilter && el.mainVideo) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        const src = ctx.createMediaElementSource(el.mainVideo);
        const hp = ctx.createBiquadFilter();
        hp.type = "highpass";
        hp.frequency.value = 10;
        src.connect(hp);
        hp.connect(ctx.destination);
        _webAudioFilter = { ctx, hp };
      }
      if (_webAudioFilter) {
        if (_webAudioFilter.ctx.state === "suspended") {
          _webAudioFilter.ctx.resume().catch(() => {});
        }
        _webAudioFilter.hp.frequency.value = mode === "ai" ? 130 : (mode === "mild" ? 85 : 10);
      }
    } catch (_) {}
  }

  function syncDenoiseUI(mode) {
    const m = DENOISE_META[mode] ? mode : "off";
    if (el.btnCtrlDenoise) {
      el.btnCtrlDenoise.textContent = DENOISE_META[m].label;
      el.btnCtrlDenoise.classList.toggle("active", m !== "off");
    }
    document.querySelectorAll(".denoise-opt-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.denoise === m);
    });
    if ($("set-denoise-mode")) {
      $("set-denoise-mode").value = m;
    }
    _syncWebAudioDenoise(m);
    syncToolboxBadge();
  }

  function applyDenoiseLive(mode) {
    const m = DENOISE_META[mode] ? mode : "off";
    syncDenoiseUI(m);
    if (state.playerOpen && state.nativeMpvActive) {
      mpvControl("denoise", { mode: m });
    }
  }

  function setDenoiseMode(mode) {
    const m = DENOISE_META[mode] ? mode : "off";
    savePreference({ denoise_mode: m });
    applyDenoiseLive(m);
    toast(DENOISE_META[m].toast);
  }

  function updateAbLoopUI() {
    if (!el.btnCtrlAb) return;
    const { a, b } = state.abLoop;
    if (a !== null && b !== null) {
      el.btnCtrlAb.textContent = `🔁 ${formatDuration(a)}-${formatDuration(b)}`;
      el.btnCtrlAb.classList.add("active");
    } else if (a !== null) {
      el.btnCtrlAb.textContent = `🔁 A:${formatDuration(a)} → ?`;
      el.btnCtrlAb.classList.add("active");
    } else {
      el.btnCtrlAb.textContent = "🔁 A-B";
      el.btnCtrlAb.classList.remove("active");
    }
    syncToolboxBadge();
  }

  function resetAbLoop(syncMpv = true) {
    state.abLoop = { a: null, b: null };
    updateAbLoopUI();
    if (syncMpv && state.nativeMpvActive) {
      mpvControl("ab_loop", { a: null, b: null });
    }
  }

  if (el.btnCtrlAb) {
    el.btnCtrlAb.onclick = () => {
      const cur = getPlayerTime();
      if (state.abLoop.a === null) {
        state.abLoop.a = cur;
        state.abLoop.b = null;
        if (state.nativeMpvActive) mpvControl("ab_loop", { a: cur, b: null });
        updateAbLoopUI();
        toast(`已设起点 A (${formatDuration(cur)})，再点一次设终点 B`);
      } else if (state.abLoop.b === null) {
        let a = state.abLoop.a;
        let b = cur;
        if (Math.abs(b - a) < 0.4) {
          toast("起点 A 与终点 B 间隔过短，请多播放片刻后再点");
          return;
        }
        if (b < a) {
          [a, b] = [b, a];
        }
        state.abLoop = { a, b };
        if (state.nativeMpvActive) mpvControl("ab_loop", { a, b });
        seekPlayerTo(a, true);
        updateAbLoopUI();
        toast(`已开启 A-B 循环 (${formatDuration(a)} → ${formatDuration(b)})`);
      } else {
        resetAbLoop(true);
        toast("已取消 A-B 片段循环");
      }
    };
  }

  async function refreshTracksPopover() {
    if (!el.tracksAudioList || !el.tracksSubList) return;
    if (el.subScaleSlider) el.subScaleSlider.value = String(state.preferences.sub_scale || 1.0);
    if (el.subScaleLabel) el.subScaleLabel.textContent = `${Number(state.preferences.sub_scale || 1.0).toFixed(2).replace(/\.00$/, ".0")}x`;
    if (el.subPosSlider) el.subPosSlider.value = String(state.preferences.sub_pos ?? 100);
    if (el.subPosLabel) el.subPosLabel.textContent = `${Math.round(Number(state.preferences.sub_pos ?? 100))}%`;

    if (!state.nativeMpvActive) {
      el.tracksAudioList.innerHTML = `<div class="settings-desc">音轨/内嵌字幕切换仅在桌面硬解内核 (libmpv) 下支持</div>`;
      el.tracksSubList.innerHTML = "";
      return;
    }
    try {
      const info = await api(`/api/mpv/tracks?win_id=${encodeURIComponent(VB_WIN_ID)}`);
      const audios = info.audio || [];
      el.tracksAudioList.innerHTML = audios.length ? "" : `<div class="settings-desc">无可用音轨</div>`;
      audios.forEach((tr) => {
        const b = document.createElement("button");
        b.className = `track-item-btn ${tr.selected ? "active" : ""}`;
        const label = tr.title || (tr.lang ? `音轨 #${tr.id} (${tr.lang})` : `音轨 #${tr.id}`);
        b.textContent = `${tr.selected ? "🔊 " : ""}${label}${tr.codec ? " · " + tr.codec : ""}`;
        b.onclick = async () => {
          await mpvControl("set_audio_track", { aid: tr.id });
          refreshTracksPopover();
          toast(`已切换至${label}`);
        };
        el.tracksAudioList.appendChild(b);
      });

      const subs = info.sub || [];
      el.tracksSubList.innerHTML = "";
      const offBtn = document.createElement("button");
      const noneSelected = !info.sid || info.sid === "no";
      offBtn.className = `track-item-btn ${noneSelected ? "active" : ""}`;
      offBtn.textContent = "🚫 关闭字幕";
      offBtn.onclick = async () => {
        await mpvControl("set_sub_track", { sid: "no" });
        refreshTracksPopover();
        toast("已关闭字幕");
      };
      el.tracksSubList.appendChild(offBtn);

      subs.forEach((tr) => {
        const b = document.createElement("button");
        b.className = `track-item-btn ${tr.selected ? "active" : ""}`;
        const tag = tr.external ? "[外挂] " : "";
        const label = tr.title || (tr.lang ? `字幕 #${tr.id} (${tr.lang})` : `字幕 #${tr.id}`);
        b.textContent = `${tag}${label}`;
        b.onclick = async () => {
          await mpvControl("set_sub_track", { sid: tr.id });
          refreshTracksPopover();
          toast(`已开启字幕: ${label}`);
        };
        el.tracksSubList.appendChild(b);
      });
    } catch (_) {}
  }

  function hideAllPopovers() {
    if (el.popoverToolbox) el.popoverToolbox.classList.add("hidden");
    el.popoverSpeed.classList.add("hidden");
    el.popoverSort.classList.add("hidden");
    el.popoverRotate.classList.add("hidden");
    el.popoverFit.classList.add("hidden");
    if (el.popoverDenoise) el.popoverDenoise.classList.add("hidden");
    if (el.popoverTracks) el.popoverTracks.classList.add("hidden");
  }

  function togglePopover(pop) {
    const willShow = pop.classList.contains("hidden");
    hideAllPopovers();
    if (willShow) pop.classList.remove("hidden");
  }

  if (el.btnCtrlToolbox && el.popoverToolbox) {
    el.btnCtrlToolbox.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverToolbox); };
  }
  document.querySelectorAll("[data-back-toolbox]").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      if (el.popoverToolbox) togglePopover(el.popoverToolbox);
    };
  });
  el.btnCtrlSpeed.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverSpeed); };
  el.btnCtrlSort.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverSort); };
  el.btnCtrlRotate.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverRotate); };
  el.btnCtrlFit.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverFit); };
  if (el.btnCtrlDenoise && el.popoverDenoise) {
    el.btnCtrlDenoise.onclick = (e) => { e.stopPropagation(); togglePopover(el.popoverDenoise); };
  }
  if (el.btnCtrlTracks && el.popoverTracks) {
    el.btnCtrlTracks.onclick = (e) => {
      e.stopPropagation();
      togglePopover(el.popoverTracks);
      if (!el.popoverTracks.classList.contains("hidden")) {
        refreshTracksPopover();
      }
    };
  }
  document.querySelectorAll(".denoise-opt-btn").forEach((btn) => {
    btn.onclick = () => {
      setDenoiseMode(btn.dataset.denoise || "off");
      hideAllPopovers();
    };
  });

  // Popover-fit tabs (Aspect vs Color) & Color sliders & Subtitle sliders
  document.querySelectorAll("[data-fit-tab]").forEach((tabBtn) => {
    tabBtn.onclick = () => {
      const targetTab = tabBtn.dataset.fitTab;
      document.querySelectorAll("[data-fit-tab]").forEach((b) => b.classList.toggle("active", b === tabBtn));
      if ($("fit-pane-aspect")) $("fit-pane-aspect").classList.toggle("hidden", targetTab !== "aspect");
      if ($("fit-pane-color")) $("fit-pane-color").classList.toggle("hidden", targetTab !== "color");
    };
  });

  [el.colorBrightness, el.colorContrast, el.colorSaturation].forEach((slider) => {
    if (!slider) return;
    slider.addEventListener("input", () => {
      setVideoColor(
        el.colorBrightness ? el.colorBrightness.value : 0,
        el.colorContrast ? el.colorContrast.value : 0,
        el.colorSaturation ? el.colorSaturation.value : 0,
        true
      );
    });
  });
  if ($("btn-reset-color")) {
    $("btn-reset-color").onclick = () => {
      setVideoColor(0, 0, 0, true);
      toast("已重置画面色彩参数");
    };
  }
  if (el.subScaleSlider) {
    el.subScaleSlider.addEventListener("input", (e) => {
      const sc = parseFloat(e.target.value) || 1.0;
      if (el.subScaleLabel) el.subScaleLabel.textContent = `${sc.toFixed(2).replace(/\.00$/, ".0")}x`;
      if (state.nativeMpvActive) mpvControl("sub_style", { scale: sc, pos: Number(state.preferences.sub_pos ?? 100) });
    });
    el.subScaleSlider.addEventListener("change", (e) => {
      savePreference({ sub_scale: parseFloat(e.target.value) || 1.0 });
    });
  }
  if (el.subPosSlider) {
    el.subPosSlider.addEventListener("input", (e) => {
      const pos = parseInt(e.target.value, 10) || 100;
      if (el.subPosLabel) el.subPosLabel.textContent = `${pos}%`;
      if (state.nativeMpvActive) mpvControl("sub_style", { scale: Number(state.preferences.sub_scale || 1.0), pos });
    });
    el.subPosSlider.addEventListener("change", (e) => {
      savePreference({ sub_pos: parseInt(e.target.value, 10) || 100 });
    });
  }

  // Rotation controls (remembered per video)
  $("btn-rotate-ccw").onclick = () => {
    setVideoRotation((state.currentRotation - 90 + 360) % 360);
  };
  $("btn-rotate-cw").onclick = () => {
    setVideoRotation((state.currentRotation + 90) % 360);
  };
  document.querySelectorAll(".rotate-opt-btn").forEach((btn) => {
    btn.onclick = () => {
      setVideoRotation(Number(btn.dataset.rot));
    };
  });

  // Fit mode & scale controls
  document.querySelectorAll(".fit-opt-btn").forEach((btn) => {
    btn.onclick = () => {
      savePreference({ fit_mode: btn.dataset.fit });
    };
  });
  el.videoScaleSlider.addEventListener("input", (e) => {
    const sc = parseFloat(e.target.value);
    state.preferences.video_scale = sc;
    el.scaleValueLabel.textContent = `${Math.round(sc * 100)}%`;
    updateVideoViewport();
  });
  el.videoScaleSlider.addEventListener("change", (e) => {
    savePreference({ video_scale: parseFloat(e.target.value) });
  });
  document.querySelectorAll(".scale-preset-btn[data-scale]").forEach((btn) => {
    btn.onclick = () => {
      savePreference({ video_scale: parseFloat(btn.dataset.scale) });
    };
  });
  $("btn-reset-viewport").onclick = () => {
    savePreference({ fit_mode: "contain", video_scale: 1.0 });
    setVideoStretch(1.0, 1.0, true);
    toast("已恢复智能自适应与原始比例 (100%)");
  };

  if (el.videoStretchX) {
    el.videoStretchX.addEventListener("input", (e) => {
      setVideoStretch(parseFloat(e.target.value), state.currentStretch.y, false);
    });
    el.videoStretchX.addEventListener("change", (e) => {
      setVideoStretch(parseFloat(e.target.value), state.currentStretch.y, true);
    });
  }
  if (el.videoStretchY) {
    el.videoStretchY.addEventListener("input", (e) => {
      setVideoStretch(state.currentStretch.x, parseFloat(e.target.value), false);
    });
    el.videoStretchY.addEventListener("change", (e) => {
      setVideoStretch(state.currentStretch.x, parseFloat(e.target.value), true);
    });
  }
  document.querySelectorAll(".stretch-preset-btn[data-aspect]").forEach((btn) => {
    btn.onclick = () => {
      const raw = btn.dataset.aspect;
      if (raw === "reset") {
        setVideoStretch(1.0, 1.0, true);
        toast("已恢复视频原始宽高比例 (1:1)");
        return;
      }
      const targetRatio = parseFloat(raw);
      let vw = (state.nativeMpvActive ? state.mpv.width : el.mainVideo.videoWidth) || (state.currentVideo && state.currentVideo.width) || 16;
      let vh = (state.nativeMpvActive ? state.mpv.height : el.mainVideo.videoHeight) || (state.currentVideo && state.currentVideo.height) || 9;
      if (vw <= 0 || vh <= 0) { vw = 16; vh = 9; }
      const natRatio = vw / vh;
      const k = Math.sqrt(targetRatio / natRatio);
      const sx = Math.max(0.4, Math.min(2.5, k));
      const sy = Math.max(0.4, Math.min(2.5, 1 / k));
      setVideoStretch(sx, sy, true);
      toast(`已调整画面比例为 ${btn.textContent}`);
    };
  });

  document.querySelectorAll(".sort-opt-btn").forEach((btn) => {
    btn.onclick = () => {
      changePlayerSort(btn.dataset.sort, btn.dataset.order, btn.dataset.sort === "random");
      el.popoverSort.classList.add("hidden");
    };
  });
  el.btnReshuffle.onclick = () => {
    changePlayerSort("random", "asc", true);
    toast("已重新随机洗牌");
  };

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".player-popover")) {
      hideAllPopovers();
    }
  });

  // Volume & Mute
  el.volumeSlider.addEventListener("input", (e) => {
    const vol = parseFloat(e.target.value);
    savePreference({ volume: vol, muted: vol === 0 });
  });
  const volCtrl = el.volumeSlider ? el.volumeSlider.closest(".volume-control") : null;
  if (volCtrl) {
    volCtrl.addEventListener("wheel", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cur = state.preferences.muted ? 0 : Number(state.preferences.volume ?? 0.9);
      const next = Math.round(Math.max(0, Math.min(1, cur + (e.deltaY < 0 ? 0.05 : -0.05))) * 100) / 100;
      savePreference({ volume: next, muted: next === 0 });
      toast(`音量 ${Math.round(next * 100)}%`);
    }, { passive: false });
  }
  el.btnMute.onclick = () => {
    const nextMuted = !state.preferences.muted;
    savePreference({ muted: nextMuted });
  };

  async function openMiniPlayer(video, opts = {}) {
    if (!video) return;
    try {
      const payload = {
        video_id: video.id,
        start_time: Number(opts.start_time || 0),
        rotation: opts.rotation !== undefined ? Number(opts.rotation) : Number(state.videoRotations[video.id] || 0),
        speed: Number(state.preferences.speed || 1.0),
        volume: Number(state.preferences.volume ?? 0.9),
        muted: Boolean(state.preferences.muted),
      };
      if (opts.target_w && opts.target_h) {
        payload.target_w = Math.round(opts.target_w);
        payload.target_h = Math.round(opts.target_h);
      }
      const res = await api("/api/mini-window", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (res.handled === "browser" && res.mini_url) {
        window.open(
          res.mini_url,
          `vb_mini_${res.win_id || Date.now()}`,
          `width=${res.width || 640},height=${res.height || 420},resizable=yes,scrollbars=no`
        );
      }
      toast(`已打开小窗播放：${video.name}（可同时播放多个视频）`);
    } catch (err) {
      toast(`打开小窗失败: ${err.message}`);
    }
  }

  $("btn-mini-window").onclick = (e) => {
    e.stopPropagation();
    if (!state.currentVideo) return;
    const rect = state.nativeMpvActive
      ? el.videoContainer.getBoundingClientRect()
      : el.mainVideo.getBoundingClientRect();
    const curTime = getPlayerTime();
    if (!isPlayerPaused()) {
      setPlayerPause();
    }
    openMiniPlayer(state.currentVideo, {
      start_time: curTime,
      rotation: state.currentRotation || 0,
      target_w: rect && rect.width > 40 ? rect.width : null,
      target_h: rect && rect.height > 40 ? rect.height : null,
    });
  };

  async function toggleFullscreen(mode = "toggle") {
    const action = typeof mode === "string" ? mode : "toggle";
    if (action === "exit") {
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch (_) {}
      }
      if (window.__VB_DESKTOP_FRAMELESS__ || state.nativeMpvActive || document.documentElement.classList.contains("is-fullscreen")) {
        const res = await api("/api/window/fullscreen", {
          method: "POST",
          body: JSON.stringify({ action: "exit", win_id: VB_WIN_ID }),
        }).catch(() => null);
        if (window.__vbSetWinChromeState) {
          const isMax = res && typeof res.is_maximized === "boolean"
            ? res.is_maximized
            : document.documentElement.classList.contains("is-maximized");
          const isFs = res && typeof res.is_fullscreen === "boolean" ? res.is_fullscreen : false;
          window.__vbSetWinChromeState(isMax, isFs);
        }
      }
      return;
    }
    if (state.nativeMpvActive) {
      const res = await api("/api/window/fullscreen", {
        method: "POST",
        body: JSON.stringify({ action, win_id: VB_WIN_ID }),
      }).catch(() => null);
      if (res && window.__vbSetWinChromeState && typeof res.is_fullscreen === "boolean") {
        window.__vbSetWinChromeState(res.is_maximized, res.is_fullscreen);
      }
      return;
    }
    try {
      if (!document.fullscreenElement) {
        if (action !== "exit") await el.playerOverlay.requestFullscreen();
      } else if (action !== "enter") {
        await document.exitFullscreen();
      }
    } catch (_) {
      const res = await api("/api/window/fullscreen", {
        method: "POST",
        body: JSON.stringify({ action, win_id: VB_WIN_ID }),
      }).catch(() => null);
      if (res && window.__vbSetWinChromeState && typeof res.is_fullscreen === "boolean") {
        window.__vbSetWinChromeState(res.is_maximized, res.is_fullscreen);
      }
    }
  }
  $("btn-fullscreen").onclick = () => toggleFullscreen("toggle");

  // Keyboard shortcuts (ArrowRight tap = +5s seek; ArrowRight long-press = 2x/3x speed boost)
  function cancelRightArrowBoost(restoreVideo = true) {
    if (rightHoldState.timer) {
      clearTimeout(rightHoldState.timer);
      rightHoldState.timer = null;
    }
    const wasLong = rightHoldState.longActive;
    const wasPaused = rightHoldState.wasPaused;
    rightHoldState.down = false;
    rightHoldState.longActive = false;
    rightHoldState.wasPaused = false;
    if (el.boostBadge) el.boostBadge.classList.add("hidden");
    if (wasLong && restoreVideo) {
      setPlayerSpeed(Number(state.preferences.speed) || 1.0);
      if (wasPaused && !isPlayerPaused()) {
        setPlayerPause();
      }
    }
  }

  document.querySelectorAll(".hold-speed-btn").forEach((btn) => {
    btn.onclick = () => {
      const val = Number(btn.dataset.holdSpeed) === 3 ? 3 : 2;
      savePreference({ long_press_speed: val });
      toast(`已设置长按右方向键为 ${val}x 倍速`);
    };
  });

  window.addEventListener("blur", () => cancelRightArrowBoost(true));

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state.playerOpen) closePlayer();
      openGlobalSearchView();
      setTimeout(() => el.globalSearchInput.focus(), 40);
      return;
    }

    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (!state.playerOpen) {
      if (e.key === "Escape" && (document.fullscreenElement || document.documentElement.classList.contains("is-fullscreen"))) {
        e.preventDefault();
        toggleFullscreen("exit");
      }
      return;
    }

    if (e.key === " " || e.code === "Space") {
      e.preventDefault();
      togglePlayPause();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      stepVideo(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      stepVideo(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      if (!rightHoldState.down) {
        rightHoldState.down = true;
        rightHoldState.longActive = false;
        rightHoldState.wasPaused = isPlayerPaused();
        rightHoldState.timer = setTimeout(() => {
          if (!rightHoldState.down || !state.playerOpen) return;
          rightHoldState.longActive = true;
          const boost = Number(state.preferences.long_press_speed) === 3 ? 3.0 : 2.0;
          if (isPlayerPaused()) {
            setPlayerPlay();
          }
          setPlayerSpeed(boost);
          if (el.boostBadge) {
            el.boostBadge.textContent = boost >= 3 ? "🚀 长按 → · 3x 倍速快进中" : "⚡ 长按 → · 2x 倍速快进中";
            el.boostBadge.classList.remove("hidden");
          }
        }, 220);
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      seekPlayerTo(Math.max(0, getPlayerTime() - 5), true);
    } else if (e.key === "b" || e.key === "B") {
      toggleDrawer();
    } else if (e.key === "c" || e.key === "C") {
      toggleDrawer(undefined, "comments");
    } else if (e.key === "r" || e.key === "R") {
      const nextRot = (state.currentRotation + 90) % 360;
      setVideoRotation(nextRot);
      toast(`已旋转至 ${nextRot}°`);
    } else if (e.key === "m" || e.key === "M") {
      el.btnMute.click();
    } else if (e.key === "f" || e.key === "F") {
      toggleFullscreen();
    } else if (e.key === "Escape") {
      if (!el.popoverSpeed.classList.contains("hidden") ||
          !el.popoverSort.classList.contains("hidden") ||
          !el.popoverRotate.classList.contains("hidden") ||
          !el.popoverFit.classList.contains("hidden") ||
          (el.popoverDenoise && !el.popoverDenoise.classList.contains("hidden")) ||
          (el.popoverTracks && !el.popoverTracks.classList.contains("hidden"))) {
        hideAllPopovers();
      } else if (document.fullscreenElement || document.documentElement.classList.contains("is-fullscreen")) {
        toggleFullscreen("exit");
      } else {
        closePlayer();
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === "ArrowRight" && rightHoldState.down) {
      e.preventDefault();
      const wasLong = rightHoldState.longActive;
      cancelRightArrowBoost(true);
      if (!wasLong && state.playerOpen) {
        seekPlayerTo(Math.min(getEffectiveDuration(), getPlayerTime() + 5), true);
      }
    }
  });

  // Context Menu for Storage Boxes (Right-click)
  let ctxTargetBox = null;
  const ctxMenu = $("box-context-menu");

  function openBoxContextMenu(box, clientX, clientY) {
    closeVideoContextMenu();
    closeRefreshContextMenu();
    ctxTargetBox = box;
    const pinBtn = ctxMenu.querySelector('[data-action="pin"]');
    if (pinBtn) {
      pinBtn.textContent = box.pinned ? "📍 取消置顶" : "📌 置顶收纳箱";
    }
    const rndBtn = ctxMenu.querySelector('[data-action="random-toggle"]');
    if (rndBtn) {
      const inRandom = box.include_in_random !== false;
      rndBtn.textContent = inRandom ? "🎲 移出随机刷" : "🎲 加入随机刷";
    }
    ctxMenu.classList.remove("hidden");
    const rect = ctxMenu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(clientY, window.innerHeight - rect.height - 8);
    ctxMenu.style.left = `${Math.max(8, x)}px`;
    ctxMenu.style.top = `${Math.max(8, y)}px`;
  }

  function closeBoxContextMenu() {
    ctxTargetBox = null;
    ctxMenu.classList.add("hidden");
  }

  ctxMenu.querySelectorAll(".ctx-item").forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const box = ctxTargetBox;
      const action = btn.dataset.action;
      closeBoxContextMenu();
      if (!box) return;

      if (action === "view") {
        await openBoxGrid(box.id);
      } else if (action === "pin") {
        await togglePinBox(box);
      } else if (action === "random-toggle") {
        await toggleBoxRandom(box);
      } else if (action === "play") {
        await openBoxAndPlay(box.id);
      } else if (action === "move-up") {
        await moveBoxStep(box.id, -1);
      } else if (action === "move-down") {
        await moveBoxStep(box.id, 1);
      } else if (action === "rename") {
        openRenameModal(box);
      } else if (action === "reveal") {
        api(`/api/boxes/${box.id}/reveal`, { method: "POST" }).catch((err) => toast(err.message));
      } else if (action === "delete") {
        await deleteBox(box);
      }
    };
  });

  // Random Feed Pool Management Modal
  let randomPoolDraft = new Set();

  function openRandomPoolModal() {
    randomPoolDraft = new Set(
      state.boxes.filter((b) => b.include_in_random !== false).map((b) => b.id)
    );
    renderRandomPoolList();
    openModal("modal-random-boxes");
  }

  function renderRandomPoolList() {
    const listEl = $("random-pool-list");
    listEl.innerHTML = "";
    $("random-pool-summary").textContent = `已选 ${randomPoolDraft.size} / ${state.boxes.length} 个收纳箱`;

    if (!state.boxes.length) {
      listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-muted)">暂无收纳箱</div>`;
      return;
    }

    state.boxes.forEach((box) => {
      const row = document.createElement("label");
      row.className = "batch-item";

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = randomPoolDraft.has(box.id);
      const tag = document.createElement("span");
      tag.className = `batch-tag ${cb.checked ? "exists" : ""}`;
      tag.textContent = cb.checked ? "参与随机" : "已排除";

      cb.onchange = () => {
        if (cb.checked) randomPoolDraft.add(box.id);
        else randomPoolDraft.delete(box.id);
        tag.className = `batch-tag ${cb.checked ? "exists" : ""}`;
        tag.textContent = cb.checked ? "参与随机" : "已排除";
        $("random-pool-summary").textContent = `已选 ${randomPoolDraft.size} / ${state.boxes.length} 个收纳箱`;
      };

      const info = document.createElement("div");
      info.className = "batch-item-info";
      info.innerHTML = `
        <div class="batch-item-name">${box.pinned ? "📌" : "📁"} ${escapeHtml(box.name)}</div>
        <div class="batch-item-meta">${box.video_count} 个视频 · ${formatBytes(box.total_size)}</div>
      `;

      row.append(cb, info, tag);
      listEl.appendChild(row);
    });
  }

  $("btn-random-select-all").onclick = () => {
    randomPoolDraft = new Set(state.boxes.map((b) => b.id));
    renderRandomPoolList();
  };
  $("btn-random-select-none").onclick = () => {
    randomPoolDraft.clear();
    renderRandomPoolList();
  };
  $("btn-confirm-random-pool").onclick = async () => {
    try {
      const includedIds = Array.from(randomPoolDraft);
      await api("/api/boxes/random-pool", {
        method: "PUT",
        body: JSON.stringify({ included_ids: includedIds }),
      });
      state.boxes.forEach((b) => {
        b.include_in_random = randomPoolDraft.has(b.id);
      });
      renderSidebar();
      closeModal("modal-random-boxes");
      toast(`已更新随机刷列表（共 ${includedIds.length} 个收纳箱）`);
    } catch (err) {
      toast(err.message);
    }
  };

  document.addEventListener("click", () => {
    closeBoxContextMenu();
    closeVideoContextMenu();
    closeRefreshContextMenu();
  });
  window.addEventListener("blur", () => {
    closeBoxContextMenu();
    closeVideoContextMenu();
    closeRefreshContextMenu();
  });
  window.addEventListener("resize", () => {
    closeBoxContextMenu();
    closeVideoContextMenu();
    closeRefreshContextMenu();
  });

  // ========================================================
  // Video Context Menu & Rename Video (App Alias / Disk Overwrite)
  // ========================================================
  let ctxTargetVideo = null;
  let ctxVideoPlayCb = null;
  const vCtxMenu = $("video-context-menu");
  let renamingVideo = null;

  function openVideoContextMenu(video, onPlay, clientX, clientY) {
    closeBoxContextMenu();
    closeRefreshContextMenu();
    ctxTargetVideo = video;
    ctxVideoPlayCb = onPlay;
    const favBtn = vCtxMenu.querySelector('[data-vaction="favorite"]');
    if (favBtn) {
      favBtn.textContent = video.is_favorite ? "💔 取消收藏" : "⭐ 收藏视频";
    }
    const likeBtn = vCtxMenu.querySelector('[data-vaction="like"]');
    if (likeBtn) {
      likeBtn.textContent = (video.likes || 0) > 0 ? `❤️ 点赞 +1 (当前 ${video.likes})` : "❤️ 点赞 +1";
    }
    const unlikeBtn = vCtxMenu.querySelector('[data-vaction="unlike"]');
    if (unlikeBtn) {
      unlikeBtn.classList.toggle("hidden", (video.likes || 0) <= 0);
    }
    vCtxMenu.classList.remove("hidden");
    const rect = vCtxMenu.getBoundingClientRect();
    const x = Math.min(clientX, window.innerWidth - rect.width - 8);
    const y = Math.min(clientY, window.innerHeight - rect.height - 8);
    vCtxMenu.style.left = `${Math.max(8, x)}px`;
    vCtxMenu.style.top = `${Math.max(8, y)}px`;
  }

  function closeVideoContextMenu() {
    ctxTargetVideo = null;
    ctxVideoPlayCb = null;
    vCtxMenu.classList.add("hidden");
  }

  vCtxMenu.querySelectorAll(".ctx-item").forEach((btn) => {
    btn.onclick = (e) => {
      e.stopPropagation();
      const video = ctxTargetVideo;
      const playCb = ctxVideoPlayCb;
      const action = btn.dataset.vaction;
      closeVideoContextMenu();
      if (!video) return;
      if (action === "play" && playCb) {
        playCb();
      } else if (action === "mini") {
        openMiniPlayer(video);
      } else if (action === "like") {
        likeVideo(video, 1);
      } else if (action === "unlike") {
        likeVideo(video, -1);
      } else if (action === "favorite") {
        toggleFavoriteVideo(video);
      } else if (action === "rename") {
        openRenameVideoModal(video);
      } else if (action === "reveal") {
        api(`/api/video/${video.id}/reveal`, { method: "POST" }).catch((err) => toast(err.message));
      }
    };
  });

  function openRenameVideoModal(video) {
    if (!video) return;
    renamingVideo = video;
    $("rename-video-origin").textContent = `原文件名: ${video.filename}`;
    $("input-rename-video").value = video.name || "";
    const defaultMode = state.preferences.rename_mode || "disk";
    const radio = document.querySelector(`input[name="video-rename-mode"][value="${defaultMode}"]`);
    if (radio) radio.checked = true;
    $("btn-restore-video-name").classList.toggle("hidden", !video.has_alias);
    openModal("modal-rename-video");
    setTimeout(() => {
      const inp = $("input-rename-video");
      inp.focus();
      inp.select();
    }, 40);
  }

  document.querySelectorAll('input[name="video-rename-mode"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
      if (e.target.checked) {
        savePreference({ rename_mode: e.target.value });
      }
    });
  });

  function _syncRenamedVideoInLists(oldId, updated) {
    const applyPatch = (v) => {
      if (!v || v.id !== oldId) return;
      v.id = updated.new_id;
      v.name = updated.name;
      v.original_name = updated.original_name;
      v.has_alias = updated.has_alias;
      v.filename = updated.filename;
      v.path = updated.path;
      v.thumb_url = updated.thumb_url;
    };
    state.gridVideosRaw.forEach(applyPatch);
    state.gridVideosSorted.forEach(applyPatch);
    state.globalSearchRaw.forEach(applyPatch);
    state.globalSearchSorted.forEach(applyPatch);
    state.favoritesRaw.forEach(applyPatch);
    state.favoritesSorted.forEach(applyPatch);
    state.queue.forEach(applyPatch);
    state.drawerVideos.forEach(applyPatch);
    Object.values(state.boxCache).forEach((cached) => {
      if (cached && Array.isArray(cached.videos)) {
        cached.videos.forEach(applyPatch);
      }
    });
    if (state.currentVideo && state.currentVideo.id === oldId) {
      applyPatch(state.currentVideo);
    }
    if (updated.new_id !== oldId) {
      state.randomHistory = state.randomHistory.map((id) => (id === oldId ? updated.new_id : id));
      if (state.videoRotations[oldId] !== undefined) {
        state.videoRotations[updated.new_id] = state.videoRotations[oldId];
        delete state.videoRotations[oldId];
      }
    }
  }

  async function submitRenameVideo(newName, mode) {
    if (!renamingVideo) return;
    const target = renamingVideo;
    const oldId = target.id;
    const isPlayingThis = Boolean(
      state.playerOpen && state.currentVideo && state.currentVideo.id === oldId
    );
    let resumeTime = 0;
    let wasPaused = false;

    if (mode === "disk" && isPlayingThis) {
      resumeTime = getPlayerTime();
      wasPaused = isPlayerPaused();
      destroyMediaPipeline(false);
    }

    try {
      const res = await api(`/api/video/${oldId}/rename`, {
        method: "PATCH",
        body: JSON.stringify({ name: newName, mode }),
      });
      const updated = res.video;
      _syncRenamedVideoInLists(oldId, updated);
      closeModal("modal-rename-video");

      if (state.activeView === "box-grid") {
        applyGridSortAndFilter();
      } else if (state.activeView === "global-search") {
        renderGlobalSearchGrid();
      } else if (state.activeView === "favorites") {
        renderFavoritesGrid();
      }
      if (state.playerOpen && state.drawerOpen) {
        renderDrawerVideos();
      }

      if (isPlayingThis) {
        el.playerVideoTitle.textContent = updated.name;
        if (mode === "disk") {
          await playIndex(state.currentIndex);
          if (resumeTime > 0 || wasPaused) {
            if (state.nativeMpvActive) {
              if (resumeTime > 0) seekPlayerTo(resumeTime, true);
              if (wasPaused) setPlayerPause();
            } else if (resumeTime > 0) {
              const seekOnce = () => {
                el.mainVideo.removeEventListener("loadedmetadata", seekOnce);
                try { el.mainVideo.currentTime = resumeTime; } catch (_) {}
                if (wasPaused) el.mainVideo.pause();
              };
              el.mainVideo.addEventListener("loadedmetadata", seekOnce);
            }
          }
        }
      }

      toast(
        mode === "disk"
          ? `已重命名原文件为: ${updated.filename}`
          : (updated.has_alias ? `已在 App 内命名为: ${updated.name}` : `已恢复原名称: ${updated.name}`)
      );
    } catch (err) {
      toast(err.message);
      if (mode === "disk" && isPlayingThis) {
        playIndex(state.currentIndex);
      }
    }
  }

  $("btn-player-rename").onclick = (e) => {
    e.stopPropagation();
    if (state.currentVideo) {
      openRenameVideoModal(state.currentVideo);
    }
  };

  $("btn-confirm-rename-video").onclick = () => {
    const newName = $("input-rename-video").value.trim();
    const checked = document.querySelector('input[name="video-rename-mode"]:checked');
    const mode = checked ? checked.value : (state.preferences.rename_mode || "disk");
    if (!newName) {
      toast("请输入新的视频名称");
      return;
    }
    savePreference({ rename_mode: mode });
    submitRenameVideo(newName, mode);
  };

  $("btn-restore-video-name").onclick = () => {
    submitRenameVideo("", "app");
  };

  $("input-rename-video").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      $("btn-confirm-rename-video").click();
    }
  });

  // Changelog Modal & Settings Center Modal
  $("btn-open-changelog").onclick = async () => {
    openModal("modal-changelog");
    $("changelog-content").textContent = "加载中...";
    try {
      const res = await api("/api/changelog");
      $("changelog-content").textContent = res.content || "暂无更新日志";
    } catch (err) {
      $("changelog-content").textContent = `加载失败: ${err.message}`;
    }
  };

  async function refreshSettingsDiagnostics() {
    const diagBox = $("set-diag-box");
    const cacheSum = $("set-cache-summary");
    if (!diagBox || !cacheSum) return;
    try {
      const d = await api("/api/settings/diagnostics");
      const mpvTxt = d.mpv && d.mpv.available
        ? `✅ 已启用 (${d.mpv.version || "libmpv"}${d.mpv.hwdec ? " · " + d.mpv.hwdec : ""})`
        : "⚠️ 未检测到 libmpv，当前使用 WebView 回退";
      const rtTxt = d.portable_runtime ? "✅ 绿色便携内置 Python 运行时" : `🐍 系统 Python (${d.python_exe || ""})`;
      const assocTxt = d.assoc_registered ? "✅ 已注册「打开方式」" : "未注册";
      const icaTxt = d.icaros_installed ? "✅ Icaros 全格式缩略图已安装" : "未安装 Icaros";
      const dnTxt = d.denoise_model_ready ? "✅ AI 降噪模型已就绪 (RNNoise)" : "⚠️ 仅 DSP 降噪可用";
      diagBox.innerHTML =
        `<div><b>播放内核：</b>${escapeHtml(mpvTxt)} · ${escapeHtml(dnTxt)}</div>` +
        `<div><b>运行环境：</b>${escapeHtml(rtTxt)}</div>` +
        (d.is_windows ? `<div><b>系统关联：</b>${escapeHtml(assocTxt)} · ${escapeHtml(icaTxt)}</div>` : "");
      const c = d.caches || {};
      cacheSum.textContent =
        `封面缩略图: ${formatBytes(c.thumbs || 0)} · 进度条预览帧: ${formatBytes(c.seek_cache || 0)} · ` +
        `旧版转码缓存: ${formatBytes(c.hls_cache || 0)} · 分箱扫描缓存: ${formatBytes(c.box_cache || 0)}`;
    } catch (_) {}
  }

  function openSettingsModal() {
    $("set-auto-hide").checked = state.preferences.auto_hide_hud !== false;
    $("set-hide-delay").value = String(state.preferences.auto_hide_delay || 2.5);
    const resumeOn = Boolean(state.preferences.resume_playback);
    $("set-resume-play").checked = resumeOn;
    if ($("set-resume-mode")) $("set-resume-mode").value = state.preferences.resume_mode || "watch";
    if ($("set-resume-threshold")) $("set-resume-threshold").value = String(Math.max(1, Number(state.preferences.resume_threshold_sec ?? 30)));
    if ($("resume-rule-row")) $("resume-rule-row").classList.toggle("disabled", !resumeOn);
    $("set-seek-preview").checked = state.preferences.seek_preview !== false;
    if ($("set-denoise-mode")) {
      $("set-denoise-mode").value = state.preferences.denoise_mode || "off";
    }
    $("set-tray-resident").checked = Boolean(state.preferences.tray_resident);
    openModal("modal-settings");
    refreshSettingsDiagnostics();
  }

  if ($("btn-open-settings")) {
    $("btn-open-settings").onclick = openSettingsModal;
  }
  $("set-auto-hide").addEventListener("change", (e) => savePreference({ auto_hide_hud: Boolean(e.target.checked) }));
  $("set-hide-delay").addEventListener("change", (e) => savePreference({ auto_hide_delay: parseFloat(e.target.value) || 2.5 }));
  $("set-resume-play").addEventListener("change", (e) => {
    const val = Boolean(e.target.checked);
    savePreference({ resume_playback: val });
    if ($("resume-rule-row")) $("resume-rule-row").classList.toggle("disabled", !val);
    toast(val ? "已开启自动保存播放进度与断点续播" : "已关闭自动保存播放进度");
  });
  if ($("set-resume-mode")) {
    $("set-resume-mode").addEventListener("change", (e) => {
      const m = e.target.value === "position" ? "position" : "watch";
      savePreference({ resume_mode: m });
      toast(m === "watch" ? "已切换为按实际观看时长判定记忆" : "已切换为按进度条位置判定记忆");
    });
  }
  if ($("set-resume-threshold")) {
    $("set-resume-threshold").addEventListener("change", (e) => {
      const sec = Math.max(1, Math.min(3600, Math.round(Number(e.target.value) || 30)));
      e.target.value = String(sec);
      savePreference({ resume_threshold_sec: sec });
      toast(`记忆触发时长已设为 ${sec} 秒`);
    });
  }
  $("set-seek-preview").addEventListener("change", (e) => savePreference({ seek_preview: Boolean(e.target.checked) }));
  if ($("set-denoise-mode")) {
    $("set-denoise-mode").addEventListener("change", (e) => setDenoiseMode(e.target.value || "off"));
  }
  $("set-tray-resident").addEventListener("change", (e) => {
    const val = Boolean(e.target.checked);
    savePreference({ tray_resident: val });
    toast(val ? "已开启托盘常驻：关闭窗口将最小化至托盘" : "已关闭托盘常驻：关闭窗口将直接退出");
  });
  $("btn-settings-register-assoc").onclick = async () => {
    try {
      const res = await api("/api/settings/register-assoc", { method: "POST" });
      toast(`注册成功！已关联 ${res.extensions_count || 32} 种视频格式`);
      refreshSettingsDiagnostics();
    } catch (err) {
      toast(`注册失败: ${err.message}`);
    }
  };
  $("btn-settings-default-apps").onclick = () => {
    api("/api/settings/open-default-apps", { method: "POST" }).catch((err) => toast(err.message));
  };
  $("btn-settings-open-changelog").onclick = () => {
    closeModal("modal-settings");
    $("btn-open-changelog").click();
  };
  $("btn-settings-clear-temp").onclick = async () => {
    const res = await api("/api/settings/clear-cache", {
      method: "POST",
      body: JSON.stringify({ targets: ["hls_cache", "seek_cache"] }),
    });
    toast(`已清理 ${res.removed || 0} 个临时缓存文件`);
    refreshSettingsDiagnostics();
  };
  $("btn-settings-clear-all").onclick = async () => {
    const res = await api("/api/settings/clear-cache", {
      method: "POST",
      body: JSON.stringify({ targets: ["hls_cache", "seek_cache", "thumbs", "box_cache"] }),
    });
    state.boxCache = {};
    state.thumbBust = Date.now();
    toast(`已清理全部缓存（共 ${res.removed || 0} 个文件）`);
    refreshSettingsDiagnostics();
  };

  // Custom Frameless Window Chrome delegated to vb_window.js
  if (window.VideoBoxWindow) {
    window.VideoBoxWindow.initChrome({
      onChromeChange: () => {
        if (state.playerOpen && state.nativeMpvActive) {
          setTimeout(syncMpvBounds, 20);
        }
      },
    });
  }

  // Auto-hide HUD listeners & Drag-and-Drop visual overlay
  if (el.playerStage) {
    ["mousemove", "mousedown", "wheel"].forEach((evt) => {
      el.playerStage.addEventListener(evt, () => {
        if (state.playerOpen) wakeHud(false);
      });
    });
    el.playerStage.addEventListener("mouseleave", () => {
      if (state.playerOpen) scheduleHudHide();
    });
  }
  window.addEventListener("keydown", () => {
    if (state.playerOpen) wakeHud(false);
  });

  let _dndDepth = 0;
  window.addEventListener("dragenter", (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
      _dndDepth++;
      if (el.dndDropOverlay) el.dndDropOverlay.classList.remove("hidden");
    }
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
      e.preventDefault();
    }
  });
  window.addEventListener("dragleave", () => {
    _dndDepth = Math.max(0, _dndDepth - 1);
    if (_dndDepth === 0 && el.dndDropOverlay) el.dndDropOverlay.classList.add("hidden");
  });
  window.addEventListener("drop", () => {
    _dndDepth = 0;
    if (el.dndDropOverlay) el.dndDropOverlay.classList.add("hidden");
  });

  window.__vbExternalToast = (msg) => toast(msg);
  window.__vbOnHideToTray = () => {
    saveCurrentProgress(false);
    if (state.playerOpen) closePlayer();
  };
  window.__vbEnsureOpenVideo = (targetVid) => {
    if (!targetVid) return;
    if (state.playerOpen && state.currentVideo && state.currentVideo.id === targetVid) {
      return;
    }
    if (state.queue && state.queue.length) {
      const idx = state.queue.findIndex((v) => v.id === targetVid);
      if (idx >= 0) {
        if (!state.playerOpen) {
          openPlayer(state.playingBoxId || "__temp_dir__", state.queue, idx, { externalSession: true });
        } else {
          playIndex(idx);
        }
      }
    }
  };

  const BOOT_STARTED_AT = performance.now();

  function dismissSplash(fast = false) {
    const splash = $("app-splash");
    if (!splash || splash.dataset.dismissed) return;
    splash.dataset.dismissed = "1";
    const minWait = fast ? 140 : 320;
    const elapsed = performance.now() - BOOT_STARTED_AT;
    const delay = Math.max(0, minWait - elapsed);
    setTimeout(() => {
      splash.classList.add("fade-out");
      setTimeout(() => splash.remove(), 280);
    }, delay);
  }

  function _applyOpenFilePayload(res) {
    state.lastOpenSeq = res.seq || state.lastOpenSeq;
    state.tempBoxSort = {
      sort_by: res.sort_by || "name",
      sort_order: res.sort_order || "asc",
      time_field: res.time_field || "mtime",
      sort_source: res.sort_source || "default",
    };
    state.tempBox = {
      id: "__temp_dir__",
      name: res.box_name || "当前文件夹",
      path: res.dir_path || "",
      video_count: res.videos.length,
      videos: res.videos,
      is_temp: true,
      exists: true,
      total_size: res.videos.reduce((acc, v) => acc + (v.size || 0), 0),
      preview_thumbs: res.videos.slice(0, 4).map((v) => v.thumb_url),
    };
    openPlayer("__temp_dir__", res.videos, res.start_index || 0, {
      isRandomFeed: false,
      forceDrawerClosed: true,
      externalSession: true,
    });
    applyPreferencesUI();
    renderSidebar();
    renderOverview();
  }

  async function checkPendingOpenFile() {
    try {
      const res = await api(`/api/open-file/pending?after_seq=${state.lastOpenSeq || 0}`);
      if (res && res.has_new && Array.isArray(res.videos) && res.videos.length) {
        _applyOpenFilePayload(res);
        return true;
      }
    } catch (_) {}
    return false;
  }

  window.__vbCheckPendingOpen = () => checkPendingOpenFile();

  // Boot: if opened directly with a video file, start player with lightweight /api/player-config (skipping 71-box scan)
  // ---- Mobile Companion Hub (Wi-Fi / USB LAN) ----
  let _mobChannels = [];
  let _mobSelectedUrl = "";
  let _mobPollTimer = 0;

  function _escapeMobHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function renderMobileHub(data) {
    if (!data) return;
    const running = Boolean(data.running);
    const dot = $("mobile-hub-dot");
    if (dot) dot.classList.toggle("active", running);

    const badge = $("mob-status-badge");
    if (badge) {
      badge.textContent = running ? `运行中 (:${data.port})` : (data.last_error ? "启动失败" : "未开启");
      badge.classList.toggle("running", running);
    }
    const tog = $("mob-enable-toggle");
    if (tog) tog.checked = Boolean(data.enabled);
    const pinEl = $("mob-pin-input");
    if (pinEl && document.activeElement !== pinEl) pinEl.value = data.pin || "";
    const portEl = $("mob-port-input");
    if (portEl && document.activeElement !== portEl) portEl.value = data.port || 18766;
    const intEl = $("mob-interact-toggle");
    if (intEl) intEl.checked = Boolean(data.allow_interact);
    const manEl = $("mob-manage-toggle");
    if (manEl) manEl.checked = Boolean(data.allow_manage);
    const fwElToggle = $("mob-filewrite-toggle");
    if (fwElToggle) fwElToggle.checked = Boolean(data.allow_file_write);

    // Channels: USB / Wi-Fi / LAN / optional ADB
    const chList = [];
    (data.endpoints || []).forEach((ep) => chList.push(ep));
    if (data.adb && data.adb.available) {
      const devCnt = (data.adb.devices || []).length;
      chList.push({
        kind: "adb",
        label: devCnt ? `🤖 ADB USB隧道 (${devCnt}台安卓)` : "🤖 ADB USB隧道 (需开启USB调试)",
        adapter: devCnt ? data.adb.devices.join(", ") : "未检测到USB调试设备",
        url: data.adb.url || `http://127.0.0.1:${data.port}/m`,
        qr_url: data.adb.qr_url || `http://127.0.0.1:${data.port}/m?t=${data.token || ""}`,
      });
    }
    _mobChannels = chList;

    if (!chList.some((c) => c.qr_url === _mobSelectedUrl)) {
      _mobSelectedUrl = chList.length ? chList[0].qr_url : "";
    }

    const chBox = $("mob-channel-list");
    if (chBox) {
      if (!chList.length) {
        chBox.innerHTML = `<div style="color:var(--text-muted);font-size:12px;">暂未检测到局域网或 USB 网卡，请先连接同一 Wi-Fi 或开启手机 USB 共享</div>`;
      } else {
        chBox.innerHTML = "";
        chList.forEach((ch) => {
          const btn = document.createElement("button");
          btn.className = `mob-channel-pill${ch.qr_url === _mobSelectedUrl ? " active" : ""}`;
          btn.innerHTML = `<span>${_escapeMobHtml(ch.label)} <small style="opacity:0.7">(${_escapeMobHtml(ch.adapter)})</small></span><code>${_escapeMobHtml(ch.url)}</code>`;
          btn.onclick = () => {
            _mobSelectedUrl = ch.qr_url;
            renderMobileHub(data);
          };
          chBox.appendChild(btn);
        });
      }
    }

    const qrOff = $("mob-qr-off");
    const qrImg = $("mob-qr-img");
    const urlInput = $("mob-cur-url");
    if (running && _mobSelectedUrl) {
      if (qrOff) qrOff.classList.add("hidden");
      if (qrImg) qrImg.src = `/api/mobile/bridge/qr.png?url=${encodeURIComponent(_mobSelectedUrl)}&_=${Date.now()}`;
      if (urlInput) urlInput.value = _mobSelectedUrl;
    } else {
      if (qrOff) {
        qrOff.innerHTML = data.last_error
          ? _escapeMobHtml(data.last_error)
          : "打开右上开关后<br/>生成扫码连接二维码";
        qrOff.classList.remove("hidden");
      }
      if (qrImg) qrImg.removeAttribute("src");
      if (urlInput) urlInput.value = "";
    }

    const fwEl = $("mob-fw-status");
    if (fwEl && data.firewall) {
      fwEl.textContent = !data.firewall.supported
        ? "系统防火墙：macOS 按系统弹窗允许即可"
        : (data.firewall.rule_exists ? "✅ Windows 防火墙已放行该端口" : "⚠️ 防火墙尚未添加放行规则（手机若连不上请点右侧）");
    }
    const adbEl = $("mob-adb-status");
    if (adbEl && data.adb) {
      if (!data.adb.available) adbEl.textContent = "安卓 ADB：未安装（可直接用「USB 网络共享」免ADB直连）";
      else adbEl.textContent = (data.adb.devices || []).length
        ? `✅ 已检测到 ${(data.adb.devices || []).length} 台 USB 调试安卓设备`
        : "安卓 ADB：已就绪，未检测到打开 USB 调试的手机";
    }
    const clBox = $("mob-clients-box");
    if (clBox) {
      const cls = data.active_clients || [];
      clBox.textContent = cls.length
        ? `近期连接设备：${cls.map((c) => `${c.device}(${c.ip})`).join("、")}`
        : "近期连接设备：暂无";
    }
  }

  async function refreshMobileHubStatus() {
    try {
      const data = await api("/api/mobile/bridge/status");
      renderMobileHub(data);
    } catch (_) {}
  }

  async function openMobileHubModal() {
    openModal("modal-mobile-hub");
    await refreshMobileHubStatus();
    clearInterval(_mobPollTimer);
    _mobPollTimer = setInterval(() => {
      const modal = $("modal-mobile-hub");
      if (!modal || modal.classList.contains("hidden")) {
        clearInterval(_mobPollTimer);
        _mobPollTimer = 0;
        return;
      }
      refreshMobileHubStatus();
    }, 3500);
  }

  if ($("btn-open-mobile-hub")) $("btn-open-mobile-hub").onclick = openMobileHubModal;
  if ($("mob-refresh-net")) $("mob-refresh-net").onclick = refreshMobileHubStatus;
  if ($("mob-enable-toggle")) {
    $("mob-enable-toggle").onchange = async (e) => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ enabled: e.target.checked }),
        });
        renderMobileHub(res);
        toast(res.running ? `手机访问服务已开启 (端口 ${res.port})` : "手机访问服务已关闭");
      } catch (err) {
        toast(err.message);
        refreshMobileHubStatus();
      }
    };
  }
  if ($("mob-save-pin")) {
    $("mob-save-pin").onclick = async () => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ pin: ($("mob-pin-input").value || "").trim() }),
        });
        renderMobileHub(res);
        toast("访问密码已更新（已重置旧手机登录状态）");
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-rand-pin")) {
    $("mob-rand-pin").onclick = async () => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ regenerate_pin: true }),
        });
        renderMobileHub(res);
        toast(`已生成新访问密码: ${res.pin}`);
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-save-port")) {
    $("mob-save-port").onclick = async () => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ port: Number($("mob-port-input").value || 18766) }),
        });
        renderMobileHub(res);
        toast(`服务端口已切换为 ${res.port}`);
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-interact-toggle")) {
    $("mob-interact-toggle").onchange = async (e) => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ allow_interact: e.target.checked }),
        });
        renderMobileHub(res);
        toast(e.target.checked ? "已允许手机端收藏/点赞/评论" : "已关闭手机端互动修改权限");
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-manage-toggle")) {
    $("mob-manage-toggle").onchange = async (e) => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ allow_manage: e.target.checked }),
        });
        renderMobileHub(res);
        toast(e.target.checked ? "已开启手机端远程管理电脑收纳箱权限" : "已关闭手机端管理电脑权限");
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-filewrite-toggle")) {
    $("mob-filewrite-toggle").onchange = async (e) => {
      try {
        const res = await api("/api/mobile/bridge/toggle", {
          method: "POST",
          body: JSON.stringify({ allow_file_write: e.target.checked }),
        });
        renderMobileHub(res);
        toast(e.target.checked ? "已允许手机端修改硬盘视频文件名" : "已锁定硬盘视频原文件名");
      } catch (err) { toast(err.message); }
    };
  }
  window.__vbReloadLibrary = () => loadInitialState(false);
  if ($("mob-copy-url")) {
    $("mob-copy-url").onclick = async () => {
      const val = ($("mob-cur-url") && $("mob-cur-url").value) || "";
      if (!val) { toast("请先开启手机访问服务"); return; }
      try {
        await navigator.clipboard.writeText(val);
        toast("连接地址已复制到剪贴板");
      } catch (_) {
        $("mob-cur-url").select();
        document.execCommand("copy");
        toast("连接地址已复制");
      }
    };
  }
  if ($("mob-preview-local")) {
    $("mob-preview-local").onclick = () => {
      window.open("/m", "_blank");
    };
  }
  if ($("mob-fw-btn")) {
    $("mob-fw-btn").onclick = async () => {
      try {
        const res = await api("/api/mobile/bridge/firewall", { method: "POST" });
        if (res.ok) toast("已请求添加 Windows 防火墙放行规则");
        else toast(res.error || "放行失败");
        setTimeout(refreshMobileHubStatus, 900);
      } catch (err) { toast(err.message); }
    };
  }
  if ($("mob-adb-btn")) {
    $("mob-adb-btn").onclick = async () => {
      try {
        const res = await api("/api/mobile/bridge/adb-reverse", { method: "POST" });
        if (res.ok) toast(`ADB USB 映射成功！安卓访问 http://127.0.0.1:${res.port}/m`);
        else toast(res.error || "ADB 映射失败");
        refreshMobileHubStatus();
      } catch (err) { toast(err.message); }
    };
  }
  if (!IS_EXTERNAL_WINDOW) {
    setTimeout(refreshMobileHubStatus, 900);
  } else {
    const hdrLabel = el.navBoxesHeader && el.navBoxesHeader.querySelector("span");
    if (hdrLabel) hdrLabel.textContent = "当前临时文件夹";
  }

  // Boot: secondary external-file windows stay strictly isolated to bootOpen.tempBox; main window loads full library
  const bootOpen = window.__VB_BOOT_OPEN__;
  if (IS_EXTERNAL_WINDOW && bootOpen && Array.isArray(bootOpen.videos) && bootOpen.videos.length) {
    _applyOpenFilePayload(bootOpen);
    dismissSplash(true);
    loadPlayerConfig().catch(() => {});
  } else if (bootOpen && Array.isArray(bootOpen.videos) && bootOpen.videos.length) {
    _applyOpenFilePayload(bootOpen);
    dismissSplash(true);
    loadPlayerConfig().catch(() => {});
  } else {
    Promise.all([
      checkPendingOpenFile(),
      loadInitialState().catch((err) => {
        toast(`初始化失败: ${err.message}`);
        return null;
      }),
    ]).then(([openedExternal]) => {
      dismissSplash(Boolean(openedExternal));
    });
  }
  if (!IS_EXTERNAL_WINDOW) {
    setInterval(checkPendingOpenFile, 1800);
  }
  setInterval(() => {
    if (state.playerOpen && state.currentVideo) {
      tickWatchClock();
      if (!isPlayerPaused()) {
        const now = performance.now();
        if (now - _lastProgressSaveAt >= 4000) {
          _lastProgressSaveAt = now;
          saveCurrentProgress(false);
        }
      }
    }
  }, 1000);
  window.addEventListener("beforeunload", () => {
    if (state.playerOpen && state.currentVideo) {
      saveCurrentProgress(false, true);
    }
    try {
      navigator.sendBeacon(
        "/api/media/release",
        new Blob([JSON.stringify({ win_id: VB_WIN_ID })], { type: "application/json" })
      );
    } catch (_) {}
  });
})();
