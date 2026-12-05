import { z } from "zod";
import { DOCUMENT_CATEGORIES } from "@/types/vault";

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
  branch: optionalCleanString(120),
  receiptNumber: optionalCleanString(80),
  documentCategory: z
    .enum(DOCUMENT_CATEGORIES as [string, ...string[]])
    .nullable()
    .optional()
    .catch("כללי")
    .transform((val) => val ?? "כללי"),
  ownerName: optionalCleanString(80),
  referenceNumber: optionalCleanString(100),
  notes: optionalCleanString(500),
  confidence: z.enum(["high", "medium", "low"]).catch("medium"),
});

export type ScannedVaultItem = z.infer<typeof scannedVaultItemSchema>;
