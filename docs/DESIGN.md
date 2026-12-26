# Design spec — family-gift-cards

Canonical design rules for this app, distilled 2026-12-26 from six official
design systems (Apple HIG, Microsoft Fluent 2, Ant Design, Material 3,
Atlassian Design System, IBM Carbon) and tailored to what this app actually
is: a Hebrew RTL, mobile-first PWA (iPhone Home Screen) for gift cards,
credits and documents, used at checkout counters. Legibility and touch
accuracy beat decoration.

How to read this document:

- Every rule names its source system and what that system actually says.
  Where systems disagree, the decision for this app is marked **Decision**
  with the reason.
- Status per rule: ✅ compliant today · ⚠️ gap (known, not yet fixed) ·
  📌 decision for new code.
- This spec references token **names** in `src/app/globals.css`, never copied
  values — `globals.css` stays the single source of truth for values, and
  the tests in `src/lib/__tests__/ui-*.test.ts` /
  `contrast-tokens.test.ts` enforce what they can.
- `.agents/rules/ui.md` is the short always-loaded version of this spec for
  coding agents; this file is the reasoning behind it. If they disagree,
  this file wins and `ui.md` should be fixed.
- Audit numbers below were measured on `main` at `ad9492d` (grep over
  `src/**/*.tsx` unless noted). They are a snapshot, not a quota.

What deliberately does **not** transfer from the sources: Ant Design's
24-column desktop grid and 14px desktop body size, Material's Android-first
emphasized motion set, Carbon's expressive/productive split. Each is noted
where it comes up so nobody re-imports it by accident.

---

## 1. Spacing

**Decision: one scale, 4px base with an 8px rhythm.**
Allowed steps (px): **2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48**.
The 2/6/10 steps are optical/compact exceptions (icon-to-label gaps, chip
padding), not layout rhythm. Layout spacing uses the 8px multiples
(8/16/24/32/40/48) plus 12/20 where a component is genuinely in between.

- Fluent 2 is built on a 4px base with the ramp
  0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 36, 40, 48, 52, 56, and calls
  2/6/10 optical exceptions. This app adopts that ramp trimmed at 48 —
  a phone vault screen has no use for 52/56 layout steps.
- Material 3 (8dp base, scale incl. 2/4/6/10/12/14), Atlassian (8px base;
  bands 0–8 compact, 12–24 UI, 32–80 layout) and Carbon (2/4/8/12/16/24/…)
  all agree the small end needs sub-8 steps; they disagree on whether the
  base is 4 or 8. Fluent's 4px base wins here because the codebase already
  lives on it (see audit) — renaming the base would change nothing visually.
- Page margin **16px** (compact width): Apple layout guidance is 16pt
  compact / 20pt regular; Atlassian's mobile grid is 2 columns, 12px
  gutter, 16px margin; Carbon's 2x grid uses 16px padding. All three land
  on 16 for this form factor. ✅ (`px-4` page shells.)
- Card padding **16px**, section spacing **24–32px** (Atlassian's UI band
  tops out at 24, layout band starts at 32 — sections are layout).
- Touch-target padding: Apple suggests ~12pt padding for bezeled controls
  and ~24pt for borderless ones. Use it when sizing icon buttons inside
  the 44px floor (§3).

⚠️ **Gap — no spacing tokens, and 14px is off-scale.** There are no
`--spacing-*` tokens; spacing is spelled with Tailwind utilities. Audit:
1,202 spacing utilities, 447 of them half-steps (37%) — the de-facto grid
is 2px, which the scale above legitimizes for 2/6/10. But `*-3.5` (14px,
71 uses) is **not** on the adopted scale (Material allows 14; Fluent,
Atlassian and Carbon do not). New code: do not add 14px spacing; use 12 or
16. Existing 14px uses are documented debt — no mass refactor, fix
opportunistically when touching the component. `gap-1.5` (6px, 99 uses)
is on-scale as a compact exception and stays.

