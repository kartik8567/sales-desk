// Classifying remarks (the original manager report remark classifier) and small text helpers shared by the jobs.
export const NVR_RE = {
  talked: /explain|spoke|talked|discuss|he said|she said|they said|told|asked (about|me|for)|interested in|planning|will join|wants? to join|enrol|decide|parents|fee|\bemi\b|discount|price|budget|working as|currently|experience|fresher|student|job/i,
  called: /\bcal+(ed|l|ling)?\b|call/i,
  noans: /not? ?ans|no response|not reachable|switch|busy|not pick|did\s*n.?t pick|disconnect|no answer|not respond|not ringing|voice ?mail/i,
  text: /text|msg|message|shared|share|whatsap|link|sent/i,
  personal: /personal|my (own )?(no\b|num)|blocked my/i,
};
export function classify(t) {
  if (NVR_RE.talked.test(t) && !/^(texted|shared)/i.test(t)) return "conversation";
  if (NVR_RE.called.test(t) && NVR_RE.noans.test(t)) return "no answer";
  if (NVR_RE.called.test(t)) return "called (other)";
  if (NVR_RE.text.test(t)) return "text / WhatsApp only";
  return "other";
}
/** desk notes first ("Called, no answer", "Spoke: "), then the general classifier */
export const classifyDesk = (remark) => (/^Called, (no answer|busy)/.test(remark) ? "no answer" : /^Spoke: /.test(remark) ? "conversation" : classify(remark));

export const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const digits = (s) => String(s || "").replace(/\D/g, "");
export const last10 = (s) => digits(s).slice(-10);
export const okEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ""));
export const clean = (x, n) => String(x == null ? "" : x).replace(/\s+/g, " ").trim().slice(0, n);
/** "⚪ 04 Oct · text" -> "04 Oct · text" (sdNote_) */
export const noteOf = (s) => String(s || "").replace(/^\S+\s+(?=\d\d? [A-Za-z]{3} · )/, "").replace(/\s+/g, " ").trim();
export function firstName(name, fallback = "there") {
  const f = (String(name || "").trim().split(/\s+/)[0] || "").replace(/[^\p{L}.'-]/gu, "");
  return f ? f[0].toUpperCase() + f.slice(1).toLowerCase() : fallback;
}
