import { z } from "zod";
import { DOCUMENT_CATEGORIES } from "@/types/vault";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Runtime validation schema for AI-extracted vault item data.
 *
 * Security & reliability best practice: never trust raw LLM JSON directly.
 * Validating with Zod guarantees malformed dates, negative amounts, or unknown
 * enums are safely normalized before reaching the UI or database.
 */
export const scannedVaultItemSchema = z.object({
  itemType: z.enum(["gift_card", "store_credit", "document"]),
  title: z.string().trim().min(1).max(160),
  merchantOrIssuer: z.string().trim().min(1).max(120),
  expiresAt: z
    .string()
    .trim()
    .nullable()
    .optional()
    .transform((val) => (val && ISO_DATE_RE.test(val) ? val : null)),
  amount: z
    .number()
    .nonnegative()
    .nullable()
    .optional()
    .transform((val) => (typeof val === "number" && Number.isFinite(val) ? val : null)),
  currency: z
    .enum(["ILS", "USD", "EUR"])
    .nullable()
    .optional()
    .transform((val) => val ?? "ILS"),
  cardCode: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  pinCode: z
    .string()
    .trim()
    .max(40)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  branch: z
    .string()
    .trim()
    .max(120)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  receiptNumber: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  documentCategory: z
    .enum(DOCUMENT_CATEGORIES as [string, ...string[]])
    .nullable()
    .optional()
    .transform((val) => val ?? "כללי"),
  ownerName: z
    .string()
    .trim()
    .max(80)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  referenceNumber: z
    .string()
    .trim()
    .max(100)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  notes: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .transform((val) => (val ? val : null)),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
});

export type ScannedVaultItem = z.infer<typeof scannedVaultItemSchema>;
