---
trigger: glob
globs: "src/components/**, **/src/components/**, src/app/**/*.tsx, **/src/app/**/*.tsx, src/app/globals.css, **/src/app/globals.css"
description: "UI rules: Liquid Glass only on the navigation layer, WCAG AA contrast, 44px touch targets, Hebrew RTL, reduced motion/transparency, modal focus traps."
---

# UI rules

Applies to `src/components/**`, `src/app/**/*.tsx` and
`src/app/globals.css`. This is a Hebrew RTL, mobile-first PWA used at
checkout counters — legibility and touch accuracy beat decoration.

This file is the short version. The canonical spec — spacing scale, type
guidance, contrast/backdrop rules, motion tokens, icon sizes, RTL debt,
and the source system behind each rule — is `docs/DESIGN.md`. Read it
before adding a token, a size, or a new pattern; if this file and
`docs/DESIGN.md` disagree, DESIGN.md wins.

- **Liquid Glass is for the navigation layer only.** Glass/translucency/
  blur belong to headers, tab bars, floating menus, and sheets' chrome —
  never behind content: card codes, balances, forms, and lists sit on
  solid, high-contrast surfaces. If text needs a shadow to be readable
  over glass, it's in the wrong layer.
- **Contrast: WCAG AA.** Body text ≥ 4.5:1 against its actual background
  (check over the lightest part of any gradient/image), large text and
  essential icons ≥ 3:1. Muted/secondary text still has to pass.
- **Touch targets ≥ 44×44px**, with enough spacing that adjacent targets
  (especially destructive ones) can't be fat-fingered. Icon-only buttons
  get an accessible label in Hebrew.
- **RTL first.** Layout with logical properties (`margin-inline-start`,
  `padding-inline`, `inset-inline`, `text-align: start`) — no hard-coded
  left/right for anything directional. Icons that imply direction (back,
  chevrons, send) flip; icons that don't (clock, check) don't. Numbers,
  card codes, and barcodes stay LTR (`dir="ltr"` where needed).
- **Respect reduced motion and transparency.** Honor
  `prefers-reduced-motion` (no essential information conveyed by animation
  alone; transitions become instant/fade) and `prefers-reduced-transparency`
  (glass surfaces fall back to solid). Check both before shipping new
  effects.
- **Modals trap focus.** Opening a modal/sheet moves focus into it, Tab
  cycles inside, Esc closes, focus returns to the opener on close, and
  background content is inert/`aria-hidden`. Use the existing modal
  primitives instead of hand-rolling a new one.
- **Checkout mode is sacred.** Barcode/QR presentation stays maximum size,
  maximum contrast, no glass, no animation over the code.
- **Reuse before inventing.** Check `src/components/ui/` and existing
  patterns (sheets, forms, cards) before adding a new component or style
  token; match existing spacing/radius/typography scales.
