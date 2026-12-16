// Manager numbers: the Reports page (sdManager_), the playbook check (scCompliance_), the 9 AM daily report about
// yesterday (the original manager report script) and the 10 PM end-of-day report (SdXDayReport.gs).
import { brand } from "../brand.js";
import { many } from "../db/pool.js";
import { SC, touches, who, courseName } from "./cadence.js";
import { loadLeads, loadActivity } from "./data.js";
import { classify, classifyDesk, esc, NVR_RE } from "./text.js";
import { inWork, workAdd, day0, addDays, dayKey, dayLabel, prettyDay, hmUp, MON3 } from "./time.js";

const pct = (a, b) => (b ? Math.round((a * 100) / b) + "%" : "—");
const uniqCount = (rows) => new Set(rows.map((r) => r.id)).size;

/** did the team follow the rules? (dayOffset 1 = yesterday) -> { rows: [[rule, actual, target]], flags: [[colour, text]], html } */
export function compliance(leads, act, now, dayOffset = 1) {
  const T = touches(act);
  const today0 = day0(now), dayStart = addDays(today0, -dayOffset), dayEnd = addDays(dayStart, 1), since7 = addDays(today0, -7);
  const flags = [], rowsH = [], L_ = Object.values(leads);
  let demoN = 0, demo1h = 0, demoNever = 0;
  for (const L of L_) {
    if (!L.demoAt || L.demoAt < since7 || L.demoAt >= today0) continue;
    demoN++;
    const ft = T[L.id] && T[L.id].edits.filter((r) => r.remark && r.t >= L.demoAt).map((r) => r.t).sort((a, b) => a - b)[0];
    if (!ft) demoNever++; else if (ft <= workAdd(L.demoAt, SC.demoSlaMin)) demo1h++;
  }
  const early = [], closedNow = {};
  for (const r of act) if (r.t >= since7 && /^(will not buy|not interested)$/i.test(r.stage)) closedNow[r.id] = 1;
  for (const id of Object.keys(closedNow)) {
    const L = leads[id], t = T[id];
    if (!L || !t || t.reached || !SC.closed.test(L.stage) || /bought/i.test(L.stage)) continue;
    if (SC.dead.test(L.remarks.join(" ")) || /wrong|fake/i.test(L.lost)) continue;
    if (t.calls.length < 6) early.push(L.name + " (" + t.calls.length + " calls)");
  }
  const win = L_.filter((L) => L.first && L.first < addDays(today0, -14) && L.first >= addDays(today0, -28) && !(T[L.id] && T[L.id].reached));
  const six = win.filter((L) => T[L.id] && T[L.id].calls.length >= 6).length;
  const avg = win.length ? win.reduce((s, L) => s + (T[L.id] ? T[L.id].calls.length : 0), 0) / win.length : 0;
  const conv = act.filter((r) => r.t >= dayStart && r.t < dayEnd && r.remark && classifyDesk(r.remark) === "conversation");
  const disc = conv.filter((r) => who(r.remark) && /fee|budget|afford|emi|price|cost/i.test(r.remark) && /want|goal|switch|upskill|job|role|hike|career/i.test(r.remark)).length;
  const yEdits = act.filter((r) => r.t >= dayStart && r.t < dayEnd);
  const inHours = yEdits.filter((r) => inWork(r.t)).length;
  let sat = addDays(today0, -1); while (sat.getDay() !== 6) sat = addDays(sat, -1);
  const satEdits = act.filter((r) => r.day === dayKey(sat)).length;
  const noNext = L_.filter((L) => T[L.id] && T[L.id].reached && !SC.closed.test(L.stage) && (!L.follow || L.follow < today0)).length;
  const priceNoReason = L_.filter((L) => !SC.closed.test(L.stage) && !L.lost && /fee|price|cost|afford|expensive|budget/i.test(L.remarks.join(" "))).length;
  const since14 = addDays(today0, -14);
  const REPLY = /\breplied|revert(ed)? (back|saying|with)|responded|texted back|messaged back|voice note|he said|she said|they said|asked (me|for|about)/i;
  const NOREPLY = /no (reply|revert|response)|not repl|waiting|awaiting|not seen|on seen|no ans/i;
  let texted = 0, answered = 0;
  for (const id of Object.keys(T)) {
    const ev = T[id].edits.filter((r) => r.remark && r.t >= since14);
    const firstText = ev.filter((r) => classify(r.remark) === "text / WhatsApp only")[0];
    if (!firstText) continue;
    texted++;
    if (ev.some((r) => r.t > firstText.t && REPLY.test(r.remark) && !NOREPLY.test(r.remark))) answered++;
  }
  const w = brand().shift, shiftTxt = `${w.start[0] % 12 || 12}–${w.end[0] % 12 || 12} PM`;
  rowsH.push(["1:1 demo leads called within 1 working hour (7 days)", `${demo1h} of ${demoN} (${pct(demo1h, demoN)})${demoNever ? `, ${demoNever} never called` : ""}`, "100%"]);
  rowsH.push(["Never-reached leads 14–28 days old: average calls", `${avg.toFixed(1)} (${six} of ${win.length} got 6)`, "6 calls each"]);
  rowsH.push(["Closed after fewer than 6 calls, never reached (7 days)", early.length ? `${early.length}: ${early.slice(0, 6).join(", ")}` : "0", "0"]);
  rowsH.push(["Conversations noting who / budget / goal (yesterday)", `${disc} of ${conv.length}`, "all"]);
  rowsH.push([`CRM edits made during the shift, ${shiftTxt} (yesterday)`, `${inHours} of ${yEdits.length} (${pct(inHours, yEdits.length)})`, "90%+"]);
  rowsH.push([`Saturday ${sat.getDate()} ${MON3[sat.getMonth()]} coverage`, `${satEdits} CRM edits`, "a working day"]);
  rowsH.push(["Talked-to open leads with no dated next action", String(noNext), "0"]);
  rowsH.push(["Fee objections with no reason picked", String(priceNoReason), "0"]);
  rowsH.push(["Leads texted on WhatsApp (14 days) who answered afterwards", `${answered} of ${texted} (${pct(answered, texted)})`, "rising"]);
  rowsH.push(["WhatsApp replies answered within 15 min", "not measurable: replies go to the phone", "15 min"]);
  if (demoN && demo1h / demoN < 0.8) flags.push(["red", `Only ${demo1h} of ${demoN} 1:1 demo requests in the last 7 days were called within 1 working hour.`]);
  if (early.length) flags.push(["amber", `${early.length} never-reached lead(s) were closed after fewer than 6 calls.`]);
  if (!satEdits) flags.push(["amber", `Nothing was logged on Saturday ${sat.getDate()} ${MON3[sat.getMonth()]}.`]);
  const td = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;vertical-align:top;";
  const html = `<h2 style="font-family:Arial,Helvetica,sans-serif;font-size:16px;margin:22px 0 8px;color:#111">Playbook check</h2><table cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;margin:0 0 18px">` +
    `<tr><td style="${td}background:#f3f4f6;font-weight:bold">Rule</td><td style="${td}background:#f3f4f6;font-weight:bold">Actual</td><td style="${td}background:#f3f4f6;font-weight:bold">Target</td></tr>` +
    rowsH.map((r) => `<tr><td style="${td}">${esc(r[0])}</td><td style="${td}">${esc(r[1])}</td><td style="${td}">${esc(r[2])}</td></tr>`).join("") + "</table>";
  return { html, flags, rows: rowsH };
}

