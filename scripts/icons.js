// Makes the PWA / favicon PNGs from the brand's SVG mark (public/brand/mark.svg) with an installed Chromium browser.
// Run after changing the brand: node scripts/icons.js  (BROWSER_PATH to override; defaults to Microsoft Edge on Windows)
import { readFileSync, mkdirSync } from "node:fs";
import puppeteer from "puppeteer-core";

const BROWSER = process.env.BROWSER_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const svg = readFileSync("public/brand/mark.svg", "utf8");
const brand = JSON.parse(readFileSync("config/brand.json", "utf8"));
const SIZES = [["favicon-16", 16, 0], ["favicon-32", 32, 0], ["apple-touch-icon", 180, 0.1], ["icon-192", 192, 0], ["icon-512", 512, 0],
  ["icon-maskable-192", 192, 0.2], ["icon-maskable-512", 512, 0.2]];
mkdirSync("public/icons", { recursive: true });
const browser = await puppeteer.launch({ executablePath: BROWSER, headless: true });
try {
  const page = await browser.newPage();
  for (const [name, size, pad] of SIZES) {
    await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
    // maskable / apple icons: the mark sits inside a safe zone on the brand colour
    const inner = Math.round(size * (1 - pad * 2));
    await page.setContent(`<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${pad ? brand.colors.brand : "transparent"}">
      <div style="width:${inner}px;height:${inner}px">${svg.replace("<svg ", `<svg width="${inner}" height="${inner}" `)}</div></body></html>`);
    await page.screenshot({ path: `public/icons/${name}.png`, omitBackground: !pad, clip: { x: 0, y: 0, width: size, height: size } });
    console.log("icon", name);
  }
} finally { await browser.close(); }
