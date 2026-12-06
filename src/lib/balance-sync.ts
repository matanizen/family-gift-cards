import { z } from "zod";
import { formatMoney, type CurrencyCode } from "@/types/vault";

export const balanceSyncAiSchema = z.object({
  mode: z.enum(["set", "deduct"]),
  amount: z.number().min(0),
  note: z.string().trim().max(120).optional().nullable(),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
});

export interface BalanceSyncSuggestion {
  mode: "set" | "deduct";
  /** For `set`: the new exact remaining balance; for `deduct`: the amount spent */
  extractedAmount: number;
  suggestedNewBalance: number;
  summaryHebrew: string;
  note?: string;
  confidence: "high" | "medium" | "low";
  usedAi: boolean;
}

/**
 * Extracts a clean positive number from a numeric substring like "1,234.50" or "85".
 */
function parseAmountNumber(raw: string): number | null {
  const cleaned = raw.replace(/,/g, "").trim();
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return null;
  return Number(value.toFixed(2));
}

const AMOUNT_TOKEN = "([0-9]{1,6}(?:,[0-9]{3})*(?:\\.[0-9]{1,2})?)";
const CURRENCY_PREFIX = "(?:₪|ש[\"״׳']?ח|שקל(?:ים)?|NIS|ILS|\\$|€)?";

/**
 * Deterministic Hebrew + English SMS / WhatsApp balance parser.
 *
 * Used as an instant offline/demo analyzer and as a resilient fallback if Gemini
 * is unavailable on text-only SMS snippets. When a message mentions BOTH a
 * purchase amount and a remaining balance (typical Israeli gift card SMS), the
 * explicit remaining balance always wins.
 */
