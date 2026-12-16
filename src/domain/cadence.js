// The call cadence (port of SalesCadence.gs): merges each lead's enquiries, counts call attempts from the activity
// log, scores every open lead 0-100 with the reasons, and builds today's call list in urgency order.
// Everything here is pure: it works on plain objects loaded by data.js, so the tests can feed it fixtures.
import { brand } from "../brand.js";
import { classify } from "./text.js";
import { workStart, workAdd, day0, addDays, dayKey, fmt, ddMMM } from "./time.js";

export const SC = {
  cadence: [0, 0, 1, 3, 7, 14], // day offset of attempt 1..6 (attempt 2 = day 0 again, 3 h after the first)
  secondTryGapH: 3,
  demoSlaMin: 60, demoWarnMin: 30,
  attendeeSlaH: 24, attendeeKeepDays: 7, attendeeMaxCalls: 3, attendeeTopLevel: 4,
  levels: { 1: "HOT", 2: "WARM", 3: "Engaged", 4: "Watched", 5: "Left early" },
  backlogAfterDays: 21, backlogPerRun: 15,
  closed: /^(bought|will not buy|not interested)$/i,
  dead: /wrong (no|num)|does not exist|doesn.?t exist|out of service|replied stop|\bstop\b|fake/i,
};
const prio = (tab, webinar) => brand().tabPriority[tab] || (webinar ? 1 : 2);
export const courseName = (tab) => (brand().courseNames[tab] || String(tab || "").replace(/^Webinar – /, ""));

// ------------------------------------------------------------------ leads

/**
 * One record per lead, in the shape the Apps Script code worked on.
 * rows: lead rows from Postgres; enq / rem / rec: enquiries, remarks and recording links grouped by lead id.
 */
export function shapeLeads(rows, enq = {}, rem = {}, rec = {}) {
  const by = {};
  for (const r of rows) {
    const es = (enq[r.id] || []).slice().sort((a, b) => a.at - b.at);
    const tabs = [r.tab, ...new Set(es.map((e) => e.tab))].filter((t, i, a) => t && a.indexOf(t) === i);
    const lines = es.map((e) => ddMMM(e.at) + " · " + e.text);
    const first = es.length ? es[0].at : r.created_at || null, last = es.length ? es[es.length - 1].at : r.created_at || null;
    const L = {
      id: r.id, tab: r.tab, tabs, webinar: /^webinar/i.test(r.tab), name: r.name || "", phone: r.phone || "", country: r.country || "",
      stage: r.stage || "", grade: r.grade || "", follow: r.follow_up ? new Date(r.follow_up + "T12:00:00") : null, first, last,
      history: lines.join("\n"), lost: r.lost_reason || "", rec: (rec[r.id] || []).join("\n"), webScore: r.web_score || "",
      remarks: (rem[r.id] || []).map((x) => x.text), email: r.email || "", source: r.source || "", city: r.city || "",
      assigned: r.assigned_to || "", lastContacted: r.last_contacted || null, deal: r.deal_value == null ? "" : r.deal_value,
    };
    // the main tab is the highest-priority course among its enquiries (the sheet merged per-tab rows the same way)
    for (const t of tabs) if (prio(t, /^webinar/i.test(t)) > prio(L.tab, L.webinar)) { L.tab = t; L.webinar = /^webinar/i.test(t); }
    const uniq = lines.map((s) => s.trim()).filter(Boolean);
    L.demo = uniq.some((s) => /demo request/i.test(s));
    L.enquiries = new Set(uniq).size || 1;
    const lastKey = last ? ddMMM(last) : "";
    L.demoAt = L.demo && last && uniq.some((s) => /demo request/i.test(s) && s.indexOf(lastKey) === 0) ? last : null;
    by[r.id] = L;
  }
  return by;
}

// ------------------------------------------------------------------ touches

