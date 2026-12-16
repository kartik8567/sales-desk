// Feature module: Campaigns (#campaigns), manager only.
// Every email and WhatsApp campaign in one place: what is still to go (and when), and what already went
// (sent / delivered / opened / clicked / read / failed). Read only. Data: GET /api/campaigns (src/domain/campaigns.js).

import { overviewHtml, chartCss, bindTips } from "./campaign-charts.js";

const SD = window.SD;
const esc = (s) => SD.esc(s);
const TZL = (globalThis.BRAND || {}).tzLabel || "";
const st = { data: null, busy: false, err: "", tab: "overview", loadedAt: 0 };

function css() {
  if (document.getElementById("feat-camp-css")) return;
  const s = document.createElement("style");
  s.id = "feat-camp-css";
  s.textContent = chartCss + `
.cp { max-width: 980px; }
.cp-skel > i { display: block; height: 84px; border-radius: 16px; background: linear-gradient(90deg, #e9e9ee 0%, #f6f6f9 40%, #e9e9ee 80%); background-size: 300% 100%; }
.cp-spin { display: inline-flex; }
@media (prefers-reduced-motion: no-preference) { .cp-skel > i { animation: shimmer 1.4s ease-in-out infinite; } .cp-spin { animation: spin .8s linear infinite; } }
.cp-sub { margin: 4px 0 0; color: var(--muted); font-size: 14.5px; line-height: 1.4; }
.cp-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
.cp-tile { padding: 12px 14px; border-radius: 16px; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.cp-tile b { display: block; font-size: 26px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.cp-tile span { color: var(--muted); font-size: 13px; line-height: 1.3; display: block; }
.cp-tile small { color: var(--muted); font-size: 12.5px; }
.cp-seg { margin-top: 18px; }
.cp-card { margin-top: 12px; padding: 14px; border-radius: 16px; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.cp-head { display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; }
.cp-head h2 { margin: 0; font-size: 16px; line-height: 1.3; }
.cp-head p { margin: 3px 0 0; color: var(--muted); font-size: 13px; line-height: 1.35; }
.cp-badge { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 99px; font-size: 12px; font-weight: 650; white-space: nowrap; }
.cp-badge.on { background: var(--ok-soft); color: var(--ok); } .cp-badge.off { background: var(--fill); color: var(--muted); } .cp-badge.ahead { background: var(--info-soft); color: var(--info); }
.cp-tbl { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 14px; }
.cp-tbl th { text-align: right; font-size: 12px; font-weight: 600; color: var(--muted); padding: 4px 6px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.cp-tbl th:first-child, .cp-tbl td:first-child { text-align: left; padding-left: 0; }
.cp-tbl td { text-align: right; padding: 8px 6px; border-bottom: 1px solid var(--line); font-variant-numeric: tabular-nums; vertical-align: top; }
.cp-tbl tr:last-child td { border-bottom: 0; }
.cp-tbl td:first-child b { display: block; font-weight: 600; }
.cp-tbl td:first-child small { color: var(--muted); font-size: 12.5px; }
.cp-tbl tr.soon td:first-child small { color: var(--info); font-weight: 600; }
.cp-pct { color: var(--muted); font-size: 12px; }
.cp-bad { color: var(--bad); }
.cp-list { margin-top: 12px; display: grid; gap: 8px; }
.cp-up { display: flex; gap: 12px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.cp-up .cp-ic { flex: 0 0 auto; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; color: #fff; font-size: 12px; font-weight: 700; }
.cp-up .cp-ic.email { background: #007aff; } .cp-up .cp-ic.wa { background: #25d366; }
.cp-up .cp-t { flex: 1; min-width: 0; } .cp-up .cp-t b { display: block; font-weight: 600; } .cp-up .cp-t span { color: var(--muted); font-size: 13px; }
.cp-up .cp-when { text-align: right; font-size: 13.5px; font-weight: 600; white-space: nowrap; } .cp-up .cp-when small { display: block; color: var(--muted); font-weight: 500; font-size: 12px; }
.cp-up.off { opacity: .6; }
.cp-day { margin: 16px 0 2px; font-size: 13px; font-weight: 650; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
.cp-foot { margin-top: 18px; color: var(--muted); font-size: 13px; display: flex; gap: 14px; flex-wrap: wrap; align-items: center; }
.cp-foot a { color: var(--tint); font-weight: 600; text-decoration: none; }
.cp-open { font-size: 13px; color: var(--tint); font-weight: 600; text-decoration: none; white-space: nowrap; }
.cp-err { margin-top: 14px; padding: 12px 14px; border-radius: 12px; background: var(--bad-soft); color: var(--bad); }
@media (max-width: 900px) {
  .cp-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cp-tbl .cp-hide { display: none; }
  .cp-tbl { font-size: 13.5px; }
}
`;
  document.head.appendChild(s);
}

