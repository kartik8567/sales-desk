// Sales Desk (v3): a calling desk on top of the sales CRM, for an inside-sales team.
// It tells the salesperson who to call next (urgency order and call-back times), dials, keeps a note of every call,
// links call recordings and writes everything back to the CRM. Also: leads, follow-ups, pipeline, messages, reports and an assistant.

const $ = (s, el = document) => el.querySelector(s);
// the brand (name, phone prefix, courses, links) comes from /brand.js, served from config/brand.json
const BRAND = globalThis.BRAND || {};
const LOC = BRAND.locale || "en-IN";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const digits = (p) => String(p || "").replace(/[^\d]/g, "");
const store = {
  get: (k, d) => { try { const v = localStorage.getItem("sd_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem("sd_" + k, JSON.stringify(v)); } catch { /* private mode or full */ } },
  del: (k) => { try { localStorage.removeItem("sd_" + k); } catch { /* private mode */ } },
};
// 15 Dec: lists kept on this device so a screen shows at once and then updates. Wiped on log out; older than 12 hours is ignored.
const SNAPS = ["snap", "mgrsnap", "campsnap"];
const snapGet = (k, who) => { const s = store.get(k); return s && s.who === who && Date.now() - s.saved < 12 * 3600000 ? s : null; };
const snapSet = (k, who, d) => { store.del(k); store.set(k, { who, saved: Date.now(), d }); };

// 15 Dec: a thin bar runs along the top while anything loads, and a note appears if it takes longer than 4 seconds
const busy = { n: 0, off: 0, slow: 0, slower: 0 };
function busyOn() {
  if (busy.n++) return;
  clearTimeout(busy.off); document.body.classList.add("busy");
  const el = document.getElementById("slow");
  busy.slow = setTimeout(() => { if (el) { el.querySelector("span").textContent = "Still loading. The CRM is taking a moment…"; el.hidden = false; } }, 4000);
  busy.slower = setTimeout(() => { if (el) el.querySelector("span").textContent = "Almost there. Big lists take a little longer…"; }, 11000);
}
function busyOff() {
  if (--busy.n > 0) return;
  busy.n = 0; clearTimeout(busy.slow); clearTimeout(busy.slower);
  const el = document.getElementById("slow"); if (el) el.hidden = true;
  busy.off = setTimeout(() => document.body.classList.remove("busy"), 250);
}
const touch = matchMedia("(pointer: coarse)").matches;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const H = 3600000, DAY = 86400000;

const S = {
  role: null, name: "", data: null, L: [], by: {}, qBy: {}, done: {}, patch: {}, extra: {}, loading: {}, wait: {},
  route: { view: "home", arg: "" }, form: null, edit: null, det: null, add: null, callSel: null, open: {},
  f: { tab: "all", q: "", course: "", stage: "", where: "", source: "", enq: "", pr: "", sort: "", dir: -1, limit: 50 }, pipeCourse: "", mgr: null,
  cb: {}, cbLocal: store.get("cb", {}), told: {}, dueKey: null, auto: store.get("auto", false), count: null, called: null,
  queue: 0, failed: [], chat: { msgs: [], busy: false }, key: "", paneSel: null,
};

const ICON = {
  reply: "M4 5h16v11H9l-5 4zM8 9h8M8 12.5h5",
  bell: "M6 16v-5a6 6 0 1 1 12 0v5l2 2H4zM10 20.5a2 2 0 0 0 4 0",
  home: "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  calls: "M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z",
  leads: "M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0zM4 21a8 8 0 0 1 16 0z",
  followups: "M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  pipeline: "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v6h-4z",
  messages: "M4 5h16v11H9l-5 4z",
  reports: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  campaigns: "M3 6h18v12H3zM3 7l9 6.5L21 7",
  play: "M8 5v14l11-7z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  refresh: "M20 11a8 8 0 0 0-14.9-3.9M4 4v4h4M4 13a8 8 0 0 0 14.9 3.9M20 20v-4h-4",
  more: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM7.8 12h.01M12 12h.01M16.2 12h.01",
  wa: "M20.5 11.6a8.4 8.4 0 0 1-12.4 7.4L3.5 20.5l1.5-4.5a8.4 8.4 0 1 1 15.5-4.4zM9 9.2c.3 2.4 2.6 4.8 5.6 5.6l1.2-1.4-1.9-1-1 .9c-1-.4-1.9-1.3-2.4-2.4l.9-1-1-1.9z",
  copy: "M8 8h11v13H8zM5 16V4a1 1 0 0 1 1-1h10",
  history: "M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3 4v4.5h4.5M12 7.5V12l3 2",
  missed: "M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2zM15 3l5 5M20 3l-5 5",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5V12l3 2",
  chat: "M4 5h16v11H9l-5 4zM8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01",
  check: "M20 6 9 17l-5-5",
  star: "M12 3.5l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z",
  xcircle: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15 9l-6 6M9 9l6 6",
  phoneoff: "M3 3l18 18M10.6 13.4a11 11 0 0 0 4.9 2.6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 6.3 15.7M4.4 11A16 16 0 0 1 3 5a2 2 0 0 1 2-2h4l2 5-1.6 1",
  pencil: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  back: "M15 5l-7 7 7 7",
  chev: "M9 6l6 6-6 6",
  plus: "M12 5v14M5 12h14",
  filter: "M4 6h16M7 12h10M10 18h4",
  spark: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  logout: "M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 8l-4 4 4 4M6 12h10",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
};
// Today, Calls, Leads and Follow-ups are the tabs on a phone; the rest open from "More" (a computer shows them all in the side bar)
const NAV = [["home", "Today"], ["calls", "Calls"], ["reply", "Reply"], ["leads", "Leads"], ["followups", "Follow-ups"], ["pipeline", "Pipeline"], ["messages", "Messages"], ["reports", "Reports", true], ["campaigns", "Campaigns", true]];
const TITLES = { home: "Today", calls: "Calls", reply: "Reply Helper", leads: "Leads", lead: "Lead", followups: "Follow-ups", pipeline: "Pipeline", messages: "Messages", reports: "Reports", campaigns: "Campaigns" };
// on a phone these live in the More sheet, so the tab bar keeps 5 buttons: Today, Calls, Reply, Leads, More
const MORE = ["followups", "pipeline", "messages", "reports", "campaigns"];
const isPhone = () => matchMedia("(max-width: 900px)").matches;
const buzz = (ms = 8) => { try { if (navigator.vibrate && !calm()) navigator.vibrate(ms); } catch { /* not allowed */ } };
/** a round letter avatar, coloured by stage: the quickest way to tell rows apart (as in Apple Contacts) */
const initials = (n) => { const w = String(n || "?").replace(/[^\p{L}\s]/gu, " ").trim().split(/\s+/).filter(Boolean); return ((w[0] || "?")[0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase(); };
const av = (r, big) => `<span class="av av-${stageCls(r.stage)}${big ? " av-lg" : ""}" aria-hidden="true">${esc(initials(r.name))}</span>`;
const callBtn = (r) => { const ph = digits(r.phone); return ph ? `<a class="call-ic" href="tel:+${ph}" data-stop aria-label="Call ${esc(r.name)}">${icon("calls", 19)}</a>` : ""; };
const OUTCOMES = [["no_answer", "No answer"], ["busy", "Busy, call back"], ["spoke", "Spoke"], ["not_interested", "Not interested"], ["wrong_number", "Wrong number"], ["bought", "Enrolled"], ["texted", "Sent a message"], ["note", "Add a note"]];
// "Sent a message": the rep texts first and calls the next day. Saved to the CRM as a note that starts with
// TEXTED, so the server and the call-outcome mails treat it like a note: no call counted, stage unchanged, no steps required.
const TEXTED = "Sent a message";
const isTexted = (o, note) => o === "texted" || (o === "note" && String(note || "").startsWith(TEXTED));
/** when she last dealt with a lead: the CRM's last touch, or a save from this app today */
const lastAt = (l) => Math.max(l.touch || 0, (S.done[l.id] || {}).at || 0);
const doneLabel = (r) => { const d = S.done[r.id] || {}; return isTexted(d.outcome, r.note) ? TEXTED : label(d.outcome); };
const label = (o) => (OUTCOMES.find((x) => x[0] === o) || [0, o === "update" ? "Updated" : o])[1];
const GROUPS = [
  ["urgent", "Call these first", (r) => r.p === 1 && active(r)],
  ["now", "Call now", (r) => r.p !== 1 && active(r)],
  ["later", "Call later today (abroad, asleep now)", (r) => r.st === "later"],
  ["old", "Old leads to try", (r) => r.st === "backlog"],
  ["stop", "Tried 6 times, stop calling", (r) => r.st === "nurture"],
  ["fix", "Needs an update", (r) => r.st === "fix"],
];
const active = (r) => /overdue|due|soon/.test(r.st);
const isClosed = (s) => /^(bought|will not buy|not interested)$/i.test(s || "");
const stageCls = (s) => (/bought/i.test(s) ? "won" : /will not|not interested/i.test(s) ? "lost" : /payment/i.test(s) ? "pay" : /interested|demo/i.test(s) ? "hot" : /not reachable/i.test(s) ? "retry" : /contacted/i.test(s) ? "talk" : "new");
const pill = (s) => `<span class="pill pill-${stageCls(s)}">${esc(s || "New")}</span>`;
/** priority tier: the call list sends its own (pr); for other leads it comes from the score. P1 = call first. */
const tierOf = (r) => {
  if (!r || isClosed(r.stage)) return 0;
  const q = S.qBy && S.qBy[r.id], pr = r.pr != null ? r.pr : q && q.st !== "fix" ? q.pr : null; // the call list knows deadlines (1:1 demo, webinar)
  return pr || ((r.score || 0) >= 60 ? 1 : (r.score || 0) >= 35 ? 2 : 3);
};
const PRIO_TIP = ["", "P1: most likely to pay, call first", "P2: good chance, call today", "P3: call when the P1 and P2 leads are done"];
const prio = (r) => { const p = tierOf(r); return p ? `<span class="prio p${p}" title="${PRIO_TIP[p]}${r.score != null ? ". Score " + r.score : ""}">P${p}${r.score != null ? `<i>${r.score}</i>` : ""}</span>` : ""; };
/** why this lead has its priority: [points, reason] pairs, biggest first */
const reasonsOf = (r) => (r.reasons && r.reasons.length ? r.reasons : (r.top || []).map((t) => [1, t]));
const whyChips = (r) => { const w = reasonsOf(r); return w.length ? `<div class="why-prio"><span class="muted small">Why ${PRIO_TIP[tierOf(r)] ? "P" + tierOf(r) : "this priority"}:</span>${w.map(([n, t]) => `<span class="wchip ${n > 0 ? "up" : "down"}">${n > 1 || n < 0 ? (n > 0 ? "+" : "") + n + " " : ""}${esc(t)}</span>`).join("")}</div>` : ""; };
function icon(k, w = 18) { return `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[k]}"/></svg>`; }

// ---------------------------------------------------------------- server

const enc = encodeURIComponent;
const fq = (a) => (a.fresh ? "?fresh=1" : "");
/** op -> [method, path, body]. The ops are the ones the app always used; the server is a REST API (see README, API reference). */
const ROUTES = {
  login: (a) => ["POST", "/api/session", a],
  logout: () => ["DELETE", "/api/session"],
  queue: (a) => ["GET", "/api/queue" + fq(a)],
  lead: (a) => ["GET", "/api/leads/" + enc(a.id)],
  log: (a) => ["POST", "/api/leads/" + enc(a.id) + "/activities", a],
  add: (a) => ["POST", "/api/leads", a],
  manager: (a) => ["GET", "/api/reports" + fq(a)],
  up_start: (a) => ["POST", "/api/recordings/uploads", a],
  up_chunk: (a) => ["PUT", "/api/recordings/uploads/" + enc(a.uid) + "/parts/" + (+a.i), { data: a.data }],
  x_nudge: () => ["GET", "/api/nudges"],
  x_paid: () => ["GET", "/api/payments"],
  x_recordings: () => ["GET", "/api/recordings"],
  x_recfix: (a) => ["POST", "/api/recordings/match", a],
  x_push_sub: (a) => ["POST", "/api/push/subscriptions", a],
  x_push_unsub: (a) => ["DELETE", "/api/push/subscriptions", a],
  x_demo_slots: (a) => ["GET", "/api/leads/" + enc(a.id) + "/demo-slots"],
  x_demo_book: (a) => ["POST", "/api/leads/" + enc(a.id) + "/demo-bookings", a],
  x_campaigns_mgr: (a) => ["GET", "/api/campaigns" + fq(a)],
  x_wahist: (a) => ["GET", "/api/leads/" + enc(a.id) + "/whatsapp"],
};
async function api(op, args = {}, quiet) {
  if (!quiet) busyOn();
  let res, out = {};
  try {
    const route = ROUTES[op];
    if (!route) throw new Error("Unknown action.");
    const { idem, ...rest } = args, [method, path, body] = route(rest), headers = {};
    if (body) headers["content-type"] = "application/json";
    if (idem) headers["idempotency-key"] = idem; // a retried save is applied once
    res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    try { out = await res.json(); } catch { /* not json */ }
  } finally { if (!quiet) busyOff(); }
  if (res.status === 401 && op !== "login") { showLogin(); throw new Error("Please log in again."); }
  if (!res.ok) throw new Error(out.error || "Something went wrong (" + res.status + ").");
  return out.data ?? out;
}

// Saves go one after another, so two quick saves never race each other in the CRM.
// A save made from the call list does not wait: the next lead shows at once and the save finishes in the background.
let chain = Promise.resolve();
function send(op, args, what, inline) {
  S.queue++; status();
  if ((op === "log" || op === "add") && !args.idem) args = { ...args, idem: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random() };
  const p = chain.then(() => api(op, args, true)); // the "Saving…" pill already shows this one
  chain = p.catch(() => {});
  return p.then((out) => { S.queue--; status(); return out; }, (x) => {
    S.queue--;
    if (!inline) S.failed.push({ op, args, what, error: x.message });
    status(); throw x;
  });
}

function status() {
  $("#saving").hidden = !S.queue;
  const bar = $("#savebar"), f = S.failed;
  bar.hidden = !f.length;
  if (f.length) bar.innerHTML = `<b>${f.length === 1 ? "1 save did not go through." : f.length + " saves did not go through."}</b> <span>${esc(f[0].what)}: ${esc(f[0].error)}</span>
    <span class="bar-acts"><button type="button" class="btn btn-sm" data-retry>Try again</button>${f[0].args.id ? `<button type="button" class="link" data-fix>Open the lead</button>` : ""}<button type="button" class="link" data-dismiss>Dismiss</button></span>`;
}
addEventListener("beforeunload", (e) => { if (S.queue || Object.values(UPL).some((u) => u.state === "up")) { e.preventDefault(); e.returnValue = ""; } });

function toast(msg, bad) {
  const t = $("#toast");
  t.hidden = true; void t.offsetWidth; // restart the slide-in
  // a small banner that drops from the top (like an iPhone notification): a tick or a warning sign, then the words
  t.innerHTML = `<span class="toast-ic" aria-hidden="true">${bad ? "!" : icon("check", 15)}</span><span></span>`; t.lastChild.textContent = msg;
  t.className = "toast" + (bad ? " bad" : ""); t.hidden = false;
  if (bad) buzz([12, 60, 12]);
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.classList.add("out"); setTimeout(() => { if (t.classList.contains("out")) t.hidden = true; }, 260); }, bad ? 6000 : 3000);
}

// ---------------------------------------------------------------- dates

const day0 = (ms = Date.now()) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dayDiff = (ms) => Math.round((day0(ms) - day0()) / DAY);
const ymd = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const hm = (d) => String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
function plusDays(n) {
  const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n);
  if (d.getDay() === 0) d.setDate(d.getDate() + 1); // Sunday is off
  return ymd(d);
}
const dateOf = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12).getTime(); };
const fmtDay = (ms) => new Date(ms).toLocaleDateString(LOC, { weekday: "short", day: "numeric", month: "short" });
const fmtTime = (ms) => new Date(ms).toLocaleTimeString(LOC, { hour: "numeric", minute: "2-digit" });
function when(ms) { if (!ms) return ""; const d = dayDiff(ms); return d === 0 ? "Today" : d === 1 ? "Tomorrow" : d === -1 ? "Yesterday" : fmtDay(ms); }
function ago(ms) { if (!ms) return ""; const d = -dayDiff(ms); return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 31 ? d + " days ago" : fmtDay(ms); }
const hourLabel = (h) => (h % 12 || 12) + (h < 12 ? " am" : " pm");

function defaultFollow(outcome, r) {
  if (outcome === "no_answer") {
    const cad = S.data.cadence || [0, 0, 1, 3, 7, 14], n = Math.min((r.calls || 0) + 1, cad.length - 1), gap = cad[n] - cad[n - 1];
    return gap <= 0 ? (new Date().getHours() < 19 ? plusDays(0) : plusDays(1)) : plusDays(gap);
  }
  if (outcome === "busy") return new Date().getHours() < 20 ? plusDays(0) : plusDays(1);
  if (outcome === "spoke") return plusDays(2);
  if (outcome === "note") return r.follow && r.follow > Date.now() ? ymd(new Date(r.follow)) : plusDays(1);
  if (outcome === "texted") return plusDays(1); // texted today, call tomorrow
  return "";
}

// ---------------------------------------------------------------- call-back times and reminders
// The CRM keeps a follow-up date only. A time ("call me at 6:30") is kept by the backend and, in practice mode, in this browser.

function mergeCb() {
  const now = Date.now(), loc = S.cbLocal, w = S.data.writes;
  Object.keys(loc).forEach((id) => { if (now - loc[id].set > 36 * H) delete loc[id]; });
  store.set("cb", loc);
  const m = w ? { ...(S.data.cb || {}) } : {};
  // when saving is on, the backend is the record; a change made in the last two minutes may still be on its way
  Object.entries(loc).forEach(([id, x]) => { if (!w || now - x.set < 2 * 60000) { if (x.ms) m[id] = x.ms; else delete m[id]; } });
  S.cb = m;
}
function setCb(id, ms) {
  S.cbLocal[id] = { ms: ms || 0, set: Date.now() }; store.set("cb", S.cbLocal);
  if (ms) S.cb[id] = ms; else delete S.cb[id];
}
/** call-backs still to make, soonest first */
const cbList = () => Object.entries(S.cb).map(([id, ms]) => ({ id, ms, l: S.by[id] }))
  .filter((x) => x.l && x.ms && !isClosed(x.l.stage) && !(S.done[x.id] && S.done[x.id].at > x.ms)).sort((a, b) => a.ms - b.ms);
