// Feature module: Reply Helper (#reply, #reply/<leadId>).
// The rep pastes what a lead wrote on WhatsApp and gets replies written the way a person would write them, to copy or open in WhatsApp.
// Built-in drafts (feat/replykit.js) show at once; when the AI is switched on, /api/assistant {mode:"reply"} writes them instead.
// Nothing is sent from here: the rep copies the text or opens WhatsApp themselves. "Log on lead" adds "Replied on WhatsApp (...)" to the lead.

import { compose, replyNote } from "./replykit.js";
import { waHref } from "./wa.js";

const SD = window.SD;
const esc = (s) => SD.esc(s);

const st = { id: "", msg: "", chat: "", lang: "auto", q: "", out: null, ai: null, why: "", busy: false, edited: false, logged: false, seq: 0, focus: "" };
const clearOut = () => Object.assign(st, { out: null, ai: null, why: "", busy: false, edited: false, logged: false });

const SAMPLES = ["What is the fee?", "Is EMI available?", "Is placement guaranteed?", "When does the batch start?", "Busy now, call me later", "Send details", "Fees zyada hai, discount milega?"];

function css() {
  if (document.getElementById("feat-reply-css")) return;
  const s = document.createElement("style");
  s.id = "feat-reply-css";
  s.textContent = `
.rp { max-width: 760px; }
.rp-sub { margin: 4px 0 0; color: var(--muted); font-size: 14.5px; line-height: 1.4; }
.rp-card { margin-top: 14px; padding: 14px; border-radius: 16px; background: var(--card); box-shadow: 0 1px 2px rgba(0,0,0,.04); }
.rp-card > label, .rp-lbl { display: block; margin: 0 0 8px; font-size: 13px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .03em; }
.rp textarea, .rp input[type=search] { width: 100%; box-sizing: border-box; padding: 11px 12px; border: 1px solid var(--line); border-radius: 12px; background: #fff; color: var(--ink); font: inherit; font-size: 16px; line-height: 1.45; resize: vertical; }
.rp textarea:focus, .rp input[type=search]:focus { outline: 2px solid var(--tint); outline-offset: -1px; border-color: transparent; }
.rp-who { display: flex; align-items: center; gap: 10px; }
.rp-who .rp-who-t { flex: 1; min-width: 0; }
.rp-who b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rp-who span { color: var(--muted); font-size: 13.5px; }
.rp-found { display: grid; gap: 6px; margin-top: 8px; }
.rp-found button { display: flex; justify-content: space-between; gap: 8px; width: 100%; min-height: 44px; padding: 8px 12px; border: 0; border-radius: 12px; background: var(--fill); color: var(--ink); font: inherit; text-align: left; cursor: pointer; }
.rp-found button span { color: var(--muted); font-size: 13px; white-space: nowrap; }
.rp-chips { display: flex; gap: 6px; overflow-x: auto; margin-top: 10px; padding-bottom: 2px; -webkit-overflow-scrolling: touch; scrollbar-width: none; } .rp-chips::-webkit-scrollbar { display: none; }
.rp-chips button { flex: 0 0 auto; min-height: 34px; padding: 0 12px; border: 1px solid var(--line); border-radius: 99px; background: #fff; color: var(--ink-2); font: inherit; font-size: 13.5px; cursor: pointer; }
.rp-more { margin-top: 10px; } .rp-more summary { cursor: pointer; color: var(--tint); font-weight: 600; font-size: 14.5px; min-height: 32px; display: flex; align-items: center; }
.rp-more textarea { margin-top: 8px; }
.rp-go { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
.rp-go .btn-primary { flex: 1 1 200px; }
.rp-go .seg { flex: 1 1 220px; }
.rp-mode { display: inline-flex; align-items: center; gap: 6px; margin-top: 18px; font-size: 13px; font-weight: 600; color: var(--muted); }
.rp-mode i { width: 8px; height: 8px; border-radius: 50%; background: #8e8e93; } .rp-mode.ai i { background: var(--ok); } .rp-mode.busy i { background: #ff9500; animation: rp-p 1s infinite alternate; }
@keyframes rp-p { to { opacity: .3; } }
.rp-tip { margin-top: 10px; padding: 10px 12px; border-radius: 12px; background: #fff7e6; color: #5c3600; font-size: 14px; line-height: 1.4; }
.rp-tip b { font-weight: 700; }
.rp-opt { animation: rp-in .32s cubic-bezier(.2,.8,.2,1) both; }
.rp-opt:nth-of-type(2) { animation-delay: .05s; } .rp-opt:nth-of-type(3) { animation-delay: .1s; }
@keyframes rp-in { from { opacity: 0; transform: translateY(8px); } }
.rp-opt textarea { background: #e9fbe5; border-color: #d3efcb; min-height: 120px; overflow: hidden; }
.rp-acts { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.rp-acts .btn { flex: 1 1 140px; }
.btn-wa { background: #25d366; color: #fff; } .btn-wa:hover { background: #1ebe5a; }
.rp-log { margin-top: 14px; }
.rp-log .btn { width: 100%; }
.rp-done { color: var(--ok); font-weight: 600; font-size: 14.5px; display: inline-flex; gap: 6px; align-items: center; }
.fx-rp-lead { margin-top: 14px; }
.fx-rp-lead .btn { width: 100%; }
@media (prefers-reduced-motion: reduce) { .rp-opt { animation: none; } }
`;
  document.head.appendChild(s);
}

