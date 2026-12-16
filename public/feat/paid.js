// Feature module "paid": people who paid online leave the call list (the backend does that in the snapshot, src/domain/paid.js).
// Here: a Home panel "Paid in the last 7 days" (people not in the CRM yet are flagged, with a button to add them),
// and a green "Paid on ... do not call" panel on a lead who paid, with the onboarding WhatsApp one tap away.
const SD = window.SD;
let got = null, gotAt = 0, busy = false, failed = false, seen = null, showAll = false;

const css = `
.fx-paid-home { margin: 0 0 18px; padding: 14px 16px; border: 1px solid var(--line); border-radius: 10px; background: #fff; }
.fx-paid-home h2 { display: flex; align-items: center; gap: 8px; }
.fx-paid-n { min-width: 26px; padding: 1px 8px; border-radius: 99px; background: var(--ok-soft, #e3f6ef); color: #0b5e47; font-size: 13px; text-align: center; }
.fx-paid-list { list-style: none; margin: 10px 0 0; padding: 0; }
.fx-paid-list li { display: flex; align-items: center; gap: 10px; min-height: 44px; padding: 6px 0; border-top: 1px solid var(--line); }
.fx-paid-list li:first-child { border-top: 0; }
.fx-paid-who { flex: 1; min-width: 0; }
.fx-paid-who b, .fx-paid-who button { font-weight: 600; }
.fx-paid-who .fx-paid-sub { display: block; color: var(--muted); font-size: 12.5px; }
.fx-paid-name { padding: 0; border: 0; background: none; color: var(--ink); font: inherit; text-align: left; cursor: pointer; text-decoration: underline; text-underline-offset: 3px; min-height: 40px; }
.fx-paid-new { display: inline-block; margin-left: 6px; padding: 1px 8px; border-radius: 6px; background: var(--warn-soft, #fff4dd); color: var(--warn, #925400); font-size: 12px; font-weight: 600; }
.fx-paid-amt { white-space: nowrap; font-weight: 600; color: #0b5e47; }
.fx-paid-home .fx-paid-more { margin-top: 6px; min-height: 40px; padding: 0; border: 0; background: none; color: var(--brand); font: inherit; font-weight: 600; cursor: pointer; }
.fx-paid-lead { margin-top: 14px; padding: 12px 14px; border-radius: 8px; background: var(--ok-soft, #e3f6ef); color: #0b5e47; border: 1px solid #b7e4d3; }
.fx-paid-lead b { display: block; font-size: 15px; }
.fx-paid-lead span { display: block; font-size: 13px; margin-top: 2px; }
.fx-paid-lead .btn { margin-top: 10px; min-height: 44px; }
@media (max-width: 900px) { .fx-paid-list li { flex-wrap: wrap; } .fx-paid-list li .btn { width: 100%; } .fx-paid-lead .btn { width: 100%; } }
@media (prefers-reduced-motion: no-preference) { .fx-paid-lead { animation: fx-paid-in .25s ease-out; } @keyframes fx-paid-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } } }
`;
if (!document.getElementById("feat-paid-css")) { const st = document.createElement("style"); st.id = "feat-paid-css"; st.textContent = css; document.head.appendChild(st); }

// the welcome message: no price, no link, nothing promised that the team has not already agreed
const WELCOME = "Hi {name}, welcome to *" + ((globalThis.BRAND || {}).shortName || "us") + "* 🎉 Thank you for enrolling in *{course}*. I'm {rep}, and I'll help you get started.\n\n"
  + "Our team will share your joining details and class schedule with you shortly. If you have any question before your first class, just reply here.";

const when = (ms) => SD.fmtDay(ms) + ", " + SD.fmtTime(ms);
/** [paid at ms, amount, course] for a lead: the snapshot's map (if the backend passes it on) or the x_paid answer */
function paidOf(id) {
  const d = SD.S.data;
  return (d && d.paid && d.paid[id]) || (got && got.map && got.map[id]) || null;
}

function load(force) {
  if (busy || (!force && (got || failed) && Date.now() - gotAt < 5 * 60000)) return;
  busy = true;
  SD.api("x_paid").then((d) => { got = d; failed = false; seen = null; }, () => { failed = true; })
    .finally(() => { busy = false; gotAt = Date.now(); const S = SD.S; if (S.data && !S.form && !S.edit && !S.det && !S.add && !S.count) SD.render(); });
}

/** a payment newer than the 10-minute list: take the lead off the list now, not at the next rebuild */
function apply() {
  const S = SD.S;
  if (!S.data || !got || !got.map) return false;
  let changed = false;
  Object.keys(got.map).forEach((id) => {
    const l = S.by[id];
    if (l && !/^bought$/i.test(l.stage)) { l.stage = "Bought"; l.inQ = false; changed = true; }
    if (S.qBy[id]) { delete S.qBy[id]; changed = true; }
  });
  const n = S.data.q.length;
  S.data.q = S.data.q.filter((r) => !got.map[r.id]);
  return changed || n !== S.data.q.length;
}

