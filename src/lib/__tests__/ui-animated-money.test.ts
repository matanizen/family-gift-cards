import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/**
 * AnimatedMoney (NumberFlow balances): NumberFlow has no RTL locale
 * support, so the guard rails are structural — digits only through
 * NumberFlow in an LTR wrapper, currency symbol outside it in the
 * existing `formatMoney` DOM order, tabular numerals, and reduced
 * motion left at the library default (respect the preference).
 * The in-browser half is e2e/ui-numberflow-balances.spec.ts.
 */

const srcDir = new URL("../../", import.meta.url).pathname;
const read = (rel: string) => readFileSync(join(srcDir, rel), "utf8");

describe("AnimatedMoney NumberFlow wiring", () => {
  const src = read("components/ui/AnimatedMoney.tsx");

  it("digits are LTR, tabular, and formatted like formatMoney", () => {
    assert.match(src, /dir="ltr"/);
    assert.match(src, /tabular-nums/);
    assert.match(src, /locales="en-US"/);
    assert.match(src, /maximumFractionDigits: 2/);
    assert.doesNotMatch(src, /locales="he/);
  });

  it("currency symbol stays outside NumberFlow, DOM order unchanged", () => {
    assert.doesNotMatch(src, /prefix=|suffix=|style: "currency"/);
    const symbolAt = src.indexOf("<span>{symbol}</span>");
    const flowAt = src.indexOf("<NumberFlow");
    assert.ok(symbolAt > -1 && flowAt > symbolAt);
    assert.match(src, /flex-row-reverse/);
  });

  it("exact amount is carried as visually-hidden text, visual hidden from AT", () => {
    assert.match(src, /className="sr-only">\{formatMoney\(safeAmount, currency\)\}/);
    assert.match(src, /aria-hidden="true"/);
  });

  it("reduced motion is not overridden", () => {
    assert.doesNotMatch(src, /respectMotionPreference=\{false\}/);
    assert.doesNotMatch(src, /animated=\{false\}/);
  });

  it("live balance surfaces use it; checkout/history stay static", () => {
    for (const file of [
      "components/SmartBalancePanel.tsx",
      "components/VaultItemCard.tsx",
      "components/vault/VaultHeroCard.tsx",
      "components/vault/VaultFilterBar.tsx",
    ]) {
      assert.match(read(file), /<AnimatedMoney/, file);
    }
    assert.doesNotMatch(read("components/CashierCodeModal.tsx"), /AnimatedMoney/);
  });
});
