"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  FileText,
  Gift,
  Loader2,
  ReceiptText,
  Smartphone,
  X,
} from "lucide-react";
import { BalanceItemFields } from "@/components/forms/BalanceItemFields";
import { DocumentItemFields } from "@/components/forms/DocumentItemFields";
import {
  SmartScanAttachmentPicker,
  type QueuedAttachment,
} from "@/components/forms/SmartScanAttachmentPicker";
import { TagEditor } from "@/components/forms/TagEditor";
import { GLASS_INPUT_CLASS } from "@/components/ui";
import { Drawer, SheetShell } from "@/components/ui/ModalShell";
import {
  DIRECT_SCAN_MAX_BYTES,
  deleteTempScanFileFromSupabase,
  uploadTempScanFileToSupabase,
  validateClientFiles,
} from "@/lib/direct-upload";
import { findPotentialDuplicate } from "@/lib/duplicate-check";
import { prepareImageForScan } from "@/lib/image-resize";
import type { ScannedVaultItem } from "@/lib/scan-schema";
import {
  DEFAULT_TAG_SUGGESTIONS,
  DOCUMENT_CATEGORIES,
  MAX_MONETARY_AMOUNT,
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
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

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
const FIELD_CLASS = GLASS_INPUT_CLASS;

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

  // Unguarded animated close, filled by SheetShell (save success path,
  // where canClose is still false because `saving` has not cleared yet).
  const forceCloseRef = useRef<(() => void) | null>(null);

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
      if (forceCloseRef.current) {
        forceCloseRef.current();
      } else {
        onClose();
      }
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
    <SheetShell
      ariaLabelledBy="add-item-title"
      onClose={onClose}
      canClose={!saving}
      forceCloseRef={forceCloseRef}
      popupClassName="liquid-sheet pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-sheet sm:rounded-sheet"
    >
      {({ requestClose }) => (
        <>
        {/* Pinned Header (drag zone) */}
        <div className="shrink-0 touch-none select-none">
          <div className="flex justify-center pt-2.5 sm:hidden">
            <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
          </div>

          <div className="flex items-center justify-between border-b border-hairline/80 px-5 py-4">
            <div className="flex items-center gap-2.5">
              <Drawer.Title
                id="add-item-title"
                className="text-lg font-bold tracking-tight text-ink"
              >
                {isEdit ? "עריכת פריט" : "הוספה לכספת"}
              </Drawer.Title>
              {isEdit && (
                <span
                  className={`rounded-full px-2.5 py-0.5 text-caption font-semibold ${typeCfg.accentClass}`}
                >
                  {typeCfg.labelSingular}
                </span>
              )}
            </div>
            <button
              id="close-add-modal"
              type="button"
              disabled={saving}
              onClick={requestClose}
              aria-label="סגור"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary hover:bg-hairline disabled:opacity-50"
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
          <SmartScanAttachmentPicker
            fileInputRef={fileInputRef}
            isEdit={isEdit}
            isE2eeMode={isE2eeMode}
            saving={saving}
            preparingFiles={preparingFiles}
            maxFilesPerSave={MAX_FILES_PER_SAVE}
            existingAttachments={existingAttachments}
            removedAttachmentIds={removedAttachmentIds}
            queuedAttachments={queuedAttachments}
            scanStatus={scanStatus}
            scanMessage={scanMessage}
            onFilesSelected={handleFilesSelected}
            onToggleRemoveExisting={toggleRemoveExisting}
            onRemoveQueued={handleRemoveQueued}
            onTriggerManualE2eeScan={(file, isPdf) => {
              void runSmartScanForFile(file, isPdf);
            }}
          />

          {/* Dynamic Item Type Picker (Create Mode only) with Gliding Liquid Glass Indicator */}
          {!isEdit && (
            <div className="rounded-card bg-subtle/75 p-1.5">
              <div className="relative grid grid-cols-3">
                <span
                  aria-hidden="true"
                  className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-control"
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
                      aria-pressed={active}
                      onClick={() => {
                        dirtyFieldsRef.current.add("itemType");
                        setItemType(type);
                        if (saveError) setSaveError(null);
                      }}
                      className={`relative z-10 flex min-w-0 flex-col items-center gap-1.5 rounded-control p-2.5 text-xs font-semibold transition-colors duration-fast ease-house duration-base ease-house ${
                        active
                          ? "text-brand-text"
                          : "text-ink-secondary hover:text-ink"
                      }`}
                    >
                      <span
                        className={`transition-transform duration-fast ease-house duration-base ease-house ${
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

            {(itemType === "gift_card" || itemType === "store_credit") && (
              <BalanceItemFields
                itemType={itemType}
                isEdit={isEdit}
                amount={amount}
                remainingBalance={remainingBalance}
                currency={currency}
                expiresAt={expiresAt}
                cardCode={cardCode}
                pinCode={pinCode}
                redeemUrl={redeemUrl}
                branch={branch}
                receiptNumber={receiptNumber}
                onMarkDirty={(field) => dirtyFieldsRef.current.add(field)}
                onClearError={() => {
                  if (saveError) setSaveError(null);
                }}
                onAmountChange={setAmount}
                onRemainingBalanceChange={setRemainingBalance}
                onCurrencyChange={setCurrency}
                onExpiresAtChange={setExpiresAt}
                onCardCodeChange={setCardCode}
                onPinCodeChange={setPinCode}
                onRedeemUrlChange={setRedeemUrl}
                onBranchChange={setBranch}
                onReceiptNumberChange={setReceiptNumber}
              />
            )}

            {itemType === "document" && (
              <DocumentItemFields
                documentCategory={documentCategory}
                categoryOptions={categoryOptions}
                isCustomCategoryMode={isCustomCategoryMode}
                customCategoryInput={customCategoryInput}
                expiresAt={expiresAt}
                ownerName={ownerName}
                referenceNumber={referenceNumber}
                onMarkDirty={(field) => dirtyFieldsRef.current.add(field)}
                onClearError={() => {
                  if (saveError) setSaveError(null);
                }}
                onDocumentCategoryChange={setDocumentCategory}
                onCustomCategoryModeChange={setIsCustomCategoryMode}
                onCustomCategoryInputChange={setCustomCategoryInput}
                onExpiresAtChange={setExpiresAt}
                onOwnerNameChange={setOwnerName}
                onReferenceNumberChange={setReferenceNumber}
              />
            )}

            <TagEditor
              tags={tags}
              tagDraft={tagDraft}
              suggestedTags={suggestedTags}
              onTagDraftChange={setTagDraft}
              onAddTags={handleAddTagsFromInput}
              onRemoveTag={handleRemoveTag}
            />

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
                className="block w-full min-w-0 max-w-full rounded-control border border-hairline bg-card/80 px-3.5 py-2.5 text-base text-ink placeholder:text-ink-muted transition-colors duration-fast ease-house focus:border-brand focus:bg-card sm:text-sm"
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
                className="flex flex-col gap-2.5 rounded-control border border-warning/35 bg-warning-soft px-3.5 py-3 text-xs text-warning sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold">
                      שים לב — כבר קיים פריט עם {dup.reason} בכספת
                    </div>
                    <div className="mt-0.5 truncate text-caption opacity-90">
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
                    className="shrink-0 self-start rounded-full bg-warning-solid px-3.5 py-1.5 text-caption font-semibold text-white transition-opacity duration-fast ease-house hover:opacity-90 sm:self-center"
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
              className="flex items-start gap-2 rounded-control bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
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
              className="flex w-full items-center justify-center gap-1.5 py-1 text-xs font-medium text-ink-muted transition-colors duration-fast ease-house hover:text-brand-text"
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" />
              <span>
                רוצה לשלוח שוברים ישירות מוואטסאפ או SMS? הגדר קיצור דרך לאייפון
              </span>
            </button>
          )}
        </form>
        </>
      )}
    </SheetShell>
  );
}
