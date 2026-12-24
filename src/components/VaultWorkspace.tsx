"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileText, Gift, Home, Loader2, WifiOff } from "lucide-react";
import {
  createVaultItemAction,
  deductBalanceAction,
  deleteAttachmentAction,
  deleteVaultItemAction,
  registerAttachmentsAction,
  setBalanceAction,
  toggleUsedAction,
  updateVaultItemAction,
} from "@/app/actions/vault";
import {
  exportAllVaultItemsAction,
  fetchSingleVaultItemAction,
  loadMoreVaultItemsAction,
  searchFullVaultAction,
} from "@/app/actions/vault-pagination";
import {
  createE2eeVaultItemAction,
  updateE2eeVaultItemAction,
} from "@/app/actions/e2ee";
import type { SaveVaultItemPayload } from "@/components/AddItemModal";
import { VaultItemCard } from "@/components/VaultItemCard";
import { VaultBottomDock } from "@/components/vault/VaultBottomDock";
import {
  VaultDesktopSidebar,
  type VaultNavItem,
} from "@/components/vault/VaultDesktopSidebar";
import { VaultEmptyState } from "@/components/vault/VaultEmptyState";
import { VaultFilterBar } from "@/components/vault/VaultFilterBar";
import { VaultHeader } from "@/components/vault/VaultHeader";
import { VaultHeroCard } from "@/components/vault/VaultHeroCard";
import { useE2eeSession } from "@/hooks/useE2eeSession";
import { useOfflineVault } from "@/hooks/useOfflineVault";
import {
  useVaultFilters,
  type VaultNavTab,
  type VaultVoucherFilter,
} from "@/hooks/useVaultFilters";
import { useVaultRealtime } from "@/hooks/useVaultRealtime";
import type {
  FamilyMember,
  HouseholdE2eeMetadata,
  HouseholdSummary,
} from "@/lib/auth";
import {
  decryptVaultItemPayload,
  encryptVaultItemPayload,
} from "@/lib/crypto/e2ee-client";
import { clearHouseholdVaultKey } from "@/lib/crypto/e2ee-keystore";
import {
  uploadFilesDirectToSupabase,
  validateClientFiles,
} from "@/lib/direct-upload";
import {
  clearOfflineVaultCache,
  formatSyncClockTime,
  useOnlineStatus,
} from "@/lib/offline-cache";
import {
  DEFAULT_VAULT_PAGE_SIZE,
  INITIAL_VISIBLE_WINDOW_SIZE,
  VISIBLE_WINDOW_INCREMENT,
  applyRealtimeVaultPatch,
  mergePaginatedVaultItems,
  type VaultAggregatesSnapshot,
} from "@/lib/vault-pagination";
import type { VaultSortOption } from "@/lib/vault-sort";
import {
  appendBalanceHistory,
  getLocalTodayIso,
  inferMimeTypeFromName,
  isBalanceItem,
  type BalanceVaultItem,
  type DocumentCategory,
  type VaultAttachment,
  type VaultItem,
  type VaultItemType,
} from "@/types/vault";

function ModalLoadingBackdrop() {
  return (
    <div
      aria-busy="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xs"
    >
      <div className="h-9 w-9 animate-spin rounded-full border-3 border-white/30 border-t-white" />
    </div>
  );
}

async function retryDynamicImport<T>(loader: () => Promise<T>): Promise<T> {
  try {
    return await loader();
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 250));
    return loader();
  }
}

const loadItemDetailSheet = () =>
  retryDynamicImport(() =>
    import("@/components/ItemDetailSheet").then((m) => m.ItemDetailSheet)
  );

const loadCashierCodeModal = () =>
  retryDynamicImport(() =>
    import("@/components/CashierCodeModal").then((m) => m.CashierCodeModal)
  );

const loadExpiryRemindersModal = () =>
  retryDynamicImport(() =>
    import("@/components/ExpiryRemindersModal").then(
      (m) => m.ExpiryRemindersModal
    )
  );

const loadVaultSettingsModal = () =>
  retryDynamicImport(() =>
    import("@/components/VaultSettingsModal").then((m) => m.VaultSettingsModal)
  );

// Lazy-load heavy modals on demand so initial mobile PWA load stays ultra-fast
const AddItemModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/AddItemModal").then((m) => m.AddItemModal)
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const ItemDetailSheet = dynamic(loadItemDetailSheet, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const CashierCodeModal = dynamic(loadCashierCodeModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const ExpiryRemindersModal = dynamic(loadExpiryRemindersModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const FamilyMembersModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/FamilyMembersModal").then(
        (m) => m.FamilyMembersModal
      )
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const IosShortcutModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/IosShortcutModal").then((m) => m.IosShortcutModal)
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);
const VaultSettingsModal = dynamic(loadVaultSettingsModal, {
  ssr: false,
  loading: ModalLoadingBackdrop,
});
const VaultLockScreen = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/VaultLockScreen").then((m) => m.VaultLockScreen)
    ),
  { ssr: false }
);
const E2eeUpgradeWizardModal = dynamic(
  () =>
    retryDynamicImport(() =>
      import("@/components/E2eeUpgradeWizardModal").then(
        (m) => m.E2eeUpgradeWizardModal
      )
    ),
  { ssr: false, loading: ModalLoadingBackdrop }
);

function createLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function revokeDemoBlobUrls(attachments: VaultAttachment[]) {
  for (const att of attachments) {
    if (att.previewUrl?.startsWith("blob:")) {
      URL.revokeObjectURL(att.previewUrl);
    }
  }
}

type NavTab = VaultNavTab;
type VoucherFilter = VaultVoucherFilter;

interface VaultWorkspaceProps {
  initialItems: VaultItem[];
  initialTotalCount?: number;
  initialAggregates?: VaultAggregatesSnapshot | null;
  isLiveMode?: boolean;
  currentMember?: FamilyMember | null;
  households?: HouseholdSummary[];
  e2eeMetadata?: HouseholdE2eeMetadata | null;
  initialFamilyMembers?: FamilyMember[];
}

/**
 * Subscribe to document visibility changes so `todayIso` refreshes if an iOS
 * standalone PWA stays suspended in memory past midnight.
 */
function subscribeToday(onStoreChange: () => void) {
  const handleVisibility = () => {
    if (document.visibilityState === "visible") onStoreChange();
  };
  document.addEventListener("visibilitychange", handleVisibility);
  return () => {
    document.removeEventListener("visibilitychange", handleVisibility);
  };
}

const getServerTodaySnapshot = () => null;

