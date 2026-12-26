import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/**
 * Press feedback / hover gating (issue #66) and touch targets,
 * aria-pressed, focus-visible (issue #68) guards.
 *
 * The measurable, in-browser half (bounding boxes ≥44px, :active scale,
 * hover under emulated coarse pointer, Tab-walk outline) lives in
 * e2e/ui-press-touch-a11y.spec.ts; this suite pins the CSS/source
 * invariants that make those measurements pass, inside `npm run verify`.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
const srcDir = new URL("../../", import.meta.url).pathname;

function readSrc(rel: string): string {
  return readFileSync(join(srcDir, rel), "utf8");
}

function allTsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return allTsx(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

type Rgb = [number, number, number];

function hex(value: string): Rgb {
  const h = value.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function token(source: string, name: string): Rgb {
  const match = source.match(new RegExp(`${name}:\\s*(?:light-dark\\()?\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `token ${name} not found`);
  return hex(match[1]);
}

/** Selectors using :hover outside a (hover: hover) and (pointer: fine) block. */
function ungatedHoverSelectors(source: string): string[] {
  const offenders: string[] = [];
  const stack: string[] = [];
  let prelude = "";
  for (const ch of source.replace(/\/\*[\s\S]*?\*\//g, "")) {
    if (ch === "{") {
      stack.push(prelude.trim());
      prelude = "";
    } else if (ch === "}") {
      stack.pop();
      prelude = "";
    } else if (ch === ";") {
      prelude = "";
    } else {
      prelude += ch;
    }
    if (ch === "{") {
      const selector = stack[stack.length - 1];
      if (selector.includes(":hover")) {
        const gated = stack.some((level) =>
          level.includes("(hover: hover) and (pointer: fine)"),
        );
        // The @custom-variant definition itself is the gate, not a style.
        if (!gated && !selector.startsWith("@custom-variant")) {
          offenders.push(selector);
        }
      }
    }
  }
  return offenders;
}

describe("hover gating + press feedback (issue #66)", () => {
  it("redefines the Tailwind hover variant behind hover + fine pointer", () => {
    assert.match(
      css,
      /@custom-variant hover \{\s*@media \(hover: hover\) and \(pointer: fine\) \{\s*&:hover \{\s*@slot;/,
    );
  });

  it("no hand-written :hover rule applies on touch devices", () => {
    assert.deepEqual(ungatedHoverSelectors(css), []);
  });

  it("vault card scales on press, but not when an inner action is pressed", () => {
    assert.match(
      css,
      /\.vault-card:active:not\(:has\(button:not\(\.card-open\):active\)\) \{\s*transform: scale\(0\.98\);/,
    );
  });

  it("reduced motion: press is opacity-only, no scale anywhere", () => {
    // From the first reduced-motion block onward (several blocks now:
    // modal, press, view transitions, and the global floor from #69).
    const reduced = css.slice(
      css.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    assert.match(
      reduced,
      /\.vault-card:active:not\(:has\(button:not\(\.card-open\):active\)\) \{\s*transform: none;\s*opacity: var\(--opacity-press\);/,
    );
    assert.match(reduced, /:active \{\s*scale: none;\s*opacity: var\(--opacity-press\);/);
  });
});

describe("touch targets ≥44px (issue #68)", () => {
  it("base layer floors buttons, links, role=button and form fields at 44px", () => {
    assert.match(
      css,
      /:where\(button, \[role="button"\], summary, a\[href\]\) \{\s*min-height: 44px;\s*min-width: 44px;/,
    );
    assert.match(css, /select,\s*textarea\s*\) \{\s*min-height: 44px;/);
    // Checkbox/radio glyphs are exempt; their labels are the target.
    assert.match(css, /input:not\(\s*\[type="checkbox"\]/);
  });

  it("GlassButton xs/sm: 36px visual pill inside a 44px hit area", () => {
    const button = readSrc("components/ui/GlassButton.tsx");
    // Visual height may be 36px only because the button box (hit area)
    // stays 44px via HIT_HEIGHT + compact-hit/compact-visual.
    assert.match(button, /xs: "h-9 /);
    assert.match(button, /sm: "h-9 /);
    assert.match(button, /HIT_HEIGHT[\s\S]*xs: "h-11"/);
    assert.match(button, /compact-hit/);
    assert.match(button, /compact-visual/);
  });

  it("named small targets are explicitly 44px: modal close, clear-search, remove-tag, filters, sort", () => {
    assert.match(readSrc("components/ui/ModalSheet.tsx"), /h-11 w-11/);
    const header = readSrc("components/vault/VaultHeader.tsx");
    assert.match(header, /absolute left-0 top-1\/2 flex h-11 w-11/);
    assert.match(readSrc("components/forms/TagEditor.tsx"), /h-11 w-11/);
    const filters = readSrc("components/vault/VaultFilterBar.tsx");
    // Filter/tag chips: 44px hit box, slimmer visual pill inside.
    assert.equal(filters.match(/compact-hit min-h-11 shrink-0/g)?.length, 3);
    assert.ok((filters.match(/compact-visual inline-flex h-9/g)?.length ?? 0) >= 2);
    assert.ok((filters.match(/compact-visual inline-flex h-8/g)?.length ?? 0) >= 1);
    // Sort is a popover-menu button (not a native select): 44px hit
    // trigger with a 36px visual pill, 44px menu rows.
    assert.match(filters, /compact-hit inline-flex h-11/);
    assert.match(filters, /compact-visual control-pill inline-flex h-9/);
    assert.match(filters, /role="menuitemradio"/);
    assert.match(filters, /flex min-h-11 w-full items-center justify-between/);
  });
});

describe("aria-pressed + non-color cue (issue #68)", () => {
  it("every toggle/filter/picker exposes aria-pressed", () => {
    const expected: Array<[string, number]> = [
      ["components/vault/VaultFilterBar.tsx", 3], // voucher, doc, tag filters
      ["components/VaultItemCard.tsx", 1], // card tag filter
      ["components/AddItemModal.tsx", 1], // item-type picker
      ["components/detail/ItemCheckoutPassCard.tsx", 2], // barcode/QR picker
      ["components/CashierCodeModal.tsx", 1], // strip separators
      ["components/E2eeUpgradeWizardModal.tsx", 1], // show passphrase
      ["components/VaultLockScreen.tsx", 1], // show passphrase
      ["components/forms/SmartScanAttachmentPicker.tsx", 1], // mark removal
      ["components/ItemDetailSheet.tsx", 1], // mark used
      ["components/VaultSettingsModal.tsx", 1], // active household
    ];
    for (const [file, count] of expected) {
      assert.equal(
        readSrc(file).match(/aria-pressed=/g)?.length,
        count,
        `${file} aria-pressed count`,
      );
    }
  });

  it("tabs/radios/nav keep their native state semantics instead", () => {
    const all = allTsx(join(srcDir, "components"))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    assert.ok((all.match(/aria-selected=/g)?.length ?? 0) >= 8);
    assert.match(all, /role="radio"\s*\n\s*aria-checked=/);
    assert.ok((all.match(/aria-current=/g)?.length ?? 0) >= 2);
    assert.ok((all.match(/aria-expanded=/g)?.length ?? 0) >= 3);
  });

  it("filter pills ring inset so their scroll container cannot clip focus", () => {
    const filters = readSrc("components/vault/VaultFilterBar.tsx");
    // Compact visuals: ring hugs the inner pill with 1px offset, inside
    // the 44px hit box, so the scroll container cannot clip it.
    assert.ok((filters.match(/compact-hit/g)?.length ?? 0) >= 5);
    assert.match(css, /\.compact-hit:focus-visible > \.compact-visual \{[^}]*outline-offset: 1px;/);
    // #72: active pills are a soft tint now, so the default ≥3:1 focus
    // ring applies — the white outline was only for the opaque blue pill.
    assert.doesNotMatch(filters, /focus-visible:outline-white/);
    assert.equal(filters.match(/pill-active/g)?.length, 3);
  });

  it("active filters carry an underline, not color alone", () => {
    const filters = readSrc("components/vault/VaultFilterBar.tsx");
    assert.equal(
      filters.match(/underline decoration-2 underline-offset-4/g)?.length,
      3,
    );
  });
});

describe("focus-visible ≥3:1 + scroll margin (issue #68)", () => {
  it("one 3px focus ring token, no outline-none / faint ring utilities left", () => {
    assert.match(
      css,
      /:focus-visible \{\s*outline: 3px solid var\(--focus-ring\);\s*outline-offset: 2px;/,
    );
    for (const file of allTsx(srcDir)) {
      const source = readFileSync(file, "utf8");
      assert.doesNotMatch(source, /focus:outline-none/, file);
      assert.doesNotMatch(source, /focus:ring-brand/, file);
    }
  });

  it("focus ring is ≥3:1 on white, canvas, black and the dark card", () => {
    const light = token(css, "--focus-ring");
    for (const bg of ["#ffffff", "#edf2f8", "#000000"]) {
      assert.ok(
        ratio(light, hex(bg)) >= 3,
        `light ring on ${bg}: ${ratio(light, hex(bg)).toFixed(2)}:1`,
      );
    }
    // Single light-dark(light, dark) declaration (issue #69).
    const darkMatch = css.match(
      /--focus-ring:\s*light-dark\(#[0-9a-fA-F]{6},\s*(#[0-9a-fA-F]{6})\)/,
    );
    assert.ok(darkMatch, "dark --focus-ring not found");
    const dark = hex(darkMatch[1]);
    for (const bg of ["#ffffff", "#15202e", "#0a1018", "#000000"]) {
      assert.ok(
        ratio(dark, hex(bg)) >= 3,
        `dark ring on ${bg}: ${ratio(dark, hex(bg)).toFixed(2)}:1`,
      );
    }
    // Hero override: white ring on the lightest hero point.
    assert.match(css, /\.hero-surface :focus-visible \{\s*outline-color: #ffffff;/);
    assert.ok(ratio(hex("#ffffff"), hex("#0c5a68")) >= 3);
  });

  it("scroll padding clears the sticky header", () => {
    // 8.5rem since #70: the floating capsule reserves its expanded
    // height plus the floating inset (see .vault-header).
    assert.match(css, /scroll-padding-top: calc\(8\.5rem/);
    assert.match(css, /scroll-padding-top: 5\.5rem;/);
  });
});