const n = (x) => (x || x === 0 ? Number(x).toLocaleString("en-IN") : "–");
const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "");
const dt = (t, o) => new Date(t).toLocaleString((globalThis.BRAND || {}).locale || "en-IN", { timeZone: (globalThis.BRAND || {}).timezone || "Asia/Kolkata", ...o });
const dayKey = (t) => dt(t, { weekday: "long", day: "numeric", month: "short" });
function inWords(t) {
  const m = Math.round((t - Date.now()) / 60000);
  if (m < 60) return "in " + Math.max(m, 1) + " min";
  const h = Math.round(m / 60);
  if (h < 36) return "in " + h + " h";
  return "in " + Math.round(h / 24) + " days";
}

// 15 Dec: the last numbers stay on this device (totals only, no names or numbers of people), so the page opens at once and then updates
const who = () => SD.S.role + ":" + SD.S.name;
function fromDevice() {
  try { const s = JSON.parse(localStorage.getItem("sd_campsnap") || "null"); if (s && s.who === who() && Date.now() - s.saved < 12 * 3600000) { st.data = s.d; st.stale = true; } } catch { /* ignore */ }
}
async function load(fresh, quiet) {
  if (st.busy) return;
  st.busy = true; st.err = ""; draw();
  try {
    st.data = await SD.api("x_campaigns_mgr", fresh ? { fresh: 1 } : {}, quiet); st.loadedAt = Date.now(); st.stale = false;
    try { localStorage.setItem("sd_campsnap", JSON.stringify({ who: who(), saved: Date.now(), d: st.data })); } catch { /* full */ }
  } catch (e) { st.err = e.message || String(e); }
  st.busy = false; draw();
}
// the manager's campaign numbers load quietly a few seconds after the desk opens
let warmed = false;
SD.on("home", () => {
  if (!warmed && SD.S.role === "manager") { warmed = true; setTimeout(() => { if (!st.data && !st.busy) { fromDevice(); if (!st.data) load(false, true); } }, 4000); }
  return "";
});
const draw = () => { if (SD.S.route && SD.S.route.view === "campaigns") SD.render(); };

function aheadHtml(d) {
  if (!d.ahead.length) return '<p class="empty">Nothing is scheduled to go out right now.</p>';
  let last = "";
  return '<div class="cp-list">' + d.ahead.map((a) => {
    const k = dayKey(a.at), head = k !== last ? `<div class="cp-day">${esc(k)}</div>` : "";
    last = k;
    return head + `<div class="cp-up${a.on ? "" : " off"}"><div class="cp-ic ${a.kind}">${a.kind === "wa" ? "WA" : "@"}</div>
      <div class="cp-t"><b>${esc(a.item)}</b><span>${esc(a.campaign)}${a.on ? "" : " · sender is OFF"}</span></div>
      <div class="cp-when">${esc(dt(a.at, { hour: "numeric", minute: "2-digit" }))} ${esc(TZL)}<small>${esc(inWords(a.at))}</small></div></div>`;
  }).join("") + "</div>";
}

function badge(c) {
  return (c.ahead ? '<span class="cp-badge ahead">More to go</span> ' : "")
    + (c.on === false ? '<span class="cp-badge off">Sending off</span>' : c.ahead || c.on ? '<span class="cp-badge on">Sending on</span>' : "");
}

