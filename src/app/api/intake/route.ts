import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, after, type NextRequest } from "next/server";
import { findPotentialDuplicate } from "@/lib/duplicate-check";
import {
  ALLOWED_SCAN_MIME_TYPES,
  deleteGeminiTempFile,
  extractVaultItemWithGemini,
} from "@/lib/gemini-extract";
import { getSupabaseConfig } from "@/lib/supabase/config";
import {
  VAULT_STORAGE_BUCKET,
  mapDbRowToVaultItem,
  type VaultItemDbRow,
} from "@/lib/vault-repository";
import {
  formatMoney,
  inferMimeTypeFromName,
  isSafeHttpUrl,
  isValidIsoDate,
  normalizeDocumentCategory,
  normalizeTags,
  type CurrencyCode,
} from "@/types/vault";

export const maxDuration = 60;

const MAX_INTAKE_FILE_BYTES = 4.5 * 1024 * 1024;
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const intakeRateBuckets = new Map<string, number[]>();

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};

function isRateLimited(tokenHash: string): boolean {
  const now = Date.now();
  if (intakeRateBuckets.size > 200) {
    for (const [key, stamps] of intakeRateBuckets.entries()) {
      const fresh = stamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) intakeRateBuckets.delete(key);
      else intakeRateBuckets.set(key, fresh);
    }
  }
  const recent = (intakeRateBuckets.get(tokenHash) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    intakeRateBuckets.set(tokenHash, recent);
    return true;
  }
  recent.push(now);
  intakeRateBuckets.set(tokenHash, recent);
  return false;
}

function extractRawToken(request: NextRequest): string | null {
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (authHeader.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16 && token.length <= 200) return token;
  }
  const customHeader = request.headers.get("x-vault-token")?.trim() ?? "";
  if (customHeader.length >= 16 && customHeader.length <= 200) {
    return customHeader;
  }
  return null;
}

/**
 * Authenticated 1-Tap iOS Share-to-Vault Intake Endpoint.
 * Accepts an image, PDF, or WhatsApp/SMS text (multipart/form-data or JSON),
 * extracts structured fields with Gemini Flash, guards against duplicates,
 * saves directly into the family vault, and returns a concise Hebrew message
 * suitable for Apple Shortcuts' "Show Notification" action.
 */
