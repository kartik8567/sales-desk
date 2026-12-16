// Feature module: phone notifications (Web Push).
// A card on Today asks once: "Turn on notifications". The phone then gets a buzz, even with the app closed, for new leads,
// 1:1 demo requests, call-backs, 30-minute warnings, missed deadlines and payments, during her shift.
// The worker (every 10 min) decides what to send and sends it with Web Push; sw.js shows it. A tap opens the lead.
// The More sheet has a "Notifications" row: on -> sends a test; off -> turns them on; blocked -> how to allow them.
// iPhone: notifications work only in the app added to the Home Screen (iOS 16.4+), so the card says that first.

const KEY_DISMISS = "sd_fx_push_dismissed", KEY_SYNC = "sd_fx_push_sync";
export const DISMISS_DAYS = 3, RESYNC_MS = 20 * 3600000;

/** "on" | "off" | "blocked" | "ios-install" | "unsupported" */
export function pushState({ supported, permission, subscribed, ios, standalone }) {
  if (ios && !standalone) return "ios-install";
  if (!supported) return "unsupported";
  if (permission === "denied") return "blocked";
  return permission === "granted" && subscribed ? "on" : "off";
}
/** the server's public key (base64url) as the bytes pushManager.subscribe wants */
export function keyBytes(b64) {
  const s = String(b64 || "").replace(/-/g, "+").replace(/_/g, "/"), pad = "=".repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(s + pad), (c) => c.charCodeAt(0));
}
/** a short name for the device, so the owner can tell phones apart */
export function deviceName(ua = "") {
  return /iphone/i.test(ua) ? "iPhone" : /ipad/i.test(ua) ? "iPad" : /android/i.test(ua) ? "Android phone" : /windows/i.test(ua) ? "Windows PC" : /mac/i.test(ua) ? "Mac" : "Browser";
}
/** send the address to the CRM again when it changed, or once a day (phones renew it now and then) */
export function needsSync(endpoint, saved, now = Date.now()) {
  return !saved || saved.endpoint !== endpoint || !(now - saved.at < RESYNC_MS);
}

// ---------------------------------------------------------------- browser part

const CSS = `
.fx-push { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin: 0 0 16px; padding: 14px 16px; border-radius: 16px; background: var(--card, #fff); box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.fx-push-ic { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: #ff3b30; color: #fff; animation: fx-push-ring 2.4s ease-in-out 1s 2; }
@keyframes fx-push-ring { 0%, 20%, 100% { transform: rotate(0); } 4% { transform: rotate(14deg); } 8% { transform: rotate(-12deg); } 12% { transform: rotate(8deg); } 16% { transform: rotate(-4deg); } }
.fx-push-t { flex: 1 1 200px; min-width: 0; } .fx-push-t b { display: block; font-size: 15.5px; } .fx-push-t span { display: block; margin-top: 2px; color: var(--muted); font-size: 13.5px; line-height: 1.35; }
.fx-push-a { display: flex; gap: 8px; } .fx-push .btn { min-height: 42px; }
.ic-bell { background: #ff3b30; }
@media (max-width: 900px) { .fx-push-a { width: 100%; } .fx-push-a .btn { flex: 1; min-height: 46px; } }
@media (prefers-reduced-motion: reduce) { .fx-push-ic { animation: none; } }
`;
const P = { state: "unsupported", sub: null, busy: false, ready: false };
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const standalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
const reg = () => navigator.serviceWorker.ready;

async function refresh() {
  let subscribed = false;
  if (supported()) { try { P.sub = await (await reg()).pushManager.getSubscription(); subscribed = !!P.sub; } catch { P.sub = null; } }
  P.state = pushState({ supported: supported(), permission: supported() ? Notification.permission : "default", subscribed, ios: isIos(), standalone: standalone() });
  P.ready = true;
  return P.state;
}
function redrawHome() { const SD = window.SD; if (SD && SD.S.data && SD.S.route.view === "home" && !SD.S.form && !SD.S.add) SD.render(); }

async function save(sub) {
  const SD = window.SD;
  await SD.api("x_push_sub", { sub: sub.toJSON(), dev: deviceName(navigator.userAgent) });
  store.set(KEY_SYNC, { endpoint: sub.endpoint, at: Date.now() });
}
async function test(sub) {
  const res = await fetch("/api/push/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sub: sub.toJSON() }) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || "The test notification could not be sent.");
}

async function enable() {
  const SD = window.SD;
  if (P.busy) return;
  if (P.state === "ios-install") return SD.toast("On iPhone: tap Share, then Add to Home Screen. Open the app from there and turn notifications on.");
  if (P.state === "blocked") return SD.toast("Notifications are blocked for this site. In Chrome: tap ⋮ → Settings → Site settings → Notifications, and allow this site.", true);
  if (!supported()) return SD.toast("This browser can't show notifications. Open the Sales Desk in Chrome.", true);
  P.busy = true; redrawHome();
  try {
    const perm = await Notification.requestPermission();
    if (perm !== "granted") { await refresh(); throw new Error(perm === "denied" ? "Notifications were blocked. You can allow them later in the browser's site settings." : "Notifications were not turned on."); }
    const r = await fetch("/api/push/key"), k = await r.json().catch(() => ({}));
    if (!r.ok || !k.key) throw new Error(k.error || "The server is not ready for notifications yet.");
    const sw = await reg();
    const sub = (await sw.pushManager.getSubscription()) || (await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) }));
    await save(sub);
    await refresh();
    try { await test(sub); SD.toast("Notifications are on. A test one is on its way."); } catch { SD.toast("Notifications are on."); }
  } catch (e) { SD.toast(e.message || "Could not turn notifications on.", true); }
  P.busy = false; redrawHome(); sheetRow();
}
async function disable() {
  const SD = window.SD;
  try {
    const sub = P.sub || (await (await reg()).pushManager.getSubscription());
    if (sub) { const endpoint = sub.endpoint; await sub.unsubscribe(); await SD.api("x_push_unsub", { endpoint }).catch(() => {}); }
    store.set(KEY_SYNC, null);
    SD.toast("Notifications are off on this phone.");
  } catch { SD.toast("Could not turn notifications off.", true); }
  await refresh(); redrawHome(); sheetRow();
}

