"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Expand,
  ExternalLink,
  FileText,
  Gift,
  Loader2,
  Minus,
  Paperclip,
  Pencil,
  Plus,
  ReceiptText,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { getItemSignedUrlsAction } from "@/app/actions/vault";
import {
  AttachmentViewerModal,
  type ViewableAttachment,
} from "@/components/AttachmentViewerModal";
import { prepareImageForScan } from "@/lib/image-resize";
import {
  CURRENCY_SYMBOLS,
  VAULT_TYPE_REGISTRY,
  formatHebrewDate,
  formatMoney,
  getDaysUntilExpiry,
  isBalanceItem,
  isSafeHttpUrl,
  type VaultItem,
} from "@/types/vault";

interface ItemDetailSheetProps {
  item: VaultItem;
  todayIso: string | null;
  isLiveMode: boolean;
  copiedItemId: string | null;
  onClose: () => void;
  onEdit: (item: VaultItem) => void;
  onCopyCode: (id: string, value: string) => void;
  onDeductBalance: (
    id: string,
    amountSpent: number
  ) => Promise<{ error?: string } | void>;
  onToggleUsed: (id: string) => Promise<{ error?: string } | void>;
  onDelete: (id: string) => Promise<{ error?: string } | void>;
  onAddAttachments: (
    itemId: string,
    files: File[]
  ) => Promise<{ error?: string } | void>;
  onDeleteAttachment: (
    itemId: string,
    attachmentId: string
  ) => Promise<{ error?: string } | void>;
}

