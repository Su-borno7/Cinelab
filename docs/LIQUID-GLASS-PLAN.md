# Cinelab — "Liquid Glass" Theme · UX Brief & Implementation Plan

> Hand-off document for an implementation agent. Written by the UX planner.
> Goal: add an Apple–iOS-26-style **Liquid Glass** theme (translucent, light-refracting,
> specular-edged surfaces) as an **optional, additive theme** across all Cinelab surfaces.

---

## 0. Context you must know first

**Project:** Cinelab — FOSS media centre (movies/TV/anime via `.cs3` extensions).
**Brand DNA (must survive the new theme):** Inter typeface, cinema-red accent `#E50914`
(`#F40612` hover, `#B81D24` dark), canvas `#141414`, "Netflix-style" flat design.

**Where theming lives today:**

| Surface | Tech | Theming mechanism | Key files |
|---|---|---|---|
| Desktop (Electron) | vanilla HTML/CSS/JS | CSS custom props; `document.documentElement.dataset.theme` → `premiere` (default) / `noir` / `linen` | `desktop/src/renderer/styles.css` (`:root`, `[data-theme=…]`), settings row in `desktop/src/renderer/app.js` (~line 6069) |
| Android (+ TV) | Kotlin, Jetpack Compose (Material3), shared KMP theme module | `CloudStreamThemeMode` enum → color scheme | `android/shared/src/commonMain/kotlin/com/lagradost/cloudstream4/theme/` (`Theme.kt`, `Scheme.kt`, `Palette.kt`, `DeviceTheme.kt`); legacy XML for pref/TV screens: `android/app/src/main/res/values/styles.xml` |
| Landing | React + Vite + Tailwind 4 | tokens in `@theme inline` | `landing/src/index.css`, components in `landing/src/components/` |
| Website | static HTML | inline styles | `website/index.html` |

**Commands:** desktop `cd desktop && npm ci && npm start`, tests `npm test`; Android via Gradle in `android/`.
**Constraint:** existing themes must keep working untouched. This is a new opt-in theme, not a redesign.

---

## 1. Design spec — what "Liquid Glass" means here

Apple's Liquid Glass = real translucency with layered depth, not "gray card with 50% opacity".
Non-negotiable visual signatures, in priority order:

1. **Real backdrop blur + saturation boost.** `backdrop-filter: blur(20–28px) saturate(180%)`.
   Glass over a flat color looks like fog — every glass zone must sit above *something with
   visual variation* (poster art, hero gradient, colored glow blobs, page imagery).
2. **Specular rim.** 1px top-edge highlight: `inset 0 1px 0 rgba(255,255,255,.28)` plus a
   full1px border `rgba(255,255,255,.14–.22)`. Bottom edge slightly darker. This single
   detail sells the "material" more than the blur does.
3. **Generous, smooth radii.** Panels 20–28px, chips/buttons 12–16px, nav bar rounded bottom
   corners. Avoid small 6–8px radii on glass — it reads as "old card", not liquid.
4. **Layered depth.** Two tiers: `--glass` (cards/panels, lighter fill) and
   `--glass-strong` (topbar/modals/menus, heavier fill + more blur) so hierarchy survives
   translucency. Plus a soft ambient shadow `0 12px 40px rgba(0,0,0,.35)`.
5. **Vibrancy.** Accent red and poster colors bleed through; fills are white-alpha in dark
   themes (`rgba(255,255,255,.07–.14)`) and white-alpha higher in light (`rgba(255,255,255,.55–.7)`).
6. **Interaction light.** Hover = specular glint sweep across the surface + slight fill
   increase; press = `scale(.98)` + clearer fill (less blur, more opacity).
7. **Never at the cost of legibility.** Busy poster imagery behind text gets a local scrim
   (dark gradient behind the text block). AA contrast is a hard gate (see §5).

### Design tokens (create these FIRST, use everywhere)

```css
:root {
  --glass-blur: 24px;
  --glass-saturate: 180%;
  --glass-fill: rgba(255,255,255,.08);          /* dark themes */
  --glass-fill-strong: rgba(255,255,255,.13);
  --glass-border: rgba(255,255,255,.16);
  --glass-rim: inset 0 1px 0 rgba(255,255,255,.28);
  --glass-shadow: 0 12px 40px rgba(0,0,0,.35);
  --glass-radius: 24px;
  --glass-radius-sm: 14px;
  --glass-scrim: linear-gradient(180deg, rgba(0,0,0,0), rgba(0,0,0,.55)); /* text protection */
}
[data-theme="glass"]   { /* dark glass  — override the above + tint fills red-neutral */ }
[data-theme="glass-light"] { /* light glass — fill rgba(255,255,255,.6), border rgba(255,255,255,.7), text #141414 */ }
```

Shared recipe (one utility class, e.g. `.glass` / `.glass-strong`):

```css
.glass {
  background: var(--glass-fill);
  backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
  -webkit-backdrop-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate));
  border: 1px solid var(--glass-border);
  border-radius: var(--glass-radius);
  box-shadow: var(--glass-rim), var(--glass-shadow);
}
```

---

## 2. Phased plan (recommended order + approx. effort)

