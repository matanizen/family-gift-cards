"use client";

import {
  releaseStorageUploadAction,
  reserveStorageUploadAction,
} from "@/app/actions/storage-quota";
import { encryptAttachmentBytes } from "@/lib/crypto/e2ee-client";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { inferMimeTypeFromName } from "@/types/vault";

const VAULT_BUCKET_NAME = "vault-files";
const MAX_ATTACHMENT_MB = 50;
const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_MB * 1024 * 1024; // 50 MB
const MAX_FILES_PER_UPLOAD = 6;

const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

export interface UploadedFileDescriptor {
  storagePath: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  isEncrypted?: boolean;
  encIv?: string;
}

const MIME_TO_STORAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "application/pdf": "pdf",
};

function sanitizeFileExt(_fileName: string, mimeType: string): string {
  return MIME_TO_STORAGE_EXT[mimeType] ?? "jpg";
}

export function validateClientFiles(files: File[]): string | null {
  if (files.length > MAX_FILES_PER_UPLOAD) {
    return `ניתן לצרף עד ${MAX_FILES_PER_UPLOAD} קבצים בפעולה אחת.`;
  }
  for (const file of files) {
    if (file.size <= 0) {
      return `הקובץ "${file.name}" ריק (0 בתים) ולא ניתן להעלותו.`;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      return `הקובץ "${file.name}" (${sizeMb}MB) גדול מהמגבלה (${MAX_ATTACHMENT_MB}MB).`;
    }
    const mimeType = inferMimeTypeFromName(file.name, file.type);
    if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(mimeType)) {
      return `פורמט הקובץ "${file.name}" לא נתמך. ניתן לצרף JPG, PNG, WebP, HEIC או PDF.`;
    }
  }
  return null;
}

function formatUploadErrorHebrew(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes("maximum allowed size") ||
    lower.includes("payload too large") ||
    lower.includes("413")
  ) {
    return "הקובץ גדול מהמגבלה המוגדרת כרגע בדלי האחסון ב-Supabase. יש להריץ את עדכון ה-SQL ל-50MB.";
  }
  if (lower.includes("row-level security") || lower.includes("unauthorized")) {
    return "אין הרשאת העלאה לאחסון. נסה להתחבר מחדש.";
  }
  return "העלאת הקובץ לענן נכשלה. נסה שוב.";
}

/**
 * Direct-to-Storage Upload Pattern:
 *
 * Uploads photos & large PDFs (up to 50 MB) directly from the user's browser
 * into the private Supabase Storage bucket (`vault-files`), completely bypassing
 * Vercel's 4.5 MB Serverless Function payload limit.
 *
 * When `e2eeVaultKey` is provided (Option 2 Zero-Knowledge E2EE mode), each file
 * is encrypted client-side with AES-256-GCM before upload and stored as an
 * opaque `.enc` (`application/octet-stream`) blob.
 */
export async function uploadFilesDirectToSupabase(
  itemId: string,
  files: File[],
  householdId?: string,
  e2eeVaultKey?: CryptoKey | null
): Promise<{
  uploaded: UploadedFileDescriptor[];
  failedCount: number;
  errorMessage?: string;
}> {
  if (files.length === 0) {
    return { uploaded: [], failedCount: 0 };
  }

  let reservationId: string | undefined;
  if (householdId) {
    const encryptionHeadroomPerFile = e2eeVaultKey ? 64 : 0;
    const totalIncomingBytes = files.reduce(
      (sum, f) => sum + Math.max(1, f.size) + encryptionHeadroomPerFile,
      0
    );
    const reservation = await reserveStorageUploadAction({
      expectedHouseholdId: householdId,
      totalBytes: totalIncomingBytes,
      fileCount: files.length,
      scope: "vault",
    });
    if (reservation.error) {
      return {
        uploaded: [],
        failedCount: files.length,
        errorMessage: reservation.error,
      };
    }
    reservationId = reservation.reservationId;
  }

  const supabase = createSupabaseBrowserClient();
  const uploaded: UploadedFileDescriptor[] = [];
  let failedCount = 0;
  let firstErrorMessage: string | undefined;

  try {
    await Promise.all(
      files.map(async (file) => {
        const mimeType = inferMimeTypeFromName(file.name, file.type);
        const ext = sanitizeFileExt(file.name, mimeType);
        const uniqueToken =
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const folderPrefix = householdId ? `${householdId}/${itemId}` : itemId;

        if (e2eeVaultKey && householdId) {
          try {
            const plainBuf = await file.arrayBuffer();
            const { encryptedBytes, ivB64Url } = await encryptAttachmentBytes(
              plainBuf,
              e2eeVaultKey,
              householdId
            );
            const storagePath = `${folderPrefix}/${Date.now()}-${uniqueToken}.enc`;
            const encryptedCopy = new Uint8Array(encryptedBytes.byteLength);
            encryptedCopy.set(encryptedBytes);
            const encBlob = new Blob([encryptedCopy], {
              type: "application/octet-stream",
            });

            const { error } = await supabase.storage
              .from(VAULT_BUCKET_NAME)
              .upload(storagePath, encBlob, {
                contentType: "application/octet-stream",
                upsert: false,
              });

            if (error) {
              console.error(
                "[uploadFilesDirectToSupabase] Encrypted upload failed:",
                error
              );
              failedCount += 1;
              if (!firstErrorMessage) {
                firstErrorMessage = formatUploadErrorHebrew(error.message ?? "");
              }
              return;
            }

            uploaded.push({
              storagePath,
              fileName: file.name || `attachment.${ext}`,
              mimeType,
              fileSizeBytes: encryptedBytes.byteLength,
              isEncrypted: true,
              encIv: ivB64Url,
            });
            return;
          } catch (err) {
            console.error(
              "[uploadFilesDirectToSupabase] Client encryption failed:",
              err
            );
            failedCount += 1;
            if (!firstErrorMessage) {
              firstErrorMessage = "הצפנת הקובץ בדפדפן נכשלה. נסה שוב.";
            }
            return;
          }
        }

        const storagePath = `${folderPrefix}/${Date.now()}-${uniqueToken}.${ext}`;
        const { error } = await supabase.storage
          .from(VAULT_BUCKET_NAME)
          .upload(storagePath, file, {
            contentType: mimeType,
            upsert: false,
          });

        if (error) {
          console.error("[uploadFilesDirectToSupabase] Upload failed:", error);
          failedCount += 1;
          if (!firstErrorMessage) {
            firstErrorMessage = formatUploadErrorHebrew(error.message ?? "");
          }
          return;
        }

        uploaded.push({
          storagePath,
          fileName: file.name || `attachment.${ext}`,
          mimeType,
          fileSizeBytes: file.size,
        });
      })
    );
  } finally {
    if (reservationId && householdId) {
      try {
        await releaseStorageUploadAction({
          expectedHouseholdId: householdId,
          reservationId,
        });
      } catch {
        // Best-effort release; reservation auto-expires after 15 minutes
      }
    }
  }

  return { uploaded, failedCount, errorMessage: firstErrorMessage };
}