const cbDue = () => cbList().filter((x) => x.ms <= Date.now() + 10 * 60000);
const cbOf = (id) => { const x = cbList().find((y) => y.id === id); return x ? x.ms : 0; };
function whyOf(r) {
  const cb = cbOf(r.id);
  if (cb && cb <= Date.now() + 10 * 60000) return "Asked you to call back at " + fmtTime(cb);
  return r.why || (r.follow ? "Follow-up " + when(r.follow).toLowerCase() : "No follow-up date");
}
// speed to lead: how long a fresh enquiry has waited for its first call (only leads nobody has called yet)
function waitOf(r) {
  const l = r && S.by[r.id];
  if (!l || l.calls || S.done[r.id] || isClosed(l.stage) || !l.lastEnq) return 0;
  const m = Date.now() - l.lastEnq;
  return m > 0 && m < 3 * 864e5 ? m : 0;
}
function waitTag(r) {
  const m = waitOf(r);
  if (!m) return "";
  const min = Math.round(m / 60000), txt = min < 60 ? min + " min" : min < 1440 ? Math.floor(min / 60) + " h " + (min % 60) + " min" : Math.floor(min / 1440) + " d";
  return `<span class="wait${min >= 60 ? " late" : ""}" title="Time since they enquired, with no call yet">${icon("clock", 12)}Waiting ${txt}</span>`;
}
// webinar attendee on top of the list (SalesCadence: levels 1-4 first, in their ranked order)
function webTag(r) {
  const w = r && !S.done[r.id] && r.web;
  return w ? `<span class="webt l${+w.level || 3}" title="Attended ${esc(w.name)}">🎤 Webinar · ${esc(w.label || "attended")}</span>` : "";
}
function webCard(r) {
  const w = r.web;
  if (!w) return "";
  const bits = [w.label, w.mins ? "in it " + w.mins + " min" : "", w.tries ? w.tries + " call" + (w.tries > 1 ? "s" : "") + " since, no answer" : ""].filter(Boolean).join(" · ");
  return `<div class="web-card l${+w.level || 3}"><b>🎤 ${esc(w.name)}</b><span>${esc(bits)}</span>${w.said ? `<p><span>In the webinar</span> ${esc(w.said)}</p>` : ""}${w.cared ? `<p><span>Cares about</span> ${esc(w.cared)}</p>` : ""}</div>`;
}

function tick() {
  if (!S.data) return;
  const due = cbDue(), now = Date.now();
  $("#bell").hidden = !due.length;
  $("#bell-n").textContent = due.length === 1 ? "1 call-back due" : due.length + " call-backs due";
  due.forEach((x) => {
    const k = x.id + "@" + x.ms;
    if (S.told[k] || x.ms > now + 60000 || x.ms < now - 15 * 60000) return;
    S.told[k] = 1;
    toast("Call-back due: " + x.l.name + " asked for " + fmtTime(x.ms) + ".");
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        // Chrome on Android allows pop-ups only through the service worker (feat/pwa.js)
        if (window.SD.notify) { window.SD.notify("Call back " + x.l.name, { body: courseOf(x.l.tab) + ". Asked for " + fmtTime(x.ms) + ".", tag: "cb-" + x.id }, () => pickCall(x.id)); return; }
        const n = new Notification("Call back " + x.l.name, { body: courseOf(x.l.tab) + ". Asked for " + fmtTime(x.ms) + ".", tag: "cb-" + x.id, icon: "/icons/icon-192.png" });
        n.onclick = () => { window.focus(); pickCall(x.id); n.close(); };
      } catch { /* some phones allow notifications only from an installed app */ }
    }
  });
  const key = due.map((x) => x.id).join(",");
  if (S.dueKey !== null && key !== S.dueKey && /^(calls|home)$/.test(S.route.view) && !S.form && !S.count) render();
  S.dueKey = key;
}
setInterval(tick, 20000);

function askNotify() {
  if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
}

// ---------------------------------------------------------------- login

function showLogin() { $("#app").hidden = true; $("#ask").hidden = true; $("#chat").hidden = true; $("#login").hidden = false; $("#login-form input").focus(); }

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#login-form button"), err = $("#login-error");
  btn.disabled = true; err.textContent = "";
  try { const me = await api("login", { username: e.target.username.value, password: e.target.password.value }); e.target.reset(); start(me); }
  catch (x) { err.textContent = x.message; }
  btn.disabled = false;
});
for (const id of ["#logout", "#logout2"]) $(id).addEventListener("click", async () => { SNAPS.forEach(store.del); try { await api("logout"); } catch { /* ignore */ } location.reload(); });
const whoKey = () => S.role + ":" + S.name;

async function boot() {
  const res = await fetch("/api/session");
  if (res.ok) start(await res.json()); else showLogin();
}

function start(me) {
  S.role = me.role; S.name = me.name;
  $("#login").hidden = true; $("#app").hidden = false; $("#ask").hidden = false;
  $("#who").textContent = me.name;
  route();
  // show the list saved on this device at once, then fetch the fresh one
  const snap = snapGet("snap", whoKey());
  if (snap && !S.data) {
    try {
      ingest(snap.d); S.stale = true;
      $("#updated").textContent = "Saved list from " + fmtTime(snap.saved) + " · updating…";
      S.callSel = nextCall(); render(); tick();
    } catch { S.data = null; store.del("snap"); }
  }
  load();
}

// ---------------------------------------------------------------- data

function ingest(d) {
  S.data = d;
  S.L = d.all.map((a) => ({ id: a[0], name: a[1] || "(no name)", phone: a[2], tab: a[3], stage: a[4] || "New", follow: a[5] || 0, note: a[6] || "", calls: a[7] || 0, inQ: !!a[8],
    country: a[9] || "", grade: a[10] || "", lastEnq: a[11] || 0, firstEnq: a[12] || 0, touch: a[13] || 0, spoke: a[14] || 0, demo: !!a[15], lost: a[16] || "", score: a[17] || 0,
    source: a[18] || "", email: a[19] || "", also: a[20] ? String(a[20]).split("|") : [], city: a[21] || "", hasRec: !!a[22], top: a[23] ? String(a[23]).split("|") : [] }));
  S.by = Object.fromEntries(S.L.map((l) => [l.id, l]));
  // changes saved here after the list was made stay visible until the next list
  Object.keys(S.patch).forEach((id) => { if (S.patch[id].at > d.at && S.by[id]) Object.assign(S.by[id], S.patch[id].set); else delete S.patch[id]; });
  S.qBy = {};
  d.q.forEach((r) => { if (r.st !== "fix") S.qBy[r.id] = r; });
  d.q.forEach((r) => { if (r.st === "fix" && !S.qBy[r.id]) S.qBy[r.id] = r; });
  (d.done || []).forEach((x) => { S.done[x.id] = S.done[x.id] || x; });
  mergeCb();
}

async function load(fresh) {
  const btn = $("#refresh"); btn.disabled = true; btn.classList.add("spin"); document.body.classList.add("loading");
  try {
    const d = await api("queue", fresh ? { fresh: true } : {});
    const raw = JSON.stringify(d);
    ingest(d); S.stale = false;
    $("#load-error").hidden = true;
    $("#practice").hidden = !!S.data.writes;
    $("#updated").textContent = "Updated " + fmtTime(S.data.at);
    if (!S.callSel || !leadOf(S.callSel)) S.callSel = nextCall();
    render(); tick();
    setTimeout(() => { store.del("snap"); try { localStorage.setItem("sd_snap", '{"who":' + JSON.stringify(whoKey()) + ',"saved":' + Date.now() + ',"d":' + raw + "}"); } catch { /* too big for this phone: no saved list */ } }, 0);
    setTimeout(prefetch, 400);
    // the manager's reports get worked out quietly in the background, so the Reports page opens at once
    if (S.role === "manager" && !S.mgr && !S.loading.mgr && !snapGet("mgrsnap", whoKey())) setTimeout(() => { if (!S.mgr && !S.loading.mgr) loadReports(false, true); }, 2500);
  } catch (x) {
    $("#load-error").textContent = x.message; $("#load-error").hidden = false;
    if (!S.data) $("#main").innerHTML = '<p class="empty">Could not load your leads.</p>';
  }
  btn.disabled = false; btn.classList.remove("spin"); document.body.classList.remove("loading"); ptrDone();
}
$("#refresh").addEventListener("click", () => load());
setInterval(() => { if (S.data && !S.form && !S.edit && !S.det && !S.add && !S.count && !S.queue && !document.hidden) load(); }, 5 * 60 * 1000);

const callRows = () => S.data.q.filter((r) => r.st !== "fix");
/** who to call next: a call-back that is due, then the call list in urgency order */
function nextCall(skip) {
  const c = cbDue().find((x) => x.id !== skip);
  if (c) return c.id;
  const q = S.data.q, ok = (x) => x.id !== skip && !S.done[x.id] && x.st !== "fix";
  const r = q.find((x) => ok(x) && active(x)) || q.find(ok);
  return r ? r.id : null;
}

/** everything known about a lead: the call-list row, the full record if loaded, or the short list row */
function leadOf(id) {
  const q = S.qBy[id], x = S.extra[id], l = S.by[id];
  if (!q && !x && !l) return null;
  const lean = l ? { id: l.id, name: l.name, tab: l.tab, phone: l.phone, country: l.country, stage: l.stage, grade: l.grade, lost: l.lost, score: l.score, calls: l.calls, spoke: l.spoke,
    demo: l.demo, follow: l.follow, notes: l.note ? [l.note] : [], history: [], worries: [], who: "", enq: 1, st: isClosed(l.stage) ? "closed" : "", why: "", todo: "", pitch: "", wa: "", win: "",
    first: l.firstEnq, last: l.lastEnq } : {};
  const r = { ...lean, ...(x || {}), ...(q ? (x ? { st: q.st, why: q.why, todo: q.todo, p: q.p, pr: q.pr, reasons: q.reasons, score: q.score, web: q.web } : q) : {}) };
  if (!r.reasons && l) r.top = l.top;
  // the full record is read live from the CRM, so it is newer than the 10-minute list; a local save drops it until it is read again
  if (x && l) Object.assign(l, { stage: x.stage, follow: x.follow || 0, grade: x.grade, lost: x.lost });
  const cur = l || x;
  if (cur) { r.stage = cur.stage; r.follow = cur.follow || 0; r.grade = cur.grade; r.lost = cur.lost; if (isClosed(cur.stage)) r.st = "closed"; }
  if (l) Object.assign(r, { email: l.email, city: l.city, source: l.source, also: l.also, hasRec: l.hasRec, country: l.country || r.country });
  r.full = !!x;
  return r;
}

function ensureLead(id, quiet) {
  if (S.extra[id]) return Promise.resolve();
  if (S.loading[id]) {
    // she opened a lead that was already loading in the background: show the bar until it lands
    if (!quiet && S.loading[id] === "pre") { S.loading[id] = "shown"; busyOn(); }
    return S.wait[id];
  }
  S.loading[id] = quiet ? "pre" : true;
  const l = S.by[id], args = l ? { id, tabs: [l.tab, ...l.also] } : { id }; // its own tabs only: much faster than reading the whole CRM
  return (S.wait[id] = api("lead", args, quiet).then((x) => { S.extra[id] = x; }).catch((e) => { if (S.loading[id] !== "pre") toast(e.message, true); })
    .finally(() => {
      if (S.loading[id] === "shown") busyOff();
      delete S.loading[id]; delete S.wait[id];
      if (S.route.view === "lead" && S.route.arg === id && !S.form && !S.edit && !S.det) render();
    }));
}

// 15 Dec: while she reads the call list, the next few leads' full records load quietly one by one, so opening one is instant
let pfRun = 0;
function prefetch() {
  if (!S.data || document.hidden) return;
  const run = ++pfRun, ids = [S.callSel, ...callRows().filter((x) => !S.done[x.id]).map((x) => x.id)].filter(Boolean);
  const todo = [...new Set(ids)].filter((id) => !S.extra[id]).slice(0, 4);
  (async () => { for (const id of todo) { if (run !== pfRun) return; await ensureLead(id, true); } })();
}
// a lead starts loading the moment a finger or mouse goes down on it, before the tap finishes
document.addEventListener("pointerdown", (e) => {
  const a = e.target.closest && e.target.closest('a[href^="#lead/"]');
  if (a && S.data) ensureLead(decodeURIComponent(a.getAttribute("href").slice(6)), true);
}, { passive: true });

// ---------------------------------------------------------------- routing

