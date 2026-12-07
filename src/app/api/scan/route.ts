import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { scannedVaultItemSchema } from "@/lib/scan-schema";
import { DOCUMENT_CATEGORIES } from "@/types/vault";

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB safety cap
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

/**
 * Current Google AI Studio Free-Tier multimodal Flash models.
 * `gemini-2.5-flash` was deprecated in favor of `gemini-3.5-flash-lite` (optimized
 * for document parsing & extraction) with `gemini-3.8-flash` as fallback.
 */
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;

/**
 * Lightweight in-memory sliding-window rate limiter per IP.
 * Protects Gemini API quota during Phase 1 before Phase 2 adds Google OAuth
 * family allowlist protection on every API route.
 */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const requestTimestampsByIp = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  if (requestTimestampsByIp.size > 200) {
    for (const [key, timestamps] of requestTimestampsByIp.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) requestTimestampsByIp.delete(key);
      else requestTimestampsByIp.set(key, fresh);
    }
  }
  const recent = (requestTimestampsByIp.get(ip) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestTimestampsByIp.set(ip, recent);
    return true;
  }
  recent.push(now);
  requestTimestampsByIp.set(ip, recent);
  return false;
}

/**
 * Keep the Gemini response schema flat and avoid combining `enum` + `nullable`,
 * which strict OpenAPI schema validators in newer Gemini models can reject with
 * HTTP 400 INVALID_ARGUMENT. Optional properties are simply omitted from `required`.
 */
const GEMINI_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    itemType: {
      type: Type.STRING,
      enum: ["gift_card", "store_credit", "document"],
      description:
        "Classify as gift_card (gift vouchers, BUYME, Dream Card), store_credit (store refund/exchange credit note), or document (insurance policy, warranty, invoice, car/home/health/travel document).",
    },
    title: {
      type: Type.STRING,
      description:
        "Short, clear title in Hebrew (keeping well-known brand names like BUYME, FOX, ZARA, Bosch as-is).",
    },
    merchantOrIssuer: {
      type: Type.STRING,
      description:
        "Store, brand, insurer, or issuing organization name.",
    },
    expiresAt: {
      type: Type.STRING,
      description:
        "Expiration or renewal date formatted strictly as YYYY-MM-DD (convert Israeli DD/MM/YYYY dates carefully). Omit if none is shown.",
    },
    amount: {
      type: Type.NUMBER,
      description:
        "Monetary amount / balance for gift cards or store credits as a number. Omit for documents or if not shown.",
    },
    currency: {
      type: Type.STRING,
      enum: ["ILS", "USD", "EUR"],
      description: "Currency code (default ILS for ₪ / NIS).",
    },
    cardCode: {
      type: Type.STRING,
      description:
        "Voucher code, barcode number, or gift card number if visible.",
    },
    pinCode: {
      type: Type.STRING,
      description: "PIN, CVV, or security code if visible on a gift card.",
    },
    redeemUrl: {
      type: Type.STRING,
      description:
        "Redemption, voucher, or balance-check website URL if clearly printed or shown in the image/screenshot (e.g. 'https://buyme.co.il/...' or 'https://www.dreamcard.co.il'). Omit if no link or website address is visible in the image.",
    },
    branch: {
      type: Type.STRING,
      description: "Store branch name if shown on a store credit receipt.",
    },
    receiptNumber: {
      type: Type.STRING,
      description: "Receipt or credit slip number if shown.",
    },
    documentCategory: {
      type: Type.STRING,
      enum: [...DOCUMENT_CATEGORIES],
      description:
        "Best matching Hebrew category for documents: ביטוח, רכב, בית, בריאות, נסיעות, אחריות, or כללי.",
    },
    ownerName: {
      type: Type.STRING,
      description:
        "Person or family label the document belongs to (default 'משפחתי' if unclear).",
    },
    referenceNumber: {
      type: Type.STRING,
      description:
        "Policy number, invoice number, license plate, or official reference number.",
    },
    notes: {
      type: Type.STRING,
      description:
        "Brief useful summary in Hebrew (1-2 short sentences: key coverage details, redemption rules, phone numbers, etc.).",
    },
    confidence: {
      type: Type.STRING,
      enum: ["high", "medium", "low"],
      description: "Overall confidence in the extracted fields.",
    },
  },
  required: ["itemType", "title", "merchantOrIssuer", "confidence"],
};

const EXTRACTION_PROMPT = `You are an expert assistant extracting structured details from photos or screenshots for an Israeli Family Vault app (הכספת המשפחתית).

Analyze the provided image (which may be in Hebrew, English, or mixed) and extract structured JSON matching the schema:
- Classify accurately between:
  1. "gift_card": gift cards, digital vouchers (e.g. BUYME, Dream Card, Tav Hazahav, Max Back, gift certificates).
  2. "store_credit": store credit slips, return/exchange vouchers (זיכוי / פתק החלפה עם יתרה).
  3. "document": insurance policies (פוליסת ביטוח), vehicle licenses/tests, warranties (תעודת אחריות), receipts/invoices worth keeping, medical/travel/home documents.
- Convert Israeli dates (DD/MM/YYYY or DD.MM.YY) carefully into ISO YYYY-MM-DD format.
- If a redemption link, gift-card website, balance-check URL, or browser address bar URL is visible anywhere in the photo or screenshot (e.g. "https://...", "www.example.co.il", or "buyme.co.il/..."), extract the exact visible link into "redeemUrl" (prefix with "https://" if protocol is omitted).
- Never invent codes, PINs, amounts, URLs, or policy numbers that are not clearly visible in the image — simply omit missing optional fields.
- Keep title and notes concise, helpful, and written in natural Hebrew.`;

