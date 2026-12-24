import {
  GoogleGenAI,
  Type,
  createPartFromUri,
  type Part,
  type Schema,
} from "@google/genai";
import {
  scannedVaultItemSchema,
  type ScannedVaultItem,
} from "@/lib/scan-schema";
import { DOCUMENT_CATEGORIES } from "@/types/vault";

export const MAX_INLINE_GEMINI_BYTES = 15 * 1024 * 1024; // Switch to Gemini Files API above 15 MB

export const ALLOWED_SCAN_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

/**
 * Current Google AI Studio Free-Tier multimodal Flash models.
 * `gemini-2.5-flash` was deprecated in favor of `gemini-3.5-flash-lite` (optimized
 * for document parsing & extraction) with `gemini-3.8-flash` as fallback.
 */
const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;

/**
 * Cap upstream model attempts per user request so fallback cannot multiply
 * Gemini spend beyond 2 calls (and callers can also charge fallback attempts
 * against daily AI quotas via `onBeforeFallbackAttempt`).
 */
export const MAX_GEMINI_MODEL_ATTEMPTS = 2;

export function resolveGeminiModelsToTry(
  configuredModel?: string | null
): string[] {
  const trimmed = configuredModel?.trim();
  const candidates = trimmed
    ? [trimmed, ...DEFAULT_MODELS.filter((m) => m !== trimmed)]
    : [...DEFAULT_MODELS];
  return candidates.slice(0, MAX_GEMINI_MODEL_ATTEMPTS);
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
      description: "Store, brand, insurer, or issuing organization name.",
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
        "Redemption, voucher, or balance-check website URL if clearly printed or shown in the image/screenshot/message (e.g. 'https://buyme.co.il/...' or 'https://www.dreamcard.co.il'). Omit if no link or website address is visible.",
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
    tags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "Up to 3 short, useful Hebrew tags (without # prefix) to help organize the item, e.g. ['מסעדות', 'מתנה'], ['אופנה', 'ילדים'], or ['ביטוח', 'רכב'].",
    },
    confidence: {
      type: Type.STRING,
      enum: ["high", "medium", "low"],
      description: "Overall confidence in the extracted fields.",
    },
  },
  required: ["itemType", "title", "merchantOrIssuer", "confidence"],
};

const EXTRACTION_PROMPT = `You are an expert assistant extracting structured details from photos, screenshots, PDF files, or forwarded WhatsApp/SMS/email messages for an Israeli Family Vault app (הכספת המשפחתית).

Analyze the provided content (which may be an image, single/multi-page PDF, or text message in Hebrew, English, or mixed) and extract structured JSON matching the schema:
- Classify accurately between:
  1. "gift_card": gift cards, digital vouchers (including PDF or SMS/WhatsApp gift vouchers like BUYME, Dream Card, Tav Hazahav, Max Back, gift certificates).
  2. "store_credit": store credit slips, return/exchange vouchers (זיכוי / פתק החלפה עם יתרה).
  3. "document": insurance policies (פוליסת ביטוח), vehicle licenses/tests, warranties (תעודת אחריות), contracts, tax/home/health/travel documents, receipts/invoices worth keeping.
- For PDF documents (such as insurance policies or warranties), carefully extract:
  - Clear Hebrew title (e.g., "פוליסת ביטוח דירה", "ביטוח רכב חובה ומקיף", "אחריות למכונת כביסה").
  - Issuing company/insurer in "merchantOrIssuer".
  - Exact policy/renewal expiration date in "expiresAt" (convert Israeli DD/MM/YYYY or DD.MM.YY dates carefully into ISO YYYY-MM-DD).
  - Best matching Hebrew "documentCategory" (ביטוח, רכב, בית, בריאות, נסיעות, אחריות, כללי).
  - Insured person / family member name in "ownerName" (or "משפחתי" if family/household).
  - Policy number, claim/invoice/license number in "referenceNumber".
  - Concise Hebrew summary in "notes" (key coverage highlights, emergency phone number, or deductible).
- Suggest 1 to 3 concise Hebrew tags in "tags" (no "#" symbol, e.g. "מסעדות", "אופנה", "מתנה", "ביטוח", "רכב", "ילדים", "בית", "חו״ל") when clearly relevant.
- If a redemption link, gift-card website, balance-check URL, or browser address bar URL is visible anywhere in the content (e.g. "https://...", "www.example.co.il", or "buyme.co.il/..."), extract the exact visible link into "redeemUrl" (prefix with "https://" if protocol is omitted).
- Never invent codes, PINs, amounts, URLs, or policy numbers that are not clearly visible — simply omit missing optional fields.
- Keep title and notes concise, helpful, and written in natural Hebrew.`;

function parseModelJson(rawText: string): unknown {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

export function classifyGeminiError(error: unknown): {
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
      "אירעה שגיאה בעת ניתוח התוכן. בדוק שהקובץ או הטקסט ברורים או נסה שוב בעוד רגע.",
  };
}

export interface ExtractVaultItemParams {
  apiKey: string;
  fileBuffer?: Buffer | null;
  mimeType?: string;
  text?: string | null;
  logPrefix?: string;
  /**
   * Optional hook invoked before attempting a fallback model (attempt index >= 1).
   * Return `false` to stop retrying (e.g. when daily AI quota is exhausted).
   */
  onBeforeFallbackAttempt?: () => Promise<boolean>;
}

