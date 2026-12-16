// Speak the remark instead of typing it: a mic button under every Remark box in the call form (all outcomes, "Add a note" too).
// Uses the browser's own speech-to-text (SpeechRecognition, Chrome on Android). Where there is none (WhatsApp's in-app browser, Firefox)
// a one-line hint points to the mic on the phone keyboard instead.
// Two language buttons side by side, English | हिंदी (Hindi also copes with Hindi-English mixed talk); the choice is remembered on this phone. Tap again to stop; it stops by itself after 8 s of silence.
// The words go into the Remark box and S.form.note, and an "input" event keeps the app's own handler (quick-remark ticks) in step.

export const LANGS = [["en-IN", "English"], ["hi-IN", "Hindi"]];
export const SILENCE_MS = 8000;
const KEY_LANG = "sd_fx_voice_lang", KEY_SEEN = "sd_fx_voice_seen";

/** the language after a tap on the switch */
export const nextLang = (lang) => (lang === "hi-IN" ? "en-IN" : "hi-IN");
export const langName = (lang) => (LANGS.find((l) => l[0] === lang) || LANGS[0])[1];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** the remark with the spoken words added: ", " after a phrase, a space after a full stop (then a capital), nothing before the first words */
export function joinText(cur, add) {
  const a = String(cur ?? "").replace(/\s+$/, ""), b = String(add ?? "").trim().replace(/\s{2,}/g, " ");
  if (!b) return String(cur ?? "");
  if (!a) return cap(b);
  if (/[.!?।]$/.test(a)) return a + " " + cap(b);
  if (/[,;:]$/.test(a)) return a + " " + b;
  return a + ", " + b;
}

/** Chrome on Android sometimes repeats everything said so far in each new result: keep only the words not yet added */
export function freshPart(said, t) {
  const p = String(said || "").trim(), x = String(t || "").trim();
  if (!p) return x;
  if (x.toLowerCase() === p.toLowerCase()) return "";
  return x.toLowerCase().startsWith(p.toLowerCase() + " ") ? x.slice(p.length).trim() : x;
}

/** one recognition event: results = [{ final, text }], from = event.resultIndex, st = { said, done:Set } for this session.
 *  Returns the new final pieces to add (st is updated) and the grey "still listening" text. */
export function takeResults(st, results, from = 0) {
  const parts = [];
  let interim = "";
  for (let i = from; i < results.length; i++) {
    const r = results[i];
    if (r.final) {
      if (st.done.has(i)) continue;
      st.done.add(i);
      const part = freshPart(st.said, r.text);
      if (part) { parts.push(part); st.said = (st.said + " " + part).trim(); }
    } else interim += (interim ? " " : "") + String(r.text || "").trim();
  }
  return { parts, interim: freshPart(st.said, interim) };
}

/** plain words for the browser's error codes ("" = say nothing) */
export function errorText(code, lang) {
  if (code === "not-allowed" || code === "service-not-allowed") return "Microphone blocked — allow it in Chrome settings";
  if (code === "no-speech") return "No speech heard";
  if (code === "audio-capture") return "No microphone found on this phone";
  if (code === "network") return "Voice typing needs the internet";
  if (code === "language-not-supported") return langName(lang) + " voice typing is not available on this phone";
  if (code === "aborted" || !code) return "";
  return "Voice typing stopped. Tap the mic to try again";
}

// ---------------------------------------------------------------- browser part