function route() {
  const [v, arg = ""] = (location.hash || "#home").slice(1).split("/");
  const views = ["home", "calls", "reply", "leads", "lead", "followups", "pipeline", "messages", "reports", "campaigns"];
  S.route = { view: views.includes(v) && ((v !== "reports" && v !== "campaigns") || S.role === "manager") ? v : "home", arg: decodeURIComponent(arg) };
  if (S.route.view === "leads" && S.route.arg) { S.f.tab = S.route.arg; S.f.limit = 50; }
  S.form = null; S.edit = null; S.det = null; stopCount(); moreSheet(false); search(false);
  const v2 = S.route.view, inMore = MORE.includes(v2);
  // the lead page slides in from the right and goes back to the left; tabs fade (as on an iPhone)
  const depth = v2 === "lead" ? 2 : 1;
  S.dir = depth > (S.depth || 1) ? "push" : depth < (S.depth || 1) ? "pop" : "";
  S.depth = depth;
  $("#nav").innerHTML = NAV.filter((n) => !n[2] || S.role === "manager").map(([k, l]) => `<a href="#${k}" data-k="${k}" class="${k === v2 || (k === "leads" && v2 === "lead") ? "on" : ""}"${k === v2 ? ' aria-current="page"' : ""}>${icon(k, 22)}<span>${l}</span></a>`).join("")
    + `<button type="button" class="nav-more${inMore ? " on" : ""}" data-more-sheet aria-haspopup="dialog">${icon("more", 22)}<span>More</span></button>`;
  $("#nav-title").textContent = TITLES[v2] || "";
  if (S.data) render();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
const go = (h) => { if (location.hash === h) route(); else location.hash = h; };
function pickCall(id) { S.callSel = id; S.form = null; S.open.pane = true; stopCount(); if (S.route.view === "calls") { render(); window.scrollTo(0, 0); } else go("#calls"); }

function render() {
  if (!S.data) return;
  const m = $("#main"), v = S.route.view;
  m.className = "v-" + v;
  document.body.dataset.view = v === "calls" && S.open.pane && isPhone() ? "callpane" : v; // decides where the floating Ask shows on a phone
  if (v === "home") m.innerHTML = homeHtml();
  else if (v === "calls") m.innerHTML = callsHtml();
  else if (v === "leads") m.innerHTML = leadsHtml();
  else if (v === "lead") { ensureLead(S.route.arg); m.innerHTML = leadPageHtml(); }
  else if (v === "reply") m.innerHTML = hookHtml("page", "reply") || '<div class="page-head lt"><div><h1>Reply Helper</h1></div></div><p class="empty">Loading…</p>';
  else if (v === "followups") m.innerHTML = followupsHtml();
  else if (v === "pipeline") m.innerHTML = pipelineHtml();
  else if (v === "messages") m.innerHTML = messagesHtml();
  else if (v === "reports") {
    if (!S.mgr) { const s = snapGet("mgrsnap", whoKey()); if (s) { S.mgr = s.d; S.mgrOld = true; } } // last numbers on this device first
    if ((!S.mgr || S.mgrOld) && !S.loading.mgr) loadReports();
    m.innerHTML = reportsHtml();
  }
  else if (v === "campaigns") m.innerHTML = hookHtml("page", "campaigns") || '<div class="page-head lt"><div><h1>Campaigns</h1></div></div><p class="empty">Loading…</p>';
  // a new page slides in once; re-drawing the same page (a save, a refresh) does not move anything
  // on a phone the call list and its lead are two screens: opening a lead slides it in, Back slides the list back
  const key = v + "|" + S.route.arg + (v === "calls" && isPhone() ? "|" + !!S.open.pane : "");
  if (key !== S.key) {
    const was = S.key || ""; S.key = key; S.paneSel = S.callSel;
    if (v === "calls" && was.startsWith("calls|")) S.dir = S.open.pane ? "push" : "pop";
    if (!calm()) { m.classList.remove("enter", "push", "pop"); void m.offsetWidth; m.classList.add(S.dir || "enter"); clearTimeout(render.t); render.t = setTimeout(() => m.classList.remove("enter", "push", "pop"), 700); }
    S.dir = "";
  }
  else if (v === "calls" && S.paneSel !== S.callSel) { S.paneSel = S.callSel; const p = $(".pane-lead"); if (p && !calm()) p.classList.add("swap"); }
  $("#nav-title").textContent = v === "lead" || (v === "calls" && S.open.pane && isPhone()) ? (current() || {}).name || TITLES[v] : TITLES[v] || "";
  $("#modal").innerHTML = S.add ? addHtml() : "";
  hook("afterRender", v);
}

// ---------------------------------------------------------------- lists used on several pages

const openLeads = () => S.L.filter((l) => !isClosed(l.stage));
const VIEWS = {
  all: ["All leads", () => true],
  // leads the rep called or texted in the last 7 days, newest first, to open again and update
  recent: ["Recently contacted", (l) => lastAt(l) > Date.now() - 7 * 864e5],
  new: ["New, not called yet", (l) => !isClosed(l.stage) && !l.calls && !/^webinar/i.test(l.tab)],
  today: ["Follow-up today", (l) => !isClosed(l.stage) && l.follow && dayDiff(l.follow) === 0],
  overdue: ["Follow-up overdue", (l) => !isClosed(l.stage) && l.follow && dayDiff(l.follow) < 0],
  hot: ["Interested", (l) => !isClosed(l.stage) && (/interested|demo|payment/i.test(l.stage) || /hot/i.test(l.grade) || l.demo)],
  retry: ["Not reachable", (l) => /not reachable/i.test(l.stage)],
  won: ["Enrolled", (l) => /bought/i.test(l.stage)],
  lost: ["Not buying", (l) => /will not|not interested/i.test(l.stage)],
};
const count = (k) => S.L.filter(VIEWS[k][1]).length;

function leadLine(l, extra = "", meta = "") {
  return `<div class="line" data-lead="${esc(l.id)}" tabindex="0" role="link">${av(l)}
    <div class="line-main"><b>${esc(l.name)}</b> ${pill(l.stage)}<div class="sub">${esc(courseOf(l.tab))}${l.note ? ": " + esc(l.note) : ""}</div>${meta ? `<div class="line-meta">${meta}</div>` : ""}</div>
    <div class="line-side">${extra}${callBtn(l)}</div></div>`;
}
const courseOf = (tab) => (S.data.meta.courses && S.data.meta.courses[tab] ? (/^webinar/i.test(tab) ? "Webinar: " : "") + S.data.meta.courses[tab] : tab);
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

// ---------------------------------------------------------------- home

function homeHtml() {
  const rows = callRows(), due = cbDue(), dueIds = new Set(due.map((x) => x.id));
  const nowRows = rows.filter((r) => active(r) && !S.done[r.id] && !dueIds.has(r.id)), urgent = nowRows.filter((r) => r.p === 1);
  const today = S.L.filter(VIEWS.today[1]), overdue = S.L.filter(VIEWS.overdue[1]), fresh = S.L.filter(VIEWS.new[1]), doneN = Object.keys(S.done).length;
  const hr = new Date().getHours(), hello = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  // four widgets, the one that matters most first; each opens the list behind it
  const tiles = [[nowRows.length + due.length, "to call now", "#calls", "strong", "calls", doneN ? doneN + " done today" : ""], [today.length, "follow-ups today", "#leads/today", "", "followups"],
    [overdue.length, "overdue", "#leads/overdue", overdue.length ? "bad" : "", "clock"], [fresh.length, "new, not called", "#leads/new", "", "leads"]];
  const stages = S.data.meta.stages.map((s) => [s, S.L.filter((l) => (l.stage || "New").toLowerCase() === s.toLowerCase()).length]).filter((x) => x[1]);
  const nx = nextCall(), r = nx ? leadOf(nx) : null, ph = r ? digits(r.phone) : "", cbNow = r && dueIds.has(r.id);
  const hero = r ? `<div class="next${cbNow ? " next-cb" : ""}"><div class="next-top">${av(r, true)}<div class="next-l"><span class="eyebrow">${cbNow ? "Call back now" : "Up next"}</span><b>${esc(r.name)}</b>
        <span class="sub">${esc(courseOf(r.tab))} · ${esc(whyOf(r))}</span>${webTag(r)}${waitTag(r)}</div></div>
      <div class="next-r">${ph ? `<a class="btn btn-call btn-lg" href="tel:+${ph}" data-dial="${esc(r.id)}">${icon("calls", 19)}Call ${esc(String(r.name).split(/\s+/)[0])}</a>` : ""}<button type="button" class="btn btn-lg btn-glass" data-call="${esc(r.id)}">Open</button></div></div>`
    : `<div class="next next-empty">${icon("check", 22)}<b>Nobody is due right now.</b><span>Well done. Try the new leads or tomorrow's follow-ups.</span></div>`;
  const first = [...due.map((x) => leadOf(x.id)), ...urgent].filter((x) => x && (!r || x.id !== r.id)).slice(0, 5);
  const row = (x) => `<div class="line" data-call="${esc(x.id)}" tabindex="0" role="link">${av(x)}<div class="line-main"><b>${esc(x.name)}</b> ${prio(x)}<div class="sub">${esc(whyOf(x))}</div></div><div class="line-side">${callBtn(x)}</div></div>`;
  return `<div class="page-head lt"><div><p class="lt-date">${new Date().toLocaleDateString(LOC, { weekday: "long", day: "numeric", month: "long" })}</p><h1>${hello}, ${esc(String(S.name).split(/\s+/)[0])}</h1></div>
      <a class="btn btn-primary btn-lg desk-only" href="#calls">Start calling</a></div>
    ${hero}
    <div class="tiles">${tiles.map(([n, l, h, c, ic, sub]) => `<a class="tile ${c}" href="${h}"><span class="tile-ic">${icon(ic, 18)}</span><b>${n}</b><span>${l}</span>${sub ? `<i>${sub}</i>` : ""}</a>`).join("")}</div>
    ${hookHtml("home")}
    <div class="cols-2">
      <section><div class="sec-head"><h2>Then call</h2><a href="#calls">All calls</a></div>
        ${first.length ? `<div class="list">${first.map(row).join("")}</div>` : '<p class="empty-s">No other urgent calls right now.</p>'}</section>
      <section><div class="sec-head"><h2>Follow-ups today</h2><a href="#followups">See all</a></div>
        ${today.length ? `<div class="list">${today.slice(0, 6).map((l) => leadLine(l, cbOf(l.id) ? `<span class="fdate">${esc(fmtTime(cbOf(l.id)))}</span>` : "")).join("")}</div>` : '<p class="empty-s">No follow-ups set for today.</p>'}</section>
    </div>
    <section><div class="sec-head"><h2>Your pipeline</h2><a href="#pipeline">Open</a></div>
      <div class="funnel">${stages.map(([s, n]) => `<a class="fun pill-${stageCls(s)}" href="#pipeline" style="flex:${Math.max(1, Math.sqrt(n))}"><b>${n}</b><span>${esc(s)}</span></a>`).join("")}</div></section>`;
}

// ---------------------------------------------------------------- call list

function qRow(r, sub) {
  const cb = cbOf(r.id);
  return `<button type="button" class="q-row st-${esc(r.st)}${r.id === S.callSel ? " on" : ""}${S.done[r.id] && r.st !== "cb" ? " done" : ""}" data-pick="${esc(r.id)}">
    <span class="av-wrap">${av(r)}<span class="dot"></span></span><span class="q-txt"><b>${esc(r.name || "(no name)")}</b><span class="sub">${esc(sub)}${cb && r.st !== "cb" ? ". Call-back " + esc(fmtTime(cb)) : ""}</span>${webTag(r)}${waitTag(r)}</span>${r.st === "cb" ? "" : prio(r)}</button>`;
}

function callsHtml() {
  const q = S.data.q, rows = callRows(), due = cbDue(), dueIds = new Set(due.map((x) => x.id));
  const left = rows.filter((r) => active(r) && !S.done[r.id] && !dueIds.has(r.id)).length + due.length, doneN = Object.keys(S.done).length;
  let list = "";
  if (due.length) list += `<div class="q-group cbg"><h3>Call-backs due <span>${due.length}</span></h3><div class="list">${due.map((x) => qRow({ ...x.l, st: "cb" }, "Asked for " + fmtTime(x.ms) + (dayDiff(x.ms) ? ", " + when(x.ms) : ""))).join("")}</div></div>`;
  GROUPS.forEach(([key, title, test]) => {
    const g = q.filter((r) => test(r) && !S.done[r.id] && !dueIds.has(r.id));
    if (!g.length) return;
    const cap = S.open[key] ? g.length : key === "urgent" || key === "now" ? 15 : 4;
    list += `<div class="q-group"><h3>${esc(title)} <span>${g.length}</span></h3><div class="list">${g.slice(0, cap).map((r) => qRow(r, courseOf(r.tab) + ". " + r.why)).join("")}
      ${g.length > cap ? `<button type="button" class="more" data-more="${key}">Show all ${g.length}${icon("chev", 14)}</button>` : ""}</div></div>`;
  });
  const done = rows.filter((r) => S.done[r.id] && !dueIds.has(r.id));
  if (done.length) list += `<div class="q-group"><h3>Done today <span>${done.length}</span><a class="h3-link" href="#leads/recent">All recent ›</a></h3><div class="list">${done.slice(0, S.open.done ? 999 : 4).map((r) => qRow(r, doneLabel(r))).join("")}
    ${done.length > 4 && !S.open.done ? `<button type="button" class="more" data-more="done">Show all ${done.length}${icon("chev", 14)}</button>` : ""}</div></div>`;
  const r = S.callSel ? leadOf(S.callSel) : null, pct = doneN + left ? Math.round((doneN / (doneN + left)) * 100) : 0;
  return `<div class="split${S.open.pane ? " open" : ""}">
    <div class="pane-list"><div class="page-head lt mob-only"><h1>Calls</h1></div>
      <div class="prog-card"><div class="progress-row"><span class="prog-n"><b>${left}</b> to call now</span><span class="muted"><b>${doneN}</b> done today</span></div>
      <div class="progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Calls done today"><i style="width:${pct}%"></i></div>
        ${touch ? `<label class="switch-row"><span>Dial the next lead by itself</span><input type="checkbox" class="switch" data-auto${S.auto ? " checked" : ""}></label>` : ""}</div>
      ${list || '<p class="empty">Nothing to call right now. Well done.</p>'}</div>
    <div class="pane-lead">${r ? leadHtml(r, "calls") : '<p class="empty">Pick a lead from the list.</p>'}</div></div>`;
}

// auto-dial: after a save, the next lead is dialled after a short countdown that can be paused (phones only)
function startCount() {
  stopCount();
  const r = S.callSel && leadOf(S.callSel), ph = r && digits(r.phone);
  if (!S.auto || !touch || !ph || S.route.view !== "calls") return;
  S.count = { id: r.id, n: 3 };
  S.count.t = setInterval(() => {
    if (!S.count) return;
    S.count.n--;
    const el = $("#cd-n"); if (el) el.textContent = S.count.n;
    if (S.count.n <= 0) { const id = S.count.id; stopCount(); S.called = { id, t: Date.now() }; location.href = "tel:+" + ph; }
  }, 1000);
}
function stopCount() { if (S.count) { clearInterval(S.count.t); S.count = null; const el = $(".countdown"); if (el) el.remove(); } }

// ---------------------------------------------------------------- one lead (call list pane and full page)

function waLink(r, tpl) {
  const first = (String(r.name || "").split(/\s+/)[0] || "").replace(/[^\p{L}.'-]/gu, ""), m = S.data.meta;
  const text = tpl.text.replaceAll("{name}", first ? first[0].toUpperCase() + first.slice(1).toLowerCase() : "there").replaceAll("{course}", (m.courses && m.courses[r.tab]) || r.tab).replaceAll("{rep}", m.rep || S.name);
  return "https://wa.me/" + digits(r.phone) + "?text=" + encodeURIComponent(text);
}

function leadHtml(r, mode) {
  const ph = digits(r.phone), done = S.done[r.id], closed = r.st === "closed", page = mode === "page", tpls = S.data.meta.templates || [], cb = cbOf(r.id);
  const who = r.who === "student" ? "Student" : r.who === "working" ? "Working" + (r.yrs ? ", " + r.yrs + " yrs" : "") : "";
  const facts = [who || (closed ? "" : "Not known yet: student or working?"), ...(r.worries || []).map((w) => "Worried about " + w),
    (r.calls || 0) + (r.calls === 1 ? " call" : " calls") + (r.spoke ? ", spoke " + r.spoke + (r.spoke === 1 ? " time" : " times") : ", never spoke"),
    r.enq > 1 ? "Enquired " + r.enq + " times" : "", r.demo ? "Asked for a 1:1 demo" : "", r.promised ? "Promised a call-back or decision" : "",
    r.source ? "Came from: " + r.source : "", r.win && r.win !== "Any time in shift" ? "Best time: " + r.win : ""].filter(Boolean);
  const asked = (r.history || []).length ? r.history[r.history.length - 1].replace(/^(\d\d? [A-Za-z]{3}) · /, "$1: ") : "";
  const count = S.count && S.count.id === r.id && !page ? `<div class="countdown"><span>Calling ${esc(r.name)} in <b id="cd-n">${S.count.n}</b></span><button type="button" class="btn btn-sm" data-pause>Pause</button></div>` : "";
  // Apple Contacts style: the avatar and name, the number, then four big action tiles (Call is the green one)
  const head = `${count}<div class="lead-head">
      <div class="lh-id">${av(r, true)}<div class="lh-txt"><h1>${esc(r.name || "(no name)")}</h1>${r.phone ? `<p class="phone">${esc(r.phone)}</p>` : ""}
        <div class="meta">${pill(r.stage)}${closed ? "" : prio(r)}<span class="tag">${esc(courseOf(r.tab))}</span>${r.grade ? `<span class="tag">${esc(r.grade)}</span>` : ""}<span class="muted small">${esc(r.id)}</span></div></div></div>
      <div class="acts">${ph ? `<a class="act act-call" href="tel:+${ph}" data-called>${icon("calls", 22)}<span>Call</span></a>
        <details class="menu"><summary class="act" aria-label="WhatsApp: pick a message">${icon("wa", 22)}<span>WhatsApp</span></summary><div class="menu-box"><p class="menu-title">Send on WhatsApp</p><p class="small muted">Pick a message. It opens in WhatsApp, ready to send.</p>
          ${tpls.map((t) => `<a href="${esc(waLink(r, t))}" target="_blank" rel="noopener" data-tpl="${esc(t.key)}"><b>${esc(t.name)}</b><span>${esc(t.when)}</span></a>`).join("")}
          <a href="https://wa.me/${ph}" target="_blank" rel="noopener"><b>Open the chat</b><span>No message typed</span></a></div></details>
        <button type="button" class="act" data-copy="${esc(r.phone)}" aria-label="Copy the number">${icon("copy", 22)}<span>Copy</span></button>` : ""}
        ${page ? "" : `<a class="act" href="#lead/${esc(r.id)}">${icon("history", 22)}<span>History</span></a>`}</div></div>`;
  const cbDueNow = cb && cb <= Date.now() + 10 * 60000;
  const why = done && !closed && !cbDueNow ? `<div class="why st-done"><b>Done today: ${esc(doneLabel(r))}.</b><span>${cb ? "Call-back set for " + esc(when(cb).toLowerCase() + ", " + fmtTime(cb)) + "." : "Call again only if something new happens."}</span></div>`
    : cb && !closed ? `<div class="why st-cb"><b>${cbDueNow ? "Call back now: they asked for " + esc(fmtTime(cb)) : "Call-back set for " + esc(when(cb).toLowerCase() + ", " + fmtTime(cb))}.</b>${r.why && !cbDueNow ? `<span>${esc(r.why)}</span>` : ""}</div>`
    : r.why && !closed ? `<div class="why st-${esc(r.st)}"><b>${esc(r.why)}</b>${r.todo ? `<span>${esc(r.todo)}</span>` : ""}</div>` : "";
  const brief = `<div class="brief"><h3>Before you call</h3>${closed ? "" : webCard(r) + whyChips(r)}<ul class="facts">${facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
    ${asked ? `<p class="asked"><span>They asked for</span> ${esc(asked)}</p>` : ""}${closed || !r.pitch ? "" : `<p class="pitch">${esc(r.pitch)}</p>`}</div>`;
  const log = closed ? '<p class="muted closed-note">This lead is closed. Change the stage on the right to reopen it.</p>' : `<div class="log" id="log"><h3>What happened on the call?</h3>
      <div class="out-btns out-main">${OUT_MAIN.map((k) => outBtn(r, k)).join("")}</div>
      <div class="out-btns out-close">${OUT_CLOSE.map((k) => outBtn(r, k)).join("")}${outBtn(r, "note")}</div>
      <div id="form">${S.form && S.form.id === r.id ? formHtml(r) : ""}</div></div>`;
  const notes = (r.notes || []).length ? `<ul class="notes">${r.notes.map((n) => { const m = /^(\d\d? [A-Za-z]{3}) · (.*)$/.exec(n); return `<li>${m ? `<time>${esc(m[1])}</time>` : ""}${esc(m ? m[2] : n)}</li>`; }).join("")}</ul>` : '<p class="muted">No notes yet. This is the first call.</p>';
  const ext = closed ? "" : hookHtml("lead", r, mode);
  if (!page) return `<button type="button" class="back" data-back>${icon("back", 20)}<span>Calls</span></button>${head}${why}${brief}${ext}${log}<div class="hist"><h3>Notes, newest first</h3>${notes}</div>`;

  // full page
  const x = r.info || {}, m = S.data.meta, e = S.edit && S.edit.id === r.id ? S.edit : null, D = S.det && S.det.id === r.id ? S.det : null;
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : "");
  const val = (k) => (x[k] !== undefined && x[k] !== "" ? x[k] : r[k] || "");
  const deal = x.deal !== undefined && x.deal !== "" ? (isNaN(+x.deal) ? x.deal : (BRAND.currencySymbol || "₹") + Number(x.deal).toLocaleString(LOC)) : "";
  const events = r.full ? ((r.events || []).length ? `<ol class="timeline">${r.events.map(eventHtml).join("")}</ol>` : notes) : `${notes}<div class="skel skel-lines" aria-label="Loading the full history"><i></i><i></i><i></i></div>`;
  const sel = (name, list, v, first) => `<select data-e="${name}"><option value="">${first}</option>${list.map((o) => `<option${o === v ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  const recs = (x.rec || []).filter((u) => /^https?:\/\//i.test(u));
  const recHtml = `<div class="recs"><h3>Call recordings${recs.length ? ` <span class="muted">${recs.length}</span>` : ""}</h3>
      ${r.full ? (recs.length ? `<ul>${recs.map((u, i) => `<li><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${icon("play", 16)}Recording ${i + 1}</a><span class="muted small">${esc(hostOf(u))}</span></li>`).join("")}</ul>` : '<p class="muted small">No recording saved for this lead yet.</p>') : '<div class="skel skel-lines" aria-label="Loading"><i></i></div>'}
      ${recDrop(r, "p")}</div>`;
  const details = D ? `<div class="edit det">${[["email", "Email", "email"], ["city", "City", "text"], ["country", "Country", "text"], ["deal", "Deal value (" + (BRAND.currencySymbol || "₹") + ")", "number"]].map(([k, l, t]) => `<label><span>${l}</span><input type="${t}" data-d="${k}" value="${esc(D[k])}"${t === "number" ? ' min="0" step="500"' : ""}></label>`).join("")}
      <div class="row-btns"><button type="button" class="btn btn-primary" data-det-save>Save details</button><button type="button" class="btn btn-ghost" data-det-cancel>Cancel</button></div><p class="form-error" id="det-error" role="alert"></p></div>`
    : `<dl class="dl">${row("Lead ID", esc(r.id))}${row("Phone", esc(r.phone))}${row("Email", esc(val("email")))}${row("City", esc(val("city")))}${row("Country", esc(r.country))}
        ${row("Courses", esc([r.tab, ...(x.also || r.also || [])].filter((t, i, a) => t && a.indexOf(t) === i).map(courseOf).join(", ")))}${row("Source", esc(val("source")))}${row("Interest", esc(r.grade))}${row("Deal value", esc(deal))}
        ${row("Assigned to", esc(x.assigned))}${row("Web score", esc(x.webScore))}${row("Calls", esc((r.calls || 0) + ", spoke " + (r.spoke || 0)))}
        ${row("First enquiry", r.first ? esc(fmtDay(r.first)) : "")}${row("Last enquiry", r.last ? esc(fmtDay(r.last) + " (" + ago(r.last) + ")") : "")}${row("Last contacted", esc(x.lastContacted))}
        ${row("Score", closed ? "" : esc(String(r.score ?? "")))}${row("Reason", esc(r.lost))}</dl>
      <button type="button" class="btn btn-sm" data-det-edit>Edit details</button>`;
  return `<button type="button" class="back always" data-back>${icon("back", 20)}<span>Back</span></button>${head}${why}
    <div class="lead-grid"><div>${brief}${ext}${log}${recHtml}<div class="hist"><h3>History</h3>${events}</div></div>
    <aside><h3>Details</h3>${details}
      <h3>Change without a call</h3>
      <div class="edit"><label><span>Stage</span>${sel("stage", m.stages, e ? e.stage : "", esc(r.stage || "New") + " (now)")}</label>
        <label><span>Next follow-up</span><input type="date" data-e="follow" value="${esc(e ? e.follow : "")}" min="${ymd(new Date())}"><small class="muted">${r.follow ? "Now: " + esc(when(r.follow)) + (cb ? ", " + esc(fmtTime(cb)) : "") : "None set"}</small></label>
        <label><span>Interest</span>${sel("grade", m.grades || [], e ? e.grade : "", esc(r.grade || "Not set") + " (now)")}</label>
        <label><span>Reason, if not buying</span>${sel("lost", m.lost, e ? e.lost : "", esc(r.lost || "None") + " (now)")}</label>
        <button type="button" class="btn btn-block" data-save-edit${e ? "" : " disabled"}>Save changes</button><p class="form-error" id="edit-error" role="alert"></p></div>
      ${(r.history || []).length ? `<h3>What they asked for</h3><ul class="notes">${r.history.slice().reverse().map((h) => { const mm = /^(\d\d? [A-Za-z]{3}) · (.*)$/.exec(h); return `<li>${mm ? `<time>${esc(mm[1])}</time>` : ""}${esc(mm ? mm[2] : h)}</li>`; }).join("")}</ul>` : ""}
    </aside></div>`;
}

function eventHtml(e) {
  const n = e.note || "";
  const kind = /^Called, |no ans|not ans|not reachable|switch|busy|not pick/i.test(n) ? ["miss", "Call, no answer"] : /^Spoke: not interested/i.test(n) ? ["lost", "Not interested"] : /^Wrong number|wrong no/i.test(n) ? ["lost", "Wrong number"]
    : /^Enrolled/i.test(n) ? ["won", "Enrolled"] : /^Spoke: |spoke|talked|explain|discuss|said|told/i.test(n) ? ["talk", "Conversation"] : n ? ["note", "Note"] : /recording/i.test(e.via || "") ? ["note", "Recording added"] : ["upd", "Updated"];
  const body = n ? n.replace(/^Spoke: /, "") : [e.stage ? "Stage: " + e.stage : "", e.follow ? "Follow-up: " + fmtDay(e.follow) : ""].filter(Boolean).join(", ");
  return `<li class="ev ev-${kind[0]}"><div class="ev-top"><b>${kind[1]}</b><time>${esc(fmtDay(e.t))}, ${esc(fmtTime(e.t))}${e.by ? " by " + esc(e.by.replace(" (desk)", "")) : ""}</time></div>${body ? `<p>${esc(body)}</p>` : ""}</li>`;
}

// ---------------------------------------------------------------- call form

const cbAt = (f) => { const [h, mi] = f.cb.split(":").map(Number), d = new Date(dateOf(f.follow)); d.setHours(h, mi, 0, 0); return d.getTime(); };
function soon(hours) { const d = new Date(Date.now() + hours * H); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return d; }

// ---- outcome buttons: the three everyday results first and biggest (left to right = how often they happen),
// the three that close the lead apart and quieter, "add a note" last. Keys 1-7 pick them on a computer.
const OUT_MAIN = ["no_answer", "busy", "spoke", "texted"], OUT_CLOSE = ["bought", "not_interested", "wrong_number"], OUT_KEYS = [...OUT_MAIN, ...OUT_CLOSE, "note"];
const OUT_SUB = { no_answer: "Not picked, switched off", busy: "Asked to call later", spoke: "Had a conversation", texted: "Texted first, call later" };
const OUT_ICON = { no_answer: "missed", busy: "clock", spoke: "chat", texted: "reply", bought: "star", not_interested: "xcircle", wrong_number: "phoneoff", note: "pencil" };
function outBtn(r, k) {
  const on = !!(S.form && S.form.id === r.id && S.form.outcome === k), n = OUT_KEYS.indexOf(k) + 1;
  return `<button type="button" class="btn out out-${k}${on ? " on" : ""}" data-outcome="${k}" aria-pressed="${on}"><span class="out-ic">${icon(OUT_ICON[k], OUT_MAIN.includes(k) ? 24 : 18)}</span><span class="out-l">${esc(k === "note" ? "Add a note, no call" : label(k))}</span>${OUT_SUB[k] ? `<small>${OUT_SUB[k]}</small>` : ""}<kbd aria-hidden="true">${n}</kbd></button>`;
}

// ---- "when to call again": days and call-back times, one tap each
function whenHtml(f, cbFirst) {
  const days = [[plusDays(0), "Today"], [plusDays(1), "Tomorrow"], [plusDays(3), "In 3 days"], [plusDays(7), "In a week"]];
  const dayRow = `<div class="choices">${days.map(([v, l]) => `<button type="button" class="choice${f.follow === v ? " on" : ""}" data-follow="${v}">${l}</button>`).join("")}
    <input type="date" data-f="follow" value="${esc(f.follow)}" min="${ymd(new Date())}" aria-label="Pick a date"></div>`;
  const now = new Date(), eve = new Date(now); eve.setHours(19, 0, 0, 0);
  const tmr = new Date(now); tmr.setDate(tmr.getDate() + 1); tmr.setHours(11, 0, 0, 0);
  const at = [...(now.getHours() < 18 ? [[eve, "This evening, 7 pm"]] : []), [tmr, "Tomorrow, 11 am"]];
  const cbRow = `<div class="choices">${[[1, "In 1 hour"], [2, "In 2 hours"]].map(([h, l]) => { const d = soon(h); return `<button type="button" class="choice${f.cb === hm(d) && f.follow === ymd(d) ? " on" : ""}" data-cbh="${h}">${l}</button>`; }).join("")}
    ${at.map(([d, l]) => `<button type="button" class="choice${f.cb === hm(d) && f.follow === ymd(d) ? " on" : ""}" data-cbat="${ymd(d)}|${hm(d)}">${l}</button>`).join("")}
    <input type="time" data-f="cb" value="${esc(f.cb)}" step="300" aria-label="Call-back time">${f.cb ? '<button type="button" class="link small" data-cbclear>No time</button>' : ""}</div>`;
  const note = `<p class="small muted fnote">${f.follow ? `You will see this lead again on ${esc(fmtDay(dateOf(f.follow)))}${f.cb ? ` at <b>${esc(fmtTime(cbAt(f)))}</b>, with a reminder` : ""}.` : ""}</p>`;
  return cbFirst ? `<div class="sub"><span class="sublbl">Call back at</span>${cbRow}</div><div class="sub"><span class="sublbl">Or on a day</span>${dayRow}</div>${note}`
    : `<div class="sub">${dayRow}</div><div class="sub"><span class="sublbl">At a time? (optional)</span>${cbRow}</div>${note}`;
}

// ---- remark dropdowns. Every answer is written into the CRM remark cell, e.g.
// "Spoke: working professional, 5 yrs experience, budget wants EMI. working in IT, decides: self, joins: January batch, next: send fee and payment link. <her words>"
const PROFILE = [["Student", "student", ""], ["Fresher (just graduated)", "student", "fresher"], ["Working in IT", "working", "working in IT"],
  ["Working, non-IT", "working", "working in a non-IT role"], ["Career break", "working", "career break"]];
const EXP = [["Under 1 year", "0"], ["1–2 years", "1"], ["3–5 years", "3"], ["5–10 years", "5"], ["10+ years", "10"]];
const BUDGET = ["Can pay in full", "Wants EMI", "Has a tight budget", "Company may pay", "Not discussed yet"];
const GOAL = ["Switch to an AI job", "Grow in current job", "Get a first job", "Freelance or own startup", "Learn for interest"];
const DECIDES = ["Self", "Parents", "Spouse", "Company or manager"];
const JOIN = ["The next batch", "A later batch", "Not sure yet"];
const NEXT = ["Send syllabus PDF", "Send fee and payment link", "Book a 1:1 demo", "Invite to the webinar", "Call back to close", "Waiting for their reply"];
// the next step suggests when to call again (until she picks a day herself)
const NEXT_DAYS = { "Send syllabus PDF": 1, "Send fee and payment link": 1, "Book a 1:1 demo": 1, "Invite to the webinar": 3, "Call back to close": 1, "Waiting for their reply": 2 };
const QUICK = {
  spoke: ["Asked for the syllabus", "Asked about EMI", "Will discuss with family", "Comparing other institutes", "Asked about placement support", "Wants a weekend batch",
    "Asked about the certificate", "Will pay after salary", "Sent details on WhatsApp", "Very keen"],
  note: ["Replied on WhatsApp", "Asked for the syllabus", "Asked for the payment link", "Will call back", "Seen, no reply"],
  texted: ["Sent course details on WhatsApp", "Sent batch dates and fee", "Sent the syllabus PDF", "Asked a good time to call", "Sent the webinar link"],
  no_answer: ["Switched off", "Not reachable", "Ringing, no answer", "Call cut"],
  busy: ["In a meeting", "Driving", "At work, call in the evening", "Call on the weekend"],
  not_interested: ["Fee too high for now", "Already joined elsewhere", "Not the right time", "Only wanted free content"],
  bought: ["Paid in full", "Paid by EMI", "Paid the first instalment"],
};
const lc = (s) => s ? s.charAt(0).toLowerCase() + s.slice(1) : "";
const expOf = (y) => { if (y === "" || y == null || isNaN(+y)) return ""; let v = ""; for (const [, n] of EXP) if (+y >= +n) v = n; return v; };
/** the note as written to the CRM: the dropdown answers first, then her own words */
function composeNote(f) {
  const p = PROFILE.find((x) => x[0] === f.prof), free = String(f.note || "").trim();
  let tags = [p && p[2], f.dec && "decides: " + lc(f.dec), f.join && "joins: " + f.join.replace(/^A /, "a ").replace(/^Not/, "not"), f.next && "next: " + lc(f.next)].filter(Boolean).join(", ");
  tags = tags.charAt(0).toUpperCase() + tags.slice(1);
  return tags ? tags + (free ? ". " + free : "") : free;
}

/** one line under Save: what will be written, so she can check it at a glance */
function sumText(f, r) {
  const closing = /^(not_interested|wrong_number|bought)$/.test(f.outcome), u = UPL["f:" + r.id];
  const parts = [f.outcome === "note" ? "Note" : label(f.outcome), f.grade, f.outcome === "not_interested" && f.lost, f.next && "next: " + lc(f.next),
    !closing && f.follow && "again " + fmtDay(dateOf(f.follow)) + (f.cb ? ", " + fmtTime(cbAt(f)) : ""),
    u && (u.state === "done" ? "recording ✓" : u.state === "up" ? "recording uploading…" : "recording failed")];
  return parts.filter(Boolean).join(" · ");
}
function saveLabel(r) {
  const u = UPL["f:" + r.id], base = S.route.view === "calls" ? "Save and next lead" : "Save";
  return u && u.state === "up" ? `${base} (recording ${Math.floor(100 * u.sent / u.size)}%)` : base;
}
function updSum() {
  const r = current(), f = S.form, s = $("#fsum"), b = $("[data-save]");
  if (!r || !f) return;
  if (s) s.textContent = sumText(f, r);
  if (b && !b.disabled) b.textContent = saveLabel(r);
}

function formHtml(r) {
  const f = S.form, m = S.data.meta, missed = (m.templates || []).find((t) => t.key === "missed");
  const sel = (name, list, val, first) => `<select data-f="${name}"><option value="">${first}</option>${list.map((x) => `<option${x === val ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
  const selv = (name, list, val, first) => `<select data-f="${name}"><option value="">${first}</option>${list.map(([l, v]) => `<option value="${esc(v)}"${v === String(val) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const chips = (field, list, val) => `<div class="choices">${list.map((x) => `<button type="button" class="choice${val === x ? " on" : ""}" data-pickf="${field}" data-v="${esc(x)}" aria-pressed="${val === x}">${esc(x)}</button>`).join("")}</div>`;
  const row = (lbl, inner) => `<div class="frow"><span class="lbl">${lbl}</span>${inner}</div>`;
  let n = 0;
  const step = (title, inner, hint) => `<section class="fstep"><h4><span class="sn">${++n}</span>${title}${hint ? ` <span class="muted small">${hint}</span>` : ""}</h4>${inner}</section>`;
  const gcls = (g) => /hot/i.test(g) ? " g-hot" : /warm/i.test(g) ? " g-warm" : /cold/i.test(g) ? " g-cold" : "";
  const grade = (m.grades || []).length ? `<div class="seg" role="group" aria-label="How keen are they">${m.grades.map((g) => `<button type="button" class="seg-b grade${gcls(g)}${f.grade === g ? " on" : ""}" data-grade="${esc(g)}" aria-pressed="${f.grade === g}">${esc(g)}</button>`).join("")}</div>` : "";
  const quick = (QUICK[f.outcome] || []).length ? `<div class="qchips">${QUICK[f.outcome].map((q) => `<button type="button" class="qchip${f.note.includes(q) ? " on" : ""}" data-quick="${esc(q)}">${f.note.includes(q) ? "✓ " : "+ "}${esc(q)}</button>`).join("")}</div>` : "";
  const remark = (ph, rows) => `${quick}<textarea data-f="note" rows="${rows || 3}" placeholder="${ph}">${esc(f.note)}</textarea>`;
  const rec = recDrop(r, "f");
  let h = "";
  if (f.outcome === "no_answer") {
    h = (missed && digits(r.phone) ? `<div class="wa-row"><a class="btn btn-wa" href="${esc(waLink(r, missed))}" target="_blank" rel="noopener" data-wa>Send the missed-call WhatsApp</a>
        <label class="check"><input type="checkbox" data-f="wa"${f.wa ? " checked" : ""}> I sent it</label></div>` : "")
      + step("Call them again", whenHtml(f)) + step("Note", remark("e.g. switched off", 2), "optional");
  } else if (f.outcome === "busy") {
    h = step("When can you call back?", whenHtml(f, true)) + step("Note", remark("e.g. in a meeting", 2), "optional");
  } else if (f.outcome === "spoke") {
    const filled = [f.yrs, f.goal, f.dec, f.budget, f.join, f.lost, f.stage].filter(Boolean).length;
    h = (grade ? step("How keen are they?", grade) : "")
      + step("Who are they?", chips("prof", PROFILE.map((p) => p[0]), f.prof) + (f.who && !f.prof ? `<p class="small muted fnote">Earlier notes say ${f.who === "working" ? "working" : "student"}. Tap the one that fits.</p>` : ""), "optional")
      + step("Next step", chips("next", NEXT, f.next))
      + step("Call them again", whenHtml(f))
      + step("What they said", remark("Their worry, what you answered, what they will do"))
      + step("Call recording", rec, "optional")
      + `<details class="fmore" data-about${store.get("aboutClosed", touch) ? "" : " open"}><summary><b>More about them</b> <span class="muted small">${filled} of 7 filled · optional · goes into their CRM profile</span></summary>
        <div class="fgrid">${row("Experience", selv("yrs", EXP, expOf(f.yrs), "Pick one"))}
        ${row("Goal", sel("goal", GOAL, f.goal, "Pick one"))}
        ${row("Who decides", sel("dec", DECIDES, f.dec, "Pick one"))}
        ${row("Budget", sel("budget", BUDGET, f.budget, "Pick one"))}
        ${row("Can join", sel("join", JOIN, f.join, "Pick one"))}
        ${row("Main worry", sel("lost", m.lost, f.lost, "None, or not said"))}
        ${row("Stage", sel("stage", m.stages.filter((s) => !isClosed(s)), f.stage, "Set automatically"))}</div></details>`;
  } else if (f.outcome === "not_interested") {
    h = step("Why not?", chips("lost", m.lost, f.lost)) + step("In their words", remark("e.g. joined another institute last week", 2)) + step("Call recording", rec, "optional")
      + `<p class="small muted fnote">This closes the lead. It leaves your call list.</p>`;
  } else if (f.outcome === "wrong_number") {
    h = `<p class="fnote">The number is wrong or does not exist. This closes the lead.</p>`;
  } else if (f.outcome === "texted") {
    h = step("What did you send?", remark("e.g. sent course details, asked when to call", 2))
      + step("Call them", whenHtml(f))
      + (grade ? step("How keen are they?", grade, "optional") : "")
      + `<p class="small muted fnote">Nothing else is needed now. Fill in who they are when they reply or you speak.</p>`;
  } else if (f.outcome === "bought") {
    h = `<p class="fnote won">They paid and enrolled 🎉 This marks the lead as Bought.</p>` + step("How they paid", remark("e.g. paid in full, EMI at checkout", 2)) + step("Call recording", rec, "optional");
  } else {
    h = step("What happened", remark("e.g. replied on WhatsApp: will join the next batch"))
      + step("Next step", chips("next", NEXT, f.next), "optional")
      + (grade ? step("How keen are they?", grade, "optional") : "")
      + step("Call them again", whenHtml(f))
      + `<details class="fmore"><summary><b>Stage</b> <span class="muted small">${esc(f.stage || "keep as it is")}</span></summary><div class="fgrid">${row("Stage", sel("stage", m.stages, f.stage, "Keep as it is"))}</div></details>`;
  }
  return `<div class="form">${h}${hookHtml("form", r, f)}<div class="form-foot"><div class="foot-btns"><button type="button" class="btn btn-primary btn-save" data-save>${saveLabel(r)}</button>
    <button type="button" class="btn btn-ghost" data-cancel>Cancel</button><span class="kbd-hint" aria-hidden="true">Ctrl + Enter</span></div>
    <p class="fsum" id="fsum" aria-live="polite">${esc(sumText(f, r))}</p><p class="form-error" id="form-error" role="alert"></p></div></div>`;
}

// ---------------------------------------------------------------- call recordings: picked on the phone, uploaded to storage in pieces
// (backend: POST /api/recordings/uploads, then PUT .../parts/:i; each piece is one S3 multipart part). Upload starts the moment a file is picked.
const UPL = {}; // "f:L123" (the call form) | "p:L123" (the lead page) -> { r, where, name, size, sent, state: up|done|err, url, err, local, promise }
const REC_ACCEPT = "audio/*,.mp3,.m4a,.aac,.amr,.wav,.3gp,.ogg,.opus,.webm,.flac";
const REC_EXT = /\.(mp3|m4a|aac|amr|wav|3gp|3gpp|ogg|oga|opus|webm|mp4|flac|wma)$/i;
const mb = (n) => (n / 1048576 < 0.1 ? "0.1" : (n / 1048576).toFixed(1)) + " MB";
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const MIC = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M10 17.5V11l4-1v6.2"/><circle cx="8.6" cy="17.5" r="1.4" fill="currentColor"/><circle cx="12.6" cy="16.2" r="1.4" fill="currentColor"/></svg>'; // an audio file (the Speak button has the mic)

function recDrop(r, where) {
  const k = where + ":" + r.id, u = UPL[k];
  let inner;
  if (!u) inner = `<label class="rec-pick"><input type="file" class="sr-only" accept="${REC_ACCEPT}" data-rec-file="${k}">${MIC}
      <span><b>Add the call recording</b><small>Tap to pick it from your phone${matchMedia("(pointer: fine)").matches ? ", or drop the file here" : ""}. mp3, m4a, amr…</small></span></label>`;
  else if (u.state === "up") inner = `<div class="rec-file"><b>${esc(u.name)}</b><small>Uploading: ${mb(u.sent)} of ${mb(u.size)}. You can keep filling the form.</small>
      <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(100 * u.sent / u.size)}"><i style="width:${Math.max(4, Math.floor(100 * u.sent / u.size))}%"></i></div>
      <button type="button" class="link small" data-rec-remove="${k}">Cancel</button></div>`;
  else if (u.state === "done") inner = `<div class="rec-file ok"><b>✓ ${esc(u.name)}</b><small>${mb(u.size)} · saved in recordings storage${where === "f" ? ". It is added to the CRM when you save." : " and added to the CRM."}</small>
      <audio controls preload="metadata" src="${esc(u.local)}"></audio><button type="button" class="link small" data-rec-remove="${k}">${where === "f" ? "Remove" : "Add another"}</button></div>`;
  else inner = `<div class="rec-file bad"><b>${esc(u.name)}</b><small>${esc(u.err)}</small>
      <div class="row-btns"><button type="button" class="btn btn-sm" data-rec-retry="${k}">Try again</button><button type="button" class="link small" data-rec-remove="${k}">Remove</button></div></div>`;
  return `<div class="rec-drop${u ? " " + u.state : ""}" data-rec-drop="${k}">${inner}</div>`;
}
function drawRec(k) {
  const u = UPL[k], el = document.querySelector(`[data-rec-drop="${k}"]`);
  const r = u ? u.r : leadOf(k.slice(2));
  if (el && r) el.outerHTML = recDrop(r, k[0]);
  updSum();
}
const b64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => rej(new Error("Could not read the file.")); fr.readAsDataURL(blob); });

async function recStart(k, r, file) {
  if (!file) return;
  if (!REC_EXT.test(file.name) && !/^audio\//.test(file.type)) { toast("That is not an audio file. Pick the call recording (mp3, m4a, amr…).", true); return; }
  if (file.size > 40 * 1048576) { toast("That recording is over 40 MB. Pick a shorter one.", true); return; }
  if (file.size < 1000) { toast("That file is empty.", true); return; }
  recDrop0(k);
  const u = UPL[k] = { r, where: k[0], file, name: file.name, size: file.size, sent: 0, state: "up", url: "", err: "", stop: false, local: URL.createObjectURL(file) };
  let finish; u.promise = new Promise((res) => { finish = res; });
  drawRec(k);
  try {
    const st = await api("up_start", { lead: r.id, leadName: r.name, name: file.name, size: file.size, mime: file.type || "" });
    for (let i = 0, off = 0; off < file.size; i++, off += st.chunk) {
      if (u.stop) return;
      const data = await b64(file.slice(off, off + st.chunk));
      let out;
      for (let t = 0; ; t++) {
        try { out = await api("up_chunk", { uid: st.uid, i, data }); break; }
        catch (e) { if (t >= 2 || u.stop || /expired|missing|wrong size|log in|not connected|not set up/i.test(e.message)) throw e; await sleep(1500 * (t + 1)); }
      }
      if (u.stop) return;
      u.sent = Math.min(file.size, off + st.chunk); drawRec(k);
      if (out && out.done) u.url = out.url;
    }
    if (!u.url) throw new Error("The upload did not finish. Try again.");
    u.state = "done";
    if (u.where === "p") addRecordingUrl(r, u.url);
  } catch (e) { if (!u.stop) { u.state = "err"; u.err = e.message || "The upload failed."; } }
  finally { if (!u.stop) drawRec(k); finish(); }
}
/** forget an upload (stops it if it is still running) */
function recDrop0(k) { const u = UPL[k]; if (!u) return; u.stop = true; if (u.local) URL.revokeObjectURL(u.local); delete UPL[k]; }

function patch(id, set) { S.patch[id] = { at: Date.now(), set: { ...((S.patch[id] || {}).set || {}), ...set } }; if (S.by[id]) Object.assign(S.by[id], set); delete S.extra[id]; }

/** Steps that cannot be skipped (owner 14 Dec). Spoke: how keen, who they are, next step, what they said in her words, when again.
 *  (16 Dec: "who they are" is optional.) Not interested: the reason and a few words. Enrolled: how they paid. No answer / busy / note: when to try again.
 *  The server (src/domain/log.js) refuses the same, so an old copy of the app cannot skip them either. */
const REQ_FREE = 15; // characters of her own words (quick chips count) in "What they said"
function checkForm(f) {
  const closing = /^(not_interested|wrong_number|bought)$/.test(f.outcome);
  const free = String(f.note || "").trim();
  if (f.outcome === "spoke") {
    if ((S.data.meta.grades || []).length && !f.grade) return "Step 1: pick how keen they are.";
    // who they are: optional (the server does not require it either)
    if (!f.next) return "Step 3: pick the next step.";
    if (free.length < REQ_FREE) return "Write what they said: their worry, what you answered, what they will do (a full sentence).";
  }
  if (f.outcome === "note" && composeNote(f).length < 8) return "Write a short note: what happened and what comes next.";
  if (f.outcome === "texted" && free.length < 4) return "Tap what you sent, or write it in a few words.";
  if (f.outcome === "not_interested" && !f.lost) return "Pick the reason.";
  if (f.outcome === "not_interested" && free.length < 4) return "Write in a few words why they said no.";
  if (f.outcome === "bought" && free.length < 4) return "Pick how they paid.";
  if (!closing && !f.follow) return "Pick the next follow-up date.";
  if (!closing && f.follow < ymd(new Date())) return "The next follow-up date is in the past.";
  const u = UPL["f:" + f.id];
  if (u && u.state === "err") return "The recording did not upload. Tap Try again, or Remove it to save without it.";
  if (!closing && f.cb && cbAt(f) < Date.now() - 5 * 60000) return "That call-back time has already passed. Pick a later time or another day.";
  return "";
}

async function save(r) {
  const f = S.form, err = $("#form-error"), msg = checkForm(f);
  if (msg) { err.textContent = msg; return; }
  const closing = /^(not_interested|wrong_number|bought)$/.test(f.outcome), cbMs = !closing && f.cb ? cbAt(f) : 0;
  const spoke = f.outcome === "spoke";
  const texted = f.outcome === "texted";
  const args = { id: r.id, tab: r.tab, outcome: texted ? "note" : f.outcome, note: texted ? TEXTED + ": " + composeNote(f) : composeNote(f), follow: closing ? "" : f.follow, stage: f.stage, lost: f.lost, grade: f.grade,
    who: spoke ? f.who : "", yrs: spoke ? f.yrs : "", budget: spoke ? lc(f.budget) : "", goal: spoke ? lc(f.goal) : "", wa: f.wa, rec: "", cb: closing ? "" : f.cb };
  const uk = "f:" + r.id, up = UPL[uk];
  const recUrl = () => (up && up.state === "done" ? up.url : String(f.rec || "").trim());
  args.rec = recUrl();
  hook("beforeSave", r, f, args); // a feature module may add fields to what is saved (args.x = {...})
  if (cbMs) askNotify(); // the save click lets the browser ask once for reminder pop-ups
  const prevDone = S.done[r.id], prevCb = S.cb[r.id], fast = S.route.view === "calls";
  const ok = (out) => {
    hook("afterSave", r, args, out);
    S.done[r.id] = { outcome: f.outcome, at: (S.done[r.id] || {}).at || Date.now(), practice: out.practice };
    if (!out.practice) patch(r.id, { stage: out.stage || r.stage, follow: out.followMs || (closing ? 0 : r.follow), lost: out.lost || r.lost, grade: out.grade || r.grade,
      note: (out.remark || "").replace(/^\S+\s+/, "") || r.note, calls: (r.calls || 0) + (f.outcome === "note" || texted ? 0 : 1), touch: Date.now(), hasRec: r.hasRec || !!out.rec || !!args.rec });
    if (!out.practice && args.rec) { const ex = S.extra[r.id]; if (ex) { ex.info = ex.info || {}; ex.info.rec = [...(ex.info.rec || []), args.rec].filter((x, i, a) => a.indexOf(x) === i); } }
    if (UPL[uk] === up) recDrop0(uk);
    return out;
  };
  const undo = () => { if (prevDone) S.done[r.id] = prevDone; else delete S.done[r.id]; setCb(r.id, prevCb || 0); };

  if (fast) { // the call list: show the next lead now, save in the background
    S.done[r.id] = { outcome: f.outcome, at: Date.now(), pending: true };
    if (!closing) setCb(r.id, cbMs); // a new date without a time clears an older call-back time
    S.form = null; S.callSel = nextCall(r.id); S.open.pane = !!S.callSel && S.open.pane;
    buzz(14); startCount(); render(); window.scrollTo(0, 0);
    const waitRec = up && up.state === "up" ? up.promise.then(() => { args.rec = recUrl(); if (!args.rec) toast("The recording for " + r.name + " did not upload. The call is saved without it.", true); }) : Promise.resolve();
    waitRec.then(() => send("log", args, "Call with " + r.name)).then((out) => { ok(out); toast(out.practice ? "Practice mode: " + r.name + " checked, nothing written to the CRM." : "Saved to the CRM: " + r.name + "."); refreshQuiet(); })
      .catch(() => { undo(); refreshQuiet(); });
    return;
  }
  const btn = $("[data-save]");
  btn.disabled = true; err.textContent = "";
  try {
    if (up && up.state === "up") { btn.textContent = "Waiting for the recording…"; await up.promise; if (up.state !== "done") throw new Error("The recording did not upload. Tap Try again, or Remove it to save without it."); args.rec = recUrl(); }
    btn.textContent = "Saving…";
    const out = ok(await send("log", args, "Call with " + r.name, true));
    if (!closing) setCb(r.id, cbMs);
    S.form = null; buzz(14);
    toast(out.practice ? "Practice mode: checked, nothing written to the CRM." : "Saved to the CRM.");
    render(); window.scrollTo(0, 0);
  } catch (x) { undo(); err.textContent = x.message; btn.disabled = false; btn.textContent = saveLabel(r); }
}
/** redraw after a background save, unless the salesperson is typing */
function refreshQuiet() { if (!S.form && !S.edit && !S.det && !S.add && !S.count) render(); }

async function saveEdit(r, set, quiet) {
  const err = $("#edit-error");
  try {
    const out = await send("log", { id: r.id, tab: r.tab, outcome: "update", ...set }, "Change to " + r.name, !quiet);
    if (!out.practice) patch(r.id, { stage: out.stage || r.stage, follow: out.followMs || r.follow, lost: out.lost || r.lost, grade: out.grade || r.grade });
    if (set.follow && !out.practice) setCb(r.id, 0);
    S.edit = null;
    toast(out.practice ? "Practice mode: checked, nothing written to the CRM." : "Saved to the CRM.");
    render();
  } catch (x) { if (err && !quiet) err.textContent = x.message; else toast(x.message, true); }
}

async function saveDetails(r) {
  const D = S.det, x = (S.extra[r.id] || {}).info || {}, err = $("#det-error"), btn = $("[data-det-save]");
  const cur = { email: x.email ?? r.email ?? "", city: x.city ?? r.city ?? "", country: r.country || "", deal: String(x.deal ?? "") };
  const fields = {};
  ["email", "city", "country", "deal"].forEach((k) => { const v = String(D[k] ?? "").trim(); if (v !== String(cur[k] ?? "").trim()) fields[k] = v; });
  if (!Object.keys(fields).length) { err.textContent = "Nothing changed."; return; }
  if (fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) { err.textContent = "That email does not look right."; return; }
  btn.disabled = true; btn.textContent = "Saving…"; err.textContent = "";
  try {
    const out = await send("log", { id: r.id, tab: r.tab, outcome: "update", fields }, "Details of " + r.name, true);
    if (!out.practice) {
      const l = S.by[r.id], ex = S.extra[r.id];
      if (l) ["email", "city", "country"].forEach((k) => { if (k in fields) l[k] = fields[k]; });
      if (ex) { ex.info = ex.info || {}; ["email", "city", "deal"].forEach((k) => { if (k in fields) ex.info[k] = fields[k]; }); if ("country" in fields) ex.country = fields.country; }
    }
    S.det = null;
    toast(out.practice ? "Practice mode: checked, nothing written to the CRM." : "Details saved to the CRM.");
    render();
  } catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = "Save details"; }
}

/** a recording uploaded from the lead page goes straight into the CRM's Call Recording column */
async function addRecordingUrl(r, url) {
  const k = "p:" + r.id, u = UPL[k];
  try {
    const out = await send("log", { id: r.id, tab: r.tab, outcome: "update", rec: url }, "Recording for " + r.name, true);
    if (!out.practice) { const ex = S.extra[r.id]; if (ex) { ex.info = ex.info || {}; ex.info.rec = [...(ex.info.rec || []), url].filter((x, i, a) => a.indexOf(x) === i); } if (S.by[r.id]) S.by[r.id].hasRec = true; }
    if (u) u.crmFail = false;
    toast(out.practice ? "Practice mode: the recording is stored, nothing written to the CRM." : "Recording saved to the CRM.");
    if (!S.form && !S.edit && !S.det) render(); else drawRec(k);
  } catch (e) { if (u) { u.state = "err"; u.crmFail = true; u.err = "It is stored, but the CRM did not save it: " + e.message; drawRec(k); } else toast(e.message, true); }
}

function leadPageHtml() {
  const r = leadOf(S.route.arg);
  if (!r) return S.loading[S.route.arg] ? '<div class="skel" aria-label="Opening the lead"><i class="skel-h"></i><i class="skel-card"></i><div class="skel-lines"><i></i><i></i><i></i><i></i></div></div>' : '<p class="empty">Lead not found.</p>';
  return `<div class="lead-page">${leadHtml(r, "page")}</div>`;
}

// ---------------------------------------------------------------- leads

function filtered() {
  const f = S.f, q = f.q.trim().toLowerCase(), qd = digits(q);
  let rows = S.L.filter(VIEWS[f.tab] ? VIEWS[f.tab][1] : () => true);
  if (f.course) rows = rows.filter((l) => l.tab === f.course || l.also.includes(f.course));
  if (f.stage) rows = rows.filter((l) => (l.stage || "New") === f.stage);
  if (f.where) rows = rows.filter((l) => (digits(l.phone).startsWith("91") || /india/i.test(l.country)) === (f.where === "india"));
  if (f.source) rows = rows.filter((l) => (l.source || "Not known") === f.source);
  if (f.pr) rows = rows.filter((l) => tierOf(l) === +f.pr);
  if (f.enq) rows = rows.filter((l) => l.lastEnq && -dayDiff(l.lastEnq) < +f.enq);
  if (q) rows = rows.filter((l) => l.name.toLowerCase().includes(q) || l.id.toLowerCase() === q || (qd.length >= 4 && digits(l.phone).includes(qd)) || (q.length >= 3 && l.email.toLowerCase().includes(q)));
  const key = f.sort || (f.tab === "recent" ? "recent" : f.tab === "today" || f.tab === "overdue" ? "follow" : "score"), dir = f.sort ? f.dir : key === "follow" ? 1 : -1;
  const val = (l) => (key === "recent" ? lastAt(l) : key === "name" || key === "tab" || key === "stage" || key === "source" ? String(l[key]).toLowerCase() : key === "follow" ? l.follow || (dir > 0 ? Infinity : 0) : key === "score" ? (4 - (tierOf(l) || 4)) * 1000 + (l.score || 0) : l[key] || 0);
  return rows.sort((a, b) => (val(a) < val(b) ? -dir : val(a) > val(b) ? dir : 0));
}
const sources = () => Object.entries(S.L.reduce((a, l) => { const k = l.source || "Not known"; a[k] = (a[k] || 0) + 1; return a; }, {})).sort((a, b) => b[1] - a[1]);

function leadsHtml() {
  const f = S.f, rows = filtered(), courses = [...new Set(S.L.map((l) => l.tab))].sort(), m = S.data.meta;
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`;
  const nf = ["course", "stage", "source", "enq", "where", "pr"].filter((k) => f[k]).length, showF = !isPhone() || S.open.filters || nf;
  return `<div class="page-head lt"><div><h1>Leads</h1><p class="lt-date">${rows.length} of ${S.L.length}</p></div>
      <div class="head-acts">${S.role === "manager" ? `<button type="button" class="icon-btn" data-export aria-label="Export CSV" title="Export CSV">${icon("download", 20)}</button>` : ""}${m.canAdd ? `<button type="button" class="btn btn-primary btn-add" data-add>${icon("plus", 18)}<span>Add a lead</span></button>` : ""}</div></div>
    <div class="searchbar">${icon("search", 17)}<input type="search" id="lsearch" value="${esc(f.q)}" placeholder="Name, phone or email" aria-label="Filter leads"></div>
    <div class="tabs" role="tablist">${Object.keys(VIEWS).map((k) => `<a href="#leads/${k}" class="${f.tab === k ? "on" : ""}" role="tab" aria-selected="${f.tab === k}">${VIEWS[k][0]} <span>${count(k)}</span></a>`).join("")}</div>
    <button type="button" class="filt-btn mob-only${nf ? " on" : ""}" data-filters aria-expanded="${!!showF}">${icon("filter", 17)}Filters${nf ? " · " + nf : ""}</button>
    <div class="filters"${showF ? "" : " hidden"}>
      <select data-filter="course" aria-label="Course"><option value="">All courses</option>${courses.map((c) => opt(c, courseOf(c), f.course)).join("")}</select>
      <select data-filter="stage" aria-label="Stage"><option value="">All stages</option>${m.stages.map((s) => opt(s, s, f.stage)).join("")}</select>
      <select data-filter="source" aria-label="Source"><option value="">All sources</option>${sources().map(([s, n]) => opt(s, (s.length > 38 ? s.slice(0, 37) + "…" : s) + " (" + n + ")", f.source)).join("")}</select>
      <select data-filter="enq" aria-label="Enquiry date">${opt("", "Any enquiry date", f.enq)}${opt("1", "Enquired today", f.enq)}${opt("7", "Enquired in the last 7 days", f.enq)}${opt("30", "Enquired in the last 30 days", f.enq)}</select>
      <select data-filter="where" aria-label="Country">${opt("", (BRAND.country || "India") + " and abroad", f.where)}${opt("india", (BRAND.country || "India") + " only", f.where)}${opt("abroad", "Abroad only", f.where)}</select>
      <select data-filter="pr" aria-label="Priority">${opt("", "All priorities", f.pr)}${[1, 2, 3].map((p) => opt(String(p), "P" + p + " (" + S.L.filter((l) => tierOf(l) === p).length + ")", f.pr)).join("")}</select>
      ${f.course || f.stage || f.source || f.enq || f.where || f.pr || f.q ? '<button type="button" class="link small" data-clear-filters>Clear filters</button>' : ""}</div>
    <div id="ltable">${leadsTable(rows)}</div>`;
}

function leadsTable(rows) {
  const f = S.f, th = (k, l) => `<th><button type="button" class="th${f.sort === k ? " on" : ""}" data-sort="${k}">${l}${f.sort === k ? (f.dir > 0 ? " ▲" : " ▼") : ""}</button></th>`;
  if (!rows.length) return '<p class="empty">No lead matches these filters.</p>';
  if (isPhone()) return `<div class="list">${rows.slice(0, f.limit).map((l) => { const d = l.follow ? dayDiff(l.follow) : null, cb = cbOf(l.id), late = d != null && d < 0 && !isClosed(l.stage);
      return `<div class="line" data-lead="${esc(l.id)}" tabindex="0" role="link">${av(l)}<div class="line-main"><b>${esc(l.name)}</b> ${prio(l)}
        <div class="sub">${pill(l.stage)} ${esc(courseOf(l.tab))}</div>${f.tab === "recent" && lastAt(l) ? `<div class="sub">Last contact ${esc(ago(lastAt(l)))}${S.done[l.id] ? " · " + esc(doneLabel(l)) : ""}</div>` : ""}${l.follow ? `<div class="sub${late ? " late" : ""}">Follow-up ${esc(when(l.follow).toLowerCase())}${cb ? ", " + esc(fmtTime(cb)) : ""}</div>` : ""}</div>
        <div class="line-side">${callBtn(l)}</div></div>`; }).join("")}</div>
    ${rows.length > f.limit ? `<button type="button" class="btn btn-block more-rows" data-more-rows>Show 50 more (${rows.length - f.limit} left)</button>` : ""}`;
  return `<div class="table-wrap"><table class="grid"><thead><tr>${th("name", "Name")}${th("score", "Priority")}<th>Phone</th>${th("tab", "Course")}${th("stage", "Stage")}<th class="c-note">Last note</th>${th("follow", "Next follow-up")}${th("calls", "Calls")}${th("lastEnq", "Last enquiry")}${th("source", "Source")}<th></th></tr></thead>
    <tbody>${rows.slice(0, f.limit).map((l) => { const d = l.follow ? dayDiff(l.follow) : null, ph = digits(l.phone), cb = cbOf(l.id);
      return `<tr data-lead="${esc(l.id)}" tabindex="0"><td><b>${esc(l.name)}</b>${l.demo && !isClosed(l.stage) ? '<span class="flag">asked for demo</span>' : ""}</td><td title="${esc((l.top || []).join(", "))}">${prio(l)}</td><td class="nowrap">${esc(l.phone)}</td><td>${esc(courseOf(l.tab))}</td><td>${pill(l.stage)}</td>
        <td class="c-note">${esc(l.note)}</td><td class="nowrap${d != null && d < 0 && !isClosed(l.stage) ? " late" : ""}">${esc(when(l.follow))}${cb ? ", " + esc(fmtTime(cb)) : ""}</td><td>${l.calls}</td><td class="nowrap">${esc(ago(l.lastEnq))}</td>
        <td class="c-src">${esc(l.source)}</td><td class="nowrap">${ph ? `<a class="btn btn-sm btn-call" href="tel:+${ph}" data-stop>Call</a>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
    ${rows.length > f.limit ? `<button type="button" class="btn more-rows" data-more-rows>Show 50 more (${rows.length - f.limit} left)</button>` : ""}`;
}

function exportCsv() {
  const rows = filtered();
  const cols = [["Lead ID", "id"], ["Name", "name"], ["Phone", "phone"], ["Email", "email"], ["Course", (l) => courseOf(l.tab)], ["Stage", "stage"], ["Interest", "grade"],
    ["Next follow-up", (l) => (l.follow ? ymd(new Date(l.follow)) : "")], ["Calls", "calls"], ["Times spoken", "spoke"], ["Source", "source"], ["City", "city"], ["Country", "country"],
    ["Last enquiry", (l) => (l.lastEnq ? ymd(new Date(l.lastEnq)) : "")], ["Lost reason", "lost"], ["Last note", "note"]];
  // a cell starting with = + - @ would run as a formula in Excel: keep it as text
  const cell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = "﻿" + [cols.map((c) => c[0]), ...rows.map((l) => cols.map(([, k]) => (typeof k === "function" ? k(l) : l[k])))].map((r) => r.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = String(BRAND.shortName || "sales").toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-leads-" + ymd(new Date()) + ".csv";
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast("Exported " + rows.length + (rows.length === 1 ? " lead." : " leads."));
}

// ---------------------------------------------------------------- add a lead

function addHtml() {
  const a = S.add, m = S.data.meta, courses = m.addCourses && m.addCourses.length ? m.addCourses : [];
  const field = (k, l, type, ph, extra = "") => `<label class="field"><span>${l}</span><input type="${type}" data-a="${k}" value="${esc(a[k])}" placeholder="${ph}"${extra}></label>`;
  const res = a.result;
  const body = res ? `<div class="add-result">${res.duplicate && !res.pending ? `<p><b>Already in the CRM:</b> ${esc(res.name)}${res.tab ? " (" + esc(courseOf(res.tab)) + ")" : ""}.</p><div class="row-btns"><button type="button" class="btn btn-primary" data-lead="${esc(res.id)}">Open the lead</button><button type="button" class="btn btn-ghost" data-close-add>Close</button></div>`
      : res.duplicate ? `<p><b>Already added</b> and waiting for the CRM to file it: ${esc(res.name)}.</p>${res.status ? `<p class="muted small">CRM status: ${esc(res.status)}</p>` : ""}<div class="row-btns"><button type="button" class="btn" data-close-add>Close</button></div>`
      : res.practice ? `<p><b>Practice mode.</b> The details are fine, but nothing was added to the CRM.</p><div class="row-btns"><button type="button" class="btn btn-primary" data-add-again>Add another</button><button type="button" class="btn btn-ghost" data-close-add>Close</button></div>`
      : `<p><b>Added.</b> ${esc(res.name)} is in the CRM's WhatsApp Leads tab. The CRM gives the Lead ID and files it under ${esc(res.course)}. It shows here after the next refresh.</p><div class="row-btns"><button type="button" class="btn btn-primary" data-add-again>Add another</button><button type="button" class="btn btn-ghost" data-close-add>Close</button></div>`}</div>`
    : `${field("name", "Name", "text", "Full name", ' autocomplete="off" maxlength="80"')}${field("phone", "Phone, with country code", "tel", BRAND.phonePlaceholder || "+91 98765 43210", ' maxlength="24"')}
      <label class="field"><span>Course</span><select data-a="course"><option value="">Pick the course</option>${courses.map((c) => `<option${c === a.course ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <div class="two">${field("email", "Email (optional)", "email", "name@example.com", ' maxlength="120"')}${field("city", "City (optional)", "text", "e.g. Pune", ' maxlength="60"')}</div>
      ${field("country", "Country", "text", BRAND.country || "India", ' maxlength="60"')}
      <label class="field"><span>Note (optional)</span><textarea data-a="note" maxlength="500" placeholder="e.g. called the office, wants the weekend batch">${esc(a.note)}</textarea></label>
      <div class="row-btns"><button type="button" class="btn btn-primary" data-add-save${a.busy ? " disabled" : ""}>${a.busy ? "Checking…" : "Add the lead"}</button><button type="button" class="btn btn-ghost" data-close-add>Cancel</button></div>
      <p class="form-error" role="alert">${esc(a.error || "")}</p>`;
  return `<div class="modal-back" data-close-add><div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-h">
    <h2 id="add-h">Add a lead</h2><p class="muted small">For someone who called or messaged directly. The CRM checks for duplicates, gives the Lead ID and files the lead under its course.</p>${body}</div></div>`;
}
const newAdd = () => ({ name: "", phone: (BRAND.phonePrefix || "+91") + " ", email: "", course: "", city: "", country: BRAND.country || "India", note: "", error: "", busy: false, result: null });

async function saveAdd() {
  const a = S.add, dg = digits(a.phone);
  a.error = a.name.trim().length < 2 ? "Enter the name." : !/^\s*\+/.test(a.phone) || dg.length < 8 || dg.length > 15 ? "Enter the phone number with + and the country code, for example +91 98765 43210."
    : a.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim()) ? "That email does not look right." : !a.course ? "Pick the course." : "";
  if (!a.error) {
    const local = S.L.find((l) => digits(l.phone).slice(-10) === dg.slice(-10));
    if (local) { a.result = { duplicate: true, id: local.id, name: local.name, tab: local.tab }; render(); return; }
    a.busy = true; render();
    try { a.result = await send("add", { name: a.name, phone: a.phone, email: a.email, course: a.course, city: a.city, country: a.country, note: a.note }, "New lead " + a.name, true); }
    catch (x) { a.error = x.message; }
    a.busy = false;
  }
  if (S.add === a) render();
}

// ---------------------------------------------------------------- follow-ups

function followupsHtml() {
  const rows = openLeads().filter((l) => l.follow).sort((a, b) => a.follow - b.follow || (cbOf(a.id) || 9e15) - (cbOf(b.id) || 9e15));
  const groups = [["Overdue", (d) => d < 0, "late"], ["Today", (d) => d === 0], ["Tomorrow", (d) => d === 1], ["Next 7 days", (d) => d > 1 && d <= 7], ["Later", (d) => d > 7]];
  const move = (l) => `<select data-move="${esc(l.id)}" aria-label="Move the follow-up" data-stop><option value="">Move</option><option value="${plusDays(0)}">Today</option><option value="${plusDays(1)}">Tomorrow</option><option value="${plusDays(3)}">In 3 days</option><option value="${plusDays(7)}">In a week</option></select>`;
  const none = openLeads().filter((l) => !l.follow && l.spoke).length, cbs = cbList();
  return `<div class="page-head lt"><div><h1>Follow-ups</h1><p class="lt-date">${rows.length} leads have a date${cbs.length ? ", " + cbs.length + " with a call-back time" : ""}</p></div></div>
    ${none ? `<p class="hint">${none === 1 ? "1 lead you spoke to has" : none + " leads you spoke to have"} no follow-up date. <a href="#calls">Find ${none === 1 ? "it" : "them"} in your call list.</a></p>` : ""}
    ${cbs.length ? `<section class="fgroup"><div class="sec-head"><h2>Call-back times <span>${cbs.length}</span></h2></div><div class="list">${cbs.map((x) => leadLine(x.l, "", `<span class="fdate${x.ms < Date.now() ? " late" : ""}">${icon("clock", 13)}${esc(when(x.ms))}, ${esc(fmtTime(x.ms))}</span>`)).join("")}</div></section>` : ""}
    ${groups.map(([title, test, cls]) => { const g = rows.filter((l) => test(dayDiff(l.follow))); if (!g.length) return ""; const cap = S.open["f" + title] ? g.length : 12;
      return `<section class="fgroup"><div class="sec-head"><h2 class="${cls || ""}">${title} <span>${g.length}</span></h2></div>
        <div class="list">${g.slice(0, cap).map((l) => leadLine(l, move(l), `<span class="fdate${cls ? " late" : ""}">${icon("clock", 13)}${esc(fmtDay(l.follow))}${cbOf(l.id) ? ", " + esc(fmtTime(cbOf(l.id))) : ""}</span>`)).join("")}
        ${g.length > cap ? `<button type="button" class="more" data-more="f${title}">Show all ${g.length}${icon("chev", 14)}</button>` : ""}</div></section>`; }).join("") || '<p class="empty">No follow-ups set yet. Pick a date when you log a call.</p>'}`;
}

// ---------------------------------------------------------------- pipeline board

function pipelineHtml() {
  const courses = [...new Set(S.L.map((l) => l.tab))].sort(), rows = S.L.filter((l) => !S.pipeCourse || l.tab === S.pipeCourse);
  if (isPhone()) {
    const st = S.data.meta.stages, n = (s) => rows.filter((l) => (l.stage || "New").toLowerCase() === s.toLowerCase()).length;
    const cur = st.includes(S.pipeStage) ? S.pipeStage : st.find((s) => n(s)) || st[0];
    const g = rows.filter((l) => (l.stage || "New").toLowerCase() === cur.toLowerCase()).sort((a, b) => b.score - a.score || b.lastEnq - a.lastEnq), cap = S.open["p" + cur] ? g.length : 30;
    return `<div class="page-head lt"><div><h1>Pipeline</h1><p class="lt-date">${rows.length} leads${S.pipeCourse ? " in " + esc(courseOf(S.pipeCourse)) : ""}</p></div></div>
      <select class="pipe-course" data-pipe-course aria-label="Course"><option value="">All courses</option>${courses.map((c) => `<option value="${esc(c)}"${c === S.pipeCourse ? " selected" : ""}>${esc(courseOf(c))}</option>`).join("")}</select>
      <div class="tabs stage-tabs" role="tablist">${st.map((s) => `<a href="#pipeline" role="tab" data-pipe-stage="${esc(s)}" aria-selected="${s === cur}" class="${s === cur ? "on" : ""}">${esc(s)} <span>${n(s)}</span></a>`).join("")}</div>
      ${g.length ? `<div class="list">${g.slice(0, cap).map((l) => `<div class="line" data-lead="${esc(l.id)}" tabindex="0" role="link">${av(l)}<div class="line-main"><b>${esc(l.name)}</b> ${prio(l)}<div class="sub">${esc(courseOf(l.tab))}</div>
          <div class="sub">${l.follow ? "Follow-up " + esc(when(l.follow).toLowerCase()) : l.calls ? l.calls + (l.calls === 1 ? " call" : " calls") + ", no date" : "Not called yet"}</div></div><div class="line-side">${callBtn(l)}</div></div>`).join("")}
        ${g.length > cap ? `<button type="button" class="more" data-more="p${esc(cur)}">Show all ${g.length}${icon("chev", 14)}</button>` : ""}</div>` : '<p class="empty">No leads at this stage.</p>'}
      <p class="small muted pipe-tip">To move a lead to another stage, open it and log the call, or use "Change without a call".</p>`;
  }
  return `<div class="page-head"><h1>Pipeline</h1><select data-pipe-course aria-label="Course"><option value="">All courses</option>${courses.map((c) => `<option value="${esc(c)}"${c === S.pipeCourse ? " selected" : ""}>${esc(courseOf(c))}</option>`).join("")}</select>
      <span class="muted small">Drag a lead to another column to change its stage.</span></div>
    <div class="board">${S.data.meta.stages.map((s) => { const g = rows.filter((l) => (l.stage || "New").toLowerCase() === s.toLowerCase()).sort((a, b) => b.score - a.score || b.lastEnq - a.lastEnq), cap = S.open["p" + s] ? g.length : 20;
      return `<div class="col" data-stage="${esc(s)}"><h3 class="pill-${stageCls(s)}">${esc(s)} <span>${g.length}</span></h3><div class="col-body">
        ${g.slice(0, cap).map((l) => `<div class="card" draggable="true" data-lead="${esc(l.id)}" data-drag="${esc(l.id)}" tabindex="0"><span class="card-top"><b>${esc(l.name)}</b>${prio(l)}</span><span class="sub">${esc(courseOf(l.tab))}</span>
          <span class="sub">${l.follow ? "Follow-up " + esc(when(l.follow)) : l.calls ? l.calls + (l.calls === 1 ? " call" : " calls") + ", no date" : "Not called yet"}</span></div>`).join("")}
        ${g.length > cap ? `<button type="button" class="link more" data-more="p${esc(s)}">Show all ${g.length}</button>` : ""}</div></div>`; }).join("")}</div>`;
}

function dropTo(id, stage) {
  const l = S.by[id];
  if (!l || (l.stage || "New").toLowerCase() === stage.toLowerCase()) return;
  if (isClosed(stage)) { // closing needs a reason or a payment note: do it on the lead page
    go("#lead/" + id);
    setTimeout(() => { const r = leadOf(id); if (r && r.st !== "closed") { S.form = newForm(r, /bought/i.test(stage) ? "bought" : "not_interested"); render(); const el = $("#log"); if (el) el.scrollIntoView({ block: "center" }); } }, 50);
    return;
  }
  const old = l.stage;
  l.stage = stage; render(); // move the card at once; put it back if the save fails
  saveEdit({ ...l, stage: old }, { stage }, true).finally(() => { if (S.failed.some((x) => x.args.id === id && x.args.stage === stage)) { l.stage = old; render(); } });
}

// ---------------------------------------------------------------- messages

function messagesHtml() {
  const t = S.data.meta.templates || [];
  return `<div class="page-head lt"><div><h1>Messages</h1><p class="lt-date">WhatsApp templates</p></div></div>
    <p class="hint">Open a lead and press <b>WhatsApp</b> to send one of these with the name and course filled in. First message rule: ask a question. No link, price or discount until they reply.</p>
    <div class="msgs">${t.map((m) => `<section class="msg"><div class="sec-head"><h2>${esc(m.name)}</h2><button type="button" class="btn btn-sm btn-tint" data-copy="${esc(m.text)}">${icon("copy", 15)}Copy</button></div>
      <p class="muted small">Use it: ${esc(m.when)}</p><pre>${esc(m.text)}</pre></section>`).join("")}</div>`;
}

// ---------------------------------------------------------------- reports (manager)

async function loadReports(fresh, quiet) {
  S.loading.mgr = true;
  try { S.mgr = await api("manager", fresh ? { fresh: true } : {}, quiet); if (!S.mgr.error) snapSet("mgrsnap", whoKey(), S.mgr); }
  catch (x) { if (!S.mgr || S.mgr.error || !S.mgrOld) S.mgr = { error: x.message }; else if (!quiet) toast("Could not update the numbers: " + x.message, true); }
  S.mgrOld = false; delete S.loading.mgr;
  if (S.route.view === "reports") render();
}

function reportsHtml() {
  const d = S.mgr;
  if (!d) return '<div class="page-head lt"><h1>Reports</h1></div><div class="skel-list"><i></i><i></i><i></i></div><p class="empty"><span class="dots"><i></i><i></i><i></i></span> Working out the numbers. The first time takes about 20 seconds.</p>';
  if (d.error) return `<div class="page-head"><h1>Reports</h1></div><p class="empty">${esc(d.error)}</p>`;
  const t = d.today || {}, days = d.days || [], max = Math.max(1, ...days.map((x) => x.conversations + x.noAnswer));
  const stages = S.data.meta.stages.map((s) => [s, S.L.filter((l) => (l.stage || "New").toLowerCase() === s.toLowerCase()).length]), smax = Math.max(1, ...stages.map((x) => x[1]));
  const byCourse = Object.entries(S.L.reduce((a, l) => { (a[l.tab] = a[l.tab] || [0, 0])[0]++; if (/bought/i.test(l.stage)) a[l.tab][1]++; return a; }, {})).sort((a, b) => b[1][0] - a[1][0]).slice(0, 10);
  const bySource = Object.entries(S.L.reduce((a, l) => { const k = l.source || "Not known", v = (a[k] = a[k] || [0, 0, 0]); v[0]++; if (VIEWS.hot[1](l)) v[1]++; if (/bought/i.test(l.stage)) v[2]++; return a; }, {})).sort((a, b) => b[1][0] - a[1][0]).slice(0, 12);
  const hours = d.hours || {}, hk = Object.keys(hours).map(Number), h0 = Math.min(13, ...hk), h1 = Math.max(22, ...hk), hrs = [];
  for (let h = h0; h <= h1; h++) hrs.push([h, (hours[h] || [0, 0])[0], (hours[h] || [0, 0])[1]]);
  const hmax = Math.max(1, ...hrs.map((x) => x[1] + x[2])), missed = S.L.filter(VIEWS.overdue[1]).length, pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "-");
  return `<div class="page-head"><h1>Reports</h1><span class="muted small">Numbers from ${esc(fmtDay(d.at))}, ${esc(fmtTime(d.at))}${S.loading.mgr ? ' <b class="upd">· updating…</b>' : ""}</span><button type="button" class="btn btn-sm" data-mgr-refresh>Recalculate</button></div>
    <div class="tiles">${[[t.leads, "leads worked today"], [t.conversations, "conversations today"], [t.noAnswer, "no-answer calls today"], [d.firstCall ? fmtTime(d.firstCall) : "-", "first call today"],
      [d.lastCall ? fmtTime(d.lastCall) : "-", "last call today"], [missed, "follow-ups missed", missed ? "bad" : ""]].map(([n, l, c]) => `<div class="tile ${c || ""}"><b>${esc(n ?? 0)}</b><span>${l}</span></div>`).join("")}</div>
    <div class="cols-2"><section><div class="sec-head"><h2>Calls today, hour by hour</h2></div>
        <table class="bars">${hrs.map(([h, a, b]) => `<tr><th>${hourLabel(h)}</th><td><i class="bar bar-talk" style="width:${(a / hmax) * 100}%"></i><i class="bar bar-miss" style="width:${(b / hmax) * 100}%"></i></td><td class="nowrap">${a + b ? a + " spoke, " + b + " no answer" : ""}</td></tr>`).join("")}</table></section>
      <section><div class="sec-head"><h2>Calls, last 7 days</h2></div>
        <table class="bars">${days.map((x) => `<tr><th>${esc(x.label)}</th><td><i class="bar bar-talk" style="width:${(x.conversations / max) * 100}%"></i><i class="bar bar-miss" style="width:${(x.noAnswer / max) * 100}%"></i></td><td class="nowrap">${x.conversations} spoke, ${x.noAnswer} no answer</td></tr>`).join("")}</table></section></div>
    <div class="cols-2"><section><div class="sec-head"><h2>Leads by stage</h2></div>
        <table class="bars">${stages.map(([s, n]) => `<tr><th>${esc(s)}</th><td><i class="bar pill-${stageCls(s)}" style="width:${(n / smax) * 100}%"></i></td><td>${n}</td></tr>`).join("")}</table></section>
      <section><div class="sec-head"><h2>Leads by course</h2></div><table class="grid plain"><thead><tr><th>Course</th><th>Leads</th><th>Enrolled</th><th>Conversion</th></tr></thead><tbody>${byCourse.map(([c, v]) => `<tr><td>${esc(courseOf(c))}</td><td>${v[0]}</td><td>${v[1]}</td><td>${pct(v[1], v[0])}</td></tr>`).join("")}</tbody></table></section></div>
    <section><div class="sec-head"><h2>Leads by source</h2></div><table class="grid plain"><thead><tr><th>Source</th><th>Leads</th><th>Interested</th><th>Enrolled</th><th>Conversion</th></tr></thead><tbody>${bySource.map(([s, v]) => `<tr><td>${esc(s)}</td><td>${v[0]}</td><td>${v[1]}</td><td>${v[2]}</td><td>${pct(v[2], v[0])}</td></tr>`).join("")}</tbody></table></section>
    <section><div class="sec-head"><h2>Playbook check</h2></div><table class="grid plain"><thead><tr><th>Rule</th><th>Actual</th><th>Target</th></tr></thead><tbody>${(d.rows || []).map((r) => `<tr><td>${esc(r[0])}</td><td><b>${esc(r[1])}</b></td><td>${esc(r[2])}</td></tr>`).join("")}</tbody></table></section>
    <p class="small muted">Saving to the CRM: <b>${d.writes ? "ON" : "off (practice mode)"}</b>. Connection check: site ${esc(d.sitePrint)}, CRM ${esc(d.print)} ${d.sitePrint === d.print ? "(match)" : "(DIFFERENT: tell the developer)"}.</p>`;
}

// ---------------------------------------------------------------- assistant

const CHIPS = ["Who should I call next?", "What is my plan for today?", "What does the " + ((BRAND.courses || [])[0] || { short: "flagship" }).short + " course cover?", "How do I answer \"the fee is too high\"?", "When do the next batches start?"];

function chatContext() {
  const r = S.route.view === "lead" ? leadOf(S.route.arg) : S.route.view === "calls" && S.callSel ? leadOf(S.callSel) : null;
  const c = { page: S.route.view, rep: S.name, now: new Date().toString().slice(0, 21) };
  if (r) c.lead = { firstName: String(r.name || "").split(/\s+/)[0], course: courseOf(r.tab), stage: r.stage, interest: r.grade, calls: r.calls, spoke: r.spoke,
    who: r.who, years: r.yrs, worries: r.worries, askedForDemo: r.demo, source: r.source, priority: tierOf(r) ? "P" + tierOf(r) : "", whyPriority: reasonsOf(r).map((w) => w[1]), asked: (r.history || []).slice(-2), notes: (r.notes || []).slice(0, 3) };
  return c;
}

/** questions about her own leads are answered here, from the call list, without sending anything anywhere */
function localAnswer(q) {
  if (!S.data) return "";
  if (/\b(who|whom|which (lead|person|one))\b[^?]*\b(call|contact|ring|reach|phone)\b|\bnext (call|lead|person)\b|\bcall next\b|\bkis(ko|e)\b/i.test(q)) {
    const ids = cbDue().map((x) => x.id);
    S.data.q.filter((r) => r.st !== "fix" && !S.done[r.id] && active(r)).forEach((r) => { if (!ids.includes(r.id)) ids.push(r.id); });
    if (!ids.length) return 'Nobody is due right now. Try your <a href="#leads/new">new leads</a> or <a href="#followups">follow-ups</a>.';
    return `<p>Call in this order:</p><ol class="ans-list">${ids.slice(0, 5).map((id) => { const r = leadOf(id); return `<li><button type="button" class="link" data-call="${esc(id)}">${esc(r.name)}</button> ${prio(r)}<span class="muted"> ${esc(courseOf(r.tab))}. ${esc(whyOf(r))}</span></li>`; }).join("")}</ol>
      ${ids.length > 5 ? `<p class="muted small">${ids.length - 5} more on the <a href="#calls">call list</a>.</p>` : ""}`;
  }
  if (/\b(plan|summary|my day|how many|kitne|today'?s? (work|calls))\b/i.test(q)) {
    const due = cbDue().length, now = callRows().filter((r) => active(r) && !S.done[r.id]).length, today = S.L.filter(VIEWS.today[1]).length, late = S.L.filter(VIEWS.overdue[1]).length, fresh = S.L.filter(VIEWS.new[1]).length;
    return `<ul class="ans-list"><li><b>${now + due}</b> calls to make now${due ? `, of which <b>${due}</b> asked you to call back` : ""}.</li><li><b>${today}</b> follow-ups today, <b>${late}</b> overdue.</li>
      <li><b>${fresh}</b> new leads not called yet.</li><li><b>${Object.keys(S.done).length}</b> done so far today.</li></ul><p>Start with the <a href="#calls">call list</a>: it is already in the right order.</p>`;
  }
  return "";
}

function fmtAnswer(text) {
  const lines = esc(text).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split(/\n/);
  let html = "", list = false;
  lines.forEach((ln) => {
    const m = /^\s*(?:[-•*]|\d+[.)])\s+(.*)$/.exec(ln);
    if (m) { if (!list) { html += '<ul class="ans-list">'; list = true; } html += "<li>" + m[1] + "</li>"; return; }
    if (list) { html += "</ul>"; list = false; }
    if (ln.trim()) html += "<p>" + ln + "</p>";
  });
  return html + (list ? "</ul>" : "");
}

function drawChat() {
  const log = $("#chat-log"), msgs = S.chat.msgs;
  log.innerHTML = (msgs.length ? "" : `<div class="chat-hello"><p><b>Ask me anything</b> about ${esc(BRAND.shortName || "our")} courses, fees, batches and how to answer a lead, or which lead to call next.</p></div>`) +
    msgs.map((m) => `<div class="msg-${m.who}${m.bad ? " bad" : ""}">${m.html || fmtAnswer(m.text)}${m.sources && m.sources.length ? `<p class="src">From: ${esc(m.sources.join(", "))}</p>` : ""}${m.note ? `<p class="src">${esc(m.note)}</p>` : m.mode === "search" ? '<p class="src">Answered from the ' + esc(BRAND.shortName || "team") + ' notes. Full answers start when the owner adds the AI key.</p>' : ""}</div>`).join("") +
    (S.chat.busy ? '<div class="msg-bot typing" aria-label="Thinking"><i></i><i></i><i></i></div>' : "") +
    (!S.chat.busy ? `<div class="chips">${CHIPS.map((c) => `<button type="button" class="chip" data-chip="${esc(c)}">${esc(c)}</button>`).join("")}</div>` : "");
  log.scrollTop = log.scrollHeight;
}

async function ask(q) {
  q = q.trim().slice(0, 600);
  if (!q || S.chat.busy) return;
  S.chat.msgs.push({ who: "me", text: q });
  const local = localAnswer(q);
  if (local) { S.chat.msgs.push({ who: "bot", html: local, local: true }); drawChat(); return; }
  const history = S.chat.msgs.filter((m) => !m.local && !m.bad && m.text).slice(-7, -1).map((m) => ({ role: m.who === "me" ? "user" : "assistant", text: m.text.slice(0, 1500) }));
  S.chat.busy = true; drawChat();
  try {
    const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ q, history, context: chatContext() }) });
    const out = await res.json().catch(() => ({}));
    if (res.status === 401) { showLogin(); throw new Error("Please log in again."); }
    if (!res.ok) throw new Error(out.error || "The assistant could not answer (" + res.status + ").");
    S.chat.msgs.push({ who: "bot", text: out.answer || "No answer.", sources: out.sources || [], mode: out.mode, note: out.note });
  } catch (x) { S.chat.msgs.push({ who: "bot", text: x.message, bad: true }); }
  S.chat.busy = false; drawChat();
}

function openChat(open) {
  $("#chat").hidden = !open; $("#ask").setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("chat-open", open);
  if (open) { drawChat(); setTimeout(() => $("#chat-q").focus(), 50); }
}
$("#ask").addEventListener("click", () => openChat($("#chat").hidden));
$("#chat-close").addEventListener("click", () => openChat(false));
$("#chat-form").addEventListener("submit", (e) => { e.preventDefault(); const t = $("#chat-q"); ask(t.value); t.value = ""; });
$("#chat-q").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#chat-form").requestSubmit(); } });
$("#bell").addEventListener("click", () => { const d = cbDue(); if (d.length) pickCall(d[0].id); });

// ---------------------------------------------------------------- global search

$("#gsearch").addEventListener("input", (e) => {
  const q = e.target.value.trim().toLowerCase(), qd = digits(q), box = $("#gresults");
  if (!S.data || q.length < 2) { box.hidden = true; return; }
  const hits = S.L.filter((l) => l.name.toLowerCase().includes(q) || l.id.toLowerCase() === q || (qd.length >= 4 && digits(l.phone).includes(qd)) || (q.length >= 3 && l.email.toLowerCase().includes(q))).slice(0, 8);
  box.innerHTML = hits.map((l) => `<a href="#lead/${esc(l.id)}"><b>${esc(l.name)}</b> ${pill(l.stage)}<span>${esc(l.phone)}, ${esc(courseOf(l.tab))}</span></a>`).join("") || '<p class="muted">No lead found.</p>';
  box.hidden = false;
});
document.addEventListener("click", (e) => { if (!e.target.closest(".search")) $("#gresults").hidden = true; else if (e.target.closest("#gresults a")) { $("#gresults").hidden = true; $("#gsearch").value = ""; } });

// ---------------------------------------------------------------- clicks, typing, dragging

const newForm = (r, o) => ({ id: r.id, outcome: o, note: "", follow: defaultFollow(o, r), cb: "", stage: "", lost: "", grade: "", rec: "", who: r.who || "", yrs: expOf(r.yrs), prof: "", budget: "", goal: "", dec: "", join: "", next: "", wa: false, followSet: false });
/** switching the outcome keeps what she already typed or picked */
const KEEP = ["note", "grade", "next", "prof", "yrs", "goal", "dec", "budget", "join", "lost", "stage", "wa", "rec", "who"];
function switchForm(r, o) {
  const old = S.form && S.form.id === r.id ? S.form : null, f = newForm(r, o);
  if (old) { KEEP.forEach((k) => { if (old[k]) f[k] = old[k]; }); if (old.followSet && f.follow) { f.follow = old.follow; f.cb = old.cb; f.followSet = true; } }
  if (!f.followSet && f.follow && f.next && NEXT_DAYS[f.next] != null) f.follow = plusDays(NEXT_DAYS[f.next]);
  return f;
}
/** a quick-remark chip: adds the phrase to the remark, or takes it out again */
function addQuick(q) {
  const n = S.form.note;
  if (n.includes(q)) { S.form.note = n.replace(q, "").replace(/\s*,\s*,\s*/g, ", ").replace(/^[\s,;.]+|[\s,;]+$/g, "").replace(/\s{2,}/g, " "); return; }
  S.form.note = n.trim() ? n.trim().replace(/[,;]$/, "") + ", " + q : q;
}
const current = () => leadOf(S.route.view === "calls" ? S.callSel : S.route.arg);
const redrawForm = (r) => { const box = $("#form"); if (box) box.innerHTML = S.form ? formHtml(r) : ""; hook("afterForm", r); };

function pickOutcome(r, o) {
  if (S.form && S.form.id === r.id && S.form.outcome === o) return;
  buzz();
  S.form = switchForm(r, o); render();
  const el = $("#form"); if (el) el.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
}

async function retry() {
  const list = S.failed.splice(0); status();
  for (const x of list) {
    try {
      await send(x.op, x.args, x.what);
      if (x.op === "log" && x.args.outcome !== "update") S.done[x.args.id] = { outcome: x.args.outcome, at: Date.now() };
      toast("Saved: " + x.what + ".");
    } catch { /* stays in the list */ }
  }
  render();
}
function fixFailed() {
  const x = S.failed.shift(); status();
  if (!x || !x.args.id) return;
  go("#lead/" + x.args.id);
  if (x.op === "log" && x.args.outcome !== "update") setTimeout(() => { const r = leadOf(x.args.id); if (!r) return; const a = x.args; S.form = { ...newForm(r, a.outcome), note: a.note || "", follow: a.follow || defaultFollow(a.outcome, r), cb: a.cb || "", stage: a.stage || "", lost: a.lost || "", grade: a.grade || "", rec: a.rec || "", who: a.who || "", yrs: a.yrs || "", budget: a.budget || "", goal: a.goal || "", wa: !!a.wa }; render(); const el = $("#log"); if (el) el.scrollIntoView({ block: "center" }); }, 60);
}

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-stop],[data-lead],[data-call],[data-dial],[data-pick],[data-more],[data-more-rows],[data-outcome],[data-follow],[data-cbh],[data-cbclear],[data-grade],[data-who],[data-save],[data-cancel],[data-copy],[data-back],[data-sort],[data-wa],[data-tpl],[data-called],[data-save-edit],[data-mgr-refresh],[data-pause],[data-auto],[data-retry],[data-fix],[data-dismiss],[data-det-edit],[data-det-save],[data-det-cancel],[data-cbat],[data-pickf],[data-rec-remove],[data-rec-retry],[data-quick],[data-add],[data-add-save],[data-add-again],[data-close-add],[data-export],[data-clear-filters],[data-chip],[data-filters],[data-pipe-stage],[data-more-sheet],[data-close-more],[data-search-open],[data-search-cancel],[data-ask-open]");
  if (!t) return;
  const d = t.dataset;
  if (d.moreSheet !== undefined) { buzz(); return moreSheet(true); }
  if (d.closeMore !== undefined) { if (t.classList.contains("sheet-back") && e.target !== t) return; return moreSheet(false); }
  if (d.askOpen !== undefined) { moreSheet(false); return openChat(true); }
  if (d.searchOpen !== undefined) return search(true);
  if (d.searchCancel !== undefined) return search(false);
  if (d.filters !== undefined) { S.open.filters = !S.open.filters; return render(); }
  if (d.pipeStage !== undefined) { e.preventDefault(); S.pipeStage = d.pipeStage; buzz(5); return render(); }
  if (d.closeAdd !== undefined && t.classList.contains("modal-back") && e.target !== t) return; // a click inside the box
  if (d.copy !== undefined) { try { await navigator.clipboard.writeText(d.copy); toast("Copied."); } catch { toast("Could not copy.", true); } return; }
  if (d.auto !== undefined) { S.auto = t.checked; store.set("auto", S.auto); if (!S.auto) stopCount(); return; }
  if (d.dial !== undefined) { S.callSel = d.dial; S.open.pane = true; S.called = { id: d.dial, t: Date.now() }; return; }
  if (d.stop !== undefined) return; // a Call link or control inside a clickable row
  if (S.count && d.pause === undefined && d.called === undefined) stopCount();
  if (d.pause !== undefined) { stopCount(); return; }
  if (d.chip !== undefined) return ask(d.chip);
  if (d.retry !== undefined) return retry();
  if (d.fix !== undefined) return fixFailed();
  if (d.dismiss !== undefined) { S.failed = []; status(); return; }
  if (d.lead !== undefined) { if (S.add) S.add = null; if (innerWidth < 900) openChat(false); return go("#lead/" + d.lead); }
  if (d.call !== undefined) { if (innerWidth < 900) openChat(false); return pickCall(d.call); }
  if (d.pick !== undefined) return pickCall(d.pick);
  if (d.more !== undefined) { S.open[d.more] = true; return render(); }
  if (d.moreRows !== undefined) { S.f.limit += 50; return render(); }
  if (d.back !== undefined) { if (S.route.view === "calls") { S.open.pane = false; render(); } else history.length > 1 ? history.back() : go("#leads"); return; }
  if (d.sort !== undefined) { if (S.f.sort === d.sort) S.f.dir = -S.f.dir; else { S.f.sort = d.sort; S.f.dir = /^(name|tab|stage|follow|source)$/.test(d.sort) ? 1 : -1; } return render(); }
  if (d.mgrRefresh !== undefined) { S.mgr = null; render(); return loadReports(true); }
  if (d.clearFilters !== undefined) { Object.assign(S.f, { q: "", course: "", stage: "", where: "", source: "", enq: "", pr: "", limit: 50 }); return render(); }
  if (d.export !== undefined) return exportCsv();
  if (d.add !== undefined || d.addAgain !== undefined) { S.add = newAdd(); render(); setTimeout(() => { const i = $('[data-a="name"]'); if (i) i.focus(); }, 30); return; }
  if (d.closeAdd !== undefined) { S.add = null; return render(); }
  if (d.addSave !== undefined) return saveAdd();
  const r = current();
  if (!r) return;
  if (d.recRemove !== undefined) { recDrop0(d.recRemove); drawRec(d.recRemove); return; }
  if (d.recRetry !== undefined) { const u = UPL[d.recRetry]; if (!u) return; if (u.crmFail) { u.state = "done"; drawRec(d.recRetry); return addRecordingUrl(u.r, u.url); } return recStart(d.recRetry, u.r, u.file); }
  if (d.outcome !== undefined) { pickOutcome(r, d.outcome); }
  else if (d.called !== undefined) { S.called = { id: r.id, t: Date.now() }; if (!S.form && r.st !== "closed") setTimeout(() => { const el = $("#log"); if (el) el.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" }); }, 400); }
  else if (d.follow !== undefined && S.form) { S.form.follow = d.follow; S.form.followSet = true; redrawForm(r); }
  else if (d.cbh !== undefined && S.form) { const at = soon(+d.cbh); S.form.cb = hm(at); S.form.follow = ymd(at); S.form.followSet = true; redrawForm(r); }
  else if (d.cbat !== undefined && S.form) { const [dd, tt] = d.cbat.split("|"); if (S.form.cb === tt && S.form.follow === dd) S.form.cb = ""; else { S.form.follow = dd; S.form.cb = tt; } S.form.followSet = true; redrawForm(r); }
  else if (d.pickf !== undefined && S.form) {
    const k = d.pickf, v = S.form[k] === d.v ? "" : d.v; S.form[k] = v;
    if (k === "next" && v && !S.form.followSet && NEXT_DAYS[v] != null) { S.form.follow = plusDays(NEXT_DAYS[v]); S.form.cb = ""; }
    if (k === "prof") { const p = PROFILE.find((x) => x[0] === v); S.form.who = p ? p[1] : (leadOf(S.form.id) || {}).who || ""; }
    redrawForm(r);
  }
  else if (d.cbclear !== undefined && S.form) { S.form.cb = ""; redrawForm(r); }
  else if (d.grade !== undefined && S.form) { S.form.grade = S.form.grade === d.grade ? "" : d.grade; redrawForm(r); }
  else if (d.who !== undefined && S.form) { S.form.who = S.form.who === d.who ? "" : d.who; redrawForm(r); }
  else if (d.quick !== undefined && S.form) { addQuick(d.quick); redrawForm(r); const ta = $("#form textarea[data-f=note]"); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } }
  else if (d.wa !== undefined || d.tpl === "missed") { if (S.form && S.form.outcome === "no_answer") { S.form.wa = true; const c = $('[data-f="wa"]'); if (c) c.checked = true; } }
  else if (d.cancel !== undefined) { recDrop0("f:" + r.id); S.form = null; render(); }
  else if (d.save !== undefined) save(r);
  else if (d.saveEdit !== undefined && S.edit) { const { stage, follow, grade, lost } = S.edit; saveEdit(r, { stage, follow, grade, lost }); }
  else if (d.detEdit !== undefined) { const x = (S.extra[r.id] || {}).info || {}; S.det = { id: r.id, email: x.email ?? r.email ?? "", city: x.city ?? r.city ?? "", country: r.country || "", deal: String(x.deal ?? "") }; render(); }
  else if (d.detCancel !== undefined) { S.det = null; render(); }
  else if (d.detSave !== undefined && S.det) saveDetails(r);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.matches && e.target.matches("[data-lead][tabindex],[data-call][tabindex]")) e.target.click();
  if (e.key === "Escape") { if (S.add) { S.add = null; render(); } else if (!$("#chat").hidden) openChat(false); }
  if (e.key === "Enter" && S.add && e.target.matches && e.target.matches("[data-a]:not(textarea)")) { e.preventDefault(); saveAdd(); }
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && S.form && $("#form .form")) { e.preventDefault(); const b = $("[data-save]"); if (b && !b.disabled) b.click(); return; }
  // keys 1-7 pick what happened on the call (not while typing)
  if (/^[1-7]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && !S.add && !(e.target.closest && e.target.closest("input,textarea,select,[contenteditable]")) && $("#log")) {
    const r = current(); if (r && r.st !== "closed") { e.preventDefault(); pickOutcome(r, OUT_KEYS[+e.key - 1]); }
  }
});