function cardHtml() {
  const SD = window.SD;
  if (!P.ready || P.state === "on" || P.state === "unsupported") return "";
  const d = store.get(KEY_DISMISS);
  if (d && Date.now() - d < DISMISS_DAYS * 86400000) return "";
  const t = {
    off: ["Turn on notifications", "Get a buzz the moment a new lead or a 1:1 demo request comes in, when a call-back is due, and before a deadline is missed. Even when the app is closed."],
    blocked: ["Notifications are blocked", "Allow them for this site in Chrome: ⋮ → Settings → Site settings → Notifications."],
    "ios-install": ["Get notifications on iPhone", "First add the app to your Home Screen: tap Share, then Add to Home Screen. Open it from there and turn notifications on."],
  }[P.state];
  if (!t) return "";
  return `<section class="fx-push" aria-label="${SD.esc(t[0])}"><span class="fx-push-ic">${SD.icon("bell", 22)}</span>
    <div class="fx-push-t"><b>${SD.esc(t[0])}</b><span>${SD.esc(t[1])}</span></div>
    <div class="fx-push-a">${P.state === "off" ? `<button type="button" class="btn btn-primary" data-fx-push="on"${P.busy ? " disabled" : ""}>${P.busy ? "Turning on…" : "Turn on"}</button>` : ""}
      <button type="button" class="btn btn-ghost" data-fx-push="later">${P.state === "off" ? "Later" : "Got it"}</button></div></section>`;
}

function rowHtml() {
  const SD = window.SD;
  if (!P.ready || P.state === "unsupported") return "";
  const sub = { on: "On · tap to send a test", off: "Off · tap to turn on", blocked: "Blocked in the browser · tap for help", "ios-install": "Add the app to your Home Screen first" }[P.state];
  return `<button type="button" class="sheet-row" data-fx-push="row" id="fx-push-row"><span class="sheet-ic ic-bell">${SD.icon("bell", 20)}</span><span><b>Notifications</b><small>${sub}</small></span>${SD.icon("chev", 16)}</button>`
    + (P.state === "on" ? `<button type="button" class="sheet-row" data-fx-push="off"><span class="sheet-ic" style="background:#8e8e93">${SD.icon("bell", 20)}</span><span><b>Turn notifications off</b><small>On this phone only</small></span></button>` : "");
}
/** the More sheet is drawn once when it opens: refresh its notification rows in place */
function sheetRow() {
  const el = document.getElementById("fx-push-row");
  if (!el) return;
  const box = document.createElement("div"); box.innerHTML = rowHtml();
  const next = el.nextElementSibling;
  if (next && next.dataset && next.dataset.fxPush === "off") next.remove();
  el.replaceWith(...box.children);
}

if (typeof window !== "undefined" && typeof document !== "undefined" && window.SD) {
  const SD = window.SD;
  const st = document.createElement("style"); st.id = "fx-push-css"; st.textContent = CSS; document.head.appendChild(st);
  SD.on("home", () => cardHtml());
  SD.on("more", () => rowHtml());

  document.addEventListener("click", async (e) => {
    const b = e.target.closest && e.target.closest("[data-fx-push]");
    if (!b) return;
    const a = b.dataset.fxPush;
    if (a === "later") { store.set(KEY_DISMISS, Date.now()); return redrawHome(); }
    if (a === "on") return enable();
    if (a === "off") return disable();
    if (a === "row") {
      if (P.state !== "on") return enable();
      try { await test(P.sub); SD.toast("Test sent. It should pop up in a few seconds."); } catch (x) { SD.toast(x.message, true); }
    }
  });

  // on start: learn the state; if this phone is on, make sure the CRM has its current address
  refresh().then(async (s) => {
    redrawHome();
    if (s === "on" && P.sub && needsSync(P.sub.endpoint, store.get(KEY_SYNC))) {
      const wait = () => (SD.S.data ? Promise.resolve() : new Promise((r) => setTimeout(r, 3000)));
      await wait(); await wait();
      if (SD.S.data) save(P.sub).catch(() => {});
    }
  });
  // back to the app (e.g. after allowing notifications in settings): redraw only if something changed
  document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible") return; const was = P.state; refresh().then((s) => { if (s !== was) redrawHome(); }); });
}
