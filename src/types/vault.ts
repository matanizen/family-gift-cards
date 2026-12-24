/**
 * Core Domain Model — Hybrid Relational + JSONB Pattern
 *
 * Every item in our Family Vault shares a common base structure (id, itemType,
 * title, merchantOrIssuer, status, expiresAt, tags, notes) that maps 1-to-1 to
 * standard SQL columns in PostgreSQL.
 *
 * Type-specific fields live inside `metadata` (stored as JSONB in PostgreSQL).
 * Using TypeScript Discriminated Unions gives us full compile-time safety while
 * making it effortless to add new item types in the future (e.g., warranties,
 * loyalty cards, travel bookings) without database schema migrations.
 */

export type VaultItemType = "gift_card" | "store_credit" | "document";

export type VaultItemStatus = "active" | "used" | "expired" | "archived";

export type CurrencyCode = "ILS" | "USD" | "EUR";

export interface VaultAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  /** Storage path inside private bucket (used for on-demand Signed URLs) */
  storagePath?: string;
  /** Local object URL (demo/fresh upload) or short-lived Signed URL */
  previewUrl?: string;
  /** True when stored as client-side AES-256-GCM `.enc` blob in Storage */
  isEncrypted?: boolean;
  /** Base64url 12-byte AES-GCM IV for `.enc` attachment decryption */
  encIv?: string;
  /** Optional RSA-OAEP-256 wrapped ephemeral key (for `/api/intake` sealed attachments) */
  encSealedKey?: string;
}

export type BalanceHistoryActionType =
  | "deduct"
  | "set"
  | "mark_used"
  | "reactivate"
  | "ai_sync";

export interface BalanceHistoryEntry {
  id: string;
  timestamp: string;
  type: BalanceHistoryActionType;
  previousBalance: number;
  newBalance: number;
  /** Signed change: negative for spending, positive for reactivation/top-up */
  delta: number;
  note?: string;
  actorName?: string;
}

export const MAX_BALANCE_HISTORY_ENTRIES = 25;

export interface GiftCardMetadata {
  originalAmount: number;
  remainingBalance: number;
  /** Preserved when marking a partially-used card as used, so undo restores exact balance */
  previousBalance?: number;
  currency: CurrencyCode;
  cardCode?: string;
  pinCode?: string;
  redeemUrl?: string;
  lastBalanceCheckAt?: string;
  balanceHistory?: BalanceHistoryEntry[];
}

export interface StoreCreditMetadata {
  originalAmount: number;
  remainingBalance: number;
  previousBalance?: number;
  currency: CurrencyCode;
  receiptNumber?: string;
  branch?: string;
  cardCode?: string;
  lastBalanceCheckAt?: string;
  balanceHistory?: BalanceHistoryEntry[];
}

export type DocumentCategory = string;

export interface DocumentMetadata {
  documentCategory: DocumentCategory;
  ownerName?: string;
  referenceNumber?: string;
}

interface BaseVaultItem {
  id: string;
  title: string;
  merchantOrIssuer: string;
  status: VaultItemStatus;
  /** ISO date string (YYYY-MM-DD) or null if item never expires */
  expiresAt: string | null;
  tags: string[];
  notes?: string;
  attachments: VaultAttachment[];
  createdByName: string;
  createdAt: string;
  /** Server `updated_at` timestamp used for optimistic concurrency checks across devices */
  updatedAt?: string;
  /** True when stored client-encrypted (Option 2 Zero-Knowledge E2EE) */
  isE2ee?: boolean;
  /** Opaque client-encrypted JSON payload (`e2ee:v1:...`), cleared in memory after decrypt */
  e2eePayload?: string;
  /** RSA-OAEP-256 wrapped ephemeral key for `/api/intake` sealed items until unsealed */
  e2eeSealedKey?: string;
}

export interface GiftCardItem extends BaseVaultItem {
  itemType: "gift_card";
  metadata: GiftCardMetadata;
}

export interface StoreCreditItem extends BaseVaultItem {
  itemType: "store_credit";
  metadata: StoreCreditMetadata;
}

export interface DocumentItem extends BaseVaultItem {
  itemType: "document";
  metadata: DocumentMetadata;
}

export type VaultItem = GiftCardItem | StoreCreditItem | DocumentItem;

export type BalanceVaultItem = GiftCardItem | StoreCreditItem;

export function isBalanceItem(item: VaultItem): item is BalanceVaultItem {
  return item.itemType === "gift_card" || item.itemType === "store_credit";
}

/**
 * Registry Pattern for Item Types:
 * Centralizes labels and behavior for each vault category so UI components stay
 * clean and future item types can be registered in one place.
 */
export interface VaultTypeConfig {
  type: VaultItemType;
  labelSingular: string;
  labelPlural: string;
  shortDescription: string;
  accentClass: string;
}

export const VAULT_TYPE_REGISTRY: Record<VaultItemType, VaultTypeConfig> = {
  gift_card: {
    type: "gift_card",
    labelSingular: "שובר מתנה",
    labelPlural: "שוברי מתנה",
    shortDescription: "גיפט קארד, BUYME, תווי קנייה",
    accentClass: "bg-brand-soft text-brand-text",
  },
  store_credit: {
    type: "store_credit",
    labelSingular: "זיכוי",
    labelPlural: "זיכויים",
    shortDescription: "זיכוי מחנות או החזר כספי",
    accentClass: "bg-gold-soft text-gold",
  },
  document: {
    type: "document",
    labelSingular: "מסמך חשוב",
    labelPlural: "מסמכים חשובים",
    shortDescription: "ביטוחים, חוזים, רכב, בריאות",
    accentClass: "bg-subtle text-ink-secondary",
  },
};

