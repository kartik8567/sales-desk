// The app shell with the brand filled in. index.html and the manifest hold {{tokens}} that come from config/brand.json;
// /brand.js gives the browser the brand (window.BRAND) and /brand.css its colours. Rendered once per process.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { brand, publicBrand } from "../brand.js";

const PUBLIC = fileURLToPath(new URL("../../public/", import.meta.url));
const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pick = (o, path) => path.split(".").reduce((x, k) => (x == null ? x : x[k]), o);
const fill = (text, enc) => text.replace(/\{\{([\w.]+)\}\}/g, (_, k) => enc(pick(brand(), k) ?? ""));

let cache;
export function pages() {
  if (cache) return cache;
  const B = brand(), C = B.colors;
  cache = {
    index: fill(readFileSync(PUBLIC + "index.html", "utf8"), escHtml),
    manifest: fill(readFileSync(PUBLIC + "manifest.webmanifest", "utf8"), (v) => JSON.stringify(String(v)).slice(1, -1)),
    brandJs: "window.BRAND = " + JSON.stringify(publicBrand()).replace(/</g, "\\u003c") + ";\n",
    brandCss: `:root { --brand: ${C.brand}; --brand-dark: ${C.brandDark}; --tint: ${C.tint}; --tint-soft: ${C.tintSoft}; }\n`,
  };
  return cache;
}
export const resetPages = () => { cache = undefined; };
