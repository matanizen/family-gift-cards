"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type Dispatch,
  type SetStateAction,
} from "react";
import { flushSync } from "react-dom";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { FileText, Gift, Home, RefreshCw, WifiOff } from "lucide-react";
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
  createE2eeVaultItemAction,
  updateE2eeVaultItemAction,
} from "@/app/actions/e2ee";
import type { SaveVaultItemPayload } from "@/components/AddItemModal";
import type { ItemDetailSheetProps } from "@/components/ItemDetailSheet";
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
import { ToastHost, type ToastEntry } from "@/components/ui/ToastHost";
import { useE2eeSession } from "@/hooks/useE2eeSession";
import { useOfflineVault } from "@/hooks/useOfflineVault";
import { notifyScrollChromeTabSwitch } from "@/hooks/useScrollChrome";
import {
  useVaultFilters,
  type VaultNavTab,
  type VaultVoucherFilter,
} from "@/hooks/useVaultFilters";
import { useVaultRealtime } from "@/hooks/useVaultRealtime";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { hapticTick } from "@/lib/haptics";
import type {
  FamilyMember,
  HouseholdE2eeMetadata,
  HouseholdSummary,
} from "@/lib/auth";
import { encryptVaultItemPayload } from "@/lib/crypto/e2ee-client";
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
  filterPendingDeletions,
  PendingDeletionQueue,
  restorePendingDeletion,
  UNDO_DELETE_WINDOW_MS,
} from "@/lib/pending-delete";
import type { VaultSortOption } from "@/lib/vault-sort";
import {
  canRunViewTransition,
  runVaultViewTransition,
  vaultIdentityTransitionName,
} from "@/lib/view-transitions";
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35"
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
// The detail sheet is loaded manually instead of via next/dynamic (#71):
// a dynamic() component suspends on first render even after its chunk
// was preloaded, so the card→detail shared-element morph could never
// pair on first open. Holding the resolved component in state lets a
// tap render the sheet synchronously inside the view-transition update
// once the idle preload lands; before that, the same loading backdrop
// shows and the sheet slides in as before. Still code-split.
type ItemDetailSheetComponent = ComponentType<ItemDetailSheetProps>;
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
  const [items, setItemsRaw] = useState<VaultItem[]>(initialItems);
  // Items deleted within the undo window still exist server-side until the
  // window expires. Every items update (realtime refresh, E2EE decrypt pass,
  // offline snapshot) goes through this wrapper so a refresh can never
  // resurrect a pending-deleted item or duplicate it on undo.
  const pendingDeleteQueueRef = useRef(new PendingDeletionQueue<VaultItem>());
  const setItems = useCallback<Dispatch<SetStateAction<VaultItem[]>>>(
    (action) => {
      setItemsRaw((prev) => {
        const next =
          typeof action === "function"
            ? (action as (prev: VaultItem[]) => VaultItem[])(prev)
            : action;
        return filterPendingDeletions(
          next,
          pendingDeleteQueueRef.current.ids()
        );
      });
    },
    []
  );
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
    }
  }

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
  // Detail sheet component once its chunk resolves (see loader note
  // above), plus which item opened via the shared-element morph (#71).
  const [DetailSheet, setDetailSheet] =
    useState<ItemDetailSheetComponent | null>(null);
  const [detailMorphItemId, setDetailMorphItemId] = useState<string | null>(
    null
  );
  const detailLoadRef = useRef<Promise<ItemDetailSheetComponent> | null>(
    null
  );
  const ensureDetailSheetLoaded = useCallback(() => {
    if (!detailLoadRef.current) {
      detailLoadRef.current = loadItemDetailSheet()
        .then((component) => {
          setDetailSheet(() => component);
          return component;
        })
        .catch((error: unknown) => {
          // Allow the next tap to retry instead of caching the failure.
          detailLoadRef.current = null;
          throw error;
        });
    }
    return detailLoadRef.current;
  }, []);
  // Warm the detail chunk shortly after mount so the first card tap can
  // morph; a tap before this lands just opens with the loading backdrop.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void ensureDetailSheetLoaded().catch(() => {});
    }, 600);
    return () => window.clearTimeout(timer);
  }, [ensureDetailSheetLoaded]);
  const [cashierItemId, setCashierItemId] = useState<string | null>(null);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<VaultItem | null>(null);
  const [isExpiryOpen, setIsExpiryOpen] = useState(false);
  const [isMembersOpen, setIsMembersOpen] = useState(false);
  const [isShortcutOpen, setIsShortcutOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const toastsRef = useRef<ToastEntry[]>([]);
  useEffect(() => {
    toastsRef.current = toasts;
  }, [toasts]);

  const toastTimersRef = useRef(
    new Map<
      string,
      {
        timer: number | null;
        remainingMs: number;
        startedAt: number;
        onExpire: () => void;
      }
    >()
  );
  const leavingToastIdsRef = useRef(new Set<string>());
  const toastPauseSourcesRef = useRef(new Map<string, Set<string>>());
  const itemIdByToastRef = useRef(new Map<string, string>());
  const copyTimerRef = useRef<number | null>(null);
  const isFormOpenRef = useRef<boolean>(false);

  useEffect(() => {
    isFormOpenRef.current = isAddOpen || Boolean(editingItem);
  }, [isAddOpen, editingItem]);

  const clearToastTimer = useCallback((toastId: string) => {
    const entry = toastTimersRef.current.get(toastId);
    if (entry?.timer !== null && entry?.timer !== undefined) {
      window.clearTimeout(entry.timer);
    }
    toastTimersRef.current.delete(toastId);
    toastPauseSourcesRef.current.delete(toastId);
  }, []);

  const removeToastNow = useCallback(
    (toastId: string) => {
      clearToastTimer(toastId);
      leavingToastIdsRef.current.delete(toastId);
      itemIdByToastRef.current.delete(toastId);
      setToasts((prev) => prev.filter((t) => t.id !== toastId));
    },
    [clearToastTimer]
  );

  // Play the exit animation, then remove. Reduced motion removes at once.
  const dismissToastVisual = useCallback(
    (toastId: string) => {
      clearToastTimer(toastId);
      if (leavingToastIdsRef.current.has(toastId)) return;
      leavingToastIdsRef.current.add(toastId);
      setToasts((prev) =>
        prev.map((t) => (t.id === toastId ? { ...t, leaving: true } : t))
      );
      const reducedMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;
      window.setTimeout(
        () => removeToastNow(toastId),
        reducedMotion ? 0 : 180
      );
    },
    [clearToastTimer, removeToastNow]
  );

  const scheduleToastTimer = useCallback(
    (toastId: string, durationMs: number, onExpire: () => void) => {
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(toastId);
        onExpire();
      }, durationMs);
      toastTimersRef.current.set(toastId, {
        timer,
        remainingMs: durationMs,
        startedAt: Date.now(),
        onExpire,
      });
    },
    []
  );

  // Hovering or keyboard-focusing a toast pauses its countdown, so the
  // undo action cannot expire while the user is reaching for it.
  const pauseToast = useCallback(
    (toastId: string, source: "hover" | "focus") => {
      const sources =
        toastPauseSourcesRef.current.get(toastId) ?? new Set<string>();
      sources.add(source);
      toastPauseSourcesRef.current.set(toastId, sources);
      const entry = toastTimersRef.current.get(toastId);
      if (!entry || entry.timer === null) return;
      window.clearTimeout(entry.timer);
      entry.timer = null;
      entry.remainingMs = Math.max(
        0,
        entry.remainingMs - (Date.now() - entry.startedAt)
      );
    },
    []
  );

  const resumeToast = useCallback(
    (toastId: string, source: "hover" | "focus") => {
      const sources = toastPauseSourcesRef.current.get(toastId);
      sources?.delete(source);
      // Still paused by the other source (e.g. keyboard focus remains
      // inside after the mouse leaves): keep the countdown frozen.
      if (sources && sources.size > 0) return;
      const entry = toastTimersRef.current.get(toastId);
      if (!entry || entry.timer !== null) return;
      scheduleToastTimer(toastId, entry.remainingMs, entry.onExpire);
    },
    [scheduleToastTimer]
  );

  // Set below once commitPendingDelete exists; pushToast's stack cap uses it
  // to finalize the oldest pending deletion instead of dropping its undo.
  const commitPendingDeleteRef = useRef<((itemId: string) => void) | null>(
    null
  );

  const pushToast = useCallback(
    (toast: ToastEntry, durationMs: number, onExpire: () => void) => {
      const MAX_STACKED_TOASTS = 4;
      let current = toastsRef.current.filter((t) => !t.leaving);
      while (current.length >= MAX_STACKED_TOASTS) {
        const oldestUndo = current.find((t) => t.kind === "undo-delete");
        if (oldestUndo) {
          const itemId = itemIdByToastRef.current.get(oldestUndo.id);
          if (itemId) commitPendingDeleteRef.current?.(itemId);
          else removeToastNow(oldestUndo.id);
        } else {
          removeToastNow(current[0].id);
        }
        current = current.slice(1);
      }
      setToasts((prev) => [...prev, toast]);
      toastsRef.current = [...toastsRef.current, toast];
      scheduleToastTimer(toast.id, durationMs, onExpire);
    },
    [removeToastNow, scheduleToastTimer]
  );

  const showToast = useCallback(
    (message: string) => {
      const toastId = createLocalId("toast");
      pushToast({ id: toastId, kind: "info", message }, 2600, () =>
        dismissToastVisual(toastId)
      );
    },
    [dismissToastVisual, pushToast]
  );

  // A selection made before the detail chunk arrived waits on the
  // loading backdrop; if the chunk ultimately fails, say so and clear
  // the selection instead of spinning forever (next tap retries).
  useEffect(() => {
    if (!selectedItemId || DetailSheet) return;
    let cancelled = false;
    ensureDetailSheetLoaded().catch(() => {
      if (cancelled) return;
      setSelectedItemId(null);
      setDetailMorphItemId(null);
      showToast("לא הצלחנו לטעון את פרטי הפריט — נסה שוב");
    });
    return () => {
      cancelled = true;
    };
  }, [selectedItemId, DetailSheet, ensureDetailSheetLoaded, showToast]);

  // Finalize a pending deletion: the server delete happens only here, when
  // the undo window expires, the toast is dismissed/swiped, the stack cap
  // forces it, or the page hides. Exactly-once via takeForCommit.
  const commitPendingDelete = useCallback(
    (itemId: string) => {
      const entry = pendingDeleteQueueRef.current.takeForCommit(itemId);
      if (!entry) return;
      for (const [toastId, mappedItemId] of itemIdByToastRef.current) {
        if (mappedItemId === itemId) dismissToastVisual(toastId);
      }
      if (!isLiveMode) {
        revokeDemoBlobUrls(entry.item.attachments);
        return;
      }
      markLocalMutation();
      void (async () => {
        try {
          const res = await deleteVaultItemAction(itemId, entry.householdId);
          if (res.error) {
            // Restore exactly, then reconcile with server truth (covers a
            // partner having deleted/edited the item during the window).
            setItems((prev) => restorePendingDeletion(prev, entry));
            showToast(res.error);
            router.refresh();
          }
        } catch {
          setItems((prev) => restorePendingDeletion(prev, entry));
          showToast("שגיאת תקשורת במחיקת הפריט. הפריט שוחזר.");
          router.refresh();
        }
      })();
    },
    [dismissToastVisual, isLiveMode, markLocalMutation, router, setItems, showToast]
  );

  useEffect(() => {
    commitPendingDeleteRef.current = commitPendingDelete;
  }, [commitPendingDelete]);

  const handleUndoDelete = useCallback(
    (toastId: string) => {
      const itemId = itemIdByToastRef.current.get(toastId);
      dismissToastVisual(toastId);
      if (!itemId) return;
      const entry = pendingDeleteQueueRef.current.undo(itemId);
      if (!entry) return;
      // The exact parked object goes back — same id, balance, attachments.
      setItems((prev) => restorePendingDeletion(prev, entry));
      showToast("המחיקה בוטלה");
      // Reconcile with server truth in case a partner edited (or deleted)
      // the item during the undo window.
      if (isLiveMode) router.refresh();
    },
    [dismissToastVisual, isLiveMode, router, setItems, showToast]
  );

  // Locking the vault wipes local plaintext, so pending deletions are
  // cancelled (not committed): the parked decrypted item is dropped and the
  // item reappears from the server after unlock.
  const cancelPendingDeletes = useCallback(() => {
    pendingDeleteQueueRef.current.drainAll();
    for (const toastId of itemIdByToastRef.current.keys()) {
      dismissToastVisual(toastId);
    }
  }, [dismissToastVisual]);

  // Swipe/close/Esc on an undo toast finalizes the deletion immediately;
  // on an info toast it just dismisses.
  const handleDismissToast = useCallback(
    (toastId: string) => {
      const itemId = itemIdByToastRef.current.get(toastId);
      if (itemId && pendingDeleteQueueRef.current.has(itemId)) {
        commitPendingDelete(itemId);
      } else {
        dismissToastVisual(toastId);
      }
    },
    [commitPendingDelete, dismissToastVisual]
  );

  // Best-effort flush when the page goes away (tab close, household switch
  // reload): pending deletions are finalized rather than silently undone.
  // If the request is aborted by the unload, the item simply reappears on
  // next load — the failure direction is never data loss.
  useEffect(() => {
    const flushPendingDeletes = () => {
      for (const entry of pendingDeleteQueueRef.current.drainAll()) {
        if (!isLiveMode) {
          revokeDemoBlobUrls(entry.item.attachments);
        } else {
          markLocalMutation();
          void deleteVaultItemAction(entry.item.id, entry.householdId).catch(
            () => {}
          );
        }
      }
    };
    window.addEventListener("pagehide", flushPendingDeletes);
    return () => window.removeEventListener("pagehide", flushPendingDeletes);
  }, [isLiveMode, markLocalMutation]);

  const activeHouseholdId = currentMember?.householdId;
  const { isRefreshing, handleManualRefresh } = useVaultRealtime({
    isLiveMode,
    isOnline,
    isOffline,
    activeHouseholdId,
    isFormOpenRef,
    lastLocalMutationAtRef,
    onRefresh: () => router.refresh(),
    showToast,
  });
  const { pullY, progress: pullProgressValue } = usePullToRefresh(
    handleManualRefresh,
    !isOffline,
  );

  useEffect(() => {
    return () => {
      // Toast/undo timers are deliberately not cleared on unmount: clearing
      // them would strand a pending deletion (and a StrictMode remount must
      // not finalize or freeze an undoable deletion). They fire within
      // seconds; committing after unmount is the desired finalization, and
      // pagehide flushes earlier when the page itself goes away.
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const selectedItem = useMemo(
    () => items.find((item) => item.id === selectedItemId) ?? null,
    [items, selectedItemId]
  );

  const cashierItem = useMemo(() => {
    if (!cashierItemId) return null;
    const found = items.find((item) => item.id === cashierItemId);
    if (!found || !isBalanceItem(found) || !found.metadata.cardCode) return null;
    return found;
  }, [items, cashierItemId]);

  const {
    allDocumentCategories,
    allTags,
    summary,
    effectiveDocCategoryFilter,
    tabScopedTags,
    effectiveSortBy,
    visibleItems,
  } = useVaultFilters({
    items,
    todayIso,
    activeTab,
    voucherFilter,
    docCategoryFilter,
    activeTagFilter,
    searchQuery,
    sortBy,
  });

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
        hapticTick();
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

  // Optimistic delete with an undo window: the item leaves local state now,
  // but the server delete is deferred to commitPendingDelete (window expiry,
  // toast dismissal, stack cap, or pagehide). Undo restores the exact item.
  const handleDelete = async (
    id: string
  ): Promise<{ error?: string } | void> => {
    const previousIndex = items.findIndex((item) => item.id === id);
    const previousItem = previousIndex >= 0 ? items[previousIndex] : null;
    if (!previousItem) return;

    const entry = pendingDeleteQueueRef.current.begin(
      previousItem,
      previousIndex,
      activeHouseholdId
    );
    if (!entry) return;

    setItems((prev) => prev.filter((item) => item.id !== id));
    setSelectedItemId((prev) => (prev === id ? null : prev));
    setDetailMorphItemId((prev) => (prev === id ? null : prev));
    setCashierItemId((prev) => (prev === id ? null : prev));

    const toastId = createLocalId("toast-delete");
    itemIdByToastRef.current.set(toastId, id);
    pushToast(
      {
        id: toastId,
        kind: "undo-delete",
        message: previousItem.title
          ? `״${previousItem.title}״ נמחק`
          : "הפריט נמחק",
      },
      UNDO_DELETE_WINDOW_MS,
      () => commitPendingDelete(id)
    );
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

    // Expand header/dock in this same batch, before the tab indicator
    // starts gliding over their layout (see useScrollChrome).
    if (!isSameTab) {
      notifyScrollChromeTabSwitch();
      hapticTick();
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

  /**
   * Discrete list-shape changes (filter / sort / tag) animate items to
   * their new positions via View Transitions (#71). flushSync makes the
   * DOM reflect the new list before the browser snapshots it, and keeps
   * the pressed pill / sort select updating urgently. Search typing,
   * tab switches (own directional animation), realtime refresh and
   * delete/undo deliberately stay instant. Unsupported browsers and
   * reduced-motion run the same update with no animation.
   */
  const runListTransition = useCallback((update: () => void) => {
    runVaultViewTransition("list", () => flushSync(update));
  }, []);

  const handleVoucherFilterChange = useCallback(
    (filter: VoucherFilter) => {
      if (filter === voucherFilter) return;
      runListTransition(() => setVoucherFilter(filter));
    },
    [runListTransition, voucherFilter]
  );

  const handleDocCategoryChange = useCallback(
    (category: DocumentCategory | "הכל") => {
      if (category === docCategoryFilter) return;
      runListTransition(() => setDocCategoryFilter(category));
    },
    [runListTransition, docCategoryFilter]
  );

  const handleSortChange = useCallback(
    (sort: VaultSortOption) => {
      if (sort === sortBy) return;
      runListTransition(() => setSortBy(sort));
    },
    [runListTransition, sortBy]
  );

  const handleToggleTagFilter = useCallback(
    (tag: string) => {
      runListTransition(() =>
        setActiveTagFilter((prev) =>
          prev !== null && prev.toLowerCase() === tag.toLowerCase()
            ? null
            : tag
        )
      );
    },
    [runListTransition]
  );

  const handleClearTagFilter = useCallback(() => {
    if (activeTagFilter === null) return;
    runListTransition(() => setActiveTagFilter(null));
  }, [runListTransition, activeTagFilter]);

  const handleSelectTagFromSheet = useCallback((tag: string) => {
    // The sheet is closing over the list; animating cards behind its
    // exit would fight the Drawer, so this path stays instant.
    setSearchQuery("");
    setActiveTagFilter(tag);
  }, []);

  const handleSelectCard = useCallback(
    (clicked: VaultItem) => {
      // Shared-element morph (#71): the card's identity block (icon +
      // merchant + title) flies into the sheet header. Only when the
      // sheet can render synchronously (chunk loaded), the card is on
      // screen, and view transitions are allowed; otherwise the sheet
      // opens exactly as before (backdrop/slide, or instant under
      // reduced motion). The card itself stays mounted behind the
      // sheet, so its identity name is assigned imperatively here and
      // removed inside the update — the sheet header then owns the
      // name in the new snapshot, which is what pairs the morph.
      const identityEl = document.querySelector<HTMLElement>(
        `#vault-card-${CSS.escape(clicked.id)} [data-vault-identity]`
      );
      const rect = identityEl?.getBoundingClientRect();
      const onScreen =
        !!rect &&
        rect.width > 0 &&
        rect.bottom > 0 &&
        rect.top < window.innerHeight;
      if (!DetailSheet || !identityEl || !onScreen || !canRunViewTransition()) {
        setDetailMorphItemId(null);
        setSelectedItemId(clicked.id);
        return;
      }
      identityEl.style.viewTransitionName = vaultIdentityTransitionName(
        clicked.id
      );
      identityEl.style.viewTransitionClass = "vault-identity-vt";
      const started = runVaultViewTransition("detail", () => {
        identityEl.style.viewTransitionName = "";
        identityEl.style.viewTransitionClass = "";
        flushSync(() => {
          setDetailMorphItemId(clicked.id);
          setSelectedItemId(clicked.id);
        });
      });
      if (!started) {
        // Transition refused after the update ran: drop the morph
        // styling so the sheet still slides in normally.
        identityEl.style.viewTransitionName = "";
        identityEl.style.viewTransitionClass = "";
        setDetailMorphItemId(null);
      }
    },
    [DetailSheet]
  );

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
        <main id="main-content" tabIndex={-1} className="pt-safe pb-safe flex min-h-dvh items-center justify-center safe-inline-4 py-10 outline-none">
          <div className="surface-card flex w-full max-w-sm flex-col items-center gap-3 rounded-sheet p-8 text-center">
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
        <main id="main-content" tabIndex={-1} className="main-safe-inline mx-auto w-full max-w-4xl flex-1 pb-32 pt-3.5 outline-none lg:pb-12 lg:pt-5">
          {/* Pull-to-refresh indicator (issue #76) */}
          <div
            aria-hidden="true"
            data-pull-refresh-indicator=""
            className="pointer-events-none flex items-center justify-center overflow-hidden lg:hidden"
            style={{
              height: isRefreshing ? 36 : pullY,
              opacity: isRefreshing ? 1 : pullProgressValue,
              transition: pullY ? "none" : "height 240ms var(--ease-spring), opacity 200ms ease",
            }}
          >
            <RefreshCw
              className={`h-5 w-5 text-brand-text ${isRefreshing ? "animate-spin" : ""}`}
              style={
                isRefreshing
                  ? undefined
                  : { transform: `rotate(${pullProgressValue * 180}deg)` }
              }
            />
          </div>
          {isOffline && (
            <div
              id="offline-mode-banner"
              role="status"
              className="mb-3.5 flex items-center justify-between gap-3 rounded-card border border-warning/35 bg-card-solid px-3.5 py-2.5 text-xs text-warning shadow-card"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <WifiOff className="h-4 w-4 shrink-0" />
                <div className="min-w-0">
                  <span className="font-semibold">
                    מצב לא מקוון — מציג נתונים שמורים מהמכשיר
                  </span>
                  <span className="block text-caption opacity-90">
                    ברקודים, QR וקודים זמינים לקופה כרגיל
                    {formatSyncClockTime(lastSyncedAt)
                      ? ` · סונכרן בשעה ${formatSyncClockTime(lastSyncedAt)}`
                      : ""}
                  </span>
                </div>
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
              onVoucherFilterChange={handleVoucherFilterChange}
              allDocumentCategories={allDocumentCategories}
              effectiveDocCategoryFilter={effectiveDocCategoryFilter}
              onDocCategoryFilterChange={handleDocCategoryChange}
              tabScopedTags={tabScopedTags}
              activeTagFilter={activeTagFilter}
              onToggleTagFilter={handleToggleTagFilter}
              onClearTagFilter={handleClearTagFilter}
              visibleCount={visibleItems.length}
              effectiveSortBy={effectiveSortBy}
              onSortChange={handleSortChange}
              onOpenExpiry={() => setIsExpiryOpen(true)}
            />

            {/* Vault Items Grid. No filter-keyed remount (#71): cards
                keep their DOM identity across filter/sort so view
                transitions can morph them to their new positions. */}
            <div>
              {visibleItems.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3.5">
                  {visibleItems.map((item, index) => (
                    <VaultItemCard
                      key={item.id}
                      item={item}
                      index={index}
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
              ) : (
                <VaultEmptyState
                  totalItemsCount={items.length}
                  searchQuery={searchQuery}
                  activeTagFilter={activeTagFilter}
                  onClearSearch={() => setSearchQuery("")}
                  onClearTagFilter={handleClearTagFilter}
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

      {/* Modals & Sheets (lazy-loaded; detail sheet manually, see above) */}
      {selectedItem &&
        !editingItem &&
        (DetailSheet ? (
          <DetailSheet
            key={selectedItem.id}
            item={selectedItem}
            todayIso={todayIso}
            isLiveMode={isLiveMode}
            isOffline={isOffline}
            morphEnter={detailMorphItemId === selectedItem.id}
            householdId={activeHouseholdId}
            e2eeVaultKey={e2eeVaultKey}
            e2eeRsaPrivateKey={e2eeRsaPrivateKey}
            copiedItemId={copiedId}
            onClose={() => {
              setSelectedItemId(null);
              setDetailMorphItemId(null);
            }}
            onEdit={(item) => {
              if (isOffline) {
                showToast("עריכה זמינה רק עם חיבור לאינטרנט");
                return;
              }
              // Returning from edit remounts the sheet; it must slide
              // in normally, not replay the morph-enter styling.
              setDetailMorphItemId(null);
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
        ) : (
          <ModalLoadingBackdrop />
        ))}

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
            setDetailMorphItemId(null);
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
          onSelectItem={(itemId) => {
            setDetailMorphItemId(null);
            setSelectedItemId(itemId);
          }}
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
                  cancelPendingDeletes();
                  setItems([]);
                  setSelectedItemId(null);
                  setDetailMorphItemId(null);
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

      {/* Stacked toasts incl. undo-delete (z-[90], above CashierCodeModal) */}
      <ToastHost
        toasts={toasts}
        onUndo={handleUndoDelete}
        onDismiss={handleDismissToast}
        onPause={pauseToast}
        onResume={resumeToast}
      />
    </div>
  );
}
