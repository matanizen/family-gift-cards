import {
  GoogleGenAI,
  Type,
  createPartFromUri,
  type Part,
  type Schema,
} from "@google/genai";
import { NextResponse, after, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import { scannedVaultItemSchema } from "@/lib/scan-schema";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { VAULT_STORAGE_BUCKET } from "@/lib/vault-repository";
import { DOCUMENT_CATEGORIES, inferMimeTypeFromName } from "@/types/vault";

export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB cap for direct FormData uploads
const MAX_STAGED_SCAN_BYTES = 50 * 1024 * 1024; // 50 MB cap for Supabase-staged PDFs
const MAX_INLINE_GEMINI_BYTES = 15 * 1024 * 1024; // Switch to Gemini Files API above 15 MB
const STAGED_SCAN_PATH_RE =
  /^_scan-tmp\/[0-9a-zA-Z_-]+\.(jpg|jpeg|png|webp|heic|heif|pdf)$/;

const ALLOWED_MIME_TYPES = new Set([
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

const EXTRACTION_PROMPT = `You are an expert assistant extracting structured details from photos, screenshots, or PDF files for an Israeli Family Vault app (הכספת המשפחתית).

Analyze the provided image or PDF document (which may be single-page or multi-page, in Hebrew, English, or mixed) and extract structured JSON matching the schema:
- Classify accurately between:
  1. "gift_card": gift cards, digital vouchers (including PDF gift vouchers like BUYME, Dream Card, Tav Hazahav, Max Back, gift certificates).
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
- If a redemption link, gift-card website, balance-check URL, or browser address bar URL is visible anywhere in the file (e.g. "https://...", "www.example.co.il", or "buyme.co.il/..."), extract the exact visible link into "redeemUrl" (prefix with "https://" if protocol is omitted).
- Never invent codes, PINs, amounts, URLs, or policy numbers that are not clearly visible in the file — simply omit missing optional fields.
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
  if (auth.status === "unconfigured" && process.env.NODE_ENV === "production") {
    return NextResponse.json(
      { error: "יש להגדיר את חיבור Supabase לפני הפעלת סריקת AI בפרודקשן." },
      { status: 503 }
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

  const rateKey =
    auth.status === "authorized"
      ? `user:${auth.member.email}`
      : `ip:${
          request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
          request.headers.get("x-real-ip")?.trim() ||
          "local"
        }`;
  if (isRateLimited(rateKey)) {
    return NextResponse.json(
      { error: "בוצעו יותר מדי סריקות בדקה האחרונה. נסה שוב בעוד רגע." },
      { status: 429 }
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  let fileBuffer: Buffer | null = null;
  let mimeType = "image/jpeg";
  let stagedStoragePath: string | null = null;

  if (contentType.includes("application/json")) {
    let body: { storagePath?: unknown; mimeType?: unknown };
    try {
      body = (await request.json()) as {
        storagePath?: unknown;
        mimeType?: unknown;
      };
    } catch {
      return NextResponse.json(
        { error: "בקשת הסריקה אינה תקינה." },
        { status: 400 }
      );
    }

    const path = typeof body.storagePath === "string" ? body.storagePath.trim() : "";
    if (!STAGED_SCAN_PATH_RE.test(path) || path.length > 300) {
      return NextResponse.json(
        { error: "נתיב הקובץ לסריקה אינו תקין." },
        { status: 400 }
      );
    }

    stagedStoragePath = path;
    const requestedMime = inferMimeTypeFromName(
      path,
      typeof body.mimeType === "string" ? body.mimeType : undefined
    );

    if (!ALLOWED_MIME_TYPES.has(requestedMime)) {
      return NextResponse.json(
        { error: "פורמט קובץ לא נתמך. ניתן לסרוק JPG, PNG, WebP, HEIC או PDF." },
        { status: 400 }
      );
    }
    mimeType = requestedMime;
  } else {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "לא ניתן לקרוא את הקובץ שנשלח." },
        { status: 400 }
      );
    }

    const uploaded = formData.get("file") ?? formData.get("image");
    if (!(uploaded instanceof File)) {
      return NextResponse.json(
        { error: "יש לבחור תמונה או קובץ PDF לסריקה." },
        { status: 400 }
      );
    }

    if (uploaded.size === 0 || uploaded.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "גודל הקובץ לסריקה ישירה חייב להיות עד 5MB." },
        { status: 400 }
      );
    }

    mimeType = inferMimeTypeFromName(uploaded.name, uploaded.type);

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        { error: "פורמט קובץ לא נתמך. ניתן לסרוק JPG, PNG, WebP, HEIC או PDF." },
        { status: 400 }
      );
    }

    fileBuffer = Buffer.from(await uploaded.arrayBuffer());
  }

  const ai = new GoogleGenAI({ apiKey });
  const configuredModel = process.env.GEMINI_MODEL?.trim();
  const modelsToTry = configuredModel
    ? [configuredModel, ...DEFAULT_MODELS.filter((m) => m !== configuredModel)]
    : [...DEFAULT_MODELS];

  let geminiUploadedFileName: string | null = null;
  let lastError: unknown = null;

  try {
    // Download staged large PDF (> 3.8 MB) server-side from private Supabase Storage
    if (stagedStoragePath) {
      const supabase = await createSupabaseServerClient();
      const { data: blob, error: downloadError } = await supabase.storage
        .from(VAULT_STORAGE_BUCKET)
        .download(stagedStoragePath);

      if (downloadError || !blob) {
        console.error(
          "[/api/scan] Failed downloading staged file:",
          downloadError
        );
        return NextResponse.json(
          { error: "טעינת קובץ ה-PDF לסריקה נכשלה. ניתן למלא את הפרטים ידנית." },
          { status: 502 }
        );
      }

      if (blob.size === 0 || blob.size > MAX_STAGED_SCAN_BYTES) {
        return NextResponse.json(
          { error: "גודל קובץ ה-PDF לסריקה חייב להיות עד 50MB." },
          { status: 400 }
        );
      }

      fileBuffer = Buffer.from(await blob.arrayBuffer());
    }

    if (!fileBuffer) {
      return NextResponse.json(
        { error: "לא התקבל קובץ לסריקה." },
        { status: 400 }
      );
    }

    // Build multimodal content part: inline base64 up to 15 MB, Gemini Files API for 15–50 MB
    let mediaPart: Part;
    if (fileBuffer.byteLength <= MAX_INLINE_GEMINI_BYTES) {
      mediaPart = {
        inlineData: {
          mimeType,
          data: fileBuffer.toString("base64"),
        },
      };
    } else {
      let uploadedToGemini = await ai.files.upload({
        file: new Blob([new Uint8Array(fileBuffer)], { type: mimeType }),
        config: { mimeType },
      });
      if (!uploadedToGemini.uri) {
        return NextResponse.json(
          { error: "העלאת ה-PDF למנוע הסריקה נכשלה. ניתן למלא ידנית." },
          { status: 502 }
        );
      }
      geminiUploadedFileName = uploadedToGemini.name ?? null;

      // Poll until Gemini finishes indexing large PDFs (> 15 MB) so generateContent never 400s
      if (geminiUploadedFileName && uploadedToGemini.state === "PROCESSING") {
        for (let attempt = 0; attempt < 10; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          uploadedToGemini = await ai.files.get({
            name: geminiUploadedFileName,
          });
          if (uploadedToGemini.state !== "PROCESSING") break;
        }
        if (uploadedToGemini.state === "FAILED") {
          return NextResponse.json(
            { error: "עיבוד קובץ ה-PDF במנוע הסריקה נכשל. ניתן למלא ידנית." },
            { status: 422 }
          );
        }
      }

      mediaPart = createPartFromUri(uploadedToGemini.uri!, mimeType);
    }

    for (const model of modelsToTry) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: "user",
              parts: [{ text: EXTRACTION_PROMPT }, mediaPart],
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
            {
              error:
                "ה-AI לא הצליח לחלץ טקסט מהקובץ. נסה קובץ ברור יותר או מלא ידנית.",
            },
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
            { error: "לא הצלחנו לזהות פרטים ברורים מהקובץ. ניתן למלא ידנית." },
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
  } finally {
    // Run temp storage & Gemini file cleanup non-blocking after sending response
    const pathToClean = stagedStoragePath;
    const geminiFileToClean = geminiUploadedFileName;
    if (pathToClean || geminiFileToClean) {
      const supabaseForCleanup = pathToClean
        ? await createSupabaseServerClient().catch(() => null)
        : null;
      after(async () => {
        if (pathToClean && supabaseForCleanup) {
          try {
            await supabaseForCleanup.storage
              .from(VAULT_STORAGE_BUCKET)
              .remove([pathToClean]);
          } catch (cleanupErr) {
            console.error(
              "[/api/scan] Failed cleaning up temp storage file:",
              cleanupErr
            );
          }
        }
        if (geminiFileToClean) {
          try {
            await ai.files.delete({ name: geminiFileToClean });
          } catch (cleanupErr) {
            console.error(
              "[/api/scan] Failed deleting Gemini temp file:",
              cleanupErr
            );
          }
        }
      });
    }
  }
}