document.addEventListener("input", (e) => {
  const d = e.target.dataset || {};
  if (e.target.id === "lsearch") { S.f.q = e.target.value; S.f.limit = 50; $("#ltable").innerHTML = leadsTable(filtered()); return; }
  if (d.f && S.form) {
    S.form[d.f] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    if (d.f === "prof") { const p = PROFILE.find((x) => x[0] === e.target.value); if (p) S.form.who = p[1]; }
    if (d.f === "note") document.querySelectorAll("[data-quick]").forEach((b) => { const on = S.form.note.includes(b.dataset.quick); b.classList.toggle("on", on); b.textContent = (on ? "✓ " : "+ ") + b.dataset.quick; });
    if (d.f === "follow" || d.f === "cb") { S.form.followSet = true; updateFollowNote(); }
    updSum();
    return;
  }
  if (d.a && S.add) { S.add[d.a] = e.target.value; return; }
  if (d.d && S.det) { S.det[d.d] = e.target.value; return; }
  if (d.e) { const r = current(); if (!r) return; S.edit = S.edit && S.edit.id === r.id ? S.edit : { id: r.id, stage: "", follow: "", grade: "", lost: "" }; S.edit[d.e] = e.target.value; const b = $("[data-save-edit]"); if (b) b.disabled = false; }
});
/** after a date or time is typed, update the highlighted choices and the "you will see this lead" line without redrawing the field being typed in */
function updateFollowNote() {
  const f = S.form, box = $("#form");
  if (!f || !box) return;
  box.querySelectorAll("[data-follow]").forEach((b) => b.classList.toggle("on", b.dataset.follow === f.follow));
  box.querySelectorAll("[data-cbh]").forEach((b) => { const d = soon(+b.dataset.cbh); b.classList.toggle("on", f.cb === hm(d) && f.follow === ymd(d)); });
  box.querySelectorAll("[data-cbat]").forEach((b) => b.classList.toggle("on", b.dataset.cbat === f.follow + "|" + f.cb));
  const note = box.querySelector(".fnote"), txt = f.follow ? `You will see this lead again on ${esc(fmtDay(dateOf(f.follow)))}${f.cb ? ` at <b>${esc(fmtTime(cbAt(f)))}</b>, with a reminder` : ""}.` : "";
  if (note && /You will see/.test(note.textContent)) note.innerHTML = txt;
}

