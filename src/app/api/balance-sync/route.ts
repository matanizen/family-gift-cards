import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import {
  buildSuggestionFromAi,
  parseBalanceTextLocally,
} from "@/lib/balance-sync";
import { balanceSyncAiSchema } from "@/lib/balance-sync-schema";
import { MAX_GEMINI_MODEL_ATTEMPTS } from "@/lib/gemini-extract";
import { consumeHouseholdAiScanQuota } from "@/lib/quotas";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  MAX_MONETARY_AMOUNT,
  inferMimeTypeFromName,
  type CurrencyCode,
} from "@/types/vault";

export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 15;
const requestTimestampsByKey = new Map<string, number[]>();

function isRateLimited(key: string): boolean {
  const now = Date.now();
  if (requestTimestampsByKey.size > 200) {
    for (const [k, timestamps] of requestTimestampsByKey.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) requestTimestampsByKey.delete(k);
      else requestTimestampsByKey.set(k, fresh);
    }
  }
  const recent = (requestTimestampsByKey.get(key) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestTimestampsByKey.set(key, recent);
    return true;
  }
  recent.push(now);
  requestTimestampsByKey.set(key, recent);
  return false;
}

const BALANCE_SYNC_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    mode: {
      type: Type.STRING,
      enum: ["set", "deduct"],
      description:
        "Use 'set' if the message or screenshot states the remaining/current balance (even if it also mentions a purchase amount). Use 'deduct' ONLY if it states an amount spent/charged without showing the remaining balance.",
    },
    amount: {
      type: Type.NUMBER,
      description:
        "If mode is 'set': the new remaining balance number (0 if fully used). If mode is 'deduct': the positive amount spent.",
    },
    note: {
      type: Type.STRING,
      description:
        "Very short Hebrew note (max 6 words) describing the source or merchant purchase, e.g. 'בדיקת יתרה באתר BUYME' or 'רכישה בקסטרו'.",
    },
    confidence: {
      type: Type.STRING,
      enum: ["high", "medium", "low"],
      description: "Confidence level in the extracted balance or spend.",
    },
  },
  required: ["mode", "amount", "confidence"],
};

