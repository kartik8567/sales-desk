// Feature module "wa": one-tap WhatsApp for the next step.
// In the call form, the chosen "Next step" gets a ready WhatsApp button with the right message for this lead's course and country
// (India: rupee fee + rupee seat link; abroad: dollar or euro fee + the checkout with "Pay in USD / EUR").
// A tap opens wa.me with the text; when the call is saved, "Sent <what> on WhatsApp" is added to the remark (once).
// The lead panel has a "Send on WhatsApp" strip (syllabus, fee + seat link, demo booking, webinar invite) for use without a call;
// a tap there is noted in the CRM straight away as an update. Nothing is sent by the app itself: WhatsApp opens and she presses Send.
// The pure functions below are exported so test/feat-wa-test.js can check them in Node.

// =====================================================================================================================
// LINK CATALOG: built from the brand (config/brand.json, served to the browser as /brand.js). One entry per course.
// A field left out of the brand (no syllabus, no fee) hides its button; never guess a URL.
// =====================================================================================================================
const BRAND = globalThis.BRAND || { courses: [], webinars: [], links: {}, facts: {} };
const LINKS = BRAND.links || {}, FACTS = BRAND.facts || {};
const NAME = BRAND.shortName || "us";

export const DEMO_URL = LINKS.demo || ""; // free 1:1 advisor call / demo, same page for every course

const classesLine = (c) => (c.classes === "std" && FACTS.classesStd ? "Live classes on " + FACTS.classesStd + ", and every class is recorded" : "Live weekend classes, and every class is recorded");
/** fee: what to quote. IN = home country. US = abroad (dollars). EU = Europe and the UK (euros).
 *  No US/EU figure = abroad leads are quoted the home fee, with "international cards are accepted". */
export const CATALOG = Object.fromEntries((BRAND.courses || []).map((c) => [c.key, {
  name: c.name, page: c.page || "", syllabus: c.syllabus || "", capstone: c.capstone || "", variant: c.key,
  fee: c.fee || {}, batch: c.batch || "", classes: classesLine(c), std: c.classes === "std",
}]));

/** upcoming free webinars. A webinar's button disappears by itself once it has ended (start + mins). */
export const WEBINARS = BRAND.webinars || [];

/** CRM tab -> catalog key (each course's tab and its webinar tabs). Other tabs are matched by the course's "match" pattern. */
export const TABS = Object.fromEntries((BRAND.courses || []).flatMap((c) => [[c.tab, c.key], ...(c.webinarTabs || []).map((t) => [t, c.key])]));
const MATCH = (BRAND.courses || []).filter((c) => c.match).map((c) => [new RegExp(c.match, "i"), c.key]);
// ================================================================================================ end of the catalog

/** seat links: the brand's enrol URL with the course key; abroad leads get the international checkout. */
const fill = (url, key) => String(url || "").replace("{course}", encodeURIComponent(String(key).toLowerCase()));
export const seatLink = (key) => fill(LINKS.seat, key);
export const abroadLink = (key) => fill(LINKS.seatAbroad || LINKS.seat, key);

/** "Next step" in the call form (app.js NEXT) -> message kind */
export const NEXT_KIND = {
  "Send syllabus PDF": "syllabus", "Send fee and payment link": "fee", "Book a 1:1 demo": "demo",
  "Invite to the webinar": "webinar", "Call back to close": "callback", "Waiting for their reply": "nudge",
};
/** btn: strip button; act: call-form button ("<act> on WhatsApp"); what: words in the CRM remark ("Sent <what> on WhatsApp") */
export const KINDS = {
  syllabus: { btn: "Syllabus PDF", act: "Send the syllabus PDF", what: "syllabus PDF" },
  fee: { btn: "Fee + seat link", act: "Send the fee and seat link", what: "fee and payment link" },
  demo: { btn: "1:1 demo booking", act: "Send the 1:1 demo booking link", what: "1:1 demo booking link" },
  webinar: { btn: "Webinar invite", act: "Send the webinar invite", what: "webinar invite" },
  callback: { btn: "Call-back time", act: "Confirm the call-back time", what: "call-back time" },
  nudge: { btn: "Friendly reminder", act: "Send a friendly reminder", what: "a reminder" },
};
export const STRIP = ["syllabus", "fee", "demo", "webinar"];

