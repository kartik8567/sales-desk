import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/", "coverage/", "docs/screenshots/"] },
  js.configs.recommended,
  {
    // server, worker, scripts and tests: Node 24 ES modules
    files: ["src/**/*.js", "scripts/**/*.js", "test/**/*.js", "eslint.config.js"],
    ignores: ["scripts/screenshots.js"],
    languageOptions: { ecmaVersion: 2025, sourceType: "module", globals: { ...globals.node } },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
  {
    // the screenshot script: Node, plus code that runs inside the page through page.evaluate
    files: ["scripts/screenshots.js"],
    languageOptions: { ecmaVersion: 2025, sourceType: "module", globals: { ...globals.node, ...globals.browser, SD: "readonly" } },
  },
  {
    // the PWA: browser ES modules (app.js and its feature modules), kept as the original wrote them
    files: ["public/**/*.js"],
    ignores: ["public/sw.js"],
    languageOptions: { ecmaVersion: 2025, sourceType: "module", globals: { ...globals.browser } },
    rules: {
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
      "no-useless-assignment": "off",
    },
  },
  {
    // the service worker: a classic script
    files: ["public/sw.js"],
    languageOptions: { ecmaVersion: 2025, sourceType: "script", globals: { ...globals.serviceworker } },
    rules: { "no-useless-assignment": "off" },
  },
];
