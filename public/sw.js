// Sales Desk service worker: keeps the app's own files on the phone so the installed app opens fast and on a weak signal.
// Pages, scripts and styles: the network first (so an update arrives at once), the saved copy only when the network fails or hangs.
// Images and icons: the saved copy at once, refreshed in the background.
// /api/* is never answered or saved here: leads, logins and saves always go to the server. Other sites (Google Fonts) are left to the browser.
// Change VERSION to throw away every saved copy on the phones (old caches are deleted when the new worker starts).

const VERSION = "sd-shell-v1";
const SHELL = ["/", "/app.js", "/app.css", "/brand.js", "/brand.css", "/brand/logo.svg", "/manifest.webmanifest", "/icons/icon-192.png", "/feat/voice.js", "/feat/pwa.js"];
const WAIT_MS = 6000; // a page or script that has not arrived after this long comes from the saved copy, if there is one

/** what to do with a request: "skip" (leave it to the browser), "network" (network first) or "stale" (saved copy first) */
function ruleFor(url, method, origin) {
  let u;
  try { u = new URL(url, origin); } catch { return "skip"; }
  if (method !== "GET" || u.origin !== origin) return "skip";
  if (u.pathname === "/api" || u.pathname.startsWith("/api/") || u.pathname === "/sw.js") return "skip";
  if (/\.(png|jpe?g|gif|svg|webp|ico|woff2?)$/i.test(u.pathname)) return "stale";
  return "network";
}
/** the cache key: the app page (/, /index.html, /?x, any #view) is the one saved page "/"; other files by path */
function keyFor(url, navigate, origin) {
  const u = new URL(url, origin);
  return u.pathname === "/" || u.pathname === "/index.html" ? "/" : u.pathname + (navigate ? "" : u.search);
}
/** only whole, same-site, non-redirected answers are kept */
const keep = (res) => !!res && res.ok && res.status === 200 && (res.type === "basic" || res.type === "default") && !res.redirected;

const OFFLINE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#101828"><title>Offline | Sales Desk</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;box-sizing:border-box;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#101828;background:#f6f7f9}
.c{max-width:360px;background:#fff;border:1px solid #e4e7ec;border-radius:12px;padding:28px;text-align:center}h1{font-size:20px;margin:12px 0 6px}p{margin:0 0 18px;color:#667085}
a{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 22px;border-radius:8px;background:#e8424b;color:#fff;font-weight:600;text-decoration:none}</style></head>
<body><div class="c"><img src="/icons/icon-192.png" alt="" width="72" height="72"><h1>You are offline</h1>
<p>The Sales Desk needs the internet to load your leads. Check your mobile data or Wi-Fi, then try again.</p><a href="/">Try again</a></div></body></html>`;
const offlinePage = () => new Response(OFFLINE, { status: 503, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

self.SDSW = { VERSION, SHELL, WAIT_MS, ruleFor, keyFor, keep, offlinePage };

/** the network answer; a good one is saved on its way to the page (copied before the page reads it) */
function fresh(req, key) {
  const net = fetch(req);
  const saving = net.then((res) => { if (!keep(res)) return; const copy = res.clone(); return caches.open(VERSION).then((c) => c.put(key, copy)); }).catch(() => {});
  return { net, saving };
}
const savedCopy = (key) => caches.open(VERSION).then((c) => c.match(key)).catch(() => undefined);

async function networkFirst(net, key, navigate) {
  const saved = await savedCopy(key);
  if (!saved) return net.catch(() => (navigate ? offlinePage() : Response.error()));
  return new Promise((done) => {
    const t = setTimeout(() => done(saved), WAIT_MS);
    net.then((res) => { clearTimeout(t); done(res.ok ? res : saved); }, () => { clearTimeout(t); done(saved); });
  });
}

async function staleFirst(net, key) {
  const saved = await savedCopy(key);
  return saved || net.catch(() => Response.error());
}

self.addEventListener("install", (e) => {
  self.skipWaiting();
  // each file on its own, so one missing file never stops the install
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all(SHELL.map((p) => fetch(p, { cache: "no-cache" }).then((res) => (keep(res) ? c.put(p, res) : null)).catch(() => null)))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("sd-") && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request, origin = self.location.origin, rule = ruleFor(req.url, req.method, origin);
  if (rule === "skip" || req.headers.has("range")) return;
  const navigate = req.mode === "navigate", key = keyFor(req.url, navigate, origin), { net, saving } = fresh(req, key);
  e.waitUntil(saving);
  e.respondWith(rule === "stale" ? staleFirst(net, key) : networkFirst(net, key, navigate));
});

// a notification from the worker (Web Push): shown even when the app is closed
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  const url = typeof d.url === "string" && d.url.startsWith("/") ? d.url : "/#calls";
  e.waitUntil(self.registration.showNotification(d.title || "Sales Desk", {
    body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag, icon: "/icons/icon-192.png", vibrate: [200, 100, 200], data: { url },
  }));
});

// the phone renewed its notification address: tell the CRM the new one (works while the desk login on this phone is valid)
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    const r = await fetch("/api/push/key");
    if (!r.ok) return;
    const { key } = await r.json();
    const pad = "=".repeat((4 - (key.length % 4)) % 4), raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await fetch("/api/push/subscriptions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sub: sub.toJSON(), dev: "renewed" }) });
  })().catch(() => {}));
});

// a tap on a call-back reminder: bring the open app forward (it opens the lead), or open the app if it was closed
self.addEventListener("notificationclick", (e) => {
  const n = e.notification, data = n.data || {}, url = new URL(data.url || "/#calls", self.location.origin).href;
  n.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => new URL(c.url).origin === self.location.origin);
    if (!w) return self.clients.openWindow(url);
    w.postMessage({ type: "sd-notification-click", tag: n.tag, data });
    return w.focus();
  }));
});
