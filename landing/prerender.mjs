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

/** Split a string on the first top-level comma (depth-aware). */
function splitTopLevelComma(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    else if (ch === "," && depth === 0) return i;
  }
  return -1;
}

/** Substitute every var(--name[, fallback]) with its literal declaration. */
function resolveVars(css) {
  const map = new Map();
  const decl = /(?<![-\w])(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+)(?=;|})/g;
  let m;
  while ((m = decl.exec(css))) map.set(m[1], m[2].trim());
  let guard = 0;
  for (;;) {
    if (guard++ > 200) break;
    const start = css.indexOf("var(");
    if (start === -1) break;
    let depth = 0, end = -1;
    for (let i = start + 4; i < css.length; i++) {
      const ch = css[i];
      if (ch === "(") depth++;
      else if (ch === ")") { if (depth === 0) { end = i; break; } depth--; }
    }
    if (end === -1) break;
    const inner = css.slice(start + 4, end);
    const comma = splitTopLevelComma(inner);
    const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
    const fb = comma === -1 ? undefined : inner.slice(comma + 1).trim();
    const val = map.has(name) ? map.get(name) : fb !== undefined ? fb : "inherit";
    css = css.slice(0, start) + val + css.slice(end + 1);
  }
  return css;
}

/** Convert oklch(L% C H[ / a]) to sRGB hex/rgba (Björn Ottosson's OKLab math). */
function oklchToRgb(lStr, cStr, hStr, aStr) {
  const L = (lStr.endsWith("%") ? parseFloat(lStr) / 100 : parseFloat(lStr));
  const C = parseFloat(cStr);
  const H = (parseFloat(hStr) * Math.PI) / 180;
  const a = C * Math.cos(H), b = C * Math.sin(H);
  const l_ = Math.cbrt(L + 0.3963377774 * a + 0.2158037573 * b);
  const m_ = Math.cbrt(L - 0.1055613458 * a - 0.0638541728 * b);
  const s_ = Math.cbrt(L - 0.0894841775 * a - 1.2914855374 * b);
  const toSrgb = (v) => {
    v = v <= 0 ? 0 : v >= 1 ? 1 : v;
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  };
  const R = toSrgb(4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_);
  const G = toSrgb(-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_);
  const B = toSrgb(-0.0041960863 * l_ - 0.7034186147 * m_ + 1.7076147010 * s_);
  if (aStr !== undefined) {
    const alpha = aStr.endsWith("%") ? parseFloat(aStr) / 100 : parseFloat(aStr);
    return `rgba(${R}, ${G}, ${B}, ${alpha})`;
  }
  return `rgb(${R}, ${G}, ${B})`;
}

function convertOklch(css) {
  return css.replace(
    /oklch\(\s*([\d.]+%?)\s+([\d.]+)\s+([\d.]+)(?:deg)?(?:\s*\/\s*([\d.]+%?))?\s*\)/g,
    (_m, L, C, H, A) => oklchToRgb(L, C, H, A),
  );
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
// Strip `:host` from selector lists: engines that don't know the pseudo-class
// drop the WHOLE rule (e.g. "html,:host"), losing its base styles entirely.
html = html.replace(/:host,/g, "").replace(/,:host/g, "");
html = convertOklch(resolveVars(html));
const after = (html.match(/@layer/g) || []).length;

writeFileSync(pagePath, html);
rmSync(resolve(here, ".ssr-tmp"), { recursive: true, force: true });
console.log(`prerender ok — #root inlined (${appHtml.length} chars), @layer removed (${before} → ${after})`);