document.addEventListener("change", (e) => {
  const d = e.target.dataset || {};
  if (d.filter) { S.f[d.filter] = e.target.value; S.f.limit = 50; render(); }
  else if (d.pipeCourse !== undefined) { S.pipeCourse = e.target.value; render(); }
  else if (d.move && e.target.value) { const l = S.by[d.move]; if (l) saveEdit(l, { follow: e.target.value }, true); }
  else if (d.a && S.add) S.add[d.a] = e.target.value;
  else if (d.f && S.form && (d.f === "follow" || d.f === "cb")) redrawForm(current());
  else if (d.recFile && e.target.files && e.target.files[0]) { const r = current(); if (r) recStart(d.recFile, r, e.target.files[0]); }
});

document.addEventListener("toggle", (e) => { if (e.target.matches && e.target.matches("details[data-about]")) store.set("aboutClosed", !e.target.open); }, true);

// back from the phone app after a call: bring the "what happened" buttons into view
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const c = S.called; S.called = null;
  if (c && Date.now() - c.t < 45 * 60000 && !S.form) {
    if (S.route.view !== "calls" && S.route.view !== "lead") pickCall(c.id);
    setTimeout(() => { const el = $("#log"); if (el) { el.scrollIntoView({ block: "center", behavior: calm() ? "auto" : "smooth" }); el.classList.remove("pulse"); void el.offsetWidth; el.classList.add("pulse"); } }, 120);
  }
  tick();
});