function parseModelJson(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

/**
 * POST /api/balance-sync
 *
 * Extracts an updated gift card / store credit balance from either:
 * - Pasted SMS / WhatsApp / email text, OR
 * - A screenshot of a brand's balance-check portal or digital receipt.
 *
 * Uses Gemini multimodal Flash when `GEMINI_API_KEY` is configured, with a
 * deterministic Hebrew/English SMS fallback for text-only requests.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status === "unauthenticated" || auth.status === "unauthorized") {
    return NextResponse.json(
      { error: "נדרשת התחברות של חבר משפחה מורשה." },
      { status: 401 }
    );
  }

  const rateKey =
    auth.status === "authorized"
      ? `household:${auth.member.householdId}`
      : `ip:${
          request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
          request.headers.get("x-real-ip")?.trim() ||
          "local"
        }`;
  if (isRateLimited(rateKey)) {
    return NextResponse.json(
      { error: "יותר מדי בקשות בדקה האחרונה. המתן מספר שניות ונסה שוב." },
      { status: 429 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "לא התקבל תוכן תקין לניתוח." },
      { status: 400 }
    );
  }

  const rawText = formData.get("text");
  const text = typeof rawText === "string" ? rawText.trim().slice(0, 2000) : "";
  const rawImage = formData.get("image");
  const imageFile = rawImage instanceof File && rawImage.size > 0 ? rawImage : null;

  const parsedBalance = Number(formData.get("currentBalance") ?? 0);
  const currentBalance =
    Number.isFinite(parsedBalance) &&
    parsedBalance >= 0 &&
    parsedBalance <= MAX_MONETARY_AMOUNT
      ? parsedBalance
      : 0;
  const rawCurrency = String(formData.get("currency") ?? "ILS");
  const currency: CurrencyCode =
    rawCurrency === "USD" || rawCurrency === "EUR" ? rawCurrency : "ILS";
  const merchant = String(formData.get("merchant") ?? "").trim().slice(0, 100);

  if (!text && !imageFile) {
    return NextResponse.json(
      { error: "הדבק הודעת SMS/וואטסאפ או העלה צילום מסך של היתרה." },
      { status: 400 }
    );
  }

  let imageMime = "image/jpeg";
  if (imageFile) {
    if (imageFile.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "צילום המסך גדול מדי (מקסימום 5MB)." },
        { status: 413 }
      );
    }
    imageMime = inferMimeTypeFromName(imageFile.name, imageFile.type);
    if (!ALLOWED_MIME_TYPES.has(imageMime)) {
      return NextResponse.json(
        { error: "סוג תמונה לא נתמך. ניתן להעלות JPG, PNG או WebP." },
        { status: 415 }
      );
    }
  }

  const apiKey =
    auth.status === "unconfigured" && process.env.NODE_ENV === "production"
      ? undefined
      : process.env.GEMINI_API_KEY?.trim();

  // If no Gemini key is configured (or unconfigured prod demo), use deterministic SMS parser
  if (!apiKey) {
    if (text && !imageFile) {
      const localSuggestion = parseBalanceTextLocally(
        text,
        currentBalance,
        currency
      );
      if (localSuggestion) {
        return NextResponse.json({ suggestion: localSuggestion });
      }
      return NextResponse.json(
        {
          error:
            "לא זוהה סכום ברור בהודעה. נסה להדביק את הטקסט המלא הכולל את היתרה או סכום הרכישה.",
        },
        { status: 422 }
      );
    }

    return NextResponse.json(
      {
        error:
          "ניתוח צילום מסך דורש הגדרת GEMINI_API_KEY ב-Vercel. בינתיים ניתן להדביק הודעת SMS או לעדכן ידנית.",
      },
      { status: 503 }
    );
  }

  // Enforce global, per-user, and per-household daily AI quota before invoking Gemini
  let quotaClient: Awaited<ReturnType<typeof createSupabaseServerClient>> | null =
    null;
  if (auth.status === "authorized") {
    quotaClient = await createSupabaseServerClient();
    const quota = await consumeHouseholdAiScanQuota(
      auth.member.householdId,
      quotaClient,
      { memberEmail: auth.member.email }
    );
    if (!quota.allowed) {
      if (text && !imageFile) {
        const localFallback = parseBalanceTextLocally(
          text,
          currentBalance,
          currency
        );
        if (localFallback) {
          return NextResponse.json({ suggestion: localFallback });
        }
      }
      return NextResponse.json(
        { error: quota.errorHebrew, code: "DAILY_QUOTA_EXCEEDED" },
        { status: 429 }
      );
    }
  }

  // Build multimodal prompt parts for Gemini
  const promptText = `You are updating the balance of a gift card or store credit in an Israeli Family Vault app.
Card context:
- Merchant/Brand: ${merchant || "Unknown"}
- Current recorded balance: ${currentBalance} ${currency}

Analyze the provided ${imageFile && text ? "screenshot and text" : imageFile ? "screenshot" : "message text"} (Hebrew or English):
1. If it shows an updated/remaining balance (יתרה / נותרו / remaining balance), return mode="set" and amount=<remaining balance>. Always prefer mode="set" if BOTH a purchase amount and a remaining balance appear!
2. If it ONLY shows a purchase/charge amount (רכישה / חיוב / spent) without stating the remaining balance, return mode="deduct" and amount=<amount spent>.
3. Keep note short and in natural Hebrew.${text ? `\n\nMessage text:\n"""${text}"""` : ""}`;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [{ text: promptText }];

  if (imageFile) {
    const buffer = Buffer.from(await imageFile.arrayBuffer());
    parts.push({
      inlineData: {
        mimeType: imageMime,
        data: buffer.toString("base64"),
      },
    });
  }

  const ai = new GoogleGenAI({ apiKey });
  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = (
    configuredModel
      ? [configuredModel, ...DEFAULT_MODELS.filter((m) => m !== configuredModel)]
      : [...DEFAULT_MODELS]
  ).slice(0, MAX_GEMINI_MODEL_ATTEMPTS);

  let lastError: unknown = null;

  for (let idx = 0; idx < modelsToTry.length; idx += 1) {
    const model = modelsToTry[idx];
    if (idx > 0 && auth.status === "authorized" && quotaClient) {
      const fallbackQuota = await consumeHouseholdAiScanQuota(
        auth.member.householdId,
        quotaClient,
        { memberEmail: auth.member.email }
      );
      if (!fallbackQuota.allowed) {
        if (text && !imageFile) {
          const localFallback = parseBalanceTextLocally(
            text,
            currentBalance,
            currency
          );
          if (localFallback) {
            return NextResponse.json({ suggestion: localFallback });
          }
        }
        return NextResponse.json(
          { error: fallbackQuota.errorHebrew, code: "DAILY_QUOTA_EXCEEDED" },
          { status: 429 }
        );
      }
    }
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: BALANCE_SYNC_SCHEMA,
        },
      });

      const responseText = response.text;
      if (!responseText) continue;

      const parsedJson = parseModelJson(responseText);
      const validated = balanceSyncAiSchema.safeParse(parsedJson);
      if (!validated.success) continue;

      const suggestion = buildSuggestionFromAi({
        mode: validated.data.mode,
        amount: validated.data.amount,
        note: validated.data.note,
        confidence: validated.data.confidence,
        currentBalance,
        currency,
      });

      return NextResponse.json({ suggestion });
    } catch (err) {
      lastError = err;
      const errObj = err as { status?: number; message?: string } | null;
      const status = typeof errObj?.status === "number" ? errObj.status : 0;
      const msg = String(errObj?.message ?? err ?? "").toLowerCase();
      if (
        status === 404 ||
        status === 429 ||
        status === 503 ||
        msg.includes("not found") ||
        msg.includes("quota") ||
        msg.includes("overloaded")
      ) {
        continue;
      }
      break;
    }
  }

  // Graceful fallback to deterministic SMS parser if text was provided
  if (text) {
    const fallbackSuggestion = parseBalanceTextLocally(
      text,
      currentBalance,
      currency
    );
    if (fallbackSuggestion) {
      return NextResponse.json({ suggestion: fallbackSuggestion });
    }
  }

  console.error("[/api/balance-sync] Gemini analysis failed:", lastError);
  return NextResponse.json(
    {
      error:
        "לא הצלחנו לזהות יתרה אוטומטית מהקובץ/הודעה. ניתן לעדכן את היתרה ישירות בלשונית 'עדכון יתרה'.",
    },
    { status: 502 }
  );
}
