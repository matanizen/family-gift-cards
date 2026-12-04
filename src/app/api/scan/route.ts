import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { NextResponse, type NextRequest } from "next/server";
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
 * Lightweight in-memory sliding-window rate limiter per IP.
 * Protects Gemini API quota during Phase 1 before Phase 2 adds Google OAuth
 * family allowlist protection on every API route.
 */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const requestTimestampsByIp = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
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
      nullable: true,
      description:
        "Expiration or renewal date formatted strictly as YYYY-MM-DD (convert Israeli DD/MM/YYYY dates carefully). Null if none is shown.",
    },
    amount: {
      type: Type.NUMBER,
      nullable: true,
      description:
        "Monetary amount / balance for gift cards or store credits as a number. Null for documents or if not shown.",
    },
    currency: {
      type: Type.STRING,
      enum: ["ILS", "USD", "EUR"],
      nullable: true,
      description: "Currency code (default ILS for ₪ / NIS).",
    },
    cardCode: {
      type: Type.STRING,
      nullable: true,
      description:
        "Voucher code, barcode number, or gift card number if visible.",
    },
    pinCode: {
      type: Type.STRING,
      nullable: true,
      description: "PIN, CVV, or security code if visible on a gift card.",
    },
    branch: {
      type: Type.STRING,
      nullable: true,
      description: "Store branch name if shown on a store credit receipt.",
    },
    receiptNumber: {
      type: Type.STRING,
      nullable: true,
      description: "Receipt or credit slip number if shown.",
    },
    documentCategory: {
      type: Type.STRING,
      enum: [...DOCUMENT_CATEGORIES],
      nullable: true,
      description:
        "Best matching Hebrew category for documents: ביטוח, רכב, בית, בריאות, נסיעות, אחריות, or כללי.",
    },
    ownerName: {
      type: Type.STRING,
      nullable: true,
      description:
        "Person or family label the document belongs to (default 'משפחתי' if unclear).",
    },
    referenceNumber: {
      type: Type.STRING,
      nullable: true,
      description:
        "Policy number, invoice number, license plate, or official reference number.",
    },
    notes: {
      type: Type.STRING,
      nullable: true,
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
- Never invent codes, PINs, amounts, or policy numbers that are not clearly visible — return null for missing fields.
- Keep title and notes concise, helpful, and written in natural Hebrew.`;

export async function POST(request: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY;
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

  try {
    const arrayBuffer = await uploaded.arrayBuffer();
    const base64Data = Buffer.from(arrayBuffer).toString("base64");

    const ai = new GoogleGenAI({ apiKey });
    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";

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

    const rawJson = JSON.parse(rawText);
    const validated = scannedVaultItemSchema.safeParse(rawJson);

    if (!validated.success) {
      return NextResponse.json(
        { error: "לא הצלחנו לזהות פרטים ברורים מהתמונה. ניתן למלא ידנית." },
        { status: 422 }
      );
    }

    return NextResponse.json({ item: validated.data });
  } catch (error) {
    console.error("[/api/scan] Gemini extraction failed:", error);
    return NextResponse.json(
      {
        error:
          "אירעה שגיאה בעת ניתוח התמונה. בדוק שהתמונה ברורה או נסה שוב בעוד רגע.",
      },
      { status: 500 }
    );
  }
}
