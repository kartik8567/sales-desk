// Feature module: book a 1:1 demo from the lead panel (backend: src/domain/calendar.js; GET /api/leads/:id/demo-slots, POST /api/leads/:id/demo-bookings).
// Book a 1:1 demo -> free times (day tabs + time chips) -> confirm (lead's email) -> booked -> one-tap WhatsApp confirmation.
// The lead gets a calendar invite (.ics by email) only from the "Book and send invite" button here. In practice mode nothing is booked.

const SD = window.SD;
const esc = (s) => SD.esc(s);
const TZ = (globalThis.BRAND || {}).tzLabel || "local time"; // time-zone label shown next to slot times

/** one booking flow at a time, for one lead */
const st = { id: "", step: "idle", data: null, day: 0, t: 0, time: "", email: "", err: "", out: null, focus: "" };
const reset = (id) => Object.assign(st, { id: id || "", step: "idle", data: null, day: 0, t: 0, time: "", email: "", err: "", out: null, focus: "" });

function css() {
  if (document.getElementById("feat-demo-css")) return;
  const s = document.createElement("style");
  s.id = "feat-demo-css";
  s.textContent = `
.fx-demo-box { margin-top: 18px; padding: 14px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
.fx-demo-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.fx-demo-top h3 { margin: 0; }
.fx-demo-flag { font-size: 12px; font-weight: 600; color: #5b21b6; background: #f3e8ff; border-radius: 999px; padding: 2px 10px; }
.fx-demo-sub { margin: 6px 0 12px; font-size: 13px; color: var(--muted); }
.fx-demo-box .btn { min-height: 44px; }
.fx-demo-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
.fx-demo-note { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; font-size: 13px; background: var(--soft); color: var(--ink-2); }
.fx-demo-note.warn { background: var(--warn-soft); color: #5c3600; }
.fx-demo-note.info { background: #f3e8ff; color: #5b21b6; }
.fx-demo-days { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; scroll-snap-type: x proximity; -webkit-overflow-scrolling: touch; }
.fx-demo-day { flex: 0 0 auto; min-width: 84px; min-height: 52px; padding: 6px 10px; border: 1px solid #cfd5df; border-radius: 8px; background: #fff; font: inherit; cursor: pointer; text-align: center; scroll-snap-align: start; color: var(--ink); }
.fx-demo-day b { display: block; font-size: 13px; }
.fx-demo-day small { display: block; font-size: 11.5px; color: var(--muted); }
.fx-demo-day[aria-selected="true"] { background: var(--ink); border-color: var(--ink); color: #fff; }
.fx-demo-day[aria-selected="true"] small { color: #d0d5dd; }
.fx-demo-day.full:not([aria-selected="true"]) { opacity: .6; }
.fx-demo-times { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; margin-top: 12px; }
.fx-demo-time { min-height: 44px; border: 1px solid #cfd5df; border-radius: 8px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; color: var(--ink); }
.fx-demo-time:hover, .fx-demo-day:hover { border-color: var(--brand); }
.fx-demo-empty { margin-top: 12px; font-size: 13px; color: var(--muted); }
.fx-demo-sheet { padding: 12px; border-radius: 10px; background: var(--soft); }
.fx-demo-sheet p { margin: 0 0 8px; }
.fx-demo-when { font-size: 16px; font-weight: 700; }
.fx-demo-field { display: block; margin-top: 8px; }
.fx-demo-field span { display: block; font-size: 13px; font-weight: 600; margin-bottom: 4px; }
.fx-demo-field input { min-height: 44px; }
.fx-demo-err { margin-top: 8px; color: var(--bad); font-weight: 600; font-size: 13px; }
.fx-demo-err:empty { display: none; }
.fx-demo-done { padding: 12px; border-radius: 10px; background: var(--ok-soft); color: #0b5e47; }
.fx-demo-done.practice { background: var(--warn-soft); color: #5c3600; }
.fx-demo-done b { display: block; font-size: 15px; }
.fx-demo-done span { display: block; font-size: 13px; margin-top: 4px; }
.fx-demo-wait { font-size: 13px; color: var(--muted); }
.fx-demo-wait::before { content: ""; display: inline-block; width: 12px; height: 12px; margin-right: 8px; vertical-align: -1px; border: 2px solid var(--line); border-top-color: var(--brand); border-radius: 50%; animation: fx-demo-spin .8s linear infinite; }
@keyframes fx-demo-spin { to { transform: rotate(360deg); } }
@media (min-width: 900px) {
  .fx-demo-times { grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); }
  .fx-demo-box .btn { min-height: 40px; }
}
@media (max-width: 899px) {
  .fx-demo-row .btn { flex: 1 1 auto; }
}
@media (prefers-reduced-motion: reduce) {
  .fx-demo-wait::before { animation: none; }
  .fx-demo-days { scroll-behavior: auto; }
}`;
  document.head.appendChild(s);
}