export async function POST(request: NextRequest) {
  const rawToken = extractRawToken(request);
  if (!rawToken) {
    return NextResponse.json(
      { error: "חסר טוקן אימות (Authorization: Bearer <token>)." },
      { status: 401 }
    );
  }

  const publicConfig = getSupabaseConfig();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!publicConfig || !serviceRoleKey) {
    return NextResponse.json(
      { error: "השרת אינו מוגדר לחיבור Supabase (חסר SUPABASE_SERVICE_ROLE_KEY)." },
      { status: 503 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "סריקת AI אינה מוגדרת בשרת (חסר GEMINI_API_KEY)." },
      { status: 503 }
    );
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  if (isRateLimited(tokenHash)) {
    return NextResponse.json(
      { error: "נשלחו יותר מדי בקשות בדקה האחרונה. נסה שוב בעוד רגע." },
      { status: 429 }
    );
  }

  const supabase = createClient(publicConfig.url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verify token hash AND confirm member is still active in family_members
  const { data: tokenRow, error: tokenErr } = await supabase
    .from("family_intake_tokens")
    .select("id, member_email")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenRow) {
    return NextResponse.json(
      { error: "טוקן האימות אינו תקין או שבוטל." },
      { status: 401 }
    );
  }

  const { data: memberRow, error: memberErr } = await supabase
    .from("family_members")
    .select("email, display_name")
    .eq("email", (tokenRow.member_email as string).toLowerCase())
    .maybeSingle();

  if (memberErr || !memberRow) {
    return NextResponse.json(
      { error: "החשבון אינו משויך עוד לכספת המשפחתית." },
      { status: 403 }
    );
  }

  const memberDisplayName =
    (memberRow.display_name as string)?.trim() || "משפחה";

  // Parse input: multipart/form-data (file + optional text) OR JSON ({ text })
  const contentType = request.headers.get("content-type") ?? "";
  let fileBuffer: Buffer | null = null;
  let fileName = "shared-voucher.jpg";
  let mimeType = "image/jpeg";
  let sharedText = "";
  let allowDuplicate = false;

  if (contentType.includes("application/json")) {
    let body: { text?: unknown; allowDuplicate?: unknown };
    try {
      body = (await request.json()) as {
        text?: unknown;
        allowDuplicate?: unknown;
      };
    } catch {
      return NextResponse.json(
        { error: "גוף הבקשה אינו JSON תקין." },
        { status: 400 }
      );
    }
    sharedText = typeof body.text === "string" ? body.text.trim() : "";
    allowDuplicate = body.allowDuplicate === true;
  } else {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json(
        { error: "לא ניתן לקרוא את הנתונים שנשלחו." },
        { status: 400 }
      );
    }

    const rawText = formData.get("text") ?? formData.get("message");
    if (typeof rawText === "string") {
      sharedText = rawText.trim();
    }
    allowDuplicate = formData.get("allowDuplicate") === "true";

    const uploaded = formData.get("file") ?? formData.get("image");
    if (typeof uploaded === "string" && uploaded.trim().length > 0) {
      sharedText = sharedText
        ? `${sharedText}\n${uploaded.trim()}`
        : uploaded.trim();
    } else if (uploaded instanceof File && uploaded.size > 0) {
      const lowerType = (uploaded.type || "").toLowerCase();
      const lowerName = (uploaded.name || "").toLowerCase();
      const isPlainTextFile =
        lowerType.startsWith("text/") || lowerName.endsWith(".txt");

      if (isPlainTextFile && uploaded.size <= 100 * 1024) {
        const textFromFile = (await uploaded.text()).trim();
        if (textFromFile) {
          sharedText = sharedText
            ? `${sharedText}\n${textFromFile}`
            : textFromFile;
        }
      } else {
        if (uploaded.size > MAX_INTAKE_FILE_BYTES) {
          return NextResponse.json(
            { error: "גודל הקובץ לשליחה מהירה מוגבל ל-4.5MB." },
            { status: 400 }
          );
        }
        mimeType = inferMimeTypeFromName(uploaded.name, uploaded.type);
        if (!ALLOWED_SCAN_MIME_TYPES.has(mimeType)) {
          return NextResponse.json(
            {
              error:
                "פורמט קובץ לא נתמך. ניתן לשלוח תמונות (JPG/PNG/WebP/HEIC), קבצי PDF או טקסט.",
            },
            { status: 400 }
          );
        }
        fileName = uploaded.name || `shared.${MIME_TO_EXT[mimeType] ?? "jpg"}`;
        fileBuffer = Buffer.from(await uploaded.arrayBuffer());
      }
    }
  }

  if (!fileBuffer && sharedText.length < 3) {
    return NextResponse.json(
      { error: "יש לשלוח תמונה, קובץ PDF או הודעת טקסט/קישור לשמירה." },
      { status: 400 }
    );
  }

  let geminiFileName: string | null = null;
  try {
    const extracted = await extractVaultItemWithGemini({
      apiKey,
      fileBuffer,
      mimeType,
      text: sharedText || null,
      logPrefix: "[/api/intake]",
    });
    geminiFileName = extracted.geminiUploadedFileName;

    if (!extracted.ok) {
      return NextResponse.json(
        { error: extracted.error },
        { status: extracted.status }
      );
    }

    const scanned = extracted.item;

    // Duplicate guard against active family vault items
    if (!allowDuplicate) {
      const { data: existingRows } = await supabase
        .from("vault_items")
        .select(
          "id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
        )
        .neq("status", "archived")
        .limit(500);

      const existingItems = (existingRows ?? []).map((row) =>
        mapDbRowToVaultItem({
          ...(row as unknown as VaultItemDbRow),
          item_attachments: [],
        })
      );

      const dup = findPotentialDuplicate(
        {
          cardCode: scanned.cardCode,
          receiptNumber: scanned.receiptNumber,
          referenceNumber: scanned.referenceNumber,
          merchantOrIssuer: scanned.merchantOrIssuer,
        },
        existingItems
      );

      if (dup) {
        return NextResponse.json(
          {
            ok: false,
            duplicate: true,
            message: `כבר קיים בכספת (${dup.reason}): ${dup.item.title}`,
            existingItem: {
              id: dup.item.id,
              title: dup.item.title,
              merchantOrIssuer: dup.item.merchantOrIssuer,
            },
          },
          { status: 409 }
        );
      }
    }

    const expiresAt =
      scanned.expiresAt && isValidIsoDate(scanned.expiresAt)
        ? scanned.expiresAt
        : null;
    const tags = normalizeTags(scanned.tags ?? []);
    const currency: CurrencyCode = scanned.currency ?? "ILS";
    const safeAmount =
      typeof scanned.amount === "number" &&
      Number.isFinite(scanned.amount) &&
      scanned.amount > 0
        ? Number(scanned.amount.toFixed(2))
        : 0;
    const safeRedeemUrl =
      scanned.redeemUrl && isSafeHttpUrl(scanned.redeemUrl)
        ? scanned.redeemUrl.trim()
        : undefined;

    const metadata =
      scanned.itemType === "document"
        ? {
            documentCategory: normalizeDocumentCategory(
              scanned.documentCategory ?? "כללי"
            ),
            ...(scanned.ownerName ? { ownerName: scanned.ownerName } : {}),
            ...(scanned.referenceNumber
              ? { referenceNumber: scanned.referenceNumber }
              : {}),
          }
        : scanned.itemType === "store_credit"
          ? {
              originalAmount: safeAmount,
              remainingBalance: safeAmount,
              currency,
              ...(scanned.cardCode ? { cardCode: scanned.cardCode } : {}),
              ...(scanned.branch ? { branch: scanned.branch } : {}),
              ...(scanned.receiptNumber
                ? { receiptNumber: scanned.receiptNumber }
                : {}),
            }
          : {
              originalAmount: safeAmount,
              remainingBalance: safeAmount,
              currency,
              ...(scanned.cardCode ? { cardCode: scanned.cardCode } : {}),
              ...(scanned.pinCode ? { pinCode: scanned.pinCode } : {}),
              ...(safeRedeemUrl ? { redeemUrl: safeRedeemUrl } : {}),
            };

    const { data: inserted, error: insertErr } = await supabase
      .from("vault_items")
      .insert({
        item_type: scanned.itemType,
        title: scanned.title,
        merchant_or_issuer: scanned.merchantOrIssuer,
        status: "active",
        expires_at: expiresAt,
        notes: scanned.notes ?? null,
        tags,
        metadata,
        created_by_name: memberDisplayName,
      })
      .select("id")
      .single();

    if (insertErr || !inserted) {
      console.error("[/api/intake] Insert failed:", insertErr);
      return NextResponse.json(
        { error: "שמירת הפריט בכספת נכשלה." },
        { status: 500 }
      );
    }

    const newItemId = inserted.id as string;

    // Upload attached image/PDF directly to private Storage bucket if provided
    if (fileBuffer) {
      const ext = MIME_TO_EXT[mimeType] ?? "jpg";
      const storagePath = `${newItemId}/${randomUUID()}.${ext}`;
      const { error: uploadErr } = await supabase.storage
        .from(VAULT_STORAGE_BUCKET)
        .upload(storagePath, fileBuffer, {
          contentType: mimeType,
          upsert: false,
        });

      if (!uploadErr) {
        await supabase.from("item_attachments").insert({
          item_id: newItemId,
          storage_path: storagePath,
          file_name: fileName.slice(0, 200),
          mime_type: mimeType,
          file_size_bytes: fileBuffer.byteLength,
        });
      }
    }

    // Update last_used_at non-blocking
    after(async () => {
      await supabase
        .from("family_intake_tokens")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", tokenRow.id);
    });

    const amountSuffix =
      scanned.itemType !== "document" && safeAmount > 0
        ? ` (${formatMoney(safeAmount, currency)})`
        : "";

    return NextResponse.json(
      {
        ok: true,
        message: `נוסף לכספת: ${scanned.title}${amountSuffix}`,
        item: {
          id: newItemId,
          title: scanned.title,
          merchantOrIssuer: scanned.merchantOrIssuer,
          itemType: scanned.itemType,
          amount: safeAmount,
          currency,
        },
      },
      { status: 201 }
    );
  } finally {
    if (geminiFileName) {
      const fileToDelete = geminiFileName;
      after(async () => {
        await deleteGeminiTempFile(apiKey, fileToDelete, "[/api/intake]");
      });
    }
  }
}
