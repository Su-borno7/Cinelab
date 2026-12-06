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
  for (let guard = 0; guard < 100000; guard++) {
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
    /oklch\(\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?%?)\s+((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?)\s+((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?)(?:deg)?(?:\s*\/\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?%?))?\s*\)/g,
    (_m, L, C, H, A) => oklchToRgb(L, C, H, A),
  );
}

/** oklab(L[%] a b[/alpha]) → rgb()/rgba() */
function oklabToRgb(lStr, aStr, bStr, aAlphaStr) {
  const L = (lStr.endsWith("%") ? parseFloat(lStr) / 100 : parseFloat(lStr));
  const a = parseFloat(aStr), b = parseFloat(bStr);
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
  if (aAlphaStr !== undefined) {
    const alpha = aAlphaStr.endsWith("%") ? parseFloat(aAlphaStr) / 100 : parseFloat(aAlphaStr);
    return `rgba(${R}, ${G}, ${B}, ${alpha})`;
  }
  return `rgb(${R}, ${G}, ${B})`;
}

function convertOklab(css) {
  return css.replace(
    /oklab\(\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?%?)\s+(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?)\s+(-?(?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?)?(?:\s*\/\s*((?:\d+(?:\.\d+)?|\.\d+)(?:e-?\d+)?%?))?\s*\)/g,
    (_m, L, A, B, Alpha) => oklabToRgb(L, A, B === undefined ? "0" : B, Alpha),
  );
}