## 2. Typography

**Decision: keep the existing HIG-anchored scale; stop inventing sizes.**
Tokens in `globals.css`: `--text-caption` (11), `--text-footnote` (13),
`--text-subhead` (15), `--text-headline` (17), `--text-balance`,
`--text-hero`, `--text-hero-lg`, plus stock Tailwind `text-xs` (12),
`text-sm` (14), `text-base` (16), `text-lg` (18), `text-xl` (20),
`text-2xl` (24). Arbitrary `text-[…]` sizes are already test-banned. ✅

- Apple HIG: iOS body is 17/22, minimum text size 11pt. Fluent 2's iOS
  ramp agrees: body 17/22, captions 12/16 and 13/18, titles 20/25, 22/28,
  28/34, 34/41. Our caption/footnote/headline tokens map onto that ramp;
  11px (`--text-caption`) is the floor — nothing smaller, ever, and only
  for dock labels / meta chips, never for information the user must act on.
- Material 3 body sizes are 16/24, 14/20, 12/16 with labels down to 11/16;
  Atlassian body is 16/24, 14/20, 12/16. Both support 14–16 as the
  working body range on mobile. Ant Design's 14/22 base is
  desktop-calibrated and does **not** transfer as a body-size argument;
  Carbon's productive 14 / expressive 16 split is the same warning.
- **Body guidance 📌:** primary reading text 15–17px (`text-subhead` /
  `text-base` / `text-headline`), secondary 13–14px, meta 11–12px.
  ⚠️ Audit: usage is inverted — `text-xs` 221, `text-caption` 134,
  `text-sm` 60, `text-base` 27, and the HIG tokens are rare
  (`text-footnote` 6, `text-subhead` 10, `text-headline` 2). The app reads
  smaller than its own scale intends. New screens start from the guidance
  above; shrinking to fit is a design smell, not a solution.