/** per lead: call attempts (max 2 per day), reached?, last touch, today's edits, conversations */
export function touches(act) {
  const T = {}, seen = {};
  for (const r of act) {
    const t = T[r.id] = T[r.id] || { calls: [], reached: false, lastTouch: null, firstTouch: null, edits: [], conv: [] };
    t.edits.push(r);
    if (!r.remark) continue;
    const desk = /^(Called, (no answer|busy)|Spoke: )/.test(r.remark);
    const k = r.id + "|" + r.remark + (desk ? "|" + r.t.getTime() : "");
    if (seen[k]) continue;
    seen[k] = 1;
    if (!t.lastTouch || r.t > t.lastTouch) t.lastTouch = r.t;
    if (!t.firstTouch || r.t < t.firstTouch) t.firstTouch = r.t;
    const cls = /^Called, (no answer|busy)/.test(r.remark) ? "no answer" : /^Spoke: /.test(r.remark) ? "conversation" : classify(r.remark);
    if (cls === "conversation") { t.reached = true; t.conv.push(r); }
    if (cls === "conversation" || cls === "no answer" || cls === "called (other)") t.calls.push(r.t);
  }
  for (const id of Object.keys(T)) {
    const t = T[id], perDay = {};
    t.calls.sort((a, b) => a - b);
    t.calls = t.calls.filter((d) => { const k = dayKey(d); perDay[k] = (perDay[k] || 0) + 1; return perDay[k] <= 2; });
  }
  return T;
}
export const noTouch = () => ({ calls: [], reached: false, lastTouch: null, firstTouch: null, edits: [], conv: [] });

// ------------------------------------------------------------------ who, pitch, worries, time zone

export function who(text) {
  const s = String(text || "");
  if (/\bstudent|college|fresher|final year|pursuing|b\.?\s?tech|\bmca\b|\bbca\b|graduat|semester|\bexams?\b/i.test(s)) return "student";
  if (/\d+\s*\+?\s*(yrs?|years)|working (as|in|at)|\bexperience|career break|currently (working|at)|developer|manager|\bjob\b|faculty|engineer at|analyst at/i.test(s)) return "working";
  return "";
}
export const PITCH = {
  student: "STUDENT: EMI + parent pack. Ask who pays and when they can start",
  working: "WORKING: full programme (live classes, projects, placement support)",
  "": "Ask first: student or working? experience, budget, goal",
};
/** hours to add to the team's time to get the lead's local time, from the phone's country code (winter, no DST changes) */
const TZ = { 91: 0, 1: -10.5, 44: -5.5, 353: -5.5, 971: -1.5, 968: -1.5, 966: -2.5, 974: -2.5, 965: -2.5, 973: -2.5,
  880: 0.5, 977: 0.25, 94: 0, 92: -0.5, 65: 2.5, 60: 2.5, 61: 5.5, 64: 7.5, 49: -4.5, 33: -4.5, 31: -4.5,
  41: -4.5, 39: -4.5, 34: -4.5, 263: -3.5, 234: -4.5, 254: -2.5, 27: -3.5, 255: -2.5, 256: -2.5 };
export function tzOff(L) {
  const m = /^\+(\d{1,3})[\s-]/.exec(L.phone || "");
  return m && TZ[m[1]] != null ? TZ[m[1]] : 0;
}
export function hmLabel(h) { h = ((h % 24) + 24) % 24; const H = Math.floor(h), M = Math.round((h - H) * 60); return (H % 12 || 12) + (M ? ":" + String(M).padStart(2, "0") : "") + (H < 12 ? " AM" : " PM"); }
/** the part of the shift (team time) when it is 9 AM - 9 PM where the lead lives */
export function callWindow(L) {
  const w = brand().shift, tz = brand().tzLabel;
  const off = tzOff(L), s = Math.max(w.start[0] + w.start[1] / 60, 9 - off), e = Math.min(w.end[0] + w.end[1] / 60, 21 - off);
  return { off, s, e, ok: e - s >= 0.5, label: off === 0 ? "Any time in shift" : e - s < 0.5 ? "Outside shift: WhatsApp / email" : `${hmLabel(s)}–${hmLabel(e)} ${tz}` };
}
export function callableNow(L, now) {
  const w = callWindow(L), h = now.getHours() + now.getMinutes() / 60;
  return w.ok && h >= w.s && h < w.e;
}
export const WORRY = [[/fee|price|cost|afford|expensive|budget|emi|discount|\d+\s*k\b/i, "fee"], [/time|timing|clash|busy|schedule|shift|office (starts|hours)/i, "timing"],
  [/parent|father|mother|family/i, "parents decide"], [/placement|job only|only (want|need)s? (a )?(job|role)|guarantee/i, "wants a job"],
  [/compare|other institute|another institute|already (taken|joined)/i, "comparing institutes"],
  [/who (runs|owns)|is it real|fake|scam|confus/i, "trust"], [/english|hindi|language/i, "language"]];