const leadNow = () => (st.id ? SD.leadOf(st.id) : null);
const courseName = (r) => (r && r.tab ? SD.courseOf(r.tab) : "");

/** the lead for the AI: first name, course and what is known; never the phone or the email */
function aiLead(r) {
  if (!r) return {};
  return { firstName: String(r.name || "").split(/\s+/)[0], course: courseName(r), stage: r.stage, who: r.who, country: r.country, years: r.yrs,
    grade: r.grade, calls: r.calls, spoke: r.spoke, notes: (r.notes || []).slice(0, 3) };
}

function found() {
  const q = st.q.trim().toLowerCase(), d = q.replace(/\D/g, "");
  if (q.length < 2) return [];
  return (SD.S.L || []).filter((l) => String(l.name || "").toLowerCase().includes(q) || (d.length >= 4 && String(l.phone || "").replace(/\D/g, "").includes(d))).slice(0, 6);
}
const foundHtml = () => found().map((l) => `<button type="button" data-rp="pick" data-id="${esc(l.id)}"><b>${esc(l.name)}</b><span>${esc(courseName(l))}</span></button>`).join("")
  || (st.q.trim().length >= 2 ? '<p class="rp-sub">No lead with that name or number.</p>' : "");

function whoHtml() {
  const r = leadNow();
  if (r) {
    return `<div class="rp-who"><div class="rp-who-t"><b>${esc(r.name)}</b><span>${esc([courseName(r), r.stage, r.country].filter(Boolean).join(" · "))}</span></div>
      <a class="btn btn-sm btn-glass" href="#lead/${encodeURIComponent(r.id)}">Open</a><button type="button" class="btn btn-sm btn-ghost" data-rp="unpick">Change</button></div>`;
  }
  return `<input type="search" data-rp-q placeholder="Search a name or number (optional)" value="${esc(st.q)}" autocomplete="off" enterkeyhint="search">
    <div class="rp-found" id="rp-found">${foundHtml()}</div>`;
}

/** grow a reply box to fit its text, so nobody scrolls inside a box on a phone */
function fit(el) { el.style.height = "auto"; el.style.height = el.scrollHeight + 2 + "px"; }
const fitAll = () => document.querySelectorAll("[data-rp-opt]").forEach(fit);

function optionsHtml() {
  if (!st.out) return "";
  const r = leadNow(), ph = r && r.phone;
  const opts = st.ai ? st.ai.replies : st.out.replies;
  const tip = st.ai && st.ai.tip ? st.ai.tip : st.out.tip;
  const mode = st.busy ? `<span class="rp-mode busy"><i></i>Built-in drafts below. Asking the AI for a better one…</span>`
    : st.ai ? `<span class="rp-mode ai"><i></i>Written by the AI from the ${esc((globalThis.BRAND || {}).shortName || "")} knowledge base. Read it before you send.</span>`
    : `<span class="rp-mode"><i></i>Built-in drafts${st.why ? " (AI off: " + esc(st.why) + ")" : ""}</span>`;
  return `${mode}
    ${tip ? `<div class="rp-tip"><b>For you:</b> ${esc(tip)}</div>` : ""}
    ${opts.map((o, i) => `<div class="rp-card rp-opt"><span class="rp-lbl">${esc(o.label)}</span>
      <textarea data-rp-opt="${i}" rows="3" aria-label="${esc(o.label)}, edit before sending">${esc(o.text)}</textarea>
      <div class="rp-acts"><button type="button" class="btn btn-tint" data-rp="copy" data-i="${i}">${SD.icon("copy", 17)}Copy</button>
        ${ph ? `<a class="btn btn-wa" data-rp-wa="${i}" href="${esc(waHref(ph, o.text) || "#")}" target="_blank" rel="noopener">Open in WhatsApp</a>` : ""}</div></div>`).join("")}
    ${r ? `<div class="rp-log">${st.logged ? `<span class="rp-done">${SD.icon("check", 17)}Logged on ${esc(r.name)}</span>`
      : `<button type="button" class="btn btn-glass" data-rp="log">${SD.icon("check", 17)}Sent it? Log "${esc(replyNote(st.out.intents))}"</button>`}</div>` : ""}`;
}