/** Parse a simple color (hex/rgb(a)/oklab/oklch) to [r,g,b,a]. */
function parseColor(s) {
  s = s.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) {
    const [r, g, b] = m[1].split("").map((h) => parseInt(h + h, 16));
    return [r, g, b, 1];
  }
  m = /^#([0-9a-f]{4})$/i.exec(s);
  if (m) {
    const [r, g, b, a] = m[1].split("").map((h) => parseInt(h + h, 16));
    return [r, g, b, a / 255];
  }
  m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  m = /^#([0-9a-f]{8})$/i.exec(s);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, (n & 255) / 255];
  }
  m = /^rgba?\(\s*([\d.]+)\s*,?\s*([\d.]+)\s*,?\s*([\d.]+)(?:\s*,?\s*\/?\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [+m[1], +m[2], +m[3], a];
  }
  m = /^(?:rgb\(\s*)?([\d.]+)%\s*,?\s*([\d.]+)%\s*,?\s*([\d.]+)%\s*(?:\/\s*([\d.]+))?\s*\)?$/i.exec(s);
  if (m && /%/.test(s)) {
    return [+m[1] * 2.55, +m[2] * 2.55, +m[3] * 2.55, m[4] === undefined ? 1 : +m[4]];
  }
  m = /^oklab\(\s*([\d.]+)%\s+(-?[\d.]+)\s+(-?[\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const rgb = oklabToRgb(m[1] + "%", m[2], m[3], m[4]);
    return parseColor(rgb);
  }
  m = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:deg)?(?:\s*\/\s*([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const rgb = oklchToRgb(m[1] + "%", m[2], m[3], m[4]);
    return parseColor(rgb);
  }
  return null;
}

/** Tailwind minifier emits `#fff3%` (hex + pct glued). Insert a space so the
 *  real converter can parse it. Shortest hex wins: #fff + 3%. */
function separateHexPct(css) {
  return css.replace(
    /(color-mix\(\s*in\s+[a-z0-9-]+\s*,\s*(?:#[0-9a-f]+?)([0-9]{1,2}(?:\.[0-9]+)?|100)%)/gi,
    (m) => {
      // split at the LAST '#'
      const hash = m.lastIndexOf("#");
      const head = m.slice(0, hash + 1);
      const rest = m.slice(hash + 1); // hex digits + pct
      const pm = /([0-9]{1,2}(?:\.[0-9]+)?|100)%$/.exec(rest);
      const hex = rest.slice(0, rest.length - pm[0].length);
      return head + hex + " " + pm[0];
    },
  );
}

/** color-mix: (in <space>, A P%, transparent) → rgba with scaled alpha;
 *  (A P%, B Q%) → interpolated rgb(a). Unparseable calls are left as-is. */
function mixSrgb(a, b, t) {
  // mix in linear light
  const lin = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const srgb = (v) => {
    v = v <= 0 ? 0 : v >= 1 ? 1 : v;
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  };
  const [ar, ag, ab, aa = 1] = a, [br, bg, bb, ba = 1] = b;
  return [
    srgb(lin(ar) * (1 - t) + lin(br) * t),
    srgb(lin(ag) * (1 - t) + lin(bg) * t),
    srgb(lin(ab) * (1 - t) + lin(bb) * t),
    Math.round((aa * (1 - t) + ba * t) * 1000) / 1000,
  ];
}

function convertColorMix(css) {
  css = separateHexPct(css);
  // run to fixed point (nested color-mix)
  for (let i = 0; i < 6; i++) {
    const before = css;
    css = mixPasses(css);
    if (css === before) break;
  }
  return css;
}

function mixPasses(css) {
  // 1) with transparent
  css = css.replace(
    /color-mix\(\s*in\s+[a-z0-9-]+\s*,\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\))\s*([\d.]+)%\s*,\s*transparent\s*\)/gi,
    (whole, color, pct) => {
      const parsed = parseColor(color);
      if (!parsed) return whole;
      const [r, g, b] = parsed;
      const alpha = (parseFloat(pct) / 100) * (parsed[3] ?? 1);
      return `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 1000) / 1000})`;
    },
  );
  // 2) general two-color mix: color-mix(in <space>, A P%, B Q%)
  css = css.replace(
    /color-mix\(\s*in\s+[a-z0-9-]+\s*,\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\))\s*([\d.]+)%\s*,\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|oklab\([^)]*\)|oklch\([^)]*\))(?:\s*([\d.]+)%)?\s*\)/gi,
    (whole, c1, p1, c2, p2) => {
      const a = parseColor(c1), b = parseColor(c2);
      if (!a || !b) return whole;
      const w1 = parseFloat(p1);
      const w2 = p2 === undefined ? 100 - w1 : parseFloat(p2);
      const total = w1 + w2;
      if (total <= 0) return whole;
      const t = w2 / total;
      const [r, g, bl, al] = mixSrgb(a, b, t);
      return `rgba(${r}, ${g}, ${bl}, ${al})`;
    },
  );
  return css;
}

/** Strip `in <color-space>` interpolation hints (valid to omit). */
function stripColorSpaceHints(css) {
  return css.replace(/\s+in\s+(?:oklab|oklch|lab|lch|srgb|srgb-linear|hsl|hwb|display-p3|rec2020|rec2100)(?=\s*,|\s*\))/gi, "");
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
// All CSS transforms run on <style> blocks ONLY — never on markup or inline
// scripts (a var(--x) inside a JS string must survive untouched).
function transformStyleBlocks(input) {
  let out = "", last = 0;
  const re = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = re.exec(input))) {
    out += input.slice(last, m.index);
    let css = m[1];
    css = unwrapAtLayers(css);
    // Strip `:host` from selector lists (unknown pseudo-class would drop the whole rule).
    css = css.replace(/:host,/g, "").replace(/,:host/g, "");
    css = convertOklch(resolveVars(css));
    css = convertOklab(css);
    css = convertColorMix(css);
    css = stripColorSpaceHints(css);
    out += m[0].replace(m[1], () => css);
    last = m.index + m[0].length;
  }
  return out + input.slice(last);
}
html = transformStyleBlocks(html);
const after = (html.match(/@layer/g) || []).length;

writeFileSync(pagePath, html);
rmSync(resolve(here, ".ssr-tmp"), { recursive: true, force: true });
console.log(`prerender ok — #root inlined (${appHtml.length} chars), @layer removed (${before} → ${after})`);