/** the Reports page (manager only) */
export async function managerReport(now = new Date()) {
  const [leads, act] = await Promise.all([loadLeads(), loadActivity()]);
  const X = compliance(leads, act, now, 1);
  const day = dayKey(now), today = act.filter((r) => r.day === day && r.remark);
  const cls = today.map((r) => classifyDesk(r.remark));
  const seenH = {}, hours = {};
  let firstCall = 0, lastCall = 0;
  for (const r of today) {
    const k = classifyDesk(r.remark);
    if (k !== "conversation" && k !== "no answer") continue;
    const key = r.id + "|" + r.remark + "|" + r.t.getTime();
    if (seenH[key]) continue;
    seenH[key] = 1;
    const hr = r.t.getHours(), ms = r.t.getTime();
    hours[hr] = hours[hr] || [0, 0]; hours[hr][k === "conversation" ? 0 : 1]++;
    if (!firstCall || ms < firstCall) firstCall = ms;
    if (ms > lastCall) lastCall = ms;
  }
  const days = [];
  for (let d = 6; d >= 0; d--) {
    const dt = addDays(day0(now), -d), k = dayKey(dt), seen = {};
    const rows = act.filter((r) => {
      if (r.day !== k || !r.remark) return false;
      const key = r.id + "|" + r.remark + (/^(Called, |Spoke: )/.test(r.remark) ? r.t.getTime() : "");
      if (seen[key]) return false; seen[key] = 1; return true;
    });
    const c2 = rows.map((r) => classifyDesk(r.remark));
    days.push({ label: dayLabel(dt), notes: rows.length, leads: uniqCount(rows), conversations: c2.filter((x) => x === "conversation").length, noAnswer: c2.filter((x) => x === "no answer").length });
  }
  return { at: now.getTime(), rows: X.rows, flags: X.flags, days, hours, firstCall, lastCall,
    today: { notes: today.length, leads: uniqCount(today), conversations: cls.filter((x) => x === "conversation").length, noAnswer: cls.filter((x) => x === "no answer").length } };
}

