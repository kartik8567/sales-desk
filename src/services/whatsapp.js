// WhatsApp Cloud API behind one interface. Real calls only when WHATSAPP_TOKEN + WHATSAPP_PHONE_NUMBER_ID are set.
import { config } from "../config.js";
import { logger } from "../logger.js";

export const sentWa = [];
let impl;
export function whatsapp() {
  if (impl) return impl;
  const c = config();
  if (c.WHATSAPP_TOKEN && c.WHATSAPP_PHONE_NUMBER_ID) {
    impl = { kind: "cloud", async template(to, name, params = [], lang = "en") {
      const res = await fetch(`https://graph.facebook.com/${c.WHATSAPP_API_VERSION}/${c.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
        method: "POST", headers: { authorization: "Bearer " + c.WHATSAPP_TOKEN, "content-type": "application/json" }, signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ messaging_product: "whatsapp", to: String(to).replace(/\D/g, ""), type: "template",
          template: { name, language: { code: lang }, components: params.length ? [{ type: "body", parameters: params.map((t) => ({ type: "text", text: String(t) })) }] : [] } }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((out.error && out.error.message) || "WhatsApp send failed (" + res.status + ")");
      return { id: out.messages && out.messages[0] && out.messages[0].id };
    } };
  } else {
    impl = { kind: "mock", async template(to, name, params = []) { sentWa.push({ to, name, params, at: new Date() }); logger().info({ to, name }, "whatsapp (mock)"); return { id: "wamock-" + sentWa.length }; } };
  }
  return impl;
}
export function setWhatsapp(w) { impl = w; }
