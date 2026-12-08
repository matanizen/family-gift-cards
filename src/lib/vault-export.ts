import { sanitizeItemsForOfflineCache } from "@/lib/offline-cache";
import {
  VAULT_TYPE_REGISTRY,
  isBalanceItem,
  type VaultItem,
  type VaultItemStatus,
} from "@/types/vault";

const STATUS_LABELS: Record<VaultItemStatus, string> = {
  active: "פעיל",
  used: "נוצל",
  expired: "פג תוקף",
  archived: "בארכיון",
};

const CSV_HEADERS = [
  "סוג",
  "כותרת",
  "חנות / מנפיק",
  "סטטוס",
  "יתרה זמינה",
  "סכום מקורי",
  "מטבע",
  "קוד שובר",
  "קוד סודי (PIN)",
  "קישור מימוש",
  "סניף",
  "מספר קבלה",
  "קטגוריית מסמך",
  "שייך ל",
  "מספר אסמכתא",
  "תאריך תפוגה",
  "תגיות",
  "הערות",
  "נוסף ע״י",
  "תאריך הוספה",
  "מספר קבצים מצורפים",
] as const;

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Escapes a CSV cell per RFC 4180 and neutralizes spreadsheet formula injection
 * when exporting free-text fields into Excel / Google Sheets.
 */
function escapeCsvCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  let str = String(raw);
  if (typeof raw === "string" && FORMULA_PREFIX_RE.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds an Excel- and Google Sheets-friendly UTF-8 BOM CSV of all vault items.
 */
export function buildVaultExportCsv(items: VaultItem[]): string {
  const lines: string[] = [CSV_HEADERS.map(escapeCsvCell).join(",")];

  for (const item of items) {
    const typeLabel = VAULT_TYPE_REGISTRY[item.itemType].labelSingular;
    const statusLabel = STATUS_LABELS[item.status] ?? item.status;

    const remainingBalance = isBalanceItem(item)
      ? item.metadata.remainingBalance
      : "";
    const originalAmount = isBalanceItem(item)
      ? item.metadata.originalAmount
      : "";
    const currency = isBalanceItem(item) ? item.metadata.currency : "";
    const cardCode = isBalanceItem(item) ? (item.metadata.cardCode ?? "") : "";
    const pinCode =
      item.itemType === "gift_card" ? (item.metadata.pinCode ?? "") : "";
    const redeemUrl =
      item.itemType === "gift_card" ? (item.metadata.redeemUrl ?? "") : "";
    const branch =
      item.itemType === "store_credit" ? (item.metadata.branch ?? "") : "";
    const receiptNumber =
      item.itemType === "store_credit"
        ? (item.metadata.receiptNumber ?? "")
        : "";
    const documentCategory =
      item.itemType === "document" ? item.metadata.documentCategory : "";
    const ownerName =
      item.itemType === "document" ? (item.metadata.ownerName ?? "") : "";
    const referenceNumber =
      item.itemType === "document" ? (item.metadata.referenceNumber ?? "") : "";

    const row = [
      typeLabel,
      item.title,
      item.merchantOrIssuer,
      statusLabel,
      remainingBalance,
      originalAmount,
      currency,
      cardCode,
      pinCode,
      redeemUrl,
      branch,
      receiptNumber,
      documentCategory,
      ownerName,
      referenceNumber,
      item.expiresAt ?? "",
      item.tags.join(", "),
      item.notes ?? "",
      item.createdByName,
      item.createdAt,
      item.attachments.length,
    ];

    lines.push(row.map(escapeCsvCell).join(","));
  }

  // UTF-8 BOM ensures Excel on Windows/macOS renders Hebrew RTL text cleanly
  return `\uFEFF${lines.join("\r\n")}`;
}

/**
 * Builds a structured JSON backup snapshot (stripping ephemeral signed URLs
 * and blob URLs while keeping all metadata, tags, and balance history intact).
 */
export function buildVaultExportJson(items: VaultItem[]): string {
  const payload = {
    schemaVersion: 1,
    app: "הכספת המשפחתית (Family Vault)",
    exportedAt: new Date().toISOString(),
    itemCount: items.length,
    items: sanitizeItemsForOfflineCache(items),
  };
  return JSON.stringify(payload, null, 2);
}

function getExportDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function downloadVaultBackup(
  items: VaultItem[],
  format: "csv" | "json"
): string {
  const stamp = getExportDateStamp();
  const fileName =
    format === "csv"
      ? `family-vault-backup-${stamp}.csv`
      : `family-vault-backup-${stamp}.json`;
  const content =
    format === "csv"
      ? buildVaultExportCsv(items)
      : buildVaultExportJson(items);
  const mimeType =
    format === "csv"
      ? "text/csv;charset=utf-8"
      : "application/json;charset=utf-8";

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}