// ------------------------------------------------------------------ 9 AM daily report (about yesterday)

export function dayStats(act, day) {
  const rows = act.filter((r) => r.day === day);
  const seen = {}, rem = rows.filter((r) => { if (!r.remark) return false; const k = r.id + "|" + r.remark; if (seen[k]) return false; seen[k] = 1; return true; });
  const types = {}; rem.forEach((r) => { const k = classifyDesk(r.remark); types[k] = (types[k] || 0) + 1; });
  const sec = {}, txt = {};
  rows.filter((r) => r.remark).forEach((r) => {
    const a = r.t.getTime() + "|" + r.remark; (sec[a] = sec[a] || {})[r.id] = 1;
    const b = r.remark.toLowerCase(); (txt[b] = txt[b] || {})[r.id] = 1;
  });
  // desk notes carry a time stamp ("Called, no answer (3:10 pm)"), so the same text on 3 leads really was pasted
  const pasteSec = Object.keys(sec).filter((k) => Object.keys(sec[k]).length >= 3).map((k) => ({ n: Object.keys(sec[k]).length, text: k.split("|").slice(1).join("|") }));
  const pasteTxt = Object.keys(txt).filter((k) => Object.keys(txt[k]).length >= 3 && !/^called, (no answer|busy)/.test(k)).map((k) => ({ n: Object.keys(txt[k]).length, text: k }));
  const ts = rows.map((r) => r.t.getTime()).sort((a, b) => a - b);
  let dense = 0;
  for (let i = 0, j = 0; i < ts.length; i++) { while (ts[i] - ts[j] > 600000) j++; dense = Math.max(dense, i - j + 1); }
  const endH = brand().shift.end[0];
  const late = rows.filter((r) => r.t.getHours() >= endH).length;
  const conv = {}; rem.filter((r) => classifyDesk(r.remark) === "conversation").forEach((r) => { conv[r.id] = r; });
  return { day, edits: rows.length, leads: uniqCount(rows), leadsWithRemark: uniqCount(rem), remarks: rem.length, types,
    first: ts.length ? new Date(ts[0]) : null, last: ts.length ? new Date(ts[ts.length - 1]) : null, late, dense, pasteSec, pasteTxt,
    personal: rem.filter((r) => NVR_RE.personal.test(r.remark)), recordings: rows.filter((r) => r.rec).length, conversations: Object.values(conv) };
}
export function speed(act, leads, now, days) {
  const firstTouch = {};
  act.forEach((r) => { if (r.remark && (!firstTouch[r.id] || r.t < firstTouch[r.id])) firstTouch[r.id] = r.t; });
  const since = now.getTime() - days * 86400000;
  const fresh = Object.values(leads).filter((L) => !L.webinar && L.first && L.first.getTime() >= since);
  const hrs = [], waiting = [];
  fresh.forEach((L) => {
    const ft = firstTouch[L.id];
    if (ft && ft >= L.first) hrs.push((ft - L.first) / 3600000);
    else if (!ft && !/bought|will not/i.test(L.stage)) waiting.push({ L, age: (now - L.first) / 3600000 });
  });
  hrs.sort((a, b) => a - b);
  return { fresh: fresh.length, touched: hrs.length, median: hrs.length ? hrs[hrs.length >> 1] : null, in1h: hrs.filter((h) => h <= 1).length, in24h: hrs.filter((h) => h <= 24).length, waiting: waiting.sort((a, b) => b.age - a.age) };
}
export function pipeline(leads, today0) {
  const by = {}, P = brand().tabPriority;
  for (const L of Object.values(leads)) {
    const p = by[L.tab] = by[L.tab] || { tab: L.tab, leads: 0, notCalled: 0, overdue: 0, hot: 0, bought: 0, lost: 0 };
    p.leads++;
    if (!L.stage || /^new$/i.test(L.stage)) p.notCalled++;
    if (/bought/i.test(L.stage)) p.bought++;
    else if (/will not|not interested/i.test(L.stage)) p.lost++;
    else { if (L.follow && L.follow < today0) p.overdue++; if (/interested|demo|payment/i.test(L.stage) || /hot|warm/i.test(L.grade)) p.hot++; }
  }
  return Object.values(by).sort((a, b) => (P[b.tab] || 0) - (P[a.tab] || 0) || b.leads - a.leads);
}

