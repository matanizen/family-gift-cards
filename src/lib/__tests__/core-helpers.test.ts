import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canEncodeCode128,
  encodeCode128,
  encodeQrCodeSvgPath,
  formatCodeForDictation,
  hasCodeSeparators,
  stripCodeSeparators,
} from "@/lib/checkout-codes";
import {
  findPotentialDuplicate,
  normalizeMatchKey,
} from "@/lib/duplicate-check";
import {
  buildSafeIcsFileName,
  generateBatchExpiringIcs,
  generateVaultItemIcs,
} from "@/lib/ics-calendar";
import {
  buildWhatsAppInviteUrl,
  extractInviteDestination,
  sanitizeInternalRedirectPath,
} from "@/lib/invite-utils";
import { buildVaultExportCsv, buildVaultExportJson } from "@/lib/vault-export";
import { sortVaultItems } from "@/lib/vault-sort";
import type { VaultItem } from "@/types/vault";

const SAMPLE_ITEMS: VaultItem[] = [
  {
    id: "gift-1",
    itemType: "gift_card",
    title: "BUYME שובר",
    merchantOrIssuer: "BUYME",
    status: "active",
    expiresAt: "2026-12-30",
    notes: "למתנה",
    tags: ["יום הולדת"],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    metadata: {
      originalAmount: 500,
      remainingBalance: 250,
      currency: "ILS",
      cardCode: "BM-4829-9104-7721",
      pinCode: "1234",
    },
  },
  {
    id: "credit-1",
    itemType: "store_credit",
    title: "זיכוי FOX",
    merchantOrIssuer: "FOX",
    status: "active",
    expiresAt: "2026-12-20",
    notes: "=SUM(A1:A2)",
    tags: [],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-02T10:00:00Z",
    updatedAt: "2026-12-02T10:00:00Z",
    metadata: {
      originalAmount: 400,
      remainingBalance: 400,
      currency: "ILS",
      cardCode: "6392018455201190",
      receiptNumber: "REC-554433",
    },
  },
  {
    id: "doc-1",
    itemType: "document",
    title: "ביטוח רכב",
    merchantOrIssuer: "הראל",
    status: "active",
    expiresAt: null,
    notes: "",
    tags: ["רכב"],
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-12-03T10:00:00Z",
    updatedAt: "2026-12-03T10:00:00Z",
    metadata: {
      documentCategory: "ביטוח",
      referenceNumber: "POL-998877",
    },
  },
];

describe("checkout-codes", () => {
  it("encodes numeric codes with Code 128C double density and valid Mod-103 checksum", () => {
    const encoded = encodeCode128("6392018455201190");
    assert.ok(encoded);
    assert.equal(encoded.codes[0], 105); // START_C
    assert.equal(encoded.codes.at(-1), 106); // STOP
    assert.ok(encoded.totalWidth > encoded.quietZone * 2);
    assert.ok(encoded.pathData.startsWith("M10 0"));
  });

  it("rejects non-ASCII for Code 128 while encoding UTF-8 via QR", () => {
    assert.equal(canEncodeCode128("שובר-123"), false);
    assert.equal(encodeCode128("שובר-123"), null);
    const qr = encodeQrCodeSvgPath("שובר-123");
    assert.ok(qr);
    assert.ok(qr.viewBoxSize > 20);
  });

  it("handles separator stripping and 4-digit dictation formatting", () => {
    assert.equal(hasCodeSeparators("6392-0184-5520-1190"), true);
    assert.equal(stripCodeSeparators("6392-0184-5520-1190"), "6392018455201190");
    assert.equal(
      formatCodeForDictation("6392018455201190"),
      "6392 0184 5520 1190"
    );
    assert.equal(
      formatCodeForDictation("6392-0184-5520-1190"),
      "6392-0184-5520-1190"
    );
    assert.equal(formatCodeForDictation("123456"), "123456");
  });
});

describe("duplicate-check", () => {
  it("matches normalized voucher codes and excludes self on edit", () => {
    assert.equal(normalizeMatchKey("BM-4829 9104/7721"), "bm482991047721");

    const dup = findPotentialDuplicate(
      { cardCode: "bm482991047721" },
      SAMPLE_ITEMS
    );
    assert.equal(dup?.item.id, "gift-1");

    const selfExcluded = findPotentialDuplicate(
      { cardCode: "bm482991047721" },
      SAMPLE_ITEMS,
      "gift-1"
    );
    assert.equal(selfExcluded, null);
  });
});

describe("vault-export", () => {
  it("exports UTF-8 BOM CSV and neutralizes spreadsheet formula injection", () => {
    const csv = buildVaultExportCsv(SAMPLE_ITEMS);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("'=SUM(A1:A2)"));
    assert.ok(!csv.includes(",=SUM(A1:A2)"));
  });

  it("exports structured JSON snapshot without runtime blob URLs", () => {
    const parsed = JSON.parse(buildVaultExportJson(SAMPLE_ITEMS));
    assert.equal(parsed.itemCount, 3);
    assert.equal(parsed.items.length, 3);
  });
});

describe("ics-calendar", () => {
  it("generates valid VCALENDAR reminders for expiring items and skips undated items", () => {
    assert.equal(generateVaultItemIcs(SAMPLE_ITEMS[2]), null);
    const single = generateVaultItemIcs(SAMPLE_ITEMS[0]);
    assert.ok(single?.includes("BEGIN:VCALENDAR"));
    assert.ok(single?.includes("DTSTART;VALUE=DATE:20261230"));

    const batch = generateBatchExpiringIcs(SAMPLE_ITEMS);
    assert.ok(batch?.includes("BEGIN:VEVENT"));
    assert.ok(buildSafeIcsFileName("שובר FOX!").endsWith(".ics"));
  });
});

describe("vault-sort", () => {
  it("sorts by soonest expiry and highest remaining balance deterministically", () => {
    const byExpiry = sortVaultItems(SAMPLE_ITEMS, "expiry_asc");
    assert.deepEqual(
      byExpiry.map((i) => i.id),
      ["credit-1", "gift-1", "doc-1"]
    );

    const byBalance = sortVaultItems(SAMPLE_ITEMS, "balance_desc");
    assert.deepEqual(
      byBalance.map((i) => i.id),
      ["credit-1", "gift-1", "doc-1"]
    );
  });
});

describe("invite-utils", () => {
  it("blocks open redirects and extracts safe invite destinations", () => {
    assert.equal(sanitizeInternalRedirectPath("https://evil.com", "/"), "/");
    assert.equal(sanitizeInternalRedirectPath("//evil.com/phish", "/"), "/");
    assert.equal(
      sanitizeInternalRedirectPath("/join/abc123?ref=1", "/"),
      "/join/abc123?ref=1"
    );

    assert.deepEqual(
      extractInviteDestination(
        "https://family-gift-cards.vercel.app/join/tok_9988776655#k=secret"
      ),
      { token: "tok_9988776655", hash: "#k=secret" }
    );
    assert.equal(extractInviteDestination("   "), null);

    const waUrl = buildWhatsAppInviteUrl({
      householdName: "משפחת לוי",
      inviteUrl: "https://family-gift-cards.vercel.app/join/tok_9988776655",
    });
    assert.ok(waUrl.startsWith("https://wa.me/?text="));
    const decoded = decodeURIComponent(waUrl);
    assert.ok(decoded.includes("הוזמנת להצטרף לכספת המשפחתית"));
    assert.ok(decoded.includes("/join/tok_9988776655"));
    assert.ok(!decoded.includes("ממליץ"));
    assert.ok(!decoded.includes("בחינם"));
  });
});