export const DEFAULT_DOCUMENT_CATEGORIES = [
  "ביטוח",
  "רכב",
  "בית",
  "בריאות",
  "נסיעות",
  "אחריות",
  "כללי",
] as const;

export const DOCUMENT_CATEGORIES: DocumentCategory[] = [
  ...DEFAULT_DOCUMENT_CATEGORIES,
];

export const DEFAULT_TAG_SUGGESTIONS = [
  "מתנה",
  "מסעדות",
  "אופנה",
  "ילדים",
  "בית",
  "חו״ל",
  "ביטוח",
  "רכב",
] as const;

export const MAX_TAGS_PER_ITEM = 10;
export const MAX_TAG_LENGTH = 32;
export const MAX_CATEGORY_LENGTH = 40;

export function normalizeDocumentCategory(
  raw: string | undefined | null
): DocumentCategory {
  if (!raw) return "כללי";
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, MAX_CATEGORY_LENGTH);
  return cleaned.length > 0 ? cleaned : "כללי";
}

/**
 * Cleans and deduplicates user or AI tags: strips leading `#`, collapses
 * whitespace, enforces length/count caps, and dedupes case-insensitively.
 */
export function normalizeTags(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const cleaned = entry
      .replace(/^#+/, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_TAG_LENGTH);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
    if (result.length >= MAX_TAGS_PER_ITEM) break;
  }

  return result;
}

export const MAX_MONETARY_AMOUNT = 10_000_000;

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  ILS: "₪",
  USD: "$",
  EUR: "€",
};

const HEBREW_NUMBER_FORMATTER = new Intl.NumberFormat("he-IL", {
  maximumFractionDigits: 2,
});

const HEBREW_DATE_FORMATTER = new Intl.DateTimeFormat("he-IL", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

const HEBREW_DATETIME_FORMATTER = new Intl.DateTimeFormat("he-IL", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatHebrewNumber(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return HEBREW_NUMBER_FORMATTER.format(safeAmount);
}

export function formatMoney(amount: number, currency: CurrencyCode = "ILS") {
  const symbol = CURRENCY_SYMBOLS[currency] ?? currency;
  return `${symbol}\u2009${formatHebrewNumber(amount)}`;
}

export function isSafeHttpUrl(value: string | undefined | null): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return false;
    }
    return parsed.hostname.includes(".");
  } catch {
    return false;
  }
}

export function isSafeAttachmentUrl(
  value: string | undefined | null
): value is string {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "blob:"
    );
  } catch {
    return false;
  }
}

/**
 * Validates that an ISO YYYY-MM-DD string represents a real calendar date
 * (rejects "2026-02-31" or "2026-99-99" before reaching PostgreSQL `date`).
 */
export function isValidIsoDate(value: string | undefined | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y &&
    probe.getUTCMonth() === m - 1 &&
    probe.getUTCDate() === d
  );
}

/**
 * Shared MIME inference for iOS Safari / WebViews where `File.type` is often
 * empty for `.pdf`, `.heic`, `.heif`, `.png`, or `.webp` attachments.
 */
export function inferMimeTypeFromName(
  fileName: string,
  mimeType?: string | null
): string {
  const cleanType = mimeType?.trim().toLowerCase();
  if (cleanType) return cleanType;
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".heic")) return "image/heic";
  if (lower.endsWith(".heif")) return "image/heif";
  return "image/jpeg";
}

/**
 * Returns today's local calendar date as YYYY-MM-DD.
 * Call this inside client snapshots / event handlers (not during SSR render) so
 * Next.js 16 prerendering stays deterministic and avoids hydration mismatches.
 */
export function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Pure calendar-day difference between `expiresAt` and `todayIso` (YYYY-MM-DD).
 * Because it takes `todayIso` explicitly, it is 100% deterministic for SSR/tests.
 */
export function getDaysUntilExpiry(
  expiresAt: string | null,
  todayIso: string | null
): number | null {
  if (!expiresAt || !todayIso) return null;
  const [ey, em, ed] = expiresAt.split("-").map(Number);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  if (!ey || !em || !ed || !ty || !tm || !td) return null;
  const expiryUtc = Date.UTC(ey, em - 1, ed);
  const todayUtc = Date.UTC(ty, tm - 1, td);
  return Math.round((expiryUtc - todayUtc) / (1000 * 60 * 60 * 24));
}

export function formatHebrewDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (!year || !month || !day) return isoDate;
  return HEBREW_DATE_FORMATTER.format(new Date(year, month - 1, day));
}

export function formatHebrewDateTime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return isoTimestamp;
  return HEBREW_DATETIME_FORMATTER.format(parsed);
}

export function appendBalanceHistory(
  existing: BalanceHistoryEntry[] | undefined,
  entry: BalanceHistoryEntry
): BalanceHistoryEntry[] {
  return [entry, ...(existing ?? [])].slice(0, MAX_BALANCE_HISTORY_ENTRIES);
}