function panelHtml(r) {
  const p = paidOf(r.id);
  if (!p) return "";
  const esc = SD.esc, crmStage = r.stage && !/^bought$/i.test(r.stage);
  const wa = SD.digits(r.phone) ? `<a class="btn btn-call" href="${esc(SD.waLink(r, { text: WELCOME }))}" target="_blank" rel="noopener">Send the onboarding message</a>` : "";
  return `<div class="fx-paid-lead" role="status"><b>Paid on ${esc(when(p[0]))} — do not call; send the onboarding message.</b>
    <span>${esc([p[2] || SD.courseOf(r.tab), p[1]].filter(Boolean).join(" · "))}, paid online.</span>
    ${crmStage ? `<span>The CRM still says “${esc(r.stage)}”. It changes to Bought by itself once automatic updates are switched on.</span>` : ""}${wa}</div>`;
}

function homeHtml() {
  load();
  const esc = SD.esc;
  if (!got) return failed ? "" : '<section class="fx-paid-home"><h2>Paid in the last 7 days</h2><p class="muted small">Checking payments…</p></section>';
  const list = got.list || [], cap = showAll ? list.length : 5, canAdd = !!(SD.S.data.meta && SD.S.data.meta.canAdd);
  const rows = list.slice(0, cap).map((p, i) => `<li><div class="fx-paid-who">
      ${p.matched ? `<button type="button" class="fx-paid-name" data-lead="${esc(p.id)}">${esc(p.name)}</button>` : `<b>${esc(p.name)}</b><span class="fx-paid-new">not in the CRM yet</span>`}
      <span class="fx-paid-sub">${esc([p.course, when(p.at)].filter(Boolean).join(" · "))}</span></div>
      <span class="fx-paid-amt">${esc(p.amt || "")}</span>
      ${!p.matched && canAdd ? `<button type="button" class="btn btn-sm" data-fx-paid-add="${i}">Add to the CRM</button>` : ""}</li>`).join("");
  const un = got.unmatched || 0;
  return `<section class="fx-paid-home" aria-label="Paid in the last 7 days"><h2>Paid in the last 7 days <span class="fx-paid-n">${list.length}</span></h2>
    ${list.length ? `<p class="muted small">They are off your call list. Send each one the onboarding message; do not call to sell.${un ? ` ${un} ${un === 1 ? "is" : "are"} not in the CRM yet: add them so the CRM knows they bought.` : ""}</p>
      <ul class="fx-paid-list">${rows}</ul>${list.length > cap ? `<button type="button" class="fx-paid-more" data-fx-paid-all>Show all ${list.length}</button>` : ""}`
    : '<p class="muted small">No online payments in the last 7 days.</p>'}</section>`;
}

/** prefill the app's "Add a lead" form with what the checkout knows */
function addLead(p) {
  const S = SD.S, m = S.data.meta || {}, courses = m.addCourses || [];
  let ph = String(p.phone || "").trim(), dg = SD.digits(ph);
  const PFX = (globalThis.BRAND || {}).phonePrefix || "+91";
  if (!/^\+/.test(ph)) ph = dg.length === 10 ? PFX + " " + dg : dg ? "+" + dg : PFX + " ";
  const c = String(p.course || "").toLowerCase();
  const course = courses.find((x) => c && (c.includes(x.toLowerCase()) || x.toLowerCase().includes(c))) || "";
  S.add = { name: p.name === "(no name)" ? "" : p.name, phone: ph, email: p.email || "", course, city: "", country: ph.startsWith(PFX) ? (globalThis.BRAND || {}).country || "" : "",
    note: ("Paid online " + SD.fmtDay(p.at) + ": " + [p.course, p.amt].filter(Boolean).join(" ")).slice(0, 480), error: "", busy: false, result: null };
  SD.render();
}

document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-fx-paid-add],[data-fx-paid-all]");
  if (!t) return;
  if (t.dataset.fxPaidAll !== undefined) { showAll = true; return SD.render(); }
  const p = got && got.list && got.list[+t.dataset.fxPaidAdd];
  if (p) addLead(p);
});

SD.on("home", homeHtml);
SD.on("lead", (r) => panelHtml(r));
SD.on("afterRender", (view) => {
  const S = SD.S;
  if (!S.data) return;
  if (S.data !== seen && got) { seen = S.data; if (apply()) return SD.render(); }
  if (view !== "home") load(); // keep the paid map fresh on other pages too
  // the desk skips the "lead" hook on closed leads (Stage = Bought): add the green panel under "Before you call" here
  if (view !== "lead" && view !== "calls") return;
  const r = SD.current();
  if (!r || !paidOf(r.id) || document.querySelector(".fx-paid-lead")) return;
  const brief = document.querySelector("#main .brief");
  if (brief) brief.insertAdjacentHTML("afterend", panelHtml(r));
});
