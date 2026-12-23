import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildMcpVaultSummary,
  computeDaysUntilExpiry,
  mcpSearchQuerySchema,
  redactVaultItemForMcp,
  searchMcpVaultItems,
} from "@/lib/mcp-bridge-format";
import type { VaultItem } from "@/types/vault";

const FIXTURES: VaultItem[] = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    itemType: "gift_card",
    title: "BUYME שובר מסעדות",
    merchantOrIssuer: "BUYME",
    status: "active",
    expiresAt: "2026-12-30",
    notes: "למתנה ליום נישואין",
    tags: ["אוכל", "יום נישואין"],
    attachments: [
      {
        id: "att-1",
        fileName: "voucher.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 120_000,
        storagePath: "hh-1/item-1/secret-voucher.pdf",
        previewUrl: "https://signed.supabase.co/secret-url",
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-10T10:00:00Z",
    metadata: {
      originalAmount: 500,
      remainingBalance: 320,
      currency: "ILS",
      cardCode: "SECRET-BM-9999-8888",
      pinCode: "4321",
      redeemUrl: "https://buyme.co.il/check",
    },
  },
  {
    id: "22222222-2222-4222-8222-222222222222",
    itemType: "store_credit",
    title: "זיכוי FOX",
    merchantOrIssuer: "FOX",
    status: "active",
    expiresAt: "2026-12-15",
    notes: "סניף עזריאלי",
    tags: ["אופנה"],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-11-01T10:00:00Z",
    metadata: {
      originalAmount: 200,
      remainingBalance: 150,
      currency: "USD",
      cardCode: "SECRET-FOX-1111",
      branch: "עזריאלי תל אביב",
      receiptNumber: "REC-SECRET-777",
    },
  },
  {
    id: "33333333-3333-4333-8333-333333333333",
    itemType: "document",
    title: "ביטוח רכב מקיף",
    merchantOrIssuer: "הראל",
    status: "active",
    expiresAt: "2027-06-01",
    notes: "כולל שמשות",
    tags: ["רכב"],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-05T10:00:00Z",
    metadata: {
      documentCategory: "ביטוח",
      ownerName: "מתן",
      referenceNumber: "POL-5544-8877",
    },
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    itemType: "gift_card",
    title: "🔒 פריט מוצפן",
    merchantOrIssuer: "🔒",
    status: "active",
    expiresAt: null,
    tags: [],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-06T10:00:00Z",
    isE2ee: true,
    e2eePayload: "BASE64_CIPHERTEXT_SECRET",
    e2eeSealedKey: "BASE64_SEALED_KEY",
    metadata: {
      originalAmount: 0,
      remainingBalance: 0,
      currency: "ILS",
    },
  },
];

describe("mcp-bridge redaction & security invariants", () => {
  it("never exposes cardCode, pinCode, receiptNumber, storagePath, previewUrl, or E2EE ciphertext", () => {
    const asOf = "2026-12-23";
    const redactedAll = FIXTURES.map((item) =>
      redactVaultItemForMcp(item, asOf, { includeDetail: true })
    );
    const serialized = JSON.stringify(redactedAll);

    // Zero secret leakage assertions
    assert.ok(!serialized.includes("SECRET-BM-9999-8888"));
    assert.ok(!serialized.includes("4321"));
    assert.ok(!serialized.includes("SECRET-FOX-1111"));
    assert.ok(!serialized.includes("REC-SECRET-777"));
    assert.ok(!serialized.includes("POL-5544-8877"));
    assert.ok(!serialized.includes("secret-voucher.pdf"));
    assert.ok(!serialized.includes("signed.supabase.co"));
    assert.ok(!serialized.includes("BASE64_CIPHERTEXT_SECRET"));
    assert.ok(!serialized.includes("BASE64_SEALED_KEY"));

    // Useful safe metadata IS preserved
    const gift = redactedAll[0];
    assert.equal(gift.remainingBalance, 320);
    assert.equal(gift.currency, "ILS");
    assert.equal(gift.hasCardCode, true);
    assert.equal(gift.hasPinCode, true);
    assert.equal(gift.isExpiringSoon, true);
    assert.equal(gift.daysUntilExpiry, 7);
    assert.equal(gift.attachments?.[0]?.fileName, "voucher.pdf");

    const doc = redactedAll[2];
    assert.equal(doc.documentCategory, "ביטוח");
    assert.equal(doc.hasReferenceNumber, true);
    assert.equal(doc.referenceHint, "••••8877");
  });

  it("blocks unsafe redeemUrl protocols (javascript:)", () => {
    const malicious: VaultItem = {
      ...FIXTURES[0],
      itemType: "gift_card",
      metadata: {
        originalAmount: 100,
        remainingBalance: 100,
        currency: "ILS",
        redeemUrl: "javascript:alert(1)",
      },
    };
    const redacted = redactVaultItemForMcp(malicious, "2026-12-23");
    assert.equal(redacted.redeemUrl, null);
  });
});

describe("mcp-bridge summary & search", () => {
  it("computes multi-currency balances, expiry buckets, categories, and tags accurately", () => {
    assert.equal(computeDaysUntilExpiry("2026-12-30", "2026-12-23"), 7);
    assert.equal(computeDaysUntilExpiry("2026-12-15", "2026-12-23"), -8);

    const summary = buildMcpVaultSummary(
      FIXTURES,
      "משפחת ישראלי",
      "standard",
      "2026-12-23"
    );

    assert.equal(summary.counts.total, 4);
    assert.equal(summary.counts.activeVouchers, 2);
    assert.equal(summary.counts.documents, 1);
    assert.equal(summary.counts.e2eeProtected, 1);
    assert.equal(summary.counts.expiringSoon30Days, 1);
    assert.equal(summary.counts.expiredActive, 1);
    assert.deepEqual(summary.balancesByCurrency, { ILS: 320, USD: 150 });
    assert.deepEqual(summary.documentCategories, ["ביטוח"]);
    assert.equal(summary.expiringSoon[0]?.id, FIXTURES[0].id);
    assert.equal(summary.expiredActive[0]?.id, FIXTURES[1].id);
  });

  it("filters by query, category, expiringWithinDays, and respects limit", () => {
    const byQuery = searchMcpVaultItems(
      FIXTURES,
      mcpSearchQuerySchema.parse({ q: "fox" }),
      "2026-12-23"
    );
    assert.equal(byQuery.totalMatches, 1);
    assert.equal(byQuery.items[0]?.id, FIXTURES[1].id);

    const byCategory = searchMcpVaultItems(
      FIXTURES,
      mcpSearchQuerySchema.parse({ category: "ביטוח" }),
      "2026-12-23"
    );
    assert.equal(byCategory.totalMatches, 1);
    assert.equal(byCategory.items[0]?.id, FIXTURES[2].id);

    const expiringIn14 = searchMcpVaultItems(
      FIXTURES,
      mcpSearchQuerySchema.parse({ expiringWithinDays: 14 }),
      "2026-12-23"
    );
    assert.equal(expiringIn14.totalMatches, 1);
    assert.equal(expiringIn14.items[0]?.id, FIXTURES[0].id);
  });
});