- **3–5 type sizes per screen** (Ant Design's restraint rule). Count
  distinct sizes on a screen before shipping; a sixth size needs a reason.
- **Amounts and codes are tabular.** Ant Design specifies tabular numerals
  for data; `--font-numeric` (Rubik, true `tnum`) + `tabular-nums` is the
  mechanism here, `--font-mono` for card codes. ✅ mechanism exists
  (27 uses); ⚠️ not every amount uses it — check when touching a balance.
- **Letter-spacing is 0 for Hebrew.** Tracking tuned for Latin
  (`tracking-tight`) tightens Hebrew letterforms it was never measured on.
  ⚠️ `tracking-tight` appears on Hebrew headings today (e.g. card titles,
  modal titles) — documented debt, remove opportunistically. Exceptions:
  mono card codes / PINs, where `tracking-wider/widest` aids digit
  grouping and stays.
- **Weights are roles:** `type-body` 400, `type-title` / `type-action` 600.
  ⚠️ Audit: raw `font-*` utilities outnumber the role utilities roughly
  2.5:1 (`font-semibold` 167, `font-medium` 52, `font-bold` 25 vs
  `type-*` 98). New code uses the roles; `font-bold` is for amounts/codes
  (data), not headings.
- Text must survive **200% enlargement** (Apple HIG) without clipping or
  overlap — prefer wrapping/truncation-with-full-value-accessible over
  fixed heights on text containers. ⚠️ Not systematically verified; check
  new screens at large Dynamic Type / browser zoom.
- Fonts: Heebo (Hebrew UI), Rubik (numerals), Geist Mono (codes). Apple
  ships an SF Hebrew; we do not use it — Heebo is the brand voice and
  renders consistently in the PWA across platforms. 📌

## 3. Touch targets

- **44×44px floor** for every tappable element. Apple HIG: 44×44pt default
  (28pt absolute minimum — a floor for dense toolbars, not a target to aim
  at). Fluent 2: 44 on iOS, 48 on Android. Carbon: icon touch targets
  ≥44. Atlassian publishes no official touch minimum (44 appears only as
  an example) — the other three settle it. ✅ Enforced in the base layer
  of `globals.css` (`min-height/min-width: 44px` on buttons, links,
  inputs), with `.compact-hit` wrappers where the visual is smaller than
  the hit area. Audit found no true sub-44 button in components — but
  utilities can override the floor (one segmented-control button sets
  `min-w-0` and relies on its layout width), so the floor is a default,
  not a proof. Review new small controls explicitly.
- **48px preferred** for primary rows and main actions (Material 3's 48dp
  touch target; its pointer target is 44). Full-width list rows, primary
  buttons and dock items should be ≥48 tall where the layout allows. 📌
- **≥8px between adjacent targets** (Material 3), more around destructive
  actions. Two 44px targets sharing an edge are one fat-finger away from
  the wrong action. 📌 (Not test-enforced; review-time check.)
- Icon-only buttons get a Hebrew accessible label. ✅ (existing rule)

## 4. Color and contrast

- **Semantic tokens only.** Colors are named by role (`--ink-muted`,
  `--surface-card`, `--brand-text`, status pairs) as single
  `light-dark()` declarations; components use the `--color-*` utilities.
  Fluent 2 (semantic alias tokens over raw values), Material 3, Atlassian
  and Carbon all specify the same layering. ✅
  ⚠️ Audit: ~103 raw `text-white/bg-white/text-black/bg-black` utilities
  remain, mostly white text on solid fills. There is no
  `--ink-on-brand` / scrim token yet; adding one is a proposed follow-up,
  not done here.
- **Contrast: 4.5:1** for text up to 17pt, **3:1** for large text
  (18pt+, or bold at larger sizes) and essential icons/graphics. Apple
  HIG, Fluent 2, Material 3, Atlassian (text under 24px needs 4.5) and
  Carbon all state this split; Carbon additionally asks 4.5:1 for icons
  and 3:1 for UI boundaries. Ant Design states a 7:1 aspiration for
  body/title text — noted, not adopted as a gate; our muted text passing
  4.5 with margin is the standard. ✅ Guarded by `contrast-tokens.test.ts`.
- **Worst-case backdrop rule:** text on a translucent, gradient or image
  surface must pass at the worst point it can sit over, not the average.
  Carbon: text on gradient/image must pass everywhere. Our glass/chrome
  tokens are already tuned and tested this way (chrome text ≥4.5 over
  opposite-luminance content scrolling beneath). ✅
- **Clustered containers separate by 3:1** from their background
  (Material 3) — a chip/pill cluster must read as a surface, via fill,
  border or shadow. ⚠️ Hairline borders alone are decorative-grade
  (~1.2–1.3:1; even `--border-strong` is only ~1.4–1.8:1); they separate
  only together with the fill/shadow. Do not
  rely on a hairline as the sole boundary of an interactive element.
- **Muted text surface restrictions 📌:** `--ink-muted` may sit on canvas,
  card, card-solid, subtle and chrome surfaces in both modes — this PR
  lightened the dark value so muted-on-subtle passes AA (was ≈4.15:1 on
  the four chip call sites: MobileHeaderMenu, VaultItemCard,
  VaultSettingsModal, VaultFilterBar; now ≥4.5 and test-guarded). Muted
  text does **not** go on brand/status solid fills or the hero gradient —
  those carry white or their paired token.
- ⚠️ **Whole-card opacity is a contrast bug.** Used/archived cards render
  at `opacity-60`, which drops muted text to ≈2.6:1 light / ≈2.9:1 dark — far below AA.
  De-emphasis must come from token choice (muted ink, desaturated fill),
  not from fading the whole subtree. Known gap, proposed follow-up;
  `opacity-60` on disabled buttons is a separate, accepted pattern
  (disabled controls are exempt from contrast minimums).
- `--gold-mark` on white is ≈2.16:1 — **decoration only** (logo slot,
  accents). Gold that carries text uses `--accent-gold` / `--gold-solid` /
  the hero pair, which pass. 📌
- Light, dark and increased-contrast are all first-class (Apple HIG:
  light + dark + increased contrast, semantic colors). ✅
  `prefers-contrast: more` and `prefers-reduced-transparency` overrides
  exist in `globals.css`; new tokens must define their behavior there too.

## 5. Liquid Glass / materials

- **Glass is the functional layer only** — navigation, tab/dock chrome,
  floating menus, sheet chrome. Never the content layer: card codes,
  balances, forms and lists sit on standard (solid or near-solid)
  material. Apple HIG is explicit: Liquid Glass belongs to controls and
  navigation floating above content. ✅ This is already the house rule
  (`.agents/rules/ui.md`) and the audit confirms glass fills are confined
  to chrome; content cards use `--surface-card` without backdrop blur.
- **Regular variant is the default.** The clear variant is only for glass
  over rich media, and then only with a **35% dark dimming layer** over
  bright content (Apple HIG). This app has no rich-media backdrop, so
  clear glass should not appear at all. 📌
- **Thicker material = better contrast** (Apple HIG). When chrome text is
  at risk, raise fill opacity before adding text shadows — if text needs
  a shadow to be readable over glass, it is in the wrong layer.
  `--glass-bg` (0.72/0.70) is the thinnest fill and is confined to the
  nav rail; anything carrying muted text uses `--chrome-bg` /
  `--glass-bg-elevated` / `--glass-bg-sheet` opacity levels. 📌
- Reduced transparency falls back to solid (existing
  `prefers-reduced-transparency` block). ✅ New glass surfaces must join
  that block.

## 6. Motion

**Decision: keep the three house tokens** — `--motion-fast` (160ms),
`--motion-base` (240ms), `--motion-slow` (320ms), with `--ease-house` and
`--ease-spring`. They sit inside every source's range:

- Ant Design motion tokens: 100/200/300ms for small/medium/large, exits
  faster than entrances.
- Material 3: the standard set (300 enter-emphasis-free / 250 enter /
  200 exit) is the fallback for iOS and web; the emphasized set
  (500/400/200) is **not** for iOS — do not import it.
- Atlassian: 50–600ms scale with named uses, exits 50–100ms shorter than
  entrances, animate transform/opacity only.
- Carbon: productive easing `cubic-bezier(0.2, 0, 0.38, 0.9)`, durations
  70–700ms, micro-interactions 90–120ms, stagger ~20ms steps capped at
  ~500ms total, reduced-motion alternatives required.
- Fluent 2 and Apple HIG guidance here is qualitative (no duration numbers
  were extracted from their pages for this spec — none are claimed).

Rules:

- **Exits are shorter than entrances** (Ant, Material, Atlassian agree).
  A sheet that enters in 340ms exits in 280ms; a toast enters in 260ms
  and exits in 180ms. ✅ in the modal/toast choreography.
- **Transform and opacity only** (Atlassian). Never animate width/height/
  padding/margin. The one exception is progress-bar width
  (`transition-progress`), where width *is* the data. ✅
- **Reduced motion is mandatory** (Fluent 2, Carbon, Apple): honor
  `prefers-reduced-motion`, no essential information by animation alone.
  ✅ Global handling exists in `globals.css`; new animations must be
  covered by it or add their own reduced variant.
- **Choreographed literals are documented exceptions, not a second
  scale.** Modal exit (280ms), backdrop (260ms), sheet enter (340ms),
  toast enter/exit (260/180ms), scroll-chrome (280ms) and view-transition
  stagger keep tuned literals because they are sequences, not component
  transitions. Their JS mirrors live in `src/lib/modal-motion.ts` and are
  test-guarded against the CSS. Component transitions use the three
  tokens — arbitrary `duration-[…]` stays test-banned. ✅
- ⚠️ **Press scale has no token.** Audit: `scale-95` ×14,
  `active:scale-[0.98]` ×5, `active:scale-[0.99]` ×6. Direction 📌:
  0.98 for cards/rows, 0.99 for large surfaces, 95 only for small round
  orbs — but until a `--press-scale-*` token exists this is convention,
  not enforcement. Proposed follow-up.
- Stagger, when used, follows Carbon: ~20ms steps, ≤500ms total. 📌

## 7. RTL and layout direction

- **Decision 📌: logical properties for all new code** —
  `margin-inline-start`, `padding-inline`, `inset-inline-start`,
  `text-align: start` (Tailwind: `ms-/me-/ps-/pe-/start-/end-/text-start`).
  Fluent 2 explicitly specifies right-alignment for RTL Hebrew; Carbon
  notes RTL mirroring of the grid. Logical properties make the mirroring
  automatic instead of hand-maintained.
- ⚠️ **Existing physical properties are documented debt.** Audit:
  ~43 physical utilities (`ml-/mr-/pl-/pr-/left-/right-`) vs ~7 logical,
  and `text-right` ×22 vs `text-start` ×1. In an RTL-only app these render
  correctly today, which is exactly why there is no mass refactor — but
  they are the reason the old `ui.md` rule ("no hard-coded left/right")
  and the code disagreed. New code follows the rule; touched code
  migrates opportunistically.
- Directional icons flip (back, chevrons, send); non-directional icons
  don't (clock, check). Numbers, card codes and barcodes stay LTR
  (`dir="ltr"` where needed). ✅ existing rule.
- Compact width is <600dp (Material 3 breakpoint language); this app is
  designed compact-first and stretches, not the reverse. 📌

## 8. Icons

- **Decision 📌: icon size scale 12 / 14 / 16 / 20 / 24px**
  (`h-3`, `h-3.5`, `h-4`, `h-5`, `h-6`). Carbon's icon sizes are
  16/20/24/32; we add 12/14 for dense meta rows and drop 32 (no surface
  here needs it). 16 is the default inline size, 20 for dock/primary
  actions, 12/14 only beside caption/footnote text.
- **18px is a legacy size, spelled one way.** Audit found it written both
  as `h-4.5 w-4.5` (16 uses) and arbitrary `h-[18px] w-[18px]` (6 pairs).
  This PR normalizes the arbitrary spelling to `h-4.5 w-4.5` (identical
  value). New code prefers 16 or 20; 18 remains only where a tile was
  tuned around it. Arbitrary icon sizes (`h-[…px]`) are banned in new
  code, same spirit as the arbitrary text/radius bans. 📌
- Essential icons meet 3:1 against their surface (Fluent 2 / Material 3);
  Carbon asks 4.5:1 for icons — aim for Carbon where the icon is the only
  label, 3:1 is the floor. Icon touch area still obeys §3 regardless of
  glyph size.

## 9. Radius, elevation, layering, alpha

- **Radius: exactly three steps** — `--radius-control` (14),
  `--radius-card` (22), `--radius-sheet` (30), plus `rounded-full` for
  pills/orbs (a shape, not a step). Test-enforced. ✅ No source system
  mandates these values; the discipline (few steps, named by role) is the
  transferable part.
- **Elevation: three shadows** — `--shadow-card`, `--shadow-raised`,
  `--shadow-overlay`. Test-enforced. ✅
- ⚠️ **Z-index has no layer scale.** Audit: 9 arbitrary `z-[…]` values.
  Direction 📌: content < sticky chrome < dock < sheet/dialog < toast,
  in that order, whatever numbers a future token set assigns. Proposed
  follow-up; do not invent new arbitrary values without checking the
  existing ones.
- ⚠️ **Alpha is a zoo.** Audit: ~233 alpha-modifier uses; disabled
  opacity splits across 40/50/60 (4/25/18 uses) while the semantic
  `opacity-disabled/muted/hover` utilities exist but are barely used.
  Direction 📌: disabled = `opacity-disabled` (0.5) for new code;
  alpha modifiers snap to 10-point steps except the documented
  contrast-tuned exceptions already noted in `globals.css`.

## 10. Checkout mode

Unchanged and non-negotiable: barcode/QR presentation is maximum size,
maximum contrast (`--surface-code` / `--ink-code` in both modes), no
glass, no animation over the code. No source system overrides a scanner's
quiet zone. ✅

---

## Audit snapshot (main @ ad9492d, 2026-12-26)

Measured before this PR; counts are grep occurrences in `src/**/*.tsx`.

| Area | Finding | Status |
| --- | --- | --- |
| Tokens | All in `globals.css`, semantic `light-dark()` pairs, test-enforced bans on arbitrary text/radius/shadow/duration | ✅ strong |
| Touch | 44px base-layer floor + compact-hit wrappers; no sub-44 button found | ✅ |
| Contrast | Guarded pairs pass AA; dark muted-on-subtle ≈4.15:1 at 4 chip sites | fixed in this PR |
| Contrast | Whole-card `opacity-60` drops muted text to ≈2.6–2.9:1 | ⚠️ follow-up |
| Spacing | No tokens; 1,202 utilities, 37% half-steps; 14px ×71 off adopted scale | ⚠️ debt, §1 |
| Type | `text-xs` 221 + caption 134 dominate; HIG tokens rare; `font-*` 244 vs `type-*` 98 | ⚠️ §2 |
| Icons | 12/14/16/18/20 untokenized; 18px spelled two ways | spelling fixed in this PR |
| Motion | 160/240/320 tokens; press scale untokenized (95/0.98/0.99) | ⚠️ §6 |
| Motion | Toast CSS exit 180ms vs JS `TOAST_EXIT_MS` 220ms mismatch; modal constants unguarded mirrors | fixed in this PR |
| RTL | Physical ~43 vs logical ~7; `text-right` 22 vs `text-start` 1 | ⚠️ debt, §7 |
| Layering/alpha | 9 arbitrary z-indexes; ~233 alpha uses; disabled 40/50/60 split | ⚠️ §9 |
| Rules coverage | `ui.md` glob missed `src/app/**/*.tsx` (12 files) | fixed in this PR |

## Proposed follow-ups (not in this PR)

1. Used/archived card de-emphasis without whole-card opacity (§4).
2. `--ink-on-brand` / scrim tokens to retire raw white/black utilities (§4).
3. `--press-scale-*` tokens + migrate the three press values (§6).
4. Z-index layer tokens (§9).
5. Disabled-opacity consolidation onto `opacity-disabled` (§9).
6. Opportunistic: 14px spacing, `tracking-tight` on Hebrew, physical RTL
   utilities, amount tabular-nums coverage (§1, §2, §7).

## Sources

Official pages read for this spec (2026-12-26). Only claims actually found
on these pages are cited above; where a system's page could not be
extracted for a topic, this spec says so instead of guessing.

- **Apple Human Interface Guidelines** — https://developer.apple.com/design/human-interface-guidelines/
  (Layout, Materials / Liquid Glass, Typography, Color, Accessibility
  topics; layout margins via Apple Q&A. Motion/Layout/Color detail pages
  could not be fully extracted — no Apple duration numbers are claimed.)
- **Microsoft Fluent 2** — https://fluent2.microsoft.design/
  (Layout/spacing, Typography, Color/contrast, Motion topics.)
- **Ant Design** — https://ant.design/docs/spec/introduce
  (Layout, Font, Motion, Color topics.)
- **Material Design 3** — https://m3.material.io/
  (Layout/spacing, Typography, Color/contrast, Motion topics.)
- **Atlassian Design System** — https://atlassian.design/
  (Spacing, Typography, Color/contrast, Motion topics.)
- **IBM Carbon Design System** — https://carbondesignsystem.com/
  (Spacing, Typography, Color/contrast, Motion, Iconography topics.)
