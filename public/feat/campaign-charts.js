// Charts for the Campaigns page (manager only): the "Overview" tab. Plain SVG, no library.
// Colours: checked with the dataviz palette validator (15 Dec) — email = blue #257de0, WhatsApp = orange #f47230 (CVD ΔE 26.6),
// email funnel = one-hue blue ramp (ordinal check passed), WhatsApp outcome = read / delivered / no receipt / failed.
// Every number here is also in the Email and WhatsApp tabs (the table view), so nothing is only in a tooltip.

const C = { email: "#257de0", wa: "#f47230", grid: "#e7e7e7", axis: "#c2c2c2", ink: "#191919", ink2: "#666666", surface: "#ffffff",
  funnel: ["#0f4a96", "#2370cd", "#519ced", "#84b9f3"], read: "#257de0", deliv: "#84b9f3", none: "#c2c2c2", failed: "#dc3c3d" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const n = (x) => Number(x || 0).toLocaleString("en-IN");
const short = (x) => (x >= 10000 ? Math.round(x / 1000) + "K" : x >= 1000 ? (x / 1000).toFixed(1).replace(/\.0$/, "") + "K" : String(x));
const pctOf = (a, b) => (b ? Math.round((a / b) * 100) : 0);
const ist = (t, o) => new Date(t).toLocaleString((globalThis.BRAND || {}).locale || "en-IN", { timeZone: (globalThis.BRAND || {}).timezone || "Asia/Kolkata", ...o });
const tipAttr = (big, small) => ` tabindex="0" data-tip-v="${esc(big)}" data-tip-l="${esc(small)}"`;

/** clean y-axis steps: 0, step, 2·step … reaching at least max */
function ticks(max) {
  if (max <= 0) return [0, 1];
  const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
  const step = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
  const out = []; for (let v = 0; v < max + step * 0.999; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}
/** a bar with a 4px rounded data end and a square base (vertical: grows up from y0) */
const colPath = (x, y, w, h, round) => {
  if (h <= 0) return "";
  const r = round ? Math.min(4, h, w / 2) : 0;
  return `M${x},${y + h}V${y + r}${r ? `Q${x},${y} ${x + r},${y}` : ""}H${x + w - r}${r ? `Q${x + w},${y} ${x + w},${y + r}` : ""}V${y + h}Z`;
};
const barPath = (x, y, w, h) => { // horizontal: grows right from x
  if (w <= 0) return "";
  const r = Math.min(4, w, h / 2);
  return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h - r}Q${x + w},${y + h} ${x + w - r},${y + h}H${x}Z`;
};
const legend = (items) => `<div class="cv-legend">${items.map(([col, label, hollow]) => `<span><i style="${hollow ? `background:#fff;box-shadow:inset 0 0 0 2px ${col}` : `background:${col}`}"></i>${esc(label)}</span>`).join("")}</div>`;

// ---------------------------------------------------------------- 1. messages sent per day (stacked columns)
function dailyChart(d, W) {
  const days = d.days || [];
  if (!days.length) return "";
  const H = 210, L = 40, R = 8, T = 22, B = 30, pw = W - L - R, ph = H - T - B;
  const tot = days.map((x) => x.email + x.wa), max = Math.max(...tot), tk = ticks(max), top = tk[tk.length - 1] || 1;
  const band = pw / days.length, cw = Math.min(24, Math.max(4, band * 0.62)), y = (v) => T + ph - (v / top) * ph;
  let g = tk.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${v ? C.grid : C.axis}" stroke-width="1"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="cv-tick">${short(v)}</text>`).join("");
  const peak = tot.indexOf(max), every = days.length > 14 ? (W < 480 ? 7 : 3) : 1;
  days.forEach((x, i) => {
    const cx = L + band * i + (band - cw) / 2, hE = (x.email / top) * ph, hW = (x.wa / top) * ph, gap = x.email && x.wa ? 2 : 0;
    const base = T + ph;
    g += `<path d="${colPath(cx, base - hE, cw, hE, !x.wa)}" fill="${C.email}"/>`;
    g += `<path d="${colPath(cx, base - hE - gap - hW, cw, hW, true)}" fill="${C.wa}"/>`;
    const label = ist(new Date(x.d + "T12:00:00+05:30"), { weekday: "short", day: "numeric", month: "short" });
    const isToday = i === days.length - 1;
    if (i % every === (days.length - 1) % every || isToday) g += `<text x="${L + band * i + band / 2}" y="${H - 10}" text-anchor="middle" class="cv-tick${isToday ? " cv-today" : ""}">${isToday ? "Today" : esc(ist(new Date(x.d + "T12:00:00+05:30"), { day: "numeric", month: "short" }))}</text>`;
    if (i === peak && max) g += `<text x="${L + band * i + band / 2}" y="${y(max) - 6}" text-anchor="middle" class="cv-val">${n(max)}</text>`;
    g += `<rect x="${L + band * i}" y="${T}" width="${band}" height="${ph}" fill="transparent" class="cv-hit"${tipAttr(n(x.email + x.wa) + " sent", label + " · " + n(x.email) + " email · " + n(x.wa) + " WhatsApp")}/>`;
  });
  const out = d.dayOut || { email: {}, wa: {} }, undated = (out.email.undated || 0) + (out.wa.undated || 0), older = (out.email.older || 0) + (out.wa.older || 0);
  const note = undated || older ? `<p class="cv-note">Not in this chart: ${undated ? n(undated) + " messages with no single send day (for example the confirmation sent 2 minutes after sign-up)" : ""}${undated && older ? ", and " : ""}${older ? n(older) + " sent before " + esc(ist(new Date(days[0].d + "T12:00:00+05:30"), { day: "numeric", month: "short" })) : ""}. A scheduled email is counted on its send day.</p>` : "";
  return `<section class="cv-card cv-wide"><h3>Messages sent per day</h3><p class="cv-sub">Last ${days.length} days, India time</p>${legend([[C.email, "Email"], [C.wa, "WhatsApp"]])}
    <div class="cv-plot"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Messages sent per day, last ${days.length} days. Busiest day ${n(max)}.">${g}</svg></div>${note}</section>`;
}

// ---------------------------------------------------------------- 2. coming up: a 7-day timeline of every scheduled send
function aheadChart(d, W) {
  const now = Date.now(), dayMs = 864e5;
  const startKey = (t) => ist(t, { year: "numeric", month: "2-digit", day: "2-digit" });
  const keys = []; for (let i = 0; i < 7; i++) keys.push(startKey(now + i * dayMs));
  const items = (d.ahead || []).filter((a) => a.at > now), byDay = keys.map(() => []), later = [];
  items.forEach((a) => { const i = keys.indexOf(startKey(a.at)); if (i >= 0) byDay[i].push(a); else later.push(a); });
  const most = Math.max(1, ...byDay.map((x) => x.length));
  const L = 8, R = 8, T = 14, rowH = 22, B = 34, H = T + most * rowH + B, band = (W - L - R) / 7;
  let g = `<line x1="${L}" x2="${W - R}" y1="${H - B + 6}" y2="${H - B + 6}" stroke="${C.axis}" stroke-width="1"/>`;
  byDay.forEach((list, i) => {
    const cx = L + band * i + band / 2, t = now + i * dayMs;
    g += `<text x="${cx}" y="${H - 12}" text-anchor="middle" class="cv-tick${i === 0 ? " cv-today" : ""}">${i === 0 ? "Today" : esc(ist(t, { weekday: "short", day: "numeric" }))}</text>`;
    list.forEach((a, j) => {
      const cy = H - B - 6 - j * rowH, col = a.kind === "wa" ? C.wa : C.email;
      const fill = a.on ? col : C.surface;
      g += `<circle cx="${cx}" cy="${cy}" r="7" fill="${fill}" stroke="${a.on ? C.surface : col}" stroke-width="2"/>`;
      g += `<circle cx="${cx}" cy="${cy}" r="12" fill="transparent" class="cv-hit"${tipAttr(ist(a.at, { weekday: "short", hour: "numeric", minute: "2-digit" }) + " " + ((globalThis.BRAND || {}).tzLabel || ""), (a.kind === "wa" ? "WhatsApp · " : "Email · ") + a.item + " · " + a.campaign + (a.on ? "" : " · sender is OFF"))}/>`;
    });
    if (list.length) g += `<text x="${cx + 14}" y="${H - B - 2 - (list.length - 1) * rowH}" class="cv-val">${list.length}</text>`;
  });
  const off = items.some((a) => !a.on);
  return `<section class="cv-card cv-wide"><h3>Coming up in the next 7 days</h3><p class="cv-sub">${items.length ? n(items.length - later.length) + " sends scheduled" + (later.length ? " · " + n(later.length) + " more after that" : "") + ". Hover or tap a dot for what goes out." : "Nothing scheduled."}</p>
    ${legend([[C.email, "Email"], [C.wa, "WhatsApp"], ...(off ? [[C.ink2, "Sender off (will not go)", true]] : [])])}
    <div class="cv-plot"><svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${items.length} sends scheduled in the next 7 days">${g}</svg></div></section>`;
}

// ---------------------------------------------------------------- horizontal bar list (one hue or a ramp), value at the tip
function hbars(rows, W, opt) {
  if (!rows.length) return `<p class="cv-note">${esc(opt.empty || "Nothing to show yet.")}</p>`;
  const labelW = Math.min(W >= 700 ? 300 : 170, Math.round(W * 0.42)), valW = 52, bw = W - labelW - valW, rowH = 34, H = rows.length * rowH + 4;
  const max = opt.max || Math.max(1, ...rows.map((r) => r.v));
  const fit = Math.floor((labelW - 12) / 7.2); // ~7 px a character at 12.5 px semibold: a name never runs into its bar
  let g = "";
  rows.forEach((r, i) => {
    const y = i * rowH + 7, h = 18, w = Math.max(r.v ? 2 : 0, (r.v / max) * bw);
    const lab = r.label.length > fit ? r.label.slice(0, fit - 1).trimEnd() + "…" : r.label;
    g += `<text x="0" y="${y + 9}" class="cv-lab">${esc(lab)}</text>${r.sub ? `<text x="0" y="${y + 23}" class="cv-tick">${esc(r.sub)}</text>` : ""}`;
    g += `<line x1="${labelW}" x2="${labelW}" y1="${y - 4}" y2="${y + h + 4}" stroke="${C.axis}" stroke-width="1"/>`;
    g += `<path d="${barPath(labelW, y, w, h)}" fill="${r.color || opt.color}"/>`;
    g += `<text x="${labelW + w + 6}" y="${y + 13}" class="cv-val">${esc(r.text)}</text>`;
    g += `<rect x="0" y="${i * rowH}" width="${W}" height="${rowH}" fill="transparent" class="cv-hit"${tipAttr(r.tipV || r.text, r.tipL || r.label)}/>`;
  });
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opt.aria || "")}">${g}</svg>`;
}

// ---------------------------------------------------------------- 3. email funnel (emails that track opens)
function funnel(d, W) {
  let sent = 0, del = 0, op = 0, cl = 0;
  (d.email || []).forEach((c) => (c.rows || []).forEach((r) => { if (r.delivered || r.opened) { sent += r.sent || 0; del += r.delivered || 0; op += r.opened || 0; cl += r.clicked || 0; } }));
  const all = (d.totals || {}).emailSent || 0;
  const rows = [
    { label: "Sent", v: sent, text: short(sent), color: C.funnel[0], tipV: n(sent) + " sent", tipL: "Emails that track opens" },
    { label: "Delivered", sub: pctOf(del, sent) + "% of sent", v: del, text: short(del), color: C.funnel[1], tipV: n(del) + " delivered", tipL: pctOf(del, sent) + "% of sent" },
    { label: "Opened", sub: pctOf(op, del) + "% of delivered", v: op, text: short(op), color: C.funnel[2], tipV: n(op) + " opened", tipL: pctOf(op, del) + "% of delivered" },
    { label: "Clicked", sub: pctOf(cl, op) + "% of opened", v: cl, text: short(cl), color: C.funnel[3], tipV: n(cl) + " clicked", tipL: pctOf(cl, op) + "% of opened" },
  ];
  return `<section class="cv-card"><h3>Email: sent → opened → clicked</h3><p class="cv-sub">${n(sent)} of ${n(all)} emails track opens (provider webhook). The others are plain send logs.</p>
    <div class="cv-plot">${sent ? hbars(rows, W, { max: sent, aria: "Email funnel" }) : '<p class="cv-note">No open tracking yet.</p>'}</div></section>`;
}

// ---------------------------------------------------------------- 4. WhatsApp outcome (tall segmented bar) + read rate per campaign
function waOutcome(d, W) {
  let sent = 0, del = 0, read = 0, failed = 0;
  (d.whatsapp || []).forEach((c) => (c.rows || []).forEach((r) => { if (!r.at) { sent += r.sent || 0; del += r.delivered || 0; read += r.read || 0; failed += r.failed || 0; } }));
  const whole = sent + failed;
  if (!whole) return `<section class="cv-card"><h3>WhatsApp: what happened to each message</h3><p class="cv-note">No WhatsApp messages sent yet.</p></section>`;
  const parts = [
    { k: "Read", v: read, col: C.read, ink: "#fff" },
    { k: "Delivered, not read", v: Math.max(0, del - read), col: C.deliv, ink: "#0b0b0b" },
    { k: "Sent, no receipt yet", v: Math.max(0, sent - del), col: C.none, ink: "#0b0b0b" },
    { k: "✕ Failed", v: failed, col: C.failed, ink: "#fff" },
  ];
  let x = 0, segs = "";
  const live = parts.filter((p) => p.v > 0);
  live.forEach((p, i) => {
    const w = (p.v / whole) * W - (i < live.length - 1 ? 2 : 0), share = Math.round((p.v / whole) * 100);
    const lab = share + "%", fits = w > lab.length * 8 + 12;
    segs += `<rect x="${x}" y="0" width="${Math.max(1, w)}" height="28" rx="4" fill="${p.col}"/>${fits ? `<text x="${x + 8}" y="19" fill="${p.ink}" class="cv-in">${lab}</text>` : ""}`;
    segs += `<rect x="${x}" y="0" width="${Math.max(6, w)}" height="28" fill="transparent" class="cv-hit"${tipAttr(n(p.v) + " · " + share + "%", p.k)}/>`;
    x += w + 2;
  });
  const per = (d.whatsapp || []).filter((c) => !(c.rows || []).some((r) => r.at)).map((c) => {
    const s = (c.rows || []).reduce((m, r) => m + (r.sent || 0), 0), rd = (c.rows || []).reduce((m, r) => m + (r.read || 0), 0), f = (c.rows || []).reduce((m, r) => m + (r.failed || 0), 0);
    return { label: c.title, v: pctOf(rd, s), text: pctOf(rd, s) + "%", sub: n(s) + " sent" + (f ? " · " + n(f) + " failed" : ""), tipV: n(rd) + " read of " + n(s), tipL: c.title, s };
  }).filter((r) => r.s >= 10).sort((a, b) => b.v - a.v).slice(0, 8);
  return `<section class="cv-card"><h3>WhatsApp: what happened to each message</h3><p class="cv-sub">${n(whole)} messages across all campaigns</p>
    <div class="cv-plot"><svg width="${W}" height="28" viewBox="0 0 ${W} 28" role="img" aria-label="${parts.map((p) => p.k + " " + p.v).join(", ")}">${segs}</svg></div>
    <div class="cv-legend cv-legend-list">${parts.map((p) => `<span><i style="background:${p.col}"></i>${esc(p.k)} <b>${n(p.v)}</b></span>`).join("")}</div>
    ${per.length ? `<h4>Read rate by campaign</h4><div class="cv-plot">${hbars(per, W, { color: C.read, max: 100, aria: "WhatsApp read rate by campaign" })}</div>` : ""}</section>`;
}

// ---------------------------------------------------------------- 5. open rate by email campaign (ranked bars)
function openRates(d, W) {
  const rows = (d.email || []).map((c) => {
    let del = 0, op = 0, cl = 0, s = 0;
    (c.rows || []).forEach((r) => { s += r.sent || 0; if (r.delivered || r.opened) { del += r.delivered || r.sent || 0; op += r.opened || 0; cl += r.clicked || 0; } });
    return { label: c.title.replace(/\s*·\s*email campaign.*$/i, ""), v: pctOf(op, del), text: pctOf(op, del) + "%", sub: n(s) + " sent" + (cl ? " · " + n(cl) + " clicks" : ""), tipV: n(op) + " opened of " + n(del), tipL: c.title, del };
  }).filter((r) => r.del >= 20).sort((a, b) => b.v - a.v).slice(0, 8);
  return `<section class="cv-card"><h3>Open rate by email campaign</h3><p class="cv-sub">Opened ÷ delivered. Campaigns with at least 20 delivered.</p>
    <div class="cv-plot">${hbars(rows, W, { color: C.email, max: Math.max(10, ...rows.map((r) => r.v)), aria: "Open rate by email campaign", empty: "No campaign has open tracking yet." })}</div></section>`;
}

/** the whole Overview tab. W = the width the cards get. */
export function overviewHtml(d) {
  const main = document.getElementById("main");
  const full = Math.max(300, Math.min(940, (main ? main.clientWidth : innerWidth) - 32)) - 28;
  const two = full >= 640, half = two ? Math.floor((full - 12) / 2) : full;
  return `<div class="cv">${dailyChart(d, full)}${aheadChart(d, full)}
    <div class="cv-row">${funnel(d, half)}${waOutcome(d, half)}</div>
    <div class="cv-row">${openRates(d, two ? full : full)}</div></div><div class="cv-tip" id="cv-tip" hidden role="tooltip"><b></b><span></span></div>`;
}

export const chartCss = `
.cv { display: grid; gap: 12px; margin-top: 12px; }
.cv-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 12px; }
.cv-card { padding: 14px; border-radius: 16px; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.04); min-width: 0; }
.cv-card h3 { margin: 0; font-size: 15.5px; font-weight: 650; color: #191919; }
.cv-card h4 { margin: 16px 0 4px; font-size: 13.5px; font-weight: 650; color: #191919; }
.cv-sub { margin: 3px 0 0; color: #666; font-size: 12.5px; line-height: 1.35; }
.cv-note { margin: 8px 0 0; color: #666; font-size: 12px; line-height: 1.4; }
.cv-plot { margin-top: 10px; overflow: hidden; }
.cv-plot svg { display: block; max-width: 100%; height: auto; overflow: visible; }
.cv-legend { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 8px; font-size: 12.5px; color: #666; }
.cv-legend span { display: inline-flex; align-items: center; gap: 6px; }
.cv-legend i { width: 10px; height: 10px; border-radius: 3px; flex: none; }
.cv-legend b { color: #191919; font-weight: 600; font-variant-numeric: tabular-nums; }
.cv-legend-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
.cv-tick { font-size: 11px; fill: #666; font-variant-numeric: tabular-nums; }
.cv-today { font-weight: 700; fill: #191919; }
.cv-val { font-size: 12px; font-weight: 650; fill: #191919; font-variant-numeric: tabular-nums; }
.cv-lab { font-size: 12.5px; font-weight: 600; fill: #191919; }
.cv-in { font-size: 12px; font-weight: 650; }
.cv-hit { cursor: default; outline: none; }
.cv-hit:hover, .cv-hit:focus-visible { fill: rgba(0,0,0,.04); }
.cv-tip { position: fixed; z-index: 300; pointer-events: none; max-width: 280px; padding: 8px 11px; border-radius: 10px; background: #fff; color: #191919;
  box-shadow: 0 6px 24px rgba(0,0,0,.16), 0 0 0 1px rgba(11,11,11,.08); font-size: 12.5px; line-height: 1.35; }
.cv-tip b { display: block; font-size: 14px; font-weight: 700; } .cv-tip span { color: #666; }
@media (prefers-reduced-motion: no-preference) { .cv-card { animation: rise .42s var(--spring, ease) both; } .cv-row .cv-card:nth-child(2) { animation-delay: .06s; } }
`;

// one tooltip for every mark: hover, tap or keyboard focus. Text goes in with textContent.
function showTip(el, x, y) {
  const tip = document.getElementById("cv-tip"); if (!tip) return;
  tip.firstChild.textContent = el.getAttribute("data-tip-v") || ""; tip.lastChild.textContent = el.getAttribute("data-tip-l") || "";
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, x + 14)) + "px";
  tip.style.top = Math.max(8, y - h - 12) + "px";
}
const hideTip = () => { const tip = document.getElementById("cv-tip"); if (tip) tip.hidden = true; };
let bound = false;
export function bindTips() {
  if (bound) return; bound = true;
  document.addEventListener("pointermove", (e) => { const el = e.target.closest && e.target.closest("[data-tip-v]"); if (el) showTip(el, e.clientX, e.clientY); else hideTip(); }, { passive: true });
  document.addEventListener("focusin", (e) => { const el = e.target.closest && e.target.closest("[data-tip-v]"); if (el) { const r = el.getBoundingClientRect(); showTip(el, r.left + r.width / 2, r.top); } });
  document.addEventListener("focusout", hideTip);
  addEventListener("scroll", hideTip, { passive: true });
}
