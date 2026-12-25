"use client";

import type { ChangeEvent, RefObject } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FileText,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { VaultAttachment } from "@/types/vault";

export interface QueuedAttachment {
  attachment: VaultAttachment;
  file: File;
}

export interface SmartScanAttachmentPickerProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  isEdit: boolean;
  isE2eeMode: boolean;
  saving: boolean;
  preparingFiles: boolean;
  maxFilesPerSave: number;
  existingAttachments: VaultAttachment[];
  removedAttachmentIds: string[];
  queuedAttachments: QueuedAttachment[];
  scanStatus: "idle" | "scanning" | "success" | "error";
  scanMessage: string | null;
  onFilesSelected: (e: ChangeEvent<HTMLInputElement>) => void;
  onToggleRemoveExisting: (attachmentId: string) => void;
  onRemoveQueued: (attachmentId: string) => void;
  onTriggerManualE2eeScan: (file: File, isPdf: boolean) => void;
}

export function SmartScanAttachmentPicker({
  fileInputRef,
  isEdit,
  isE2eeMode,
  saving,
  preparingFiles,
  maxFilesPerSave,
  existingAttachments,
  removedAttachmentIds,
  queuedAttachments,
  scanStatus,
  scanMessage,
  onFilesSelected,
  onToggleRemoveExisting,
  onRemoveQueued,
  onTriggerManualE2eeScan,
}: SmartScanAttachmentPickerProps) {
  return (
    <div className="min-w-0 space-y-2.5 rounded-card border border-dashed border-brand/35 bg-brand-soft/55 p-3.5">
      <input
        ref={fileInputRef}
        id="smart-scan-file-input"
        type="file"
        accept="image/*,application/pdf"
        multiple
        onChange={onFilesSelected}
        className="hidden"
      />

      {queuedAttachments.length === 0 && existingAttachments.length === 0 ? (
        <button
          id="smart-scan-trigger"
          type="button"
          disabled={scanStatus === "scanning" || preparingFiles}
          onClick={() => fileInputRef.current?.click()}
          className="flex w-full items-center gap-3 text-right transition-opacity duration-fast ease-house disabled:opacity-60"
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-brand/20 bg-brand-soft text-brand-text">
            {scanStatus === "scanning" || preparingFiles ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Camera className="h-5 w-5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-brand-text">
              {isE2eeMode && !isEdit ? (
                <Lock className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                {isEdit
                  ? "צרף תמונות או קבצי PDF"
                  : isE2eeMode
                    ? "צרף תמונות או PDF (מוצפן מקצה לקצה)"
                    : "סריקה חכמה מתמונה או PDF"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {isEdit
                ? "ניתן לצרף מספר תמונות או מסמכי PDF (עד 50MB לקובץ)"
                : isE2eeMode
                  ? "יוצפנו בדפדפן לפני השמירה — ניתן להפעיל סריקת AI ידנית לאחר הצירוף"
                  : "העלה תמונה או PDF למילוי אוטומטי עם AI (עד 50MB)"}
            </p>
          </div>
        </button>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-brand-text">
              קבצים מצורפים (
              {existingAttachments.length -
                removedAttachmentIds.length +
                queuedAttachments.length}
              )
            </span>
            {queuedAttachments.length < maxFilesPerSave && (
              <button
                id="add-more-files-button"
                type="button"
                disabled={scanStatus === "scanning" || preparingFiles || saving}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-card/90 px-3 py-1 text-xs font-semibold text-brand-text hover:bg-brand-soft disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                הוסף קובץ
              </button>
            )}
          </div>

          {/* Existing attachments (Edit mode) */}
          {existingAttachments.map((att) => {
            const markedForRemoval = removedAttachmentIds.includes(att.id);
            return (
              <div
                key={att.id}
                className={`flex items-center justify-between gap-2.5 rounded-control border border-hairline/80 bg-card/90 px-3 py-2 ${
                  markedForRemoval ? "opacity-55" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <Paperclip className="h-4 w-4 shrink-0 text-brand-text" />
                  <div className="min-w-0">
                    <div
                      dir="ltr"
                      className={`truncate text-right font-mono text-xs font-medium text-ink ${
                        markedForRemoval ? "line-through" : ""
                      }`}
                    >
                      {att.fileName}
                    </div>
                    <div className="text-caption text-ink-muted">
                      <span dir="ltr">
                        {Math.max(1, Math.round(att.fileSizeBytes / 1024))} KB
                      </span>
                      {markedForRemoval ? " · יוסר בשמירה" : " · שמור"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-pressed={markedForRemoval}
                  disabled={saving}
                  onClick={() => onToggleRemoveExisting(att.id)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
                    markedForRemoval
                      ? "bg-subtle text-ink hover:bg-hairline"
                      : "text-danger hover:bg-danger-soft"
                  }`}
                >
                  {markedForRemoval ? (
                    <>
                      <RotateCcw className="h-3.5 w-3.5" />
                      בטל
                    </>
                  ) : (
                    <>
                      <Trash2 className="h-3.5 w-3.5" />
                      הסר
                    </>
                  )}
                </button>
              </div>
            );
          })}

          {/* Newly queued attachments */}
          {queuedAttachments.map(({ attachment }) => {
            const isPdf = attachment.mimeType === "application/pdf";
            return (
              <div
                key={attachment.id}
                className="flex items-center justify-between gap-2.5 rounded-control border border-brand/25 bg-card/90 px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {isPdf ? (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text">
                      <FileText className="h-4 w-4" />
                    </div>
                  ) : (
                    attachment.previewUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={attachment.previewUrl}
                        alt={attachment.fileName}
                        className="h-9 w-9 shrink-0 rounded-control border border-hairline object-cover"
                      />
                    )
                  )}
                  <div className="min-w-0">
                    <div
                      dir="ltr"
                      className="truncate text-right font-mono text-xs font-medium text-ink"
                    >
                      {attachment.fileName}
                    </div>
                    <div className="text-caption text-brand-text">
                      <span dir="ltr">
                        {Math.max(
                          1,
                          Math.round(attachment.fileSizeBytes / 1024)
                        )}{" "}
                        KB
                      </span>{" "}
                      · חדש
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`הסר ${attachment.fileName}`}
                  disabled={scanStatus === "scanning" || saving}
                  onClick={() => onRemoveQueued(attachment.id)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {isE2eeMode &&
        !isEdit &&
        queuedAttachments.length > 0 &&
        scanStatus === "idle" && (
          <div
            id="e2ee-scan-opt-in-banner"
            className="flex flex-col gap-2 rounded-control border border-brand/20 bg-card/90 px-3 py-2.5 text-xs text-ink-secondary sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-text" />
              <span className="leading-relaxed">
                מצב Zero-Knowledge: הקובץ לא נשלח ל-AI אוטומטית ויישמר מוצפן
                בלבד.
              </span>
            </div>
            <button
              id="e2ee-manual-ai-scan-button"
              type="button"
              disabled={preparingFiles || saving}
              onClick={() => {
                const first = queuedAttachments[0];
                if (!first) return;
                onTriggerManualE2eeScan(
                  first.file,
                  first.attachment.mimeType === "application/pdf"
                );
              }}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft px-3 py-1.5 text-caption font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white disabled:opacity-50"
            >
              <Sparkles className="h-3 w-3" />
              <span>סרוק עם AI (חד-פעמי)</span>
            </button>
          </div>
        )}

      {scanStatus === "scanning" && (
        <div className="flex items-center gap-2 rounded-control bg-card/90 px-3 py-2 text-xs font-medium text-brand-text">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span>{scanMessage}</span>
        </div>
      )}

      {scanStatus === "success" && scanMessage && (
        <div className="flex items-start gap-2 rounded-control bg-success-soft px-3 py-2 text-xs font-medium text-success">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{scanMessage}</span>
        </div>
      )}

      {scanStatus === "error" && scanMessage && (
        <div className="flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{scanMessage}</span>
        </div>
      )}
    </div>
  );
}
