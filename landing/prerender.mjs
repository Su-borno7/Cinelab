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

const DECL_RE = /(?<![-\w])(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+)(?=;|})/g;

/**
 * Tailwind v4's gradient utilities compose across files: .from-x/.via-x/.to-x
 * declare --tw-gradient-from/--tw-gradient-via/--tw-gradient-to (and the
 * --tw-gradient-stops chain via var() fallbacks) while .bg-gradient-to-*
 * declares --tw-gradient-position and consumes --tw-gradient-stops. The
 * correct value depends on the ELEMENT's class list, so substituting these
 * from a sheet-wide map is always wrong. Exclude them from var() substitution
 * entirely: they stay as var(--x) in the CSS (valid for modern engines —
 * custom properties work fine), and the prerender resolves the actual
 * background-image per element from the static markup instead.
 */
const GRADIENT_COMPOSED = new Set([
  "--tw-gradient-position",
  "--tw-gradient-from",
  "--tw-gradient-via",
  "--tw-gradient-to",
  "--tw-gradient-stops",
  "--tw-gradient-via-stops",
]);

/** Collect custom-property declarations from a CSS fragment into a map. */
function collectDecls(text) {
  const map = new Map();
  let m;
  DECL_RE.lastIndex = 0;
  while ((m = DECL_RE.exec(text))) map.set(m[1], m[2].trim());
  return map;
}

/**
 * Substitute every var(--name[, fallback]) with its literal value.
 *
 * The previous implementation used ONE global last-wins map for the whole
 * stylesheet, so every var(--tw-gradient-position) resolved to whatever the
 * LAST gradient rule declared (everything rendered "to top") and every
 * gradient stop colour came from an arbitrary sibling rule.
 *
 * This version keeps a declaration stack: the rule being emitted contributes
 * its own declarations first, then any enclosing at-rule blocks, then the
 * sheet-wide theme declarations. Nested var() references expand with the
 * same context, so a background-image emitted inside .bg-gradient-to-b
 * expands its stops with that rule's --tw-gradient-position ("to bottom").
 *
 * Anything unresolvable is left as the original var(--x) text (substituted
 * via a sentinel so it can be restored verbatim).
 */
function resolveVars(css) {
  const globalMap = collectDecls(css);

  /** Substitute vars inside `text`, where `contexts` (later = lower
      priority) hold Maps of candidate declarations. */
  function subst(text, contexts) {
    for (let guard = 0; guard < 100000; guard++) {
      const start = text.indexOf("var(");
      if (start === -1) break;
      let depth = 0, end = -1;
      for (let i = start + 4; i < text.length; i++) {
        const ch = text[i];
        if (ch === "(") depth++;
        else if (ch === ")") { if (depth === 0) { end = i; break; } depth--; }
      }
      if (end === -1) break;
      const inner = text.slice(start + 4, end);
      const comma = splitTopLevelComma(inner);
      const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
      const fb = comma === -1 ? undefined : inner.slice(comma + 1).trim();
      if (GRADIENT_COMPOSED.has(name)) {
        // Composed gradient vars are element-dependent — cannot be resolved
        // sheet-wide. Keep var(--x) for modern engines, substituting inside
        // the fallback chain (which carries real colours).
        if (fb !== undefined) {
          text = text.slice(0, start) + "var(" + name + ", " + subst(fb, contexts) + ")" + text.slice(end + 1);
        } else {
          text = text.slice(0, start) + "\x00" + name + "\x00" + text.slice(end + 1);
        }
        continue;
      }
      let val = null;
      for (let i = contexts.length - 1; i >= 0; i--) {
        if (contexts[i].has(name)) { val = contexts[i].get(name); break; }
      }
      if (val === null) val = globalMap.has(name) ? globalMap.get(name) : (fb !== undefined ? subst(fb, contexts) : null);
      if (val === null) {
        text = text.slice(0, start) + "\x00" + name + "\x00" + text.slice(end + 1);
        continue;
      }
      text = text.slice(0, start) + val + text.slice(end + 1);
    }
    return text.replace(/\x00([-a-zA-Z0-9]+)\x00/g, (_m, name) => "var(" + name + ")");
  }

  // Walk one nesting level of blocks. `enclosing` is the list of context
  // Maps inherited from parent blocks (outermost first).
  function walk(segment, enclosing) {
    let out = "";
    let i = 0;
    while (i < segment.length) {
      const open = segment.indexOf("{", i);
      if (open === -1) { out += segment.slice(i); break; }
      const header = segment.slice(i, open);
      let depth = 0, close = -1;
      for (let j = open; j < segment.length; j++) {
        if (segment[j] === "{") depth++;
        else if (segment[j] === "}") { depth--; if (depth === 0) { close = j; break; } }
      }
      if (close === -1) { out += segment.slice(i); break; }
      const body = segment.slice(open + 1, close);
      const ownDecls = collectDecls(body);
      const ctx = enclosing.concat([ownDecls]);
      if (body.includes("{")) {
        // at-rule block (@supports/@media): recurse with `ctx` as enclosing
        out += header + "{" + walk(body, ctx) + "}";
      } else {
        out += header + "{" + subst(body, ctx) + "}";
      }
      i = close + 1;
    }
    return out;
  }

  return walk(css, []);
}

