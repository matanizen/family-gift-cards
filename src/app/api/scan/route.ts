import { NextResponse, after, type NextRequest } from "next/server";
import { getAuthorizedFamilyMember } from "@/lib/auth";
import {
  ALLOWED_SCAN_MIME_TYPES,
  deleteGeminiTempFile,
  extractVaultItemWithGemini,
} from "@/lib/gemini-extract";
import { consumeHouseholdAiScanQuota } from "@/lib/quotas";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { VAULT_STORAGE_BUCKET } from "@/lib/vault-repository";
import { inferMimeTypeFromName } from "@/types/vault";

export const maxDuration = 60;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB cap for direct FormData uploads
const MAX_STAGED_SCAN_BYTES = 50 * 1024 * 1024; // 50 MB cap for Supabase-staged PDFs
const STAGED_SCAN_FILE_RE =
  /^[0-9a-zA-Z_-]+\.(jpg|jpeg|png|webp|heic|heif|pdf)$/;

function isValidStagedScanPath(path: string, householdId?: string): boolean {
  if (path.length > 300) return false;
  if (householdId) {
    const prefix = `${householdId}/_scan-tmp/`;
    if (!path.startsWith(prefix)) return false;
    return STAGED_SCAN_FILE_RE.test(path.slice(prefix.length));
  }
  const legacyPrefix = "_scan-tmp/";
  if (!path.startsWith(legacyPrefix)) return false;
  return STAGED_SCAN_FILE_RE.test(path.slice(legacyPrefix.length));
}

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const requestTimestampsByKey = new Map<string, number[]>();

function isRateLimited(rateKey: string): boolean {
  const now = Date.now();
  if (requestTimestampsByKey.size > 200) {
    for (const [key, timestamps] of requestTimestampsByKey.entries()) {
      const fresh = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (fresh.length === 0) requestTimestampsByKey.delete(key);
      else requestTimestampsByKey.set(key, fresh);
    }
  }
  const recent = (requestTimestampsByKey.get(rateKey) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    requestTimestampsByKey.set(rateKey, recent);
    return true;
  }
  recent.push(now);
  requestTimestampsByKey.set(rateKey, recent);
  return false;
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
      ? `household:${auth.member.householdId}:user:${auth.member.email}`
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

    const path =
      typeof body.storagePath === "string" ? body.storagePath.trim() : "";
    const activeHouseholdId =
      auth.status === "authorized" ? auth.member.householdId : undefined;
    if (!isValidStagedScanPath(path, activeHouseholdId)) {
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

    if (!ALLOWED_SCAN_MIME_TYPES.has(requestedMime)) {
      return NextResponse.json(
        {
          error:
            "פורמט קובץ לא נתמך. ניתן לסרוק JPG, PNG, WebP, HEIC או PDF.",
        },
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

    if (!ALLOWED_SCAN_MIME_TYPES.has(mimeType)) {
      return NextResponse.json(
        {
          error:
            "פורמט קובץ לא נתמך. ניתן לסרוק JPG, PNG, WebP, HEIC או PDF.",
        },
        { status: 400 }
      );
    }

    fileBuffer = Buffer.from(await uploaded.arrayBuffer());
  }

  let geminiUploadedFileName: string | null = null;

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
          {
            error:
              "טעינת קובץ ה-PDF לסריקה נכשלה. ניתן למלא את הפרטים ידנית.",
          },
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

    // Consume daily AI scan quota (global + per-user + per-household) ONLY after validation succeeds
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
        return NextResponse.json(
          { error: quota.errorHebrew, code: "DAILY_QUOTA_EXCEEDED" },
          { status: 429 }
        );
      }
    }

    const result = await extractVaultItemWithGemini({
      apiKey,
      fileBuffer,
      mimeType,
      logPrefix: "[/api/scan]",
      onBeforeFallbackAttempt:
        auth.status === "authorized" && quotaClient
          ? async () => {
              const fallbackQuota = await consumeHouseholdAiScanQuota(
                auth.member.householdId,
                quotaClient,
                { memberEmail: auth.member.email }
              );
              return fallbackQuota.allowed;
            }
          : undefined,
    });
    geminiUploadedFileName = result.geminiUploadedFileName;

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, ...(result.code ? { code: result.code } : {}) },
        { status: result.status }
      );
    }

    return NextResponse.json({ item: result.item, model: result.model });
  } finally {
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
          await deleteGeminiTempFile(apiKey, geminiFileToClean, "[/api/scan]");
        }
      });
    }
  }
}
