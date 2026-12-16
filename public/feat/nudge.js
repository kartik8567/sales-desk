// Auto-nudges (worker job "nudges", src/domain/nudge.js): leads with 3 calls and no answer get 3 automatic messages and leave the call list;
// anyone who answers comes back to the top as HOT. This module shows it:
//   Home: "Auto-nudges: N parked · M came back" (tap for the list)
//   Lead: "Parked for automatic nudges on <date> (3 calls, no answer). Step 2 of 3 sent."
const SD = window.SD;
const N = { at: 0, data: null, loading: false, open: false, error: "" };

function ensure() {
  const S = SD.S;
  if (!S.data || N.loading || N.at === S.data.at) return;
  N.loading = true;
  SD.api("x_nudge")
    .then((d) => { N.data = d; N.error = ""; })
    .catch((e) => { const m = e.message || ""; N.error = /unknown action/i.test(m) ? "" : (m || "Could not load auto-nudges."); })
    .finally(() => { N.at = SD.S.data ? SD.S.data.at : 0; N.loading = false; SD.render(); });
}

const css = `
.fx-nudge{border:1px solid var(--line);border-radius:12px;background:#fff;margin:0 0 14px;overflow:hidden}
.fx-nudge-head{display:flex;align-items:center;gap:8px;width:100%;padding:10px 12px;border:0;background:none;font:inherit;color:var(--ink);text-align:left;cursor:pointer;min-height:44px}
.fx-nudge-head b{font-weight:700}.fx-nudge-head .fx-nudge-hot{color:var(--brand);font-weight:700}
.fx-nudge-head .fx-nudge-car{margin-left:auto;color:var(--muted);transition:transform .2s}.fx-nudge.open .fx-nudge-car{transform:rotate(180deg)}
.fx-nudge-off{font-size:12px;color:var(--muted);padding:0 12px 10px}
.fx-nudge-list{border-top:1px solid var(--line)}
.fx-nudge-h{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);padding:10px 12px 4px}
.fx-nudge-item{display:block;padding:8px 12px;border-top:1px solid var(--soft);cursor:pointer;min-height:44px}
.fx-nudge-item:hover,.fx-nudge-item:focus{background:var(--soft);outline:none}
.fx-nudge-item .fx-nudge-sub{font-size:12px;color:var(--muted)}
.fx-nudge-item.hot b{color:var(--brand)}
.fx-nudge-lead{border-radius:10px;padding:10px 12px;margin:10px 0;background:var(--soft);color:var(--ink);font-size:14px;line-height:1.45}
.fx-nudge-lead.hot{background:#fdecec;border:1px solid var(--brand)}
.fx-nudge-lead .fx-nudge-sub{display:block;font-size:12px;color:var(--muted);margin-top:2px}
@media (min-width:900px){.fx-nudge-item{min-height:0}}
`;
if (!document.getElementById("feat-nudge-css")) {
  const st = document.createElement("style");
  st.id = "feat-nudge-css"; st.textContent = css; document.head.appendChild(st);
}

const courseOf = (tab) => { try { return SD.courseOf(tab) || tab || ""; } catch { return tab || ""; } };
const stepText = (p, steps) => {
  if (p.pending) return "Parks at the next hourly run; the first message goes out between 10 AM and 8 PM.";
  if (!p.step) return "First message goes out between 10 AM and 8 PM.";
  return `Step ${p.step} of ${steps} sent${p.done ? " (series finished)" : ""}.`;
};

SD.on("home", () => {
  ensure();
  const d = N.data;
  if (!d) return N.error ? `<section class="fx-nudge"><div class="fx-nudge-off">Auto-nudges: ${SD.esc(N.error)}</div></section>` : "";
  const parked = d.parked || [], back = d.back || [];
  if (!parked.length && !back.length && !d.on) return "";
  const esc = SD.esc;
  const head = d.on
    ? `Auto-nudges: <b>${parked.length}</b> parked · <span class="${back.length ? "fx-nudge-hot" : ""}">${back.length} came back</span>`
    : `Auto-nudges are off: <b>${parked.length}</b> would be parked`;
  const item = (x, hot, sub) => `<div class="fx-nudge-item${hot ? " hot" : ""}" data-lead="${esc(x.id)}" tabindex="0" role="link"><b>${esc(x.name || x.id)}</b>
    <div class="fx-nudge-sub">${esc(courseOf(x.tab))}${sub ? " · " + esc(sub) : ""}</div></div>`;
  const list = !N.open ? "" : `<div class="fx-nudge-list">
    ${back.length ? `<div class="fx-nudge-h">Came back: call now</div>${back.map((b) => item(b, true, b.why)).join("")}` : ""}
    ${parked.length ? `<div class="fx-nudge-h">${d.on ? "Parked (3 calls, no answer)" : "Would be parked"}</div>${parked.slice(0, 60).map((p) =>
      item(p, false, `${p.calls} calls · ${p.pending ? "parks next run" : p.step ? `step ${p.step} of ${d.steps} sent` : "parked " + SD.fmtDay(p.at)}`)).join("")}` : ""}
    ${!back.length && !parked.length ? '<div class="fx-nudge-off">Nobody is parked right now.</div>' : ""}</div>`;
  return `<section class="fx-nudge${N.open ? " open" : ""}"><button type="button" class="fx-nudge-head" data-fx-nudge-toggle aria-expanded="${N.open}">${head}<span class="fx-nudge-car" aria-hidden="true">▾</span></button>
    ${d.on ? "" : '<div class="fx-nudge-off">The owner switches them on; until then these leads stay on your call list.</div>'}${list}</section>`;
});

SD.on("lead", (r) => {
  ensure();
  const d = N.data;
  if (!d || !r) return "";
  const esc = SD.esc;
  const b = (d.back || []).find((x) => x.id === r.id);
  if (b) return `<div class="fx-nudge-lead hot"><b>Came back after the automatic nudges:</b> ${esc(b.why || "")}. Call now.</div>`;
  const p = (d.parked || []).find((x) => x.id === r.id);
  if (!p) return "";
  if (!d.on) return `<div class="fx-nudge-lead">Would be parked for automatic nudges (${p.calls} calls, no answer). Auto-nudges are switched off, so keep calling.</div>`;
  return `<div class="fx-nudge-lead">Parked for automatic nudges on ${esc(SD.fmtDay(p.at))} (${p.calls} calls, no answer). ${esc(stepText(p, d.steps || 3))}
    <span class="fx-nudge-sub">If they reply or come back to the website, they return to the top of your list.</span></div>`;
});

document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-fx-nudge-toggle]");
  if (!t) return;
  N.open = !N.open;
  SD.render();
});