const digitsOf = (p) => String(p || "").replace(/[^\d]/g, "");
const WEEKDAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** catalog key for a CRM tab, or "" for a course with no entry (retired courses, unknown tabs) */
export function courseKey(tab, label) {
  const t = String(tab || "").trim();
  if (TABS[t]) return TABS[t];
  const s = (t + " " + (label || "")).toLowerCase();
  for (const [re, k] of MATCH) if (re.test(s)) return k;
  return "";
}

const EUROPE = /united kingdom|\buk\b|england|scotland|wales|ireland|germany|france|netherlands|spain|italy|portugal|belgium|austria|sweden|denmark|finland|norway|switzerland|poland|czech|greece|hungary|romania|luxembourg|europe/i;
const EU_CODES = ["44", "353", "49", "33", "31", "34", "39", "351", "32", "43", "46", "45", "358", "47", "41", "48", "420", "30", "36", "40", "352"];

/** IN = the home country. EU = Europe and the UK (€). US = anywhere else abroad ($). Country first, then the phone's country code. */
export function regionOf(lead) {
  const c = String((lead && lead.country) || "").trim(), d = digitsOf(lead && lead.phone);
  if (c) return /india/i.test(c) ? "IN" : EUROPE.test(c) ? "EU" : "US";
  if (!d || (d.startsWith("91") && d.length === 12) || (d.length === 10 && /^[6-9]/.test(d))) return "IN";
  if (EU_CODES.some((x) => d.startsWith(x))) return "EU";
  return "US";
}
/** local time label for webinars: US/Canada or the UK only */
function zoneOf(lead) {
  const c = String((lead && lead.country) || ""), d = digitsOf(lead && lead.phone);
  if (/united states|\busa?\b|canada/i.test(c) || (!c && d.startsWith("1") && d.length === 11)) return "US";
  if (/united kingdom|\buk\b|england|scotland|wales/i.test(c) || (!c && d.startsWith("44"))) return "UK";
  return "";
}

/** the next webinar for a course that has not ended yet */
export function webinarFor(key, now = Date.now()) {
  return WEBINARS.filter((w) => w.courses.includes(key) && Date.parse(w.start) + (w.mins || 90) * 60000 > now)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0] || null;
}

/** "Asha" from "asha rao"; "there" when there is no usable name (same rule as app.js waLink) */
export function firstName(name) {
  const f = (String(name || "").trim().split(/\s+/)[0] || "").replace(/[^\p{L}.'-]/gu, "");
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "there";
}

function dayText(ymd, hhmm) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(ymd || ""));
  if (!m) return "";
  const d = new Date(+m[1], +m[2] - 1, +m[3], 12);
  let s = WEEKDAY[d.getDay()] + " " + d.getDate() + " " + MONTH[d.getMonth()];
  const t = /^(\d\d?):(\d\d)$/.exec(String(hhmm || ""));
  if (t) { const h = +t[1]; s += " at " + (h % 12 || 12) + ":" + t[2] + (h < 12 ? " AM" : " PM"); }
  return s;
}

/** why a kind cannot be sent for this lead ("" = it can) */
export function missing(kind, lead, now = Date.now()) {
  const key = courseKey(lead && lead.tab, lead && lead.courseName), c = CATALOG[key];
  if (!digitsOf(lead && lead.phone)) return "No phone number on this lead.";
  if (kind === "syllabus" && !(c && c.syllabus)) return "There is no syllabus PDF for this course in the list.";
  if (kind === "fee" && !(c && c.variant && c.fee && c.fee.IN)) return "There is no fee or seat link for this course in the list. Ask the manager.";
  if (kind === "webinar" && !webinarFor(key, now)) return "No upcoming webinar is announced for this course.";
  return "";
}

