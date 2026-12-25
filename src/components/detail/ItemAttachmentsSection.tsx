"use client";

import type { ChangeEvent, RefObject } from "react";
import { Expand, Loader2, Paperclip, Plus, Trash2 } from "lucide-react";
import type { VaultAttachment } from "@/types/vault";

export interface ItemAttachmentsSectionProps {
  attachments: VaultAttachment[];
  signedUrls: Record<string, string>;
  loadingUrls: boolean;
  uploadingFiles: boolean;
  deletingAttId: string | null;
  isOffline: boolean;
  quickFileInputRef: RefObject<HTMLInputElement | null>;
  onQuickAttachChange: (e: ChangeEvent<HTMLInputElement>) => void;
  onOpenLightbox: (attachmentId: string) => void;
  onImageError: (attachmentId: string) => void;
  onDeleteAttachment: (attachmentId: string) => void;
}

export function ItemAttachmentsSection({
  attachments,
  signedUrls,
  loadingUrls,
  uploadingFiles,
  deletingAttId,
  isOffline,
  quickFileInputRef,
  onQuickAttachChange,
  onOpenLightbox,
  onImageError,
  onDeleteAttachment,
}: ItemAttachmentsSectionProps) {
  return (
    <div className="rounded-card border border-hairline/80 bg-card-solid shadow-card p-3.5">
      <input
        ref={quickFileInputRef}
        id="quick-attach-input"
        type="file"
        accept="image/*,application/pdf"
        multiple
        onChange={onQuickAttachChange}
        className="hidden"
      />

      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-ink-secondary">
          קבצים מצורפים ({attachments.length})
        </span>
        <button
          id="quick-attach-button"
          type="button"
          disabled={uploadingFiles || isOffline}
          title={
            isOffline ? "הוספת קבצים זמינה רק עם חיבור לאינטרנט" : undefined
          }
          onClick={() => quickFileInputRef.current?.click()}
          className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white disabled:opacity-50"
        >
          {uploadingFiles ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          <span>{uploadingFiles ? "מעלה..." : "צרף קובץ"}</span>
        </button>
      </div>

      {loadingUrls && (
        <p className="mb-2 text-caption text-ink-muted">טוען קישור מאובטח...</p>
      )}

      {isOffline &&
        attachments.some((att) => !signedUrls[att.id] && !att.previewUrl) && (
          <p className="mb-2 text-caption text-ink-muted">
            קבצים השמורים בענן ייטענו כשיחזור החיבור — קודים וברקודים זמינים
            כרגיל.
          </p>
        )}

      {attachments.length > 0 ? (
        <ul className="space-y-2">
          {attachments.map((att) => {
            const resolvedUrl = att.isEncrypted
              ? signedUrls[att.id]
              : signedUrls[att.id] ?? att.previewUrl;
            const isImage = att.mimeType.startsWith("image/");
            const isPdf = att.mimeType === "application/pdf";
            const sizeKb = Math.max(1, Math.round(att.fileSizeBytes / 1024));
            const isRemoving = deletingAttId === att.id;

            return (
              <li
                key={att.id}
                className="overflow-hidden rounded-control border border-hairline/75 bg-card/90"
              >
                {isImage && resolvedUrl && (
                  <button
                    type="button"
                    onClick={() => onOpenLightbox(att.id)}
                    aria-label={`הגדל תמונה ${att.fileName}`}
                    className="group relative block w-full border-b border-hairline/70 bg-subtle/40 p-2 text-center"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={resolvedUrl}
                      alt={att.fileName}
                      onError={() => onImageError(att.id)}
                      className="max-h-52 w-full rounded-control object-contain"
                    />
                    <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/75 px-2.5 py-1 text-caption font-medium text-white opacity-90 transition-opacity duration-fast ease-house group-hover:opacity-100">
                      <Expand className="h-3 w-3" />
                      הגדל
                    </span>
                  </button>
                )}
                <div className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                  <div className="flex min-w-0 items-center gap-2">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-brand-text" />
                    <span
                      dir="ltr"
                      className="truncate font-mono text-xs text-ink"
                    >
                      {att.fileName}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      dir="ltr"
                      className="text-caption text-ink-muted tabular-nums"
                    >
                      {sizeKb} KB
                    </span>
                    {resolvedUrl && (
                      <button
                        type="button"
                        onClick={() => onOpenLightbox(att.id)}
                        className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-caption font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white"
                      >
                        <Expand className="h-3 w-3" />
                        <span>{isPdf ? "צפה PDF" : "צפה"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isRemoving || isOffline}
                      title={
                        isOffline
                          ? "מחיקת קבצים זמינה רק עם חיבור לאינטרנט"
                          : undefined
                      }
                      onClick={() => onDeleteAttachment(att.id)}
                      aria-label={`הסר קובץ ${att.fileName}`}
                      className="flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors duration-fast ease-house hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                    >
                      {isRemoving ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="rounded-control border border-dashed border-hairline/80 bg-subtle/35 px-3.5 py-2.5 text-center text-xs text-ink-muted">
          אין קבצים מצורפים — ניתן לצרף תמונות שובר או קבצי PDF בלחיצה למעלה.
        </div>
      )}
    </div>
  );
}
