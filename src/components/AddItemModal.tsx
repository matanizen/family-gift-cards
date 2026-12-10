"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  FileText,
  Gift,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  ReceiptText,
  RotateCcw,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  DIRECT_SCAN_MAX_BYTES,
  deleteTempScanFileFromSupabase,
  uploadTempScanFileToSupabase,
  validateClientFiles,
} from "@/lib/direct-upload";
import { findPotentialDuplicate } from "@/lib/duplicate-check";
import { prepareImageForScan } from "@/lib/image-resize";
import type { ScannedVaultItem } from "@/lib/scan-schema";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import {
  CURRENCY_SYMBOLS,
  DEFAULT_TAG_SUGGESTIONS,
  DOCUMENT_CATEGORIES,
  MAX_CATEGORY_LENGTH,
  MAX_MONETARY_AMOUNT,
  MAX_TAGS_PER_ITEM,
  MAX_TAG_LENGTH,
  VAULT_TYPE_REGISTRY,
  appendBalanceHistory,
  formatMoney,
  inferMimeTypeFromName,
  isBalanceItem,
  isSafeHttpUrl,
  normalizeDocumentCategory,
  normalizeTags,
  type CurrencyCode,
  type DocumentCategory,
  type VaultAttachment,
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

interface QueuedAttachment {
  attachment: VaultAttachment;
  file: File;
}

export interface SaveVaultItemPayload {
  item: VaultItem;
  newFiles: File[];
  removedAttachmentIds: string[];
  isEdit: boolean;
}

interface AddItemModalProps {
  defaultType?: VaultItemType;
  editingItem?: VaultItem | null;
  createdByName?: string;
  householdId?: string;
  isLiveMode?: boolean;
  isE2eeMode?: boolean;
  existingItems?: VaultItem[];
  existingTags?: string[];
  existingDocumentCategories?: string[];
  onClose: () => void;
  onOpenExistingItem?: (itemId: string) => void;
  onOpenShortcutSetup?: () => void;
  onSave: (
    payload: SaveVaultItemPayload
  ) => Promise<{ error?: string } | void> | void;
}

const MAX_FILES_PER_SAVE = 6;
const CUSTOM_CATEGORY_SENTINEL = "__custom__";

const FIELD_CLASS =
  "block h-11 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/75 px-3.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm";

const MONO_FIELD_CLASS = `${FIELD_CLASS} font-mono text-left`;

function createLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function AddItemModal({
  defaultType = "gift_card",
  editingItem = null,
  createdByName = "מתן",
  householdId,
  isLiveMode = false,
  isE2eeMode = false,
  existingItems = [],
  existingTags = [],
  existingDocumentCategories = [],
  onClose,
  onOpenExistingItem,
  onOpenShortcutSetup,
  onSave,
}: AddItemModalProps) {
  const isEdit = Boolean(editingItem);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const preservedDemoUrlsRef = useRef<Set<string>>(new Set());
  const dirtyFieldsRef = useRef<Set<string>>(new Set());

  const initialBalance =
    editingItem && isBalanceItem(editingItem) ? editingItem.metadata : null;
  const initialDoc =
    editingItem && editingItem.itemType === "document"
      ? editingItem.metadata
      : null;

  const [itemType, setItemType] = useState<VaultItemType>(
    editingItem?.itemType ?? defaultType
  );
  const [title, setTitle] = useState(editingItem?.title ?? "");
  const [merchantOrIssuer, setMerchantOrIssuer] = useState(
    editingItem?.merchantOrIssuer ?? ""
  );
  const [expiresAt, setExpiresAt] = useState(editingItem?.expiresAt ?? "");
  const [notes, setNotes] = useState(editingItem?.notes ?? "");
  const [tags, setTags] = useState<string[]>(() =>
    normalizeTags(editingItem?.tags ?? [])
  );
  const [tagDraft, setTagDraft] = useState("");

  // Voucher / Store Credit fields
  const [amount, setAmount] = useState(
    initialBalance ? String(initialBalance.originalAmount) : ""
  );
  const [remainingBalance, setRemainingBalance] = useState(
    initialBalance ? String(initialBalance.remainingBalance) : ""
  );
  const [currency, setCurrency] = useState<CurrencyCode>(
    initialBalance?.currency ?? "ILS"
  );
  const [cardCode, setCardCode] = useState(initialBalance?.cardCode ?? "");
  const [pinCode, setPinCode] = useState(
    editingItem?.itemType === "gift_card"
      ? (editingItem.metadata.pinCode ?? "")
      : ""
  );
  const [redeemUrl, setRedeemUrl] = useState(
    editingItem?.itemType === "gift_card"
      ? (editingItem.metadata.redeemUrl ?? "")
      : ""
  );
  const [branch, setBranch] = useState(
    editingItem?.itemType === "store_credit"
      ? (editingItem.metadata.branch ?? "")
      : ""
  );
  const [receiptNumber, setReceiptNumber] = useState(
    editingItem?.itemType === "store_credit"
      ? (editingItem.metadata.receiptNumber ?? "")
      : ""
  );

  // Document fields (supports default + user-defined custom categories)
  const [documentCategory, setDocumentCategory] = useState<DocumentCategory>(
    initialDoc?.documentCategory ?? "ביטוח"
  );
  const [isCustomCategoryMode, setIsCustomCategoryMode] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState("");
  const [ownerName, setOwnerName] = useState(
    initialDoc?.ownerName ?? "משפחתי"
  );
  const [referenceNumber, setReferenceNumber] = useState(
    initialDoc?.referenceNumber ?? ""
  );

  // Multi-file attachments + Smart Scan state
  const [removedAttachmentIds, setRemovedAttachmentIds] = useState<string[]>(
    []
  );
  const [queuedAttachments, setQueuedAttachments] = useState<
    QueuedAttachment[]
  >([]);
  const [preparingFiles, setPreparingFiles] = useState(false);
  const [scanStatus, setScanStatus] = useState<
    "idle" | "scanning" | "success" | "error"
  >("idle");
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const existingAttachments = editingItem?.attachments ?? [];

  const categoryOptions = useMemo(() => {
    const merged: string[] = [];
    const seen = new Set<string>();
    const addUnique = (cat: string | undefined) => {
      if (!cat) return;
      const cleaned = normalizeDocumentCategory(cat);
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      merged.push(cleaned);
    };
    for (const cat of DOCUMENT_CATEGORIES) addUnique(cat);
    for (const cat of existingDocumentCategories) addUnique(cat);
    addUnique(documentCategory);
    return merged;
  }, [existingDocumentCategories, documentCategory]);

  const suggestedTags = useMemo(() => {
    const selectedKeys = new Set(tags.map((t) => t.toLowerCase()));
    const pool = normalizeTags([...existingTags, ...DEFAULT_TAG_SUGGESTIONS]);
    return pool.filter((t) => !selectedKeys.has(t.toLowerCase())).slice(0, 8);
  }, [existingTags, tags]);

  const handleAddTagsFromInput = (raw: string) => {
    const parts = raw.split(",");
    const next = normalizeTags([...tags, ...parts]);
    setTags(next);
    setTagDraft("");
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((prev) => prev.filter((t) => t !== tagToRemove));
  };

  useBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, saving]);

  useEffect(() => {
    const urls = blobUrlsRef.current;
    const preserved = preservedDemoUrlsRef.current;
    return () => {
      scanAbortRef.current?.abort();
      // Free all allocated blob: URLs (including up to 50 MB PDFs) except URLs handed to demo state
      for (const url of urls) {
        if (!preserved.has(url)) {
          URL.revokeObjectURL(url);
        }
      }
      urls.clear();
    };
  }, []);

  /**
   * Populates form fields from Gemini Smart Scan while strictly preserving any
   * field the user manually edited while the scan was in flight.
   */
  const applyScannedItem = (scanned: ScannedVaultItem) => {
    const dirty = dirtyFieldsRef.current;
    const targetType = dirty.has("itemType") ? itemType : scanned.itemType;

    if (!dirty.has("itemType")) {
      setItemType(scanned.itemType);
    }
    if (!dirty.has("title")) setTitle(scanned.title);
    if (!dirty.has("merchantOrIssuer")) {
      setMerchantOrIssuer(scanned.merchantOrIssuer);
    }
    if (!dirty.has("expiresAt")) setExpiresAt(scanned.expiresAt ?? "");
    if (!dirty.has("notes")) setNotes(scanned.notes ?? "");
    if (scanned.tags && scanned.tags.length > 0) {
      setTags((prev) => normalizeTags([...prev, ...scanned.tags]));
    }

    if (targetType === "gift_card" || targetType === "store_credit") {
      const amountStr = scanned.amount !== null ? String(scanned.amount) : "";
      if (!dirty.has("amount")) setAmount(amountStr);
      if (!dirty.has("currency")) setCurrency(scanned.currency);
      if (!dirty.has("cardCode")) setCardCode(scanned.cardCode ?? "");
      if (!dirty.has("pinCode")) setPinCode(scanned.pinCode ?? "");
      if (!dirty.has("redeemUrl")) setRedeemUrl(scanned.redeemUrl ?? "");
      if (!dirty.has("branch")) setBranch(scanned.branch ?? "");
      if (!dirty.has("receiptNumber")) {
        setReceiptNumber(scanned.receiptNumber ?? "");
      }
    } else {
      if (!dirty.has("documentCategory")) {
        const matchedCategory = normalizeDocumentCategory(
          scanned.documentCategory
        );
        setIsCustomCategoryMode(false);
        setCustomCategoryInput("");
        setDocumentCategory(matchedCategory);
      }
      if (!dirty.has("ownerName")) {
        setOwnerName(scanned.ownerName ?? "משפחתי");
      }
      if (!dirty.has("referenceNumber")) {
        setReferenceNumber(scanned.referenceNumber ?? "");
      }
    }
  };

  const runSmartScanForFile = async (scanFile: File, scanningPdf: boolean) => {
    // Large PDFs (> 3.8 MB) bypass Vercel's 4.5 MB limit by staging temporarily in Supabase Storage
    if (scanFile.size > DIRECT_SCAN_MAX_BYTES && !isLiveMode) {
      setScanStatus("success");
      setScanMessage(
        "הקובץ צורף ויישמר עם הפריט (סריקת AI לקבצים מעל 4MB זמינה במצב ענן מחובר)."
      );
      return;
    }

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setScanStatus("scanning");
    setScanMessage(
      scanningPdf
        ? "קורא ומנתח את מסמך ה-PDF עם AI למילוי אוטומטי..."
        : "מנתח את התמונה עם AI למילוי אוטומטי..."
    );

    try {
      let response: Response;

      if (scanFile.size > DIRECT_SCAN_MAX_BYTES) {
        const staged = await uploadTempScanFileToSupabase(scanFile, householdId);
        if (controller.signal.aborted) {
          if (staged.storagePath) {
            void deleteTempScanFileFromSupabase(staged.storagePath);
          }
          return;
        }
        if (staged.error || !staged.storagePath) {
          setScanStatus("error");
          setScanMessage(
            staged.error ||
              "לא הצלחנו להעלות את ה-PDF לסריקה. הקובץ צורף — ניתן למלא ידנית."
          );
          return;
        }

        response = await fetch("/api/scan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            storagePath: staged.storagePath,
            mimeType: scanningPdf
              ? "application/pdf"
              : inferMimeTypeFromName(scanFile.name, scanFile.type),
          }),
          signal: controller.signal,
        });
      } else {
        const body = new FormData();
        body.append("file", scanFile);

        response = await fetch("/api/scan", {
          method: "POST",
          body,
          signal: controller.signal,
        });
      }

      const payload = (await response.json().catch(() => ({}))) as {
        item?: ScannedVaultItem;
        error?: string;
      };

      if (!response.ok || !payload.item) {
        setScanStatus("error");
        setScanMessage(
          payload.error ||
            (scanningPdf
              ? "לא הצלחנו לקרוא את ה-PDF. הקובץ צורף — ניתן למלא את הפרטים ידנית."
              : "לא הצלחנו לקרוא את התמונה. הקובץ צורף — ניתן למלא את הפרטים ידנית.")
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
        "אירעה שגיאת תקשורת בזמן הסריקה. הקובץ צורף — ניתן למלא ידנית."
      );
    }
  };

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const selectedFiles = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selectedFiles.length === 0 || preparingFiles) return;

    const remainingSlots = MAX_FILES_PER_SAVE - queuedAttachments.length;
    if (remainingSlots <= 0) {
      setScanStatus("error");
      setScanMessage(`ניתן לצרף עד ${MAX_FILES_PER_SAVE} קבצים בפעולה אחת.`);
      return;
    }

    const filesToProcess = selectedFiles.slice(0, remainingSlots);
    const validationError = validateClientFiles(filesToProcess);
    if (validationError) {
      setScanStatus("error");
      setScanMessage(validationError);
      return;
    }

    // In Zero-Knowledge E2EE mode, NEVER silently upload plaintext files to Gemini AI;
    // require explicit user opt-in via the manual AI scan button below.
    const shouldAutoScanFirstFile =
      !isE2eeMode && !isEdit && !title.trim() && queuedAttachments.length === 0;

    setPreparingFiles(true);
    let newlyQueued: QueuedAttachment[] = [];
    let firstFileForScan: { file: File; isPdf: boolean } | null = null;
    let firstWasPdf = false;

    try {
      const preparedEntries = await Promise.all(
        filesToProcess.map(async (rawFile) => {
          const inferredMime = inferMimeTypeFromName(rawFile.name, rawFile.type);
          const isPdf = inferredMime === "application/pdf";
          if (isPdf) {
            const pdfUrl = URL.createObjectURL(rawFile);
            blobUrlsRef.current.add(pdfUrl);
            return {
              isPdf: true,
              queued: {
                file: rawFile,
                attachment: {
                  id: createLocalId("att-local"),
                  fileName: rawFile.name,
                  mimeType: "application/pdf",
                  fileSizeBytes: rawFile.size,
                  previewUrl: pdfUrl,
                },
              } as QueuedAttachment,
            };
          }

          const { file, previewUrl } = await prepareImageForScan(rawFile, {
            createPreview: true,
          });
          if (previewUrl) blobUrlsRef.current.add(previewUrl);
          return {
            isPdf: false,
            queued: {
              file,
              attachment: {
                id: createLocalId("att-local"),
                fileName: file.name,
                mimeType: inferMimeTypeFromName(file.name, file.type),
                fileSizeBytes: file.size,
                previewUrl,
              },
            } as QueuedAttachment,
          };
        })
      );

      newlyQueued = preparedEntries.map((entry) => entry.queued);
      if (preparedEntries.length > 0) {
        firstFileForScan = {
          file: preparedEntries[0].queued.file,
          isPdf: preparedEntries[0].isPdf,
        };
        firstWasPdf = preparedEntries[0].isPdf;
      }
    } finally {
      setPreparingFiles(false);
    }

    if (
      firstWasPdf &&
      !isEdit &&
      queuedAttachments.length === 0 &&
      !title.trim() &&
      !dirtyFieldsRef.current.has("itemType")
    ) {
      setItemType("document");
    }

    setQueuedAttachments((prev) => [...prev, ...newlyQueued]);

    if (!shouldAutoScanFirstFile || !firstFileForScan) {
      if (isE2eeMode && !isEdit) {
        setScanStatus("idle");
        setScanMessage(null);
        return;
      }
      setScanStatus("success");
      setScanMessage(
        newlyQueued.length === 1
          ? "הקובץ צורף ויישמר עם הפריט."
          : `${newlyQueued.length} קבצים צורפו ויישמרו עם הפריט.`
      );
      return;
    }

    await runSmartScanForFile(firstFileForScan.file, firstFileForScan.isPdf);
  };

  const handleRemoveQueued = (attId: string) => {
    setQueuedAttachments((prev) => {
      const target = prev.find((q) => q.attachment.id === attId);
      const url = target?.attachment.previewUrl;
      if (url?.startsWith("blob:")) {
        URL.revokeObjectURL(url);
        blobUrlsRef.current.delete(url);
      }
      const next = prev.filter((q) => q.attachment.id !== attId);
      if (next.length === 0) {
        setScanStatus("idle");
        setScanMessage(null);
      }
      return next;
    });
  };

  const toggleRemoveExisting = (attId: string) => {
    setRemovedAttachmentIds((prev) =>
      prev.includes(attId) ? prev.filter((id) => id !== attId) : [...prev, attId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || preparingFiles) return;

    if (!title.trim() || !merchantOrIssuer.trim()) {
      setSaveError("יש למלא כותרת ושם חנות / גורם מנפיק.");
      return;
    }

    if (
      itemType === "document" &&
      isCustomCategoryMode &&
      !customCategoryInput.trim()
    ) {
      setSaveError("יש להזין שם לקטגוריה החדשה או לבחור קטגוריה מהרשימה.");
      return;
    }

    const parsedOriginal = Number(amount);
    const parsedRemaining = isEdit ? Number(remainingBalance) : parsedOriginal;

    if (itemType === "gift_card" || itemType === "store_credit") {
      if (
        !amount.trim() ||
        !Number.isFinite(parsedOriginal) ||
        parsedOriginal <= 0 ||
        parsedOriginal > MAX_MONETARY_AMOUNT
      ) {
        setSaveError("יש להזין סכום מקורי חיובי תקין עבור שובר או זיכוי.");
        return;
      }
      if (
        isEdit &&
        (!remainingBalance.trim() ||
          !Number.isFinite(parsedRemaining) ||
          parsedRemaining < 0 ||
          parsedRemaining > MAX_MONETARY_AMOUNT)
      ) {
        setSaveError("יש להזין יתרה תקינה (0 ומעלה).");
        return;
      }
    }

    let normalizedRedeemUrl: string | undefined;
    if (itemType === "gift_card" && redeemUrl.trim()) {
      const trimmedUrl = redeemUrl.trim();
      const candidate = /^https?:\/\//i.test(trimmedUrl)
        ? trimmedUrl
        : `https://${trimmedUrl}`;
      if (!isSafeHttpUrl(candidate)) {
        setSaveError(
          "קישור המימוש אינו תקין. יש להזין כתובת אתר תקינה (למשל https://buyme.co.il)."
        );
        return;
      }
      normalizedRedeemUrl = candidate;
    }

    setSaving(true);
    setSaveError(null);

    const safeRemaining =
      itemType === "gift_card" || itemType === "store_credit"
        ? Number(Math.max(0, parsedRemaining).toFixed(2))
        : 0;
    const safeOriginal =
      itemType === "gift_card" || itemType === "store_credit"
        ? Number(Math.max(parsedOriginal, safeRemaining).toFixed(2))
        : 0;

    const resolvedDocumentCategory = isCustomCategoryMode
      ? normalizeDocumentCategory(customCategoryInput)
      : normalizeDocumentCategory(documentCategory);

    const finalTags = normalizeTags(
      tagDraft.trim() ? [...tags, ...tagDraft.split(",")] : tags
    );

    const keptExistingAttachments = existingAttachments.filter(
      (att) => !removedAttachmentIds.includes(att.id)
    );
    const mergedAttachments = [
      ...keptExistingAttachments,
      ...queuedAttachments.map((q) => q.attachment),
    ];

    const nextStatus =
      itemType === "document"
        ? (editingItem?.status ?? "active")
        : safeRemaining === 0
          ? "used"
          : "active";

    const base = {
      id: editingItem?.id ?? createLocalId("local"),
      title: title.trim(),
      merchantOrIssuer: merchantOrIssuer.trim(),
      status: nextStatus as VaultItem["status"],
      expiresAt: expiresAt || null,
      tags: finalTags,
      notes: notes.trim() || undefined,
      attachments: mergedAttachments,
      createdByName: editingItem?.createdByName ?? createdByName,
      createdAt: editingItem?.createdAt ?? new Date().toISOString(),
    };

    const existingHistory = initialBalance?.balanceHistory;
    const prevRemaining = initialBalance?.remainingBalance ?? safeRemaining;
    const existingPrevBalance =
      initialBalance?.previousBalance && initialBalance.previousBalance > 0
        ? initialBalance.previousBalance
        : undefined;
    const nextPreviousBalance =
      nextStatus === "used"
        ? prevRemaining > 0
          ? prevRemaining
          : existingPrevBalance
        : undefined;

    const nowIso = new Date().toISOString();
    const editBalanceChanged =
      isEdit &&
      (itemType === "gift_card" || itemType === "store_credit") &&
      Math.abs(safeRemaining - prevRemaining) > 0.001;
    const nextHistory = editBalanceChanged
      ? appendBalanceHistory(existingHistory, {
          id: createLocalId("bh-local"),
          timestamp: nowIso,
          type: "set",
          previousBalance: prevRemaining,
          newBalance: safeRemaining,
          delta: Number((safeRemaining - prevRemaining).toFixed(2)),
          note: "עדכון בעריכת הפריט",
          actorName: createdByName,
        })
      : existingHistory;
    const nextLastCheck = editBalanceChanged
      ? nowIso
      : initialBalance?.lastBalanceCheckAt;

    const draftItem: VaultItem =
      itemType === "gift_card"
        ? {
            ...base,
            itemType: "gift_card",
            metadata: {
              originalAmount: safeOriginal,
              remainingBalance: safeRemaining,
              previousBalance: nextPreviousBalance,
              currency,
              cardCode: cardCode.trim() || undefined,
              pinCode: pinCode.trim() || undefined,
              redeemUrl: normalizedRedeemUrl,
              lastBalanceCheckAt: nextLastCheck,
              balanceHistory: nextHistory,
            },
          }
        : itemType === "store_credit"
          ? {
              ...base,
              itemType: "store_credit",
              metadata: {
                originalAmount: safeOriginal,
                remainingBalance: safeRemaining,
                previousBalance: nextPreviousBalance,
                currency,
                cardCode: cardCode.trim() || undefined,
                branch: branch.trim() || undefined,
                receiptNumber: receiptNumber.trim() || undefined,
                lastBalanceCheckAt: nextLastCheck,
                balanceHistory: nextHistory,
              },
            }
          : {
              ...base,
              itemType: "document",
              metadata: {
                documentCategory: resolvedDocumentCategory,
                ownerName: ownerName.trim() || undefined,
                referenceNumber: referenceNumber.trim() || undefined,
              },
            };

    try {
      const result = await onSave({
        item: draftItem,
        newFiles: queuedAttachments.map((q) => q.file),
        removedAttachmentIds,
        isEdit,
      });
      if (result && result.error) {
        setSaveError(result.error);
        setSaving(false);
        return;
      }
      // In demo mode, keep saved attachment blob URLs alive so detail viewer can open them
      if (!isLiveMode) {
        for (const q of queuedAttachments) {
          if (q.attachment.previewUrl?.startsWith("blob:")) {
            preservedDemoUrlsRef.current.add(q.attachment.previewUrl);
          }
        }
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

  const typeCfg = VAULT_TYPE_REGISTRY[itemType];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black/45 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!saving) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-item-title"
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Pinned Header */}
        <div className="shrink-0">
          <div className="flex justify-center pt-2.5 sm:hidden">
            <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
          </div>

          <div className="flex items-center justify-between border-b border-hairline/80 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <h2
                id="add-item-title"
                className="text-lg font-bold tracking-tight text-ink"
              >
                {isEdit ? "עריכת פריט" : "הוספה לכספת"}
              </h2>
              {isEdit && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${typeCfg.accentClass}`}
                >
                  {typeCfg.labelSingular}
                </span>
              )}
            </div>
            <button
              id="close-add-modal"
              type="button"
              disabled={saving}
              onClick={onClose}
              aria-label="סגור"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary hover:bg-hairline disabled:opacity-50"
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
          {/* Multi-File Upload & Smart Scan Section */}
          <div className="min-w-0 space-y-2.5 rounded-[22px] border border-dashed border-brand/35 bg-brand-soft/55 p-3.5 backdrop-blur-sm">
            <input
              ref={fileInputRef}
              id="smart-scan-file-input"
              type="file"
              accept="image/*,application/pdf"
              multiple
              onChange={handleFilesSelected}
              className="hidden"
            />

            {queuedAttachments.length === 0 && existingAttachments.length === 0 ? (
              <button
                id="smart-scan-trigger"
                type="button"
                disabled={scanStatus === "scanning" || preparingFiles}
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center gap-3 text-right transition-opacity disabled:opacity-60"
              >
                <div className="liquid-brand-btn flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl">
                  {scanStatus === "scanning" || preparingFiles ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Camera className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-brand">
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
                  <span className="text-xs font-semibold text-brand">
                    קבצים מצורפים (
                    {existingAttachments.length -
                      removedAttachmentIds.length +
                      queuedAttachments.length}
                    )
                  </span>
                  {queuedAttachments.length < MAX_FILES_PER_SAVE && (
                    <button
                      id="add-more-files-button"
                      type="button"
                      disabled={scanStatus === "scanning" || preparingFiles || saving}
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-card/90 px-3 py-1 text-xs font-semibold text-brand hover:bg-brand-soft disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      הוסף קובץ
                    </button>
                  )}
                </div>

                {/* Existing attachments (Edit mode) */}
                {existingAttachments.map((att) => {
                  const markedForRemoval = removedAttachmentIds.includes(
                    att.id
                  );
                  return (
                    <div
                      key={att.id}
                      className={`flex items-center justify-between gap-2.5 rounded-2xl border border-hairline/80 bg-card/90 px-3 py-2 ${
                        markedForRemoval ? "opacity-55" : ""
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Paperclip className="h-4 w-4 shrink-0 text-brand" />
                        <div className="min-w-0">
                          <div
                            dir="ltr"
                            className={`truncate text-right font-mono text-xs font-medium text-ink ${
                              markedForRemoval ? "line-through" : ""
                            }`}
                          >
                            {att.fileName}
                          </div>
                          <div className="text-[11px] text-ink-muted">
                            <span dir="ltr">
                              {Math.max(
                                1,
                                Math.round(att.fileSizeBytes / 1024)
                              )}{" "}
                              KB
                            </span>
                            {markedForRemoval ? " · יוסר בשמירה" : " · שמור"}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => toggleRemoveExisting(att.id)}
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
                      className="flex items-center justify-between gap-2.5 rounded-2xl border border-brand/25 bg-card/90 px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {isPdf ? (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
                            <FileText className="h-4 w-4" />
                          </div>
                        ) : (
                          attachment.previewUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={attachment.previewUrl}
                              alt={attachment.fileName}
                              className="h-9 w-9 shrink-0 rounded-xl border border-hairline object-cover"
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
                          <div className="text-[11px] text-brand">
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
                        onClick={() => handleRemoveQueued(attachment.id)}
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
                  className="flex flex-col gap-2 rounded-2xl border border-brand/20 bg-card/90 px-3 py-2.5 text-xs text-ink-secondary sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-2">
                    <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
                    <span className="leading-relaxed">
                      מצב Zero-Knowledge: הקובץ לא נשלח ל-AI אוטומטית ויישמר
                      מוצפן בלבד.
                    </span>
                  </div>
                  <button
                    id="e2ee-manual-ai-scan-button"
                    type="button"
                    disabled={preparingFiles || saving}
                    onClick={() => {
                      const first = queuedAttachments[0];
                      if (!first) return;
                      void runSmartScanForFile(
                        first.file,
                        first.attachment.mimeType === "application/pdf"
                      );
                    }}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft px-3 py-1.5 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-50"
                  >
                    <Sparkles className="h-3 w-3" />
                    <span>סרוק עם AI (חד-פעמי)</span>
                  </button>
                </div>
              )}

            {scanStatus === "scanning" && (
              <div className="flex items-center gap-2 rounded-2xl bg-card/90 px-3 py-2 text-xs font-medium text-brand">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                <span>{scanMessage}</span>
              </div>
            )}

            {scanStatus === "success" && scanMessage && (
              <div className="flex items-start gap-2 rounded-2xl bg-success-soft px-3 py-2 text-xs font-medium text-success">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{scanMessage}</span>
              </div>
            )}

            {scanStatus === "error" && scanMessage && (
              <div className="flex items-start gap-2 rounded-2xl bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{scanMessage}</span>
              </div>
            )}
          </div>

          {/* Dynamic Item Type Picker (Create Mode only) with Gliding Liquid Glass Indicator */}
          {!isEdit && (
            <div className="rounded-[22px] bg-subtle/75 p-1.5">
              <div className="relative grid grid-cols-3">
                <span
                  aria-hidden="true"
                  className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-2xl"
                  style={{
                    transform: `translate3d(${
                      (itemType === "gift_card"
                        ? 0
                        : itemType === "store_credit"
                          ? 1
                          : 2) * -100
                    }%, 0, 0)`,
                  }}
                />
                {(
                  ["gift_card", "store_credit", "document"] as VaultItemType[]
                ).map((type) => {
                  const cfg = VAULT_TYPE_REGISTRY[type];
                  const active = itemType === type;
                  return (
                    <button
                      key={type}
                      id={`pick-type-${type}`}
                      type="button"
                      onClick={() => {
                        dirtyFieldsRef.current.add("itemType");
                        setItemType(type);
                        if (saveError) setSaveError(null);
                      }}
                      className={`relative z-10 flex min-w-0 flex-col items-center gap-1.5 rounded-2xl p-2.5 text-xs font-semibold transition-colors duration-200 ${
                        active
                          ? "text-brand"
                          : "text-ink-secondary hover:text-ink"
                      }`}
                    >
                      <span
                        className={`transition-transform duration-250 ${
                          active ? "scale-110" : "scale-100"
                        }`}
                      >
                        {type === "gift_card" && <Gift className="h-5 w-5" />}
                        {type === "store_credit" && (
                          <ReceiptText className="h-5 w-5" />
                        )}
                        {type === "document" && (
                          <FileText className="h-5 w-5" />
                        )}
                      </span>
                      <span className="truncate">{cfg.labelSingular}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
                maxLength={160}
                required
                value={title}
                onChange={(e) => {
                  dirtyFieldsRef.current.add("title");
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
                maxLength={120}
                required
                value={merchantOrIssuer}
                onChange={(e) => {
                  dirtyFieldsRef.current.add("merchantOrIssuer");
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
                      {isEdit
                        ? `סכום מקורי (${CURRENCY_SYMBOLS[currency]}) *`
                        : `סכום (${CURRENCY_SYMBOLS[currency]}) *`}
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
                          dirtyFieldsRef.current.add("amount");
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
                          onChange={(e) => {
                            dirtyFieldsRef.current.add("currency");
                            setCurrency(e.target.value as CurrencyCode);
                          }}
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

                  {isEdit ? (
                    <div className="min-w-0">
                      <label
                        htmlFor="input-remaining-balance"
                        className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                      >
                        יתרה נוכחית ({CURRENCY_SYMBOLS[currency]}) *
                      </label>
                      <input
                        id="input-remaining-balance"
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        required
                        value={remainingBalance}
                        onChange={(e) => {
                          setRemainingBalance(e.target.value);
                          if (saveError) setSaveError(null);
                        }}
                        className={FIELD_CLASS}
                      />
                    </div>
                  ) : (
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
                        onChange={(e) => {
                          dirtyFieldsRef.current.add("expiresAt");
                          setExpiresAt(e.target.value);
                        }}
                        className={FIELD_CLASS}
                      />
                    </div>
                  )}
                </div>

                {isEdit && (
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("expiresAt");
                        setExpiresAt(e.target.value);
                      }}
                      className={FIELD_CLASS}
                    />
                  </div>
                )}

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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("cardCode");
                        setCardCode(e.target.value);
                      }}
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
                        onChange={(e) => {
                          dirtyFieldsRef.current.add("pinCode");
                          setPinCode(e.target.value);
                        }}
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
                        onChange={(e) => {
                          dirtyFieldsRef.current.add("branch");
                          setBranch(e.target.value);
                        }}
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("redeemUrl");
                        setRedeemUrl(e.target.value);
                      }}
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("receiptNumber");
                        setReceiptNumber(e.target.value);
                      }}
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
                      htmlFor={
                        isCustomCategoryMode
                          ? "input-custom-doc-category"
                          : "input-doc-category"
                      }
                      className="mb-1.5 block text-xs font-semibold text-ink-secondary"
                    >
                      קטגוריה
                    </label>
                    {isCustomCategoryMode ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          id="input-custom-doc-category"
                          type="text"
                          maxLength={MAX_CATEGORY_LENGTH}
                          value={customCategoryInput}
                          onChange={(e) => {
                            dirtyFieldsRef.current.add("documentCategory");
                            setCustomCategoryInput(e.target.value);
                            if (saveError) setSaveError(null);
                          }}
                          placeholder="למשל: חינוך, מיסים..."
                          className={`${FIELD_CLASS} flex-1`}
                        />
                        <button
                          id="cancel-custom-category-button"
                          type="button"
                          aria-label="חזרה לרשימת הקטגוריות"
                          onClick={() => {
                            setIsCustomCategoryMode(false);
                            setCustomCategoryInput("");
                            if (saveError) setSaveError(null);
                          }}
                          className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-subtle text-ink-secondary hover:bg-hairline hover:text-ink"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <div className="relative">
                        <select
                          id="input-doc-category"
                          value={documentCategory}
                          onChange={(e) => {
                            dirtyFieldsRef.current.add("documentCategory");
                            if (e.target.value === CUSTOM_CATEGORY_SENTINEL) {
                              setIsCustomCategoryMode(true);
                              setCustomCategoryInput("");
                              return;
                            }
                            setDocumentCategory(e.target.value);
                          }}
                          className={`${FIELD_CLASS} pl-9`}
                        >
                          {categoryOptions.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                          <option value={CUSTOM_CATEGORY_SENTINEL}>
                            + קטגוריה חדשה...
                          </option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                      </div>
                    )}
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("expiresAt");
                        setExpiresAt(e.target.value);
                      }}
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("ownerName");
                        setOwnerName(e.target.value);
                      }}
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
                      onChange={(e) => {
                        dirtyFieldsRef.current.add("referenceNumber");
                        setReferenceNumber(e.target.value);
                      }}
                      placeholder="POL-12345"
                      className={MONO_FIELD_CLASS}
                    />
                  </div>
                </div>
              </>
            )}

            {/* Tag Chip Editor (All Item Types) */}
            <div id="tag-editor" className="min-w-0 space-y-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="input-tag-draft"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary"
                >
                  <Tag className="h-3.5 w-3.5 text-brand" />
                  <span>תגיות (אופציונלי)</span>
                </label>
                <span className="text-[11px] text-ink-muted tabular-nums">
                  {tags.length}/{MAX_TAGS_PER_ITEM}
                </span>
              </div>

              {tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full bg-brand-soft py-1 pr-2.5 pl-1.5 text-xs font-semibold text-brand"
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        aria-label={`הסר תגית ${tag}`}
                        onClick={() => handleRemoveTag(tag)}
                        className="flex h-4 w-4 items-center justify-center rounded-full hover:bg-brand hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {tags.length < MAX_TAGS_PER_ITEM && (
                <div className="flex gap-2">
                  <input
                    id="input-tag-draft"
                    type="text"
                    maxLength={MAX_TAG_LENGTH}
                    value={tagDraft}
                    onChange={(e) => setTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        e.stopPropagation();
                        if (tagDraft.trim()) {
                          handleAddTagsFromInput(tagDraft);
                        }
                      }
                    }}
                    placeholder="למשל: מתנה, ילדים, רכב"
                    className={`${FIELD_CLASS} flex-1`}
                  />
                  <button
                    id="add-tag-button"
                    type="button"
                    disabled={!tagDraft.trim()}
                    onClick={() => handleAddTagsFromInput(tagDraft)}
                    className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border border-brand/30 bg-brand-soft px-4 text-xs font-semibold text-brand transition-colors hover:bg-brand hover:text-white disabled:opacity-45"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>הוסף</span>
                  </button>
                </div>
              )}

              {tags.length < MAX_TAGS_PER_ITEM && suggestedTags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-[11px] text-ink-muted">בחירה מהירה:</span>
                  {suggestedTags.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => handleAddTagsFromInput(suggestion)}
                      className="rounded-full border border-hairline bg-card/75 px-3 py-1 text-xs font-medium text-ink-secondary transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand"
                    >
                      + {suggestion}
                    </button>
                  ))}
                </div>
              )}
            </div>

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
                maxLength={1000}
                value={notes}
                onChange={(e) => {
                  dirtyFieldsRef.current.add("notes");
                  setNotes(e.target.value);
                }}
                placeholder="איפה מממשים, פרטים נוספים..."
                className="block w-full min-w-0 max-w-full rounded-2xl border border-hairline bg-card/75 px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted transition-colors focus:border-brand focus:bg-card focus:outline-none sm:text-sm"
              />
            </div>
          </div>

          {/* Live Duplicate Voucher / Document Guard (Non-Blocking) */}
          {(() => {
            const dup = findPotentialDuplicate(
              {
                cardCode: itemType !== "document" ? cardCode : null,
                receiptNumber:
                  itemType === "store_credit" ? receiptNumber : null,
                referenceNumber:
                  itemType === "document" ? referenceNumber : null,
                merchantOrIssuer,
              },
              existingItems,
              editingItem?.id ?? null
            );
            if (!dup) return null;
            return (
              <div
                id="duplicate-warning-banner"
                role="status"
                className="flex flex-col gap-2.5 rounded-2xl border border-warning/35 bg-warning-soft px-3.5 py-3 text-xs text-warning sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold">
                      שים לב — כבר קיים פריט עם {dup.reason} בכספת
                    </div>
                    <div className="mt-0.5 truncate text-[11px] opacity-90">
                      {dup.item.title} · {dup.item.merchantOrIssuer}
                      {isBalanceItem(dup.item)
                        ? ` · יתרה ${formatMoney(
                            dup.item.metadata.remainingBalance,
                            dup.item.metadata.currency
                          )}`
                        : ""}
                      {dup.item.status === "used" ? " (נוצל)" : ""}
                    </div>
                  </div>
                </div>
                {onOpenExistingItem && (
                  <button
                    id="open-duplicate-item-button"
                    type="button"
                    onClick={() => onOpenExistingItem(dup.item.id)}
                    className="shrink-0 self-start rounded-full bg-warning px-3.5 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 sm:self-center"
                  >
                    פתח פריט קיים
                  </button>
                )}
              </div>
            );
          })()}

          {saveError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-2xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{saveError}</span>
            </div>
          )}

          <button
            id="submit-add-item"
            type="submit"
            disabled={scanStatus === "scanning" || preparingFiles || saving}
            className="liquid-brand-btn flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {saving
                ? isEdit
                  ? "שומר שינויים..."
                  : "שומר בכספת..."
                : isEdit
                  ? "שמור שינויים"
                  : "שמור בכספת"}
            </span>
          </button>

          {!isEdit && onOpenShortcutSetup && (
            <button
              id="open-ios-shortcut-guide"
              type="button"
              onClick={onOpenShortcutSetup}
              className="flex w-full items-center justify-center gap-1.5 py-1 text-xs font-medium text-ink-muted transition-colors hover:text-brand"
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" />
              <span>
                רוצה לשלוח שוברים ישירות מוואטסאפ או SMS? הגדר קיצור דרך לאייפון
              </span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