/**
 * The WhatsApp message for one kind, or null when it cannot be sent.
 * lead: { name, phone, tab, country, courseName? }   o: { rep, now, follow: "YYYY-MM-DD", cb: "HH:MM" }
 * Returns { kind, what, text, link (the main URL in it, if any), region }.
 */
export function message(kind, lead, o = {}) {
  const now = o.now || Date.now();
  if (!KINDS[kind] || missing(kind, lead, now)) return null;
  const key = courseKey(lead.tab, lead.courseName), c = CATALOG[key];
  const n = firstName(lead.name), rep = o.rep || "your advisor", R = regionOf(lead);
  const course = c ? c.name : String(lead.courseName || lead.tab || "our").replace(/^webinar\s*[–-]\s*/i, "");
  let text = "", link = "";
  if (kind === "syllabus") {
    link = c.syllabus;
    text = `Hi ${n}, ${rep} from *${NAME}* here. Sharing the *${course}* syllabus with you:\n\n` +
      `Syllabus (what we teach in class): ${c.syllabus}\n` + (c.capstone ? `Capstone projects: ${c.capstone}\n` : "") +
      `\nHave a look, and tell me which part you would like me to explain.`;
  } else if (kind === "fee") {
    const abroad = R !== "IN", local = abroad ? c.fee[R] : "";
    link = abroad ? abroadLink(c.variant) : seatLink(c.variant);
    const lines = [
      "Fee: " + (abroad ? local || c.fee.IN + " (Indian rupees)" : c.fee.IN),
      c.batch ? "Next batch: " + c.batch : "",
      c.classes || "",
      abroad ? "Payment: by international debit or credit card at checkout" : "EMI: " + (FACTS.emiHint || "available at checkout"),
    ].filter(Boolean);
    text = `Hi ${n}, here are the details for the *${course}* course:\n\n` + lines.map((l) => "• " + l).join("\n") +
      `\n\nYou can secure your seat here: ${link}\n\nIf you get stuck anywhere while paying, message me here and I will help you.`;
  } else if (kind === "demo") {
    link = DEMO_URL;
    text = `Hi ${n}, ${rep} from *${NAME}* here. You can book your free 1:1 call here: ${DEMO_URL}\n\n` +
      `It is a full walkthrough of the *${course}* course, with no obligation to enrol. Pick any time that suits you.`;
  } else if (kind === "webinar") {
    const w = webinarFor(key, now), z = zoneOf(lead);
    link = w.url;
    text = `Hi ${n}, ${rep} from *${NAME}* here. We have a free live webinar you may like:\n\n*${w.title}*\n` +
      w.when + (z && w.local && w.local[z] ? " (" + w.local[z] + ")" : "") + "\n" +
      `${w.mins || 90} minutes, online` + (w.speaker ? " with " + w.speaker : "") +
      `\n\nRegister here, it is free: ${w.url}\n\nEveryone who registers gets the recording too.`;
  } else if (kind === "callback") {
    const when = dayText(o.follow, o.cb);
    text = `Hi ${n}, thank you for your time today. As we agreed, I will call you ${when ? "on " + when : "back soon"} to help you finish your enrolment for *${course}*.\n\n` +
      `If anything comes up before that, just message me here.`;
  } else if (kind === "nudge") {
    text = `Hi ${n}, ${rep} from *${NAME}* here. Just checking if you had a chance to look at what I sent about *${course}*.\n\n` +
      `Any question at all, reply here and I will get you a clear answer.`;
  }
  return { kind, what: KINDS[kind].what, text, link, region: R };
}

/** https://wa.me/<digits>?text=... (null without a phone) */
export function waHref(phone, text) {
  const d = digitsOf(phone);
  return d ? "https://wa.me/" + d + "?text=" + encodeURIComponent(text) : null;
}