// ---------------------------------------------------------------- phone shell: "More" sheet, search, large titles, pull to refresh

/** the sheet with Pipeline, Messages, Reports, the assistant and Log out (the tab bar keeps only four tabs and More) */
function moreSheet(open) {
  const el = $("#more");
  if (!el) return;
  if (open) {
    const it = (h, k, l, sub) => `<a href="${h}" class="sheet-row${S.route.view === k ? " on" : ""}"><span class="sheet-ic ic-${k}">${icon(k, 20)}</span><span><b>${l}</b><small>${sub}</small></span>${icon("chev", 16)}</a>`;
    $("#more-list").innerHTML = it("#followups", "followups", "Follow-ups", "Who to call back, by date") + it("#pipeline", "pipeline", "Pipeline", "Every lead by stage") + it("#messages", "messages", "Messages", "WhatsApp templates to copy")
      + (S.role === "manager" ? it("#reports", "reports", "Reports", "Calls, stages, sources, playbook") + it("#campaigns", "campaigns", "Campaigns", "Every email and WhatsApp: sent and still to go") : "")
      + `<button type="button" class="sheet-row" data-ask-open><span class="sheet-ic ic-spark">${icon("spark", 20)}</span><span><b>Ask the assistant</b><small>Courses, fees, batches, objections</small></span>${icon("chev", 16)}</button>`
      + hookHtml("more");
    $("#more-who").textContent = S.name ? "Logged in as " + S.name : "";
    el.hidden = false; document.body.classList.add("sheet-open");
    requestAnimationFrame(() => el.classList.add("in"));
  } else if (!el.hidden) {
    el.classList.remove("in"); document.body.classList.remove("sheet-open");
    setTimeout(() => { if (!el.classList.contains("in")) el.hidden = true; }, calm() ? 0 : 320);
  }
}
/** on a phone the search box hides behind an icon; tapping it slides the box over the title bar */
function search(open) {
  document.body.classList.toggle("searching", !!open);
  const i = $("#gsearch");
  if (open) setTimeout(() => i.focus(), 60); else { i.value = ""; $("#gresults").hidden = true; }
}
// the big page title shrinks into the bar as the page scrolls (iPhone "large title")
let scY = -1;
addEventListener("scroll", () => { const on = scrollY > 36; if (on !== scY) { scY = on; document.body.classList.toggle("scrolled", on); } }, { passive: true });
// pull down at the top of a page to refresh (phones)
const PTR = { y0: 0, d: 0, on: false };
function ptrDone() { const p = $("#ptr"); if (p) { p.classList.remove("go"); p.style.transform = ""; p.style.opacity = ""; } }
addEventListener("touchstart", (e) => { PTR.on = scrollY <= 0 && !S.form && !S.add && $("#more").hidden && $("#chat").hidden && !e.target.closest("input,textarea,select,.board,.tabs"); PTR.y0 = e.touches[0].clientY; PTR.d = 0; }, { passive: true });
addEventListener("touchmove", (e) => {
  if (!PTR.on) return;
  PTR.d = Math.max(0, e.touches[0].clientY - PTR.y0);
  const p = $("#ptr"); if (!p || !PTR.d) return;
  const k = Math.min(1, PTR.d / 90);
  p.style.opacity = String(k); p.style.transform = `translate(-50%, ${Math.min(70, PTR.d * 0.5)}px) rotate(${k * 270}deg)`;
}, { passive: true });
addEventListener("touchend", () => {
  if (!PTR.on) return; PTR.on = false;
  const p = $("#ptr");
  if (PTR.d > 90 && !$("#refresh").disabled) { buzz(); if (p) { p.classList.add("go"); p.style.transform = "translate(-50%, 46px)"; } load(); } else ptrDone();
});
// turning the phone or resizing the window between phone and computer layouts redraws the page
matchMedia("(max-width: 900px)").addEventListener("change", () => { S.key = ""; if (S.data && !S.form) render(); });
addEventListener("keydown", (e) => { if (e.key === "Escape") { moreSheet(false); search(false); } });

