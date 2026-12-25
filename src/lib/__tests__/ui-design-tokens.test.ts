import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/**
 * Design tokens (issue #73): radius/type/shadow/motion scales exist and
 * components actually use them — no arbitrary radii, no stock radius or
 * shadow steps, no `transition-all`, no arbitrary text sizes, and the
 * bg-card alpha zoo consolidated to two values. The measured in-browser
 * half (computed radius/duration/easing on real elements) lives in
 * e2e/ui-design-tokens.spec.ts.
 */

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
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
  file: file.split("/src/")[1],
  source: readFileSync(file, "utf8"),
}));

function offenders(pattern: RegExp): string[] {
  const found: string[] = [];
  for (const { file, source } of tsxFiles) {
    for (const match of source.matchAll(pattern)) {
      found.push(`${file}: ${match[0]}`);
    }
  }
  return found;
}

describe("design tokens (#73)", () => {
  it("defines exactly three radius steps (14/22/30) plus full", () => {
    const radii = [...css.matchAll(/--radius-([\w-]+):\s*([\d.]+)rem;/g)].map(
      ([, name, rem]) => [name, parseFloat(rem) * 16] as const,
    );
    assert.deepEqual(radii, [
      ["control", 14],
      ["card", 22],
      ["sheet", 30],
    ]);
  });

  it("defines shadow, easing and duration tokens", () => {
    for (const token of [
      "--shadow-card:",
      "--shadow-raised:",
      "--shadow-overlay:",
      "--ease-house: cubic-bezier(0.22, 1, 0.36, 1);",
      "--ease-spring:",
      "--motion-fast: 160ms;",
      "--motion-base: 240ms;",
      "--motion-slow: 320ms;",
    ]) {
      assert.ok(css.includes(token), `missing token ${token}`);
    }
    // Curves are spelled out only in the token definitions (+ comments).
    const curveUses = css
      .split("\n")
      .filter(
        (line) =>
          line.includes("cubic-bezier(") &&
          !line.includes("--ease-") &&
          !line.trimStart().startsWith("*"),
      );
    assert.deepEqual(curveUses, []);
  });

  it("components use only token radii (no arbitrary or stock steps)", () => {
    assert.deepEqual(
      offenders(/rounded(?:-[a-z]+)?-\[[^\]]+\]/g),
      [],
      "arbitrary radius remains",
    );
    assert.deepEqual(
      offenders(
        /(?<![\w-])rounded-(?:none|xs|sm|md|lg|xl|2xl|3xl|4xl)(?![\w-])/g,
      ),
      [],
      "stock radius step remains",
    );
    const used = new Set(
      tsxFiles.flatMap(({ source }) =>
        [...source.matchAll(/rounded-([\w-]+)/g)].map((m) => m[1]),
      ),
    );
    for (const step of used) {
      assert.ok(
        ["control", "card", "sheet", "full", "t-sheet"].includes(step),
        `unexpected radius step rounded-${step}`,
      );
    }
  });

  it("components use only token shadows", () => {
    assert.deepEqual(
      offenders(
        /(?<![\w-])shadow-(?:2xs|xs|sm|md|lg|xl|2xl|inner)(?![\w-])/g,
      ),
      [],
    );
    assert.deepEqual(offenders(/shadow-\[[^\]]+\]/g), []);
  });

  it("no transition-all and no numeric duration utilities remain", () => {
    assert.deepEqual(offenders(/transition-all/g), []);
    assert.deepEqual(offenders(/duration-\d+/g), []);
    // The explicit-property replacements exist and stay layout-free.
    const control = css.match(/@utility transition-control \{([^}]+)\}/);
    assert.ok(control, "transition-control utility missing");
    assert.doesNotMatch(control[1], /width|height|padding|margin/);
    assert.match(control[1], /var\(--motion-fast\)/);
    assert.match(control[1], /var\(--ease-house\)/);
  });

  it("no arbitrary text sizes; bg-card alpha consolidated to 80/90", () => {
    assert.deepEqual(offenders(/text-\[[\d.]+(?:px|rem)\]/g), []);
    const alphas = new Set(
      tsxFiles.flatMap(({ source }) =>
        [...source.matchAll(/bg-card\/(\d+)/g)].map((m) => m[1]),
      ),
    );
    assert.deepEqual([...alphas].sort(), ["80", "90"]);
  });
});
