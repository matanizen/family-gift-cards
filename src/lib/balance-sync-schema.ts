import { z } from "zod";
import { MAX_MONETARY_AMOUNT } from "@/types/vault";

/**
 * Server-only Zod schema for `/api/balance-sync`.
 * Kept separate from `src/lib/balance-sync.ts` so `zod` is never bundled into
 * client-side components (`SmartBalancePanel`).
 */
export const balanceSyncAiSchema = z.object({
  mode: z.enum(["set", "deduct"]),
  amount: z.number().min(0).max(MAX_MONETARY_AMOUNT),
  note: z.string().trim().max(120).optional().nullable(),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
});