export async function dailyReport(now = new Date(), dayOffset = 1) {
  const [leads, act] = await Promise.all([loadLeads(), loadActivity()]);
  const today0 = day0(now), dayDate = new Date(today0.getTime() - dayOffset * 86400000 + 12 * 3600000), day = dayKey(dayDate);
  const D = dayStats(act, day), Sp = speed(act, leads, now, 7), P = pipeline(leads, today0);
  const week = [];
  for (let k = 7; k >= 1; k--) week.push(dayStats(act, dayKey(new Date(today0.getTime() - (k + dayOffset - 1) * 86400000 + 12 * 3600000))));
  const F = [], top = new Set(brand().courses.filter((c) => c.score > 0).map((c) => c.tab));
  const endH = brand().shift.end[0];
  if (!D.edits) F.push(["red", "Nothing was logged in the CRM on this day."]);
  if (D.edits && D.late / D.edits >= 0.6) F.push(["red", `${D.late} of ${D.edits} CRM edits were made after the shift ended at ${endH % 12 || 12} PM (${hmUp(D.first)} to ${hmUp(D.last)}). Calls are being typed in later, not logged as they happen.`]);
  if (D.dense >= 25) F.push(["amber", `${D.dense} edits inside 10 minutes: entries were made in one sitting.`]);
  if (D.pasteSec.length || D.pasteTxt.length) F.push(["red", `Copy-pasted remarks: ${D.pasteTxt.map((p) => `"${p.text.slice(0, 70)}" on ${p.n} leads`).join("; ") || D.pasteSec.map((p) => `${p.n} leads in the same second`).join("; ")}.`]);
  if (D.personal.length) F.push(["amber", `Personal phone mentioned ${D.personal.length} time(s): calls from a personal number are not recorded.`]);
  if (D.remarks && !D.recordings) F.push(["amber", `0 call recordings attached to ${D.remarks} remarks.`]);
  const prioWaiting = Sp.waiting.filter((w) => top.has(w.L.tab));
  if (prioWaiting.length) F.push(["red", `${prioWaiting.length} flagship-course enquiries from the last 7 days have not been called yet (oldest: ${Math.round(prioWaiting[0].age)} h).`]);
  if (Sp.touched && Sp.median > 24) F.push(["amber", `Speed-to-lead: median ${Math.round(Sp.median)} h from enquiry to first contact (target: under 15 minutes).`]);
  if (D.remarks && (D.types.conversation || 0) / D.remarks < 0.25) F.push(["amber", `Only ${D.types.conversation || 0} of ${D.remarks} remarks describe a real conversation.`]);
  const X = compliance(leads, act, now, dayOffset);
  X.flags.forEach((f) => F.push(f));
  if (!F.length) F.push(["green", "No red flags today."]);
  const pretty = prettyDay(dayDate);
  const subject = `Sales report ${pretty}: ${D.leadsWithRemark} leads worked, ${D.types.conversation || 0} conversations, ${F.filter((f) => f[0] === "red").length} red flags`;
  const col = { red: "#b42318", amber: "#b54708", green: "#067647" };
  const td = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:720px;color:#111"><h1 style="font-size:18px">${esc(brand().name)} · daily sales report · ${esc(pretty)}</h1>` +
    `<ul style="padding-left:18px">${F.map((f) => `<li style="color:${col[f[0]]};margin:4px 0">${esc(f[1])}</li>`).join("")}</ul>` +
    `<table style="border-collapse:collapse;width:100%"><tr><td style="${td}">Leads worked</td><td style="${td}"><b>${D.leadsWithRemark}</b></td><td style="${td}">Conversations</td><td style="${td}"><b>${D.types.conversation || 0}</b></td></tr>` +
    `<tr><td style="${td}">No-answer calls</td><td style="${td}"><b>${D.types["no answer"] || 0}</b></td><td style="${td}">Logged</td><td style="${td}">${D.first ? hmUp(D.first) + " – " + hmUp(D.last) : "—"}</td></tr>` +
    `<tr><td style="${td}">Speed to lead (7 days)</td><td style="${td}">${Sp.touched ? Math.round(Sp.median * 10) / 10 + " h median" : "—"}</td><td style="${td}">Waiting, never called</td><td style="${td}">${Sp.waiting.length}</td></tr></table>` +
    `<h2 style="font-size:16px;margin:22px 0 8px">Last 7 days</h2><table style="border-collapse:collapse;width:100%">${week.map((w) => `<tr><td style="${td}">${esc(w.day)}</td><td style="${td}">${w.leadsWithRemark} leads</td><td style="${td}">${w.types.conversation || 0} conversations</td><td style="${td}">${w.types["no answer"] || 0} no answer</td></tr>`).join("")}</table>` +
    `<h2 style="font-size:16px;margin:22px 0 8px">Pipeline</h2><table style="border-collapse:collapse;width:100%"><tr><td style="${td}"><b>Course</b></td><td style="${td}"><b>Leads</b></td><td style="${td}"><b>Not called</b></td><td style="${td}"><b>Overdue</b></td><td style="${td}"><b>Hot</b></td><td style="${td}"><b>Bought</b></td></tr>` +
    P.map((p) => `<tr><td style="${td}">${esc(courseName(p.tab))}</td><td style="${td}">${p.leads}</td><td style="${td}">${p.notCalled}</td><td style="${td}">${p.overdue}</td><td style="${td}">${p.hot}</td><td style="${td}">${p.bought}</td></tr>`).join("") + "</table>" + X.html + "</div>";
  return { subject, html, flags: F, day, D, speed: Sp };
}

