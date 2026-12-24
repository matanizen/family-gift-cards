"use client";

import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import {
  loadOfflineVaultSnapshot,
  saveOfflineVaultSnapshot,
} from "@/lib/offline-cache";
import {
  SNAPSHOT_DEBOUNCE_MS,
  createDebouncedController,
} from "@/lib/vault-pagination";
import type { VaultItem } from "@/types/vault";

export interface UseOfflineVaultOptions {
  isOnline: boolean;
  isOffline: boolean;
  isLiveMode: boolean;
  isE2eeMode: boolean;
  e2eeVaultKey: CryptoKey | null;
  ownerKey: string;
  items: VaultItem[];
  offlineHydratedRef: MutableRefObject<boolean>;
  preloadChunks: () => Promise<unknown>[];
  onReconnectRefresh: () => void;
  setItems: Dispatch<SetStateAction<VaultItem[]>>;
}

export function useOfflineVault({
  isOnline,
  isOffline,
  isLiveMode,
  isE2eeMode,
  e2eeVaultKey,
  ownerKey,
  items,
  offlineHydratedRef,
  preloadChunks,
  onReconnectRefresh,
  setItems,
}: UseOfflineVaultOptions) {
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [offlineReady, setOfflineReady] = useState(false);
  const wasOfflineRef = useRef(false);
  const preloadChunksRef = useRef(preloadChunks);
  const onReconnectRefreshRef = useRef(onReconnectRefresh);

  useEffect(() => {
    preloadChunksRef.current = preloadChunks;
    onReconnectRefreshRef.current = onReconnectRefresh;
  });

  // Register Service Worker for every user (enables Offline Checkout Mode even
  // without Web Push) and warm checkout-critical chunks during idle time.
  useEffect(() => {
    if (!isOnline || typeof window === "undefined") return;
    let cancelled = false;

    const collectStaticAssets = (): string[] => {
      const urls = new Set<string>();
      document
        .querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
          'script[src], link[rel="stylesheet"][href]'
        )
        .forEach((el) => {
          const raw = el instanceof HTMLScriptElement ? el.src : el.href;
          if (raw && raw.includes("/_next/static/")) {
            urls.add(raw);
          }
        });
      return Array.from(urls);
    };

    const postWarmShell = (worker: ServiceWorker | null, assetUrls: string[]) =>
      new Promise<void>((resolve) => {
        if (!worker) {
          resolve();
          return;
        }
        const channel = new MessageChannel();
        const timeout = window.setTimeout(resolve, 4000);
        channel.port1.onmessage = () => {
          window.clearTimeout(timeout);
          resolve();
        };
        worker.postMessage(
          { type: "WARM_APP_SHELL", assetUrls, forceRefreshShell: true },
          [channel.port2]
        );
      });

    const warmServiceWorker = async () => {
      if (!("serviceWorker" in navigator)) return;
      try {
        await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        const reg = await navigator.serviceWorker.ready;
        if (cancelled) return;

        // Wait briefly for clients.claim() so subsequent dynamic chunk imports
        // flow directly through the SW fetch handler and land in STATIC_CACHE.
        if (!navigator.serviceWorker.controller) {
          await new Promise<void>((resolve) => {
            const onChange = () => {
              navigator.serviceWorker.removeEventListener(
                "controllerchange",
                onChange
              );
              resolve();
            };
            navigator.serviceWorker.addEventListener(
              "controllerchange",
              onChange
            );
            window.setTimeout(() => {
              navigator.serviceWorker.removeEventListener(
                "controllerchange",
                onChange
              );
              resolve();
            }, 2000);
          });
        }
        if (cancelled) return;

        // Preload offline-capable chunks using the exact next/dynamic loaders
        // so Cashier Barcode/QR, Detail Sheet, Settings/Backup, and Reminders
        // work offline even if never opened while online.
        await Promise.allSettled(preloadChunksRef.current());
        if (cancelled) return;

        await postWarmShell(reg.active, collectStaticAssets());
        if (!cancelled) {
          setOfflineReady(true);
        }
      } catch {
        // Best-effort offline preparation
      }
    };

    const timer = window.setTimeout(() => {
      void warmServiceWorker();
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOnline]);

  const hasSavedInitialSnapshotRef = useRef(false);

  // Persist sanitized vault items to IndexedDB whenever genuinely online so
  // offline reloads always recover the latest codes, PINs, and balances.
  // First snapshot writes immediately for instant offline readiness; subsequent
  // bursts (rapid edits, pagination loads, realtime patches, E2EE decryption)
  // are debounced (800ms) and flushed immediately if the tab hides.
  useEffect(() => {
    if (!isOnline || (typeof navigator !== "undefined" && !navigator.onLine)) {
      return;
    }
    if (
      isE2eeMode &&
      (!e2eeVaultKey || items.some((it) => Boolean(it.e2eePayload)))
    ) {
      return;
    }
    let cancelled = false;
    const persistNow = () => {
      hasSavedInitialSnapshotRef.current = true;
      void saveOfflineVaultSnapshot(ownerKey, items, {
        isE2eeMode,
        e2eeVaultKey,
      }).then((savedAt) => {
        if (!cancelled && savedAt) {
          setLastSyncedAt(savedAt);
        }
      });
    };

    if (!hasSavedInitialSnapshotRef.current) {
      persistNow();
      return () => {
        cancelled = true;
      };
    }

    const debouncer = createDebouncedController(SNAPSHOT_DEBOUNCE_MS);
    debouncer.schedule(persistNow);

    const handleVisibilityHide = () => {
      if (document.visibilityState === "hidden") {
        debouncer.flush();
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityHide);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityHide);
      }
      debouncer.cancel();
    };
  }, [isOnline, isE2eeMode, e2eeVaultKey, ownerKey, items]);

  // When offline (e.g. cold-opening cached PWA shell in a zero-signal mall),
  // hydrate items from the latest IndexedDB snapshot instead of stale HTML.
  useEffect(() => {
    const actuallyOffline =
      isOffline || (typeof navigator !== "undefined" && !navigator.onLine);
    if (actuallyOffline) {
      wasOfflineRef.current = true;
      if (isE2eeMode && !e2eeVaultKey) {
        return;
      }
      let cancelled = false;
      void loadOfflineVaultSnapshot(ownerKey, {
        isE2eeMode,
        e2eeVaultKey,
      }).then((snapshot) => {
        if (!cancelled && snapshot) {
          offlineHydratedRef.current = true;
          setItems(snapshot.items);
          setLastSyncedAt(snapshot.savedAt);
        }
      });
      return () => {
        cancelled = true;
      };
    }

    offlineHydratedRef.current = false;
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      if (isLiveMode) {
        onReconnectRefreshRef.current();
      }
    }
  }, [
    isOffline,
    isLiveMode,
    isE2eeMode,
    e2eeVaultKey,
    ownerKey,
    offlineHydratedRef,
    setItems,
  ]);

  return { lastSyncedAt, offlineReady };
}
