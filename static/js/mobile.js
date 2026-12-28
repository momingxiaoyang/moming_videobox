(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

  const prefs = {
    streamMode: localStorage.getItem("vbm_stream") || "auto",
    playMode: localStorage.getItem("vbm_playmode") || "loop",
    coverMode: localStorage.getItem("vbm_cover") === "1",
    speed: 1.0,
    fitMode: "contain",
  };

  const state = {
    authenticated: Boolean(window.__VB_MOBILE_AUTH__),
    allowInteract: Boolean(window.__VB_MOBILE_INTERACT__),
    allowManage: Boolean(window.__VB_MOBILE_MANAGE__),
    allowFileWrite: Boolean(window.__VB_MOBILE_FILE_WRITE__),
    tab: "boxes",
    viewMode: "boxes",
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
    seekDragging: false,
    watchSession: { videoId: null, totalSec: 0, lastTickAt: 0, pendingDelta: 0, countedPlay: false },
    lastSaveAt: 0,
    fsCurrentPath: "",
    fsParentPath: "",
    actionBox: null,
    batchParent: "",
    batchFolders: [],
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
    pcCtrlBar: $("m-pc-ctrl-bar"),
    btnAddBox: $("m-btn-add-box"),
    btnDeepRefresh: $("m-btn-deep-refresh"),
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
    secDesc: $("m-sec-desc"),
    btnLogout: $("m-btn-logout"),
    fsModal: $("m-fs-modal"),
    fsClose: $("m-fs-close"),
    fsUp: $("m-fs-up"),
    fsPathBar: $("m-fs-path-bar"),
    fsList: $("m-fs-list"),
    fsFooter: $("m-fs-footer"),
    fsStats: $("m-fs-stats"),
    fsSub: $("m-fs-sub"),
    fsAddCur: $("m-fs-add-cur"),
    fsBatchScan: $("m-fs-batch-scan"),
    batchSheet: $("m-batch-sheet"),
    batchClose: $("m-batch-close"),
    batchList: $("m-batch-list"),
    batchConfirm: $("m-batch-confirm"),
    baBackdrop: $("m-box-actions-backdrop"),
    baTitle: $("m-ba-title"),
    baClose: $("m-ba-close"),
    baRefresh: $("m-ba-refresh"),
    baPin: $("m-ba-pin"),
    baRandom: $("m-ba-random"),
    baRename: $("m-ba-rename"),
    baUp: $("m-ba-up"),
    baDown: $("m-ba-down"),
    baDelete: $("m-ba-delete"),
    saveBackdrop: $("m-save-backdrop"),
    saveClose: $("m-save-close"),
    saveName: $("m-save-name"),
    saveMeta: $("m-save-meta"),
    saveRawLink: $("m-save-raw-link"),
    saveMp4Link: $("m-save-mp4-link"),
    saveTip: $("m-save-tip"),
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
    pSave: $("m-p-save"),
    pCast: $("m-p-cast"),
    pPip: $("m-p-pip"),
    pNativeFs: $("m-p-nativefs"),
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
    _toastTimer = setTimeout(() => el.toast.classList.add("hidden"), 2400);
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function fmtSize(bytes) {
    if (!bytes) return "0 MB";
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    return `${(bytes / 1024 ** 2).toFixed(0)} MB`;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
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

  function applyPermissionUi() {
    el.pcCtrlBar.classList.toggle("hidden", !state.allowManage);
    el.pCast.classList.toggle("hidden", !state.allowManage);
    const parts = [];
    parts.push("下载保存视频到手机：✅ 已开启");
    parts.push(`收藏/点赞/评论：${state.allowInteract ? "✅ 已开启" : "🔒 仅浏览"}`);
    parts.push(`远程控制电脑收纳箱：${state.allowManage ? "✅ 已开启" : "🔒 未开启"}`);
    el.secDesc.innerHTML = parts.join("<br/>");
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
    el.pinDots.querySelectorAll("span").forEach((d, i) => d.classList.toggle("filled", i < val.length));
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
      state.allowManage = Boolean(res.allow_manage);
      state.allowFileWrite = Boolean(res.allow_file_write);
      el.authScreen.classList.add("hidden");
      el.app.classList.remove("hidden");
      applyPermissionUi();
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
      const data = await api(`/api/state?lite=1${refresh ? "&refresh=1" : ""}`);
      state.boxes = data.boxes || [];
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

  let _boxObs = null;
  function renderBoxes() {
    if (_boxObs) { _boxObs.disconnect(); _boxObs = null; }
    el.boxGrid.innerHTML = "";
    el.boxesEmpty.classList.toggle("hidden", state.boxes.length > 0);
    const total = state.boxes.length;
    if (!total) return;

    const BATCH = 14;
    let rendered = 0;

    const appendBoxes = (target) => {
      const end = Math.min(total, target);
      if (rendered >= end) return;
      const oldSent = el.boxGrid.querySelector(".m-grid-sentinel");
      const frag = document.createDocumentFragment();
      for (let idx = rendered; idx < end; idx++) {
        const box = state.boxes[idx];
        const card = document.createElement("div");
        card.className = "m-box-card";
        const thumbs = (box.preview_thumbs || []).slice(0, 4);
        let thumbsHtml = "";
        for (let i = 0; i < 4; i++) {
          if (thumbs[i]) {
            const src = prefs.coverMode ? `${thumbs[i]}?mode=cover` : thumbs[i];
            thumbsHtml += `<img loading="lazy" decoding="async" src="${src}" alt="" />`;
          } else {
            thumbsHtml += `<div class="m-thumb-ph">🎬</div>`;
          }
        }
        const badges = `${box.pinned ? '<span class="m-box-badge">📌</span>' : ""}${box.in_random !== false ? '<span class="m-box-badge">🎲</span>' : ""}`;
        card.innerHTML = `
          <div class="m-box-badges">${badges}</div>
          ${state.allowManage ? '<button class="m-box-more" title="管理收纳箱">⋯</button>' : ""}
          <div class="m-box-thumbs">${thumbsHtml}</div>
          <div class="m-box-info">
            <div class="m-box-name">${escapeHtml(box.name)}</div>
            <div class="m-box-meta">${box.video_count || 0} 个 · ${fmtSize(box.total_size)}</div>
          </div>
        `;
        const moreBtn = card.querySelector(".m-box-more");
        if (moreBtn) {
          moreBtn.onclick = (e) => { e.stopPropagation(); openBoxActions(box); };
        }
        card.onclick = () => openBox(box);
        frag.appendChild(card);
      }
      rendered = end;
      if (oldSent) {
        el.boxGrid.insertBefore(frag, oldSent);
        if (rendered >= total) { oldSent.remove(); if (_boxObs) { _boxObs.disconnect(); _boxObs = null; } }
      } else {
        el.boxGrid.appendChild(frag);
      }
    };

    appendBoxes(BATCH);
    if (rendered < total) {
      const sent = document.createElement("div");
      sent.className = "m-grid-sentinel";
      sent.style.gridColumn = "1 / -1";
      sent.style.height = "16px";
      el.boxGrid.appendChild(sent);
      _boxObs = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) appendBoxes(rendered + BATCH);
      }, { root: el.pageBoxes.closest(".m-main") || null, rootMargin: "320px" });
      _boxObs.observe(sent);
    }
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
    if (tab === "boxes") setPage("boxes");
    else if (tab === "random") startRandomFeed();
    else if (tab === "library") loadFavorites();
    else if (tab === "settings") setPage("settings");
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

  let _vidObs = null;
  function renderVideos(list) {
    if (_vidObs) { _vidObs.disconnect(); _vidObs = null; }
    state.videosSorted = sortVideoList(list);
    el.videoStats.textContent = `${state.videosSorted.length} 个视频`;
    el.videosEmpty.classList.toggle("hidden", state.videosSorted.length > 0);
    el.videoGrid.innerHTML = "";
    const total = state.videosSorted.length;
    if (!total) return;

    const BATCH = 20;
    let rendered = 0;

    const appendVids = (target) => {
      const end = Math.min(total, target);
      if (rendered >= end) return;
      const oldSent = el.videoGrid.querySelector(".m-grid-sentinel");
      const frag = document.createDocumentFragment();
      for (let idx = rendered; idx < end; idx++) {
        const v = state.videosSorted[idx];
        const card = document.createElement("div");
        card.className = "m-vcard";
        const dur = v.duration ? `<span class="m-vcard-dur">${fmtTime(v.duration)}</span>` : "";
        const likes = v.likes ? `<span class="m-vcard-likes">👍 ${v.likes}</span>` : "";
        card.innerHTML = `
          <div class="m-vcard-poster">
            <img loading="lazy" decoding="async" src="${thumbSrc(v)}" alt="" />
            <button class="m-vcard-save" title="保存到手机">⬇</button>
            ${likes}${dur}
          </div>
          <div class="m-vcard-title">${escapeHtml(v.name)}</div>
        `;
        card.querySelector(".m-vcard-save").onclick = (e) => {
          e.stopPropagation();
          openSaveSheet(v);
        };
        card.onclick = () => openPlayer(state.videosSorted, idx, false);
        frag.appendChild(card);
      }
      rendered = end;
      if (oldSent) {
        el.videoGrid.insertBefore(frag, oldSent);
        if (rendered >= total) { oldSent.remove(); if (_vidObs) { _vidObs.disconnect(); _vidObs = null; } }
      } else {
        el.videoGrid.appendChild(frag);
      }
    };

    appendVids(BATCH);
    if (rendered < total) {
      const sent = document.createElement("div");
      sent.className = "m-grid-sentinel";
      sent.style.gridColumn = "1 / -1";
      sent.style.height = "16px";
      el.videoGrid.appendChild(sent);
      _vidObs = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) appendVids(rendered + BATCH);
      }, { root: el.pageVideos.closest(".m-main") || null, rootMargin: "320px" });
      _vidObs.observe(sent);
    }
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
    } catch (err) { toast(err.message); }
  }

  async function loadRecent() {
    el.segFav.classList.remove("active");
    el.segRecent.classList.add("active");
    setPage("recent");
    try {
      const res = await api("/api/recent");
      state.videosRaw = res.videos || [];
      renderVideos(state.videosRaw);
    } catch (err) { toast(err.message); }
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
      openPlayer(list, Math.floor(Math.random() * list.length), true);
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
    if (e.key === "Enter") { clearTimeout(_searchTimer); doGlobalSearch(el.searchInput.value); }
  });
  el.searchClear.onclick = () => { el.searchInput.value = ""; doGlobalSearch(""); };

  // ---- PC Control: Folder Picker, Batch Import, Deep Refresh & Box Actions ----
  async function loadPcDir(pathStr = "") {
    el.fsList.innerHTML = `<div class="m-empty">正在读取电脑目录...</div>`;
    try {
      const res = await api(`/api/mobile/fs/list?path=${encodeURIComponent(pathStr)}`);
      state.fsCurrentPath = res.current_path || "";
      state.fsParentPath = res.parent_path || "";
      el.fsPathBar.textContent = state.fsCurrentPath || "电脑磁盘与快捷目录";
      el.fsUp.disabled = !state.fsCurrentPath;
      el.fsFooter.classList.toggle("hidden", !state.fsCurrentPath);
      el.fsStats.textContent = `当前目录：${res.direct_video_count || 0} 个视频，${(res.dirs || []).length} 个子文件夹`;

      el.fsList.innerHTML = "";
      if (!res.dirs || !res.dirs.length) {
        el.fsList.innerHTML = `<div class="m-empty">此目录下无子文件夹</div>`;
        return;
      }
      res.dirs.forEach((d) => {
        const btn = document.createElement("button");
        btn.className = "m-fs-item";
        btn.textContent = d.kind === "dir" ? `📁 ${d.name}` : d.name;
        btn.onclick = () => loadPcDir(d.path);
        el.fsList.appendChild(btn);
      });
    } catch (err) {
      el.fsList.innerHTML = `<div class="m-empty">${escapeHtml(err.message)}</div>`;
    }
  }

  el.btnAddBox.onclick = () => {
    el.fsModal.classList.remove("hidden");
    loadPcDir("");
  };
  el.fsClose.onclick = () => el.fsModal.classList.add("hidden");
  el.fsUp.onclick = () => loadPcDir(state.fsParentPath || "");
  el.fsAddCur.onclick = async () => {
    if (!state.fsCurrentPath) return;
    try {
      const res = await api("/api/boxes", {
        method: "POST",
        body: JSON.stringify({ path: state.fsCurrentPath, include_subfolders: el.fsSub.checked }),
      });
      toast(`已添加收纳箱: ${res.box.name}`);
      el.fsModal.classList.add("hidden");
      await loadInitialState(false);
    } catch (err) { toast(err.message); }
  };
  el.fsBatchScan.onclick = async () => {
    if (!state.fsCurrentPath) return;
    try {
      const res = await api("/api/boxes/batch-preview", {
        method: "POST",
        body: JSON.stringify({ path: state.fsCurrentPath }),
      });
      const subs = res.subfolders || [];
      if (!subs.length) {
        toast("该目录下方没有发现包含视频的子文件夹");
        return;
      }
      state.batchFolders = subs;
      el.batchList.innerHTML = subs.map((sf, i) => `
        <label class="m-batch-item">
          <span><input type="checkbox" class="m-batch-chk" data-i="${i}" ${sf.already_added ? "" : "checked"} /> 📁 ${escapeHtml(sf.name)}</span>
          <small style="color:var(--text-dim)">${sf.video_count}个${sf.already_added ? " · 已存在" : ""}</small>
        </label>
      `).join("");
      el.batchSheet.classList.remove("hidden");
    } catch (err) { toast(err.message); }
  };
  el.batchClose.onclick = () => el.batchSheet.classList.add("hidden");
  el.batchConfirm.onclick = async () => {
    const picked = [];
    el.batchList.querySelectorAll(".m-batch-chk:checked").forEach((chk) => {
      const item = state.batchFolders[Number(chk.dataset.i)];
      if (item) picked.push({ path: item.path, name: item.name });
    });
    if (!picked.length) { toast("请至少勾选一个子文件夹"); return; }
    try {
      const res = await api("/api/boxes/batch", {
        method: "POST",
        body: JSON.stringify({ folders: picked, include_subfolders: el.fsSub.checked }),
      });
      toast(`批量导入完成：新增 ${res.count} 个收纳箱`);
      el.batchSheet.classList.add("hidden");
      el.fsModal.classList.add("hidden");
      await loadInitialState(false);
    } catch (err) { toast(err.message); }
  };

  el.btnDeepRefresh.onclick = async () => {
    toast("正在深度扫描电脑父目录新增文件夹...");
    try {
      const res = await api("/api/boxes/deep-refresh", { method: "POST", body: JSON.stringify({ min_videos: 1 }) });
      const addedCnt = (res.added || []).length;
      toast(addedCnt ? `深度刷新发现并新增 ${addedCnt} 个收纳箱！` : "深度刷新完成，暂无新文件夹");
      await loadInitialState(true);
    } catch (err) { toast(err.message); }
  };

  function openBoxActions(box) {
    state.actionBox = box;
    el.baTitle.textContent = box.name;
    el.baPin.textContent = box.pinned ? "📌 取消置顶" : "📌 置顶收纳箱";
    el.baRandom.textContent = box.in_random !== false ? "🎲 从随机刷中移除" : "🎲 加入随机刷";
    el.baBackdrop.classList.remove("hidden");
  }
  el.baClose.onclick = () => el.baBackdrop.classList.add("hidden");
  el.baBackdrop.onclick = (e) => { if (e.target === el.baBackdrop) el.baBackdrop.classList.add("hidden"); };

  el.baRefresh.onclick = async () => {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    await openBox(b, true);
    toast(`已刷新 ${b.name}`);
  };
  el.baPin.onclick = async () => {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    await api(`/api/boxes/${b.id}/pin`, { method: "POST", body: JSON.stringify({ pinned: !b.pinned }) });
    await loadInitialState(false);
  };
  el.baRandom.onclick = async () => {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    await api(`/api/boxes/${b.id}/random`, { method: "POST", body: JSON.stringify({ in_random: b.in_random === false }) });
    await loadInitialState(false);
  };
  el.baRename.onclick = async () => {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    const next = window.prompt("输入新的收纳箱名称：", b.name);
    if (!next || !next.trim()) return;
    try {
      await api(`/api/boxes/${b.id}`, { method: "PATCH", body: JSON.stringify({ name: next.trim() }) });
      await loadInitialState(false);
    } catch (err) { toast(err.message); }
  };
  async function moveBoxOrder(delta) {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    const ids = state.boxes.map((x) => x.id);
    const idx = ids.indexOf(b.id);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= ids.length) return;
    [ids[idx], ids[targetIdx]] = [ids[targetIdx], ids[idx]];
    await api("/api/boxes/reorder", { method: "PUT", body: JSON.stringify({ order: ids }) });
    await loadInitialState(false);
  }
  el.baUp.onclick = () => moveBoxOrder(-1);
  el.baDown.onclick = () => moveBoxOrder(1);
  el.baDelete.onclick = async () => {
    const b = state.actionBox;
    el.baBackdrop.classList.add("hidden");
    if (!b) return;
    if (!window.confirm(`确定将「${b.name}」从收纳箱列表中移出？（不会删除电脑本地文件）`)) return;
    await api(`/api/boxes/${b.id}`, { method: "DELETE" });
    await loadInitialState(false);
    toast(`已移出 ${b.name}`);
  };

  // ---- Save Video to Phone Sheet ----
  function openSaveSheet(v) {
    if (!v) return;
    const ext = (v.ext || "").toLowerCase();
    el.saveName.textContent = v.name || "视频";
    el.saveMeta.textContent = `原格式：${ext || "视频"} · 大小：${fmtSize(v.size || 0)}`;
    el.saveRawLink.href = `/api/video/${v.id}/download`;
    const isMp4Friendly = [".mp4", ".m4v", ".mov"].includes(ext);
    if (!isMp4Friendly) {
      el.saveMp4Link.href = `/api/video/${v.id}/download?format=mp4`;
      el.saveMp4Link.classList.remove("hidden");
    } else {
      el.saveMp4Link.classList.add("hidden");
    }
    el.saveTip.innerHTML = isIOS
      ? "<b>iPhone 保存方法：</b>点击下载后，在 Safari 地址栏点蓝色 <b>⬇</b> → 打开已下载视频 → 点左下角 <b>分享 ⬆</b> → 选择「<b>存储视频</b>」即可存入手机相册（或存在「文件」App）。"
      : "<b>安卓保存方法：</b>点击即可通过浏览器高速下载到手机 <code>Download</code> 文件夹，系统相册会自动收录。";
    el.saveBackdrop.classList.remove("hidden");
  }
  el.saveClose.onclick = () => el.saveBackdrop.classList.add("hidden");
  el.saveBackdrop.onclick = (e) => { if (e.target === el.saveBackdrop) el.saveBackdrop.classList.add("hidden"); };
  el.saveRawLink.onclick = () => { toast("开始下载原视频..."); setTimeout(() => el.saveBackdrop.classList.add("hidden"), 700); };
  el.saveMp4Link.onclick = () => { toast("电脑端正在打包通用 MP4，稍后自动弹出下载..."); setTimeout(() => el.saveBackdrop.classList.add("hidden"), 1100); };

  // ---- Mobile Settings & PWA Install ----
  el.setStream.value = prefs.streamMode;
  el.setPlayMode.value = prefs.playMode;
  el.setCover.checked = prefs.coverMode;

  el.setStream.onchange = () => { prefs.streamMode = el.setStream.value; localStorage.setItem("vbm_stream", prefs.streamMode); };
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

  el.installHint.innerHTML = isIOS
    ? "苹果手机安装方法：使用 <b>Safari 浏览器</b>打开本页，点底部 <b>分享按钮 ⬆</b> → 选择「<b>添加到主屏幕</b>」，即可像原生 App 一样全屏使用！"
    : "安卓手机安装方法：在 Chrome / Edge 菜单中点击「<b>添加到主屏幕</b>」或「<b>安装应用</b>」即可生成桌面图标。";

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
    if (state.hls) { try { state.hls.destroy(); } catch (_) {} state.hls = null; }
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
      if (dispH > 0 && dispW > 0) scale = Math.min(box.width / dispH, box.height / dispW);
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
      return !([".mp4", ".m4v", ".mov"].includes(ext) && ["h264", "hevc", ""].includes(vc) && ["aac", "mp3", "alac", "flac", ""].includes(ac));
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
        if (startTime > 3 && startTime < (el.video.duration || 0) - 2) el.video.currentTime = startTime;
        applyVideoTransform();
      };
      el.video.play().catch(() => {});
      return;
    }

    el.video.onerror = null;
    if (isIOS || el.video.canPlayType("application/vnd.apple.mpegurl")) {
      el.video.src = info.hls_url;
      el.video.onloadedmetadata = () => {
        if (token !== state.loadToken) return;
        if (startTime > 3 && startTime < (el.video.duration || 0) - 2) el.video.currentTime = startTime;
        applyVideoTransform();
      };
      el.video.play().catch(() => {});
      return;
    }

    const startHlsJs = () => {
      if (token !== state.loadToken) return;
      if (window.Hls && window.Hls.isSupported()) {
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
    };

    if (window.Hls) {
      startHlsJs();
    } else {
      const s = document.createElement("script");
      s.src = "/static/vendor/hls.min.js";
      s.onload = startHlsJs;
      s.onerror = startHlsJs;
      document.head.appendChild(s);
    }
  }

  async function playIndex(idx) {
    if (!state.queue.length) return;
    state.index = (idx + state.queue.length) % state.queue.length;
    const v = state.queue[state.index];
    const token = ++state.loadToken;
    el.pTitle.textContent = v.name || "视频";
    state.watchSession = { videoId: v.id, totalSec: 0, lastTickAt: 0, pendingDelta: 0, countedPlay: false };
    syncMediaSessionMeta(v);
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
    } catch (err) { toast(err.message); }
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

  function flushMobileWatch(ended = false) {
    const ws = state.watchSession;
    const v = state.queue[state.index];
    if (!v || !ws || ws.videoId !== v.id) return;
    const now = performance.now();
    if (!el.video.paused && ws.lastTickAt > 0) {
      const dt = Math.min(5.0, Math.max(0, (now - ws.lastTickAt) / 1000));
      ws.totalSec += dt;
      ws.pendingDelta += dt;
    }
    ws.lastTickAt = el.video.paused ? 0 : now;
    if (!ended && ws.pendingDelta < 0.5 && ws.countedPlay) return;
    const watchDelta = ws.pendingDelta;
    const sessWatch = ws.totalSec;
    const countPlay = !ws.countedPlay && (sessWatch >= 1 || ended);
    ws.pendingDelta = 0;
    if (countPlay) ws.countedPlay = true;
    fetch(`/api/video/${v.id}/progress`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pos: el.video.currentTime || 0,
        duration: el.video.duration || 0,
        ended: Boolean(ended),
        record_recent: true,
        watch_delta: Number(watchDelta.toFixed(2)),
        session_watch_sec: Number(sessWatch.toFixed(2)),
        count_play: countPlay,
      }),
      keepalive: true,
    }).catch(() => {});
  }

  // ---- iOS MediaSession, PiP & Background Playback ----
  let _mediaHandlersBound = false;
  let _lastPosSyncAt = 0;

  function resolveAbsUrl(relUrl) {
    try {
      return new URL(relUrl, window.location.origin).href;
    } catch {
      return relUrl;
    }
  }

  function isInPip() {
    try {
      if (document.pictureInPictureElement === el.video) return true;
      if (typeof el.video.webkitPresentationMode === "string") {
        return el.video.webkitPresentationMode === "picture-in-picture";
      }
    } catch {}
    return false;
  }

  function syncPipButton() {
    if (!el.pPip) return;
    const supported =
      (typeof el.video.webkitSupportsPresentationMode === "function" &&
        el.video.webkitSupportsPresentationMode("picture-in-picture")) ||
      Boolean(document.pictureInPictureEnabled && typeof el.video.requestPictureInPicture === "function");
    el.pPip.classList.toggle("active", isInPip());
    el.pPip.title = supported ? "画中画悬浮/后台继续播放" : "开始播放后可点击开启画中画";
  }

  async function togglePip() {
    try {
      if (
        typeof el.video.webkitSupportsPresentationMode === "function" &&
        el.video.webkitSupportsPresentationMode("picture-in-picture")
      ) {
        const next = el.video.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture";
        el.video.webkitSetPresentationMode(next);
        syncPipButton();
        return;
      }
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        syncPipButton();
        return;
      }
      if (document.pictureInPictureEnabled && typeof el.video.requestPictureInPicture === "function") {
        if (el.video.readyState < 1) {
          toast("视频加载中，请稍候再点画中画");
          return;
        }
        await el.video.requestPictureInPicture();
        syncPipButton();
        return;
      }
      toast("当前模式暂不支持画中画，请点「⛶ 原生」后上滑回桌面");
    } catch {
      toast("开启画中画失败，可尝试点「⛶ 原生」播放");
    }
  }

  function enterNativeFullscreen() {
    try {
      if (typeof el.video.webkitEnterFullscreen === "function") {
        el.video.webkitEnterFullscreen();
        return;
      }
      if (typeof el.video.requestFullscreen === "function") {
        el.video.requestFullscreen().catch(() => {});
        return;
      }
      toast("当前浏览器不支持原生全屏");
    } catch {
      toast("进入原生播放器失败");
    }
  }

  function syncMediaSessionPlayback() {
    if (!("mediaSession" in navigator)) return;
    try {
      if (el.playerOverlay.classList.contains("hidden")) {
        navigator.mediaSession.playbackState = "none";
      } else {
        navigator.mediaSession.playbackState = el.video.paused ? "paused" : "playing";
      }
    } catch {}
  }

  function syncMediaSessionPosition(force = false) {
    if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
    const now = performance.now();
    if (!force && now - _lastPosSyncAt < 900) return;
    const dur = el.video.duration;
    const cur = el.video.currentTime || 0;
    if (!Number.isFinite(dur) || dur <= 0) return;
    _lastPosSyncAt = now;
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        playbackRate: el.video.playbackRate || 1.0,
        position: Math.min(Math.max(0, cur), dur),
      });
    } catch {}
  }

  function bindMediaSessionHandlers() {
    if (_mediaHandlersBound || !("mediaSession" in navigator)) return;
    _mediaHandlersBound = true;
    const ms = navigator.mediaSession;
    const safeHandle = (action, fn) => {
      try { ms.setActionHandler(action, fn); } catch {}
    };
    safeHandle("play", () => {
      el.video.play().catch(() => {});
      syncMediaSessionPlayback();
    });
    safeHandle("pause", () => {
      el.video.pause();
      syncMediaSessionPlayback();
    });
    safeHandle("stop", () => {
      el.video.pause();
      syncMediaSessionPlayback();
    });
    safeHandle("seekbackward", (details) => {
      const step = (details && details.seekOffset) || 10;
      el.video.currentTime = Math.max(0, (el.video.currentTime || 0) - step);
      syncMediaSessionPosition(true);
    });
    safeHandle("seekforward", (details) => {
      const step = (details && details.seekOffset) || 10;
      const dur = Number.isFinite(el.video.duration) ? el.video.duration : Infinity;
      el.video.currentTime = Math.min(dur, (el.video.currentTime || 0) + step);
      syncMediaSessionPosition(true);
    });
    safeHandle("seekto", (details) => {
      if (details && typeof details.seekTime === "number") {
        if (details.fastSeek && typeof el.video.fastSeek === "function") {
          el.video.fastSeek(details.seekTime);
        } else {
          el.video.currentTime = details.seekTime;
        }
        syncMediaSessionPosition(true);
      }
    });
    safeHandle("previoustrack", () => {
      if (state.queue.length > 1) stepVideo(-1);
      else el.video.currentTime = 0;
    });
    safeHandle("nexttrack", () => {
      if (state.queue.length > 1) stepVideo(1);
    });
  }

  function syncMediaSessionMeta(v) {
    if (!("mediaSession" in navigator) || !v) return;
    bindMediaSessionHandlers();
    const box = state.boxes.find((b) => b.id === v.box_id);
    const artUrl = resolveAbsUrl(thumbSrc(v));
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: v.name || "VideoBox 视频",
        artist: (box && box.name) || "VideoBox 手机伴侣",
        album: "VideoBox",
        artwork: [{ src: artUrl }],
      });
    } catch {}
    syncMediaSessionPlayback();
  }

  function closePlayer() {
    flushMobileWatch(false);
    state.loadToken++;
    destroyHls();
    try {
      if (typeof el.video.webkitSetPresentationMode === "function" &&
          el.video.webkitPresentationMode === "picture-in-picture") {
        el.video.webkitSetPresentationMode("inline");
      } else if (document.pictureInPictureElement === el.video) {
        document.exitPictureInPicture().catch(() => {});
      }
    } catch {}
    el.video.pause();
    el.video.removeAttribute("src");
    el.video.load();
    el.cmtSheet.classList.add("hidden");
    el.playerOverlay.classList.add("hidden");
    syncPipButton();
    syncMediaSessionPlayback();
    if (state.tab === "random") switchTab("boxes");
  }

  function stepVideo(dir) {
    flushMobileWatch(false);
    if (!state.queue.length) return;
    if (!state.randomMode) { playIndex(state.index + dir); return; }
    if (dir < 0 && state.randomPos > 0) {
      state.randomPos--;
      const idx = state.queue.findIndex((x) => x.id === state.randomHistory[state.randomPos]);
      if (idx >= 0) { playIndex(idx); return; }
    }
    if (dir > 0 && state.randomPos < state.randomHistory.length - 1) {
      state.randomPos++;
      const idx = state.queue.findIndex((x) => x.id === state.randomHistory[state.randomPos]);
      if (idx >= 0) { playIndex(idx); return; }
    }
    let nextIdx = Math.floor(Math.random() * state.queue.length);
    if (state.queue.length > 1 && nextIdx === state.index) nextIdx = (nextIdx + 1) % state.queue.length;
    state.randomHistory = state.randomHistory.slice(0, state.randomPos + 1);
    state.randomHistory.push(state.queue[nextIdx].id);
    state.randomPos = state.randomHistory.length - 1;
    playIndex(nextIdx);
  }

  el.video.addEventListener("canplay", () => {
    el.loadingPill.classList.add("hidden");
    syncPipButton();
  });
  el.video.addEventListener("loadedmetadata", () => {
    syncPipButton();
    syncMediaSessionPosition(true);
  });
  el.video.addEventListener("waiting", () => el.loadingPill.classList.remove("hidden"));
  el.video.addEventListener("playing", () => {
    el.loadingPill.classList.add("hidden");
    el.playInd.classList.add("hidden");
    if (state.watchSession) state.watchSession.lastTickAt = performance.now();
    syncPipButton();
    syncMediaSessionPlayback();
    syncMediaSessionPosition(true);
  });
  el.video.addEventListener("pause", () => {
    flushMobileWatch(false);
    if (!el.playerOverlay.classList.contains("hidden")) el.playInd.classList.remove("hidden");
    syncMediaSessionPlayback();
    syncMediaSessionPosition(true);
  });
  el.video.addEventListener("ratechange", () => syncMediaSessionPosition(true));
  el.video.addEventListener("webkitpresentationmodechanged", () => {
    syncPipButton();
    syncMediaSessionPlayback();
  });
  el.video.addEventListener("enterpictureinpicture", syncPipButton);
  el.video.addEventListener("leavepictureinpicture", () => {
    syncPipButton();
    syncMediaSessionPlayback();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !el.playerOverlay.classList.contains("hidden")) {
      syncMediaSessionPlayback();
      syncMediaSessionPosition(true);
    }
  });
  el.video.addEventListener("timeupdate", () => {
    const now = performance.now();
    if (!el.video.paused && state.watchSession && state.watchSession.videoId === (state.queue[state.index] && state.queue[state.index].id)) {
      if (state.watchSession.lastTickAt > 0) {
        const dt = Math.min(5.0, Math.max(0, (now - state.watchSession.lastTickAt) / 1000));
        state.watchSession.totalSec += dt;
        state.watchSession.pendingDelta += dt;
      }
      state.watchSession.lastTickAt = now;
      if (now - state.lastSaveAt >= 4000) {
        state.lastSaveAt = now;
        flushMobileWatch(false);
      }
    }
    syncMediaSessionPosition(false);
    if (state.seekDragging) return;
    const dur = el.video.duration || 0;
    const cur = el.video.currentTime || 0;
    el.pCur.textContent = fmtTime(cur);
    if (dur > 0) { el.pDur.textContent = fmtTime(dur); el.pSeek.value = Math.round((cur / dur) * 1000); }
  });
  el.video.addEventListener("ended", () => {
    flushMobileWatch(true);
    syncMediaSessionPlayback();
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

  let _touchStartY = 0, _touchStartX = 0, _touchMoved = false, _lastTapAt = 0, _tapTimer = 0;
  el.stage.addEventListener("touchstart", (e) => {
    if (e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet") || e.touches.length !== 1) return;
    _touchStartY = e.touches[0].clientY;
    _touchStartX = e.touches[0].clientX;
    _touchMoved = false;
    el.video.style.transition = "none";
  }, { passive: true });
  el.stage.addEventListener("touchmove", (e) => {
    if (!_touchStartY || e.touches.length !== 1 || e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet")) return;
    const dy = e.touches[0].clientY - _touchStartY;
    const dx = e.touches[0].clientX - _touchStartX;
    if (Math.abs(dy) > 10 || Math.abs(dx) > 10) _touchMoved = true;
    if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > 12) {
      el.video.style.marginTop = `${Math.max(-140, Math.min(140, dy * 0.45))}px`;
    }
  }, { passive: true });
  el.stage.addEventListener("touchend", (e) => {
    el.video.style.transition = "transform 0.16s ease-out, margin-top 0.18s ease-out";
    el.video.style.marginTop = "0px";
    if (!_touchStartY) return;
    const dy = e.changedTouches[0].clientY - _touchStartY;
    _touchStartY = 0;
    if (_touchMoved && Math.abs(dy) > 65) { if (dy < 0) stepVideo(1); else stepVideo(-1); return; }
    if (!_touchMoved && !e.target.closest(".m-p-top, .m-p-rail, .m-p-bottom, .m-sheet")) {
      const now = Date.now();
      if (now - _lastTapAt < 280) {
        clearTimeout(_tapTimer); _lastTapAt = 0;
        el.heartBurst.classList.remove("hidden");
        el.heartBurst.style.animation = "none"; el.heartBurst.offsetHeight; el.heartBurst.style.animation = "";
        setTimeout(() => el.heartBurst.classList.add("hidden"), 660);
        if (state.allowInteract) el.pLike.click();
      } else {
        _lastTapAt = now;
        _tapTimer = setTimeout(() => { if (el.video.paused) el.video.play().catch(() => {}); else el.video.pause(); }, 250);
      }
    }
  });

  el.pClose.onclick = closePlayer;
  if (el.pPip) el.pPip.onclick = togglePip;
  if (el.pNativeFs) el.pNativeFs.onclick = enterNativeFullscreen;
  el.pPrev.onclick = () => stepVideo(-1);
  el.pNext.onclick = () => stepVideo(1);
  el.pModeBadge.onclick = () => { if (state.currentInfo) attachSource(state.currentInfo, !state.usingHls, ++state.loadToken); };
  el.pSave.onclick = () => { if (state.queue[state.index]) openSaveSheet(state.queue[state.index]); };
  el.pCast.onclick = async () => {
    const v = state.queue[state.index];
    if (!v) return;
    try {
      await api("/api/mobile/pc/play", { method: "POST", body: JSON.stringify({ video_id: v.id }) });
      toast("已推送至电脑端 VideoBox 立即播放！");
    } catch (err) { toast(err.message); }
  };
  el.pFit.onclick = () => { prefs.fitMode = prefs.fitMode === "contain" ? "cover" : "contain"; applyVideoTransform(); };
  const SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
  el.pSpeed.onclick = () => {
    prefs.speed = SPEEDS[(SPEEDS.indexOf(prefs.speed) + 1) % SPEEDS.length];
    el.video.playbackRate = prefs.speed;
    el.pSpeedTxt.textContent = `${prefs.speed}x`;
  };
  el.pRotate.onclick = () => {
    const v = state.queue[state.index];
    if (!v) return;
    const nextRot = ((state.rotations[v.id] || 0) + 90) % 360;
    state.rotations[v.id] = nextRot;
    applyVideoTransform();
    if (state.allowInteract) api(`/api/video/${v.id}/rotation`, { method: "PATCH", body: JSON.stringify({ rotation: nextRot }) }).catch(() => {});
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
      el.cmtList.innerHTML = cmts.length
        ? cmts.map((c) => `
          <div class="m-cmt-item">
            <div class="m-cmt-avatar">${escapeHtml(c.avatar || "😎")}</div>
            <div>
              <div class="m-cmt-author">${escapeHtml(c.author || "手机访客")} · ${escapeHtml(c.created_at_str || "")}</div>
              <div class="m-cmt-body">${escapeHtml(c.content)}</div>
            </div>
          </div>`).join("")
        : `<div class="m-empty">暂无评论，来抢沙发吧</div>`;
    } catch (err) { el.cmtList.innerHTML = `<div class="m-empty">${escapeHtml(err.message)}</div>`; }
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

  applyPermissionUi();
  if (state.authenticated) {
    loadInitialState();
  }
})();