export function VaultWorkspace({
  initialItems,
  initialTotalCount,
  initialAggregates = null,
  isLiveMode = false,
  currentMember = null,
  households = [],
  e2eeMetadata = null,
  initialFamilyMembers = [],
}: VaultWorkspaceProps) {
  const router = useRouter();
  const isOnline = useOnlineStatus();
  const isOffline = !isOnline;
  const ownerKey =
    isLiveMode && currentMember?.email
      ? `live:${currentMember.householdId}:${currentMember.email}`
      : "demo";

  const [isE2eeUpgradeOpen, setIsE2eeUpgradeOpen] = useState(false);
  const [items, setItems] = useState<VaultItem[]>(initialItems);
  const [totalCount, setTotalCount] = useState<number>(
    initialTotalCount ?? initialItems.length
  );
  const [serverAggregates, setServerAggregates] =
    useState<VaultAggregatesSnapshot | null>(initialAggregates);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingAll, setLoadingAll] = useState(false);
  const [visibleWindowLimit, setVisibleWindowLimit] = useState(
    INITIAL_VISIBLE_WINDOW_SIZE
  );
  const [serverSearchResults, setServerSearchResults] = useState<
    VaultItem[] | null
  >(null);
  const [searchingServer, setSearchingServer] = useState(false);
  const [prevInitialItems, setPrevInitialItems] =
    useState<VaultItem[]>(initialItems);
  const offlineHydratedRef = useRef(false);
  const lastLocalMutationAtRef = useRef<number>(0);

  const markLocalMutation = useCallback(() => {
    lastLocalMutationAtRef.current = new Date().getTime();
  }, []);

  const {
    isE2eeMode,
    e2eeVaultKey,
    e2eeRsaPrivateKey,
    e2eeCheckingKeystore,
    unlockWithKey,
    lockCurrentDevice,
  } = useE2eeSession({
    isLiveMode,
    isOffline,
    currentMember,
    e2eeMetadata,
    initialItems,
    offlineHydratedRef,
    markLocalMutation,
    setItems,
  });

  if (prevInitialItems !== initialItems) {
    setPrevInitialItems(initialItems);
    if (!isE2eeMode && !isOffline) {
      setItems(initialItems);
      setTotalCount(initialTotalCount ?? initialItems.length);
      setServerAggregates(initialAggregates);
    }
  }

  const effectiveTotalCount = Math.max(totalCount, items.length);
  const isTruncated = isLiveMode && items.length < effectiveTotalCount;

  const [familyMembers, setFamilyMembers] =
    useState<FamilyMember[]>(initialFamilyMembers);

  const prevInitialMembersRef = useRef(initialFamilyMembers);
  useEffect(() => {
    if (prevInitialMembersRef.current !== initialFamilyMembers) {
      prevInitialMembersRef.current = initialFamilyMembers;
      setFamilyMembers(initialFamilyMembers);
    }
  }, [initialFamilyMembers]);

  const { lastSyncedAt, offlineReady } = useOfflineVault({
    isOnline,
    isOffline,
    isLiveMode,
    isE2eeMode,
    e2eeVaultKey,
    ownerKey,
    items,
    offlineHydratedRef,
    preloadChunks: () => [
      loadCashierCodeModal(),
      loadItemDetailSheet(),
      loadVaultSettingsModal(),
      loadExpiryRemindersModal(),
    ],
    onReconnectRefresh: () => router.refresh(),
    setItems,
  });

  // React 19 + Next.js 16 pattern: return null during static prerender, then
  // seamlessly read the user's real local calendar date on the client.
  const todayIso = useSyncExternalStore(
    subscribeToday,
    getLocalTodayIso,
    getServerTodaySnapshot
  );

  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [tabTransitionDir, setTabTransitionDir] = useState<
    "forward" | "backward" | "none"
  >("none");
  const [searchQuery, setSearchQuery] = useState("");
  const [voucherFilter, setVoucherFilter] = useState<VoucherFilter>("all");
  const [docCategoryFilter, setDocCategoryFilter] = useState<
    DocumentCategory | "הכל"
  >("הכל");
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<VaultSortOption>("newest");

  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [cashierItemId, setCashierItemId] = useState<string | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<VaultItem | null>(null);
  const [isExpiryOpen, setIsExpiryOpen] = useState(false);
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isShortcutOpen, setIsShortcutOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const isFormOpenRef = useRef<boolean>(false);

  useEffect(() => {
    isFormOpenRef.current = isAddOpen || Boolean(editingItem);
  }, [isAddOpen, editingItem]);

  const showToast = useCallback((message: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const activeHouseholdId = currentMember?.householdId;

  const decryptItemsIfNeeded = useCallback(
    async (rawItems: VaultItem[]): Promise<VaultItem[]> => {
      if (!isE2eeMode || !e2eeVaultKey || !activeHouseholdId) {
        return rawItems;
      }
      return Promise.all(
        rawItems.map(async (item) => {
          if (!item.isE2ee || !item.e2eePayload || item.e2eeSealedKey) {
            return item;
          }
          try {
            const decrypted = await decryptVaultItemPayload(
              item.e2eePayload,
              e2eeVaultKey,
              activeHouseholdId
            );
            return {
              ...item,
              title: decrypted.title,
              merchantOrIssuer: decrypted.merchantOrIssuer,
              notes: decrypted.notes,
              tags: decrypted.tags,
              metadata: decrypted.metadata,
              e2eePayload: undefined,
            } as VaultItem;
          } catch {
            return item;
          }
        })
      );
    },
    [isE2eeMode, e2eeVaultKey, activeHouseholdId]
  );

  const handleRealtimeDeleted = useCallback((deletedId: string) => {
    setItems((prev) => {
      const patched = applyRealtimeVaultPatch(prev, {
        eventType: "DELETE",
        itemId: deletedId,
      });
      if (patched.countDelta !== 0) {
        setTotalCount((c) => Math.max(0, c + patched.countDelta));
      }
      return patched.items;
    });
  }, []);

  const handleRealtimeUpserted = useCallback(
    async (itemId: string) => {
      if (!activeHouseholdId) return;
      const res = await fetchSingleVaultItemAction({
        itemId,
        expectedHouseholdId: activeHouseholdId,
      });
      if (res.aggregates) {
        setServerAggregates(res.aggregates);
        setTotalCount(res.aggregates.totalCount);
      }
      if (!res.item) return;
      const [readyItem] = await decryptItemsIfNeeded([res.item]);
      if (!readyItem) return;
      setItems((prev) => {
        const patched = applyRealtimeVaultPatch(prev, {
          eventType: "UPDATE",
          item: readyItem,
        });
        if (patched.countDelta !== 0) {
          setTotalCount((c) => Math.max(patched.items.length, c + patched.countDelta));
        }
        return patched.items;
      });
    },
    [activeHouseholdId, decryptItemsIfNeeded]
  );

  const { isRefreshing, handleManualRefresh } = useVaultRealtime({
    isLiveMode,
    isOnline,
    isOffline,
    activeHouseholdId,
    isFormOpenRef,
    lastLocalMutationAtRef,
    onRefresh: () => router.refresh(),
    onItemDeleted: handleRealtimeDeleted,
    onItemUpserted: handleRealtimeUpserted,
    showToast,
  });

  // Server-side full-vault search when a large standard-mode vault is truncated
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isTruncated || isE2eeMode || !activeHouseholdId || !isOnline || trimmed.length < 2) {
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearchingServer(true);
      void searchFullVaultAction({
        query: trimmed,
        expectedHouseholdId: activeHouseholdId,
      })
        .then((res) => {
          if (cancelled) return;
          if (res.items) {
            setServerSearchResults(res.items);
          }
        })
        .finally(() => {
          if (!cancelled) setSearchingServer(false);
        });
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, isTruncated, isE2eeMode, activeHouseholdId, isOnline]);

  const handleLoadMoreItems = useCallback(async () => {
    if (!isLiveMode || !activeHouseholdId || loadingMore || loadingAll) return;
    if (isOffline) {
      showToast("טעינת פריטים נוספים זמינה רק עם חיבור לאינטרנט");
      return;
    }
    setLoadingMore(true);
    try {
      const res = await loadMoreVaultItemsAction({
        offset: items.length,
        limit: DEFAULT_VAULT_PAGE_SIZE,
        expectedHouseholdId: activeHouseholdId,
      });
      if (res.error || !res.items) {
        showToast(res.error ?? "טעינת פריטים נוספים נכשלה.");
        return;
      }
      const ready = await decryptItemsIfNeeded(res.items);
      setItems((prev) => mergePaginatedVaultItems(prev, ready));
      if (typeof res.totalCount === "number") {
        setTotalCount(res.totalCount);
      }
    } catch {
      showToast("שגיאת תקשורת בטעינת פריטים נוספים.");
    } finally {
      setLoadingMore(false);
    }
  }, [
    isLiveMode,
    activeHouseholdId,
    loadingMore,
    loadingAll,
    isOffline,
    items.length,
    decryptItemsIfNeeded,
    showToast,
  ]);

  const handleLoadAllItems = useCallback(async () => {
    if (!isLiveMode || !activeHouseholdId || loadingAll || loadingMore) return;
    if (isOffline) {
      showToast("טעינת כל הפריטים זמינה רק עם חיבור לאינטרנט");
      return;
    }
    setLoadingAll(true);
    try {
      const res = await exportAllVaultItemsAction({
        expectedHouseholdId: activeHouseholdId,
      });
      if (res.error || !res.items) {
        showToast(res.error ?? "טעינת כל הפריטים נכשלה.");
        return;
      }
      const ready = await decryptItemsIfNeeded(res.items);
      setItems(ready);
      setTotalCount(ready.length);
      showToast(`נטענו כל ${ready.length} הפריטים בכספת`);
    } catch {
      showToast("שגיאת תקשורת בטעינת כל הפריטים.");
    } finally {
      setLoadingAll(false);
    }
  }, [
    isLiveMode,
    activeHouseholdId,
    loadingAll,
    loadingMore,
    isOffline,
    decryptItemsIfNeeded,
    showToast,
  ]);

  const handleResolveAllItemsForExport = useCallback(async () => {
    if (!isLiveMode || !activeHouseholdId) return items;
    if (isOffline) return items;
    const res = await exportAllVaultItemsAction({
      expectedHouseholdId: activeHouseholdId,
    });
    if (res.error || !res.items) {
      return null;
    }
    return decryptItemsIfNeeded(res.items);
  }, [isLiveMode, activeHouseholdId, isOffline, items, decryptItemsIfNeeded]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const effectiveSearchItems = useMemo(() => {
    const trimmed = searchQuery.trim();
    if (
      isTruncated &&
      !isE2eeMode &&
      trimmed.length >= 2 &&
      serverSearchResults !== null
    ) {
      return mergePaginatedVaultItems(items, serverSearchResults);
    }
    return items;
  }, [items, searchQuery, isTruncated, isE2eeMode, serverSearchResults]);

  const selectedItem = useMemo(
    () => effectiveSearchItems.find((item) => item.id === selectedItemId) ?? null,
    [effectiveSearchItems, selectedItemId]
  );

  const cashierItem = useMemo(() => {
    if (!cashierItemId) return null;
    const found = effectiveSearchItems.find((item) => item.id === cashierItemId);
    if (!found || !isBalanceItem(found) || !found.metadata.cardCode) return null;
    return found;
  }, [effectiveSearchItems, cashierItemId]);

  const {
    allDocumentCategories,
    allTags,
    summary,
    effectiveDocCategoryFilter,
    tabScopedTags,
    effectiveSortBy,
    visibleItems,
  } = useVaultFilters({
    items: effectiveSearchItems,
    todayIso,
    activeTab,
    voucherFilter,
    docCategoryFilter,
    activeTagFilter,
    searchQuery,
    sortBy,
    serverAggregates,
    isTruncated,
  });

  const displayedVisibleItems = useMemo(
    () => visibleItems.slice(0, visibleWindowLimit),
    [visibleItems, visibleWindowLimit]
  );
  const hasMoreVisibleWindow = visibleItems.length > displayedVisibleItems.length;

  const handleCopyCode = useCallback(
    async (id: string, value: string) => {
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value);
          copied = true;
        }
      } catch {
        // Fallback below
      }

      if (!copied && typeof document !== "undefined") {
        try {
          const textarea = document.createElement("textarea");
          textarea.value = value;
          textarea.setAttribute("readonly", "");
          textarea.style.position = "fixed";
          textarea.style.opacity = "0";
          document.body.appendChild(textarea);
          textarea.select();
          copied = document.execCommand("copy");
          document.body.removeChild(textarea);
        } catch {
          copied = false;
        }
      }

      if (copied) {
        if (copyTimerRef.current !== null) {
          window.clearTimeout(copyTimerRef.current);
        }
        setCopiedId(id);
        showToast("הקוד הועתק ללוח");
        copyTimerRef.current = window.setTimeout(() => {
          setCopiedId(null);
          copyTimerRef.current = null;
        }, 1800);
      } else {
        showToast("לא ניתן להעתיק אוטומטית בדפדפן זה");
      }
    },
    [showToast]
  );

  const actorName = currentMember?.displayName ?? "מתן";

  /**
   * Targeted single-item Optimistic UI for balance deduction: updates UI in 0ms,
   * syncs to Supabase in background, and rolls back ONLY the affected item on error
   * so concurrent mutations on other items are never clobbered.
   */
  const handleDeductBalance = async (
    id: string,
    amountSpent: number,
    note?: string
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();

    const currentBalance = previousItem.metadata.remainingBalance;
    const nextBalance = Math.max(
      0,
      Number((currentBalance - amountSpent).toFixed(2))
    );
    const nextStatus: "active" | "used" =
      nextBalance === 0 ? "used" : "active";
    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: "deduct",
        previousBalance: currentBalance,
        newBalance: nextBalance,
        delta: Number((nextBalance - currentBalance).toFixed(2)),
        note: note?.trim() || undefined,
        actorName,
      }
    );
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        remainingBalance: nextBalance,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
        ...(nextStatus === "used" ? { previousBalance: currentBalance } : {}),
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast("היתרה עודכנה");
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast("היתרה עודכנה והוצפנה בענן");
        return;
      }

      const res = await deductBalanceAction(
        id,
        amountSpent,
        note,
        activeHouseholdId,
        previousItem.updatedAt
      );
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              balanceHistory: res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast("היתרה עודכנה ונשמרה בענן");
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון היתרה. בדוק חיבור לאינטרנט ונסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  /**
   * Targeted single-item Optimistic UI for direct balance update or AI balance sync.
   */
  const handleSetBalance = async (
    id: string,
    newBalance: number,
    options?: { note?: string; source?: "set" | "ai_sync" }
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();
    const safeBalance = Number(Math.max(0, newBalance).toFixed(2));
    const entryType = options?.source === "ai_sync" ? "ai_sync" : "set";

    const currentBalance = previousItem.metadata.remainingBalance;
    const nextOriginal = Number(
      Math.max(previousItem.metadata.originalAmount, safeBalance).toFixed(2)
    );
    const nextStatus: "active" | "used" =
      safeBalance === 0 ? "used" : "active";
    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: entryType,
        previousBalance: currentBalance,
        newBalance: safeBalance,
        delta: Number((safeBalance - currentBalance).toFixed(2)),
        note: options?.note?.trim() || undefined,
        actorName,
      }
    );
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        originalAmount: nextOriginal,
        remainingBalance: safeBalance,
        previousBalance:
          nextStatus === "used" && currentBalance > 0
            ? currentBalance
            : undefined,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast(
        entryType === "ai_sync"
          ? "היתרה סונכרנה בהצלחה"
          : "היתרה עודכנה בהצלחה"
      );
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast(
          entryType === "ai_sync"
            ? "היתרה סונכרנה והוצפנה בענן"
            : "היתרה עודכנה והוצפנה בענן"
        );
        return;
      }

      const res = await setBalanceAction(id, safeBalance, {
        ...options,
        expectedHouseholdId: activeHouseholdId,
        expectedUpdatedAt: previousItem.updatedAt,
      });
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              originalAmount:
                res.originalAmount ?? item.metadata.originalAmount,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              balanceHistory:
                res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast(
        entryType === "ai_sync"
          ? "היתרה סונכרנה ונשמרה בענן"
          : "היתרה עודכנה ונשמרה בענן"
      );
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון היתרה. בדוק חיבור לאינטרנט ונסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  /**
   * Targeted single-item Optimistic UI for marking used / reactivating, preserving
   * exact prior partial balance (`previousBalance`) so undo never wipes redemptions.
   */
  const handleToggleUsed = async (
    id: string
  ): Promise<{ error?: string } | void> => {
    const previousItem = items.find((item) => item.id === id);
    if (!previousItem || !isBalanceItem(previousItem)) return;
    const nowIso = new Date().toISOString();

    const nextUsed = previousItem.status !== "used";
    const currentBalance = previousItem.metadata.remainingBalance;
    const restoredBalance =
      previousItem.metadata.previousBalance &&
      previousItem.metadata.previousBalance > 0
        ? previousItem.metadata.previousBalance
        : previousItem.metadata.originalAmount;

    const nextBalance = nextUsed
      ? 0
      : currentBalance > 0
        ? currentBalance
        : restoredBalance;

    const nextHistory = appendBalanceHistory(
      previousItem.metadata.balanceHistory,
      {
        id: createLocalId("bh-local"),
        timestamp: nowIso,
        type: nextUsed ? "mark_used" : "reactivate",
        previousBalance: currentBalance,
        newBalance: nextBalance,
        delta: Number((nextBalance - currentBalance).toFixed(2)),
        actorName,
      }
    );

    const nextStatus: "active" | "used" = nextUsed ? "used" : "active";
    const optimisticNext: VaultItem = {
      ...previousItem,
      status: nextStatus,
      metadata: {
        ...previousItem.metadata,
        remainingBalance: nextBalance,
        lastBalanceCheckAt: nowIso,
        balanceHistory: nextHistory,
        previousBalance: nextUsed
          ? currentBalance > 0
            ? currentBalance
            : restoredBalance
          : undefined,
      },
    } as VaultItem;

    setItems((prev) =>
      prev.map((item) => (item.id === id ? optimisticNext : item))
    );

    if (!isLiveMode) {
      showToast("הסטטוס עודכן");
      return;
    }

    markLocalMutation();
    try {
      if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
        const e2eePayload = await encryptVaultItemPayload(
          optimisticNext,
          e2eeVaultKey,
          activeHouseholdId
        );
        const res = await updateE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          expectedUpdatedAt: previousItem.updatedAt,
          id,
          status: nextStatus,
          e2eePayload,
        });
        if (res.error) {
          setItems((prev) =>
            prev.map((item) => (item.id === id ? previousItem : item))
          );
          if (res.error.includes("ממכשיר אחר")) router.refresh();
          showToast(res.error);
          return { error: res.error };
        }
        if (res.item?.updatedAt) {
          setItems((prev) =>
            prev.map((item) =>
              item.id === id ? { ...item, updatedAt: res.item?.updatedAt } : item
            )
          );
        }
        showToast("הסטטוס עודכן והוצפן בענן");
        return;
      }

      const res = await toggleUsedAction(id, activeHouseholdId, {
        expectedUpdatedAt: previousItem.updatedAt,
        targetStatus: nextStatus,
      });
      if (res.error) {
        setItems((prev) =>
          prev.map((item) => (item.id === id ? previousItem : item))
        );
        if (res.error.includes("ממכשיר אחר")) router.refresh();
        showToast(res.error);
        return { error: res.error };
      }

      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== id || !isBalanceItem(item)) return item;
          return {
            ...item,
            status: res.status ?? item.status,
            updatedAt: res.updatedAt ?? item.updatedAt,
            metadata: {
              ...item.metadata,
              remainingBalance:
                res.remainingBalance ?? item.metadata.remainingBalance,
              previousBalance: res.previousBalance,
              balanceHistory:
                res.balanceHistory ?? item.metadata.balanceHistory,
              lastBalanceCheckAt:
                res.lastBalanceCheckAt ?? item.metadata.lastBalanceCheckAt,
            },
          };
        })
      );
      showToast("הסטטוס עודכן ונשמר בענן");
    } catch {
      setItems((prev) =>
        prev.map((item) => (item.id === id ? previousItem : item))
      );
      const errMsg = "שגיאת תקשורת בעדכון הסטטוס. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const handleDelete = async (
    id: string
  ): Promise<{ error?: string } | void> => {
    const previousIndex = items.findIndex((item) => item.id === id);
    const previousItem = previousIndex >= 0 ? items[previousIndex] : null;
    if (!previousItem) return;

    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedItemId((prev) => (prev === id ? null : prev));
    setCashierItemId((prev) => (prev === id ? null : prev));

    if (!isLiveMode) {
      revokeDemoBlobUrls(previousItem.attachments);
      showToast("הפריט הוסר");
      return;
    }

    const restoreDeletedItem = () => {
      setItems((prev) => {
        if (prev.some((i) => i.id === previousItem.id)) return prev;
        const copy = [...prev];
        copy.splice(Math.min(previousIndex, copy.length), 0, previousItem);
        return copy;
      });
    };

    markLocalMutation();
    try {
      const res = await deleteVaultItemAction(id, activeHouseholdId);
      if (res.error) {
        restoreDeletedItem();
        showToast(res.error);
        return { error: res.error };
      }
      showToast("הפריט נמחק מהכספת");
    } catch {
      restoreDeletedItem();
      const errMsg = "שגיאת תקשורת במחיקת הפריט. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const registerUploadedFiles = async (
    itemId: string,
    directRes: Awaited<ReturnType<typeof uploadFilesDirectToSupabase>>
  ): Promise<{ attachments: VaultAttachment[]; warning?: string }> => {
    if (directRes.uploaded.length === 0) {
      return {
        attachments: [],
        warning:
          directRes.errorMessage ??
          "הפריט נשמר, אך העלאת הקבצים המצורפים נכשלה.",
      };
    }

    try {
      const regRes = await registerAttachmentsAction(
        itemId,
        directRes.uploaded,
        activeHouseholdId
      );
      if (regRes.error || !regRes.attachments) {
        return {
          attachments: [],
          warning: regRes.error ?? "הפריט נשמר, אך רישום הקבצים נכשל.",
        };
      }

      const warning =
        directRes.failedCount > 0
          ? directRes.errorMessage ??
            `הפריט נשמר, אך ${directRes.failedCount} קבצים לא הועלו.`
          : undefined;

      return { attachments: regRes.attachments, warning };
    } catch {
      return {
        attachments: [],
        warning: "הפריט נשמר, אך שגיאת תקשורת מנעה את רישום הקבצים.",
      };
    }
  };

  const uploadAndRegisterFiles = async (
    itemId: string,
    files: File[]
  ): Promise<{ attachments: VaultAttachment[]; warning?: string }> => {
    if (files.length === 0) return { attachments: [] };
    try {
      const directRes = await uploadFilesDirectToSupabase(
        itemId,
        files,
        activeHouseholdId,
        isE2eeMode ? e2eeVaultKey : null
      );
      return registerUploadedFiles(itemId, directRes);
    } catch {
      return {
        attachments: [],
        warning: "שגיאת תקשורת בהעלאת הקבצים. ניתן לצרף אותם שוב בעריכה.",
      };
    }
  };

  const handleSaveItem = async (
    payload: SaveVaultItemPayload
  ): Promise<{ error?: string } | void> => {
    const { item: draftItem, newFiles, removedAttachmentIds, isEdit } = payload;

    if (newFiles.length > 0) {
      const fileError = validateClientFiles(newFiles);
      if (fileError) {
        return { error: fileError };
      }
    }

    if (!isLiveMode) {
      if (isEdit) {
        const existingItem = items.find((i) => i.id === draftItem.id);
        if (existingItem && removedAttachmentIds.length > 0) {
          const removedSet = new Set(removedAttachmentIds);
          revokeDemoBlobUrls(
            existingItem.attachments.filter((att) => removedSet.has(att.id))
          );
        }
        setItems((prev) =>
          prev.map((existing) =>
            existing.id === draftItem.id ? draftItem : existing
          )
        );
        showToast("השינויים נשמרו (תצוגת דמו)");
      } else {
        setItems((prev) => [draftItem, ...prev]);
        showToast("נוסף לכספת (תצוגת דמו)");
      }
      return;
    }

    // Zero-Knowledge E2EE Mode: encrypt all fields & `.enc` attachments strictly in browser
    if (isE2eeMode && e2eeVaultKey && activeHouseholdId) {
      markLocalMutation();
      try {
        const e2eePayload = await encryptVaultItemPayload(
          draftItem,
          e2eeVaultKey,
          activeHouseholdId
        );

        if (isEdit) {
          const expectedUpdatedAt =
            editingItem?.updatedAt ?? draftItem.updatedAt;
          const [res, directUploadRes] = await Promise.all([
            updateE2eeVaultItemAction({
              expectedHouseholdId: activeHouseholdId,
              expectedUpdatedAt,
              id: draftItem.id,
              itemType: draftItem.itemType,
              status: draftItem.status,
              expiresAt: draftItem.expiresAt,
              e2eePayload,
              removedAttachmentIds,
            }),
            newFiles.length > 0
              ? uploadFilesDirectToSupabase(
                  draftItem.id,
                  newFiles,
                  activeHouseholdId,
                  e2eeVaultKey
                ).catch(() => ({
                  uploaded: [],
                  failedCount: newFiles.length,
                  errorMessage: "שגיאת תקשורת בהעלאת הקבצים המוצפנים.",
                }))
              : Promise.resolve(null),
          ]);

          if (res.error || !res.item) {
            if (res.error?.includes("ממכשיר אחר")) router.refresh();
            return { error: res.error ?? "עדכון הפריט המוצפן נכשל." };
          }

          const { attachments: uploadedAttachments, warning: uploadWarning } =
            directUploadRes
              ? await registerUploadedFiles(res.item.id, directUploadRes)
              : { attachments: [] as VaultAttachment[], warning: undefined };

          const decryptedUpdated: VaultItem = {
            ...draftItem,
            id: res.item.id,
            status: res.item.status,
            expiresAt: res.item.expiresAt,
            createdByName: res.item.createdByName,
            createdAt: res.item.createdAt,
            updatedAt: res.item.updatedAt,
            isE2ee: true,
            attachments: [...res.item.attachments, ...uploadedAttachments],
          };

          setItems((prev) =>
            prev.map((existing) =>
              existing.id === decryptedUpdated.id ? decryptedUpdated : existing
            )
          );
          showToast(uploadWarning ?? "השינויים הוצפנו ונשמרו בענן");
          return;
        }

        const res = await createE2eeVaultItemAction({
          expectedHouseholdId: activeHouseholdId,
          itemType: draftItem.itemType,
          expiresAt: draftItem.expiresAt,
          e2eePayload,
        });
        if (res.error || !res.item) {
          return { error: res.error ?? "שמירת הפריט המוצפן נכשלה." };
        }

        const { attachments: uploadedAttachments, warning: uploadWarning } =
          await uploadAndRegisterFiles(res.item.id, newFiles);

        const createdDecrypted: VaultItem = {
          ...draftItem,
          id: res.item.id,
          status: res.item.status,
          expiresAt: res.item.expiresAt,
          createdByName: res.item.createdByName,
          createdAt: res.item.createdAt,
          updatedAt: res.item.updatedAt,
          isE2ee: true,
          attachments: [...res.item.attachments, ...uploadedAttachments],
        };

        setItems((prev) => [createdDecrypted, ...prev]);
        showToast(uploadWarning ?? "הוצפן מקצה לקצה ונשמר בכספת");
        return;
      } catch {
        return { error: "שגיאת הצפנה או תקשורת בשמירת הפריט. נסה שוב." };
      }
    }

    // Send ONLY lightweight metadata through Vercel Server Action (zero file bytes -> bypasses 4.5 MB cap!)
    const formData = new FormData();
    if (activeHouseholdId) {
      formData.set("expectedHouseholdId", activeHouseholdId);
    }
    formData.set("itemType", draftItem.itemType);
    formData.set("title", draftItem.title);
    formData.set("merchantOrIssuer", draftItem.merchantOrIssuer);
    formData.set("tags", JSON.stringify(draftItem.tags));
    if (draftItem.expiresAt) formData.set("expiresAt", draftItem.expiresAt);
    if (draftItem.notes) formData.set("notes", draftItem.notes);

    if (draftItem.itemType === "gift_card") {
      formData.set("amount", String(draftItem.metadata.originalAmount));
      formData.set("currency", draftItem.metadata.currency);
      if (isEdit) {
        formData.set(
          "remainingBalance",
          String(draftItem.metadata.remainingBalance)
        );
      }
      if (draftItem.metadata.cardCode) {
        formData.set("cardCode", draftItem.metadata.cardCode);
      }
      if (draftItem.metadata.pinCode) {
        formData.set("pinCode", draftItem.metadata.pinCode);
      }
      if (draftItem.metadata.redeemUrl) {
        formData.set("redeemUrl", draftItem.metadata.redeemUrl);
      }
    } else if (draftItem.itemType === "store_credit") {
      formData.set("amount", String(draftItem.metadata.originalAmount));
      formData.set("currency", draftItem.metadata.currency);
      if (isEdit) {
        formData.set(
          "remainingBalance",
          String(draftItem.metadata.remainingBalance)
        );
      }
      if (draftItem.metadata.cardCode) {
        formData.set("cardCode", draftItem.metadata.cardCode);
      }
      if (draftItem.metadata.branch) {
        formData.set("branch", draftItem.metadata.branch);
      }
      if (draftItem.metadata.receiptNumber) {
        formData.set("receiptNumber", draftItem.metadata.receiptNumber);
      }
    } else {
      formData.set("documentCategory", draftItem.metadata.documentCategory);
      if (draftItem.metadata.ownerName) {
        formData.set("ownerName", draftItem.metadata.ownerName);
      }
      if (draftItem.metadata.referenceNumber) {
        formData.set("referenceNumber", draftItem.metadata.referenceNumber);
      }
    }

    markLocalMutation();
    if (isEdit) {
      formData.set("id", draftItem.id);
      const expectedUpdatedAt = editingItem?.updatedAt ?? draftItem.updatedAt;
      if (expectedUpdatedAt) {
        formData.set("expectedUpdatedAt", expectedUpdatedAt);
      }
      if (removedAttachmentIds.length > 0) {
        formData.set(
          "removedAttachmentIds",
          JSON.stringify(removedAttachmentIds)
        );
      }

      try {
        // Because draftItem.id is already known on edit, upload new files to Storage
        // concurrently with the DB metadata update to cut latency nearly in half!
        const [res, directUploadRes] = await Promise.all([
          updateVaultItemAction(formData),
          newFiles.length > 0
            ? uploadFilesDirectToSupabase(
                draftItem.id,
                newFiles,
                activeHouseholdId
              ).catch(() => ({
                uploaded: [],
                failedCount: newFiles.length,
                errorMessage: "שגיאת תקשורת בהעלאת הקבצים.",
              }))
            : Promise.resolve(null),
        ]);

        if (res.error || !res.item) {
          if (res.error?.includes("ממכשיר אחר")) router.refresh();
          return { error: res.error ?? "עדכון הפריט נכשל." };
        }

        const { attachments: uploadedAttachments, warning: uploadWarning } =
          directUploadRes
            ? await registerUploadedFiles(res.item.id, directUploadRes)
            : { attachments: [] as VaultAttachment[], warning: undefined };

        const updatedFromServer = {
          ...res.item,
          attachments: [...res.item.attachments, ...uploadedAttachments],
        };

        setItems((prev) =>
          prev.map((existing) => {
            if (existing.id !== updatedFromServer.id) return existing;
            // Preserve already-signed preview URLs on untouched attachments
            const cachedUrlById = new Map(
              existing.attachments
                .filter((att) => att.previewUrl)
                .map((att) => [att.id, att.previewUrl!])
            );
            return {
              ...updatedFromServer,
              attachments: updatedFromServer.attachments.map((att) => ({
                ...att,
                previewUrl: att.previewUrl ?? cachedUrlById.get(att.id),
              })),
            };
          })
        );
        showToast(uploadWarning ?? res.warning ?? "השינויים נשמרו בכספת בענן");
        return;
      } catch {
        return { error: "שגיאת תקשורת בשמירת השינויים. בדוק חיבור ונסה שוב." };
      }
    }

    try {
      const res = await createVaultItemAction(formData);
      if (res.error || !res.item) {
        return { error: res.error ?? "שמירת הפריט נכשלה." };
      }

      const { attachments: uploadedAttachments, warning: uploadWarning } =
        await uploadAndRegisterFiles(res.item.id, newFiles);

      const createdItem: VaultItem = {
        ...res.item,
        attachments: [...res.item.attachments, ...uploadedAttachments],
      };

      setItems((prev) => [createdItem, ...prev]);
      showToast(uploadWarning ?? res.warning ?? "נשמר בכספת המשפחתית בענן");
    } catch {
      return { error: "שגיאת תקשורת בשמירת הפריט. בדוק חיבור ונסה שוב." };
    }
  };

  const handleAddAttachments = async (
    itemId: string,
    files: File[]
  ): Promise<{ error?: string } | void> => {
    if (files.length === 0) return;

    const fileError = validateClientFiles(files);
    if (fileError) {
      showToast(fileError);
      return { error: fileError };
    }

    if (!isLiveMode) {
      const localAttachments: VaultAttachment[] = files.map((file) => ({
        id: createLocalId("att-local"),
        fileName: file.name,
        mimeType: inferMimeTypeFromName(file.name, file.type),
        fileSizeBytes: file.size,
        previewUrl: URL.createObjectURL(file),
      }));
      setItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, attachments: [...item.attachments, ...localAttachments] }
            : item
        )
      );
      showToast(
        localAttachments.length === 1
          ? "הקובץ צורף לפריט"
          : `${localAttachments.length} קבצים צורפו לפריט`
      );
      return;
    }

    markLocalMutation();
    const { attachments: added, warning } = await uploadAndRegisterFiles(
      itemId,
      files
    );

    if (added.length === 0) {
      const errMsg = warning ?? "העלאת הקבצים נכשלה.";
      showToast(errMsg);
      return { error: errMsg };
    }

    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, attachments: [...item.attachments, ...added] }
          : item
      )
    );
    showToast(
      warning ??
        (added.length === 1
          ? "הקובץ צורף ונשמר בענן"
          : `${added.length} קבצים צורפו ונשמרו בענן`)
    );
  };

  const handleDeleteAttachment = async (
    itemId: string,
    attachmentId: string
  ): Promise<{ error?: string } | void> => {
    const parentItem = items.find((item) => item.id === itemId);
    const removedAtt = parentItem?.attachments.find(
      (att) => att.id === attachmentId
    );
    if (!parentItem || !removedAtt) return;

    setItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? {
              ...item,
              attachments: item.attachments.filter(
                (att) => att.id !== attachmentId
              ),
            }
          : item
      )
    );

    if (!isLiveMode) {
      revokeDemoBlobUrls([removedAtt]);
      showToast("הקובץ הוסר");
      return;
    }

    const restoreAttachment = () => {
      setItems((prev) =>
        prev.map((item) => {
          if (item.id !== itemId) return item;
          if (item.attachments.some((att) => att.id === removedAtt.id)) {
            return item;
          }
          return {
            ...item,
            attachments: [...item.attachments, removedAtt],
          };
        })
      );
    };

    markLocalMutation();

    try {
      const res = await deleteAttachmentAction(
        itemId,
        attachmentId,
        activeHouseholdId
      );
      if (res.error) {
        restoreAttachment();
        showToast(res.error);
        return { error: res.error };
      }
      showToast("הקובץ נמחק מהכספת");
    } catch {
      restoreAttachment();
      const errMsg = "שגיאת תקשורת במחיקת הקובץ. נסה שוב.";
      showToast(errMsg);
      return { error: errMsg };
    }
  };

  const navItems: VaultNavItem[] = [
    { id: "home", label: "ראשי", icon: Home },
    { id: "vouchers", label: "שוברים וזיכויים", icon: Gift },
    { id: "documents", label: "מסמכים", icon: FileText },
  ];

  const activeNavIndex = searchQuery
    ? -1
    : navItems.findIndex((item) => item.id === activeTab);

  /**
   * Resets sub-filters on tab switch, records directional RTL transition, and scrolls back to top
   * (instant on switch, smooth when tapping the already-active tab, matching native iOS behavior).
   */
  const handleNavigateTab = (id: NavTab) => {
    const isSameTab = activeTab === id && !searchQuery && !activeTagFilter;
    const prevIndex = navItems.findIndex((item) => item.id === activeTab);
    const nextIndex = navItems.findIndex((item) => item.id === id);

    if (nextIndex !== prevIndex) {
      setTabTransitionDir(nextIndex > prevIndex ? "forward" : "backward");
    } else if (searchQuery) {
      setTabTransitionDir("backward");
    }

    setActiveTab(id);
    setSearchQuery("");
    setActiveTagFilter(null);
    if (!isSameTab) {
      setVoucherFilter("all");
      setDocCategoryFilter("הכל");
    }
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: isSameTab ? "smooth" : "instant",
    });
  };

  const handleToggleTagFilter = useCallback((tag: string) => {
    setActiveTagFilter((prev) =>
      prev !== null && prev.toLowerCase() === tag.toLowerCase() ? null : tag
    );
  }, []);

  const handleSelectTagFromSheet = useCallback((tag: string) => {
    setSearchQuery("");
    setActiveTagFilter(tag);
  }, []);

  const handleSelectCard = useCallback((clicked: VaultItem) => {
    setSelectedItemId(clicked.id);
  }, []);

  const handleShowCashierCard = useCallback((clicked: BalanceVaultItem) => {
    setCashierItemId(clicked.id);
  }, []);

  const handleOpenAddModal = useCallback(() => {
    if (isOffline) {
      showToast(
        "אין חיבור לאינטרנט — צפייה וברקודים לקופה זמינים, הוספה תתאפשר כשיחזור החיבור"
      );
      return;
    }
    setIsAddOpen(true);
  }, [isOffline, showToast]);

  const handleOpenShortcutModal = useCallback(() => {
    if (isOffline) {
      showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
      return;
    }
    setIsShortcutOpen(true);
  }, [isOffline, showToast]);

  const handleOpenMembersModal = useCallback(() => {
    if (isOffline) {
      showToast("ניהול חברי משפחה זמין רק עם חיבור לאינטרנט");
      return;
    }
    setIsMembersOpen(true);
  }, [isOffline, showToast]);

  const defaultAddType: VaultItemType =
    activeTab === "documents" ? "document" : "gift_card";

  const isAdmin = currentMember?.role === "admin";
  const expiryAlertCount =
    summary.expiringSoon.length + summary.expiredActive.length;
  const pageTitle = searchQuery
    ? "תוצאות חיפוש"
    : activeTab === "home"
      ? "הכספת המשפחתית"
      : activeTab === "vouchers"
        ? "שוברים וזיכויים"
        : "מסמכים חשובים";

  const tabContentAnimClass = searchQuery
    ? ""
    : tabTransitionDir === "forward"
      ? "animate-tab-enter-forward"
      : tabTransitionDir === "backward"
        ? "animate-tab-enter-backward"
        : "";

  if (isE2eeMode && !e2eeVaultKey && currentMember && e2eeMetadata) {
    if (e2eeCheckingKeystore) {
      return (
        <main className="pt-safe pb-safe flex min-h-dvh items-center justify-center px-4 py-10">
          <div className="liquid-glass flex w-full max-w-sm flex-col items-center gap-3 rounded-[32px] p-8 text-center">
            <div className="h-9 w-9 animate-spin rounded-full border-3 border-brand/25 border-t-brand" />
            <p className="text-xs font-medium text-ink-secondary">
              בודק מפתח הצפנה מאובטח במכשיר...
            </p>
          </div>
        </main>
      );
    }

    return (
      <VaultLockScreen
        currentMember={currentMember}
        e2eeMetadata={e2eeMetadata}
        households={households}
        onUnlocked={(key) => {
          unlockWithKey(currentMember.householdId, key);
        }}
      />
    );
  }

  return (
    <div
      id="vault-workspace"
      data-hydrated={todayIso ? "true" : undefined}
      data-offline-ready={offlineReady ? "true" : undefined}
      className="min-h-dvh text-ink lg:flex"
    >
      {/* Desktop Floating Liquid Glass Navigation Rail */}
      <VaultDesktopSidebar
        navItems={navItems}
        activeTab={activeTab}
        activeNavIndex={activeNavIndex}
        searchQuery={searchQuery}
        expiryAlertCount={expiryAlertCount}
        isLiveMode={isLiveMode}
        isAdmin={isAdmin}
        isRefreshing={isRefreshing}
        currentMember={currentMember}
        households={households}
        onNavigateTab={handleNavigateTab}
        onAddNew={handleOpenAddModal}
        onOpenExpiry={() => setIsExpiryOpen(true)}
        onOpenShortcut={handleOpenShortcutModal}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenMembers={handleOpenMembersModal}
        onManualRefresh={handleManualRefresh}
      />

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Translucent Liquid Glass Header */}
        <VaultHeader
          pageTitle={pageTitle}
          activeTab={activeTab}
          tabTransitionDir={tabTransitionDir}
          searchQuery={searchQuery}
          expiryAlertCount={expiryAlertCount}
          isLiveMode={isLiveMode}
          isAdmin={isAdmin}
          isOffline={isOffline}
          isRefreshing={isRefreshing}
          currentMember={currentMember}
          households={households}
          onSearchChange={setSearchQuery}
          onOpenExpiry={() => setIsExpiryOpen(true)}
          onManualRefresh={handleManualRefresh}
          onOpenShortcut={handleOpenShortcutModal}
          onOpenMembers={handleOpenMembersModal}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        {/* Scrollable Workspace Content */}
        <main className="mx-auto w-full max-w-4xl flex-1 px-4 pb-32 pt-3.5 lg:px-8 lg:pb-12 lg:pt-5">
          {isOffline && (
            <div
              id="offline-mode-banner"
              role="status"
              className="liquid-glass mb-3.5 flex items-center justify-between gap-3 rounded-[20px] border-warning/35 bg-warning-soft/90 px-3.5 py-2.5 text-xs text-warning"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <WifiOff className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <span className="font-semibold">
                    מצב לא מקוון — מציג נתונים שמורים מהמכשיר
                  </span>
                  <span className="block text-[11px] opacity-90">
                    ברקודים, QR וקודים זמינים לקופה כרגיל
                    {formatSyncClockTime(lastSyncedAt)
                      ? ` · סונכרן בשעה ${formatSyncClockTime(lastSyncedAt)}`
                      : ""}
                  </span>
                </div>
              </div>
            </div>
          )}

          {isTruncated && (
            <div
              id="vault-pagination-banner"
              role="status"
              className="liquid-glass mb-3.5 flex flex-col gap-2.5 rounded-[20px] border-brand/25 bg-brand-soft/65 px-3.5 py-2.5 text-xs text-ink sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-brand" />
                <div className="min-w-0">
                  <span className="font-semibold">
                    מוצגים {items.length} מתוך {effectiveTotalCount} פריטים בכספת
                  </span>
                  <span className="block text-[11px] text-ink-secondary">
                    {searchingServer
                      ? "מחפש בכל פריטי הכספת..."
                      : isE2eeMode
                        ? "בכספת מוצפנת מקצה לקצה, טען את שאר הפריטים כדי שחיפוש וסיכומים יכללו את כולם."
                        : "הסיכומים והגיבוי כוללים את כל הפריטים. ניתן לטעון עמודים נוספים בכל עת."}
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  id="load-more-items-button"
                  type="button"
                  disabled={loadingMore || loadingAll || isOffline}
                  onClick={() => void handleLoadMoreItems()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-brand px-3 py-1.5 text-[11px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {loadingMore && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>{loadingMore ? "טוען..." : "טען עוד פריטים"}</span>
                </button>
                <button
                  id="load-all-items-button"
                  type="button"
                  disabled={loadingMore || loadingAll || isOffline}
                  onClick={() => void handleLoadAllItems()}
                  className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-card/90 px-3 py-1.5 text-[11px] font-semibold text-ink hover:border-brand hover:text-brand disabled:opacity-50"
                >
                  {loadingAll && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>{loadingAll ? "טוען הכל..." : "טען הכל"}</span>
                </button>
              </div>
            </div>
          )}

          {/* Directional RTL Animated Tab Viewport */}
          <div key={activeTab} className={tabContentAnimClass}>
            {/* Apple Wallet Ocean Blue Liquid Glass Hero Card (Home Tab) */}
            {activeTab === "home" && !searchQuery && (
              <VaultHeroCard
                summary={summary}
                onOpenExpiry={() => setIsExpiryOpen(true)}
              />
            )}

            {/* Contextual Sub-Filters, Tags & Sort Bar */}
            <VaultFilterBar
              activeTab={activeTab}
              searchQuery={searchQuery}
              summary={summary}
              voucherFilter={voucherFilter}
              onVoucherFilterChange={setVoucherFilter}
              allDocumentCategories={allDocumentCategories}
              effectiveDocCategoryFilter={effectiveDocCategoryFilter}
              onDocCategoryFilterChange={setDocCategoryFilter}
              tabScopedTags={tabScopedTags}
              activeTagFilter={activeTagFilter}
              onToggleTagFilter={handleToggleTagFilter}
              onClearTagFilter={() => setActiveTagFilter(null)}
              visibleCount={visibleItems.length}
              effectiveSortBy={effectiveSortBy}
              onSortChange={setSortBy}
              onOpenExpiry={() => setIsExpiryOpen(true)}
            />

            {/* Vault Items Grid */}
            <div
              key={`${voucherFilter}-${effectiveDocCategoryFilter}-${activeTagFilter ?? ""}`}
              className={
                voucherFilter !== "all" ||
                effectiveDocCategoryFilter !== "הכל" ||
                activeTagFilter !== null
                  ? "animate-tab-panel-in"
                  : undefined
              }
            >
              {visibleItems.length > 0 ? (
                <>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3.5">
                    {displayedVisibleItems.map((item) => (
                      <VaultItemCard
                        key={item.id}
                        item={item}
                        todayIso={todayIso}
                        isCopied={copiedId === item.id}
                        activeTagFilter={activeTagFilter}
                        onSelect={handleSelectCard}
                        onCopyCode={handleCopyCode}
                        onSelectTag={handleToggleTagFilter}
                        onShowCashierCode={handleShowCashierCard}
                      />
                    ))}
                  </div>
                  {(hasMoreVisibleWindow || isTruncated) && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                      {hasMoreVisibleWindow && (
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleWindowLimit(
                              (n) => n + VISIBLE_WINDOW_INCREMENT
                            )
                          }
                          className="rounded-full border border-hairline bg-card/90 px-4 py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
                        >
                          הצג עוד ({visibleItems.length - displayedVisibleItems.length} נוספים)
                        </button>
                      )}
                      {isTruncated && (
                        <button
                          type="button"
                          disabled={loadingMore || loadingAll || isOffline}
                          onClick={() => void handleLoadMoreItems()}
                          className="inline-flex items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                        >
                          {loadingMore && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          )}
                          <span>
                            טען עוד מהכספת ({effectiveTotalCount - items.length} נותרו)
                          </span>
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <VaultEmptyState
                  totalItemsCount={items.length}
                  searchQuery={searchQuery}
                  activeTagFilter={activeTagFilter}
                  onClearSearch={() => setSearchQuery("")}
                  onClearTagFilter={() => setActiveTagFilter(null)}
                  onAddNew={handleOpenAddModal}
                />
              )}
            </div>
          </div>
        </main>
      </div>

      {/* Mobile Apple iOS 26 Floating Liquid Glass Pill Tab Bar + Detached "+" Orb */}
      <VaultBottomDock
        navItems={navItems}
        activeTab={activeTab}
        activeNavIndex={activeNavIndex}
        searchQuery={searchQuery}
        onNavigateTab={handleNavigateTab}
        onAddNew={handleOpenAddModal}
      />

      {/* Modals & Sheets (Lazy-loaded via next/dynamic) */}
      {selectedItem && !editingItem && (
        <ItemDetailSheet
          key={selectedItem.id}
          item={selectedItem}
          todayIso={todayIso}
          isLiveMode={isLiveMode}
          isOffline={isOffline}
          householdId={activeHouseholdId}
          e2eeVaultKey={e2eeVaultKey}
          e2eeRsaPrivateKey={e2eeRsaPrivateKey}
          copiedItemId={copiedId}
          onClose={() => setSelectedItemId(null)}
          onEdit={(item) => {
            if (isOffline) {
              showToast("עריכה זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setEditingItem(item);
          }}
          onCopyCode={handleCopyCode}
          onDeductBalance={handleDeductBalance}
          onSetBalance={handleSetBalance}
          onToggleUsed={handleToggleUsed}
          onDelete={handleDelete}
          onAddAttachments={handleAddAttachments}
          onDeleteAttachment={handleDeleteAttachment}
          onSelectTag={handleSelectTagFromSheet}
          onNotify={showToast}
        />
      )}

      {cashierItem && cashierItem.metadata.cardCode && (
        <CashierCodeModal
          item={cashierItem}
          code={cashierItem.metadata.cardCode}
          pinCode={
            cashierItem.itemType === "gift_card"
              ? cashierItem.metadata.pinCode
              : undefined
          }
          isCopied={copiedId === cashierItem.id}
          onCopyCode={handleCopyCode}
          onClose={() => setCashierItemId(null)}
        />
      )}

      {(isAddOpen || editingItem) && (
        <AddItemModal
          key={editingItem?.id ?? "new-item"}
          defaultType={defaultAddType}
          editingItem={editingItem}
          createdByName={currentMember?.displayName ?? "מתן"}
          householdId={activeHouseholdId}
          isLiveMode={isLiveMode}
          isE2eeMode={isE2eeMode}
          existingItems={items}
          existingTags={allTags}
          existingDocumentCategories={allDocumentCategories}
          onClose={() => {
            setIsAddOpen(false);
            setEditingItem(null);
          }}
          onOpenExistingItem={(itemId) => {
            setIsAddOpen(false);
            setEditingItem(null);
            setSelectedItemId(itemId);
          }}
          onOpenShortcutSetup={() => {
            setIsAddOpen(false);
            setEditingItem(null);
            if (isOffline) {
              showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setIsShortcutOpen(true);
          }}
          onSave={handleSaveItem}
        />
      )}

      {isExpiryOpen && (
        <ExpiryRemindersModal
          items={items}
          todayIso={todayIso}
          isLiveMode={isLiveMode}
          isAdmin={isAdmin}
          householdId={activeHouseholdId}
          onClose={() => setIsExpiryOpen(false)}
          onSelectItem={(itemId) => setSelectedItemId(itemId)}
          onNotify={showToast}
        />
      )}

      {isMembersOpen && currentMember && (
        <FamilyMembersModal
          currentMember={currentMember}
          members={familyMembers}
          e2eeMetadata={e2eeMetadata}
          onClose={() => setIsMembersOpen(false)}
          onMembersChange={setFamilyMembers}
          onNotify={showToast}
        />
      )}

      {isShortcutOpen && (
        <IosShortcutModal
          isLiveMode={isLiveMode}
          householdId={activeHouseholdId}
          onClose={() => setIsShortcutOpen(false)}
          onNotify={showToast}
        />
      )}

      {isSettingsOpen && (
        <VaultSettingsModal
          items={items}
          totalVaultCount={effectiveTotalCount}
          isTruncated={isTruncated}
          onResolveAllItemsForExport={handleResolveAllItemsForExport}
          isLiveMode={isLiveMode}
          currentMember={currentMember}
          households={households}
          onClose={() => setIsSettingsOpen(false)}
          onOpenShortcutSetup={() => {
            setIsSettingsOpen(false);
            if (isOffline) {
              showToast("הגדרת קיצור דרך זמינה רק עם חיבור לאינטרנט");
              return;
            }
            setIsShortcutOpen(true);
          }}
          onOpenE2eeUpgrade={
            isLiveMode && isAdmin && currentMember?.encryptionMode !== "e2ee"
              ? () => {
                  setIsSettingsOpen(false);
                  setIsE2eeUpgradeOpen(true);
                }
              : undefined
          }
          onLockE2eeDevice={
            isE2eeMode && activeHouseholdId
              ? () => {
                  void Promise.allSettled([
                    clearHouseholdVaultKey(
                      activeHouseholdId,
                      currentMember?.email
                    ),
                    clearOfflineVaultCache(),
                  ]);
                  setItems([]);
                  setSelectedItemId(null);
                  setCashierItemId(null);
                  setEditingItem(null);
                  lockCurrentDevice(activeHouseholdId);
                  setIsSettingsOpen(false);
                  showToast("הכספת ננעלה ונמחקו נתונים מקומיים ממכשיר זה");
                }
              : undefined
          }
          onNotify={showToast}
        />
      )}

      {isE2eeUpgradeOpen && currentMember && (
        <E2eeUpgradeWizardModal
          currentMember={currentMember}
          items={items}
          onClose={() => setIsE2eeUpgradeOpen(false)}
          onUpgraded={(key) => {
            unlockWithKey(currentMember.householdId, key);
            setIsE2eeUpgradeOpen(false);
            router.refresh();
          }}
          onNotify={showToast}
        />
      )}

      {/* Top Toast Notification (z-[80] floats above CashierCodeModal z-[70]) */}
      {toastMessage && (
        <div
          role="status"
          className="fixed top-4 left-1/2 z-[80] max-w-[92vw] -translate-x-1/2 rounded-full border border-white/15 bg-[#0c1726]/90 px-4 py-2 text-center text-xs font-medium text-white shadow-xl backdrop-blur-md"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
