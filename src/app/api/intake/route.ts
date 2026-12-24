import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, after, type NextRequest } from "next/server";
import {
  encryptSecretString,
  encryptVaultMetadataSecrets,
} from "@/lib/crypto/envelope";
import { resolveHouseholdDek } from "@/lib/crypto/household-dek";
import { sealPayloadForE2eeHousehold } from "@/lib/crypto/sealed-box-server";
import { findPotentialDuplicate } from "@/lib/duplicate-check";
import {
  ALLOWED_SCAN_MIME_TYPES,
  deleteGeminiTempFile,
  extractVaultItemWithGemini,
} from "@/lib/gemini-extract";
import {
  checkHouseholdStorageQuota,
  consumeHouseholdAiScanQuota,
} from "@/lib/quotas";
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

function intakeError(message: string, status: number) {
  return NextResponse.json(
    { ok: false, error: message, message },
    { status }
  );
}

/**
 * Authenticated 1-Tap iOS Share-to-Vault Intake Endpoint (Multi-Household).
 * Accepts an image, PDF, or WhatsApp/SMS text (multipart/form-data or JSON),
 * extracts structured fields with Gemini Flash, guards against duplicates strictly
 * within the token's household, encrypts sensitive fields via Option 1 Envelope
 * Encryption, saves directly into the household's vault, and returns a concise
 * Hebrew `message` on BOTH success and error suitable for Apple Shortcuts.
 */
