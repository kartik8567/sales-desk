// Email behind one interface: SMTP (Mailpit locally, SES SMTP in AWS) when SMTP_HOST is set, otherwise an in-memory mock.
import nodemailer from "nodemailer";
import { config } from "../config.js";
import { logger } from "../logger.js";

export const sentMail = []; // the mock's outbox (tests read it)
let impl;
export function mailer() {
  if (impl) return impl;
  const c = config();
  if (c.SMTP_HOST) {
    const t = nodemailer.createTransport({ host: c.SMTP_HOST, port: c.SMTP_PORT, secure: c.SMTP_SECURE, auth: c.SMTP_USER ? { user: c.SMTP_USER, pass: c.SMTP_PASS } : undefined });
    impl = { kind: "smtp", async send(m) { const r = await t.sendMail({ from: m.from || c.MAIL_FROM, ...m }); return { id: r.messageId }; } };
  } else {
    impl = { kind: "mock", async send(m) { sentMail.push({ ...m, at: new Date() }); logger().info({ to: m.to, subject: m.subject }, "mail (mock)"); return { id: "mock-" + sentMail.length }; } };
  }
  return impl;
}
export function setMailer(m) { impl = m; }
