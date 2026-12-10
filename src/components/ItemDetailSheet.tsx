"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Expand,
  ExternalLink,
  FileText,
  Gift,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  QrCode,
  ReceiptText,
  RotateCcw,
  ScanBarcode,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { getItemSignedUrlsAction } from "@/app/actions/vault";
import {
  AttachmentViewerModal,
  type ViewableAttachment,
} from "@/components/AttachmentViewerModal";
import { CashierCodeModal } from "@/components/CashierCodeModal";
import {
  CheckoutCodeSvg,
  type CheckoutCodeFormat,
} from "@/components/CheckoutCodeSvg";
import { SmartBalancePanel } from "@/components/SmartBalancePanel";
import { canEncodeCode128 } from "@/lib/checkout-codes";
import {
  decryptAttachmentBytes,
  unsealEphemeralKey,
} from "@/lib/crypto/e2ee-client";
import {
  buildSafeIcsFileName,
  downloadIcsFile,
  generateVaultItemIcs,
} from "@/lib/ics-calendar";
import { prepareImageForScan } from "@/lib/image-resize";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import {
  VAULT_TYPE_REGISTRY,
  formatHebrewDate,
  getDaysUntilExpiry,
  isBalanceItem,
  isSafeHttpUrl,
  type VaultItem,
} from "@/types/vault";

/** Re-mint 30-minute Signed URLs proactively once older than 25 minutes */
const SIGNED_URL_STALE_MS = 25 * 60 * 1000;