function emailCard(c) {
  const hasOpen = c.rows.some((r) => r.opened), hasClick = c.rows.some((r) => r.clicked), hasDel = c.rows.some((r) => r.delivered), hasFail = c.rows.some((r) => r.failed), hasWait = c.rows.some((r) => r.waiting), hasTest = c.rows.some((r) => r.test);
  const now = Date.now();
  return `<div class="cp-card"><div class="cp-head"><div><h2>${esc(c.title)}</h2>${c.sub ? `<p>${esc(c.sub)}</p>` : ""}</div><div>${badge(c)}</div></div>
    <table class="cp-tbl"><thead><tr><th>Email</th><th>Sent</th>${hasDel ? '<th class="cp-hide">Delivered</th>' : ""}${hasOpen ? "<th>Opened</th>" : ""}${hasClick ? "<th>Clicked</th>" : ""}${hasFail ? '<th class="cp-hide">Failed</th>' : ""}${hasWait ? "<th>Waiting</th>" : ""}${hasTest ? "<th>Test only</th>" : ""}</tr></thead><tbody>
    ${c.rows.map((r) => {
      const soon = r.at && r.at > now;
      return `<tr class="${soon ? "soon" : ""}"><td><b>${esc(r.name)}</b><small>${soon ? "Goes " + esc(dt(r.at, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })) + " IST" : esc(r.when || "")}</small></td>
        <td>${soon && !r.sent ? "–" : n(r.sent)}</td>${hasDel ? `<td class="cp-hide">${r.delivered ? n(r.delivered) : "–"}</td>` : ""}
        ${hasOpen ? `<td>${r.opened ? n(r.opened) + ` <span class="cp-pct">${pct(r.opened, r.delivered || r.sent)}</span>` : "–"}</td>` : ""}
        ${hasClick ? `<td>${r.clicked ? n(r.clicked) : "–"}</td>` : ""}${hasFail ? `<td class="cp-hide${r.failed ? " cp-bad" : ""}">${r.failed ? n(r.failed) : "–"}</td>` : ""}
        ${hasWait ? `<td>${r.waiting ? n(r.waiting) : "–"}</td>` : ""}${hasTest ? `<td>${r.test ? n(r.test) : "–"}</td>` : ""}</tr>`;
    }).join("")}</tbody></table>
    ${c.url ? `<div style="margin-top:8px"><a class="cp-open" href="${esc(c.url)}" target="_blank" rel="noopener">Open in Sheets ↗</a></div>` : ""}</div>`;
}

