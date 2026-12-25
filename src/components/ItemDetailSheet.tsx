"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  FileText,
  Gift,
  Loader2,
  Pencil,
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
import { CashierCodeModal } from "@/components/CashierCodeModal";
import type { CheckoutCodeFormat } from "@/components/CheckoutCodeSvg";
import { ItemAttachmentsSection } from "@/components/detail/ItemAttachmentsSection";
import { ItemCheckoutPassCard } from "@/components/detail/ItemCheckoutPassCard";
import { ItemMetadataCard } from "@/components/detail/ItemMetadataCard";
import { SmartBalancePanel } from "@/components/SmartBalancePanel";
import { Drawer, SheetShell } from "@/components/ui/ModalShell";
import { canEncodeCode128 } from "@/lib/checkout-codes";
import { vaultIdentityTransitionName } from "@/lib/view-transitions";
import {
  decryptAttachmentBytes,
  unsealEphemeralKey,
} from "@/lib/crypto/e2ee-client";
import { prepareImageForScan } from "@/lib/image-resize";
import {
  VAULT_TYPE_REGISTRY,
  getDaysUntilExpiry,
  isBalanceItem,
  isSafeHttpUrl,
  type VaultItem,
} from "@/types/vault";

/** Re-mint 30-minute Signed URLs proactively once older than 25 minutes */
const SIGNED_URL_STALE_MS = 25 * 60 * 1000;

export interface ItemDetailSheetProps {
  item: VaultItem;
  todayIso: string | null;
  isLiveMode: boolean;
  isOffline?: boolean;
  /**
   * Opened via the card→detail view-transition morph (#71): the header
   * identity carries the shared-element name, the sheet/backdrop are
   * named for their enter animations, and the Drawer slide-up enter is
   * suppressed so it cannot fight the morph. Exit is unchanged.
   */
  morphEnter?: boolean;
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
  morphEnter = false,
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
      <SheetShell
        ariaLabelledBy="detail-sheet-title"
        onClose={onClose}
        canClose={!isBusy && viewerIndex === null && !cashierOpen}
        snapPoints={[0.55, 1]}
        backdropClassName={morphEnter ? "vault-detail-backdrop-vt" : ""}
        popupClassName={`liquid-sheet flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-sheet sm:rounded-sheet ${morphEnter ? "vault-detail-sheet-vt sheet-popup--vt-enter" : ""}`.trim()}
      >
        {({ requestClose }) => (
          <>
          {/* Pinned Header with Edit & Close buttons (drag zone) */}
          <div className="shrink-0 touch-none select-none">
            <div className="flex justify-center pt-2 sm:hidden">
              <div className="h-1 w-9 rounded-full bg-ink-muted/30" />
            </div>

            <div className="flex items-start justify-between gap-3 border-b border-hairline/75 px-4 py-3.5 sm:px-5">
              {/* Identity block: shared-element target of the card morph
                  (#71). Named only while morphing so no other transition
                  can ever pair or duplicate it. */}
              <div
                data-vault-identity=""
                style={
                  morphEnter
                    ? {
                        viewTransitionName: vaultIdentityTransitionName(
                          item.id
                        ),
                        viewTransitionClass: "vault-identity-vt",
                      }
                    : undefined
                }
                className="flex min-w-0 items-start gap-2.5"
              >
                <div
                  className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-control shadow-card ring-1 ring-white/40 dark:ring-white/10 ${typeConfig.accentClass}`}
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
                  <p className="truncate text-xs font-medium text-ink-muted">
                    {item.merchantOrIssuer} · {typeConfig.labelSingular}
                  </p>
                  <Drawer.Title
                    id="detail-sheet-title"
                    className="mt-0.5 break-words text-headline font-bold leading-snug tracking-tight text-ink"
                  >
                    {item.title}
                  </Drawer.Title>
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
                  className="inline-flex h-8.5 items-center gap-1 rounded-full bg-brand-soft px-3 text-xs font-semibold text-brand-text transition-control hover:bg-brand-solid hover:text-white active:scale-95 disabled:opacity-50"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>ערוך</span>
                </button>
                <button
                  id="close-detail-sheet"
                  type="button"
                  disabled={isBusy}
                  onClick={requestClose}
                  aria-label="סגור"
                  className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors duration-fast ease-house hover:bg-hairline hover:text-ink disabled:opacity-50"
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

            <ItemCheckoutPassCard
              itemId={item.id}
              cardCode={cardCode}
              pinCode={pinCode}
              docRefNumber={docRefNumber}
              showScanner={Boolean(balanceItem && !isUsed)}
              cardCodeSupportsBarcode={cardCodeSupportsBarcode}
              effectiveCodeFormat={effectiveCodeFormat}
              copiedItemId={copiedItemId}
              onSelectCodeFormat={setCodeFormat}
              onOpenCashier={() => setCashierOpen(true)}
              onCopyCode={onCopyCode}
            />

            <ItemMetadataCard
              item={item}
              isUsed={isUsed}
              isExpired={isExpired}
              daysLeft={daysLeft}
              redeemUrl={redeemUrl}
              onSelectTag={onSelectTag}
              onClose={requestClose}
              onNotify={onNotify}
            />

            <ItemAttachmentsSection
              attachments={item.attachments}
              signedUrls={signedUrls}
              loadingUrls={loadingUrls}
              uploadingFiles={uploadingFiles}
              deletingAttId={deletingAttId}
              isOffline={isOffline}
              quickFileInputRef={quickFileInputRef}
              onQuickAttachChange={handleQuickAttachChange}
              onOpenLightbox={openLightboxForId}
              onImageError={handleAttachmentImageError}
              onDeleteAttachment={handleDeleteAttachmentClick}
            />
          </div>

          {/* Pinned Action Footer with Two-Step Delete Confirmation */}
          <div className="shrink-0 border-t border-hairline/75 bg-card-solid px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:px-5">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2 rounded-control border border-danger/25 bg-danger-soft/75 px-3 py-2">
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
                    className="inline-flex items-center gap-1.5 rounded-full bg-danger-solid px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60"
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
                    aria-pressed={isUsed}
                    disabled={isBusy || isOffline}
                    title={
                      isOffline
                        ? "עדכון סטטוס זמין רק עם חיבור לאינטרנט"
                        : undefined
                    }
                    onClick={handleToggleUsedClick}
                    className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold transition-control active:scale-[0.99] disabled:opacity-60 sm:text-sm ${
                      isUsed
                        ? "bg-subtle text-ink hover:bg-hairline"
                        : "bg-success-soft text-success hover:bg-success-solid hover:text-white"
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
                  className="inline-flex items-center gap-1.5 rounded-full bg-danger-soft px-4 py-2.5 text-xs font-semibold text-danger transition-control hover:bg-danger-solid hover:text-white active:scale-[0.98] disabled:opacity-60 sm:text-sm"
                >
                  <Trash2 className="h-4 w-4" />
                  מחק
                </button>
              </div>
            )}
          </div>
          </>
        )}
      </SheetShell>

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