interface ItemDetailSheetProps {
  item: VaultItem;
  todayIso: string | null;
  isLiveMode: boolean;
  isOffline?: boolean;
  householdId?: string;
  e2eeVaultKey?: CryptoKey | null;
  e2eeRsaPrivateKey?: CryptoKey | null;
  copiedItemId: string | null;
  onClose: () => void;
  onEdit: (item: VaultItem) => void;
  onCopyCode: (id: string, value: string) => void;
  onDeductBalance: (
    id: string,
    amountSpent: number,
    note?: string
  ) => Promise<{ error?: string } | void>;
  onSetBalance: (
    id: string,
    newBalance: number,
    options?: { note?: string; source?: "set" | "ai_sync" }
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
  onSelectTag?: (tag: string) => void;
  onNotify: (message: string) => void;
}

export function ItemDetailSheet({
  item,
  todayIso,
  isLiveMode,
  isOffline = false,
  householdId,
  e2eeVaultKey = null,
  e2eeRsaPrivateKey = null,
  copiedItemId,
  onClose,
  onEdit,
  onCopyCode,
  onDeductBalance,
  onSetBalance,
  onToggleUsed,
  onDelete,
  onAddAttachments,
  onDeleteAttachment,
  onSelectTag,
  onNotify,
}: ItemDetailSheetProps) {
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const [balanceBusy, setBalanceBusy] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [deletingAttId, setDeletingAttId] = useState<string | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [codeFormat, setCodeFormat] = useState<CheckoutCodeFormat>("barcode");
  const [cashierOpen, setCashierOpen] = useState(false);

  // Lazy-loaded & auto-refreshable Signed URLs (and decrypted blob URLs for E2EE `.enc` files)
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [urlsFetchedForId, setUrlsFetchedForId] = useState<string | null>(null);
  const signedUrlsRef = useRef<Record<string, string>>({});
  const attemptedIdsRef = useRef<Set<string>>(new Set());
  const signedAtRef = useRef<number>(0);
  const refreshedOnceRef = useRef<Set<string>>(new Set());
  const decryptedBlobUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    signedUrlsRef.current = signedUrls;
  }, [signedUrls]);

  useEffect(() => {
    attemptedIdsRef.current.clear();
  }, [item.id]);

  const revokeDecryptedBlobs = useCallback(() => {
    decryptedBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    decryptedBlobUrlsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      revokeDecryptedBlobs();
    };
  }, [revokeDecryptedBlobs]);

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

  const cardCodeSupportsBarcode = Boolean(cardCode && canEncodeCode128(cardCode));
  const effectiveCodeFormat: CheckoutCodeFormat =
    codeFormat === "barcode" && cardCodeSupportsBarcode ? "barcode" : "qr";

  const hasPrivateAttachments =
    isLiveMode &&
    !isOffline &&
    item.attachments.some((att) => Boolean(att.storagePath));
  const needsSigning =
    isLiveMode &&
    !isOffline &&
    item.attachments.some((att) => {
      if (att.isEncrypted) {
        return !signedUrls[att.id];
      }
      return Boolean(att.storagePath && !att.previewUrl && !signedUrls[att.id]);
    });
  const loadingUrls = needsSigning && urlsFetchedForId !== item.id;

  const isBusy =
    balanceBusy || isToggling || isDeleting || uploadingFiles || deletingAttId !== null;

  const resolveAttachmentsToViewableUrls = useCallback(
    async (
      rawUrlsById: Record<string, string>,
      options?: {
        skipResolved?: boolean;
        skipDecryptedEncrypted?: boolean;
        onlyAttachmentId?: string;
      }
    ): Promise<Record<string, string>> => {
      const resolved: Record<string, string> = {};
      const currentResolved = signedUrlsRef.current;

      await Promise.all(
        item.attachments.map(async (att) => {
          if (options?.onlyAttachmentId && att.id !== options.onlyAttachmentId) {
            return;
          }
          const existingUrl = currentResolved[att.id];
          if (options?.skipResolved && existingUrl) {
            return;
          }
          if (
            options?.skipDecryptedEncrypted &&
            att.isEncrypted &&
            existingUrl?.startsWith("blob:")
          ) {
            return;
          }

          const rawUrl = rawUrlsById[att.id] ?? att.previewUrl;
          if (!rawUrl) return;

          if (!att.isEncrypted) {
            resolved[att.id] = rawUrl;
            return;
          }

          if (!att.encIv || !householdId) return;
          try {
            let decryptKey: CryptoKey | null = e2eeVaultKey;
            if (att.encSealedKey) {
              if (!e2eeRsaPrivateKey) return;
              decryptKey = await unsealEphemeralKey(
                att.encSealedKey,
                e2eeRsaPrivateKey
              );
            }
            if (!decryptKey) return;

            const resp = await fetch(rawUrl);
            if (!resp.ok) return;
            const cipherBuf = await resp.arrayBuffer();
            const plainBytes = await decryptAttachmentBytes({
              encryptedBytes: cipherBuf,
              ivB64Url: att.encIv,
              key: decryptKey,
              householdId,
            });
            const plainCopy = new Uint8Array(plainBytes.byteLength);
            plainCopy.set(plainBytes);
            const blobUrl = URL.createObjectURL(
              new Blob([plainCopy], { type: att.mimeType })
            );
            if (existingUrl?.startsWith("blob:")) {
              URL.revokeObjectURL(existingUrl);
              decryptedBlobUrlsRef.current.delete(existingUrl);
            }
            decryptedBlobUrlsRef.current.add(blobUrl);
            resolved[att.id] = blobUrl;
          } catch (err) {
            console.error(
              `[ItemDetailSheet] Failed decrypting attachment ${att.id}:`,
              err
            );
          }
        })
      );
      return resolved;
    },
    [item.attachments, householdId, e2eeVaultKey, e2eeRsaPrivateKey]
  );

  const viewableAttachments = useMemo<ViewableAttachment[]>(() => {
    const list: ViewableAttachment[] = [];
    for (const att of item.attachments) {
      // Never expose raw `.enc` Storage signed URLs directly to <img>/<iframe>
      const url = att.isEncrypted
        ? signedUrls[att.id]
        : signedUrls[att.id] ?? att.previewUrl;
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

  useBodyScrollLock(true);

  // Support Escape key dismissal (respecting nested overlays & busy actions)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy && viewerIndex === null && !cashierOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, isBusy, viewerIndex, cashierOpen]);

  // Fetch fresh Signed URLs (and decrypt `.enc` blobs in E2EE mode) lazily on open.
  // Deliberately does NOT depend on `signedUrls` and tracks attempted attachment IDs
  // so a single corrupted/unreadable attachment can never trigger an infinite retry loop.
  useEffect(() => {
    if (!isLiveMode || isOffline) return;

    const currentResolved = signedUrlsRef.current;
    const pendingAttachments = item.attachments.filter((att) => {
      if (currentResolved[att.id]) return false;
      if (attemptedIdsRef.current.has(att.id)) return false;
      if (att.isEncrypted) {
        // Wait until the required decryption key is ready before marking attempted
        if (att.encSealedKey && !e2eeRsaPrivateKey) return false;
        if (!att.encSealedKey && !e2eeVaultKey) return false;
        return Boolean(att.storagePath || att.previewUrl);
      }
      return Boolean(att.storagePath && !att.previewUrl);
    });

    if (pendingAttachments.length === 0) {
      return;
    }

    let cancelled = false;
    const missingSignedUrl = pendingAttachments.some(
      (att) => att.storagePath && !att.previewUrl
    );
    for (const att of pendingAttachments) {
      attemptedIdsRef.current.add(att.id);
    }

    const loadUrls = async () => {
      let rawUrlsById: Record<string, string> = {};
      if (missingSignedUrl) {
        const res = await getItemSignedUrlsAction(item.id);
        if (res.urlsById) {
          rawUrlsById = res.urlsById;
        }
      }
      const finalUrls = await resolveAttachmentsToViewableUrls(rawUrlsById, {
        skipResolved: true,
      });
      if (!cancelled && Object.keys(finalUrls).length > 0) {
        setSignedUrls((prev) => ({ ...prev, ...finalUrls }));
        signedAtRef.current = new Date().getTime();
        refreshedOnceRef.current.clear();
      }
    };

    void loadUrls()
      .catch(() => {
        // Allow retry if network recovers on next attachment error or sheet reopen
        for (const att of pendingAttachments) {
          attemptedIdsRef.current.delete(att.id);
        }
      })
      .finally(() => {
        if (!cancelled) setUrlsFetchedForId(item.id);
      });

    return () => {
      cancelled = true;
    };
  }, [
    item.id,
    item.attachments,
    isLiveMode,
    isOffline,
    e2eeVaultKey,
    e2eeRsaPrivateKey,
    resolveAttachmentsToViewableUrls,
  ]);

  // Refresh Signed URLs automatically if an iOS PWA resumes after >25 min suspension
  // (skipping already-decrypted encrypted local blob URLs which never expire).
  useEffect(() => {
    if (!hasPrivateAttachments) return;

    const handleVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const nowMs = new Date().getTime();
      if (signedAtRef.current > 0 && nowMs - signedAtRef.current < SIGNED_URL_STALE_MS) {
        return;
      }
      const needsRefresh = item.attachments.some((att) => {
        if (!att.storagePath) return false;
        if (att.isEncrypted && signedUrlsRef.current[att.id]?.startsWith("blob:")) {
          return false;
        }
        return true;
      });
      if (!needsRefresh) return;

      getItemSignedUrlsAction(item.id)
        .then(async (res) => {
          if (res.urlsById) {
            const finalUrls = await resolveAttachmentsToViewableUrls(
              res.urlsById,
              { skipDecryptedEncrypted: true }
            );
            if (Object.keys(finalUrls).length > 0) {
              setSignedUrls((prev) => ({ ...prev, ...finalUrls }));
              signedAtRef.current = new Date().getTime();
              refreshedOnceRef.current.clear();
            }
          }
        })
        .catch(() => {});
    };

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [hasPrivateAttachments, item.id, item.attachments, resolveAttachmentsToViewableUrls]);

  const handleAttachmentImageError = async (attachmentId: string) => {
    if (!isLiveMode || refreshedOnceRef.current.has(attachmentId)) return;
    refreshedOnceRef.current.add(attachmentId);
    attemptedIdsRef.current.delete(attachmentId);
    try {
      const res = await getItemSignedUrlsAction(item.id);
      if (res.urlsById) {
        const finalUrls = await resolveAttachmentsToViewableUrls(res.urlsById, {
          skipResolved: false,
          onlyAttachmentId: attachmentId,
        });
        if (Object.keys(finalUrls).length > 0) {
          setSignedUrls((prev) => ({ ...prev, ...finalUrls }));
          signedAtRef.current = new Date().getTime();
        }
      }
    } catch {
      // Allow retry if network recovers
      refreshedOnceRef.current.delete(attachmentId);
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
      const preparedFiles = await Promise.all(
        selected.slice(0, 6).map(async (file) => {
          const isPdf =
            file.type === "application/pdf" ||
            file.name.toLowerCase().endsWith(".pdf");
          if (isPdf) return file;
          const { file: compressed } = await prepareImageForScan(file, {
            createPreview: false,
          });
          return compressed;
        })
      );
      await onAddAttachments(item.id, preparedFiles);
    } catch {
      onNotify("שגיאה בצירוף הקבצים. נסה שוב.");
    } finally {
      setUploadingFiles(false);
    }
  };

  const handleDeleteAttachmentClick = async (attachmentId: string) => {
    if (deletingAttId) return;
    setDeletingAttId(attachmentId);
    try {
      await onDeleteAttachment(item.id, attachmentId);
    } finally {
      setDeletingAttId(null);
    }
  };

  const handleToggleUsedClick = async () => {
    if (isToggling) return;
    setConfirmDelete(false);
    setIsToggling(true);
    try {
      await onToggleUsed(item.id);
    } finally {
      setIsToggling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await onDelete(item.id);
    } finally {
      setIsDeleting(false);
    }
  };

  const openLightboxForId = (attachmentId: string) => {
    const idx = viewableAttachments.findIndex((a) => a.id === attachmentId);
    if (idx >= 0) setViewerIndex(idx);
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/45 backdrop-blur-sm sm:items-center sm:p-4"
        onClick={() => {
          if (!isBusy) onClose();
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-sheet-title"
      >
        <div
          className="liquid-sheet animate-sheet-up flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[30px] sm:rounded-[30px]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Pinned Header with Edit & Close buttons */}
          <div className="shrink-0">
            <div className="flex justify-center pt-2 sm:hidden">
              <div className="h-1 w-9 rounded-full bg-ink-muted/30" />
            </div>

            <div className="flex items-start justify-between gap-3 border-b border-hairline/75 px-4 py-3.5 sm:px-5">
              <div className="flex min-w-0 items-start gap-2.5">
                <div
                  className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px] shadow-xs ring-1 ring-white/40 dark:ring-white/10 ${typeConfig.accentClass}`}
                >
                  {item.itemType === "gift_card" && <Gift className="h-[18px] w-[18px]" />}
                  {item.itemType === "store_credit" && (
                    <ReceiptText className="h-[18px] w-[18px]" />
                  )}
                  {item.itemType === "document" && (
                    <FileText className="h-[18px] w-[18px]" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[11.5px] font-medium text-ink-muted">
                    {item.merchantOrIssuer} · {typeConfig.labelSingular}
                  </p>
                  <h2
                    id="detail-sheet-title"
                    className="mt-0.5 break-words text-[17px] font-bold leading-snug tracking-tight text-ink"
                  >
                    {item.title}
                  </h2>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  id="edit-item-button"
                  type="button"
                  disabled={isBusy || isOffline}
                  title={isOffline ? "עריכה זמינה רק עם חיבור לאינטרנט" : undefined}
                  onClick={() => onEdit(item)}
                  aria-label="ערוך פריט"
                  className="inline-flex h-8.5 items-center gap-1 rounded-full bg-brand-soft px-3 text-xs font-semibold text-brand transition-all hover:bg-brand hover:text-white active:scale-95 disabled:opacity-50"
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
                  className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors hover:bg-hairline hover:text-ink disabled:opacity-50"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Vertically Scrollable Body */}
          <div className="flex-1 space-y-3.5 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-4 py-4 sm:px-5">
            {/* Smart Balance Suite (One-Tap Brand Check + Deduct / Set / AI Sync + History) */}
            {balanceItem && (
              <SmartBalancePanel
                key={item.id}
                item={item}
                isUsed={isUsed}
                isBusy={isBusy}
                isOffline={isOffline}
                onBusyChange={setBalanceBusy}
                onDeductBalance={onDeductBalance}
                onSetBalance={onSetBalance}
                onNotify={onNotify}
              />
            )}

            {/* Unified Checkout Pass Card (Code + Barcode/QR + PIN in one clean glass surface) */}
            {(cardCode || pinCode) && (
              <div className="divide-y divide-hairline/70 overflow-hidden rounded-[22px] border border-hairline/80 bg-card/75 backdrop-blur-sm">
                {cardCode && (
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1 text-right">
                      <div className="text-[11px] font-medium text-ink-muted">
                        קוד שובר / מספר כרטיס
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 select-all break-all text-right font-mono text-[15px] font-semibold tracking-wider text-ink"
                      >
                        {cardCode}
                      </div>
                    </div>
                    <button
                      id="sheet-copy-code"
                      type="button"
                      onClick={() => onCopyCode(item.id, cardCode)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
                        copiedItemId === item.id
                          ? "bg-success-soft text-success"
                          : "bg-brand-soft text-brand hover:bg-brand hover:text-white"
                      }`}
                    >
                      {copiedItemId === item.id ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          הועתק
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          העתק
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Scannable Barcode / QR Code Preview (strictly pure #FFFFFF surface) */}
                {cardCode && balanceItem && !isUsed && (
                  <div id="checkout-code-card" className="p-3.5">
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex rounded-full bg-subtle/85 p-0.5">
                        <div className="relative grid grid-cols-2">
                          <span
                            aria-hidden="true"
                            className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/2 rounded-full"
                            style={{
                              transform: `translate3d(${
                                effectiveCodeFormat === "barcode" ? 0 : -100
                              }%, 0, 0)`,
                            }}
                          />
                          <button
                            id="sheet-code-format-barcode"
                            type="button"
                            disabled={!cardCodeSupportsBarcode}
                            onClick={() => setCodeFormat("barcode")}
                            className={`relative z-10 inline-flex items-center justify-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors duration-200 disabled:opacity-40 ${
                              effectiveCodeFormat === "barcode"
                                ? "text-brand"
                                : "text-ink-muted hover:text-ink"
                            }`}
                          >
                            <ScanBarcode className="h-3.5 w-3.5" />
                            ברקוד
                          </button>
                          <button
                            id="sheet-code-format-qr"
                            type="button"
                            onClick={() => setCodeFormat("qr")}
                            className={`relative z-10 inline-flex items-center justify-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors duration-200 ${
                              effectiveCodeFormat === "qr"
                                ? "text-brand"
                                : "text-ink-muted hover:text-ink"
                            }`}
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            QR
                          </button>
                        </div>
                      </div>

                      <button
                        id="open-cashier-mode-button"
                        type="button"
                        onClick={() => setCashierOpen(true)}
                        className="liquid-brand-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-white"
                      >
                        <Expand className="h-3.5 w-3.5" />
                        <span>הצג לקופאי</span>
                      </button>
                    </div>

                    {/* Strictly pure #FFFFFF surface for optical barcode scanners in Light & Dark Mode */}
                    <button
                      id="checkout-code-preview-trigger"
                      type="button"
                      onClick={() => setCashierOpen(true)}
                      aria-label="הגדל ברקוד או קוד QR לסריקה בקופה"
                      className="block w-full rounded-2xl border border-neutral-200 bg-white px-3 py-3 transition-colors hover:border-brand/50"
                    >
                      <div key={effectiveCodeFormat} className="animate-tab-panel-in">
                        <CheckoutCodeSvg
                          value={cardCode}
                          format={effectiveCodeFormat}
                          barcodeHeight={58}
                          qrSize={132}
                        />
                      </div>
                      <span
                        dir="ltr"
                        className="mt-1.5 block truncate text-center font-mono text-[11px] font-semibold tracking-wider text-neutral-700"
                      >
                        {cardCode}
                      </span>
                    </button>
                  </div>
                )}

                {pinCode && (
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1 text-right">
                      <div className="text-[11px] font-medium text-ink-muted">
                        קוד סודי (PIN / CVV)
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 select-all text-right font-mono text-[15px] font-semibold tracking-widest text-ink"
                      >
                        {pinCode}
                      </div>
                    </div>
                    <button
                      id="sheet-copy-pin"
                      type="button"
                      onClick={() => onCopyCode(`${item.id}-pin`, pinCode)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
                        copiedItemId === `${item.id}-pin`
                          ? "bg-success-soft text-success"
                          : "bg-subtle/90 text-ink-secondary hover:bg-hairline"
                      }`}
                    >
                      {copiedItemId === `${item.id}-pin` ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          הועתק
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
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
              <div className="flex items-center justify-between gap-3 rounded-[22px] border border-hairline/80 bg-card/75 px-4 py-3 backdrop-blur-sm">
                <div className="min-w-0 flex-1 text-right">
                  <div className="text-[11px] font-medium text-ink-muted">
                    מספר פוליסה / אסמכתא
                  </div>
                  <div
                    dir="ltr"
                    className="mt-0.5 select-all break-all text-right font-mono text-[15px] font-semibold tracking-wider text-ink"
                  >
                    {docRefNumber}
                  </div>
                </div>
                <button
                  id="sheet-copy-ref"
                  type="button"
                  onClick={() => onCopyCode(`${item.id}-ref`, docRefNumber)}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all active:scale-95 ${
                    copiedItemId === `${item.id}-ref`
                      ? "bg-success-soft text-success"
                      : "bg-brand-soft text-brand hover:bg-brand hover:text-white"
                  }`}
                >
                  {copiedItemId === `${item.id}-ref` ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      הועתק
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      העתק
                    </>
                  )}
                </button>
              </div>
            )}

            {/* Apple Settings-Style Grouped Details Card (Expiry, Metadata, Redeem Link, Notes & Tags) */}
            <div className="divide-y divide-hairline/70 overflow-hidden rounded-[22px] border border-hairline/80 bg-card/70 backdrop-blur-sm">
              {/* Row 1: Expiry Date + Inline Apple Calendar Reminder */}
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
                    <Clock className="h-3.5 w-3.5 shrink-0" />
                    <span>תאריך תפוגה</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-medium text-ink">
                    {item.expiresAt ? (
                      <>
                        <span>{formatHebrewDate(item.expiresAt)}</span>
                        {!isUsed && isExpired && (
                          <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger">
                            פג תוקף
                          </span>
                        )}
                        {!isUsed && !isExpired && daysLeft === 0 && (
                          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning">
                            פג תוקף היום
                          </span>
                        )}
                        {!isUsed &&
                          !isExpired &&
                          daysLeft !== null &&
                          daysLeft > 0 && (
                            <span className="text-xs font-normal text-ink-muted">
                              בעוד {daysLeft} ימים
                            </span>
                          )}
                      </>
                    ) : (
                      <span className="text-ink-secondary">ללא תפוגה</span>
                    )}
                  </div>
                </div>

                {item.expiresAt && !isUsed && !isExpired && (
                  <button
                    id="add-calendar-reminder-button"
                    type="button"
                    onClick={() => {
                      const ics = generateVaultItemIcs(item);
                      if (!ics) return;
                      downloadIcsFile(
                        ics,
                        buildSafeIcsFileName(
                          `${item.merchantOrIssuer}-${item.expiresAt}`
                        )
                      );
                      onNotify(
                        "קובץ תזכורת ליומן הורד (תזכורות 14 ו-3 ימים לפני)"
                      );
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-3 py-1.5 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white active:scale-95"
                  >
                    <CalendarPlus className="h-3.5 w-3.5 shrink-0" />
                    <span>תזכורת ליומן</span>
                  </button>
                )}
              </div>

              {/* Row 2: Type-Specific Context (Category/Owner OR Branch/Receipt OR Added By) */}
              <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span className="shrink-0 text-xs font-medium text-ink-muted">
                  {item.itemType === "document"
                    ? "קטגוריה / שיוך"
                    : item.itemType === "store_credit"
                      ? "סניף / קבלה"
                      : "נוסף על ידי"}
                </span>
                <div className="min-w-0 text-left font-medium text-ink">
                  {item.itemType === "document" ? (
                    <span className="break-words">
                      {item.metadata.documentCategory}
                      {item.metadata.ownerName && ` · ${item.metadata.ownerName}`}
                    </span>
                  ) : item.itemType === "store_credit" ? (
                    <div>
                      <span className="break-words">
                        {item.metadata.branch || "לא צוין"}
                      </span>
                      {item.metadata.receiptNumber && (
                        <span
                          dir="ltr"
                          className="block break-all font-mono text-xs text-ink-muted"
                        >
                          {item.metadata.receiptNumber}
                        </span>
                      )}
                    </div>
                  ) : (
                    <span className="break-words">{item.createdByName}</span>
                  )}
                </div>
              </div>

              {/* Row 3: Redeem URL for Gift Cards (validated http/https only) */}
              {redeemUrl && (
                <a
                  href={redeemUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between px-4 py-3 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft/45"
                >
                  <span>מעבר לאתר המימוש</span>
                  <ExternalLink className="h-4 w-4 shrink-0" />
                </a>
              )}

              {/* Row 4: Notes */}
              {item.notes && (
                <div className="px-4 py-3 text-sm leading-relaxed text-ink-secondary">
                  <div className="mb-1 text-[11px] font-semibold text-ink-muted">
                    הערות
                  </div>
                  <p className="whitespace-pre-wrap break-words text-[13.5px]">
                    {item.notes}
                  </p>
                </div>
              )}

              {/* Row 5: Tags */}
              {item.tags.length > 0 && (
                <div id="detail-sheet-tags" className="px-4 py-3">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-ink-muted">
                    <Tag className="h-3 w-3" />
                    <span>תגיות</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          onSelectTag?.(tag);
                          onClose();
                        }}
                        className="inline-flex items-center rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Attachments Section (Quick Attach + Full-Screen Zoomable Viewer) */}
            <div className="rounded-[22px] border border-hairline/80 bg-card/60 p-3.5 backdrop-blur-sm">
              <input
                ref={quickFileInputRef}
                id="quick-attach-input"
                type="file"
                accept="image/*,application/pdf"
                multiple
                onChange={handleQuickAttachChange}
                className="hidden"
              />

              <div className="mb-2.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">
                  קבצים מצורפים ({item.attachments.length})
                </span>
                <button
                  id="quick-attach-button"
                  type="button"
                  disabled={uploadingFiles || isOffline}
                  title={isOffline ? "הוספת קבצים זמינה רק עם חיבור לאינטרנט" : undefined}
                  onClick={() => quickFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-[11.5px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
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

              {isOffline &&
                item.attachments.some(
                  (att) => !signedUrls[att.id] && !att.previewUrl
                ) && (
                  <p className="mb-2 text-[11px] text-ink-muted">
                    קבצים השמורים בענן ייטענו כשיחזור החיבור — קודים וברקודים
                    זמינים כרגיל.
                  </p>
                )}

              {item.attachments.length > 0 ? (
                <ul className="space-y-2">
                  {item.attachments.map((att) => {
                    const resolvedUrl = att.isEncrypted
                      ? signedUrls[att.id]
                      : signedUrls[att.id] ?? att.previewUrl;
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
                        className="overflow-hidden rounded-2xl border border-hairline/75 bg-card/85"
                      >
                        {isImage && resolvedUrl && (
                          <button
                            type="button"
                            onClick={() => openLightboxForId(att.id)}
                            aria-label={`הגדל תמונה ${att.fileName}`}
                            className="group relative block w-full border-b border-hairline/70 bg-subtle/40 p-2 text-center"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={resolvedUrl}
                              alt={att.fileName}
                              onError={() => handleAttachmentImageError(att.id)}
                              className="max-h-52 w-full rounded-xl object-contain"
                            />
                            <span className="absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-xs opacity-90 transition-opacity group-hover:opacity-100">
                              <Expand className="h-3 w-3" />
                              הגדל
                            </span>
                          </button>
                        )}
                        <div className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                          <div className="flex min-w-0 items-center gap-2">
                            <Paperclip className="h-3.5 w-3.5 shrink-0 text-brand" />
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
                              className="text-[11px] text-ink-muted tabular-nums"
                            >
                              {sizeKb} KB
                            </span>
                            {resolvedUrl && (
                              <button
                                type="button"
                                onClick={() => openLightboxForId(att.id)}
                                className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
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
                              onClick={() =>
                                handleDeleteAttachmentClick(att.id)
                              }
                              aria-label={`הסר קובץ ${att.fileName}`}
                              className="flex h-7 w-7 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-danger-soft hover:text-danger disabled:opacity-50"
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
                <div className="rounded-xl border border-dashed border-hairline/80 bg-subtle/35 px-3.5 py-2.5 text-center text-[11.5px] text-ink-muted">
                  אין קבצים מצורפים — ניתן לצרף תמונות שובר או קבצי PDF בלחיצה
                  למעלה.
                </div>
              )}
            </div>
          </div>

          {/* Pinned Action Footer with Two-Step Delete Confirmation */}
          <div className="shrink-0 border-t border-hairline/75 bg-card/55 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] backdrop-blur-md sm:px-5">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-danger/25 bg-danger-soft/75 px-3 py-2">
                <span className="text-xs font-semibold text-danger">
                  למחוק את הפריט לצמיתות?
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    id="cancel-delete-button"
                    type="button"
                    disabled={isDeleting}
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-full border border-hairline bg-card/90 px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-subtle"
                  >
                    ביטול
                  </button>
                  <button
                    id="confirm-delete-button"
                    type="button"
                    disabled={isDeleting || isOffline}
                    onClick={handleConfirmDelete}
                    className="inline-flex items-center gap-1.5 rounded-full bg-danger px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
                  >
                    {isDeleting && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    אשר מחיקה
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2.5">
                {balanceItem ? (
                  <button
                    id="toggle-used-button"
                    type="button"
                    disabled={isBusy || isOffline}
                    title={
                      isOffline
                        ? "עדכון סטטוס זמין רק עם חיבור לאינטרנט"
                        : undefined
                    }
                    onClick={handleToggleUsedClick}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold transition-all active:scale-[0.99] disabled:opacity-60 sm:text-sm ${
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
                  disabled={isBusy || isOffline}
                  title={
                    isOffline ? "מחיקה זמינה רק עם חיבור לאינטרנט" : undefined
                  }
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-danger-soft px-4 py-2.5 text-xs font-semibold text-danger transition-all hover:bg-danger hover:text-white active:scale-[0.98] disabled:opacity-60 sm:text-sm"
                >
                  <Trash2 className="h-4 w-4" />
                  מחק
                </button>
              </div>
            )}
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

      {/* Full-Screen High-Contrast Cashier Barcode / QR Modal */}
      {cashierOpen && balanceItem && cardCode && (
        <CashierCodeModal
          item={item}
          code={cardCode}
          pinCode={pinCode}
          initialFormat={effectiveCodeFormat}
          isCopied={copiedItemId === item.id}
          onCopyCode={onCopyCode}
          onClose={() => setCashierOpen(false)}
        />
      )}
    </>
  );
}