const MIC = "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M8 21h8";
const CSS = `
.fx-voice-wrap { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.fx-voice-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fx-voice-mic { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 44px; padding: 0 20px; border: 1.5px solid var(--brand); border-radius: 999px; background: #fff; color: var(--brand); font: inherit; font-weight: 700; font-size: 14.5px; cursor: pointer; }
.fx-voice-mic:hover { background: #fdeced; }
.fx-voice-mic.on { background: var(--brand); color: #fff; }
.fx-voice-mic.on .fx-voice-dot { background: #fff; }
.fx-voice-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--brand); flex: none; }
.fx-voice-seg { display: inline-flex; border: 1px solid #cfd5df; border-radius: 999px; overflow: hidden; background: #fff; }
.fx-voice-lang { min-height: 44px; padding: 0 16px; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.fx-voice-lang + .fx-voice-lang { border-left: 1px solid #cfd5df; }
.fx-voice-lang[aria-pressed="true"] { background: var(--ink); color: #fff; font-weight: 700; }
.fx-voice-live-wrap { display: block; min-height: 18px; }
.fx-voice-msg { font-size: 13px; color: var(--muted); }
.fx-voice-msg.live { font-style: italic; }
.fx-voice-msg.err { color: var(--bad, #c4321f); font-weight: 600; font-style: normal; }
.fx-voice-note { font-size: 12px; color: var(--muted); }
@media (prefers-reduced-motion: no-preference) {
  .fx-voice-mic.on .fx-voice-dot { animation: fx-voice-pulse 1.1s ease-in-out infinite; }
}
@keyframes fx-voice-pulse { 0%, 100% { transform: scale(1); opacity: 1; box-shadow: 0 0 0 0 rgba(232, 66, 75, .5); } 50% { transform: scale(.8); opacity: .7; box-shadow: 0 0 0 6px rgba(232, 66, 75, 0); } }
@media (max-width: 900px) { .fx-voice-mic { flex: 1 1 auto; } }
`;

const V = { rec: null, on: false, form: null, st: null, interim: "", err: "", last: 0, timer: 0, userStop: false, again: 0, relang: false, firstNow: false, heard: false };
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const lang = () => (ls.get(KEY_LANG) === "hi-IN" ? "hi-IN" : "en-IN");
const box = () => document.querySelector("#form textarea[data-f=note]");
const hasRec = () => !!(window.SpeechRecognition || window.webkitSpeechRecognition);

function start() {
  const SD = window.SD, Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec || !SD || !SD.S.form) return;
  if (!V.on) { V.form = SD.S.form; V.st = { said: "", done: new Set() }; V.again = 0; V.heard = false; V.firstNow = !ls.get(KEY_SEEN); ls.set(KEY_SEEN, "1"); }
  const rec = new Rec();
  rec.lang = lang(); rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    if (rec !== V.rec) return;
    const rows = [];
    for (let i = 0; i < e.results.length; i++) rows.push({ final: e.results[i].isFinal, text: e.results[i][0] ? e.results[i][0].transcript : "" });
    const { parts, interim } = takeResults(V.st, rows, e.resultIndex || 0);
    parts.forEach(add);
    V.interim = interim; V.last = Date.now(); V.heard = V.heard || !!(parts.length || interim); quietTimer(); paint();
  };
  rec.onspeechstart = () => { V.last = Date.now(); quietTimer(); };
  rec.onerror = (e) => {
    if (rec !== V.rec) return;
    if (e.error === "no-speech" && V.heard) { V.userStop = Date.now() - V.last >= SILENCE_MS; return; } // a pause after some words: carry on, or stop quietly
    const t = errorText(e.error, rec.lang);
    if (t) { V.err = t; V.userStop = true; }
  };
  rec.onend = () => {
    if (rec !== V.rec) return;
    V.st.done = new Set(); // a new session numbers its results from 0 again
    if (V.relang) { V.relang = false; V.userStop = false; return start(); }
    // Chrome on Android ends after every pause: carry on until 8 s of silence or a tap on Stop
    if (!V.userStop && !document.hidden && window.SD.S.form === V.form && Date.now() - V.last < SILENCE_MS && V.again++ < 40) {
      try { rec.start(); return; } catch { /* fall through and stop */ }
    }
    finish();
  };
  V.rec = rec; V.on = true; V.err = ""; V.interim = ""; V.userStop = false; V.last = Date.now();
  try { rec.start(); } catch { V.err = errorText("other"); finish(); return; }
  quietTimer(); paint();
}

