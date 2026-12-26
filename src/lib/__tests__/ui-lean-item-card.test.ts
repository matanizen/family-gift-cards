import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

/**
 * Lean item card (approved before/after mockup, 2026-12-26): the existing
 * card design stays exactly as-is, only duplicated/detail-level
 * information leaves the list card. Everything removed here remains
 * in the detail sheet (original amount, full expiry, attachments,
 * tags, reference number, code).
 */

const srcDir = new URL("../../", import.meta.url).pathname;
const card = readFileSync(join(srcDir, "components/VaultItemCard.tsx"), "utf8");

describe("lean item card", () => {
  it("does not render detail-level fields on the list card", () => {
    assert.doesNotMatch(card, /מתוך/);
    assert.doesNotMatch(card, /ללא תפוגה/);
    assert.doesNotMatch(card, /labelSingular/);
    assert.doesNotMatch(card, /attachments\.length/);
    assert.doesNotMatch(card, /referenceNumber/);
    assert.doesNotMatch(card, /visibleTags/);
  });

  it("does not render the raw code text, keeps barcode and copy actions", () => {
    assert.doesNotMatch(card, /\{code\}\n\s*<\/span>/);
    assert.match(card, /id=\{`quick-barcode-\$\{item\.id\}`\}/);
    assert.match(card, /id=\{`copy-code-\$\{item\.id\}`\}/);
  });

  it("shows expiry only when expired or within 30 days", () => {
    assert.match(card, /daysLeft <= 30/);
    assert.match(card, /עוד \$\{daysLeft\} ימים/);
    assert.doesNotMatch(card, /formatHebrewDate/);
  });
});
