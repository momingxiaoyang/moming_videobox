(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const prefs = {
    streamMode: localStorage.getItem("vbm_stream") || "auto", // auto | hls | raw
    playMode: localStorage.getItem("vbm_playmode") || "loop", // loop | sequence
    coverMode: localStorage.getItem("vbm_cover") === "1",
    speed: 1.0,
    fitMode: "contain",
  };

  const state = {
    authenticated: Boolean(window.__VB_MOBILE_AUTH__),
    allowInteract: Boolean(window.__VB_MOBILE_INTERACT__),
    tab: "boxes", // boxes | random | library | settings
    viewMode: "boxes", // boxes | box_detail | search | favorites | recent
    boxes: [],
    currentBox: null,
    videosRaw: [],
    videosSorted: [],
    queue: [],
    index: 0,
    randomMode: false,
    randomHistory: [],
    randomPos: -1,
    hls: null,
    loadToken: 0,
    currentInfo: null,
    usingHls: false,
    rotations: {},
    deferredPrompt: null,
    hudHidden: false,
    seekDragging: false,
  };

  const el = {
    authScreen: $("m-auth-screen"),
    app: $("m-app"),
    pinDots: $("m-pin-dots"),
    pinInput: $("m-pin-input"),
    authErr: $("m-auth-error"),
    pinSubmit: $("m-pin-submit"),
    headerHome: $("m-header-home"),
    headerDetail: $("m-header-detail"),
    detailTitle: $("m-detail-title"),
    btnBackBoxes: $("m-btn-back-boxes"),
    btnCoverToggle: $("m-btn-cover-toggle"),
    btnRefresh: $("m-btn-refresh"),
    searchWrap: $("m-search-wrap"),
    searchInput: $("m-search-input"),
    searchClear: $("m-search-clear"),
    pageBoxes: $("m-page-boxes"),
    pageVideos: $("m-page-videos"),
    pageSettings: $("m-page-settings"),
    boxGrid: $("m-box-grid"),
    boxesEmpty: $("m-boxes-empty"),
    videoToolbar: $("m-video-toolbar"),
    videoStats: $("m-video-stats"),
    sortSelect: $("m-sort-select"),
    btnPlayAll: $("m-btn-play-all"),
    libTabs: $("m-lib-tabs"),
    segFav: $("m-seg-fav"),
    segRecent: $("m-seg-recent"),
    videoGrid: $("m-video-grid"),
    videosEmpty: $("m-videos-empty"),
    setStream: $("m-set-stream"),
    setPlayMode: $("m-set-playmode"),
    setCover: $("m-set-cover"),
    installHint: $("m-install-hint"),
    btnPwaInstall: $("m-btn-pwa-install"),
    btnLogout: $("m-btn-logout"),
    playerOverlay: $("m-player-overlay"),
    stage: $("m-stage"),
    video: $("m-video"),
    playInd: $("m-play-indicator"),
    loadingPill: $("m-loading-pill"),
    heartBurst: $("m-heart-burst"),
    pClose: $("m-p-close"),
    pTitle: $("m-p-title"),
    pSub: $("m-p-sub"),
    pModeBadge: $("m-p-mode-badge"),
    pFav: $("m-p-fav"),
    pLike: $("m-p-like"),
    pLikeCnt: $("m-p-like-cnt"),
    pComment: $("m-p-comment"),
    pCmtCnt: $("m-p-cmt-cnt"),
    pRotate: $("m-p-rotate"),
    pFit: $("m-p-fit"),
    pFitTxt: $("m-p-fit-txt"),
    pSpeed: $("m-p-speed"),
    pSpeedTxt: $("m-p-speed-txt"),
    pCur: $("m-p-cur"),
    pDur: $("m-p-dur"),
    pSeek: $("m-p-seek"),
    pPrev: $("m-p-prev"),
    pNext: $("m-p-next"),
    cmtSheet: $("m-cmt-sheet"),
    cmtTotal: $("m-cmt-total"),
    cmtList: $("m-cmt-list"),
    cmtInput: $("m-cmt-input"),
    cmtSend: $("m-cmt-send"),
    cmtClose: $("m-cmt-close"),
    toast: $("m-toast"),
  };

  let _toastTimer = 0;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2200);
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function fmtSize(bytes) {
    if (!bytes) return "0 MB";
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && data.need_auth) {
      showAuthScreen();
      throw new Error("需要访问密码验证");
    }
    if (!res.ok) throw new Error(data.error || `请求失败 (${res.status})`);
    return data;
  }

  function showAuthScreen() {
    state.authenticated = false;
    closePlayer();
    el.app.classList.add("hidden");
    el.authScreen.classList.remove("hidden");
  }

  // ---- Auth Keypad ----
  function syncPinDots() {
    const val = el.pinInput.value || "";
    const dots = el.pinDots.querySelectorAll("span");
    dots.forEach((d, i) => d.classList.toggle("filled", i < val.length));
  }

  async function submitPin() {
    const pin = (el.pinInput.value || "").trim();
    if (pin.length < 4) {
      el.authErr.textContent = "请输入至少 4 位数字密码";
      el.authErr.classList.remove("hidden");
      return;
    }
    el.authErr.classList.add("hidden");
    try {
      const res = await api("/api/mobile/auth", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      state.authenticated = true;
      state.allowInteract = Boolean(res.allow_interact);
      el.authScreen.classList.add("hidden");
      el.app.classList.remove("hidden");
      await loadInitialState();
    } catch (err) {
      el.authErr.textContent = err.message;
      el.authErr.classList.remove("hidden");
      el.pinInput.value = "";
      syncPinDots();
    }
  }

  document.querySelectorAll(".m-key").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.k;
      if (k === "clear") el.pinInput.value = "";
      else if (k === "back") el.pinInput.value = el.pinInput.value.slice(0, -1);
      else if (el.pinInput.value.length < 6) el.pinInput.value += k;
      syncPinDots();
      if (el.pinInput.value.length === 4) submitPin();
    });
  });
  el.pinInput.addEventListener("input", syncPinDots);
  el.pinSubmit.addEventListener("click", submitPin);

  // ---- Library & Navigation ----
  function thumbSrc(v) {
    const base = v.thumb_url || `/api/thumb/${v.id}`;
    return prefs.coverMode ? `${base}${base.includes("?") ? "&" : "?"}mode=cover` : base;
  }

  async function loadInitialState(refresh = false) {
    try {
      const data = await api(`/api/state${refresh ? "?refresh=1" : ""}`);
      state.boxes = data.boxes || [];
      state.rotations = data.video_rotations || {};
      renderBoxes();
      if (state.viewMode === "box_detail" && state.currentBox) {
        await openBox(state.currentBox, refresh);
      } else if (state.viewMode === "favorites") {
        await loadFavorites();
      } else if (state.viewMode === "recent") {
        await loadRecent();
      }
    } catch (err) {
      toast(err.message);
    }
  }

  function renderBoxes() {
    el.boxGrid.innerHTML = "";
    el.boxesEmpty.classList.toggle("hidden", state.boxes.length > 0);
    state.boxes.forEach((box) => {
      const card = document.createElement("div");
      card.className = "m-box-card";
      const thumbs = (box.preview_thumbs || []).slice(0, 4);
      let thumbsHtml = "";
      for (let i = 0; i < 4; i++) {
        if (thumbs[i]) {
          const src = prefs.coverMode ? `${thumbs[i]}?mode=cover` : thumbs[i];
          thumbsHtml += `<img loading="lazy" src="${src}" alt="" />`;
        } else {
          thumbsHtml += `<div class="m-thumb-ph">🎬</div>`;
        }
      }
      card.innerHTML = `
        <div class="m-box-thumbs">${thumbsHtml}</div>
        <div class="m-box-info">
          <div class="m-box-name">${escapeHtml(box.name)}</div>
          <div class="m-box-meta">${box.video_count || 0} 个 · ${fmtSize(box.total_size)}</div>
        </div>
      `;
      card.onclick = () => openBox(box);
      el.boxGrid.appendChild(card);
    });
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function setPage(mode) {
    state.viewMode = mode;
    const isBoxes = mode === "boxes";
    const isSettings = mode === "settings";
    const isDetail = mode === "box_detail" || mode === "search";
    el.pageBoxes.classList.toggle("hidden", !isBoxes);
    el.pageSettings.classList.toggle("hidden", !isSettings);
    el.pageVideos.classList.toggle("hidden", isBoxes || isSettings);

    el.headerHome.classList.toggle("hidden", isDetail);
    el.headerDetail.classList.toggle("hidden", !isDetail);
    el.searchWrap.classList.toggle("hidden", isSettings || mode === "favorites" || mode === "recent");
    el.libTabs.classList.toggle("hidden", !(mode === "favorites" || mode === "recent"));
    el.btnCoverToggle.classList.toggle("active", prefs.coverMode);
  }

  function switchTab(tab) {
    state.tab = tab;
    document.querySelectorAll(".m-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    if (tab === "boxes") {
      setPage("boxes");
    } else if (tab === "random") {
      startRandomFeed();
    } else if (tab === "library") {
      loadFavorites();
    } else if (tab === "settings") {
      setPage("settings");
    }
  }

  document.querySelectorAll(".m-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  function sortVideoList(list) {
    const [by, order] = (el.sortSelect.value || "name:asc").split(":");
    const mul = order === "desc" ? -1 : 1;
    return list.slice().sort((a, b) => {
      if (by === "name") return mul * String(a.name || "").localeCompare(String(b.name || ""), "zh-CN", { numeric: true });
      if (by === "mtime") return mul * ((a.mtime || 0) - (b.mtime || 0));
      if (by === "size") return mul * ((a.size || 0) - (b.size || 0));
      if (by === "duration") return mul * ((a.duration || 0) - (b.duration || 0));
      if (by === "likes") return mul * ((a.likes || 0) - (b.likes || 0));
      return 0;
    });
  }

  function renderVideos(list) {
    state.videosSorted = sortVideoList(list);
    el.videoStats.textContent = `${state.videosSorted.length} 个视频`;
    el.videosEmpty.classList.toggle("hidden", state.videosSorted.length > 0);
    el.videoGrid.innerHTML = "";
    state.videosSorted.forEach((v, idx) => {
      const card = document.createElement("div");
      card.className = "m-vcard";
      const dur = v.duration ? `<span class="m-vcard-dur">${fmtTime(v.duration)}</span>` : "";
      const likes = v.likes ? `<span class="m-vcard-likes">👍 ${v.likes}</span>` : "";
      card.innerHTML = `
        <div class="m-vcard-poster">
          <img loading="lazy" src="${thumbSrc(v)}" alt="" />
          ${likes}${dur}
        </div>
        <div class="m-vcard-title">${escapeHtml(v.name)}</div>
      `;
      card.onclick = () => openPlayer(state.videosSorted, idx, false);
      el.videoGrid.appendChild(card);
    });
  }

  async function openBox(box, refresh = false) {
    state.currentBox = box;
    el.detailTitle.textContent = box.name;
    setPage("box_detail");
    const [by, ord] = (el.sortSelect.value || "name:asc").split(":");
    try {
      const res = await api(`/api/boxes/${box.id}/videos?sort_by=${by}&sort_order=${ord}&refresh=${refresh ? 1 : 0}`);
      state.videosRaw = res.videos || [];
      renderVideos(state.videosRaw);
    } catch (err) {
      toast(err.message);
    }
  }

  async function doGlobalSearch(q) {
    const query = (q || "").trim();
    el.searchClear.classList.toggle("hidden", !query);
    if (!query) {
      if (state.viewMode === "search") setPage("boxes");
      return;
    }
    el.detailTitle.textContent = `搜索: ${query}`;
    setPage("search");
    try {
      const res = await api(`/api/search?q=${encodeURIComponent(query)}`);
      state.videosRaw = res.videos || [];
      renderVideos(state.videosRaw);
    } catch (err) {
      toast(err.message);
    }
  }

  async function loadFavorites() {
    el.segFav.classList.add("active");
    el.segRecent.classList.remove("active");
    setPage("favorites");
    try {
      const res = await api("/api/favorites");
      state.videosRaw = res.videos || [];
      renderVideos(state.videosRaw);
    } catch (err) {
      toast(err.message);
    }
  }

  async function loadRecent() {
    el.segFav.classList.remove("active");
    el.segRecent.classList.add("active");
    setPage("recent");
    try {
      const res = await api("/api/recent");
      state.videosRaw = res.videos || [];
      renderVideos(state.videosRaw);
    } catch (err) {
      toast(err.message);
    }
  }

  async function startRandomFeed() {
    try {
      const res = await api("/api/random-feed");
      const list = res.videos || [];
      if (!list.length) {
        toast("随机池暂无可播放视频");
        switchTab("boxes");
        return;
      }
      const startIdx = Math.floor(Math.random() * list.length);
      openPlayer(list, startIdx, true);
    } catch (err) {
      toast(err.message);
      switchTab("boxes");
    }
  }

  el.btnBackBoxes.onclick = () => {
    state.currentBox = null;
    el.searchInput.value = "";
    el.searchClear.classList.add("hidden");
    setPage("boxes");
  };
  el.btnCoverToggle.onclick = () => {
    prefs.coverMode = !prefs.coverMode;
    localStorage.setItem("vbm_cover", prefs.coverMode ? "1" : "0");
    el.setCover.checked = prefs.coverMode;
    el.btnCoverToggle.classList.toggle("active", prefs.coverMode);
    if (state.viewMode === "boxes") renderBoxes();
    else renderVideos(state.videosRaw);
  };
  el.btnRefresh.onclick = () => loadInitialState(true);
  el.sortSelect.onchange = () => renderVideos(state.videosRaw);
  el.btnPlayAll.onclick = () => {
    if (state.videosSorted.length) openPlayer(state.videosSorted, 0, false);
  };
  el.segFav.onclick = loadFavorites;
  el.segRecent.onclick = loadRecent;

  let _searchTimer = 0;
  el.searchInput.addEventListener("input", () => {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => doGlobalSearch(el.searchInput.value), 260);
  });
  el.searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      clearTimeout(_searchTimer);
      doGlobalSearch(el.searchInput.value);
    }
  });
  el.searchClear.onclick = () => {
    el.searchInput.value = "";
    doGlobalSearch("");
  };

  // ---- Mobile Settings & PWA Install ----
  el.setStream.value = prefs.streamMode;
  el.setPlayMode.value = prefs.playMode;
  el.setCover.checked = prefs.coverMode;

  el.setStream.onchange = () => {
    prefs.streamMode = el.setStream.value;
    localStorage.setItem("vbm_stream", prefs.streamMode);
  };
  el.setPlayMode.onchange = () => {
    prefs.playMode = el.setPlayMode.value;
    localStorage.setItem("vbm_playmode", prefs.playMode);
    el.video.loop = prefs.playMode === "loop";
  };
  el.setCover.onchange = () => {
    prefs.coverMode = el.setCover.checked;
    localStorage.setItem("vbm_cover", prefs.coverMode ? "1" : "0");
    renderBoxes();
  };

  if (isIOS) {
    el.installHint.innerHTML = "苹果手机安装方法：使用 <b>Safari 浏览器</b>打开本页，点底部 <b>分享按钮 ⬆</b> → 选择「<b>添加到主屏幕</b>」，即可像原生 App 一样全屏使用！";
  } else {
    el.installHint.innerHTML = "安卓手机安装方法：在 Chrome / Edge 菜单中点击「<b>添加到主屏幕</b>」或「<b>安装应用</b>」即可生成桌面图标。";
  }

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    el.btnPwaInstall.classList.remove("hidden");
  });
  el.btnPwaInstall.onclick = async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    el.btnPwaInstall.classList.add("hidden");
  };
  el.btnLogout.onclick = async () => {
    await api("/api/mobile/logout", { method: "POST" }).catch(() => {});
    showAuthScreen();
  };

  // ---- Fullscreen Touch Player ----
  function destroyHls() {
    if (state.hls) {
      try { state.hls.destroy(); } catch (_) {}
      state.hls = null;
    }
  }

  function applyVideoTransform() {
    const v = state.queue[state.index];
    const rot = v ? (state.rotations[v.id] || 0) : 0;
    let scale = 1;
    if ((rot === 90 || rot === 270) && el.video.videoWidth && el.video.videoHeight) {
      const box = el.stage.getBoundingClientRect();
      const vw = el.video.videoWidth;
      const vh = el.video.videoHeight;
      const fit1 = Math.min(box.width / vw, box.height / vh);
      const dispW = vw * fit1;
      const dispH = vh * fit1;
      if (dispH > 0 && dispW > 0) {
        scale = Math.min(box.width / dispH, box.height / dispW);
      }
    }
    el.video.style.objectFit = prefs.fitMode;
    el.video.style.transform = `rotate(${rot}deg) scale(${scale.toFixed(3)})`;
    el.pFitTxt.textContent = prefs.fitMode === "cover" ? "铺满" : "适应";
  }

  function shouldUseHls(info) {
    if (prefs.streamMode === "hls") return true;
    if (prefs.streamMode === "raw") return false;
    if (isIOS) {
      const ext = (info.ext || "").toLowerCase();
      const vc = (info.vcodec || "").toLowerCase();
      const ac = (info.acodec || "").toLowerCase();
      const okContainer = [".mp4", ".m4v", ".mov"].includes(ext);
      const okV = ["h264", "hevc", ""].includes(vc);
      const okA = ["aac", "mp3", "alac", "flac", ""].includes(ac);
      return !(okContainer && okV && okA);
    }
    return !info.direct_play;
  }

  function attachSource(info, forceHls, token) {
    destroyHls();
    el.video.pause();
    el.video.removeAttribute("src");
    el.video.load();

    state.usingHls = Boolean(forceHls);
    el.pModeBadge.textContent = state.usingHls ? "HLS转码" : "原画";
    el.loadingPill.classList.remove("hidden");

    const startTime = Number(info.resume_pos || 0);

    if (!state.usingHls) {
      el.video.src = info.raw_url;
      el.video.onerror = () => {
        if (token !== state.loadToken || state.usingHls) return;
        toast("当前格式手机不直接支持，自动切换转码播放...");
        attachSource(info, true, token);
      };
      el.video.onloadedmetadata = () => {
        if (token !== state.loadToken) return;
        if (startTime > 3 && startTime < (el.video.duration || 0) - 2) {
          el.video.currentTime = startTime;
        }
        applyVideoTransform();
      };
      el.video.play().catch(() => {});
      return;
    }

    // HLS mode: native on iOS Safari, hls.js on Android Chrome
    el.video.onerror = null;
    if (isIOS || el.video.canPlayType("application/vnd.apple.mpegurl")) {
      el.video.src = info.hls_url;
      el.video.onloadedmetadata = () => {
        if (token !== state.loadToken) return;
        if (startTime > 3 && startTime < (el.video.duration || 0) - 2) {
          el.video.currentTime = startTime;
        }
        applyVideoTransform();
      };
      el.video.play().catch(() => {});
    } else if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({ maxBufferLength: 20, maxMaxBufferLength: 40 });
      state.hls = hls;
      hls.loadSource(info.hls_url);
      hls.attachMedia(el.video);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (token !== state.loadToken) return;
        if (startTime > 3) el.video.currentTime = startTime;
        el.video.play().catch(() => {});
      });
    } else {
      el.video.src = info.hls_url;
      el.video.play().catch(() => {});
    }
  }

  async function playIndex(idx) {
    if (!state.queue.length) return;
    state.index = (idx + state.queue.length) % state.queue.length;
    const v = state.queue[state.index];
    const token = ++state.loadToken;

    el.pTitle.textContent = v.name || "视频";
    el.pSub.textContent = `${state.index + 1} / ${state.queue.length}${state.randomMode ? " · 🎲 随机刷" : ""}`;
    el.pCur.textContent = "00:00";
    el.pDur.textContent = fmtTime(v.duration || 0);
    el.pSeek.value = 0;
    el.playInd.classList.add("hidden");
    el.video.loop = prefs.playMode === "loop";
    el.video.playbackRate = prefs.speed;
    el.pSpeedTxt.textContent = `${prefs.speed}x`;

    try {
      const info = await api(`/api/video/${v.id}/stream-info`);
      if (token !== state.loadToken) return;
      state.currentInfo = info;
      state.rotations[v.id] = info.rotation || 0;
      el.pFav.classList.toggle("active", Boolean(info.is_favorite));
      el.pFav.querySelector(".m-rail-ico").textContent = info.is_favorite ? "★" : "☆";
      el.pLikeCnt.textContent = String(info.likes || 0);
      el.pCmtCnt.textContent = String(info.comment_count || 0);
      attachSource(info, shouldUseHls(info), token);
    } catch (err) {
      toast(err.message);
    }
  }

  function openPlayer(list, startIndex, isRandom) {
    state.queue = list.slice();
    state.randomMode = Boolean(isRandom);
    state.index = Math.max(0, Math.min(startIndex, state.queue.length - 1));
    if (state.randomMode && state.queue[state.index]) {
      state.randomHistory = [state.queue[state.index].id];
      state.randomPos = 0;
    } else {
      state.randomHistory = [];
      state.randomPos = -1;
    }
    el.playerOverlay.classList.remove("hidden");
    playIndex(state.index);
  }

  function closePlayer() {
    state.loadToken++;
    destroyHls();
    el.video.pause();
    el.video.removeAttribute("src");
    el.video.load();
    el.cmtSheet.classList.add("hidden");
    el.playerOverlay.classList.add("hidden");
    if (state.tab === "random") {
      switchTab("boxes");
    }
  }

  function stepVideo(dir) {
    if (!state.queue.length) return;
    if (!state.randomMode) {
      playIndex(state.index + dir);
      return;
    }
    if (dir < 0 && state.randomPos > 0) {
      state.randomPos--;
      const prevId = state.randomHistory[state.randomPos];
      const idx = state.queue.findIndex((x) => x.id === prevId);
      if (idx >= 0) { playIndex(idx); return; }
    }
    if (dir > 0 && state.randomPos < state.randomHistory.length - 1) {
      state.randomPos++;
      const nextId = state.randomHistory[state.randomPos];
      const idx = state.queue.findIndex((x) => x.id === nextId);
      if (idx >= 0) { playIndex(idx); return; }
    }
    let nextIdx = Math.floor(Math.random() * state.queue.length);
    if (state.queue.length > 1 && nextIdx === state.index) {
      nextIdx = (nextIdx + 1) % state.queue.length;
    }
    state.randomHistory = state.randomHistory.slice(0, state.randomPos + 1);
    state.randomHistory.push(state.queue[nextIdx].id);
    state.randomPos = state.randomHistory.length - 1;
    playIndex(nextIdx);
  }

  el.video.addEventListener("canplay", () => el.loadingPill.classList.add("hidden"));
  el.video.addEventListener("waiting", () => el.loadingPill.classList.remove("hidden"));
  el.video.addEventListener("playing", () => {
    el.loadingPill.classList.add("hidden");
    el.playInd.classList.add("hidden");
  });
  el.video.addEventListener("pause", () => {
    if (!el.playerOverlay.classList.contains("hidden")) el.playInd.classList.remove("hidden");
  });
  el.video.addEventListener("timeupdate", () => {
    if (state.seekDragging) return;
    const dur = el.video.duration || 0;
    const cur = el.video.currentTime || 0;
    el.pCur.textContent = fmtTime(cur);
    if (dur > 0) {
      el.pDur.textContent = fmtTime(dur);
      el.pSeek.value = Math.round((cur / dur) * 1000);
    }
  });
  el.video.addEventListener("ended", () => {
    if (prefs.playMode === "sequence") stepVideo(1);
  });

  el.pSeek.addEventListener("input", () => {
    state.seekDragging = true;
    const dur = el.video.duration || 0;
    if (dur > 0) el.pCur.textContent = fmtTime((Number(el.pSeek.value) / 1000) * dur);
  });
  el.pSeek.addEventListener("change", () => {
    const dur = el.video.duration || 0;
    if (dur > 0) el.video.currentTime = (Number(el.pSeek.value) / 1000) * dur;
    state.seekDragging = false;
  });

  // Touch Swipe + Tap / Double-Tap
  let _touchStartY = 0;
  let _touchStartX = 0;
  let _touchMoved = false;
  let _lastTapAt = 0;
  let _tapTimer = 0;

  el.stage.addEventListener("touchstart", (e) => {
    if (e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet")) return;
    if (e.touches.length !== 1) return;
    _touchStartY = e.touches[0].clientY;
    _touchStartX = e.touches[0].clientX;
    _touchMoved = false;
    el.video.style.transition = "none";
  }, { passive: true });

  el.stage.addEventListener("touchmove", (e) => {
    if (!_touchStartY || e.touches.length !== 1) return;
    if (e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet")) return;
    const dy = e.touches[0].clientY - _touchStartY;
    const dx = e.touches[0].clientX - _touchStartX;
    if (Math.abs(dy) > 10 || Math.abs(dx) > 10) _touchMoved = true;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
      const clamped = Math.max(-140, Math.min(140, dy * 0.45));
      el.video.style.marginTop = `${clamped}px`;
    }
  }, { passive: true });

  el.stage.addEventListener("touchend", (e) => {
    el.video.style.transition = "transform 0.16s ease-out, margin-top 0.18s ease-out";
    el.video.style.marginTop = "0px";
    if (!_touchStartY) return;
    const touch = e.changedTouches[0];
    const dy = touch.clientY - _touchStartY;
    _touchStartY = 0;

    if (_touchMoved && Math.abs(dy) > 65) {
      if (dy < 0) stepVideo(1);
      else stepVideo(-1);
      return;
    }
    if (!_touchMoved && !e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet")) {
      const now = Date.now();
      if (now - _lastTapAt < 280) {
        clearTimeout(_tapTimer);
        _lastTapAt = 0;
        triggerLikeBurst();
      } else {
        _lastTapAt = now;
        _tapTimer = setTimeout(() => {
          if (el.video.paused) el.video.play().catch(() => {});
          else el.video.pause();
        }, 250);
      }
    }
  });

  function triggerLikeBurst() {
    el.heartBurst.classList.remove("hidden");
    el.heartBurst.style.animation = "none";
    el.heartBurst.offsetHeight;
    el.heartBurst.style.animation = "";
    setTimeout(() => el.heartBurst.classList.add("hidden"), 660);
    if (state.allowInteract) el.pLike.click();
  }

  el.pClose.onclick = closePlayer;
  el.pPrev.onclick = () => stepVideo(-1);
  el.pNext.onclick = () => stepVideo(1);
  el.pModeBadge.onclick = () => {
    if (!state.currentInfo) return;
    attachSource(state.currentInfo, !state.usingHls, ++state.loadToken);
  };
  el.pFit.onclick = () => {
    prefs.fitMode = prefs.fitMode === "contain" ? "cover" : "contain";
    applyVideoTransform();
  };
  const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
  el.pSpeed.onclick = () => {
    const idx = (SPEEDS.indexOf(prefs.speed) + 1) % SPEEDS.length;
    prefs.speed = SPEEDS[idx];
    el.video.playbackRate = prefs.speed;
    el.pSpeedTxt.textContent = `${prefs.speed}x`;
  };
  el.pRotate.onclick = async () => {
    const v = state.queue[state.index];
    if (!v) return;
    const nextRot = ((state.rotations[v.id] || 0) + 90) % 360;
    state.rotations[v.id] = nextRot;
    applyVideoTransform();
    if (state.allowInteract) {
      api(`/api/video/${v.id}/rotation`, { method: "PATCH", body: JSON.stringify({ rotation: nextRot }) }).catch(() => {});
    }
  };

  el.pFav.onclick = async () => {
    const v = state.queue[state.index];
    if (!v) return;
    if (!state.allowInteract) { toast("电脑端当前为仅浏览只读模式"); return; }
    try {
      const res = await api(`/api/video/${v.id}/favorite`, { method: "POST", body: JSON.stringify({}) });
      el.pFav.classList.toggle("active", Boolean(res.is_favorite));
      el.pFav.querySelector(".m-rail-ico").textContent = res.is_favorite ? "★" : "☆";
      toast(res.is_favorite ? "已加入收藏夹" : "已取消收藏");
    } catch (err) { toast(err.message); }
  };

  el.pLike.onclick = async () => {
    const v = state.queue[state.index];
    if (!v) return;
    if (!state.allowInteract) { toast("电脑端当前为仅浏览只读模式"); return; }
    try {
      const res = await api(`/api/video/${v.id}/like`, { method: "POST", body: JSON.stringify({ delta: 1 }) });
      el.pLikeCnt.textContent = String(res.likes || 0);
      v.likes = res.likes;
    } catch (err) { toast(err.message); }
  };

  async function openComments() {
    const v = state.queue[state.index];
    if (!v) return;
    el.cmtSheet.classList.remove("hidden");
    el.cmtList.innerHTML = `<div class="m-empty">加载评论中...</div>`;
    try {
      const res = await api(`/api/video/${v.id}/comments`);
      const cmts = res.comments || [];
      el.cmtTotal.textContent = String(cmts.length);
      el.pCmtCnt.textContent = String(cmts.length);
      if (!cmts.length) {
        el.cmtList.innerHTML = `<div class="m-empty">暂无评论，来抢沙发吧</div>`;
      } else {
        el.cmtList.innerHTML = cmts.map((c) => `
          <div class="m-cmt-item">
            <div class="m-cmt-avatar">${escapeHtml(c.avatar || "😎")}</div>
            <div>
              <div class="m-cmt-author">${escapeHtml(c.author || "手机访客")} · ${escapeHtml(c.created_at_str || "")}</div>
              <div class="m-cmt-body">${escapeHtml(c.content)}</div>
            </div>
          </div>
        `).join("");
      }
    } catch (err) {
      el.cmtList.innerHTML = `<div class="m-empty">${escapeHtml(err.message)}</div>`;
    }
  }
  el.pComment.onclick = openComments;
  el.cmtClose.onclick = () => el.cmtSheet.classList.add("hidden");
  el.cmtSend.onclick = async () => {
    const v = state.queue[state.index];
    const content = (el.cmtInput.value || "").trim();
    if (!v || !content) return;
    if (!state.allowInteract) { toast("电脑端当前为仅浏览只读模式"); return; }
    try {
      await api(`/api/video/${v.id}/comments`, {
        method: "POST",
        body: JSON.stringify({ content, author: isIOS ? "iPhone" : "手机端", avatar: "📱" }),
      });
      el.cmtInput.value = "";
      await openComments();
    } catch (err) { toast(err.message); }
  };

  if (state.authenticated) {
    loadInitialState();
  }
})();