export const PROMISE = /call ?back|tomorrow|tomo\b|monday|tuesday|wednesday|thursday|friday|saturday|sunday|after \d|will (call|decide|get back|think|attend|join|go through|check)|next (week|month)|in jan|january|in feb|february/i;

// ------------------------------------------------------------------ priority (score + reasons)

/** countries that pay more, from the phone's country code: [points, label] */
const RICH = { 1: [15, "USA or Canada: pays in dollars"], 44: [12, "UK: pays in pounds"], 353: [12, "Ireland: pays in euros"], 61: [12, "Australia: pays in dollars"], 64: [12, "New Zealand: pays in dollars"],
  65: [10, "Singapore: pays in dollars"], 49: [12, "Germany: pays in euros"], 33: [12, "France: pays in euros"], 31: [12, "Netherlands: pays in euros"], 41: [12, "Switzerland: pays in francs"],
  39: [10, "Italy: pays in euros"], 34: [10, "Spain: pays in euros"], 971: [10, "UAE: Gulf salary"], 966: [10, "Saudi Arabia: Gulf salary"], 974: [10, "Qatar: Gulf salary"], 965: [10, "Kuwait: Gulf salary"],
  973: [10, "Bahrain: Gulf salary"], 968: [10, "Oman: Gulf salary"] };
const RICH_NAME = [[/united states|\busa?\b|america|canada/i, "1"], [/united kingdom|\buk\b|england|britain/i, "44"], [/australia/i, "61"], [/new zealand/i, "64"],
  [/singapore/i, "65"], [/germany/i, "49"], [/uae|emirates|dubai|abu dhabi/i, "971"], [/saudi/i, "966"], [/qatar/i, "974"], [/kuwait/i, "965"]];

/** where the lead came from, from the Source field ("facebook / paid", "google / organic", "chatgpt.com", "direct / none") */
export function sourceOf(s) {
  s = String(s || "");
  const b = brand().shortName;
  if (/refer|friend|alumni|colleague/i.test(s)) return ["referral", 12, "Referred by someone"];
  if (/chatgpt|perplexity|gemini|claude|copilot/i.test(s)) return ["ai", 12, `Found ${b} through ChatGPT or AI search`];
  if (/facebook|instagram|\bfb\b|\big\b|meta|paid/i.test(s)) return ["meta", 0, ""];
  if (/organic|google|bing|yahoo|duckduckgo|youtube|linkedin/i.test(s)) return ["organic", 10, `Found ${b} on Google or social media, not from an ad`];
  if (/direct/i.test(s)) return ["direct", 8, "Came to the website directly"];
  return ["", 0, ""];
}

