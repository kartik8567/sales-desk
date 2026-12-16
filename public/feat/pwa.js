// Install the Sales Desk as a phone app. Registers the service worker (/sw.js), shows an "Install the Sales Desk app" card on Home
// (Android/desktop Chrome: an Install button; iPhone: "Share → Add to Home Screen"), an offline banner, and SD.notify(): call-back
// reminders shown through the service worker, which is the only way Chrome on Android shows them (new Notification() is refused there).
// Notifications while the app is closed (Web Push) are feat/push.js; this file only shows reminders from the open app.

const KEY_DISMISS = "sd_fx_pwa_dismissed";
export const DISMISS_DAYS = 30;

/** which install card to show: "prompt" (Install button), "ios" (Share → Add to Home Screen) or "none" */
export function installCard({ standalone, installed, dismissedAt, now = Date.now(), canPrompt, ios }) {
  if (standalone || installed) return "none";
  if (dismissedAt && now - dismissedAt < DISMISS_DAYS * 86400000) return "none";
  return canPrompt ? "prompt" : ios ? "ios" : "none";
}
/** iPhone or iPad (iPadOS says it is a Mac, but has a touch screen) */
export const isIos = (ua, touchPoints = 0) => /iphone|ipad|ipod/i.test(ua || "") || (/macintosh/i.test(ua || "") && touchPoints > 1);
/** the offline line: leads already on screen stay; nothing can be saved until the internet is back */
export const offlineText = (hasData) => (hasData ? "Offline — showing saved data. Saves will not go through until the internet is back."
  : "Offline — your leads will load when the internet is back.");
/** notification options: the app icon, a buzz, a fresh alert when the same lead is reminded again, and where a tap opens the app */
export function notifyOptions(opts = {}) {
  const o = { icon: "/icons/icon-192.png", vibrate: [200, 100, 200], ...opts, data: { url: "/#calls", ...(opts.data || {}) } };
  if (o.tag && o.renotify === undefined) o.renotify = true;
  if (!o.icon || /\/logo\.png$/.test(o.icon)) o.icon = "/icons/icon-192.png"; // the wide logo looks squashed in a round icon
  return o;
}

// ---------------------------------------------------------------- browser part

const CSS = `
.fx-pwa-card { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; background: #fff; border: 1px solid var(--line); border-left: 4px solid var(--brand); border-radius: 12px; padding: 14px 16px; margin-bottom: 18px; }
.fx-pwa-card img { width: 48px; height: 48px; border-radius: 12px; border: 1px solid var(--line); flex: none; }
.fx-pwa-txt { flex: 1 1 220px; min-width: 0; } .fx-pwa-txt b { display: block; font-size: 15px; } .fx-pwa-txt span { display: block; color: var(--muted); font-size: 13px; }
.fx-pwa-acts { display: flex; gap: 8px; } .fx-pwa-share { display: inline-block; vertical-align: -3px; color: var(--info, #1d4ed8); }
.fx-pwa-off { margin: 12px 24px 0; padding: 10px 14px; border-radius: 8px; background: var(--warn-soft, #fff4dd); color: #5c3600; font-weight: 600; }
.fx-pwa-off.fx-pwa-float { position: fixed; top: 0; left: 0; right: 0; margin: 0; border-radius: 0; z-index: 50; text-align: center; }
@media (max-width: 900px) {
  .fx-pwa-acts { width: 100%; } .fx-pwa-acts .btn { flex: 1; min-height: 44px; }
  .fx-pwa-off { margin: 10px 12px 0; }
}
`;
const SHARE = `<svg class="fx-pwa-share" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-label="Share"><path d="M12 3v12M8 7l4-4 4 4M6 11H5v10h14V11h-1"/></svg>`;
const P = { deferred: null, installed: false, reg: null, clicks: new Map() };
const ls = {
  get: (k) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } },
  set: (k, v) => { try { localStorage.setItem(k, String(v)); } catch { /* private mode */ } },
};
const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;