function quietTimer() {
  clearTimeout(V.timer);
  V.timer = setTimeout(() => { if (!V.on) return; if (!V.heard && !V.err) V.err = errorText("no-speech"); stop(); }, SILENCE_MS);
}
function stop() { V.userStop = true; clearTimeout(V.timer); if (V.rec) { try { V.rec.stop(); } catch { finish(); } } else finish(); }
function finish() {
  clearTimeout(V.timer);
  V.on = false; V.rec = null; V.interim = ""; V.firstNow = false;
  paint();
}

/** one finished phrase: into the Remark box and the form, then the app's own input handler runs */
function add(part) {
  const SD = window.SD, f = SD.S.form;
  if (!f || f !== V.form) { stop(); return; }
  const ta = box(), next = joinText(ta ? ta.value : f.note, part);
  f.note = next;
  if (ta) { ta.value = next; ta.dispatchEvent(new Event("input", { bubbles: true })); ta.scrollTop = ta.scrollHeight; }
}

function barHtml() {
  const SD = window.SD, l = lang();
  if (!hasRec()) return `<span class="fx-voice-msg">To speak instead of typing, tap the 🎤 on your phone keyboard.</span>`;
  const msg = V.err ? `<span class="fx-voice-msg err" role="alert">${SD.esc(V.err)}</span>`
    : V.on ? `<span class="fx-voice-msg live">${V.interim ? SD.esc(V.interim) + "…" : "Listening… speak now"}</span>`
    : `<span class="fx-voice-msg">Tap Speak, then talk in ${l === "hi-IN" ? "Hindi (or Hindi + English)" : "English"}</span>`;
  const note = V.firstNow || !ls.get(KEY_SEEN) ? `<p class="fx-voice-note">Your voice is turned into text by Google (Chrome).</p>` : "";
  const lb = (code, label) => `<button type="button" class="fx-voice-lang" data-fx-voice="lang" data-l="${code}" lang="${code.slice(0, 2)}" aria-pressed="${l === code}">${label}</button>`;
  return `<div class="fx-voice-bar">
      <button type="button" class="fx-voice-mic${V.on ? " on" : ""}" data-fx-voice="mic" aria-pressed="${V.on}" aria-label="${V.on ? "Stop listening" : "Speak the remark in " + langName(l)}">
        ${V.on ? '<span class="fx-voice-dot" aria-hidden="true"></span>Listening… tap to stop' : `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${MIC}"/></svg>Speak`}</button>
      <div class="fx-voice-seg" role="group" aria-label="Language you will speak">${lb("en-IN", "English")}${lb("hi-IN", "हिंदी")}</div></div>
      <span aria-live="polite" class="fx-voice-live-wrap">${msg}</span>${note}`;
}

function paint() {
  document.querySelectorAll(".fx-voice-wrap > .fx-voice-ui").forEach((el) => { el.innerHTML = barHtml(); });
}

/** put the mic under the Remark box whenever the form is drawn */
function attach() {
  if (V.on && window.SD.S.form !== V.form) stop(); // the form was closed, saved or changed
  const ta = box();
  if (!ta || ta.closest(".fx-voice-wrap")) return;
  const wrap = document.createElement("div"), ui = document.createElement("div");
  wrap.className = "fx-voice-wrap"; ui.className = "fx-voice-ui";
  ta.replaceWith(wrap); wrap.append(ta, ui);
  ui.innerHTML = barHtml();
}

if (typeof window !== "undefined" && typeof document !== "undefined" && window.SD) {
  const st = document.createElement("style");
  st.id = "fx-voice-css"; st.textContent = CSS;
  document.head.appendChild(st);
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-fx-voice]");
    if (!b) return;
    if (b.dataset.fxVoice === "mic") { if (V.on) stop(); else { V.err = ""; start(); } }
    else if (b.dataset.fxVoice === "lang") {
      const want = b.dataset.l || nextLang(lang());
      if (want === lang()) return;
      ls.set(KEY_LANG, want);
      if (V.on && V.rec) { V.relang = true; try { V.rec.stop(); } catch { V.relang = false; } }
      paint();
    }
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden && V.on) stop(); });
  window.SD.on("afterForm", attach);
  window.SD.on("afterRender", attach);
  attach();
}