export async function POST(request: NextRequest) {
  const rawToken = extractRawToken(request);
  if (!rawToken) {
    return intakeError("חסר טוקן אימות (X-Vault-Token או Bearer).", 401);
  }

  const publicConfig = getSupabaseConfig();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!publicConfig.url || !serviceRoleKey) {
    return intakeError(
      "השרת אינו מוגדר לחיבור Supabase (חסר SUPABASE_SERVICE_ROLE_KEY).",
      503
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return intakeError("סריקת AI אינה מוגדרת בשרת (חסר GEMINI_API_KEY).", 503);
  }

  const tokenHash = createHash("sha256").update(rawToken).digest("hex");
  if (isRateLimited(tokenHash)) {
    return intakeError(
      "נשלחו יותר מדי בקשות בדקה האחרונה. נסה שוב בעוד רגע.",
      429
    );
  }

  const supabase = createClient(publicConfig.url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Verify token hash AND confirm member is still active in that household
  const { data: tokenRow, error: tokenErr } = await supabase
    .from("family_intake_tokens")
    .select("id, household_id, member_email")
    .eq("token_hash", tokenHash)
    .maybeSingle();

  if (tokenErr || !tokenRow || !tokenRow.household_id) {
    return intakeError("טוקן האימות אינו תקין או שבוטל.", 401);
  }

  const householdId = tokenRow.household_id as string;
  const memberEmail = (tokenRow.member_email as string).toLowerCase();

  const [memberRes, householdRes] = await Promise.all([
    supabase
      .from("family_members")
      .select("email, display_name")
      .eq("household_id", householdId)
      .eq("email", memberEmail)
      .maybeSingle(),
    supabase
      .from("households")
      .select("id, wrapped_dek, encryption_mode, e2ee_public_key_jwk")
      .eq("id", householdId)
      .maybeSingle(),
  ]);

  if (memberRes.error || !memberRes.data || householdRes.error || !householdRes.data) {
    return intakeError("החשבון אינו משויך עוד לכספת המשפחתית.", 403);
  }

  const memberDisplayName =
    (memberRes.data.display_name as string)?.trim() || "משפחה";
  const isE2eeHousehold = householdRes.data.encryption_mode === "e2ee";
  const e2eePublicKeyJwk = isE2eeHousehold
    ? (householdRes.data.e2ee_public_key_jwk as Record<string, unknown> | null)
    : null;

  if (isE2eeHousehold && !e2eePublicKeyJwk) {
    console.error(
      `[/api/intake] Refusing plaintext fallback for E2EE household ${householdId}: missing e2ee_public_key_jwk`
    );
    return intakeError(
      "מפתח ההצפנה הציבורי של הכספת חסר. לא ניתן לשמור פריט ללא הצפנה.",
      500
    );
  }

  const dek = isE2eeHousehold
    ? null
    : await resolveHouseholdDek({
        householdId,
        wrappedDek: householdRes.data.wrapped_dek as string | null,
        supabase,
        createIfMissing: true,
      });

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
      return intakeError("גוף הבקשה אינו JSON תקין.", 400);
    }
    sharedText = typeof body.text === "string" ? body.text.trim() : "";
    allowDuplicate = body.allowDuplicate === true;
  } else {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return intakeError("לא ניתן לקרוא את הנתונים שנשלחו.", 400);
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
          return intakeError("גודל הקובץ לשליחה מהירה מוגבל ל-4.5MB.", 400);
        }
        mimeType = inferMimeTypeFromName(uploaded.name, uploaded.type);
        if (!ALLOWED_SCAN_MIME_TYPES.has(mimeType)) {
          return intakeError(
            "פורמט קובץ לא נתמך. ניתן לשלוח תמונות (JPG/PNG/WebP/HEIC), קבצי PDF או טקסט.",
            400
          );
        }
        fileName = uploaded.name || `shared.${MIME_TO_EXT[mimeType] ?? "jpg"}`;
        fileBuffer = Buffer.from(await uploaded.arrayBuffer());
      }
    }
  }

  if (!fileBuffer && sharedText.length < 3) {
    return intakeError("יש לשלוח תמונה, קובץ PDF או הודעת טקסט/קישור לשמירה.", 400);
  }

  // Enforce global, per-user, and per-household daily AI scan quota before calling Gemini
  const aiQuota = await consumeHouseholdAiScanQuota(householdId, supabase, {
    memberEmail,
  });
  if (!aiQuota.allowed) {
    return intakeError(
      aiQuota.errorHebrew ?? "הכספת הגיעה למכסת סריקות ה-AI היומית.",
      429
    );
  }

  // Enforce atomic per-household Storage reservation if an attachment is included
  let attachmentSkippedForQuota = false;
  let storageReservationId: string | null = null;
  if (fileBuffer && fileBuffer.byteLength > 0) {
    const reserveRes = await supabase.rpc("reserve_household_storage", {
      p_household_id: householdId,
      p_bytes: fileBuffer.byteLength,
      p_object_count: 1,
      p_scope: "vault",
    });
    if (!reserveRes.error) {
      const row = (
        Array.isArray(reserveRes.data) ? reserveRes.data[0] : reserveRes.data
      ) as { allowed?: boolean; reservation_id?: string | null } | null;
      if (!row?.allowed) {
        attachmentSkippedForQuota = true;
      } else {
        storageReservationId = row.reservation_id ?? null;
      }
    } else if (
      reserveRes.error.code === "42883" ||
      reserveRes.error.message?.toLowerCase().includes("could not find the function")
    ) {
      console.warn(
        "[/api/intake] Migration 012 (reserve_household_storage) not applied yet; falling back to checkHouseholdStorageQuota."
      );
      const storageQuota = await checkHouseholdStorageQuota(
        householdId,
        fileBuffer.byteLength,
        supabase
      );
      if (!storageQuota.allowed) {
        attachmentSkippedForQuota = true;
      }
    } else {
      attachmentSkippedForQuota = true;
    }
  }

  let geminiFileName: string | null = null;
  try {
    const extracted = await extractVaultItemWithGemini({
      apiKey,
      fileBuffer,
      mimeType,
      text: sharedText || null,
      logPrefix: "[/api/intake]",
      onBeforeFallbackAttempt: async () => {
        const fallbackQuota = await consumeHouseholdAiScanQuota(
          householdId,
          supabase,
          { memberEmail }
        );
        return fallbackQuota.allowed;
      },
    });
    geminiFileName = extracted.geminiUploadedFileName;

    if (attachmentSkippedForQuota) {
      fileBuffer = null;
    }

    if (!extracted.ok) {
      return intakeError(extracted.error, extracted.status);
    }

    const scanned = extracted.item;

    // Duplicate guard strictly scoped to THIS household's active items
    // (Skipped for Zero-Knowledge E2EE households since server cannot read existing codes)
    if (!allowDuplicate && !isE2eeHousehold) {
      const { data: existingRows } = await supabase
        .from("vault_items")
        .select(
          "id, household_id, item_type, title, merchant_or_issuer, status, expires_at, notes, tags, metadata, created_by_name, created_at"
        )
        .eq("household_id", householdId)
        .neq("status", "archived")
        .limit(500);

      const existingItems = (existingRows ?? []).map((row) =>
        mapDbRowToVaultItem(
          {
            ...(row as unknown as VaultItemDbRow),
            item_attachments: [],
          },
          undefined,
          { householdId, dek }
        )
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
        const dupMsg = `כבר קיים בכספת (${dup.reason}): ${dup.item.title}`;
        return NextResponse.json(
          {
            ok: false,
            duplicate: true,
            error: dupMsg,
            message: dupMsg,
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

    const rawMetadata =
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

    let newItemId: string;

    if (isE2eeHousehold && e2eePublicKeyJwk) {
      // Zero-Knowledge Public-Key Sealed Box:
      // Server encrypts with household's RSA-OAEP-256 public key & discards the
      // ephemeral AES key immediately; only unlocked family devices can unseal.
      let sealed: ReturnType<typeof sealPayloadForE2eeHousehold>;
      try {
        sealed = sealPayloadForE2eeHousehold({
          householdId,
          publicKeyJwk: e2eePublicKeyJwk,
          payload: {
            v: 1,
            title: scanned.title,
            merchantOrIssuer: scanned.merchantOrIssuer,
            ...(scanned.notes ? { notes: scanned.notes } : {}),
            tags,
            metadata: rawMetadata,
          },
          attachmentBytes: fileBuffer,
        });
      } catch (sealErr) {
        console.error("[/api/intake] E2EE sealing failed:", sealErr);
        return intakeError("הצפנת הפריט עבור הכספת נכשלה.", 500);
      }

      const { data: inserted, error: insertErr } = await supabase
        .from("vault_items")
        .insert({
          household_id: householdId,
          item_type: scanned.itemType,
          title: "פריט מוצפן",
          merchant_or_issuer: "מוצפן מקצה לקצה",
          status: "active",
          expires_at: expiresAt,
          notes: null,
          tags: [],
          metadata: {},
          is_e2ee: true,
          e2ee_payload: sealed.e2eePayload,
          e2ee_sealed_key: sealed.e2eeSealedKey,
          created_by_email: memberEmail,
          created_by_name: memberDisplayName,
        })
        .select("id")
        .single();

      if (insertErr || !inserted) {
        console.error("[/api/intake] E2EE sealed insert failed:", insertErr);
        return intakeError("שמירת הפריט המוצפן בכספת נכשלה.", 500);
      }

      newItemId = inserted.id as string;

      if (sealed.encryptedAttachment) {
        const storagePath = `${householdId}/${newItemId}/${randomUUID()}.enc`;
        const { error: uploadErr } = await supabase.storage
          .from(VAULT_STORAGE_BUCKET)
          .upload(storagePath, sealed.encryptedAttachment.bytes, {
            contentType: "application/octet-stream",
            upsert: false,
          });

        if (!uploadErr) {
          await supabase.from("item_attachments").insert({
            household_id: householdId,
            item_id: newItemId,
            storage_path: storagePath,
            file_name: fileName.slice(0, 200),
            mime_type: mimeType,
            file_size_bytes: sealed.encryptedAttachment.bytes.byteLength,
            is_encrypted: true,
            enc_iv: sealed.encryptedAttachment.ivB64Url,
            enc_sealed_key: sealed.e2eeSealedKey,
          });
        }
      }
    } else {
      const encryptedMetadata = encryptVaultMetadataSecrets(
        rawMetadata,
        dek,
        householdId
      );
      const encryptedNotes =
        encryptSecretString(scanned.notes ?? null, dek, householdId, "notes") ??
        null;

      const { data: inserted, error: insertErr } = await supabase
        .from("vault_items")
        .insert({
          household_id: householdId,
          item_type: scanned.itemType,
          title: scanned.title,
          merchant_or_issuer: scanned.merchantOrIssuer,
          status: "active",
          expires_at: expiresAt,
          notes: encryptedNotes,
          tags,
          metadata: encryptedMetadata,
          created_by_email: memberEmail,
          created_by_name: memberDisplayName,
        })
        .select("id")
        .single();

      if (insertErr || !inserted) {
        console.error("[/api/intake] Insert failed:", insertErr);
        return intakeError("שמירת הפריט בכספת נכשלה.", 500);
      }

      newItemId = inserted.id as string;

      // Upload attached image/PDF directly to household-scoped private Storage folder
      if (fileBuffer) {
        const ext = MIME_TO_EXT[mimeType] ?? "jpg";
        const storagePath = `${householdId}/${newItemId}/${randomUUID()}.${ext}`;
        const { error: uploadErr } = await supabase.storage
          .from(VAULT_STORAGE_BUCKET)
          .upload(storagePath, fileBuffer, {
            contentType: mimeType,
            upsert: false,
          });

        if (!uploadErr) {
          await supabase.from("item_attachments").insert({
            household_id: householdId,
            item_id: newItemId,
            storage_path: storagePath,
            file_name: fileName.slice(0, 200),
            mime_type: mimeType,
            file_size_bytes: fileBuffer.byteLength,
          });
        }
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
    const quotaWarning = attachmentSkippedForQuota
      ? "הקובץ המצורף לא נשמר כי הכספת הגיעה למכסת האחסון."
      : undefined;
    const baseMessage = isE2eeHousehold
      ? `נוסף ומוצפן מקצה לקצה: ${scanned.title}${amountSuffix}`
      : `נוסף לכספת: ${scanned.title}${amountSuffix}`;

    return NextResponse.json(
      {
        ok: true,
        e2eeSealed: isE2eeHousehold,
        attachmentSkippedForQuota,
        ...(quotaWarning ? { warning: quotaWarning } : {}),
        message: quotaWarning
          ? `${baseMessage} (ללא הקובץ — חריגה ממכסת האחסון)`
          : baseMessage,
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
    if (storageReservationId) {
      try {
        await supabase.rpc("release_household_storage_reservation", {
          p_reservation_id: storageReservationId,
        });
      } catch {
        // Best-effort release; reservation auto-expires after 15 minutes
      }
    }
    if (geminiFileName) {
      const fileToDelete = geminiFileName;
      after(async () => {
        await deleteGeminiTempFile(apiKey, fileToDelete, "[/api/intake]");
      });
    }
  }
}