export function parseBalanceTextLocally(
  rawText: string,
  currentBalance: number,
  currency: CurrencyCode
): BalanceSyncSuggestion | null {
  const text = rawText.replace(/\s+/g, " ").trim();
  if (!text) return null;

  // 0. Explicit "fully used / zero balance" phrases
  if (
    /(?:נוצל במלואו|אין יתרה|יתרה\s*:?\s*0(?:\.00)?(?:\s|$)|balance\s*(?:is|:)?\s*0(?:\.00)?(?:\s|$))/i.test(
      text
    )
  ) {
    return {
      mode: "set",
      extractedAmount: 0,
      suggestedNewBalance: 0,
      summaryHebrew: `זוהתה יתרה אפסית (${formatMoney(0, currency)}) — השובר יסומן כנוצל`,
      note: "סנכרון מהודעה",
      confidence: "high",
      usedAi: false,
    };
  }

  // 1. Remaining balance patterns (highest priority)
  const balancePatterns = [
    new RegExp(
      `(?:יתרתך(?:\\s+המעודכנת|\\s+הנוכחית|\\s+החדשה)?|היתרה(?:\\s+המעודכנת|\\s+הנוכחית|\\s+החדשה|\\s+שנותרה)?|יתרה(?:\\s+לשימוש|\\s+זמינה|\\s+נוכחית|\\s+מעודכנת|\\s+חדשה)?|נותרו?|נשארו?)\\s*(?:היא|הוא|עומדת על|למימוש|בסך|של|:|-)?\\s*${CURRENCY_PREFIX}\\s*${AMOUNT_TOKEN}`,
      "i"
    ),
    new RegExp(
      `(?:remaining\\s+balance|new\\s+balance|current\\s+balance|available\\s+balance|balance\\s+left|balance)\\s*(?:is|of|:|-)?\\s*${CURRENCY_PREFIX}\\s*${AMOUNT_TOKEN}`,
      "i"
    ),
  ];

  for (const regex of balancePatterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const parsed = parseAmountNumber(match[1]);
      if (parsed !== null) {
        return {
          mode: "set",
          extractedAmount: parsed,
          suggestedNewBalance: parsed,
          summaryHebrew: `זוהתה יתרה מעודכנת של ${formatMoney(parsed, currency)}`,
          note: "סנכרון מהודעת יתרה",
          confidence: "high",
          usedAi: false,
        };
      }
    }
  }

  // 2. Purchase / deduction patterns
  const spendPatterns = [
    new RegExp(
      `(?:רכישה|קנייה|קניה|חיוב|חויבת|שולם|שילמת|נוצל|נוצלו|מימוש|מומש)\\s*(?:על סך|בסך|בסכום|של|ב-?|ב\\s|:)?\\s*${CURRENCY_PREFIX}\\s*${AMOUNT_TOKEN}`,
      "i"
    ),
    new RegExp(
      `(?:spent|charged|purchase(?:d)?|redeemed|used|deducted)\\s*(?:of|for|:|-)?\\s*${CURRENCY_PREFIX}\\s*${AMOUNT_TOKEN}`,
      "i"
    ),
  ];

  for (const regex of spendPatterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const spent = parseAmountNumber(match[1]);
      if (spent !== null && spent > 0) {
        const nextBalance = Math.max(
          0,
          Number((currentBalance - spent).toFixed(2))
        );
        return {
          mode: "deduct",
          extractedAmount: spent,
          suggestedNewBalance: nextBalance,
          summaryHebrew: `זוהה חיוב של ${formatMoney(spent, currency)} → יתרה חדשה ${formatMoney(nextBalance, currency)}`,
          note: `חיוב מהודעה (${formatMoney(spent, currency)})`,
          confidence: "medium",
          usedAi: false,
        };
      }
    }
  }

  // 3. Fallback: single explicit currency-tagged number (e.g. "₪234.50" or "120 ש״ח")
  const currencyMatches = Array.from(
    text.matchAll(
      /(?:(?:₪|\$|€)\s*([0-9]{1,6}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)|([0-9]{1,6}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\s*(?:₪|ש["״׳']?ח|שקל(?:ים)?|NIS|ILS))/gi
    )
  );
  if (currencyMatches.length === 1) {
    const rawNum = currencyMatches[0][1] ?? currencyMatches[0][2];
    const parsed = rawNum ? parseAmountNumber(rawNum) : null;
    if (parsed !== null) {
      return {
        mode: "set",
        extractedAmount: parsed,
        suggestedNewBalance: parsed,
        summaryHebrew: `זוהה סכום ${formatMoney(parsed, currency)} — אשר אם זו היתרה המעודכנת`,
        note: "סנכרון מהודעה",
        confidence: "low",
        usedAi: false,
      };
    }
  }

  return null;
}

export function buildSuggestionFromAi(params: {
  mode: "set" | "deduct";
  amount: number;
  note?: string | null;
  confidence: "high" | "medium" | "low";
  currentBalance: number;
  currency: CurrencyCode;
}): BalanceSyncSuggestion {
  const safeAmount = Number(Math.max(0, params.amount).toFixed(2));
  if (params.mode === "deduct") {
    const nextBalance = Math.max(
      0,
      Number((params.currentBalance - safeAmount).toFixed(2))
    );
    return {
      mode: "deduct",
      extractedAmount: safeAmount,
      suggestedNewBalance: nextBalance,
      summaryHebrew: `זוהה חיוב של ${formatMoney(safeAmount, params.currency)} → יתרה חדשה ${formatMoney(nextBalance, params.currency)}`,
      note: params.note?.trim() || "סנכרון חכם AI",
      confidence: params.confidence,
      usedAi: true,
    };
  }

  return {
    mode: "set",
    extractedAmount: safeAmount,
    suggestedNewBalance: safeAmount,
    summaryHebrew: `זוהתה יתרה מעודכנת של ${formatMoney(safeAmount, params.currency)}`,
    note: params.note?.trim() || "סנכרון חכם AI",
    confidence: params.confidence,
    usedAi: true,
  };
}
