import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { nextMenuIndex, nextTabIndex } from "@/lib/aria-keyboard";

/**
 * Forms & ARIA (issue #74). Pure keyboard math is tested directly;
 * source invariants pin the wiring. The measured in-browser half
 * (skip link focus, tab/menu arrows, error association, icon
 * aria-hidden, 200% font scaling) lives in e2e/ui-forms-aria.spec.ts.
 */

const srcDir = new URL("../../", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(srcDir, rel), "utf8");

function allTsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return allTsx(full);
    return entry.name.endsWith(".tsx") ? [full] : [];
  });
}
const tsx = allTsx(srcDir).map((file) => ({
  file: file.split("/src/")[1],
  source: readFileSync(file, "utf8"),
}));

describe("aria keyboard math (#74)", () => {
  it("tablist arrows wrap, RTL-reversed; Home/End jump", () => {
    // RTL: first tab is rightmost, ArrowLeft = next.
    assert.equal(nextTabIndex("ArrowLeft", 0, 3, true), 1);
    assert.equal(nextTabIndex("ArrowLeft", 2, 3, true), 0);
    assert.equal(nextTabIndex("ArrowRight", 0, 3, true), 2);
    assert.equal(nextTabIndex("ArrowRight", 0, 3, false), 1);
    assert.equal(nextTabIndex("ArrowLeft", 0, 3, false), 2);
    assert.equal(nextTabIndex("Home", 2, 3, true), 0);
    assert.equal(nextTabIndex("End", 0, 3, true), 2);
    assert.equal(nextTabIndex("Tab", 0, 3, true), null);
    assert.equal(nextTabIndex("ArrowLeft", -1, 3, true), null);
  });

  it("menu arrows wrap; from nowhere Down=first, Up=last", () => {
    assert.equal(nextMenuIndex("ArrowDown", 0, 4), 1);
    assert.equal(nextMenuIndex("ArrowDown", 3, 4), 0);
    assert.equal(nextMenuIndex("ArrowUp", 0, 4), 3);
    assert.equal(nextMenuIndex("ArrowDown", -1, 4), 0);
    assert.equal(nextMenuIndex("ArrowUp", -1, 4), 3);
    assert.equal(nextMenuIndex("Home", 2, 4), 0);
    assert.equal(nextMenuIndex("End", 1, 4), 3);
    assert.equal(nextMenuIndex("Escape", 1, 4), null);
  });
});

describe("forms & aria wiring (#74)", () => {
  it("every tablist has the keyboard handler and roving tabindex", () => {
    const tablists = tsx.filter(({ source }) =>
      source.includes('role="tablist"'),
    );
    assert.ok(tablists.length >= 4, "expected the four segmented tablists");
    for (const { file, source } of tablists) {
      assert.match(source, /onKeyDown=\{onTabListKeyDown\}/, file);
      const tabs = source.match(/role="tab"/g)?.length ?? 0;
      const roving = source.match(/tabIndex=\{[^}]*\? 0 : -1\}/g)?.length ?? 0;
      assert.equal(roving, tabs, `${file}: roving tabindex per tab`);
    }
  });

  it("header menu is fully keyboard-operable", () => {
    const menu = read("components/MobileHeaderMenu.tsx");
    assert.match(menu, /onMenuKeyDown\(e\)/);
    assert.match(menu, /focusMenuItem\(menuRef\.current, which\)/);
    assert.match(menu, /triggerRef\.current\?\.focus\(\)/);
  });

  it("skip link targets a main landmark on every screen shell", () => {
    assert.match(read("app/layout.tsx"), /href="#main-content"/);
    for (const file of [
      "components/VaultWorkspace.tsx",
      "components/ui/PageShell.tsx",
      "components/VaultLockScreen.tsx",
      "app/error.tsx",
    ]) {
      assert.match(read(file), /id="main-content"/, file);
    }
  });

  it("FormField associates errors; PIN opens the numeric keyboard", () => {
    const glass = read("components/ui/GlassInput.tsx");
    assert.match(glass, /"aria-invalid": error \? true : undefined/);
    assert.match(glass, /"aria-describedby"/);
    assert.match(glass, /role="alert"/);
    const pin = read("components/forms/BalanceItemFields.tsx");
    assert.match(pin, /id="input-pin"[\s\S]{0,200}inputMode="numeric"/);
    // Gift-card PIN is not an OTP — no one-time-code autofill.
    assert.doesNotMatch(pin, /one-time-code/);
  });

  it("known error surfaces are programmatically associated", () => {
    for (const [file, id] of [
      ["components/VaultLockScreen.tsx", "vault-unlock-error"],
      ["components/SmartBalancePanel.tsx", "deduct-balance-error"],
      ["components/SmartBalancePanel.tsx", "set-balance-error"],
      ["components/SmartBalancePanel.tsx", "ai-sync-error"],
    ] as const) {
      const source = read(file);
      assert.match(
        source,
        new RegExp(`aria-describedby=\\{[^}]*"${id}"`),
        `${file} ${id}`,
      );
      assert.match(source, /aria-invalid=/, file);
    }
  });

  it("no role=button wrappers; card opens via a real button", () => {
    const offenders = tsx
      .filter(({ source }) => source.includes('role="button"'))
      .map(({ file }) => file);
    assert.deepEqual(offenders, []);
    assert.match(read("components/VaultItemCard.tsx"), /card-open pointer-events-none absolute/);
  });

  it("decorative icons stay hidden: no icon gets an accessible name", () => {
    // lucide-react renders aria-hidden="true" unless an a11y prop is
    // passed; passing aria-label/title to an icon would un-hide it.
    const offenders: string[] = [];
    for (const { file, source } of tsx) {
      for (const match of source.matchAll(
        /<([A-Z][A-Za-z0-9]*)\b[^>]*\b(aria-label|title)=/g,
      )) {
        // Buttons/components legitimately carry labels; lucide icons
        // are imported from lucide-react in the same file.
        const iconImport = new RegExp(
          `\\b${match[1]}\\b[^;]*from "lucide-react"`,
          "s",
        );
        if (iconImport.test(source)) offenders.push(`${file}: ${match[1]}`);
      }
    }
    assert.deepEqual(offenders, []);
  });

  it("type scale is rem-based with an unpinned root size", () => {
    const css = read("app/globals.css");
    assert.match(css, /html \{\n(?:.*\n)*?\s*font-size: 100%;/);
    assert.doesNotMatch(css, /font-size:\s*[\d.]+px/);
  });
});