// ------------------------------------------------------------------ 10 PM end-of-day report (about today)

export async function dayEndReport(now = new Date()) {
  const [leads, act] = await Promise.all([loadLeads(), loadActivity({ since: addDays(day0(now), -1) })]);
  const day = dayKey(now), rows = act.filter((r) => r.day === day && r.remark);
  const seen = {}, calls = rows.filter((r) => { const k = r.id + "|" + r.remark + "|" + r.t.getTime(); if (seen[k]) return false; seen[k] = 1; return true; });
  const cls = calls.map((r) => [r, classifyDesk(r.remark)]);
  const conv = cls.filter((x) => x[1] === "conversation").map((x) => x[0]), noAns = cls.filter((x) => x[1] === "no answer").length;
  const moves = {}; act.filter((r) => r.day === day && r.stage).forEach((r) => { moves[r.id] = r.stage; });
  const byStage = Object.values(moves).reduce((o, s) => ((o[s] = (o[s] || 0) + 1), o), {});
  const paid = await many("SELECT name, amount, course FROM payments WHERE at >= $1 ORDER BY at", [day0(now)]);
  const next = addDays(day0(now), 1);
  const cbs = await many("SELECT c.at, l.name FROM callbacks c JOIN leads l ON l.id = c.lead_id WHERE c.at >= $1 AND c.at < $2 ORDER BY c.at", [next, addDays(next, 2)]);
  const freshNot = Object.values(leads).filter((L) => !L.webinar && L.first && L.first >= day0(now) && /^(new)?$/i.test(L.stage) && !act.some((r) => r.id === L.id && r.remark));
  const nud = await many("SELECT status, count(*)::int AS n FROM nudges GROUP BY status");
  const nudge = Object.fromEntries(nud.map((r) => [r.status, r.n]));
  const td = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;";
  const subject = `End of day ${prettyDay(now)}: ${calls.length} calls, ${conv.length} conversations, ${paid.length} paid`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:720px;color:#111"><h1 style="font-size:18px">${esc(brand().name)} · end of day · ${esc(prettyDay(now))}</h1>` +
    `<table style="border-collapse:collapse;width:100%"><tr><td style="${td}">Calls logged</td><td style="${td}"><b>${calls.length}</b></td><td style="${td}">Conversations</td><td style="${td}"><b>${conv.length}</b></td><td style="${td}">No answer</td><td style="${td}"><b>${noAns}</b></td></tr></table>` +
    `<h2 style="font-size:16px;margin:18px 0 6px">Conversations</h2><ul>${conv.map((r) => `<li>${esc(r.name)}: ${esc(r.remark.slice(0, 160))}</li>`).join("") || "<li>None</li>"}</ul>` +
    `<h2 style="font-size:16px;margin:18px 0 6px">Stages set today</h2><p>${Object.entries(byStage).map(([s, n]) => `${esc(s)}: ${n}`).join(" · ") || "None"}</p>` +
    `<h2 style="font-size:16px;margin:18px 0 6px">Paid today</h2><ul>${paid.map((p) => `<li>${esc(p.name)} · ${esc(p.course)} · ${esc(brand().currencySymbol)}${p.amount}</li>`).join("") || "<li>None</li>"}</ul>` +
    `<h2 style="font-size:16px;margin:18px 0 6px">Call-backs booked for the next working day</h2><ul>${cbs.map((c) => `<li>${esc(hmUp(c.at))} · ${esc(c.name)}</li>`).join("") || "<li>None</li>"}</ul>` +
    `<h2 style="font-size:16px;margin:18px 0 6px">New today, not called yet</h2><ul>${freshNot.map((L) => `<li>${esc(L.name)} · ${esc(courseName(L.tab))}</li>`).join("") || "<li>None</li>"}</ul>` +
    `<p style="font-size:13px;color:#555">Auto-nudges: ${nudge.parked || 0} parked, ${nudge.back || 0} came back, ${nudge.done || 0} finished.</p></div>`;
  return { subject, html, day, calls: calls.length, conversations: conv.length, paid: paid.length };
}
