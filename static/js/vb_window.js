/* VideoBox Desktop Custom Frameless Window Chrome Module */
(function () {
  "use strict";

  function sendWinAction(action, extra = {}) {
    if (!window.__VB_DESKTOP_FRAMELESS__) return Promise.resolve(null);
    const winId = window.__VB_WIN_ID__ || "main";
    return fetch("/api/window/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: winId === "main" ? "main" : "secondary", win_id: winId, action, ...extra }),
    }).then((r) => r.json()).catch(() => null);
  }

  function bindPointerGesture(targetEl, thresholdPx, onTrigger) {
    if (!targetEl || typeof onTrigger !== "function") return;
    targetEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.detail > 1) return;
      e.preventDefault();
      const pointerId = e.pointerId;
      const startX = e.screenX;
      const startY = e.screenY;
      let done = false;

      try {
        if (targetEl.setPointerCapture) targetEl.setPointerCapture(pointerId);
      } catch (_) {}

      const cleanup = () => {
        done = true;
        targetEl.removeEventListener("pointermove", onMove);
        targetEl.removeEventListener("pointerup", onEnd);
        targetEl.removeEventListener("pointercancel", onEnd);
        targetEl.removeEventListener("lostpointercapture", onEnd);
        try {
          if (targetEl.hasPointerCapture && targetEl.hasPointerCapture(pointerId)) {
            targetEl.releasePointerCapture(pointerId);
          }
        } catch (_) {}
      };

      const onMove = (ev) => {
        if (done || ev.pointerId !== pointerId) return;
        if ((ev.buttons & 1) !== 1) {
          cleanup();
          return;
        }
        if (Math.abs(ev.screenX - startX) >= thresholdPx || Math.abs(ev.screenY - startY) >= thresholdPx) {
          cleanup();
          onTrigger();
        }
      };

      const onEnd = (ev) => {
        if (done || (ev.pointerId !== undefined && ev.pointerId !== pointerId)) return;
        cleanup();
      };

      targetEl.addEventListener("pointermove", onMove);
      targetEl.addEventListener("pointerup", onEnd);
      targetEl.addEventListener("pointercancel", onEnd);
      targetEl.addEventListener("lostpointercapture", onEnd);
    });
  }

  window.VideoBoxWindow = {
    bindPointerGesture,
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
        bindPointerGesture(tbDrag, 4, () => sendWinAction("drag"));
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
        bindPointerGesture(edgeEl, 2, () => sendWinAction("resize", { edge: edgeEl.dataset.edge }));
      });
    },
  };
})();
