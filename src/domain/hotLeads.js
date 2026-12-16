// Hot-lead routing (port of HotLeads.gs): two extra call tasks with a timer, from the website's own events.
//   PRESSED PAY, NOT PAID  a checkout "Pressed Pay" / "Typed details" with no "Paid" after it, in the last 3 days -> 1 working hour
//   CAME BACK              3+ site visits or active on 3+ different days, latest in the last 2 days         -> 3 working hours
// A task closes by itself when a call or note is logged on that lead after the signal.
// People not in the CRM yet get a row with id "WEB-<phone>": add them when you call.
import { brand } from "../brand.js";
import { workAdd, dayKey, MON3, hmUp } from "./time.js";
import { SC, noTouch } from "./cadence.js";

export const HL = { PAY_SLA_MIN: 60, PAY_WARN_MIN: 30, PAY_FRESH_DAYS: 3, BACK_SLA_MIN: 180, BACK_FRESH_DAYS: 2, BACK_VISITS: 3, BACK_DAYS: 3 };
const DAY = 86400e3;
const fmt = (d) => d.getDate() + " " + MON3[d.getMonth()] + " " + hmUp(d);

/** events: web_events rows; skip(email, p10) -> true for buyers / do-not-contact. Returns [{key, kind, at, name, phone, p10, email, detail, course}] */
export function signals(events, now, skip = () => false) {
  const low = (s) => String(s || "").trim().toLowerCase();
  const d10 = (s) => { const d = String(s || "").replace(/\D/g, ""); return d.length >= 8 ? d.slice(-10) : ""; };
  const P = {}, byE = {};
  const person = (e, p) => { const k = p || (e && byE[e]) || e; if (e && p) byE[e] = p; return (P[k] = P[k] || { k, events: [], pays: [], paid: [], visits: 0 }); };
  for (const r of events.slice().sort((a, b) => a.at - b.at)) {
    const e = low(r.email), p = d10(r.phone), n = String(r.name || "").trim();
    if (!e && !p) continue;
    const t = new Date(r.at), x = person(e, p);
    if (r.kind === "visit") {
      x.events.push({ t, what: r.what || "visit" });
      x.visits = Math.max(x.visits, r.visits || 0);
    } else {
      const ev = { t, what: "checkout: " + r.what, cart: r.course || "", total: r.total || "" };
      x.events.push(ev);
      if (/^paid$/i.test(r.what)) x.paid.push(t);
      else if (/pressed pay|typed details/i.test(r.what)) x.pays.push(Object.assign({ pressed: /pressed pay/i.test(r.what) }, ev));
    }
    if (n) x.name = n;
    if (e && !x.email) x.email = e;
    if (p && !x.p10) { x.p10 = p; x.phone = String(r.phone).trim(); }
    if (r.course && !x.course) x.course = r.course;
  }
  const out = [];
  for (const k of Object.keys(P)) {
    const x = P[k];
    if (!x.p10 || /\btest\b/i.test(x.name || "") || skip(x.email || "", x.p10)) continue;
    x.pays.sort((a, b) => a.t - b.t);
    const lastPay = x.pays[x.pays.length - 1];
    if (lastPay && now - lastPay.t < HL.PAY_FRESH_DAYS * DAY && !x.paid.some((t) => t >= lastPay.t)) {
      const tries = x.pays.filter((q) => now - q.t < HL.PAY_FRESH_DAYS * DAY && q.pressed).length;
      out.push({ key: "pay|" + x.p10 + "|" + lastPay.t.getTime(), kind: "pay", at: lastPay.t, name: x.name || "", phone: x.phone, p10: x.p10,
        email: x.email || "", course: lastPay.cart || x.course || "",
        detail: `${lastPay.pressed ? "Pressed Pay" + (tries > 1 ? " " + tries + "x" : "") : "Filled checkout details"}, not paid: ${lastPay.cart} ${lastPay.total}, ${fmt(lastPay.t)}`.replace(/\s+,/g, ",") });
      continue; // pay outranks "came back"
    }
    if (!x.events.length) continue;
    x.events.sort((a, b) => a.t - b.t);
    const last = x.events[x.events.length - 1];
    if (now - last.t >= HL.BACK_FRESH_DAYS * DAY) continue;
    const days = new Set(x.events.map((ev) => dayKey(ev.t))).size;
    if (x.visits < HL.BACK_VISITS && days < HL.BACK_DAYS) continue;
    const bits = [];
    if (x.visits >= HL.BACK_VISITS) bits.push(`${x.visits} site visits`);
    if (days >= HL.BACK_DAYS) bits.push(`active on ${days} days`);
    out.push({ key: "back|" + x.p10 + "|" + dayKey(last.t), kind: "back", at: last.t, name: x.name || "", phone: x.phone, p10: x.p10,
      email: x.email || "", course: x.course || "", detail: `Came back: ${bits.join(", ")}; latest ${fmt(last.t)} (${last.what})` });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** a course tab for a person not in the CRM yet, from the course / cart text */
export function tabFor(course) {
  const s = String(course || "");
  for (const c of brand().courses) {
    if (s === c.tab || s === c.name || (c.match && new RegExp(c.match, "i").test(s))) return c.tab;
  }
  return s.replace(/:.*/, "").slice(0, 40) || "Website lead";
}

/** the hook used by cadence.build(): adds hot rows (or folds the signal into an existing deadline row). Returns the signals acted on. */
export function makeHook(sigs, acted = []) {
  return function hot(leads, T, att, now, push, alerts, rows) {
    const byPhone = {};
    for (const id of Object.keys(leads)) { const p = String(leads[id].phone || "").replace(/\D/g, "").slice(-10); if (p.length === 10) byPhone[p] = leads[id]; }
    for (const s of sigs) {
      let L = byPhone[s.p10];
      if (L && (SC.closed.test(L.stage) || /wrong number|fake/i.test(L.lost))) continue;
      if (!L) {
        L = { id: "WEB-" + s.p10, tab: tabFor(s.course), webinar: false, name: s.name || "(no name)", phone: s.phone, country: "", stage: "", grade: "",
          follow: null, first: s.at, last: s.at, history: "", lost: "", rec: "", webScore: "", remarks: [], tabs: [], demo: false, enquiries: 1, who: "" };
      }
      const t = T[L.id] || noTouch();
      if (t.lastTouch && t.lastTouch >= s.at) { acted.push(s); continue; }
      const same = rows.filter((r) => r.L.id === L.id);
      const urgent = same.find((r) => r.p === 1);
      if (urgent) { urgent.why += " · ALSO: " + s.detail; acted.push(s); continue; }
      same.forEach((r) => rows.splice(rows.indexOf(r), 1)); // replace the ordinary cadence / backlog row
      const pay = s.kind === "pay";
      const due = workAdd(s.at, pay ? HL.PAY_SLA_MIN : HL.BACK_SLA_MIN);
      push(L, t, { p: 1, due, wa: true, hot: s.kind,
        why: (pay ? "💳 " : "🔁 ") + s.detail + (pay ? ": call within 1 working hour" : ": call within 3 working hours") + (/^WEB-/.test(L.id) ? " · NOT IN CRM yet: add them" : ""),
        todo: pay ? "CALL NOW. Ask what stopped the payment (card declined? EMI? needs a call first?) and help them finish. EMI at checkout. Proof, not coupons."
          : "Call: they keep coming back, so they are deciding. Ask what they are comparing and what would help them decide. Discovery first." });
      acted.push(s);
      const warn = pay ? workAdd(s.at, HL.PAY_WARN_MIN) : null;
      if (now >= due) alerts.push({ key: s.kind + "-breach|" + s.key, L, text: pay ? "pressed Pay, did not pay, not called within 1 working hour" : "came back 2+ times, not called within 3 working hours", due });
      else if (pay && now >= warn) alerts.push({ key: "pay-warn|" + s.key, L, text: "pressed Pay and did not pay: half the 1-hour window gone", due });
    }
  };
}
