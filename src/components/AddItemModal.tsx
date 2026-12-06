"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  ChevronDown,
  FileText,
  Gift,
  Loader2,
  Paperclip,
  ReceiptText,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { prepareImageForScan } from "@/lib/image-resize";
import type { ScannedVaultItem } from "@/lib/scan-schema";
import {
  CURRENCY_SYMBOLS,
  DOCUMENT_CATEGORIES,
  VAULT_TYPE_REGISTRY,
  type CurrencyCode,
  type DocumentCategory,
  type VaultAttachment,
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

interface AddItemModalProps {
  defaultType?: VaultItemType;
  createdByName?: string;
  onClose: () => void;
  onAdd: (
    item: VaultItem,
    attachedFile?: File | null
  ) => Promise<{ error?: string } | void> | void;
}

/**
 * Shared input styling tuned specifically for iOS Safari & RTL consistency:
 * - `min-w-0 max-w-full appearance-none` stops iOS `<input type="date">` and `<select>`
 *   from expanding past their container width or rendering misaligned native chrome.
 * - `text-base sm:text-sm` keeps font size at 16px on mobile so iOS Safari never
 *   auto-zooms the viewport when focusing an input.
 */
const FIELD_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-xl border border-hairline bg-canvas px-3.5 text-base sm:text-sm text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none";

const MONO_FIELD_CLASS = `${FIELD_CLASS} font-mono text-left`;

export function AddItemModal({
  defaultType = "gift_card",
  createdByName = "מתן",
  onClose,
  onAdd,
}: AddItemModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const [itemType, setItemType] = useState<VaultItemType>(defaultType);
  const [title, setTitle] = useState("");
  const [merchantOrIssuer, setMerchantOrIssuer] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [notes, setNotes] = useState("");

  // Voucher / Store Credit fields
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<CurrencyCode>("ILS");
  const [cardCode, setCardCode] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [redeemUrl, setRedeemUrl] = useState("");
  const [branch, setBranch] = useState("");
  const [receiptNumber, setReceiptNumber] = useState("");

  // Document fields
  const [documentCategory, setDocumentCategory] =
    useState<DocumentCategory>("ביטוח");
  const [ownerName, setOwnerName] = useState("משפחתי");
  const [referenceNumber, setReferenceNumber] = useState("");

  // Smart Image Scan / File Attachment state
  const [scanStatus, setScanStatus] = useState<
    "idle" | "scanning" | "success" | "error"
  >("idle");
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [attachedImage, setAttachedImage] = useState<VaultAttachment | null>(
    null
  );
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Lock background scroll, support Escape key, and abort in-flight scan on unmount
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
      scanAbortRef.current?.abort();
    };
  }, [onClose, saving]);

  const revokePreviewIfBlob = (url: string | null) => {
    if (url && url.startsWith("blob:")) {
      URL.revokeObjectURL(url);
    }
  };

  const applyScannedItem = (scanned: ScannedVaultItem) => {
    setItemType(scanned.itemType);
    setTitle(scanned.title);
    setMerchantOrIssuer(scanned.merchantOrIssuer);
    setExpiresAt(scanned.expiresAt ?? "");
    setNotes(scanned.notes ?? "");

    if (
      scanned.itemType === "gift_card" ||
      scanned.itemType === "store_credit"
    ) {
      setAmount(scanned.amount !== null ? String(scanned.amount) : "");
      setCurrency(scanned.currency);
      setCardCode(scanned.cardCode ?? "");
      setPinCode(scanned.pinCode ?? "");
      setBranch(scanned.branch ?? "");
      setReceiptNumber(scanned.receiptNumber ?? "");
    } else {
      const matchedCategory = DOCUMENT_CATEGORIES.includes(
        scanned.documentCategory as DocumentCategory
      )
        ? (scanned.documentCategory as DocumentCategory)
        : "כללי";
      setDocumentCategory(matchedCategory);
      setOwnerName(scanned.ownerName ?? "משפחתי");
      setReferenceNumber(scanned.referenceNumber ?? "");
    }
  };

  const handleFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const selectedFile = e.target.files?.[0];
    e.target.value = "";
    if (!selectedFile) return;

    scanAbortRef.current?.abort();
    revokePreviewIfBlob(previewUrlRef.current);
    previewUrlRef.current = null;

    // PDF attachment: attach directly without sending to image-only Gemini scan
    if (selectedFile.type === "application/pdf") {
      const pdfUrl = URL.createObjectURL(selectedFile);
      previewUrlRef.current = pdfUrl;
      setAttachedFile(selectedFile);
      setAttachedImage({
        id: `att-local-${Date.now()}`,
        fileName: selectedFile.name,
        mimeType: "application/pdf",
        fileSizeBytes: selectedFile.size,
        previewUrl: pdfUrl,
      });
      setItemType("document");
      setScanStatus("success");
      setScanMessage("קובץ ה-PDF צורף בהצלחה — מלא את הפרטים ושמור.");
      return;
    }

    const controller = new AbortController();
    scanAbortRef.current = controller;

    setScanStatus("scanning");
    setScanMessage("מכווץ ושולח את התמונה לניתוח חכם...");

    try {
      const { file, previewUrl } = await prepareImageForScan(selectedFile);
      if (controller.signal.aborted) {
        revokePreviewIfBlob(previewUrl);
        return;
      }

      previewUrlRef.current = previewUrl;
      setAttachedFile(file);
      setAttachedImage({
        id: `att-local-${Date.now()}`,
        fileName: file.name,
        mimeType: file.type || "image/jpeg",
        fileSizeBytes: file.size,
        previewUrl,
      });

      const body = new FormData();
      body.append("image", file);

      const response = await fetch("/api/scan", {
        method: "POST",
        body,
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => ({}))) as {
        item?: ScannedVaultItem;
        error?: string;
      };

      if (!response.ok || !payload.item) {
        setScanStatus("error");
        setScanMessage(
          payload.error ||
            "לא הצלחנו לקרוא את התמונה. התמונה צורפה — ניתן למלא את הפרטים ידנית."
        );
        return;
      }

      applyScannedItem(payload.item);
      setScanStatus("success");
      setScanMessage(
        `זיהינו ${VAULT_TYPE_REGISTRY[payload.item.itemType].labelSingular} ומילאנו את השדות — בדוק ושמור.`
      );
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setScanStatus("error");
      setScanMessage(
        "אירעה שגיאת תקשורת בזמן הסריקה. ניתן למלא את הפרטים ידנית."
      );
    }
  };

  const handleClearAttachment = () => {
    scanAbortRef.current?.abort();
    revokePreviewIfBlob(previewUrlRef.current);
    previewUrlRef.current = null;
    setAttachedImage(null);
    setAttachedFile(null);
    setScanStatus("idle");
    setScanMessage(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    if (!title.trim() || !merchantOrIssuer.trim()) {
      setSaveError("יש למלא כותרת ושם חנות / גורם מנפיק.");
      return;
    }

    const parsedAmount = Number(amount);
    if (
      (itemType === "gift_card" || itemType === "store_credit") &&
      (!amount.trim() || !Number.isFinite(parsedAmount) || parsedAmount <= 0)
    ) {
      setSaveError("יש להזין סכום חיובי עבור שובר או זיכוי.");
      return;
    }

    setSaving(true);
    setSaveError(null);

    const safeAmount =
      itemType === "gift_card" || itemType === "store_credit"
        ? Number(parsedAmount.toFixed(2))
        : 0;

    const normalizedRedeemUrl = redeemUrl.trim()
      ? /^https?:\/\//i.test(redeemUrl.trim())
        ? redeemUrl.trim()
        : `https://${redeemUrl.trim()}`
      : undefined;

    const base = {
      id: `local-${Date.now()}`,
      title: title.trim(),
      merchantOrIssuer: merchantOrIssuer.trim(),
      status: "active" as const,
      expiresAt: expiresAt || null,
      tags: [],
      notes: notes.trim() || undefined,
      attachments: attachedImage ? [attachedImage] : [],
      createdByName,
      createdAt: new Date().toISOString(),
    };

    const draftItem: VaultItem =
      itemType === "gift_card"
        ? {
            ...base,
            itemType: "gift_card",
            metadata: {
              originalAmount: safeAmount,
              remainingBalance: safeAmount,
              currency,
              cardCode: cardCode.trim() || undefined,
              pinCode: pinCode.trim() || undefined,
              redeemUrl: normalizedRedeemUrl,
            },
          }
        : itemType === "store_credit"
          ? {
              ...base,
              itemType: "store_credit",
              metadata: {
                originalAmount: safeAmount,
                remainingBalance: safeAmount,
                currency,
                cardCode: cardCode.trim() || undefined,
                branch: branch.trim() || undefined,
                receiptNumber: receiptNumber.trim() || undefined,
              },
            }
          : {
              ...base,
              itemType: "document",
              metadata: {
                documentCategory,
                ownerName: ownerName.trim() || undefined,
                referenceNumber: referenceNumber.trim() || undefined,
              },
            };

    try {
      const result = await onAdd(draftItem, attachedFile);
      if (result && result.error) {
        setSaveError(result.error);
        setSaving(false);
        return;
      }
      onClose();
    } catch {
      setSaveError("שמירת הפריט נכשלה. נסה שוב.");
      setSaving(false);
    }
  };

  const titlePlaceholder =
    itemType === "document"
      ? "למשל: פוליסת ביטוח רכב"
      : itemType === "store_credit"
        ? "למשל: זיכוי החלפת בגדים"
        : "למשל: שובר מתנה BUYME";

  const isAttachedPdf = attachedImage?.mimeType === "application/pdf";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-ink/40 backdrop-blur-[2px] sm:items-center sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-item-title"
    >
      <div
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="shrink-0">
          <div className="flex justify-center pt-3 sm:hidden">
            <div className="h-1.5 w-10 rounded-full bg-hairline" />
          </div>

          <div className="flex items-center justify-between border-b border-hairline px-5 py-4">
            <h2 id="add-item-title" className="text-lg font-bold text-ink">
              הוספה לכספת
            </h2>
            <button
              id="close-add-modal"
              type="button"
              disabled={saving}
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-subtle text-ink-secondary hover:bg-hairline disabled:opacity-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Vertically Scrollable Form (Horizontal Scroll Strictly Locked) */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y px-5 py-5"
        >
          {/* Smart Scan from Photo / Screenshot / PDF Attach */}
          <div className="min-w-0 rounded-2xl border border-dashed border-brand/35 bg-brand-soft/45 p-3.5">
            <input
              ref={fileInputRef}
              id="smart-scan-file-input"
              type="file"
              accept="image/*,application/pdf"
              onChange={handleFileSelected}
              className="hidden"
            />

            {!attachedImage ? (
              <button
                id="smart-scan-trigger"
                type="button"
                disabled={scanStatus === "scanning"}
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center gap-3 text-right transition-opacity disabled:opacity-60"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand text-white shadow-xs">
                  {scanStatus === "scanning" ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Camera className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-brand">
                    <Sparkles className="h-3.5 w-3.5 shrink-0" />
                    <span>סריקה חכמה מתמונה או צירוף PDF</span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    העלה תמונה של שובר/מסמך למילוי אוטומטי, או צרף קובץ PDF
                  </p>
                </div>
              </button>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center gap-3">
                  {isAttachedPdf ? (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-hairline bg-card text-brand">
                      <Paperclip className="h-5 w-5" />
                    </div>
                  ) : (
                    attachedImage.previewUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={attachedImage.previewUrl}
                        alt="תצוגה מקדימה של הקובץ שצורף"
                        className="h-12 w-12 shrink-0 rounded-xl border border-hairline object-cover"
                      />
                    )
                  )}
                  <div className="min-w-0 flex-1">
                    <div
                      dir="ltr"
                      className="truncate text-right font-mono text-xs font-medium text-ink"
                    >
                      {attachedImage.fileName}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                      <span dir="ltr">
                        {Math.max(
                          1,
                          Math.round(attachedImage.fileSizeBytes / 1024)
                        )}{" "}
                        KB
                      </span>{" "}
                      · יצורף לפריט
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={scanStatus === "scanning" || saving}
                      onClick={() => fileInputRef.current?.click()}
                      className="rounded-lg border border-hairline bg-card px-2.5 py-1.5 text-xs font-medium text-brand hover:bg-brand-soft disabled:opacity-50"
                    >
                      החלף
                    </button>
                    <button
                      type="button"
                      aria-label="הסר קובץ"
                      disabled={scanStatus === "scanning" || saving}
                      onClick={handleClearAttachment}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-hairline bg-card text-ink-muted hover:text-danger disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {scanStatus === "scanning" && (
                  <div className="flex items-center gap-2 rounded-xl bg-card px-3 py-2 text-xs font-medium text-brand">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                    <span>{scanMessage}</span>
                  </div>
                )}

                {scanStatus === "success" && scanMessage && (
                  <div className="flex items-start gap-2 rounded-xl bg-success-soft px-3 py-2 text-xs font-medium text-success">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{scanMessage}</span>
                  </div>
                )}

                {scanStatus === "error" && scanMessage && (
                  <div className="flex items-start gap-2 rounded-xl bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{scanMessage}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Dynamic Item Type Picker */}
          <div className="grid grid-cols-3 gap-2">
            {(["gift_card", "store_credit", "document"] as VaultItemType[]).map(
              (type) => {
                const cfg = VAULT_TYPE_REGISTRY[type];
                const active = itemType === type;
                return (
                  <button
                    key={type}
                    id={`pick-type-${type}`}
                    type="button"
                    onClick={() => {
                      setItemType(type);
                      if (saveError) setSaveError(null);
                    }}
                    className={`flex min-w-0 flex-col items-center gap-1.5 rounded-2xl border p-3 text-xs font-semibold transition-all ${
                      active
                        ? "border-brand bg-brand-soft text-brand shadow-xs"
                        : "border-hairline bg-canvas text-ink-secondary hover:border-border-strong"
                    }`}
                  >
                    {type === "gift_card" && <Gift className="h-5 w-5" />}
                    {type === "store_credit" && (
                      <ReceiptText className="h-5 w-5" />
                    )}
                    {type === "document" && <FileText className="h-5 w-5" />}
                    <span className="truncate">{cfg.labelSingular}</span>
                  </button>
                );
              }
            )}
          </div>

          {/* Common Fields */}
          <div className="space-y-3.5">
            <div className="min-w-0">
              <label
                htmlFor="input-title"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                כותרת *
              </label>
              <input
                id="input-title"
                type="text"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                placeholder={titlePlaceholder}
                className={FIELD_CLASS}
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="input-merchant"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                {itemType === "document"
                  ? "גורם מנפיק / חברה *"
                  : "חנות / מותג *"}
              </label>
              <input
                id="input-merchant"
                type="text"
                required
                value={merchantOrIssuer}
                onChange={(e) => {
                  setMerchantOrIssuer(e.target.value);
                  if (saveError) setSaveError(null);
                }}
                placeholder={
                  itemType === "document"
                    ? "למשל: הפניקס / ביטוח ישיר"
                    : "למשל: FOX, ZARA, BUYME"
                }
                className={FIELD_CLASS}
              />
            </div>

            {/* Balance-specific fields */}
            {(itemType === "gift_card" || itemType === "store_credit") && (
              <>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
                  <div className="min-w-0">
                    <label
                      htmlFor="input-amount"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      סכום ({CURRENCY_SYMBOLS[currency]}) *
                    </label>
                    <div className="flex gap-2">
                      <input
                        id="input-amount"
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        step="0.01"
                        required
                        value={amount}
                        onChange={(e) => {
                          setAmount(e.target.value);
                          if (saveError) setSaveError(null);
                        }}
                        placeholder="300"
                        className={`${FIELD_CLASS} flex-1`}
                      />
                      <div className="relative w-22 shrink-0">
                        <select
                          id="input-currency"
                          aria-label="מטבע"
                          value={currency}
                          onChange={(e) =>
                            setCurrency(e.target.value as CurrencyCode)
                          }
                          className={`${FIELD_CLASS} pl-7 pr-2.5 text-center font-medium`}
                        >
                          <option value="ILS">₪ ILS</option>
                          <option value="USD">$ USD</option>
                          <option value="EUR">€ EUR</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                      </div>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="input-expiry"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      תאריך תפוגה
                    </label>
                    <input
                      id="input-expiry"
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
                  <div className="min-w-0">
                    <label
                      htmlFor="input-code"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      קוד שובר / ברקוד
                    </label>
                    <input
                      id="input-code"
                      type="text"
                      dir="ltr"
                      value={cardCode}
                      onChange={(e) => setCardCode(e.target.value)}
                      placeholder="XXXX-XXXX-XXXX"
                      className={MONO_FIELD_CLASS}
                    />
                  </div>
                  {itemType === "gift_card" ? (
                    <div className="min-w-0">
                      <label
                        htmlFor="input-pin"
                        className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                      >
                        קוד PIN / CVV
                      </label>
                      <input
                        id="input-pin"
                        type="text"
                        dir="ltr"
                        value={pinCode}
                        onChange={(e) => setPinCode(e.target.value)}
                        placeholder="1234"
                        className={MONO_FIELD_CLASS}
                      />
                    </div>
                  ) : (
                    <div className="min-w-0">
                      <label
                        htmlFor="input-branch"
                        className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                      >
                        סניף
                      </label>
                      <input
                        id="input-branch"
                        type="text"
                        value={branch}
                        onChange={(e) => setBranch(e.target.value)}
                        placeholder="עזריאלי ת״א"
                        className={FIELD_CLASS}
                      />
                    </div>
                  )}
                </div>

                {itemType === "gift_card" ? (
                  <div className="min-w-0">
                    <label
                      htmlFor="input-redeem-url"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      קישור לאתר המימוש (אופציונלי)
                    </label>
                    <input
                      id="input-redeem-url"
                      type="url"
                      dir="ltr"
                      value={redeemUrl}
                      onChange={(e) => setRedeemUrl(e.target.value)}
                      placeholder="https://buyme.co.il"
                      className={MONO_FIELD_CLASS}
                    />
                  </div>
                ) : (
                  <div className="min-w-0">
                    <label
                      htmlFor="input-receipt-number"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      מספר קבלה / זיכוי
                    </label>
                    <input
                      id="input-receipt-number"
                      type="text"
                      dir="ltr"
                      value={receiptNumber}
                      onChange={(e) => setReceiptNumber(e.target.value)}
                      placeholder="IL-AZR-904821"
                      className={MONO_FIELD_CLASS}
                    />
                  </div>
                )}
              </>
            )}

            {/* Document-specific fields */}
            {itemType === "document" && (
              <>
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
                  <div className="min-w-0">
                    <label
                      htmlFor="input-doc-category"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      קטגוריה
                    </label>
                    <div className="relative">
                      <select
                        id="input-doc-category"
                        value={documentCategory}
                        onChange={(e) =>
                          setDocumentCategory(
                            e.target.value as DocumentCategory
                          )
                        }
                        className={`${FIELD_CLASS} pl-9`}
                      >
                        {DOCUMENT_CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                    </div>
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="input-doc-expiry"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      תוקף / חידוש
                    </label>
                    <input
                      id="input-doc-expiry"
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      className={FIELD_CLASS}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:items-end">
                  <div className="min-w-0">
                    <label
                      htmlFor="input-doc-owner"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      משויך ל-
                    </label>
                    <input
                      id="input-doc-owner"
                      type="text"
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="משפחתי / שם"
                      className={FIELD_CLASS}
                    />
                  </div>
                  <div className="min-w-0">
                    <label
                      htmlFor="input-doc-ref"
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      מספר פוליסה / אסמכתא
                    </label>
                    <input
                      id="input-doc-ref"
                      type="text"
                      dir="ltr"
                      value={referenceNumber}
                      onChange={(e) => setReferenceNumber(e.target.value)}
                      placeholder="POL-12345"
                      className={MONO_FIELD_CLASS}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="min-w-0">
              <label
                htmlFor="input-notes"
                className="mb-1.5 block text-xs font-semibold text-ink-secondary"
              >
                הערות
              </label>
              <textarea
                id="input-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="איפה מממשים, פרטים נוספים..."
                className="block w-full min-w-0 max-w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-base sm:text-sm text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none"
              />
            </div>
          </div>

          {saveError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          <button
            id="submit-add-item"
            type="submit"
            disabled={scanStatus === "scanning" || saving}
            className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-hover disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{saving ? "שומר בכספת..." : "שמור בכספת"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
