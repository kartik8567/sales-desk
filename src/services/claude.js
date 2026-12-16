// Anthropic Messages API behind one interface. Without ANTHROPIC_API_KEY the assistant answers from its own search
// (mode "search") and the Reply Helper uses the built-in drafts in the browser (mode "off").
// ask() resolves to { text, stop } and throws an Error with .status on an API error.
import { config } from "../config.js";

let impl;
export function claude() {
  if (impl !== undefined) return impl;
  const c = config();
  impl = c.ANTHROPIC_API_KEY ? {
    kind: "anthropic",
    async ask({ system, messages, maxTokens = 1500 }) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(45000),
        headers: { "x-api-key": c.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: c.ANTHROPIC_MODEL, max_tokens: maxTokens, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error((out.error && out.error.message) || "The AI did not answer (" + res.status + ")."); e.status = res.status; throw e; }
      return { text: (out.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").trim(), stop: out.stop_reason || "" };
    },
  } : null;
  return impl;
}
/** tests plug in a fake model: { ask: async () => ({ text, stop }) } or null for "no key" */
export function setClaude(x) { impl = x; }