### Phase 0 — Tokens + one reference screen (≈ 0.5 day)
- Define the token block above; add `glass` + `glass-light` to the desktop theme switcher
  (settings row in `app.js`, description string like: *"Liquid Glass — Apple-style
  translucent surfaces with specular edges"*).
- Implement glass **only on the Settings panel** first. Capture screenshots (dark bg, light
  bg, over poster art) → UX sign-off before rollout. **Do not mass-apply before sign-off.**

### Phase 1 — Desktop full rollout (≈ 1–2 days) — reference implementation
Apply `.glass` / `.glass-strong` to: top command bar, modals/dialogs, context menus,
dropdowns, source picker, settings cards, toasts, player controls overlay, card hover states.
- Give the app a backdrop worth refracting: enable/extend `--bg-image` (subtle poster-blur
  or gradient glow behind home content) — otherwise glass ≈ fog.
- Perf: cap simultaneous blurred layers, avoid `backdrop-filter` on full-viewport scroll
  containers, prefer it on fixed/sticky chrome. Verify `npm test` passes.

### Phase 2 — Landing + website (≈ 1 day)
- `landing/src/index.css`: add tokens to `@theme inline`, `.glass` utilities.
- Apply to: sticky navbar, hero CTA buttons, feature/testimonial cards, FAQ rows, showcase
  overlays. The hero already has glow/marquee imagery → blur will read well.
- `website/index.html`: same utilities for banner/cards (copy the CSS recipe).
- SSR/prerender (`prerender.mjs`) must not depend on JS for the base glass look.

### Phase 3 — Android Compose, phones/tablets (≈ 2–4 days)
- Add `CloudStreamThemeMode.Glass` (+ a `GlassLight` if desired) in `theme/Theme.kt`, scheme
  in `Scheme.kt`, entry in the settings theme picker.
- **Reality check:** `Modifier.blur()` blurs the composable's *own* content, not what's
  behind it. True backdrop blur needs the **Haze** library (`dev.chrisbanes.haze`), which
  works best on Android 12+ (API 31). Fallback matrix:
  - API ≥ 31: Haze backdrop blur + saturation.
  - API < 31 / low-end / **Android TV**: translucent solid surfaces (fill + rim + shadow,
    no blur) — must still *look* like glass via rim + radius + tint, just without refraction.
- Rim highlight in Compose: `Modifier.drawBehind` with a top gradient stroke (Compose
  `border()` only does solid colors); shadow via `Modifier.shadow(elevation, clip = true)`.
- Legacy XML screens (preference fragments, dialogs, TV overlays in `styles.xml`): phase-1
  treatment = translucent tinted backgrounds only, no blur. List them explicitly as a
  follow-up checklist so they don't get forgotten.

### Phase 4 — TV, legacy screens, a11y + perf audit (≈ 1–2 days)
- 10-foot UI: larger rim, stronger scrim, verify focus states visible on glass.
- Full accessibility + performance pass (§5), update `docs/FEATURES.md` theme list.

**Total ≈ 5–9 agent-days**, sequential. Each phase is independently shippable.

---

## 3. Motion & interaction spec

- **Entrance:** panels fade + `translateY(8px→0)` + blur-in (8px→0), 240–320ms ease-out.
- **Hover:** specular glint sweep (a `::after` diagonal white gradient translating across,
  0.45s), fill opacity +0.03.
- **Press:** `scale(.98)`, fill strengthens (simulates pressing through the liquid).
- **Theme switch:** 300ms transition on `background`, `backdrop-filter`, `border` — no flash.
- All of it gated behind `@media (prefers-reduced-motion: reduce)` → opacity-only.

---

## 4. What NOT to do (scope control)

- **No real refraction** (SVG `feDisplacementMap`, mesh warping, WebGL) in v1 — CSS can't
  do Apple's true lens distortion; blur + saturate + specular rim is the honest 90%.
- Don't change typography, brand red, or existing `premiere/noir/linen` and
  `Dark/Amoled/Light/Dracula/…` schemes — they stay byte-identical.
- Don't put glass on long-form reading surfaces (logcat, changelogs) — legibility > style.
- Don't blur video/poster thumbnails themselves — only chrome above them.

---

## 5. Acceptance criteria (Definition of Done)

- [ ] **Contrast:** all text on glass ≥ 4.5:1 (body) / ≥ 3:1 (large text & UI borders);
      verified over the *busiest* backdrop, not a blank screen. WCAG AA.
- [ ] **Fallbacks:** `prefers-reduced-transparency: reduce` and `prefers-contrast: more`
      → opaque surfaces; `prefers-reduced-motion` → no glint/blur-in.
- [ ] **Perf:** desktop scrolls at 60fps with glass chrome; Android holds frame budget on a
      mid-range device; TV mode has zero blur calls.
- [ ] **Additive:** every pre-existing theme renders exactly as before; `npm test` green.
- [ ] **Coverage list is complete:** desktop (topbar, modals, menus, cards, player
      overlay), Android (Compose screens + legacy XML checklist), landing, website.
- [ ] Screenshots of each surface (dark/light glass, over imagery) attached for UX review.

## 6. Risks to flag early

1. Glass over flat `#141414` = featureless gray → must ship backdrop imagery with it.
2. `backdrop-filter` cost scales with blurred area → sticky chrome only, never scroll bodies.
3. Haze adds an Android dependency (size + API-level behavior) → spike it in Phase 3 day 1.
4. Poster art behind text kills contrast → local scrims are mandatory, not optional.