/** 0-100 and the reasons, biggest first: { s, why: [[points, reason], ...] } */
export function scoreWhy(L, t, attended, now) {
  const why = []; let s = 0;
  const add = (n, w) => { if (n) { s += n; why.push([n, w]); } };
  const all = L.remarks.join(" "), lastNote = L.remarks.length ? L.remarks[L.remarks.length - 1] : "";
  // where they are in the funnel
  if (/payment/i.test(L.stage)) add(40, "Payment pending: help them finish");
  else if (/interested|demo/i.test(L.stage) && !/not interested/i.test(L.stage)) add(30, "Stage: " + L.stage);
  if (L.demo) add(20, "Asked for a 1:1 demo");
  if (attended) add(20, "Attended a webinar");
  // who they are
  const w = L.who || who(all), yrs = /(\d+)\s*\+?\s*(yrs?|years)/i.exec(all);
  if (w === "working") add(yrs && +yrs[1] >= 3 ? 20 : 15, "Working professional" + (yrs ? ", " + yrs[1] + " yrs" : ""));
  else if (w === "student") add(-5, "Student: usually needs EMI or parents to decide");
  // where they live: abroad pays more
  const m = /^\+(\d{1,3})[\s-(]/.exec(String(L.phone || ""));
  let code = m && RICH[m[1]] ? m[1] : "";
  if (!code && L.country) RICH_NAME.some((x) => (x[0].test(L.country) ? ((code = x[1]), true) : false));
  if (code && code !== "91") add(RICH[code][0], RICH[code][1]);
  // where they came from
  const src = sourceOf(L.source);
  if (src[1]) add(src[1], src[2]);
  // what they want: the brand's flagship courses carry points (config/brand.json "score")
  const c = brand().courseByTab[L.tab];
  if (c && c.score) add(c.score, c.scoreLabel || c.name);
  // how they behave
  const ws = parseInt(L.webScore, 10) || 0;
  if (ws) add(Math.min(15, Math.round(ws / 6)), "Website activity " + ws + "/100" + (/hot/i.test(L.webScore) ? " (hot)" : ""));
  if (L.enquiries > 1) add(Math.min(10, (L.enquiries - 1) * 5), "Enquired " + L.enquiries + " times");
  const age = L.last ? (now - L.last) / 86400000 : 99;
  if (age <= 1 && !t.calls.length) add(20, "New enquiry, not called yet: call fast");
  else add(age <= 2 ? 15 : age <= 7 ? 8 : age <= 21 ? 3 : 0, age <= 2 ? "Enquired in the last 2 days" : age <= 7 ? "Enquired this week" : "Enquired in the last 3 weeks");
  if (t.reached) add(10, "Picks up calls");
  if (/keen|very interested|wants to join|ready to (join|pay)|will (pay|enrol|enroll|join)|send(ing)? (the )?(payment|link)|asked for (the )?(fee|link|syllabus|brochure)/i.test(lastNote)) add(10, "Last note sounds keen");
  if (PROMISE.test(lastNote)) add(8, "Promised a call-back or decision");
  if (/not interested|not looking|don.?t want|give up|can.?t afford/i.test(lastNote)) add(-20, "Last note sounds negative");
  const lastConv = t.conv.length ? t.conv[t.conv.length - 1].t : null;
  const missed = t.calls.filter((d) => !lastConv || d > lastConv).length;
  if (missed) add(-3 * missed, missed + (missed === 1 ? " call" : " calls") + " not answered");
  why.sort((a, b) => (b[0] > 0) - (a[0] > 0) || Math.abs(b[0]) - Math.abs(a[0]));
  return { s: Math.max(0, Math.min(100, s)), why };
}
export const score = (L, t, attended, now) => scoreWhy(L, t, attended, now).s;

/** question-led missed-call WhatsApp (no link, no price) */
export function missedWa(L, rep) {
  const B = brand();
  const first = (String(L.name || "").split(/\s+/)[0] || "").replace(/[^A-Za-zÀ-ɏ.'-]/g, "");
  const nm = first ? first.charAt(0).toUpperCase() + first.slice(1).toLowerCase() : "there";
  const txt = `Hi ${nm}, ${rep || "your advisor"} here from *${B.shortName}* 😊 I tried calling you but couldn't get through, so thought I'd drop a message instead.\n\n` +
    `You had enquired about our *${courseName(L.tab)}* course. Before I send you anything, I'd love to know a little about you, so I share only what's useful.\n\n` +
    "Just reply with a number 👇\n*1* – I'm working and want to *upskill / get a hike*\n*2* – I'm a *student*\n*3* – I'm *looking for a job* / switching careers";
  const ph = String(L.phone || "").replace(/[^\d]/g, "");
  return ph.length >= 10 ? "https://wa.me/" + ph + "?text=" + encodeURIComponent(txt) : "";
}

// ------------------------------------------------------------------ webinar attendees

/**
 * Attendee rows (webinar_attendees table) -> { leadId: { from, base, webinar, level, rank, mins, said, cared } }, newest webinar per lead.
 * Rows without a lead id are matched by phone (last 10 digits, "a / b" for two numbers), then email.
 * Returns also `toAdd`: people not in the CRM at all (Match high/medium, one phone) for the worker to add once.
 */
export function attendees(rows, leads, now) {
  const att = {}, toAdd = [];
  const d10 = (s) => String(s || "").replace(/\D/g, "").slice(-10);
  const byPhone = {}, byMail = {};
  for (const id of Object.keys(leads)) {
    const p = d10(leads[id].phone), e = String(leads[id].email || "").trim().toLowerCase();
    if (p.length >= 8 && !byPhone[p]) byPhone[p] = id;
    if (e && !byMail[e]) byMail[e] = id;
  }
  rows.forEach((r, i) => {
    const level = r.level || 3;
    if (level > 5) return;
    const wd = r.webinar_at ? new Date(r.webinar_at) : null, night = wd ? new Date(wd.getFullYear(), wd.getMonth(), wd.getDate(), 23, 0) : null;
    if (night && now - night > SC.attendeeKeepDays * 86400000) return;
    const phones = String(r.phone || "").split(/\s*[/,;]\s*/).map(d10).filter((p) => p.length >= 8);
    const mails = String(r.email || "").toLowerCase().split(/[\s/,;]+/).filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
    let id = r.lead_id || "";
    if (!leads[id]) id = phones.map((p) => byPhone[p]).filter(Boolean)[0] || mails.map((e) => byMail[e]).filter(Boolean)[0] || "";
    const key = (phones[0] || mails[0] || id || r.name) + "|" + r.webinar;
    if (!id) {
      if (phones.length === 1 && /high|medium/i.test(r.match || "")) {
        toAdd.push({ rowId: r.id, key, web: r.webinar, name: r.name, phone: String(r.phone).trim(), email: mails[0] || "", course: r.course || "",
          note: ("Attended " + r.webinar + " (" + (SC.levels[level] || "attended") + (r.minutes ? ", " + r.minutes + " min" : "") + "). " + (r.said || "")).slice(0, 480) });
      }
      return;
    }
    const seen = new Date(r.first_seen);
    const from = night || seen;
    const o = { from, base: new Date(Math.max(from.getTime(), seen.getTime())), webinar: r.webinar, level, rank: r.rank || i + 1, mins: r.minutes || 0, said: r.said || "", cared: r.cared || "" };
    const cur = att[id];
    if (!cur || o.from > cur.from || (o.from - cur.from === 0 && o.level < cur.level)) att[id] = o;
  });
  return { att, toAdd };
}

// ------------------------------------------------------------------ the call list

/**
 * Builds the call list. data = { leads, act, attendeeRows, hot } where hot is a function(leads, T, att, now, push, alerts, rows)
 * that adds hot-lead rows (hotLeads.js). Returns { rows, alerts, now, leads, T, att, toAdd, counts }.
 */
export function build(data, now = new Date()) {
  const leads = data.leads, T = touches(data.act);
  const today0 = day0(now), tomorrow0 = addDays(today0, 1), todayKey = dayKey(now);
  const rows = [], alerts = [];
  const { att, toAdd } = attendees(data.attendeeRows || [], leads, now);

  const push = (L, t, o) => {
    const w = callWindow(L);
    rows.push(Object.assign({ L, t, att: !!att[L.id], rank: prio(L.tab, L.webinar), score: score(L, t, !!att[L.id], now), win: w, callable: callableNow(L, now) }, o));
  };
  const backlog = [], paidFix = [];

  for (const id of Object.keys(leads)) {
    const L = leads[id], t = T[id] || noTouch();
    const allText = L.remarks.join(" ");
    if (SC.closed.test(L.stage) || /wrong number|fake/i.test(L.lost) || SC.dead.test(allText)) continue;
    if (!L.phone || /^(\d)\1{6,}$|1234567890|0123456789/.test(L.phone.replace(/[^\d]/g, "").slice(-10))) continue;
    L.who = who(allText);
    const lastNote = L.remarks.length ? L.remarks[L.remarks.length - 1] : "";
    if (/\b(enrolled|payment (done|received|completed)|has paid|paid the fee)\b/i.test(lastNote) && !/not (yet )?(enrolled|paid)/i.test(lastNote)) {
      paidFix.push({ L, t, p: 0, due: now, why: 'Fix the log: last note says enrolled/paid, but Stage is "' + (L.stage || "blank") + '"', todo: "Set Stage = Bought if they paid; otherwise correct the note", fix: true });
      continue;
    }
    const lastCall = t.calls.length ? t.calls[t.calls.length - 1] : null;
    const A = att[id];
    const attOn = A && now - A.from < SC.attendeeKeepDays * 86400000;
    // 1) 1:1 demo request: 1 working hour. An attendee who also asked for a demo keeps the webinar tag.
    if (L.demoAt && now - L.demoAt < 3 * 86400000 && !(t.lastTouch && t.lastTouch >= L.demoAt)) {
      const due = workAdd(L.demoAt, SC.demoSlaMin), warn = workAdd(L.demoAt, SC.demoWarnMin);
      const lvA = attOn ? (SC.levels[A.level] || "Attended") : "";
      push(L, t, { p: 1, due,
        web: attOn ? { name: A.webinar, level: A.level, label: lvA, rank: A.rank, mins: A.mins, said: A.said, cared: A.cared, tries: 0 } : undefined,
        why: (attOn ? `${A.webinar}: ${lvA}${A.mins ? ", in it " + A.mins + " min" : ""} + ` : "") + `1:1 demo request ${fmt(L.demoAt)}: call within 1 working hour`,
        todo: "CALL NOW. " + (attOn && A.said ? 'Start from the webinar: "' + A.said.slice(0, 180) + '". Then discovery' : "Discovery first: student/working, experience, budget, goal") });
      if (now >= due) alerts.push({ key: "demo-breach|" + id, L, text: "MISSED the 1-hour window", due });
      else if (now >= warn) alerts.push({ key: "demo-warn|" + id, L, text: "half the 1-hour window gone", due });
      continue;
    }
    // 2) webinar attendee: on top until spoken to (or called 3 times, or 7 days went by)
    if (attOn) {
      const since = A.from.getTime() - 3 * 3600000;
      const after = t.calls.filter((d) => d.getTime() >= since), spoke = t.conv.some((x) => x.t.getTime() >= since);
      if (!spoke && after.length < SC.attendeeMaxCalls) {
        const first = !after.length, lv = SC.levels[A.level] || "Attended";
        const due = first ? new Date(A.base.getTime() + SC.attendeeSlaH * 3600000)
          : workStart(new Date(after[after.length - 1].getTime() + SC.secondTryGapH * 3600000));
        push(L, t, { p: 1, due, web: { name: A.webinar, level: A.level, label: lv, rank: A.rank, mins: A.mins, said: A.said, cared: A.cared, tries: after.length },
          why: `${A.webinar}: ${lv}${A.mins ? ", in it " + A.mins + " min" : ""}${first ? ". Call within 24 h" : ". Try " + (after.length + 1) + " of " + SC.attendeeMaxCalls}`,
          todo: A.said ? 'Call first. Start from what they said in the webinar: "' + A.said.slice(0, 180) + '". Then discovery'
            : "Call first: ask what they liked in the webinar, then discovery" });
        if (first && now >= due) alerts.push({ key: "att-breach|" + id, L, text: "webinar attendee not called within 24 h", due });
        continue;
      }
    }
    // 3) reached leads: a dated next action
    if (t.reached && !(L.last && t.lastTouch && L.last > t.lastTouch)) {
      if (!L.follow || L.follow < tomorrow0) {
        const hot = /interested|demo|payment/i.test(L.stage) || /hot|warm/i.test(L.grade);
        push(L, t, { p: hot ? 2 : 3, due: workStart(L.follow || today0),
          why: L.follow ? `Follow-up set for ${fmt(L.follow).split(",")[0]}` : "Spoke before, but no next follow-up date",
          todo: /payment/i.test(L.stage) ? "Close: help them pay (EMI at checkout)" : "Follow up on what they asked last time. Objection? answer with proof, not a coupon" });
      }
      continue;
    }
    // 4) not reached yet: 6-attempt cadence (course enquiries only: webinar-only sign-ups are called once they attend)
    if (L.tabs.every((n) => /^webinar/i.test(n))) continue;
    if (/not reachable/i.test(L.stage) && L.follow && L.follow >= addDays(today0, 14)) continue; // parked in nurture
    let start = L.first || L.last || t.firstTouch;
    let calls = t.calls;
    if (L.last && t.lastTouch && L.last > t.lastTouch) { start = L.last; calls = t.calls.filter((d) => d >= L.last); } // enquired again
    if (!start) continue;
    const n = calls.length;
    if (n >= SC.cadence.length) {
      if (!/not reachable/i.test(L.stage) || !L.follow || L.follow < addDays(today0, 14)) {
        push(L, t, { p: 5, due: today0, why: `${n} calls, never reached`, todo: "Move to nurture: Stage = Not reachable, next follow-up in 30 days (emails continue)" });
      }
      continue;
    }
    let due;
    if (n === 0) due = workStart(start);
    else if (n === 1) due = workStart(new Date(Math.max(workStart(start).getTime(), calls[0].getTime() + SC.secondTryGapH * 3600000)));
    else due = workStart(day0(addDays(day0(start), SC.cadence[n])));
    if (n >= 2 && lastCall && dayKey(due) <= dayKey(lastCall)) due = workStart(addDays(day0(lastCall), 1));
    if (due >= tomorrow0) continue;
    const old = now - start > SC.backlogAfterDays * 86400000;
    const fresh = now - start < 2 * 86400000;
    const item = { p: old ? 4 : (n === 0 && fresh ? 1.5 : 2), due: old ? workStart(now) : due,
      why: old ? `Old lead (enquired ${fmt(start).split(",")[0]}), never reached, ${n} of 6 calls so far` : n === 0 ? (fresh ? `New enquiry ${fmt(start)}: first call today` : `Enquired ${fmt(start)}, never called`) : `Attempt ${n + 1} of 6 (day ${SC.cadence[n]})${lastCall ? ", last tried " + fmt(lastCall) : ""}`,
      todo: "Call. No answer? send the missed-call WhatsApp (no link, no price) and log it", wa: true };
    if (old) backlog.push([L, t, item]); else push(L, t, item);
  }

  // backlog: best-scored first, capped so fresh leads stay on top
  backlog.sort((a, b) => score(b[0], b[1], !!att[b[0].id], now) - score(a[0], a[1], !!att[a[0].id], now) || b[0].first - a[0].first);
  backlog.slice(0, SC.backlogPerRun).forEach((x) => push(x[0], x[1], x[2]));

  // hot leads (pressed Pay without paying, came back to the site): may replace a lead's cadence row
  if (data.hot) data.hot(leads, T, att, now, push, alerts, rows);

  // 5) fix the log: leads worked today
  const fixes = paidFix.slice();
  for (const id of Object.keys(T)) {
    const t = T[id], L = leads[id];
    if (!L || SC.closed.test(L.stage)) continue;
    const todays = t.edits.filter((r) => r.day === todayKey && r.remark);
    if (!todays.length) continue;
    const txt = todays.map((r) => r.remark).join(" · "), issues = [];
    if (!L.stage || /^new$/i.test(L.stage)) issues.push("stage still New");
    if (!L.follow || L.follow < tomorrow0) issues.push("no dated next action (Next Follow-up)");
    if (/fee|price|cost|afford|expensive|budget|discount/i.test(txt) && !L.lost) issues.push("price/fee objection: pick the reason in Lost Reason");
    if (classify(todays[todays.length - 1].remark) === "conversation" && !who(L.remarks.join(" "))) issues.push("note does not say student/working + experience");
    if (issues.length) fixes.push({ L, t, p: 0, due: now, why: "Fix the log: " + issues.join("; "), todo: "Update the lead now, while the call is fresh", fix: true });
  }

  // call order: 0) webinar attendees of levels 1-4 by level then rank, 1) 1:1 demo deadlines + other attendees, 2) callable now by score,
  // 3) abroad and asleep now, by when their window opens, 4) old backlog, 5) nurture
  const grp = (r) => (r.web && r.web.level <= SC.attendeeTopLevel ? -1 : r.p === 1 ? 0 : r.p === 4 ? 3 : r.p === 5 ? 4 : r.callable ? 1 : 2);
  const wait = (r) => (r.web.tries && r.due > now ? 1 : 0);
  rows.sort((a, b) => grp(a) - grp(b) || (grp(a) === -1 ? wait(a) - wait(b) || a.web.level - b.web.level || a.web.rank - b.web.rank : 0)
    || (grp(a) === 0 ? a.due - b.due : 0) || (grp(a) === 2 ? a.win.s - b.win.s : 0) || b.score - a.score || a.due - b.due);
  return { rows: rows.concat(fixes), alerts, now, leads, T, att, toAdd,
    counts: { total: rows.length, sla: rows.filter((r) => r.p <= 1.5).length, backlog: backlog.length, fixes: fixes.length } };
}
