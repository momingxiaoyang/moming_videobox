/* VideoBox Desktop Custom Frameless Window Chrome Module */
(function () {
  "use strict";

  function sendWinAction(action, extra = {}) {
    if (!window.__VB_DESKTOP_FRAMELESS__) return Promise.resolve(null);
    return fetch("/api/window/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "main", action, ...extra }),
    }).then((r) => r.json()).catch(() => null);
  }

  window.VideoBoxWindow = {
    updateTitlebarText(text) {
      const t = document.getElementById("win-titlebar-text");
      if (t) t.textContent = text || "VideoBox · 视频收纳箱";
    },
    initChrome({ onChromeChange } = {}) {
      window.__vbSetWinChromeState = (isMax, isFs) => {
        document.documentElement.classList.toggle("is-maximized", Boolean(isMax));
        document.documentElement.classList.toggle("is-fullscreen", Boolean(isFs));
        const maxIcon = document.getElementById("win-max-icon");
        if (maxIcon) {
          maxIcon.innerHTML = isMax
            ? '<rect x="3.2" y="1.5" width="7.2" height="7.2" rx="1" fill="none" stroke="currentColor" stroke-width="1.15"/><rect x="1.6" y="3.3" width="7.2" height="7.2" rx="1" fill="#0d0f18" stroke="currentColor" stroke-width="1.15"/>'
            : '<rect x="2" y="2" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/>';
        }
        if (typeof onChromeChange === "function") onChromeChange(isMax, isFs);
      };

      document.addEventListener("fullscreenchange", () => {
        window.__vbSetWinChromeState(
          document.documentElement.classList.contains("is-maximized"),
          Boolean(document.fullscreenElement)
        );
      });

      if (!window.__VB_DESKTOP_FRAMELESS__) return;

      const tbDrag = document.getElementById("win-titlebar-drag");
      if (tbDrag) {
        tbDrag.addEventListener("mousedown", (e) => {
          if (e.button === 0 && e.detail === 1) sendWinAction("drag");
        });
        tbDrag.addEventListener("dblclick", (e) => {
          if (e.button === 0) sendWinAction("toggle_maximize");
        });
      }
      const bMin = document.getElementById("btn-win-min");
      const bMax = document.getElementById("btn-win-max");
      const bCls = document.getElementById("btn-win-close");
      if (bMin) bMin.onclick = () => sendWinAction("minimize");
      if (bMax) bMax.onclick = () => sendWinAction("toggle_maximize");
      if (bCls) bCls.onclick = () => sendWinAction("close");

      document.querySelectorAll("#win-resize-edges [data-edge]").forEach((edgeEl) => {
        edgeEl.addEventListener("mousedown", (e) => {
          if (e.button === 0) {
            e.preventDefault();
            sendWinAction("resize", { edge: edgeEl.dataset.edge });
          }
        });
      });
    },
  };
})();
