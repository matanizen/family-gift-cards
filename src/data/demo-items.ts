import type { VaultItem } from "@/types/vault";

/**
 * Phase 1 Demo Data
 *
 * Used while building and validating the UI shell and PWA experience.
 * In Phase 2, this will be replaced by live queries against Supabase PostgreSQL
 * protected by Google OAuth + Row-Level Security (RLS).
 */
/**
 * Demo expiry dates are relative to today (issue #69 CI fix): hard-coded
 * dates turned into a time bomb — demo-buyme-1 expired on 2026-12-24 and
 * three e2e specs that assume it is active/expiring-soon started failing
 * on main. Offsets preserve the original ordering and "expiring soon"
 * semantics forever.
 */
function daysFromNow(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

export const DEMO_VAULT_ITEMS: VaultItem[] = [
  {
    id: "demo-buyme-1",
    itemType: "gift_card",
    title: "BUYME ALL — מתנת חג",
    merchantOrIssuer: "BUYME",
    status: "active",
    expiresAt: daysFromNow(14),
    tags: ["מתנה", "מסעדות", "קניות"],
    notes: "ניתן למימוש במסעדות, אופנה וחנויות רשת. כדאי לנצל לפני סוף החודש!",
    attachments: [
      {
        id: "att-1",
        fileName: "buyme-voucher.png",
        mimeType: "image/png",
        fileSizeBytes: 248120,
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-11-15T10:00:00Z",
    metadata: {
      originalAmount: 500,
      remainingBalance: 320,
      currency: "ILS",
      cardCode: "BM-4829-9104-7721",
      pinCode: "4918",
      redeemUrl: "https://buyme.co.il",
      lastBalanceCheckAt: "2026-11-29T18:30:00Z",
      balanceHistory: [
        {
          id: "bh-demo-1",
          timestamp: "2026-11-29T18:30:00Z",
          type: "deduct",
          previousBalance: 500,
          newBalance: 320,
          delta: -180,
          note: "ארוחת ערב משפחתית",
          actorName: "מתן",
        },
      ],
    },
  },
  {
    id: "demo-fox-2",
    itemType: "gift_card",
    title: "Dream Card — קבוצת פוקס",
    merchantOrIssuer: "FOX / Dream Card",
    status: "active",
    expiresAt: daysFromNow(250),
    tags: ["אופנה", "ילדים", "בית"],
    notes: "תקף ב-FOX, FOX Home, Terminal X, American Eagle וללין.",
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-10-02T14:20:00Z",
    metadata: {
      originalAmount: 400,
      remainingBalance: 400,
      currency: "ILS",
      cardCode: "6392-0184-5520-1190",
      pinCode: "8024",
    },
  },
  {
    id: "demo-zara-3",
    itemType: "store_credit",
    title: "זיכוי החלפת בגדים",
    merchantOrIssuer: "ZARA",
    status: "active",
    expiresAt: daysFromNow(31),
    tags: ["אופנה"],
    notes: "התקבל בסניף עזריאלי תל אביב. צילום הקבלה מצורף.",
    attachments: [
      {
        id: "att-2",
        fileName: "zara-credit-receipt.jpg",
        mimeType: "image/jpeg",
        fileSizeBytes: 412900,
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-11-28T17:45:00Z",
    metadata: {
      originalAmount: 249,
      remainingBalance: 249,
      currency: "ILS",
      receiptNumber: "IL-AZR-904821",
      branch: "עזריאלי ת״א",
      cardCode: "ZR-9048-2188",
    },
  },
  {
    id: "demo-superpharm-4",
    itemType: "store_credit",
    title: "זיכוי סופר-פארם",
    merchantOrIssuer: "Super-Pharm",
    status: "active",
    expiresAt: null,
    tags: ["פארם", "משפחה"],
    notes: "ללא תאריך תפוגה — להציג קוד בקופה.",
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-09-12T08:15:00Z",
    metadata: {
      originalAmount: 135,
      remainingBalance: 85,
      currency: "ILS",
      branch: "סניף קניון גבעתיים",
      cardCode: "SP-7731-409",
    },
  },
  {
    id: "demo-doc-car-5",
    itemType: "document",
    title: "פוליסת ביטוח חובה ומקיף — רכב משפחתי",
    merchantOrIssuer: "ביטוח ישיר",
    status: "active",
    expiresAt: daysFromNow(67),
    tags: ["רכב", "ביטוח", "2026-2027"],
    notes: "כולל גרירה ושמשות. טלפון מוקד חירום: *5555.",
    attachments: [
      {
        id: "att-3",
        fileName: "car-insurance-2026.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 1284000,
      },
      {
        id: "att-4",
        fileName: "mandatory-certificate.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 540200,
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-03-02T09:00:00Z",
    metadata: {
      documentCategory: "רכב",
      ownerName: "משפחתי",
      referenceNumber: "POL-8829104",
    },
  },
  {
    id: "demo-doc-home-6",
    itemType: "document",
    title: "ביטוח דירה ותכולה",
    merchantOrIssuer: "הפניקס",
    status: "active",
    expiresAt: daysFromNow(173),
    tags: ["בית", "ביטוח"],
    notes: "מכסה נזקי צנרת ורעידת אדמה.",
    attachments: [
      {
        id: "att-5",
        fileName: "home-policy-phoenix.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 980500,
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-06-16T11:30:00Z",
    metadata: {
      documentCategory: "בית",
      ownerName: "משפחתי",
      referenceNumber: "PHX-441092",
    },
  },
  {
    id: "demo-doc-warranty-7",
    itemType: "document",
    title: "תעודת אחריות — מכונת כביסה Bosch",
    merchantOrIssuer: "CSB / בוש",
    status: "active",
    expiresAt: daysFromNow(868),
    tags: ["אחריות", "מוצרי חשמל"],
    notes: "אחריות מורחבת ל-3 שנים + חשבונית קנייה.",
    attachments: [
      {
        id: "att-6",
        fileName: "bosch-invoice-warranty.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 615300,
      },
    ],
    createdByName: "מתן",
    createdAt: "2026-05-11T15:10:00Z",
    metadata: {
      documentCategory: "אחריות",
      ownerName: "בית",
      referenceNumber: "BSH-99201",
    },
  },
  {
    id: "demo-used-8",
    itemType: "gift_card",
    title: "שובר ארוחת בוקר זוגית",
    merchantOrIssuer: "בנדיקט",
    status: "used",
    expiresAt: daysFromNow(7),
    tags: ["מסעדות"],
    notes: "נוצל במלואו בנובמבר.",
    attachments: [],
    createdByName: "מתן",
    createdAt: "2026-08-10T12:00:00Z",
    metadata: {
      originalAmount: 220,
      remainingBalance: 0,
      currency: "ILS",
      cardCode: "BN-1102-8840",
    },
  },
];