const first = (name) => { const f = String(name || "").trim().split(/\s+/)[0] || ""; return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : "the lead"; };
const emailOf = (r) => String((r.info && r.info.email) || r.email || "").trim();
const okEmail = (s) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s);

function panel(r) {
  const id = r.id, mine = st.id === id;
  const head = (extra = "") => `<div class="fx-demo-top"><h3 id="fx-demo-h">1:1 demo</h3>${extra}</div>`;
  const wrap = (inner) => `<section class="fx-demo-box" aria-labelledby="fx-demo-h" data-fxd-box="${esc(id)}">${inner}</section>`;

  if (!mine || st.step === "idle") {
    return wrap(`${head(r.demo ? '<span class="fx-demo-flag">They asked for one</span>' : "")}
      <p class="fx-demo-sub">Pick a free 30-minute slot. ${esc(first(r.name))} gets a calendar invite with the meeting link.</p>
      <button type="button" class="btn btn-primary" data-fxd="open">Book a 1:1 demo</button>`);
  }
  if (st.step === "loading") return wrap(`${head()}<p class="fx-demo-wait" role="status">Finding free times…</p>`);
  if (st.step === "error") {
    return wrap(`${head()}<p class="fx-demo-err" role="alert">${esc(st.err)}</p>
      <div class="fx-demo-row"><button type="button" class="btn" data-fxd="open">Try again</button><button type="button" class="btn btn-ghost" data-fxd="close">Close</button></div>`);
  }

  const D = st.data || { days: [] };
  if (st.step === "pick") {
    const notes = [
      D.booked ? `<p class="fx-demo-note info">Already booked for <b>${esc(D.booked.label)}</b>. Pick a new time to move it.</p>` : "",
      !D.link ? `<p class="fx-demo-note warn">The demo meeting link is not set yet, so a booking cannot go through. Ask the manager to add it.</p>` : "",
      D.link && !D.live ? `<p class="fx-demo-note">Practice mode: you can try it. Nothing is booked and no invite is sent.</p>` : "",
    ].join("");
    if (!D.days.length) {
      return wrap(`${head()}${notes}<p class="fx-demo-empty">No demo times in the next few days. Check with the manager.</p>
        <div class="fx-demo-row"><button type="button" class="btn btn-ghost" data-fxd="close">Close</button></div>`);
    }
    const day = D.days[Math.min(st.day, D.days.length - 1)];
    const tabs = D.days.map((d, i) => `<button type="button" role="tab" id="fx-demo-tab-${i}" class="fx-demo-day${d.slots.length ? "" : " full"}" aria-selected="${i === st.day}" aria-controls="fx-demo-times" tabindex="${i === st.day ? 0 : -1}" data-fxd="day" data-i="${i}">
        <b>${esc(d.label)}</b><small>${d.slots.length ? d.slots.length + " free" : "Full"}</small></button>`).join("");
    const chips = day.slots.length
      ? `<div class="fx-demo-times" id="fx-demo-times" role="tabpanel" aria-labelledby="fx-demo-tab-${st.day}">${day.slots.map((s) => `<button type="button" class="fx-demo-time" data-fxd="slot" data-t="${s.t}" aria-label="${esc(day.label + ", " + s.label)}">${esc(s.label)}</button>`).join("")}</div>`
      : `<p class="fx-demo-empty" id="fx-demo-times" role="tabpanel" aria-labelledby="fx-demo-tab-${st.day}">No free time on ${esc(day.label)}. Try another day.</p>`;
    return wrap(`${head(`<span class="small muted">${esc(D.minutes || 30)} min · times in ${esc(TZ)}</span>`)}${notes}
      <div class="fx-demo-days" role="tablist" aria-label="Day of the demo">${tabs}</div>${chips}
      <div class="fx-demo-row"><button type="button" class="btn btn-ghost" data-fxd="close">Cancel</button></div>`);
  }

  if (st.step === "confirm" || st.step === "booking") {
    const known = emailOf(r), busy = st.step === "booking";
    const mail = known
      ? `<p class="small">The invite goes to <b>${esc(known)}</b>.</p>`
      : `<label class="fx-demo-field"><span>${esc(first(r.name))}'s email (the invite goes here)</span>
          <input type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false" data-fxd-email value="${esc(st.email)}" placeholder="name@example.com" required${busy ? " disabled" : ""}></label>`;
    return wrap(`${head()}<div class="fx-demo-sheet" role="group" aria-label="Confirm the demo">
        <p>1:1 demo with ${esc(first(r.name))}, ${esc(SD.courseOf(r.tab))}</p>
        <p class="fx-demo-when">${esc(st.time)} <span class="small muted">(${esc(TZ)}, ${esc(D.minutes || 30)} min)</span></p>
        ${D.booked ? `<p class="small">This moves the demo booked for ${esc(D.booked.label)}.</p>` : ""}
        ${mail}
        <p class="fx-demo-err" role="alert">${esc(st.err)}</p>
        <div class="fx-demo-row"><button type="button" class="btn btn-primary" data-fxd="book"${busy ? " disabled" : ""}>${busy ? "Booking…" : D.booked ? "Move the demo" : "Book and send invite"}</button>
          <button type="button" class="btn" data-fxd="back"${busy ? " disabled" : ""}>Change time</button></div></div>`);
  }

  // done
  const o = st.out || {};
  if (o.practice) {
    return wrap(`${head()}<div class="fx-demo-done practice" role="status" tabindex="-1" id="fx-demo-result"><b>Practice only: nothing was booked.</b>
        <span>${esc(o.why || "Practice mode: nothing was booked and no invite was sent.")}</span>
        <span>It would book ${esc(o.when)} and invite ${esc(o.email || "the lead")}.</span></div>
      <div class="fx-demo-row"><button type="button" class="btn" data-fxd="close">Close</button></div>`);
  }
  const wa = SD.digits(r.phone) && o.link ? SD.waLink(r, { text: waText(o) }) : "";
  return wrap(`${head()}<div class="fx-demo-done" role="status" tabindex="-1" id="fx-demo-result"><b>${o.moved ? "Demo moved" : "Demo booked"}: ${esc(o.when)} (${esc(TZ)})</b>
      <span>Calendar invite sent to ${esc(o.email || "the lead")}. Saved in the lead's notes.</span></div>
    <div class="fx-demo-row">${wa ? `<a class="btn btn-primary" href="${esc(wa)}" target="_blank" rel="noopener">Send WhatsApp confirmation</a>` : ""}
      <button type="button" class="btn" data-fxd="close">Done</button></div>`);
}

