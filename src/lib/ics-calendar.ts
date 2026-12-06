import {
  VAULT_TYPE_REGISTRY,
  formatMoney,
  isBalanceItem,
  type VaultItem,
} from "@/types/vault";

const APP_URL = "https://family-gift-cards.vercel.app";

/**
 * Escapes text per RFC 5545 Section 3.3.11 (backslash, comma, semicolon, newline).
 */
function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Adds `days` calendar days to an ISO `YYYY-MM-DD` date string and returns
 * RFC 5545 `YYYYMMDD` date format (used for all-day VALUE=DATE events).
 */
function formatIcsDate(isoDate: string, offsetDays = 0): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
}

function formatUtcStamp(date: Date): string {
  const yy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mi = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${yy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function buildVEventLines(item: VaultItem, dtStamp: string): string[] {
  if (!item.expiresAt) return [];

  const dtStart = formatIcsDate(item.expiresAt, 0);
  const dtEnd = formatIcsDate(item.expiresAt, 1);
  const typeLabel = VAULT_TYPE_REGISTRY[item.itemType].labelSingular;

  const summary = isBalanceItem(item)
    ? `פג תוקף: ${item.title} (${formatMoney(item.metadata.remainingBalance, item.metadata.currency)})`
    : `חידוש / תוקף: ${item.title}`;

  const descParts: string[] = [
    `סוג: ${typeLabel}`,
    `גורם / חנות: ${item.merchantOrIssuer}`,
  ];

  if (isBalanceItem(item)) {
    descParts.push(
      `יתרה זמינה: ${formatMoney(item.metadata.remainingBalance, item.metadata.currency)} (מתוך ${formatMoney(item.metadata.originalAmount, item.metadata.currency)})`
    );
    if (item.metadata.cardCode) {
      descParts.push(`קוד שובר: ${item.metadata.cardCode}`);
    }
  } else if (item.metadata.referenceNumber) {
    descParts.push(`מספר פוליסה / אסמכתא: ${item.metadata.referenceNumber}`);
  }

  if (item.notes) {
    descParts.push(`הערות: ${item.notes}`);
  }
  descParts.push(`לצפייה בכספת המשפחתית: ${APP_URL}`);

  const description = descParts.join("\n");
  const uid = `family-vault-${item.id}@family-gift-cards.vercel.app`;

  return [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dtEnd}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `URL:${APP_URL}`,
    // 14 days before expiry (9:00 AM trigger relative to midnight start: -P13DT15H)
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`בעוד שבועיים: ${summary}`)}`,
    "TRIGGER:-P13DT15H",
    "END:VALARM",
    // 3 days before expiry (9:00 AM trigger: -P2DT15H)
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(`בעוד 3 ימים: ${summary}`)}`,
    "TRIGGER:-P2DT15H",
    "END:VALARM",
    "END:VEVENT",
  ];
}

function wrapCalendar(eventBlocks: string[][]): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Vault//Expiry Reminders//HE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:הכספת המשפחתית — תפוגות",
    ...eventBlocks.flat(),
    "END:VCALENDAR",
    "",
  ];
  // RFC 5545 mandates CRLF line endings for reliable Apple Calendar import
  return lines.join("\r\n");
}

export function generateVaultItemIcs(item: VaultItem): string | null {
  if (!item.expiresAt) return null;
  const dtStamp = formatUtcStamp(new Date());
  const eventLines = buildVEventLines(item, dtStamp);
  if (eventLines.length === 0) return null;
  return wrapCalendar([eventLines]);
}

export function generateBatchExpiringIcs(items: VaultItem[]): string | null {
  const dtStamp = formatUtcStamp(new Date());
  const blocks = items
    .filter((item) => item.status === "active" && Boolean(item.expiresAt))
    .map((item) => buildVEventLines(item, dtStamp))
    .filter((lines) => lines.length > 0);

  if (blocks.length === 0) return null;
  return wrapCalendar(blocks);
}

export function buildSafeIcsFileName(base: string): string {
  const ascii = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${ascii || "family-vault-reminder"}.ics`;
}

export function downloadIcsFile(icsContent: string, fileName: string): void {
  const blob = new Blob([icsContent], {
    type: "text/calendar;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
