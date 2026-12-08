/* Early, document-scoped PWA install controller. No auth or finance data. */
(function () {
  if (window.__groupExpenseInstall) return;
  const key = "group-expense:install-dismissed:v2";
  const media = window.matchMedia("(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen), (display-mode: window-controls-overlay)");
  const listeners = new Set();
  let prompt = null, installed = false, dismissed = false, busy = false;
  try { dismissed = sessionStorage.getItem(key) === "1"; } catch { /* storage unavailable */ }
  const isInstalled = () => installed || media.matches || navigator.standalone === true;
  const read = () => ({installed: isInstalled(), dismissed, busy, secure: window.isSecureContext,
    canPrompt: Boolean(prompt) && !isInstalled() && window.isSecureContext});
  let snapshot = read();
  function publish() {
    snapshot = read();
    for (const listener of listeners) listener();
  }
  function refresh() {
    if (isInstalled()) prompt = null;
    publish();
  }
  window.addEventListener("beforeinstallprompt", event => {
    if (!window.isSecureContext || isInstalled() || typeof event.prompt !== "function") return;
    event.preventDefault();
    prompt = event;
    publish();
  });
  window.addEventListener("appinstalled", () => {
    installed = true;
    refresh();
  });
  media.addEventListener("change", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  window.__groupExpenseInstall = {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    dismiss() {
      // Dismissing the banner never consumes the native prompt.
      dismissed = true;
      try { sessionStorage.setItem(key, "1"); } catch { /* storage unavailable */ }
      publish();
    },
    async requestInstall() {
      if (busy || isInstalled() || !window.isSecureContext || !prompt) return "unavailable";
      const event = prompt;
      prompt = null;
      busy = true;
      publish();
      try {
        // Invoke in the original click stack; do not await before calling.
        const result = await event.prompt();
        const choice = result?.outcome ? result : await event.userChoice;
        return choice?.outcome === "accepted" ? "accepted" : "dismissed";
      } catch {
        return "error";
      } finally {
        busy = false;
        refresh();
      }
    },
  };
})();