// opened from a lead: remember where the rep came from, so there is a way back to that lead.
let from = { id: "", hash: "" };
document.addEventListener("click", (e) => {
  const a = e.target.closest && e.target.closest(".fx-rp-lead a");
  if (a) from = { id: decodeURIComponent((a.getAttribute("href") || "").split("/")[1] || ""), hash: location.hash || "" };
}, true);
function backHtml() {
  const l = st.id && SD.leadOf(st.id);
  if (!l || !l.id) return "";
  const href = from.id === st.id && /^#(calls|lead\/)/.test(from.hash) ? from.hash : "#lead/" + encodeURIComponent(st.id);
  return `<a class="back always rp-back" href="${esc(href)}">${SD.icon("back", 20)}<span>Back to ${esc(l.name)}</span></a>`;
}

function page() {
  css();
  return `<div class="rp">${backHtml()}
    <div class="page-head lt"><div><h1>Reply Helper</h1><p class="rp-sub">Paste what the lead wrote on WhatsApp. You get a reply written like a person, not a bot. Check it, copy it, send it.</p></div></div>
    <div class="rp-card"><label>Who wrote it</label>${whoHtml()}</div>
    <div class="rp-card"><label for="rp-msg">Their message</label>
      <textarea id="rp-msg" data-rp-msg rows="4" placeholder="Paste their WhatsApp message here">${esc(st.msg)}</textarea>
      <div class="rp-chips" aria-label="Try a common message">${SAMPLES.map((x) => `<button type="button" data-rp="sample">${esc(x)}</button>`).join("")}</div>
      <details class="rp-more"${st.chat ? " open" : ""}><summary>Add the earlier chat (optional)</summary>
        <textarea data-rp-chat rows="4" placeholder="Paste the last few messages, so the reply fits the conversation">${esc(st.chat)}</textarea></details>
      <div class="rp-go"><button type="button" class="btn btn-primary btn-lg" data-rp="draft">${SD.icon("reply", 19)}Draft reply</button>
        <div class="seg" role="group" aria-label="Language">${[["auto", "Auto"], ["en", "English"], ["hi", "Hinglish"]].map(([k, l]) => `<button type="button" class="seg-b${st.lang === k ? " on" : ""}" data-rp="lang" data-k="${k}" aria-pressed="${st.lang === k}">${l}</button>`).join("")}</div></div>
    </div>
    <div id="rp-out" aria-live="polite">${optionsHtml()}</div>
  </div>`;
}

const draw = () => { const o = document.getElementById("rp-out"); if (o) { o.innerHTML = optionsHtml(); fitAll(); } else SD.render(); };

