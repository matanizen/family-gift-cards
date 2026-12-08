import { z } from "zod";
import {
  MAX_CATEGORY_LENGTH,
  isSafeHttpUrl,
  normalizeDocumentCategory,
  normalizeTags,
} from "@/types/vault";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const optionalCleanString = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null));

/**
 * Safely normalizes an AI-extracted URL (e.g. "buyme.co.il/gift/123" ->
 * "https://buyme.co.il/gift/123") while strictly allowing only http/https URLs
 * with a valid dot-separated hostname.
 */
const optionalSafeUrl = z
  .string()
  .trim()
  .max(500)
  .nullable()
  .optional()
  .transform((val) => {
    if (!val) return null;
    const cleaned = val.replace(/[.,;)\]]+$/, "").trim();
    if (!cleaned || /\s/.test(cleaned)) return null;
    const withProtocol = /^https?:\/\//i.test(cleaned)
      ? cleaned
      : `https://${cleaned}`;
    if (!isSafeHttpUrl(withProtocol)) return null;
    try {
      const parsed = new URL(withProtocol);
      if (!parsed.hostname.includes(".")) return null;
      return parsed.toString();
    } catch {
      return null;
    }
  });

/**
 * Runtime validation schema for AI-extracted vault item data.
 *
 * Security & reliability best practice: never trust raw LLM JSON directly.
 * Validating with Zod guarantees malformed dates, stringified numbers, or
 * unknown enums are safely normalized before reaching the UI or database.
 */
export const scannedVaultItemSchema = z.object({
  itemType: z
    .enum(["gift_card", "store_credit", "document"])
    .catch("document"),
  title: z.string().trim().min(1).max(160),
  merchantOrIssuer: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : "לא צוין")),
  expiresAt: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((val) => (val && ISO_DATE_RE.test(val) ? val : null)),
  amount: z
    .union([z.number(), z.string()])
    .nullable()
    .optional()
    .transform((val) => {
      if (val === null || val === undefined || val === "") return null;
      const num =
        typeof val === "number"
          ? val
          : Number(String(val).replace(/[^\d.-]/g, ""));
      return Number.isFinite(num) && num >= 0 ? num : null;
    }),
  currency: z
    .enum(["ILS", "USD", "EUR"])
    .nullable()
    .optional()
    .catch("ILS")
    .transform((val) => val ?? "ILS"),
  cardCode: optionalCleanString(120),
  pinCode: optionalCleanString(40),
  redeemUrl: optionalSafeUrl,
  branch: optionalCleanString(120),
  receiptNumber: optionalCleanString(80),
  documentCategory: z
    .string()
    .trim()
    .max(MAX_CATEGORY_LENGTH)
    .nullable()
    .optional()
    .catch("כללי")
    .transform((val) => normalizeDocumentCategory(val)),
  ownerName: optionalCleanString(80),
  referenceNumber: optionalCleanString(100),
  notes: optionalCleanString(500),
  tags: z
    .array(z.string())
    .nullable()
    .optional()
    .catch([])
    .transform((val) => normalizeTags(val ?? []).slice(0, 3)),
  confidence: z.enum(["high", "medium", "low"]).catch("medium"),
});

export type ScannedVaultItem = z.infer<typeof scannedVaultItemSchema>;
