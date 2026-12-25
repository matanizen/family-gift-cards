"use client";

import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  RotateCcw,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { Dialog, DialogShell } from "@/components/ui/ModalShell";
import { isSafeAttachmentUrl } from "@/types/vault";

export interface ViewableAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  url: string;
}

interface AttachmentViewerModalProps {
  attachments: ViewableAttachment[];
  initialIndex: number;
  onClose: () => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

export function AttachmentViewerModal({
  attachments,
  initialIndex,
  onClose,
}: AttachmentViewerModalProps) {
  const [index, setIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, attachments.length - 1))
  );
  const [zoom, setZoom] = useState(1);

  const safeIndex =
    attachments.length > 0
      ? Math.min(Math.max(0, index), attachments.length - 1)
      : 0;
  const current = attachments[safeIndex];
  const isValid = Boolean(current && isSafeAttachmentUrl(current.url));
  const hasMultiple = attachments.length > 1;
  const isImage = current?.mimeType.startsWith("image/") ?? false;
  const isPdf = current?.mimeType === "application/pdf";
  const isBlobUrl = Boolean(current?.url.startsWith("blob:"));


  const goTo = (nextIndex: number) => {
    setIndex(nextIndex);
    setZoom(1);
  };

  const handleShareBlobFile = async () => {
    if (!current || !isBlobUrl) return;
    try {
      const resp = await fetch(current.url);
      const blob = await resp.blob();
      const file = new File([blob], current.fileName, {
        type: current.mimeType || "application/pdf",
      });
      if (
        typeof navigator !== "undefined" &&
        typeof navigator.share === "function" &&
        (!navigator.canShare || navigator.canShare({ files: [file] }))
      ) {
        await navigator.share({
          files: [file],
          title: current.fileName,
        });
        return;
      }
    } catch {
      // Fall through to anchor download below
    }
    const a = document.createElement("a");
    a.href = current.url;
    a.download = current.fileName;
    a.click();
  };

  useEffect(() => {
    if (!isValid) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (hasMultiple && e.key === "ArrowLeft") {
        setIndex((prev) => (prev + 1) % attachments.length);
        setZoom(1);
      } else if (hasMultiple && e.key === "ArrowRight") {
        setIndex((prev) => (prev - 1 + attachments.length) % attachments.length);
        setZoom(1);
      } else if (isImage && (e.key === "+" || e.key === "=")) {
        setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))));
      } else if (isImage && e.key === "-") {
        setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))));
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isValid, hasMultiple, attachments.length, isImage]);

  if (!isValid || !current) return null;

  return (
    <DialogShell
      ariaLabel={`צפייה בקובץ ${current.fileName}`}
      onClose={onClose}
      zIndexClass="z-[55]"
      dialogId="attachment-lightbox"
      backdropClassName="modal-backdrop--lightbox"
      viewportClassName="items-stretch justify-center"
      popupClassName="flex h-full w-full flex-col text-white"
    >
      {({ requestClose }) => (
        <>
      <Dialog.Title className="sr-only">
        {`צפייה בקובץ ${current.fileName}`}
      </Dialog.Title>
      {/* Top Toolbar */}
      <header
        className="header-safe-top flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-black/40 px-4 pb-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex-1">
          <div
            dir="ltr"
            className="truncate text-right font-mono text-xs font-medium text-white/95"
          >
            {current.fileName}
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-caption text-white/60">
            <span dir="ltr">
              {Math.max(1, Math.round(current.fileSizeBytes / 1024))} KB
            </span>
            {hasMultiple && (
              <span>
                · {safeIndex + 1} מתוך {attachments.length}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isImage && (
            <>
              <button
                id="lightbox-zoom-out"
                type="button"
                disabled={zoom <= MIN_ZOOM}
                onClick={() =>
                  setZoom((z) =>
                    Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2)))
                  )
                }
                aria-label="הקטן תצוגה"
                className="flex h-9 w-9 items-center justify-center rounded-control bg-white/10 text-white transition-colors duration-fast ease-house hover:bg-white/20 disabled:opacity-35"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <button
                id="lightbox-zoom-reset"
                type="button"
                onClick={() => setZoom(1)}
                aria-label="אפס זום"
                className="inline-flex h-9 items-center gap-1 rounded-control bg-white/10 px-2.5 font-mono text-xs font-medium text-white transition-colors duration-fast ease-house hover:bg-white/20"
              >
                {zoom > 1 && <RotateCcw className="h-3 w-3" />}
                <span dir="ltr">{Math.round(zoom * 100)}%</span>
              </button>
              <button
                id="lightbox-zoom-in"
                type="button"
                disabled={zoom >= MAX_ZOOM}
                onClick={() =>
                  setZoom((z) =>
                    Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2)))
                  )
                }
                aria-label="הגדל תצוגה"
                className="flex h-9 w-9 items-center justify-center rounded-control bg-white/10 text-white transition-colors duration-fast ease-house hover:bg-white/20 disabled:opacity-35"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            </>
          )}

          <a
            id="lightbox-open-external"
            href={current.url}
            download={isBlobUrl ? current.fileName : undefined}
            target={isBlobUrl ? undefined : "_blank"}
            rel={isBlobUrl ? undefined : "noopener noreferrer"}
            aria-label={isBlobUrl ? "הורד קובץ" : "פתח בחלון חדש"}
            className="inline-flex h-9 items-center gap-1.5 rounded-control bg-brand-solid px-3 text-xs font-semibold text-white transition-colors duration-fast ease-house hover:bg-brand-solid-hover"
          >
            {isBlobUrl ? (
              <Download className="h-3.5 w-3.5" />
            ) : (
              <ExternalLink className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">
              {isBlobUrl ? "הורד" : "פתח מקור"}
            </span>
          </a>

          <button
            id="lightbox-close"
            type="button"
            onClick={requestClose}
            aria-label="סגור תצוגה"
            className="flex h-9 w-9 items-center justify-center rounded-control bg-white/15 text-white transition-colors duration-fast ease-house hover:bg-white/25"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
      </header>

      {/* Main Viewport */}
      <div
        className="relative flex flex-1 items-center justify-center overflow-auto overscroll-contain p-4"
        onClick={(e) => e.stopPropagation()}
      >
        {isImage ? (
          <div className="flex min-h-full min-w-full items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              id="lightbox-image"
              src={current.url}
              alt={current.fileName}
              onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2))}
              style={{
                width: `${zoom * 100}%`,
                maxWidth: zoom === 1 ? "100%" : "none",
                maxHeight: zoom === 1 ? "78dvh" : "none",
              }}
              className="rounded-control object-contain transition-[width] duration-fast ease-house select-none"
            />
          </div>
        ) : isPdf ? (
          <div
            className={`flex h-full w-full max-w-4xl flex-col items-center justify-center gap-4 ${
              hasMultiple ? "px-10 sm:px-16" : ""
            }`}
          >
            <iframe
              src={current.url}
              title={current.fileName}
              className="hidden h-[78dvh] w-full rounded-control border border-white/15 bg-white sm:block"
            />
            <div className="flex w-full max-w-[270px] flex-col items-center rounded-card border border-white/15 bg-white/10 px-5 py-7 text-center sm:hidden">
              <FileText className="h-12 w-12 text-[#F3C87D]" />
              <p className="mt-3 text-sm font-semibold">תצוגת PDF במובייל</p>
              <p className="mt-1.5 text-xs leading-relaxed text-white/75">
                {isBlobUrl
                  ? "קובץ PDF מוצפן שפוענח בדפדפן — פתח בשיתוף iOS או הורד לצפייה בכל העמודים."
                  : "לצפייה נוחה בכל העמודים, הגדלה ושיתוף באייפון — פתח את המסמך בנגן ה-PDF המובנה."}
              </p>
              {isBlobUrl ? (
                <div className="mt-5 flex w-full flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleShareBlobFile}
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-brand-solid px-4 text-sm font-semibold text-white"
                  >
                    <Share2 className="h-4 w-4" />
                    פתח / שתף PDF באייפון
                  </button>
                  <a
                    href={current.url}
                    download={current.fileName}
                    className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-control bg-white/15 px-4 text-xs font-semibold text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    הורד למכשיר
                  </a>
                </div>
              ) : (
                <a
                  href={current.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-5 inline-flex h-11 items-center gap-2 rounded-control bg-brand-solid px-5 text-sm font-semibold text-white"
                >
                  <ExternalLink className="h-4 w-4" />
                  פתח PDF במסך מלא
                </a>
              )}
            </div>
          </div>
        ) : (
          <div
            className={`rounded-card border border-white/15 bg-white/10 p-7 text-center ${
              hasMultiple ? "mx-10 sm:mx-16" : ""
            }`}
          >
            <FileText className="mx-auto h-10 w-10 text-white/70" />
            <p className="mt-3 text-sm font-medium">{current.fileName}</p>
            <a
              href={current.url}
              download={isBlobUrl ? current.fileName : undefined}
              target={isBlobUrl ? undefined : "_blank"}
              rel={isBlobUrl ? undefined : "noopener noreferrer"}
              className="mt-4 inline-flex items-center gap-1.5 rounded-control bg-brand-solid px-4 py-2 text-xs font-semibold text-white"
            >
              {isBlobUrl ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5" />
              )}
              פתח / הורד קובץ
            </a>
          </div>
        )}

        {/* Prev / Next Navigation Arrows (RTL-aware) */}
        {hasMultiple && (
          <>
            <button
              id="lightbox-prev"
              type="button"
              onClick={() =>
                goTo((safeIndex - 1 + attachments.length) % attachments.length)
              }
              aria-label="קובץ קודם"
              className="fixed right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white hover:bg-black/85 sm:right-4 sm:h-11 sm:w-11"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <button
              id="lightbox-next"
              type="button"
              onClick={() => goTo((safeIndex + 1) % attachments.length)}
              aria-label="קובץ הבא"
              className="fixed left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/65 text-white hover:bg-black/85 sm:left-4 sm:h-11 sm:w-11"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
          </>
        )}
      </div>

      {/* Bottom Thumbnail Strip for Multi-File Items */}
      {hasMultiple && (
        <footer
          className="pb-safe flex shrink-0 items-center justify-center gap-2 overflow-x-auto border-t border-white/10 bg-black/40 px-4 py-3"
          onClick={(e) => e.stopPropagation()}
        >
          {attachments.map((att, i) => {
            const active = i === safeIndex;
            return (
              <button
                key={att.id}
                type="button"
                onClick={() => goTo(i)}
                className={`flex h-12 min-w-12 items-center justify-center overflow-hidden rounded-control border-2 px-2 text-caption transition-control ${
                  active
                    ? "border-[#F3C87D] bg-white/15"
                    : "border-transparent bg-white/5 opacity-60 hover:opacity-90"
                }`}
              >
                {att.mimeType.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={att.url}
                    alt={att.fileName}
                    className="h-full w-12 object-cover"
                  />
                ) : (
                  <span className="font-mono text-caption">PDF</span>
                )}
              </button>
            );
          })}
        </footer>
      )}
        </>
      )}
    </DialogShell>
  );
}
