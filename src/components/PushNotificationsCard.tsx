"use client";

import { useEffect, useState } from "react";
import {
  BellOff,
  BellRing,
  CheckCircle2,
  Loader2,
  Send,
  Smartphone,
} from "lucide-react";
import {
  sendTestPushAction,
  subscribePushAction,
  unsubscribePushAction,
} from "@/app/actions/push";

interface PushNotificationsCardProps {
  isLiveMode: boolean;
  onNotify: (message: string) => void;
}

type PushEnvState =
  | "checking"
  | "ios_browser_only"
  | "unsupported"
  | "missing_vapid"
  | "denied"
  | "ready";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

const VAPID_PUBLIC_KEY =
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";

export function PushNotificationsCard({
  isLiveMode,
  onNotify,
}: PushNotificationsCardProps) {
  const [envState, setEnvState] = useState<PushEnvState>("checking");
  const [subscription, setSubscription] = useState<PushSubscription | null>(
    null
  );
  const [busy, setBusy] = useState<"subscribing" | "unsubscribing" | "testing" | null>(
    null
  );
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function inspectPushSupport() {
      const ua = navigator.userAgent || "";
      const isIos = /iPad|iPhone|iPod/.test(ua);
      const isStandalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true;

      if (isIos && !isStandalone) {
        if (!cancelled) setEnvState("ios_browser_only");
        return;
      }

      const supported =
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window;

      if (!supported) {
        if (!cancelled) setEnvState("unsupported");
        return;
      }

      if (!VAPID_PUBLIC_KEY) {
        if (!cancelled) setEnvState("missing_vapid");
        return;
      }

      if (Notification.permission === "denied") {
        if (!cancelled) setEnvState("denied");
        return;
      }

      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const existingSub = reg ? await reg.pushManager.getSubscription() : null;
        if (!cancelled) {
          setSubscription(existingSub);
          setEnvState("ready");
        }
      } catch {
        if (!cancelled) setEnvState("ready");
      }
    }

    inspectPushSupport();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnablePush = async () => {
    if (busy) return;
    if (!isLiveMode) {
      setStatusMessage({
        kind: "error",
        text: "התראות Push פעילות רק במצב ענן מחובר עם Supabase.",
      });
      return;
    }

    setBusy("subscribing");
    setStatusMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        if (permission === "denied") setEnvState("denied");
        setStatusMessage({
          kind: "error",
          text: "לא ניתנה הרשאה לשליחת התראות במכשיר זה.",
        });
        return;
      }

      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      await navigator.serviceWorker.ready;

      let sub = await registration.pushManager.getSubscription();
      if (!sub) {
        sub = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        });
      }

      const serialized = sub.toJSON();
      if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys?.auth) {
        setStatusMessage({
          kind: "error",
          text: "המכשיר לא החזיר מפתחות התראה תקינים. נסה שוב.",
        });
        return;
      }

      const res = await subscribePushAction({
        endpoint: serialized.endpoint,
        keys: {
          p256dh: serialized.keys.p256dh,
          auth: serialized.keys.auth,
        },
        userAgent: navigator.userAgent.slice(0, 280),
      });

      if (res.error) {
        setStatusMessage({ kind: "error", text: res.error });
        return;
      }

      setSubscription(sub);
      onNotify("התראות אפליקציה הופעלו במכשיר זה!");
      setStatusMessage({
        kind: "success",
        text: "המכשיר רשום בהצלחה — תקבל התראות Push 30, 7 ו-1 ימים לפני תפוגה.",
      });
    } catch (err) {
      console.error("[PushNotificationsCard] Subscribe failed:", err);
      setStatusMessage({
        kind: "error",
        text: "הפעלת ההתראות נכשלה. ודא שהאפליקציה פתוחה מ-HTTPS או ממסך הבית.",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDisablePush = async () => {
    if (busy || !subscription) return;
    setBusy("unsubscribing");
    setStatusMessage(null);
    try {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      if (isLiveMode) {
        await unsubscribePushAction(endpoint);
      }
      setSubscription(null);
      onNotify("התראות האפליקציה כובו במכשיר זה");
    } catch {
      setStatusMessage({
        kind: "error",
        text: "כיבוי ההתראות נכשל. נסה שוב.",
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSendTestPush = async () => {
    if (busy || !subscription) return;
    setBusy("testing");
    setStatusMessage(null);
    try {
      const res = await sendTestPushAction(subscription.endpoint);
      if (res.error) {
        setStatusMessage({ kind: "error", text: res.error });
        return;
      }
      setStatusMessage({
        kind: "success",
        text: "התראת בדיקה נשלחה למכשיר! היא אמורה להופיע תוך שניות.",
      });
    } catch {
      setStatusMessage({
        kind: "error",
        text: "שגיאת תקשורת בזמן שליחת התראת הבדיקה.",
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      id="push-notifications-card"
      className="rounded-2xl border border-brand/25 bg-brand-soft/45 p-4"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-white">
          <BellRing className="h-4.5 w-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold text-ink">
              התראות אפליקציה למכשיר (Push)
            </h3>
            {subscription && (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[10px] font-bold text-success">
                <CheckCircle2 className="h-3 w-3" />
                פעיל
              </span>
            )}
          </div>

          <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
            קבל התראות אמיתיות ישירות למסך הנעילה באייפון ובדפדפן 30, 7 ו-1
            ימים לפני פג תוקף של שובר או ביטוח.
          </p>

          {envState === "ios_browser_only" && (
            <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-hairline bg-card px-3 py-2.5 text-[11px] text-ink-secondary">
              <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-brand" />
              <span>
                כדי להפעיל התראות אמיתיות באייפון, לחץ על כפתור השיתוף בספארי{" "}
                <strong className="text-ink">← הוסף למסך הבית</strong>, ופתח את{" "}
                <strong className="text-ink">הכספת המשפחתית</strong> מהאייקון
                במסך הבית.
              </span>
            </div>
          )}

          {envState === "unsupported" && (
            <p className="mt-2 text-[11px] text-ink-muted">
              הדפדפן או המכשיר הנוכחי אינם תומכים בהתראות Push.
            </p>
          )}

          {envState === "missing_vapid" && (
            <p className="mt-2 rounded-xl border border-hairline bg-card px-3 py-2 text-[11px] text-ink-secondary">
              להפעלת התראות Push בענן יש להוסיף מפתחות VAPID ב-Vercel (
              <span dir="ltr" className="font-mono text-[10px]">
                NEXT_PUBLIC_VAPID_PUBLIC_KEY
              </span>{" "}
              ו-
              <span dir="ltr" className="font-mono text-[10px]">
                VAPID_PRIVATE_KEY
              </span>
              ) ולהריץ את טבלת <span dir="ltr" className="font-mono text-[10px]">push_subscriptions</span> ב-Supabase.
            </p>
          )}

          {envState === "denied" && (
            <p className="mt-2 text-[11px] font-medium text-danger">
              ההתראות חסומות בהגדרות המכשיר/הדפדפן. יש לאפשר התראות עבור הכספת
              המשפחתית בהגדרות (Settings → Notifications) ולרענן.
            </p>
          )}

          {envState === "ready" && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {subscription ? (
                <>
                  <button
                    id="send-test-push-button"
                    type="button"
                    disabled={busy !== null}
                    onClick={handleSendTestPush}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
                  >
                    {busy === "testing" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>שלח התראת בדיקה</span>
                  </button>
                  <button
                    id="disable-push-button"
                    type="button"
                    disabled={busy !== null}
                    onClick={handleDisablePush}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-hairline bg-card px-3 text-xs font-semibold text-ink-secondary transition-colors hover:border-danger hover:text-danger disabled:opacity-50"
                  >
                    {busy === "unsubscribing" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <BellOff className="h-3.5 w-3.5" />
                    )}
                    <span>כבה</span>
                  </button>
                </>
              ) : (
                <button
                  id="enable-push-button"
                  type="button"
                  disabled={busy !== null}
                  onClick={handleEnablePush}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand px-3.5 text-xs font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-50"
                >
                  {busy === "subscribing" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <BellRing className="h-3.5 w-3.5" />
                  )}
                  <span>הפעל התראות במכשיר זה</span>
                </button>
              )}
            </div>
          )}

          {statusMessage && (
            <p
              role="status"
              className={`mt-2 text-[11px] font-medium ${
                statusMessage.kind === "success"
                  ? "text-success"
                  : "text-danger"
              }`}
            >
              {statusMessage.text}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