// ---------------------------------------------------------------- feature modules (public/feat/*.js)
// Each module is a plain ES module that calls window.SD.on(...) to add to the screens. A missing or broken module never stops the desk.
//   SD.on("form", (r, f) => html)            extra rows in the call form, above Save          (r = the lead, f = S.form)
//   SD.on("lead", (r, mode) => html)          a panel on the lead (call list pane and full page), under "Before you call"
//   SD.on("home", () => html)                 a panel on Home, above "Call next"
//   SD.on("more", () => html)                 rows at the end of the More sheet (class "sheet-row")
//   SD.on("page", (view) => html)             a whole page of its own (#reply is drawn by feat/reply.js)
//   SD.on("afterRender", (view) => {})       after every page draw;  SD.on("afterForm", (r) => {}) after the form is redrawn
//   SD.on("beforeSave", (r, f, args) => {})  change what a call save sends;  SD.on("afterSave", (r, args, out) => {}) after it is saved
// Helpers: SD.S (state), SD.api(op, args) (no queue), SD.send(op, args, what, inline), SD.toast, SD.render, SD.redrawForm, SD.current, SD.leadOf,
//   SD.esc, SD.digits, SD.waLink(r, {text}), SD.courseOf(tab), SD.composeNote(f), SD.fmtDay, SD.fmtTime, SD.ymd, SD.icon.
const HOOKS = {};
function hook(kind, ...a) { (HOOKS[kind] || []).forEach((fn) => { try { fn(...a); } catch (e) { console.warn("feature hook " + kind, e); } }); }
function hookHtml(kind, ...a) { return (HOOKS[kind] || []).map((fn) => { try { return fn(...a) || ""; } catch (e) { console.warn("feature hook " + kind, e); return ""; } }).join(""); }
window.SD = {
  on: (kind, fn) => { (HOOKS[kind] = HOOKS[kind] || []).push(fn); if (S.data) render(); },
  get S() { return S; }, api, send, toast, render, redrawForm: (r) => redrawForm(r || current()), current: () => current(), leadOf,
  esc, digits, waLink, courseOf, composeNote, fmtDay, fmtTime, ymd, icon,
};
const FEATURES = ["wa", "voice", "pwa", "demo", "nudge", "paid", "recordings", "reply", "push", "campaigns", "wahist"];
FEATURES.forEach((f) => import("/feat/" + f + ".js").catch(() => { /* not built yet */ }));

