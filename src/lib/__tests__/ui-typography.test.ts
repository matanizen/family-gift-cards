import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/**
 * Typography (issue #67): true tabular figures, one variable Heebo,
 * 11px floor, type tokens instead of arbitrary sizes.
 *
 * The measurable in-browser half (equal digit advance widths under
 * `tabular-nums`, dock label ≥11px) lives in e2e/ui-typography.spec.ts;
 * this suite pins the source invariants inside `npm run verify`.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
const layout = readFileSync(
  new URL("../../app/layout.tsx", import.meta.url),
  "utf8",
);
const srcDir = new URL("../../", import.meta.url).pathname;

function allTsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return allTsx(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}

const tsxFiles = allTsx(srcDir).map((file) => ({
  file,
  source: readFileSync(file, "utf8"),
}));

describe("typography (#67)", () => {
  it("loads Heebo as one variable font, not static weights", () => {
    const heebo = layout.match(/const heebo = Heebo\(\{([^}]+)\}\)/);
    assert.ok(heebo, "Heebo config not found");
    assert.doesNotMatch(heebo[1], /weight\s*:/, "static weights regress payload");
    assert.match(heebo[1], /subsets: \["hebrew", "latin"\]/);
  });

  it("loads Rubik variable (latin) for tabular numeric contexts", () => {
    const rubik = layout.match(/const rubik = Rubik\(\{([^}]+)\}\)/);
    assert.ok(rubik, "Rubik config not found");
    assert.doesNotMatch(rubik[1], /weight\s*:/);
    assert.match(rubik[1], /subsets: \["latin"\]/);
    assert.match(layout, /\$\{rubik\.variable\}/);
  });

  it("routes tabular-nums to the numeric font, sparing mono card codes", () => {
    assert.match(css, /--font-numeric:\s*var\(--font-rubik\)/);
    const rule = css.match(/\.tabular-nums:not\(\.font-mono\)\s*\{([^}]+)\}/);
    assert.ok(rule, "tabular-nums override missing");
    assert.match(rule[1], /font-family:\s*var\(--font-numeric\)/);
    assert.match(rule[1], /font-variant-numeric:\s*tabular-nums/);
  });

  it("defines type tokens with an 11px floor", () => {
    const tokens = [...css.matchAll(/--text-([\w-]+):\s*([\d.]+)rem;/g)];
    assert.ok(tokens.length >= 6, "type scale tokens missing");
    for (const [, name, rem] of tokens) {
      assert.ok(
        parseFloat(rem) * 16 >= 11,
        `--text-${name} is below the 11px floor`,
      );
    }
    const caption = css.match(/--text-caption:\s*([\d.]+)rem;/);
    assert.ok(caption && parseFloat(caption[1]) * 16 === 11);
  });

  it("has no arbitrary text sizes and nothing below 11px in components", () => {
    const offenders: string[] = [];
    for (const { file, source } of tsxFiles) {
      for (const match of source.matchAll(/text-\[([\d.]+)(px|rem)\]/g)) {
        offenders.push(`${file.split("/src/")[1]}: ${match[0]}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("keeps dock labels at the caption token (≥11px)", () => {
    const dock = tsxFiles.find(({ file }) => file.endsWith("VaultBottomDock.tsx"));
    assert.ok(dock);
    assert.match(dock.source, /text-caption/);
    assert.doesNotMatch(dock.source, /text-\[10px\]/);
  });
});
