// Web Push behind one interface: the web-push library with VAPID keys when they are set, otherwise a mock.
import * as webpushLib from "web-push";
import { config } from "../config.js";
import { logger } from "../logger.js";

export const sentPush = [];
let impl;
const vapid = (subject, publicKey, privateKey) => {
  const details = { subject, publicKey, privateKey };
  return { kind: "vapid", publicKey,
    async send(sub, payload) { await webpushLib.sendNotification(sub, JSON.stringify(payload), { TTL: 3600, urgency: "high", vapidDetails: details }); } };
};
export function pusher() {
  if (impl) return impl;
  const c = config();
  if (c.VAPID_PUBLIC_KEY && c.VAPID_PRIVATE_KEY) {
    impl = vapid(c.VAPID_SUBJECT, c.VAPID_PUBLIC_KEY, c.VAPID_PRIVATE_KEY);
  } else {
    impl = { kind: "mock", publicKey: "",
      async send(sub, payload) { sentPush.push({ endpoint: sub.endpoint, payload }); logger().info({ title: payload.title }, "push (mock)"); } };
  }
  return impl;
}
export function setPusher(p) { impl = p; }
/** VAPID keys from the environment, or (development only) the pair `npm run setup` generated into the settings table */
export async function initPush(getSetting) {
  const c = config();
  if (c.VAPID_PUBLIC_KEY && c.VAPID_PRIVATE_KEY) return pusher();
  if (c.NODE_ENV === "production") return pusher();
  const v = await getSetting("dev_vapid");
  if (v && v.publicKey && v.privateKey) impl = vapid(c.VAPID_SUBJECT, v.publicKey, v.privateKey);
  return pusher();
}
export const generateVapidKeys = () => webpushLib.generateVAPIDKeys();
/** only real push services get our payloads (api/push.js allow-list) */
export const PUSH_HOST = /^https:\/\/([a-z0-9-]+\.)*(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com|web\.push\.apple\.com)(\/|$)/i;
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
export const cleanNote = (s, n = 180) => String(s || "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