export const noteLine = (kind) => "Sent " + KINDS[kind].what + " on WhatsApp";
/** add "Sent <what> on WhatsApp" for each kind to a remark, each only once */
export function addSentNote(note, kinds) {
  let out = String(note || "").trim();
  for (const k of [...new Set(kinds || [])]) {
    if (!KINDS[k]) continue;
    const line = noteLine(k);
    if (out.toLowerCase().includes(line.toLowerCase())) continue;
    out = out ? out.replace(/[\s.,;]+$/, "") + ". " + line : line;
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ in the browser

if (typeof window !== "undefined" && typeof document !== "undefined" && window.SD) init(window.SD);

function init(SD) {
  const esc = (s) => SD.esc(s);
  const pending = {};   // lead id -> kinds tapped while a call form was open, written into the remark on save
  const sentHere = {};  // "id|kind" -> time, so a button shows it was used in this session
  const meta = () => (SD.S.data && SD.S.data.meta) || {};
  const leadArg = (r) => ({ name: r.name, phone: r.phone, tab: r.tab, country: r.country, courseName: (meta().courses || {})[r.tab] || "" });
  const opts = (f) => ({ rep: meta().rep || SD.S.name, now: Date.now(), follow: f ? f.follow : "", cb: f ? f.cb : "" });
  const RLABEL = { IN: (BRAND.country || "Home") + ": " + (BRAND.currencySymbol || "₹") + " fee", US: "Abroad: $ fee", EU: "Europe/UK: € fee" };

  function css() {
    if (document.getElementById("feat-wa-css")) return;
    const s = document.createElement("style");
    s.id = "feat-wa-css";
    s.textContent = `
.fx-wa { margin-top: 18px; }
.fx-wa-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.fx-wa-tag { font-size: 12px; font-weight: 500; color: var(--muted); }
.fx-wa-btns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.fx-wa-go { min-height: 44px; justify-content: flex-start; white-space: normal; text-align: left; line-height: 1.25; padding: 6px 12px; }
.fx-wa-go svg { flex: none; color: var(--ok); }
.fx-wa-go.sent { border-color: var(--ok); background: var(--ok-soft); color: #0b5e47; }
.fx-wa-hint { margin-top: 6px; font-size: 12.5px; color: var(--muted); }
.fx-wa-box { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.fx-wa-sent { font-size: 12.5px; color: #0b5e47; font-weight: 600; }
.fx-wa-none { font-size: 12.5px; color: var(--muted); }
.fx-wa-prev summary { display: inline-flex; align-items: center; min-height: 40px; cursor: pointer; font-size: 12.5px; color: var(--muted); }
.fx-wa-prev pre { white-space: pre-wrap; word-break: break-word; font: inherit; font-size: 13px; background: var(--soft); border-radius: 8px; padding: 10px 12px; max-width: 560px; margin: 0; }
@media (min-width: 900px) { .fx-wa-btns { display: flex; flex-wrap: wrap; } .fx-wa-go { min-height: 40px; } }
@media (prefers-reduced-motion: no-preference) { .fx-wa-go { transition: background-color .15s ease, border-color .15s ease; } }`;
    document.head.appendChild(s);
  }

  const btn = (r, m, where, label, sent) => `<a class="btn fx-wa-go${sent ? " sent" : ""}" href="${esc(waHref(r.phone, m.text))}" target="_blank" rel="noopener"
    data-fx-wa="${esc(m.kind)}" data-fx-wa-id="${esc(r.id)}" data-fx-wa-where="${where}">${SD.icon("messages", 16)}<span>${esc(label)}${sent ? " (sent)" : ""}</span></a>`;

  /** the row inside the call form, for the chosen next step */
  function formRow(r, f) {
    const kind = f && NEXT_KIND[f.next];
    if (!kind) return "";
    const L = leadArg(r), why = missing(kind, L);
    if (why) return `<div class="frow"><span class="lbl">WhatsApp</span><span class="fx-wa-none">${esc(why)}</span></div>`;
    const m = message(kind, L, opts(f)), sent = (f.fxWa || []).includes(kind);
    return `<div class="frow tall"><span class="lbl">WhatsApp</span><div class="fx-wa-box">
      ${btn(r, m, "form", KINDS[kind].act + " on WhatsApp", sent)}
      ${sent ? '<span class="fx-wa-sent">Opened in WhatsApp. It goes into the remark when you save.</span>' : ""}
      <details class="fx-wa-prev"><summary>See the message${m.region !== "IN" ? " (lead abroad)" : ""}</summary><pre>${esc(m.text)}</pre></details></div></div>`;
  }

  /** the strip on the lead panel */
  function stripHtml(r) {
    const L = leadArg(r);
    if (!digitsOf(r.phone)) return "";
    const ms = STRIP.map((k) => message(k, L, opts(null))).filter(Boolean);
    if (!ms.length) return "";
    return `<section class="fx-wa" data-fx-wa-strip="${esc(r.id)}"><div class="fx-wa-head"><h3>Send on WhatsApp</h3><span class="fx-wa-tag">${esc(RLABEL[regionOf(L)])}</span></div>
      <div class="fx-wa-btns">${ms.map((m) => btn(r, m, "strip", KINDS[m.kind].btn, !!sentHere[r.id + "|" + m.kind])).join("")}</div>
      <p class="fx-wa-hint">Links and fees only after they have replied. A tap opens WhatsApp with the message ready and notes it on the lead.</p></section>`;
  }

  function redrawMine(r) {
    const box = document.getElementById("fx-wa-form");
    if (box && SD.S.form && SD.S.form.id === r.id) box.innerHTML = formRow(r, SD.S.form);
    const strip = document.querySelector('[data-fx-wa-strip="' + (window.CSS && CSS.escape ? CSS.escape(r.id) : r.id) + '"]');
    if (strip) strip.outerHTML = stripHtml(r);
  }

  function tapped(a) {
    const d = a.dataset, kind = d.fxWa, id = d.fxWaId, r = SD.leadOf(id);
    if (!r || !KINDS[kind]) return;
    const again = Date.now() - (sentHere[id + "|" + kind] || 0) < 2 * 60000; // a double tap is noted once
    sentHere[id + "|" + kind] = Date.now();
    const f = SD.S.form;
    if (f && f.id === id) { // a call form is open for this lead: the note goes in with the save
      f.fxWa = [...new Set([...(f.fxWa || []), kind])];
      pending[id] = [...new Set([...(pending[id] || []), kind])];
      if (d.fxWaWhere === "strip") SD.toast("Noted. It goes into the remark when you save the call.");
    } else if (!again) {
      const note = noteLine(kind);
      SD.send("log", { id, tab: r.tab, outcome: "update", note }, "WhatsApp to " + r.name)
        .then((out) => SD.toast(out && out.practice ? "Practice mode: checked, nothing written to the CRM." : "Noted in the CRM: " + lcFirst(note) + "."))
        .catch(() => { /* shown in the red "did not go through" bar, with Try again */ });
    }
    setTimeout(() => redrawMine(r), 0); // after the link has opened
  }
  const lcFirst = (s) => s.charAt(0).toLowerCase() + s.slice(1);

  css();
  SD.on("form", (r, f) => `<div id="fx-wa-form">${formRow(r, f)}</div>`);
  SD.on("lead", (r) => stripHtml(r));
  SD.on("beforeSave", (r, f, args) => {
    const kinds = [...new Set([...((f && f.fxWa) || []), ...(pending[r.id] || [])])];
    if (kinds.length) args.note = addSentNote(args.note, kinds);
  });
  SD.on("afterSave", (r, args) => { if (pending[r.id] && /on WhatsApp/.test(args.note || "")) delete pending[r.id]; });

  document.addEventListener("click", (e) => { const a = e.target && e.target.closest && e.target.closest("a[data-fx-wa]"); if (a) tapped(a); });
  // "Next step" is a dropdown the app does not redraw the form for: redraw just this row
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t || !t.matches || !t.matches('[data-f="next"]') || !SD.S.form) return;
    SD.S.form.next = t.value;
    const r = SD.current();
    if (r) redrawMine(r);
  });
}
