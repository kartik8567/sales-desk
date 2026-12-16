// Call recordings that attach themselves (11 Dec 2026).
// The phone uploads each call recording to storage (S3); the worker's matcher links it to the lead and adds the link
// to the CRM's "Call Recording" column (it then shows under "Call recordings" on the lead page, as before).
// This module adds one small panel on Home: how many were attached today, and the ones it could not match,
// each with a box to type the Lead ID. Backend: src/domain/recordings.js (GET /api/recordings, POST /api/recordings/match).
const SD = window.SD;
let data = null, at = 0, busy = false;

async function load(force) {
  if (busy || (!force && Date.now() - at < 5 * 60000)) return;
  busy = true;
  try { data = await SD.api("x_recordings", {}); }
  catch (e) { data = { error: e.message }; }
  finally { at = Date.now(); busy = false; if (SD.S.route && SD.S.route.view === "home") SD.render(); }
}

const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : Math.round(m / 60) + " h ago"; };

SD.on("home", () => {
  load();
  if (!data || data.error || !data.configured) return "";
  const esc = SD.esc, t = data.today || {}, un = data.unmatched || [];
  const stale = data.lastRun && Date.now() - data.lastRun > 40 * 60000;
  if (!un.length && !t.matched && SD.S.role !== "manager") return "";
  const item = (r) => `<li class="line"><div class="line-main"><b>${esc(r.contact || r.num || "Unknown caller")}</b>
      <div class="sub">${r.callAt ? esc(SD.fmtDay(r.callAt) + ", " + SD.fmtTime(r.callAt)) + (r.timeFrom === "created" ? " (upload time)" : "") + " · " : ""}${esc(r.detail)}</div></div>
      ${r.link ? `<a class="btn btn-sm" href="${esc(r.link)}" target="_blank" rel="noopener noreferrer">Listen</a>` : ""}
      <input type="text" class="rec-fix-id" data-recfix-in="${esc(r.fileId)}" placeholder="Lead ID" aria-label="Lead ID for this recording" size="7" maxlength="9">
      <button type="button" class="btn btn-sm" data-recfix="${esc(r.fileId)}">Attach</button></li>`;
  return `<section class="rec-auto"><div class="sec-head"><h2>Call recordings</h2><span class="muted small">${data.lastRun ? "checked " + esc(ago(data.lastRun)) : "not run yet"}</span></div>
    <p class="small">${t.matched || 0} attached to leads today${un.length ? `, <b>${un.length}</b> waiting for a Lead ID` : ""}.${stale ? ' <span class="late">The matcher has not run for 40 minutes.</span>' : ""}</p>
    ${un.length ? `<ul class="notes">${un.slice(0, 8).map(item).join("")}</ul><p class="small muted">Type the Lead ID (from the lead page) and tap Attach. It is added to the lead within 10 minutes.</p>` : ""}</section>`;
});

document.addEventListener("click", async (e) => {
  const b = e.target.closest && e.target.closest("[data-recfix]");
  if (!b) return;
  const file = b.dataset.recfix, inp = document.querySelector(`[data-recfix-in="${CSS.escape(file)}"]`);
  const lead = (inp ? inp.value : "").trim().toUpperCase();
  if (!/^L\d{1,7}$/.test(lead)) { SD.toast("Type the Lead ID, like L1234.", true); if (inp) inp.focus(); return; }
  b.disabled = true; b.textContent = "Saving…";
  try {
    const out = await SD.api("x_recfix", { file, lead });
    SD.toast(out.practice ? "Practice mode: checked, nothing saved." : "Saved. It is added to " + lead + " within 10 minutes.");
    load(true);
  } catch (err) { SD.toast(err.message, true); b.disabled = false; b.textContent = "Attach"; }
});