function waCard(c) {
  const ahead = c.rows.some((r) => r.at);
  if (ahead) {
    return `<div class="cp-card"><div class="cp-head"><div><h2>${esc(c.title)}</h2>${c.sub ? `<p>${esc(c.sub)}</p>` : ""}</div><div>${badge(c)}</div></div>
      <table class="cp-tbl"><thead><tr><th>Message</th><th>Goes out</th></tr></thead><tbody>
      ${c.rows.map((r) => `<tr class="soon"><td><b>${esc(r.name)}</b><small>${r.at ? esc(inWords(r.at)) : ""}</small></td><td>${esc(r.when || "")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  const r = c.rows[0] || {};
  const waiting = c.rows.reduce((m, x) => m + (x.waiting || 0), 0);
  return `<div class="cp-card"><div class="cp-head"><div><h2>${esc(c.title)}</h2><p>${esc([c.rows.length === 1 ? r.name : "", r.when].filter(Boolean).join(" · "))}${c.sub ? "<br>" + esc(c.sub) : ""}</p></div><div>${badge(c)}</div></div>
    <table class="cp-tbl"><thead><tr><th></th><th>Sent</th><th>Delivered</th><th>Read</th><th>Failed</th>${waiting ? "<th>Waiting</th>" : ""}</tr></thead><tbody>
    ${c.rows.map((x) => `<tr><td>${c.rows.length > 1 ? `<b>${esc(x.name)}</b>` : ""}</td><td>${n(x.sent)}</td><td>${x.delivered ? n(x.delivered) : "–"}</td>
      <td>${x.read ? n(x.read) + ` <span class="cp-pct">${pct(x.read, x.sent)}</span>` : "–"}</td><td class="${x.failed ? "cp-bad" : ""}">${x.failed ? n(x.failed) : "–"}</td>${waiting ? `<td>${x.waiting ? n(x.waiting) : "–"}</td>` : ""}</tr>`).join("")}
    </tbody></table>${c.url ? `<div style="margin-top:8px"><a class="cp-open" href="${esc(c.url)}" target="_blank" rel="noopener">Open in Sheets ↗</a></div>` : ""}</div>`;
}

function page() {
  css();
  if (SD.S.role !== "manager") return '<div class="page-head lt"><div><h1>Campaigns</h1></div></div><p class="empty">Only the manager can open this page.</p>';
  if (!st.data && !st.busy) fromDevice();
  if ((!st.data || st.stale) && !st.busy && !st.err) setTimeout(() => load(false), 0);
  const d = st.data;
  const head = `<div class="page-head lt"><div><h1>Campaigns</h1><p class="cp-sub">Every email and WhatsApp message: what is still to go, and how the sent ones did.</p></div>
    <button type="button" class="btn btn-sm btn-glass" data-cp="refresh"${st.busy ? " disabled" : ""}><span class="${st.busy ? "cp-spin" : ""}">${SD.icon("refresh", 16)}</span>${st.busy ? (d ? "Updating…" : "Loading…") : "Refresh"}</button></div>`;
  if (!d) return `<div class="cp">${head}${st.err ? `<div class="cp-err">${esc(st.err)}</div>` : '<div class="cp-tiles cp-skel"><i></i><i></i><i></i><i></i></div><div class="skel-list" style="margin-top:18px"><i></i><i></i><i></i><i></i></div><p class="empty"><span class="dots"><i></i><i></i><i></i></span> Reading every campaign. The first time takes a few seconds.</p>'}</div>`;
  const t = d.totals;
  const tiles = `<div class="cp-tiles">
    <div class="cp-tile"><b>${n(t.ahead)}</b><span>Messages still to go</span></div>
    <div class="cp-tile"><b>${n(t.emailSent)}</b><span>Emails sent</span><small>${n(t.emailOpened)} opened · ${n(t.emailClicked)} clicked</small></div>
    <div class="cp-tile"><b>${n(t.waSent)}</b><span>WhatsApp sent</span><small>${n(t.waRead)} read${t.waFailed ? " · " + n(t.waFailed) + " failed" : ""}</small></div>
    <div class="cp-tile"><b>${n(t.emailCampaigns + t.waCampaigns)}</b><span>Campaigns</span><small>${n(t.emailCampaigns)} email · ${n(t.waCampaigns)} WhatsApp</small></div></div>`;
  const tabs = [["overview", "Overview"], ["ahead", "Upcoming"], ["email", "Email"], ["wa", "WhatsApp"]];
  const seg = `<div class="seg cp-seg" role="group" aria-label="Show">${tabs.map(([k, l]) => `<button type="button" class="seg-b${st.tab === k ? " on" : ""}" data-cp="tab" data-k="${k}" aria-pressed="${st.tab === k}">${l}</button>`).join("")}</div>`;
  bindTips();
  const body = st.tab === "overview" ? overviewHtml(d) : st.tab === "ahead" ? aheadHtml(d) : st.tab === "email" ? d.email.map(emailCard).join("") || '<p class="empty">No email campaigns found.</p>' : d.whatsapp.map(waCard).join("") || '<p class="empty">No WhatsApp campaigns found.</p>';
  const foot = `<div class="cp-foot"><span>Updated ${esc(dt(d.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))} ${esc(TZL)}</span>
    ${d.mailerSheet ? `<a href="${esc(d.mailerSheet)}" target="_blank" rel="noopener">Email sheet ↗</a>` : ""}${d.waSheetUrl ? `<a href="${esc(d.waSheetUrl)}" target="_blank" rel="noopener">WhatsApp sheet ↗</a>` : ""}
    ${d.problems && d.problems.length ? `<span class="cp-bad">Could not read: ${esc(d.problems.join("; "))}</span>` : ""}</div>`;
  return `<div class="cp">${head}${st.err ? `<div class="cp-err">${esc(st.err)}</div>` : ""}${tiles}${seg}${body}${foot}</div>`;
}

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-cp]");
  if (!b) return;
  if (b.dataset.cp === "refresh") load(true);
  else if (b.dataset.cp === "tab") { st.tab = b.dataset.k; draw(); }
});

SD.on("page", (view) => (view === "campaigns" ? page() : ""));
// the charts are drawn to the page width: redraw when the window size changes
let rz = 0;
addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (st.tab === "overview" && st.data) draw(); }, 200); });
css();
