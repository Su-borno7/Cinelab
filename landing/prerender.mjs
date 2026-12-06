/**
 * Post-build prerender for TV-grade browser compatibility.
 *
 * The Vite/React build ships a <script type="module"> and Tailwind v4 emits
 * its CSS wrapped in @layer at-rules. Ancient TV browser engines (Sony
 * Bravia, etc.) ignore both: the script never runs (blank #root) and every
 * @layer block is discarded (zero styles) → white, featureless page.
 *
 * This script:
 *   1. renders the app to static HTML at build time and inlines it into the
 *      #root div (with data-prerendered so main.tsx hydrates on top), and
 *   2. unwraps every `@layer <name> { ... }` block by brace matching and
 *      drops `@layer ...;` declaration lines.
 *
 * Result: content and styles render with no JavaScript and no @layer support.
 */
import { readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const ssrEntry = resolve(here, ".ssr-tmp/entry-server.js");
const pagePath = resolve(here, "../website/index.html");

if (!existsSync(ssrEntry)) {
  console.error(`SSR bundle not found at ${ssrEntry} — run vite build --ssr first`);
  process.exit(1);
}

const { render } = await import(pathToFileURL(ssrEntry).href);
const appHtml = render();
if (!appHtml || appHtml.length < 2000) {
  console.error(`Prerender produced suspiciously little markup (${appHtml?.length ?? 0} chars)`);
  process.exit(1);
}

/** Remove `@layer name { ... }` wrappers (keeping inner rules) and strip
 *  `@property` registrations entirely — unknown at-rules are skipped by old
 *  engines anyway, and @property serves no visual purpose for first paint. */
function unwrapAtLayers(css) {
  let out = css;
  // 1. drop declaration lines: @layer theme, base, components, utilities;
  out = out.replace(/@layer\s+[a-zA-Z-]+(?:\s*,\s*[a-zA-Z-]+)*\s*;/g, "");
  // 2. strip @property blocks via brace matching
  for (;;) {
    const m = /@property\s+[-a-zA-Z]+\s*\{/.exec(out);
    if (!m) break;
    const open = m.index + m[0].length - 1;
    let depth = 0, close = -1;
    for (let i = open; i < out.length; i++) {
      if (out[i] === "{") depth++;
      else if (out[i] === "}") { depth--; if (depth === 0) { close = i; break; } }
    }
    if (close === -1) break;
    out = out.slice(0, m.index) + out.slice(close + 1);
  }
  // 3. unwrap @layer blocks via brace matching
  for (;;) {
    const m = /@layer\s+[a-zA-Z-]+\s*\{/.exec(out);
    if (!m) break;
    const open = m.index + m[0].length - 1; // index of '{'
    let depth = 0;
    let close = -1;
    for (let i = open; i < out.length; i++) {
      if (out[i] === "{") depth++;
      else if (out[i] === "}") {
        depth--;
        if (depth === 0) { close = i; break; }
      }
    }
    if (close === -1) break; // malformed — leave as-is rather than corrupt
    const inner = out.slice(open + 1, close);
    out = out.slice(0, m.index) + inner + out.slice(close + 1);
  }
  return out;
}

let html = readFileSync(pagePath, "utf8");

const rootOpen = '<div id="root"></div>';
if (!html.includes(rootOpen)) {
  console.error("Could not find <div id=\"root\"></div> in built page");
  process.exit(1);
}
html = html.replace(
  rootOpen,
  `<div id="root" data-prerendered="">${appHtml}</div>`,
);

const before = (html.match(/@layer/g) || []).length;
html = unwrapAtLayers(html);
const after = (html.match(/@layer/g) || []).length;

writeFileSync(pagePath, html);
rmSync(resolve(here, ".ssr-tmp"), { recursive: true, force: true });
console.log(`prerender ok — #root inlined (${appHtml.length} chars), @layer removed (${before} → ${after})`);