function parseModelJson(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

function classifyGeminiError(error: unknown): {
  status: number;
  message: string;
  code: string;
} {
  const errObj = error as { status?: number; message?: string } | null;
  const httpStatus = typeof errObj?.status === "number" ? errObj.status : 0;
  const rawMessage = String(errObj?.message ?? error ?? "");
  const lower = rawMessage.toLowerCase();

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes("api key") ||
    lower.includes("api_key_invalid") ||
    lower.includes("permission_denied")
  ) {
    return {
      status: 502,
      code: "GEMINI_AUTH_ERROR",
      message:
        "מפתח ה-GEMINI_API_KEY אינו תקין או ללא הרשאה. בדוק שהמפתח הועתק נכון ב-Vercel Environment Variables.",
    };
  }

  if (
    httpStatus === 429 ||
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit")
  ) {
    return {
      status: 429,
      code: "GEMINI_QUOTA_EXCEEDED",
      message:
        "חרגנו ממכסת הבקשות החינמית של Gemini כרגע. נסה שוב בעוד דקה או בדוק את המכסה ב-Google AI Studio.",
    };
  }

  if (httpStatus === 404 || lower.includes("not found")) {
    return {
      status: 502,
      code: "GEMINI_MODEL_NOT_FOUND",
      message:
        "מודל ה-Gemini שהוגדר אינו זמין כרגע. נסה להגדיר GEMINI_MODEL ב-Vercel או לעדכן גרסה.",
    };
  }

  if (httpStatus === 400 || lower.includes("invalid_argument")) {
    return {
      status: 400,
      code: "GEMINI_INVALID_REQUEST",
      message:
        "Gemini לא הצליח לעבד את הקובץ שנשלח. נסה לצלם שוב בפורמט JPG או PNG.",
    };
  }

  return {
    status: 500,
    code: httpStatus ? `GEMINI_${httpStatus}` : "GEMINI_UNKNOWN_ERROR",
    message:
      "אירעה שגיאה בעת ניתוח התמונה. בדוק שהתמונה ברורה או נסה שוב בעוד רגע.",
  };
}

export async function POST(request: NextRequest) {
  const auth = await getAuthorizedFamilyMember();
  if (auth.status === "unauthenticated") {
    return NextResponse.json(
      { error: "יש להתחבר לפני ביצוע סריקה." },
      { status: 401 }
    );
  }
  if (auth.status === "unauthorized") {
    return NextResponse.json(
      { error: "לחשבון זה אין הרשאה לבצע סריקות בכספת." },
      { status: 403 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "סריקת AI עדיין לא מוגדרת בשרת (חסר GEMINI_API_KEY). ניתן להוסיף את המפתח ב-Vercel Environment Variables או למלא ידנית.",
        code: "MISSING_API_KEY",
      },
      { status: 503 }
    );
  }

  const clientIp =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: "בוצעו יותר מדי סריקות בדקה האחרונה. נסה שוב בעוד רגע." },
      { status: 429 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "לא ניתן לקרוא את הקובץ שנשלח." },
      { status: 400 }
    );
  }

  const uploaded = formData.get("image");
  if (!(uploaded instanceof File)) {
    return NextResponse.json(
      { error: "יש לבחור תמונה לסריקה." },
      { status: 400 }
    );
  }

  if (uploaded.size === 0 || uploaded.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      { error: "גודל התמונה חייב להיות עד 5MB." },
      { status: 400 }
    );
  }

  const mimeType = uploaded.type || "image/jpeg";
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return NextResponse.json(
      { error: "פורמט קובץ לא נתמך. ניתן להעלות JPG, PNG, WebP או HEIC." },
      { status: 400 }
    );
  }

  const arrayBuffer = await uploaded.arrayBuffer();
  const base64Data = Buffer.from(arrayBuffer).toString("base64");

  const ai = new GoogleGenAI({ apiKey });
  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = configuredModel
    ? [configuredModel]
    : [...DEFAULT_MODELS];

  let lastError: unknown = null;

  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: "user",
            parts: [
              { text: EXTRACTION_PROMPT },
              {
                inlineData: {
                  mimeType,
                  data: base64Data,
                },
              },
            ],
          },
        ],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: GEMINI_RESPONSE_SCHEMA,
        },
      });

      const rawText = response.text;
      if (!rawText) {
        return NextResponse.json(
          { error: "ה-AI לא הצליח לחלץ טקסט מהתמונה. נסה צילום חד יותר." },
          { status: 422 }
        );
      }

      const rawJson = parseModelJson(rawText);
      const validated = scannedVaultItemSchema.safeParse(rawJson);

      if (!validated.success) {
        console.error(
          "[/api/scan] Zod validation failed:",
          validated.error.flatten()
        );
        return NextResponse.json(
          { error: "לא הצלחנו לזהות פרטים ברורים מהתמונה. ניתן למלא ידנית." },
          { status: 422 }
        );
      }

      return NextResponse.json({ item: validated.data, model });
    } catch (error) {
      lastError = error;
      const errObj = error as { status?: number; message?: string } | null;
      const msg = String(errObj?.message ?? "").toLowerCase();
      const shouldFallback =
        errObj?.status === 404 ||
        errObj?.status === 429 ||
        errObj?.status === 503 ||
        msg.includes("not found") ||
        msg.includes("quota") ||
        msg.includes("resource_exhausted") ||
        msg.includes("overloaded");

      console.error(`[/api/scan] Model "${model}" failed:`, error);

      if (!shouldFallback) {
        break;
      }
    }
  }

  const classified = classifyGeminiError(lastError);
  return NextResponse.json(
    {
      error: `${classified.message} (${classified.code})`,
      code: classified.code,
    },
    { status: classified.status }
  );
}