function cardHtml() {
  const kind = installCard({ standalone: standalone(), installed: P.installed, dismissedAt: ls.get(KEY_DISMISS), canPrompt: !!P.deferred, ios: isIos(navigator.userAgent, navigator.maxTouchPoints) });
  if (kind === "none") return "";
  const how = kind === "prompt" ? "Opens from your home screen like any app: full screen, faster, no browser bar."
    : `In Safari, tap Share ${SHARE} → <b>Add to Home Screen</b>.`;
  return `<section class="fx-pwa-card" aria-label="Install the Sales Desk app"><img src="/icons/icon-192.png" alt="">
    <div class="fx-pwa-txt"><b>Install the Sales Desk app</b><span>${how}</span>
      <span>Installed, it can buzz your phone for new leads and call-backs even when it is closed.</span></div>
    <div class="fx-pwa-acts">${kind === "prompt" ? '<button type="button" class="btn btn-primary" data-fx-pwa="install">Install</button>' : ""}
      <button type="button" class="btn btn-ghost" data-fx-pwa="dismiss">${kind === "prompt" ? "Not now" : "Got it"}</button></div></section>`;
}
/** redraw Home only when nothing is being typed there */
function redrawHome() { const SD = window.SD; if (SD && SD.S.data && SD.S.route.view === "home" && !SD.S.form && !SD.S.add) SD.render(); }

/** show a reminder: through the service worker when it is running, else the page's own Notification. Resolves true if shown. */
export async function notify(title, opts = {}, onClick) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted") return false;
  const o = notifyOptions(opts);
  if (onClick && o.tag) P.clicks.set(o.tag, onClick);
  try {
    const reg = P.reg && P.reg.active ? P.reg : navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.active && reg.showNotification) { await reg.showNotification(title, o); return true; }
  } catch { /* fall back to the page's own notification */ }
  try {
    const n = new Notification(title, o);
    n.onclick = () => { window.focus(); n.close(); if (o.tag) P.clicks.delete(o.tag); if (onClick) onClick(); };
    return true;
  } catch { return false; }
}

function offlineBar() {
  const SD = window.SD, app = document.getElementById("app"), main = document.getElementById("main");
  let el = document.getElementById("fx-pwa-off");
  if (navigator.onLine !== false) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "fx-pwa-off"; el.setAttribute("role", "status"); }
  const inApp = app && !app.hidden && main;
  el.className = "fx-pwa-off" + (inApp ? "" : " fx-pwa-float");
  el.textContent = offlineText(!!(SD && SD.S.data));
  if (inApp) { if (el.nextElementSibling !== main) main.before(el); } else if (el.parentNode !== document.body) document.body.prepend(el);
}

if (typeof window !== "undefined" && typeof document !== "undefined" && window.SD) {
  const SD = window.SD;
  const st = document.createElement("style");
  st.id = "fx-pwa-css"; st.textContent = CSS;
  document.head.appendChild(st);
  SD.notify = notify;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((r) => { P.reg = r; }).catch(() => { /* http, private mode or blocked: the desk works without it */ });
    navigator.serviceWorker.ready.then((r) => { P.reg = r; }).catch(() => {});
    navigator.serviceWorker.addEventListener("message", (e) => {
      const m = e.data || {};
      if (m.type !== "sd-notification-click") return;
      const fn = P.clicks.get(m.tag);
      if (fn) { P.clicks.delete(m.tag); fn(); } else if (m.data && m.data.url) { const h = new URL(m.data.url, location.origin).hash; if (h && location.hash !== h) location.hash = h; }
    });
  }

  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); P.deferred = e; redrawHome(); });
  addEventListener("appinstalled", () => { P.installed = true; P.deferred = null; redrawHome(); });
  if (window.matchMedia) { const mq = matchMedia("(display-mode: standalone)"); if (mq.addEventListener) mq.addEventListener("change", redrawHome); }

  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-fx-pwa]");
    if (!b) return;
    if (b.dataset.fxPwa === "dismiss") { ls.set(KEY_DISMISS, Date.now()); redrawHome(); return; }
    if (b.dataset.fxPwa === "install" && P.deferred) {
      const d = P.deferred; P.deferred = null; b.disabled = true;
      try {
        await d.prompt();
        const c = await d.userChoice;
        if (c && c.outcome === "accepted") { P.installed = true; SD.toast("Installing. The Sales Desk will appear on your home screen."); }
      } catch { SD.toast("Could not install here. Use the Chrome menu (⋮) → Add to Home screen.", true); }
      redrawHome();
    }
  });

  const net = () => {
    offlineBar();
    // the first load failed without internet: try again by itself once it is back
    const app = document.getElementById("app"), login = document.getElementById("login");
    if (navigator.onLine && !SD.S.data && app && app.hidden && login && login.hidden) location.reload();
  };
  addEventListener("online", net);
  addEventListener("offline", net);
  SD.on("home", cardHtml);
  SD.on("afterRender", offlineBar);
  offlineBar();
}
