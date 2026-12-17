// Screenshots of the running app for the README, taken with puppeteer-core driving an installed Chromium-based browser
// (no browser is downloaded). Usage: BASE_URL=http://localhost:8201 node scripts/screenshots.js
//   BROWSER_PATH defaults to Microsoft Edge on Windows. Output: docs/screenshots/*.png
import { mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const BASE = process.env.BASE_URL || "http://localhost:8201";
const BROWSER = process.env.BROWSER_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const OUT = process.env.OUT_DIR || "docs/screenshots";
const SALES = { u: process.env.SALES_USER || "asha", p: process.env.SALES_PASSWORD || "Desk-demo-2026" };
const MANAGER = { u: process.env.MANAGER_USER || "neha", p: process.env.MANAGER_PASSWORD || "Manager-demo-2026" };
const only = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function login(page, who) {
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#login-form input[name=username]", { visible: true });
  await page.type("#login-form input[name=username]", who.u);
  await page.type("#login-form input[name=password]", who.p);
  await Promise.all([page.waitForSelector("#app:not([hidden])"), page.click("#login-form button[type=submit]")]);
  await page.waitForFunction(() => !document.body.classList.contains("loading") && !document.querySelector("#main .skel"), { timeout: 30000 }).catch(() => {});
  await sleep(600);
}
async function shot(page, name, hash, { wait = 900, full = false, action } = {}) {
  if (only.length && !only.includes(name)) return;
  if (hash !== undefined) { await page.evaluate((h) => { location.hash = h; }, hash); }
  await sleep(wait);
  if (action) { await action(page); await sleep(wait); }
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full });
  console.log("saved", name);
}

const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true, args: ["--no-first-run", "--disable-features=Translate", "--hide-scrollbars"] });
try {
  // phone (the way the rep uses it)
  const phone = await browser.newPage();
  await phone.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  if (!only.length || only.includes("login-phone")) { await phone.goto(BASE + "/", { waitUntil: "domcontentloaded" }); await sleep(500); await shot(phone, "login-phone"); }
  await login(phone, SALES);
  await shot(phone, "today-phone", "#home");
  await shot(phone, "calls-phone", "#calls");
  const first = await phone.evaluate(() => { const r = window.SD && SD.S.data && SD.S.data.q.find((x) => x.st !== "fix"); return r ? r.id : ""; });
  if (first) await shot(phone, "lead-phone", "#lead/" + first, { wait: 1500 });
  if (first) await shot(phone, "call-form-phone", "#lead/" + first, { wait: 1200, action: async (p) => {
    await p.evaluate(() => { const b = document.querySelector("[data-outcome='spoke']"); if (b) { b.scrollIntoView({ block: "start" }); b.click(); } });
    await sleep(500); await p.evaluate(() => { const el = document.querySelector("#log") || document.querySelector("[data-outcome]"); if (el) el.scrollIntoView({ block: "start" }); });
  } });
  await shot(phone, "reply-phone", "#reply", { action: async (p) => {
    await p.type("#rp-msg", "Hi, what is the fee for the AI course? Is EMI available?"); await sleep(400);
    await p.evaluate(() => { const b = [...document.querySelectorAll("button")].find((x) => /write|draft|reply/i.test(x.textContent) && x.closest(".rp-card")); if (b) b.click(); });
  } });
  await shot(phone, "ask-phone", "#home", { action: async (p) => { await p.click("#ask"); await sleep(300); await p.type("#chat-q", "How do I answer the fee is too high?"); await p.click("#chat-form button[type=submit]"); await sleep(1200); } });

  // desktop (the manager's view)
  const desk = await (await browser.createBrowserContext()).newPage(); // its own cookies: a separate login
  await desk.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await desk.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]); // full-page shots resize the page: no half-faded slide-ins
  await login(desk, MANAGER);
  await shot(desk, "today-desktop", "#home");
  await shot(desk, "calls-desktop", "#calls");
  await shot(desk, "leads-desktop", "#leads");
  await shot(desk, "followups-desktop", "#followups");
  await shot(desk, "pipeline-desktop", "#pipeline");
  await shot(desk, "messages-desktop", "#messages");
  await shot(desk, "reports-desktop", "#reports", { wait: 2000, full: true });
  await shot(desk, "campaigns-desktop", "#campaigns", { wait: 2500, full: true });
} finally {
  await browser.close();
}
