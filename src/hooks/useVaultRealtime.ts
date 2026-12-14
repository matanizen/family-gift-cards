"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export interface UseVaultRealtimeOptions {
  isLiveMode: boolean;
  isOnline: boolean;
  isOffline: boolean;
  activeHouseholdId: string | undefined;
  isFormOpenRef: MutableRefObject<boolean>;
  lastLocalMutationAtRef: MutableRefObject<number>;
  onRefresh: () => void;
  showToast: (message: string) => void;
}

export function useVaultRealtime({
  isLiveMode,
  isOnline,
  isOffline,
  activeHouseholdId,
  isFormOpenRef,
  lastLocalMutationAtRef,
  onRefresh,
  showToast,
}: UseVaultRealtimeOptions) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [realtimeReconnectTick, setRealtimeReconnectTick] = useState(0);

  const refreshTimerRef = useRef<number | null>(null);
  const lastHiddenAtRef = useRef<number>(0);
  const realtimeStatusRef = useRef<string>("INIT");
  const realtimeRetryAttemptRef = useRef<number>(0);
  const onRefreshRef = useRef(onRefresh);

  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });

  // Auto-sync when iPhone PWA resumes from background (>=5s away or dropped Realtime socket)
  // or returns from iOS Safari bfcache (`pageshow`).
  useEffect(() => {
    if (!isLiveMode || !isOnline || typeof document === "undefined") return;

    const handleResume = (forceRefresh = false) => {
      if (isFormOpenRef.current) return;
      const hiddenMs =
        lastHiddenAtRef.current > 0
          ? new Date().getTime() - lastHiddenAtRef.current
          : 0;
      const socketDisconnected = realtimeStatusRef.current !== "SUBSCRIBED";

      if (forceRefresh || hiddenMs >= 5_000 || socketDisconnected) {
        lastHiddenAtRef.current = 0;
        onRefreshRef.current();
      }
      if (socketDisconnected) {
        realtimeRetryAttemptRef.current = 0;
        setRealtimeReconnectTick((t) => t + 1);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        lastHiddenAtRef.current = new Date().getTime();
        return;
      }
      if (document.visibilityState === "visible") {
        handleResume(false);
      }
    };

    const handlePageShow = (e: PageTransitionEvent) => {
      if (e.persisted) {
        handleResume(true);
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [isLiveMode, isOnline, isFormOpenRef]);

  // Lightweight Supabase Realtime sync with bounded exponential backoff reconnect
  // so edits/spends/deletes on a partner's phone stay live even after iOS suspension.
  useEffect(() => {
    if (!isLiveMode || !isOnline || !activeHouseholdId) {
      realtimeStatusRef.current = "OFFLINE";
      return;
    }

    let cancelled = false;
    let debounceTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let supabase: ReturnType<typeof createSupabaseBrowserClient> | null = null;
    try {
      supabase = createSupabaseBrowserClient();
    } catch {
      return;
    }

    realtimeStatusRef.current = "CONNECTING";

    const scheduleRemoteRefresh = () => {
      if (new Date().getTime() - lastLocalMutationAtRef.current < 2500) {
        return;
      }
      if (isFormOpenRef.current) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (isFormOpenRef.current) return;
        onRefreshRef.current();
        showToast("הכספת עודכנה ממכשיר אחר");
      }, 600);
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer !== null) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      if (realtimeRetryAttemptRef.current >= 5) return;
      const attempt = realtimeRetryAttemptRef.current;
      realtimeRetryAttemptRef.current += 1;
      const delayMs = Math.min(30_000, 2_000 * Math.pow(2, attempt));
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        if (!cancelled) {
          setRealtimeReconnectTick((t) => t + 1);
        }
      }, delayMs);
    };

    const householdFilter = `household_id=eq.${activeHouseholdId}`;
    const channel = supabase
      .channel(
        `family-vault-live-${activeHouseholdId}-${realtimeReconnectTick}`
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "vault_items",
          filter: householdFilter,
        },
        scheduleRemoteRefresh
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "item_attachments",
          filter: householdFilter,
        },
        scheduleRemoteRefresh
      )
      .subscribe((status) => {
        if (cancelled) return;
        realtimeStatusRef.current = status;
        if (status === "SUBSCRIBED") {
          realtimeRetryAttemptRef.current = 0;
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          scheduleReconnect();
        }
      });

    return () => {
      cancelled = true;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      void supabase?.removeChannel(channel);
    };
  }, [
    activeHouseholdId,
    isLiveMode,
    isOnline,
    isFormOpenRef,
    lastLocalMutationAtRef,
    realtimeReconnectTick,
    showToast,
  ]);

  const handleManualRefresh = useCallback(() => {
    if (!isLiveMode) return;
    if (isOffline) {
      showToast("אין חיבור לאינטרנט — הסנכרון יתבצע אוטומטית כשיחזור החיבור");
      return;
    }
    setIsRefreshing(true);
    onRefreshRef.current();
    showToast("מסנכרן נתונים מהענן...");
    if (refreshTimerRef.current !== null) {
      window.clearTimeout(refreshTimerRef.current);
    }
    refreshTimerRef.current = window.setTimeout(() => {
      setIsRefreshing(false);
      refreshTimerRef.current = null;
    }, 900);
  }, [isLiveMode, isOffline, showToast]);

  useEffect(() => {
    return () => {
      if (refreshTimerRef.current !== null) {
        window.clearTimeout(refreshTimerRef.current);
      }
    };
  }, []);

  return { isRefreshing, handleManualRefresh };
}