async function draft() {
  const msg = st.msg.trim();
  if (!msg) { SD.toast("Paste the lead's message first."); st.focus = "#rp-msg"; return SD.render(); }
  const r = leadNow(), seq = ++st.seq;
  clearOut();
  st.out = compose(msg, r || {}, { lang: st.lang, rep: (SD.S.data && SD.S.data.meta && SD.S.data.meta.rep) || SD.S.name });
  st.busy = true;
  draw();
  const top = document.getElementById("rp-out");
  if (top && top.scrollIntoView) top.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  try {
    const res = await fetch("/api/assistant", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "reply", msg, chat: st.chat.trim(), lang: st.lang, lead: aiLead(r) }) });
    const out = await res.json().catch(() => ({}));
    if (seq !== st.seq) return;
    if (res.status === 401) st.why = "please log in again";
    else if (!res.ok) st.why = out.error || "the AI could not answer";
    else if (out.mode === "ai" && Array.isArray(out.replies) && out.replies.length) {
      if (st.edited) st.why = "you had started editing, so your draft was kept";
      else st.ai = { replies: out.replies.map((x) => ({ label: String(x.label || "Reply"), text: String(x.text || "") })).filter((x) => x.text), tip: out.tip || "" };
      if (st.ai && !st.ai.replies.length) st.ai = null;
    } else st.why = out.why || "the AI is not switched on yet";
  } catch { if (seq === st.seq) st.why = "no internet"; }
  if (seq !== st.seq) return;
  st.busy = false;
  draw();
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const t = document.createElement("textarea"); t.value = text; t.style.position = "fixed"; t.style.opacity = "0";
    document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } catch { /* nothing more to try */ } t.remove();
  }
  SD.toast("Copied. Paste it in WhatsApp.");
}

function optText(i) { const t = document.querySelector(`[data-rp-opt="${i}"]`); return t ? t.value : ""; }

document.addEventListener("click", (e) => {
  const t = e.target.closest && e.target.closest("[data-rp]");
  if (!t) return;
  const a = t.dataset.rp;
  if (a === "pick") { st.id = t.dataset.id; st.q = ""; clearOut(); st.focus = "#rp-msg"; history.replaceState(null, "", "#reply/" + encodeURIComponent(st.id)); return SD.render(); }
  if (a === "unpick") { st.id = ""; clearOut(); st.focus = "[data-rp-q]"; history.replaceState(null, "", "#reply"); return SD.render(); }
  if (a === "sample") { st.msg = t.textContent; const m = document.getElementById("rp-msg"); if (m) m.value = st.msg; return draft(); }
  if (a === "lang") { st.lang = t.dataset.k; document.querySelectorAll('[data-rp="lang"]').forEach((b) => { const on = b.dataset.k === st.lang; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); }); return st.out ? draft() : undefined; }
  if (a === "draft") return draft();
  if (a === "copy") return copy(optText(t.dataset.i));
  if (a === "log") {
    const r = leadNow();
    if (!r || !st.out) return;
    SD.send("log", { id: r.id, tab: r.tab, outcome: "update", note: replyNote(st.out.intents) }, "Reply to " + r.name);
    st.logged = true; draw();
  }
});

document.addEventListener("input", (e) => {
  const el = e.target;
  if (!el.matches) return;
  if (el.matches("[data-rp-msg]")) st.msg = el.value;
  else if (el.matches("[data-rp-chat]")) st.chat = el.value;
  else if (el.matches("[data-rp-q]")) { st.q = el.value; const f = document.getElementById("rp-found"); if (f) f.innerHTML = foundHtml(); }
  else if (el.matches("[data-rp-opt]")) {
    st.edited = true; fit(el);
    const r = leadNow(), w = document.querySelector(`[data-rp-wa="${el.dataset.rpOpt}"]`);
    if (w && r) w.href = waHref(r.phone, el.value) || "#";
  }
});

document.addEventListener("keydown", (e) => {
  // Ctrl/Cmd + Enter in the message box drafts the reply
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.matches && e.target.matches("[data-rp-msg],[data-rp-chat]")) { e.preventDefault(); draft(); }
});

SD.on("page", (view) => {
  if (view !== "reply") return "";
  const arg = (SD.S.route && SD.S.route.arg) || "";
  if (arg && arg !== st.id && SD.leadOf(arg) && SD.leadOf(arg).id) { st.id = arg; st.msg = ""; st.chat = ""; clearOut(); st.focus = "#rp-msg"; }
  return page();
});

// on every lead: one tap to the Reply Helper with this lead already picked
SD.on("lead", (r) => { css(); return r && r.id ? `<div class="fx-rp-lead"><a class="btn btn-tint" href="#reply/${encodeURIComponent(r.id)}">${SD.icon("reply", 18)}Lead messaged you? Draft a reply</a></div>` : ""; });

SD.on("afterRender", (view) => {
  if (view !== "reply" && !(SD.S.route && SD.S.route.view === "reply")) return;
  fitAll();
  if (!st.focus) return;
  const el = document.querySelector(st.focus); st.focus = "";
  if (el && !matchMedia("(pointer: coarse)").matches) el.focus();
});
css();