function waText(o) {
  return `Hi {name}, your *1:1 demo* for the *{course}* course is ${o.moved ? "moved to" : "booked for"}:\n\n` +
    `🗓 *${o.when}* (${TZ}), 30 minutes\n🔗 Join here at that time: ${o.link}\n\n` +
    `You will also get a calendar invite by email. See you there!\n– {rep}, ` + ((globalThis.BRAND || {}).shortName || "");
}

// ---------------------------------------------------------------- actions

async function loadSlots(r, keepMsg) {
  const id = r.id;
  Object.assign(st, { id, step: "loading", err: "" });
  SD.render();
  try {
    const data = await SD.api("x_demo_slots", { id });
    if (st.id !== id) return;
    const firstFree = Math.max(0, data.days.findIndex((d) => d.slots.length));
    Object.assign(st, { step: "pick", data, day: firstFree, focus: "#fx-demo-tab-" + firstFree });
    if (keepMsg) SD.toast(keepMsg, true);
  } catch (e) {
    if (st.id !== id) return;
    Object.assign(st, { step: "error", err: /unknown action/i.test(e.message || "") ? "Demo booking is not switched on yet. Ask the owner to set it up." : (e.message || "Could not load the free times.") });
  }
  SD.render();
}

async function book(r) {
  if (st.step !== "confirm") return; // one booking at a time (a double tap does nothing)
  const known = emailOf(r), email = known || st.email.trim();
  if (!email) { st.err = `Type ${first(r.name)}'s email: the calendar invite goes there.`; st.focus = "[data-fxd-email]"; return SD.render(); }
  if (!okEmail(email)) { st.err = "That email does not look right."; st.focus = "[data-fxd-email]"; return SD.render(); }
  const id = r.id;
  Object.assign(st, { step: "booking", err: "" });
  SD.render();
  try {
    const out = await SD.api("x_demo_book", { id, tab: r.tab, start: st.t, email: known ? "" : email });
    if (st.id !== id) return;
    Object.assign(st, { step: "done", out, focus: "#fx-demo-result" });
    if (out.practice) SD.toast("Practice mode: nothing was booked.");
    else {
      SD.toast((out.moved ? "1:1 demo moved to " : "1:1 demo booked for ") + out.when + ".");
      const l = SD.S.by && SD.S.by[id];
      if (l) { if (out.stage) l.stage = out.stage; if (out.email && !l.email) l.email = out.email; }
      if (SD.S.extra) delete SD.S.extra[id]; // the full history is read again with the new note
    }
  } catch (e) {
    if (st.id !== id) return;
    if (/no longer free|Pick a time from the list/i.test(e.message)) return loadSlots(r, e.message);
    Object.assign(st, { step: "confirm", err: e.message, focus: "[data-fxd=book]" });
  }
  SD.render();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-fxd]");
  if (!t) return;
  const r = SD.current();
  if (!r) return;
  const a = t.dataset.fxd;
  if (st.id !== r.id) reset(r.id);
  if (a === "open") return loadSlots(r);
  if (a === "close") { reset(r.id); st.focus = "[data-fxd=open]"; return SD.render(); }
  if (a === "day") { st.day = +t.dataset.i || 0; st.focus = "#fx-demo-tab-" + st.day; return SD.render(); }
  if (a === "slot") {
    st.t = +t.dataset.t; st.time = t.getAttribute("aria-label") || t.textContent.trim(); st.step = "confirm"; st.err = "";
    st.focus = emailOf(r) ? "[data-fxd=book]" : "[data-fxd-email]";
    return SD.render();
  }
  if (a === "back") { st.step = "pick"; st.err = ""; st.focus = "#fx-demo-tab-" + st.day; return SD.render(); }
  if (a === "book") return book(r);
});

document.addEventListener("input", (e) => { if (e.target.matches && e.target.matches("[data-fxd-email]")) st.email = e.target.value; });
document.addEventListener("keydown", (e) => {
  if (!e.target.matches) return;
  if (e.key === "Enter" && e.target.matches("[data-fxd-email]")) { e.preventDefault(); const r = SD.current(); if (r && r.id === st.id) book(r); return; }
  // arrow keys move between the day tabs
  if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && e.target.matches(".fx-demo-day") && st.data) {
    e.preventDefault();
    const n = st.data.days.length;
    st.day = (st.day + (e.key === "ArrowRight" ? 1 : n - 1)) % n; st.focus = "#fx-demo-tab-" + st.day;
    SD.render();
  }
});

SD.on("lead", (r) => { css(); return panel(r); });
SD.on("afterRender", () => {
  if (!st.focus) return;
  const sel = st.focus; st.focus = "";
  const el = document.querySelector(".fx-demo-box " + sel) || document.querySelector(sel);
  if (el) { el.focus({ preventScroll: false }); if (el.scrollIntoView) el.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
});
css();