export function ItemDetailSheet({
  item,
  todayIso,
  isLiveMode,
  copiedItemId,
  onClose,
  onEdit,
  onCopyCode,
  onDeductBalance,
  onToggleUsed,
  onDelete,
  onAddAttachments,
  onDeleteAttachment,
}: ItemDetailSheetProps) {
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const [spendInput, setSpendInput] = useState("");
  const [deductError, setDeductError] = useState<string | null>(null);
  const [isDeducting, setIsDeducting] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [deletingAttId, setDeletingAttId] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Lazy-loaded & auto-refreshable Signed URLs for Private Storage attachments
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [urlsFetchedForId, setUrlsFetchedForId] = useState<string | null>(null);
  const refreshedOnceRef = useRef<Set<string>>(new Set());

  const typeConfig = VAULT_TYPE_REGISTRY[item.itemType];
  const balanceItem = isBalanceItem(item);
  const cardCode = balanceItem ? item.metadata.cardCode : undefined;
  const pinCode =
    item.itemType === "gift_card" ? item.metadata.pinCode : undefined;
  const redeemUrl =
    item.itemType === "gift_card" && isSafeHttpUrl(item.metadata.redeemUrl)
      ? item.metadata.redeemUrl
      : undefined;
  const docRefNumber =
    item.itemType === "document" ? item.metadata.referenceNumber : undefined;

  const daysLeft = getDaysUntilExpiry(item.expiresAt, todayIso);
  const isUsed = item.status === "used";
  const isExpired =
    !isUsed &&
    (item.status === "expired" || (daysLeft !== null && daysLeft < 0));

  const needsSigning =
    isLiveMode &&
    item.attachments.some(
      (att) => att.storagePath && !att.previewUrl && !signedUrls[att.id]
    );
  const loadingUrls = needsSigning && urlsFetchedForId !== item.id;

  const isBusy =
    isDeducting || isToggling || isDeleting || uploadingFiles || deletingAttId !== null;

  const viewableAttachments = useMemo<ViewableAttachment[]>(() => {
    const list: ViewableAttachment[] = [];
    for (const att of item.attachments) {
      const url = signedUrls[att.id] ?? att.previewUrl;
      if (url) {
        list.push({
          id: att.id,
          fileName: att.fileName,
          mimeType: att.mimeType,
          fileSizeBytes: att.fileSizeBytes,
          url,
        });
      }
    }
    return list;
  }, [item.attachments, signedUrls]);

  // Lock background scroll and support Escape key dismissal
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy && viewerIndex === null) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, isBusy, viewerIndex]);

  // Fetch fresh Signed URLs lazily when opening a live item that has private attachments
  useEffect(() => {
    if (!needsSigning) return;

    let cancelled = false;
    getItemSignedUrlsAction(item.id)
      .then((res) => {
        if (!cancelled && res.urlsById) {
          setSignedUrls((prev) => ({ ...prev, ...res.urlsById }));
        }
      })
      .finally(() => {
        if (!cancelled) setUrlsFetchedForId(item.id);
      });

    return () => {
      cancelled = true;
    };
  }, [item.id, needsSigning]);

  const handleAttachmentImageError = async (attachmentId: string) => {
    if (!isLiveMode || refreshedOnceRef.current.has(attachmentId)) return;
    refreshedOnceRef.current.add(attachmentId);
    const res = await getItemSignedUrlsAction(item.id);
    if (res.urlsById) {
      setSignedUrls((prev) => ({ ...prev, ...res.urlsById }));
    }
  };

  const handleQuickAttachChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selected.length === 0 || uploadingFiles) return;

    setUploadingFiles(true);
    try {
      const preparedFiles: File[] = [];
      for (const file of selected.slice(0, 6)) {
        if (file.type === "application/pdf") {
          preparedFiles.push(file);
        } else {
          const { file: compressed } = await prepareImageForScan(file);
          preparedFiles.push(compressed);
        }
      }
      await onAddAttachments(item.id, preparedFiles);
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleDeleteAttachmentClick = async (attachmentId: string) => {
    if (deletingAttId) return;
    setDeletingAttId(attachmentId);
    await onDeleteAttachment(item.id, attachmentId);
    setDeletingAttId(null);
  };

  const handleDeductSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceItem || isDeducting) return;
    setDeductError(null);

    const parsed = Number(spendInput);
    if (!spendInput.trim() || !Number.isFinite(parsed) || parsed <= 0) {
      setDeductError("יש להזין סכום חיובי לעדכון.");
      return;
    }

    if (parsed > item.metadata.remainingBalance + 0.001) {
      setDeductError(
        `הסכום גבוה מהיתרה הזמינה (${formatMoney(item.metadata.remainingBalance, item.metadata.currency)}).`
      );
      return;
    }

    setIsDeducting(true);
    const result = await onDeductBalance(item.id, parsed);
    setIsDeducting(false);

    if (result && result.error) {
      setDeductError(result.error);
      return;
    }

    setSpendInput("");
  };

  const handleToggleUsedClick = async () => {
    if (isToggling) return;
    setDeductError(null);
    setSpendInput("");
    setConfirmDelete(false);
    setIsToggling(true);
    await onToggleUsed(item.id);
    setIsToggling(false);
  };

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    await onDelete(item.id);
    setIsDeleting(false);
  };

  const openLightboxForId = (attachmentId: string) => {
    const idx = viewableAttachments.findIndex((a) => a.id === attachmentId);
    if (idx >= 0) setViewerIndex(idx);
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-ink/40 backdrop-blur-[2px] sm:items-center sm:p-4"
        onClick={() => {
          if (!isBusy) onClose();
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-sheet-title"
      >
        <div
          className="animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Pinned Header with Edit & Close buttons */}
          <div className="shrink-0">
            <div className="flex justify-center pt-3 sm:hidden">
              <div className="h-1.5 w-10 rounded-full bg-hairline" />
            </div>

            <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${typeConfig.accentClass}`}
                >
                  {item.itemType === "gift_card" && <Gift className="h-5 w-5" />}
                  {item.itemType === "store_credit" && (
                    <ReceiptText className="h-5 w-5" />
                  )}
                  {item.itemType === "document" && (
                    <FileText className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-ink-muted">
                    {item.merchantOrIssuer} · {typeConfig.labelSingular}
                  </p>
                  <h2
                    id="detail-sheet-title"
                    className="mt-0.5 break-words text-lg font-bold text-ink"
                  >
                    {item.title}
                  </h2>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  id="edit-item-button"
                  type="button"
                  disabled={isBusy}
                  onClick={() => onEdit(item)}
                  aria-label="ערוך פריט"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-brand-soft px-3 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>ערוך</span>
                </button>
                <button
                  id="close-detail-sheet"
                  type="button"
                  disabled={isBusy}
                  onClick={onClose}
                  aria-label="סגור"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle text-ink-secondary transition-colors hover:bg-hairline hover:text-ink disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Vertically Scrollable Body */}
          <div className="flex-1 space-y-5 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5">
            {/* Balance Panel + Partial Deduction */}
            {balanceItem && (
              <div className="rounded-2xl border border-hairline bg-canvas p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-ink-secondary">
                    יתרה זמינה
                  </span>
                  <span className="text-xs text-ink-muted tabular-nums">
                    סכום מקורי:{" "}
                    {formatMoney(
                      item.metadata.originalAmount,
                      item.metadata.currency
                    )}
                  </span>
                </div>
                <div className="mt-1 text-3xl font-bold tracking-tight text-brand tabular-nums">
                  {formatMoney(
                    item.metadata.remainingBalance,
                    item.metadata.currency
                  )}
                </div>

                {!isUsed && item.metadata.remainingBalance > 0 && (
                  <form
                    onSubmit={handleDeductSubmit}
                    noValidate
                    className="mt-4 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        id="deduct-balance-input"
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        max={item.metadata.remainingBalance}
                        step="0.01"
                        disabled={isDeducting}
                        value={spendInput}
                        onChange={(e) => {
                          setSpendInput(e.target.value);
                          if (deductError) setDeductError(null);
                        }}
                        placeholder={`כמה ניצלת? (${CURRENCY_SYMBOLS[item.metadata.currency] ?? item.metadata.currency})`}
                        className="h-10 min-w-0 flex-1 rounded-xl border border-hairline bg-card px-3 text-base sm:text-sm text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none disabled:opacity-60"
                      />
                      <button
                        id="deduct-balance-submit"
                        type="submit"
                        disabled={isDeducting}
                        className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-brand px-4 text-sm font-medium text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
                      >
                        {isDeducting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Minus className="h-4 w-4" />
                        )}
                        עדכן יתרה
                      </button>
                    </div>

                    {deductError && (
                      <p
                        id="deduct-balance-error"
                        role="alert"
                        className="flex items-center gap-1.5 text-xs font-medium text-danger"
                      >
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{deductError}</span>
                      </p>
                    )}
                  </form>
                )}
              </div>
            )}

            {/* Code & PIN Boxes (Vouchers & Credits) */}
            {(cardCode || pinCode) && (
              <div className="space-y-2.5">
                {cardCode && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3">
                    <div className="min-w-0 flex-1 text-right">
                      <div className="text-[11px] font-medium text-ink-muted">
                        קוד שובר / מספר כרטיס
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 select-all break-all text-right font-mono text-base font-semibold tracking-wider text-ink"
                      >
                        {cardCode}
                      </div>
                    </div>
                    <button
                      id="sheet-copy-code"
                      type="button"
                      onClick={() => onCopyCode(item.id, cardCode)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                        copiedItemId === item.id
                          ? "bg-success-soft text-success"
                          : "bg-brand-soft text-brand hover:bg-brand hover:text-white"
                      }`}
                    >
                      {copiedItemId === item.id ? (
                        <>
                          <Check className="h-4 w-4" />
                          הועתק
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          העתק
                        </>
                      )}
                    </button>
                  </div>
                )}

                {pinCode && (
                  <div className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3">
                    <div className="min-w-0 flex-1 text-right">
                      <div className="text-[11px] font-medium text-ink-muted">
                        קוד סודי (PIN / CVV)
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 select-all text-right font-mono text-base font-semibold tracking-widest text-ink"
                      >
                        {pinCode}
                      </div>
                    </div>
                    <button
                      id="sheet-copy-pin"
                      type="button"
                      onClick={() => onCopyCode(`${item.id}-pin`, pinCode)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                        copiedItemId === `${item.id}-pin`
                          ? "bg-success-soft text-success"
                          : "bg-subtle text-ink-secondary hover:bg-hairline"
                      }`}
                    >
                      {copiedItemId === `${item.id}-pin` ? (
                        <>
                          <Check className="h-4 w-4" />
                          הועתק
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          העתק
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Document Reference / Policy Number Box with One-Tap Copy */}
            {docRefNumber && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-hairline bg-card px-4 py-3">
                <div className="min-w-0 flex-1 text-right">
                  <div className="text-[11px] font-medium text-ink-muted">
                    מספר פוליסה / אסמכתא
                  </div>
                  <div
                    dir="ltr"
                    className="mt-0.5 select-all break-all text-right font-mono text-base font-semibold tracking-wider text-ink"
                  >
                    {docRefNumber}
                  </div>
                </div>
                <button
                  id="sheet-copy-ref"
                  type="button"
                  onClick={() => onCopyCode(`${item.id}-ref`, docRefNumber)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-colors ${
                    copiedItemId === `${item.id}-ref`
                      ? "bg-success-soft text-success"
                      : "bg-brand-soft text-brand hover:bg-brand hover:text-white"
                  }`}
                >
                  {copiedItemId === `${item.id}-ref` ? (
                    <>
                      <Check className="h-4 w-4" />
                      הועתק
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" />
                      העתק
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Metadata Details Grid */}
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div className="min-w-0 rounded-xl bg-subtle/60 p-3">
                <dt className="flex items-center gap-1 text-xs text-ink-muted">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  <span>תאריך תפוגה</span>
                </dt>
                <dd className="mt-1 break-words font-medium text-ink">
                  {item.expiresAt ? (
                    <>
                      {formatHebrewDate(item.expiresAt)}
                      {!isUsed && isExpired && (
                        <span className="block text-xs font-semibold text-danger">
                          פג תוקף
                        </span>
                      )}
                      {!isUsed && !isExpired && daysLeft === 0 && (
                        <span className="block text-xs font-semibold text-warning">
                          פג תוקף היום
                        </span>
                      )}
                      {!isUsed &&
                        !isExpired &&
                        daysLeft !== null &&
                        daysLeft > 0 && (
                          <span className="block text-xs text-ink-muted">
                            בעוד {daysLeft} ימים
                          </span>
                        )}
                    </>
                  ) : (
                    "ללא תפוגה"
                  )}
                </dd>
              </div>

              {item.itemType === "document" ? (
                <div className="min-w-0 rounded-xl bg-subtle/60 p-3">
                  <dt className="text-xs text-ink-muted">קטגוריה / שיוך</dt>
                  <dd className="mt-1 break-words font-medium text-ink">
                    {item.metadata.documentCategory}
                    {item.metadata.ownerName && ` · ${item.metadata.ownerName}`}
                  </dd>
                </div>
              ) : item.itemType === "store_credit" ? (
                <div className="min-w-0 rounded-xl bg-subtle/60 p-3">
                  <dt className="text-xs text-ink-muted">סניף / קבלה</dt>
                  <dd className="mt-1 break-words font-medium text-ink">
                    {item.metadata.branch || "לא צוין"}
                    {item.metadata.receiptNumber && (
                      <span
                        dir="ltr"
                        className="block break-all text-right font-mono text-xs text-ink-muted"
                      >
                        {item.metadata.receiptNumber}
                      </span>
                    )}
                  </dd>
                </div>
              ) : (
                <div className="min-w-0 rounded-xl bg-subtle/60 p-3">
                  <dt className="text-xs text-ink-muted">נוסף על ידי</dt>
                  <dd className="mt-1 break-words font-medium text-ink">
                    {item.createdByName}
                  </dd>
                </div>
              )}
            </dl>

            {/* Redeem URL for Gift Cards (validated http/https only) */}
            {redeemUrl && (
              <a
                href={redeemUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between rounded-xl border border-hairline px-4 py-3 text-sm font-medium text-brand transition-colors hover:bg-brand-soft/50"
              >
                <span>מעבר לאתר המימוש</span>
                <ExternalLink className="h-4 w-4" />
              </a>
            )}

            {/* Notes */}
            {item.notes && (
              <div className="rounded-xl bg-subtle/50 p-3.5 text-sm leading-relaxed text-ink-secondary">
                <div className="mb-1 text-xs font-semibold text-ink-muted">
                  הערות
                </div>
                <p className="whitespace-pre-wrap break-words">{item.notes}</p>
              </div>
            )}

            {/* Attachments Section (Quick Attach + Full-Screen Zoomable Viewer) */}
            <div>
              <input
                ref={quickFileInputRef}
                id="quick-attach-input"
                type="file"
                accept="image/*,application/pdf"
                multiple
                onChange={handleQuickAttachChange}
                className="hidden"
              />

              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-muted">
                  קבצים מצורפים ({item.attachments.length})
                </span>
                <button
                  id="quick-attach-button"
                  type="button"
                  disabled={uploadingFiles}
                  onClick={() => quickFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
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
                <p className="mb-2 text-[11px] text-ink-muted">
                  טוען קישור מאובטח...
                </p>
              )}

              {item.attachments.length > 0 ? (
                <ul className="space-y-2.5">
                  {item.attachments.map((att) => {
                    const resolvedUrl = signedUrls[att.id] ?? att.previewUrl;
                    const isImage = att.mimeType.startsWith("image/");
                    const isPdf = att.mimeType === "application/pdf";
                    const sizeKb = Math.max(
                      1,
                      Math.round(att.fileSizeBytes / 1024)
                    );
                    const isRemoving = deletingAttId === att.id;

                    return (
                      <li
                        key={att.id}
                        className="overflow-hidden rounded-xl border border-hairline bg-card"
                      >
                        {isImage && resolvedUrl && (
                          <button
                            type="button"
                            onClick={() => openLightboxForId(att.id)}
                            aria-label={`הגדל תמונה ${att.fileName}`}
                            className="group relative block w-full border-b border-hairline bg-canvas p-2 text-center"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={resolvedUrl}
                              alt={att.fileName}
                              onError={() => handleAttachmentImageError(att.id)}
                              className="max-h-56 w-full rounded-lg object-contain"
                            />
                            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white opacity-90 transition-opacity group-hover:opacity-100">
                              <Expand className="h-3 w-3" />
                              הגדל
                            </span>
                          </button>
                        )}
                        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <Paperclip className="h-4 w-4 shrink-0 text-brand" />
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
                              className="text-xs text-ink-muted tabular-nums"
                            >
                              {sizeKb} KB
                            </span>
                            {resolvedUrl && (
                              <button
                                type="button"
                                onClick={() => openLightboxForId(att.id)}
                                className="inline-flex items-center gap-1 rounded-lg bg-brand-soft px-2.5 py-1 text-xs font-semibold text-brand hover:bg-brand hover:text-white"
                              >
                                <Expand className="h-3 w-3" />
                                <span>{isPdf ? "צפה PDF" : "צפה"}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isRemoving}
                              onClick={() =>
                                handleDeleteAttachmentClick(att.id)
                              }
                              aria-label={`הסר קובץ ${att.fileName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-danger-soft hover:text-danger disabled:opacity-50"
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
                <div className="rounded-xl border border-dashed border-hairline bg-canvas/60 px-4 py-3 text-center text-xs text-ink-muted">
                  אין קבצים מצורפים — ניתן לצרף תמונות שובר או קבצי PDF בלחיצה
                  למעלה.
                </div>
              )}
            </div>

            {/* Action Footer with Two-Step Delete Confirmation */}
            <div className="border-t border-hairline pt-4">
              {confirmDelete ? (
                <div className="flex items-center justify-between gap-2 rounded-2xl border border-danger/25 bg-danger-soft/60 p-3">
                  <span className="text-xs font-semibold text-danger">
                    למחוק את הפריט לצמיתות?
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      id="cancel-delete-button"
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-xl border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                    >
                      ביטול
                    </button>
                    <button
                      id="confirm-delete-button"
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-danger px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
                    >
                      {isDeleting && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      )}
                      אשר מחיקה
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  {balanceItem ? (
                    <button
                      id="toggle-used-button"
                      type="button"
                      disabled={isBusy}
                      onClick={handleToggleUsedClick}
                      className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors disabled:opacity-60 ${
                        isUsed
                          ? "bg-subtle text-ink hover:bg-hairline"
                          : "bg-success-soft text-success hover:bg-success hover:text-white"
                      }`}
                    >
                      {isToggling ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isUsed ? (
                        <RotateCcw className="h-4 w-4" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      <span>{isUsed ? "החזר לפעיל" : "סמן כנוצל במלואו"}</span>
                    </button>
                  ) : (
                    <div className="flex-1 text-xs text-ink-muted">
                      מסמך שמור בכספת המשפחתית
                    </div>
                  )}

                  <button
                    id="delete-item-button"
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-60"
                  >
                    <Trash2 className="h-4 w-4" />
                    מחק
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Full-Screen Zoomable Photo & PDF Lightbox */}
      {viewerIndex !== null && viewableAttachments.length > 0 && (
        <AttachmentViewerModal
          attachments={viewableAttachments}
          initialIndex={viewerIndex}
          onClose={() => setViewerIndex(null)}
        />
      )}
    </>
  );
}