/**
 * Encrypts raw plaintext bytes in-browser and uploads them as a `.enc` blob
 * (used by the 1-click Standard -> Zero-Knowledge E2EE Upgrade Wizard).
 */
export async function uploadEncryptedBytesToSupabase(params: {
  householdId: string;
  itemId: string;
  plainBytes: ArrayBuffer;
  vaultKey: CryptoKey;
}): Promise<{
  storagePath: string;
  encIv: string;
  fileSizeBytes: number;
}> {
  const { encryptedBytes, ivB64Url } = await encryptAttachmentBytes(
    params.plainBytes,
    params.vaultKey,
    params.householdId
  );
  const uniqueToken =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const storagePath = `${params.householdId}/${params.itemId}/${Date.now()}-${uniqueToken}.enc`;

  const encryptedCopy = new Uint8Array(encryptedBytes.byteLength);
  encryptedCopy.set(encryptedBytes);
  const encBlob = new Blob([encryptedCopy], {
    type: "application/octet-stream",
  });

  const supabase = createSupabaseBrowserClient();
  const { error } = await supabase.storage
    .from(VAULT_BUCKET_NAME)
    .upload(storagePath, encBlob, {
      contentType: "application/octet-stream",
      upsert: false,
    });

  if (error) {
    throw new Error(formatUploadErrorHebrew(error.message ?? ""));
  }

  return {
    storagePath,
    encIv: ivB64Url,
    fileSizeBytes: encryptedBytes.byteLength,
  };
}

/**
 * Threshold below Vercel's 4.5 MB Serverless Function payload cap (leaving room
 * for multipart boundaries). PDFs above this size are staged temporarily in
 * private Supabase Storage before `/api/scan` downloads & cleans them up.
 */
export const DIRECT_SCAN_MAX_BYTES = Math.floor(3.8 * 1024 * 1024);
const TEMP_SCAN_SEGMENT = "_scan-tmp/";

export async function uploadTempScanFileToSupabase(
  file: File,
  householdId?: string
): Promise<{ storagePath?: string; error?: string }> {
  const validationError = validateClientFiles([file]);
  if (validationError) {
    return { error: validationError };
  }

  let reservationId: string | undefined;
  if (householdId) {
    const reservation = await reserveStorageUploadAction({
      expectedHouseholdId: householdId,
      totalBytes: Math.max(1, file.size),
      fileCount: 1,
      scope: "scan_tmp",
    });
    if (reservation.error) {
      return { error: reservation.error };
    }
    reservationId = reservation.reservationId;
  }

  const supabase = createSupabaseBrowserClient();
  const mimeType = inferMimeTypeFromName(file.name, file.type);
  const ext = sanitizeFileExt(file.name, mimeType);
  const uniqueToken =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const prefix = householdId
    ? `${householdId}/${TEMP_SCAN_SEGMENT}`
    : TEMP_SCAN_SEGMENT;
  const storagePath = `${prefix}${Date.now()}-${uniqueToken}.${ext}`;

  try {
    const { error } = await supabase.storage
      .from(VAULT_BUCKET_NAME)
      .upload(storagePath, file, {
        contentType: mimeType,
        upsert: false,
      });

    if (error) {
      console.error("[uploadTempScanFileToSupabase] Temp upload failed:", error);
      return { error: formatUploadErrorHebrew(error.message ?? "") };
    }

    return { storagePath };
  } finally {
    if (reservationId && householdId) {
      try {
        await releaseStorageUploadAction({
          expectedHouseholdId: householdId,
          reservationId,
        });
      } catch {
        // Best-effort release; reservation auto-expires after 15 minutes
      }
    }
  }
}

/**
 * Best-effort cleanup of an aborted temporary scan file staged in `_scan-tmp/`.
 */
export async function deleteTempScanFileFromSupabase(
  storagePath: string
): Promise<void> {
  if (!storagePath.includes(TEMP_SCAN_SEGMENT)) return;
  try {
    const supabase = createSupabaseBrowserClient();
    await supabase.storage.from(VAULT_BUCKET_NAME).remove([storagePath]);
  } catch {
    // Best-effort cleanup
  }
}