/** Convert oklch(L% C H[ / a]) to sRGB hex/rgba (Björn Ottosson's OKLab math). */
function oklchToRgb(lStr, cStr, hStr, aStr) {
  const L = (lStr.endsWith("%") ? parseFloat(lStr) / 100 : parseFloat(lStr));
  const C = parseFloat(cStr);
  const H = (parseFloat(hStr) * Math.PI) / 180;
  const a = C * Math.cos(H), b = C * Math.sin(H);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855374 * b;
  const l3 = l_ * l_ * l_, m3 = m_ * m_ * m_, s3 = s_ * s_ * s_;
  const toSrgb = (v) => {
    v = v <= 0 ? 0 : v >= 1 ? 1 : v;
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  };
  const R = toSrgb(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3);
  const G = toSrgb(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3);
  const B = toSrgb(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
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
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855374 * b;
  const l3 = l_ * l_ * l_, m3 = m_ * m_ * m_, s3 = s_ * s_ * s_;
  const toSrgb = (v) => {
    v = v <= 0 ? 0 : v >= 1 ? 1 : v;
    return Math.round((v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055) * 255);
  };
  const R = toSrgb(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3);
  const G = toSrgb(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3);
  const B = toSrgb(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3);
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

/**
 * Element-aware gradient resolver.
 *
 * Ancient engines have no var()/custom-property support, so Tailwind's
 * composed gradient utilities (bg-gradient-to-x plus from-, via- and to- classes landing on
 * the same element via separate rules) can never compute a background-image
 * there. The stylesheet therefore keeps the var()-based rules for modern
 * engines, and THIS pass emits a literal inline background-image on every
 * static-markup element that carries a complete gradient class combo.
 *
 * Direction comes from the bg-gradient-to-* class; stop colours come from the
 * from, via and to classes (theme tokens resolved against the FINAL, color-
 * converted stylesheet). Inline style beats the class rules — that is what we
 * want on ancient engines, and it is harmless redundancy on modern ones.
 *
 * Only the region between the prerendered <div id="root"></div> and its
 * matching close is scanned, so the inline JS bundle (className strings) is
 * never touched.
 */
const GRADIENT_DIRECTIONS = {
  "bg-gradient-to-r": "to right",
  "bg-gradient-to-l": "to left",
  "bg-gradient-to-t": "to top",
  "bg-gradient-to-b": "to bottom",
  "bg-gradient-to-tr": "to top right",
  "bg-gradient-to-tl": "to top left",
  "bg-gradient-to-br": "to bottom right",
  "bg-gradient-to-bl": "to bottom left",
};

/** Scrape Tailwind gradient utility rules for their literal colour values —
 *  needed when the theme uses `@theme inline` (tokens are NOT emitted as CSS
 *  custom properties; the rules carry literals instead). */
function scrapeGradientLiterals(finalCss) {
  const map = new Map();
  const ruleRe = /\.(?:from|via|to)-((?:\\.|[^\s{}>])+)\{--tw-gradient-(?:from|via|to):([^;}]+)/g;
  let m;
  while ((m = ruleRe.exec(finalCss))) {
    const suffix = m[1].replace(/\\(.)/g, "$1");
    let val = m[2].trim();
    const v = /^var\(--color-([^)]+)\)$/.exec(val);
    if (v) val = "\x00color:" + v[1]; // marker: resolve --color-<name> in themeMap
    map.set(suffix, val);
  }
  return map;
}

/** Parse `<token>[/alpha]` / `[#hex][/alpha]` into an rgba() string, using
 *  the converted theme map and scraped rule literals. */
function resolveGradientColor(raw, themeMap, literalMap) {
  let alpha = 1;
  let core = raw;
  const slash = raw.lastIndexOf("/");
  if (slash !== -1) {
    const pct = raw.slice(slash + 1);
    if (/^\d+(?:\.\d+)?$/.test(pct)) {
      alpha = Math.round(parseFloat(pct) * 10) / 1000; // e.g. /25 means 25%, /85 means 85%
      if (alpha > 1) alpha = alpha / 100;               // Tailwind /N is N%
      else alpha = alpha;                               // /1 → 1? treat <1 as raw fraction below
      // Tailwind treats trailing /<number> as a PERCENTAGE, so /25 => 25%.
      alpha = parseFloat(pct) / 100;
      core = raw.slice(0, slash);
    } else if (/^\[[^\]]+\]$/.test(pct)) {
      alpha = parseFloat(pct.slice(1, -1));
      core = raw.slice(0, slash);
    }
  }

  let parsed = null;
  if (core === "transparent") parsed = [0, 0, 0, 0];
  else if (core === "black") parsed = [0, 0, 0, 1];
  else if (core === "white") parsed = [255, 255, 255, 1];
  else {
    const arb = /^\[(#[0-9a-fA-F]{3,8})\]$/.exec(core);
    if (arb) parsed = parseColor(arb[1]);
    else if (themeMap.has("--color-" + core)) parsed = parseColor(themeMap.get("--color-" + core));
    else if (literalMap && literalMap.has(core)) {
      let val = literalMap.get(core);
      const marker = /^\x00color:(.+)$/.exec(val);
      if (marker) {
        const key = "--color-" + marker[1];
        val = themeMap.has(key) ? themeMap.get(key) : null;
      }
      if (val) parsed = val === "transparent" ? [0, 0, 0, 0] : parseColor(val);
    }
    else {
      // raw literal like #ff0000 without brackets
      const lit = /^#[0-9a-fA-F]{3,8}$/.exec(core);
      if (lit) parsed = parseColor(lit[0]);
    }
  }
  if (!parsed) return null;
  const [r, g, b, a] = parsed;
  const finalA = Math.round(a * alpha * 1000) / 1000;
  if (finalA >= 1) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${finalA})`;
}

function resolveGradientElements(html, finalCss) {
  const themeMap = collectDecls(finalCss);
  const literalMap = scrapeGradientLiterals(finalCss);
  // returns { html, count } — html with literal inline gradients injected
  const startTag = '<div id="root" data-prerendered="">';
  const s = html.indexOf(startTag);
  if (s === -1) return { html, count: 0 };
  const from = s + startTag.length;
  // find matching close </div>
  const scanRe = /<div\b|<\/div>/g;
  scanRe.lastIndex = from;
  let depth = 1, endIdx = -1, m;
  while ((m = scanRe.exec(html))) {
    if (m[0] === "<div") depth++;
    else { depth--; if (depth === 0) { endIdx = m.index; break; } }
  }
  if (endIdx === -1) return { html, count: 0 };

  let region = html.slice(from, endIdx);
  // rewrite every class="..." tag; inject/merge inline background-image
  const classRe = /class="([^"]*)"/g;
  let result = "", last = 0, count = 0;
  while ((m = classRe.exec(region))) {
    const cls = m[1];
    if (!/bg-gradient-to-/.test(cls)) continue;
    // locate full tag
    let tagStart = region.lastIndexOf("<", m.index);
    let j = tagStart, inQuote = false;
    while (j < region.length) {
      const ch = region[j];
      if (ch === '"') inQuote = !inQuote;
      else if (ch === ">" && !inQuote) break;
      j++;
    }
    const tagEnd = j + 1;
    const tag = region.slice(tagStart, tagEnd);

    const tokens = cls.split(/\s+/);
    const dirTok = tokens.find((x) => GRADIENT_DIRECTIONS[x]);
    const fromTok = tokens.find((x) => /^from-/.test(x));
    const viaTok = tokens.find((x) => /^via-/.test(x));
    const toTok = tokens.find((x) => /^to-/.test(x));
    if (!dirTok) continue;
    const dir = GRADIENT_DIRECTIONS[dirTok];

    const stops = [];
    if (fromTok) {
      const c = resolveGradientColor(fromTok.slice(5), themeMap, literalMap);
      if (!c) continue;
      stops.push(`${c} 0%`);
    } else stops.push("rgba(0, 0, 0, 0) 0%");
    if (viaTok) {
      const c = resolveGradientColor(viaTok.slice(4), themeMap, literalMap);
      if (!c) continue;
      stops.push(`${c} 50%`);
    }
    if (toTok) {
      const c = resolveGradientColor(toTok.slice(3), themeMap, literalMap);
      if (!c) continue;
      stops.push(`${c} 100%`);
    } else stops.push("rgba(0, 0, 0, 0) 100%");

    const gradient = `linear-gradient(${dir}, ${stops.join(", ")})`;

    // splice tag into region copy with merged inline style
    let newTag;
    const styleMatch = /style="([^"]*)"/.exec(tag);
    if (styleMatch) {
      let style = styleMatch[1];
      if (/background-image\s*:/.test(style)) {
        style = style.replace(/background-image\s*:[^;]+;?/g, "");
      }
      style = style.replace(/;+\s*$/, "");
      style = style.length ? style + "; background-image: " + gradient : "background-image: " + gradient;
      newTag = tag.replace(styleMatch[0], `style="${style}"`);
    } else {
      newTag = tag.replace(">", ` style="background-image: ${gradient}">`);
    }
    region = region.slice(0, tagStart) + newTag + region.slice(tagEnd);
    classRe.lastIndex = tagStart + newTag.length;
    count++;
  }
  html = html.slice(0, from) + region + html.slice(endIdx);
  console.log(`prerender: resolved ${count} gradient elements to literal inline backgrounds`);
  return { html, count };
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

/** Strip `in <color-space>` interpolation hints (valid to omit). Handles
 *  hints terminated by comma, close-paren, semicolon or close-brace. */
function stripColorSpaceHints(css) {
  return css.replace(/\s+in\s+(?:oklab|oklch|lab|lch|srgb|srgb-linear|hsl|hwb|display-p3|rec2020|rec2100)(?=\s*(?:[,);}]|$))/gi, "");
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
// Returns [html, finalCssText] — the caller needs the final CSS for the
// element-aware gradient pass.
function transformStyleBlocks(input) {
  let out = "", last = 0, finalCss = "";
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
    finalCss += "\n" + css;
    out += m[0].replace(m[1], () => css);
    last = m.index + m[0].length;
  }
  return [out + input.slice(last), finalCss];
}
const [html2, finalCss] = transformStyleBlocks(html);
html = html2;
html = resolveGradientElements(html, finalCss).html;
const after = (html.match(/@layer/g) || []).length;

writeFileSync(pagePath, html);
rmSync(resolve(here, ".ssr-tmp"), { recursive: true, force: true });
console.log(`prerender ok — #root inlined (${appHtml.length} chars), @layer removed (${before} → ${after})`);