let dragId = null;
document.addEventListener("dragstart", (e) => { const c = e.target.closest && e.target.closest("[data-drag]"); if (c) { dragId = c.dataset.drag; c.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragId); } });
addEventListener("dragover", (e) => { if (!dragId && e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
addEventListener("drop", (e) => { if (!dragId && e.dataTransfer && e.dataTransfer.files.length && !recZone(e)) { e.preventDefault(); toast("Drop the recording on the \"Call recording\" box.", true); } });
const recZone = (e) => (!dragId && e.target.closest ? e.target.closest("[data-rec-drop]") : null);
document.addEventListener("dragover", (e) => { const z = recZone(e); if (z) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; z.classList.add("over"); } });
document.addEventListener("dragleave", (e) => { const z = recZone(e); if (z && !z.contains(e.relatedTarget)) z.classList.remove("over"); });
document.addEventListener("drop", (e) => { const z = recZone(e); if (!z) return; e.preventDefault(); z.classList.remove("over"); const f = e.dataTransfer.files && e.dataTransfer.files[0], k = z.dataset.recDrop, r = leadOf(k.slice(2)); if (f && r) recStart(k, r, f); });
document.addEventListener("dragover", (e) => { const c = e.target.closest && e.target.closest(".col"); if (c && dragId) { e.preventDefault(); document.querySelectorAll(".col.over").forEach((x) => x !== c && x.classList.remove("over")); c.classList.add("over"); } });
document.addEventListener("drop", (e) => { const c = e.target.closest && e.target.closest(".col"); document.querySelectorAll(".col.over").forEach((x) => x.classList.remove("over")); if (c && dragId) { e.preventDefault(); dropTo(dragId, c.dataset.stage); } dragId = null; });
document.addEventListener("dragend", () => { dragId = null; document.querySelectorAll(".col.over,.card.dragging").forEach((x) => x.classList.remove("over", "dragging")); });

boot();
