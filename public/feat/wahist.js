// Feature module "wahist" (16 Dec 2026): the WhatsApp messages this lead was sent AUTOMATICALLY, on the lead
// (call list pane and lead page): webinar reminders and invites, the follow-up journey (payment link, syllabus, …)
// and the call follow-up WhatsApp, each with Read / Delivered / Not delivered, newest first, plus anything scheduled.
// So she knows what they already got before she calls. Read-only. Backend: src/domain/campaigns.js, GET /api/leads/:id/whatsapp.
// Loads on its own after the lead opens (the lead itself is never slower) and fills only its own box, so a form being
// typed is never redrawn.
const SD = window.SD;
const cache = {}, busy = {}, open = {};
const TTL = 5 * 60000, SHOW = 3;

function css() {
  if (document.getElementById("feat-wahist-css")) return;
  const s = document.createElement("style");
  s.id = "feat-wahist-css";
  s.textContent = `
.fx-wah { margin-top: 18px; }
.fx-wah h3 { display: flex; align-items: baseline; gap: 8px; }
.fx-wah h3 .muted { font-weight: 400; text-transform: none; letter-spacing: 0; }
.fx-wah ul { list-style: none; margin: 8px 0 0; padding: 0; }
.fx-wah li { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; border-top: 1px solid var(--line); }
.fx-wah li:first-child { border-top: 0; }
.fx-wah-main { flex: 1; min-width: 0; }
.fx-wah-main b { display: block; font-weight: 600; }
.fx-wah-sub { font-size: 13px; color: var(--muted); }
.fx-wah-st { flex: none; font-size: 12px; font-weight: 600; border-radius: 999px; padding: 2px 10px; white-space: nowrap; background: var(--soft); color: var(--ink-2); }
.fx-wah-st.read { background: #e3f0fd; color: #0a5cb3; }
.fx-wah-st.delivered { background: #e8f6ec; color: #17713a; }
.fx-wah-st.failed { background: #fdecec; color: #b42318; }
.fx-wah-st.scheduled { background: #fff4e0; color: #8a5300; }
.fx-wah-more { margin-top: 4px; background: none; border: 0; padding: 6px 0; font: inherit; font-size: 13px; font-weight: 600; color: var(--tint); cursor: pointer; }
`;
  document.head.appendChild(s);
}

// Meta's failure codes in plain words (the log keeps the code; the page shows what it means for the call)
const WHY = [[/131049/, 'Meta held it back: too many marketing messages to this person'], [/131026/, 'Could not reach this number on WhatsApp'],
  [/131050/, 'They stopped marketing messages from us'], [/131047/, 'Their 24-hour reply window had closed'], [/131042|payment|billing/i, 'Our WhatsApp account had a billing block'],
  [/130472/, 'Meta held it back (test group)'], [/131051|131052|131053/, 'WhatsApp could not deliver it']];
const why = (s) => { const w = WHY.find(([re]) => re.test(s)); return w ? w[1] : s; };
const LABEL = { read: "Read", delivered: "Delivered", sent: "Sent", failed: "Not delivered", scheduled: "Scheduled" };

async function load(r) {
  const id = r.id;
  if (busy[id] || (cache[id] && Date.now() - cache[id].at < TTL)) return;
  busy[id] = true;
  try { const d = await SD.api("x_wahist", { id, phone: r.phone || "" }); cache[id] = { at: Date.now(), items: (d && d.items) || [] }; }
  catch (e) { cache[id] = { at: Date.now() - TTL + 60000, error: e.message }; } // try again in a minute
  finally { busy[id] = false; fill(id); }
}

function itemHtml(x) {
  const esc = SD.esc, when = x.t ? SD.fmtDay(x.t) + ", " + SD.fmtTime(x.t) : "";
  const sub = [x.status === "scheduled" && when ? "Goes out " + when : when, x.from, x.status === "failed" && x.why ? why(x.why) : ""].filter(Boolean).join(" · ");
  return `<li><div class="fx-wah-main"><b>${esc(x.what)}</b><div class="fx-wah-sub">${esc(sub)}</div></div><span class="fx-wah-st ${esc(x.status)}">${esc(LABEL[x.status] || x.status)}</span></li>`;
}

/** the inside of the box; "" = show no box at all */
function body(id, page) {
  const c = cache[id];
  if (!c) return page ? `<h3>WhatsApp sent automatically</h3><p class="small muted">Checking…</p>` : "";
  if (c.error) return page ? `<h3>WhatsApp sent automatically</h3><p class="small muted">Could not check right now.</p>` : "";
  const items = c.items;
  if (!items.length) return page ? `<h3>WhatsApp sent automatically</h3><p class="small muted">None to this number yet.</p>` : "";
  const shown = open[id] ? items : items.slice(0, SHOW);
  return `<h3>WhatsApp sent automatically <span class="muted small">${items.length}</span></h3><ul>${shown.map(itemHtml).join("")}</ul>`
    + (items.length > SHOW ? `<button type="button" class="fx-wah-more" data-wah-all="${SD.esc(id)}">${open[id] ? "Show fewer" : "Show all " + items.length}</button>` : "");
}

function fill(id) {
  document.querySelectorAll(".fx-wah").forEach((el) => {
    if (el.dataset.wah !== id) return;
    const h = body(id, el.dataset.page === "1");
    el.innerHTML = h; el.hidden = !h;
  });
}

SD.on("lead", (r, mode) => {
  if (!r || !r.id) return "";
  css(); load(r);
  const page = mode === "page" || (SD.S.route && SD.S.route.view === "lead");
  const h = body(r.id, page);
  return `<div class="fx-wah" data-wah="${SD.esc(r.id)}" data-page="${page ? 1 : 0}"${h ? "" : " hidden"}>${h}</div>`;
});

document.addEventListener("click", (e) => {
  const b = e.target.closest && e.target.closest("[data-wah-all]");
  if (!b) return;
  const id = b.dataset.wahAll;
  open[id] = !open[id];
  fill(id);
});