export type ExtractVaultItemResult =
  | {
      ok: true;
      item: ScannedVaultItem;
      model: string;
      geminiUploadedFileName: string | null;
    }
  | {
      ok: false;
      status: number;
      error: string;
      code?: string;
      geminiUploadedFileName: string | null;
    };

/**
 * Runs structured Gemini Flash extraction on an image, PDF (inline <=15MB or
 * Files API 15–50MB with PROCESSING polling), raw SMS/WhatsApp text, or both.
 * Returns `geminiUploadedFileName` so callers can schedule non-blocking cleanup via `after()`.
 */
export async function extractVaultItemWithGemini({
  apiKey,
  fileBuffer = null,
  mimeType = "image/jpeg",
  text = null,
  logPrefix = "[gemini-extract]",
  onBeforeFallbackAttempt,
}: ExtractVaultItemParams): Promise<ExtractVaultItemResult> {
  const ai = new GoogleGenAI({ apiKey });
  const modelsToTry = resolveGeminiModelsToTry(process.env.GEMINI_MODEL);

  let geminiUploadedFileName: string | null = null;
  const parts: Part[] = [{ text: EXTRACTION_PROMPT }];

  if (text && text.trim()) {
    parts.push({
      text: `Forwarded message / text content:\n${text.trim().slice(0, 6000)}`,
    });
  }

  if (fileBuffer && fileBuffer.byteLength > 0) {
    if (fileBuffer.byteLength <= MAX_INLINE_GEMINI_BYTES) {
      parts.push({
        inlineData: {
          mimeType,
          data: fileBuffer.toString("base64"),
        },
      });
    } else {
      let uploadedToGemini = await ai.files.upload({
        file: new Blob([new Uint8Array(fileBuffer)], { type: mimeType }),
        config: { mimeType },
      });
      if (!uploadedToGemini.uri) {
        return {
          ok: false,
          status: 502,
          error: "העלאת ה-PDF למנוע הסריקה נכשלה. ניתן למלא ידנית.",
          geminiUploadedFileName: null,
        };
      }
      geminiUploadedFileName = uploadedToGemini.name ?? null;

      if (geminiUploadedFileName && uploadedToGemini.state === "PROCESSING") {
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          uploadedToGemini = await ai.files.get({
            name: geminiUploadedFileName,
          });
          if (uploadedToGemini.state !== "PROCESSING") break;
        }
        if (uploadedToGemini.state === "FAILED") {
          return {
            ok: false,
            status: 422,
            error: "עיבוד קובץ ה-PDF במנוע הסריקה נכשל. ניתן למלא ידנית.",
            geminiUploadedFileName,
          };
        }
      }

      parts.push(createPartFromUri(uploadedToGemini.uri!, mimeType));
    }
  }

  let lastError: unknown = null;
  for (let idx = 0; idx < modelsToTry.length; idx += 1) {
    const model = modelsToTry[idx];
    if (idx > 0 && onBeforeFallbackAttempt) {
      const canFallback = await onBeforeFallbackAttempt();
      if (!canFallback) {
        return {
          ok: false,
          status: 429,
          code: "DAILY_QUOTA_EXCEEDED",
          error:
            "הגעת למכסת סריקות ה-AI היומית. ניתן להמשיך להזין פרטים ידנית, והמכסה תתאפס בחצות.",
          geminiUploadedFileName,
        };
      }
    }
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [{ role: "user", parts }],
        config: {
          temperature: 0.1,
          responseMimeType: "application/json",
          responseSchema: GEMINI_RESPONSE_SCHEMA,
        },
      });

      const rawText = response.text;
      if (!rawText) {
        return {
          ok: false,
          status: 422,
          error:
            "ה-AI לא הצליח לחלץ פרטים מהתוכן. נסה קובץ או טקסט ברורים יותר.",
          geminiUploadedFileName,
        };
      }

      const rawJson = parseModelJson(rawText);
      const validated = scannedVaultItemSchema.safeParse(rawJson);

      if (!validated.success) {
        console.error(
          `${logPrefix} Zod validation failed:`,
          validated.error.flatten()
        );
        return {
          ok: false,
          status: 422,
          error: "לא הצלחנו לזהות פרטים ברורים מהתוכן. ניתן למלא ידנית.",
          geminiUploadedFileName,
        };
      }

      return {
        ok: true,
        item: validated.data,
        model,
        geminiUploadedFileName,
      };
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

      console.error(`${logPrefix} Model "${model}" failed:`, error);
      if (!shouldFallback) {
        break;
      }
    }
  }

  const classified = classifyGeminiError(lastError);
  return {
    ok: false,
    status: classified.status,
    error: `${classified.message} (${classified.code})`,
    code: classified.code,
    geminiUploadedFileName,
  };
}

export async function deleteGeminiTempFile(
  apiKey: string,
  fileName: string,
  logPrefix = "[gemini-extract]"
): Promise<void> {
  try {
    const ai = new GoogleGenAI({ apiKey });
    await ai.files.delete({ name: fileName });
  } catch (cleanupErr) {
    console.error(`${logPrefix} Failed deleting Gemini temp file:`, cleanupErr);
  }
}
