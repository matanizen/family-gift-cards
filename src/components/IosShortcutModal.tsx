"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Share2,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import {
  createIntakeTokenAction,
  listIntakeTokensAction,
  revokeIntakeTokenAction,
  type IntakeTokenSummary,
} from "@/app/actions/intake";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { formatHebrewDateTime } from "@/types/vault";

interface IosShortcutModalProps {
  isLiveMode: boolean;
  householdId?: string;
  onClose: () => void;
  onNotify: (message: string) => void;
}

const DEFAULT_APP_URL = "https://family-gift-cards.vercel.app";

export function IosShortcutModal({
  isLiveMode,
  householdId,
  onClose,
  onNotify,
}: IosShortcutModalProps) {
  const [tokens, setTokens] = useState<IntakeTokenSummary[]>([]);
  const [loading, setLoading] = useState(isLiveMode);
  const [migrationRequired, setMigrationRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"url" | "token" | null>(null);

  const endpointUrl =
    typeof window !== "undefined" &&
    window.location.origin.startsWith("https://")
      ? `${window.location.origin}/api/intake`
      : `${DEFAULT_APP_URL}/api/intake`;

  useBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (!isLiveMode) return;
    let cancelled = false;
    listIntakeTokensAction()
      .then((res) => {
        if (cancelled) return;
        if (res.migrationRequired) {
          setMigrationRequired(true);
        }
        if (res.error) {
          setError(res.error);
        } else if (res.tokens) {
          setTokens(res.tokens);
        }
      })
      .catch(() => {
        if (!cancelled) setError("טעינת הטוקנים נכשלה.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLiveMode]);

  const handleCopy = async (kind: "url" | "token", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      onNotify(kind === "url" ? "כתובת ה-API הועתקה" : "הטוקן האישי הועתק");
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === kind ? null : prev));
      }, 2000);
    } catch {
      onNotify("לא ניתן להעתיק אוטומטית — סמן והעתק ידנית");
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLiveMode || creating) return;
    setError(null);
    setCreating(true);
    try {
      const res = await createIntakeTokenAction(labelInput, householdId);
      if (res.migrationRequired) {
        setMigrationRequired(true);
      }
      if (res.error || !res.token || !res.rawSecret) {
        setError(res.error ?? "יצירת הטוקן נכשלה.");
        return;
      }
      setTokens((prev) => [res.token!, ...prev]);
      setRevealedSecret(res.rawSecret);
      setLabelInput("");
      onNotify("נוצר טוקן אישי חדש — העתק ושמור אותו בקיצור הדרך");
    } catch {
      setError("שגיאת תקשורת ביצירת הטוקן.");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    if (revokingId) return;
    setRevokingId(tokenId);
    setError(null);
    try {
      const res = await revokeIntakeTokenAction(tokenId, householdId);
      if (res.error) {
        setError(res.error);
        return;
      }
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
      onNotify("הטוקן בוטל");
    } catch {
      setError("שגיאת תקשורת בביטול הטוקן.");
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div
      id="ios-shortcut-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ios-shortcut-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
        </div>

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <Smartphone className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="ios-shortcut-modal-title"
                className="truncate text-base font-bold tracking-tight text-ink"
              >
                שיתוף ישיר לאייפון (WhatsApp / SMS)
              </h2>
              <p className="truncate text-xs text-ink-muted">
                שלח שובר, תמונה או PDF בלחיצה אחת מתפריט השיתוף
              </p>
            </div>
          </div>

          <button
            id="close-ios-shortcut-modal"
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors hover:bg-hairline hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          {/* Endpoint URL Card */}
          <div className="rounded-[22px] border border-hairline/80 bg-card/70 p-3.5 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-secondary">
                כתובת ה-API לקיצור הדרך
              </span>
              <button
                id="copy-intake-url-button"
                type="button"
                onClick={() => handleCopy("url", endpointUrl)}
                className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-[11px] font-semibold text-brand transition-colors hover:bg-brand hover:text-white"
              >
                {copiedKey === "url" ? (
                  <>
                    <Check className="h-3 w-3" />
                    הועתק
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    העתק כתובת
                  </>
                )}
              </button>
            </div>
            <div
              dir="ltr"
              className="mt-2 select-all break-all rounded-2xl border border-hairline bg-card/90 px-3 py-2 font-mono text-xs text-ink"
            >
              {endpointUrl}
            </div>
          </div>

          {/* Personal Intake Token Manager */}
          <div className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <div className="flex items-center gap-2 text-xs font-bold text-ink">
              <KeyRound className="h-4 w-4 text-brand" />
              <span>טוקן אישי מאובטח</span>
            </div>

            {!isLiveMode ? (
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                יצירת טוקנים אישיים פעילה במצב ענן מחובר עם Supabase. לאחר
                התחברות, תוכל להנפיק כאן טוקן אישי ולבטל אותו בכל רגע.
              </p>
            ) : (
              <>
                {migrationRequired && (
                  <div className="mt-3 flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning-soft p-3 text-xs text-warning">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      יש להריץ את קובץ המיגרציה{" "}
                      <code dir="ltr" className="font-mono font-bold">
                        004_intake_tokens.sql
                      </code>{" "}
                      ב-Supabase SQL Editor כדי להפעיל טוקנים אישיים.
                    </span>
                  </div>
                )}

                {error && (
                  <div
                    role="alert"
                    className="mt-3 rounded-2xl border border-danger/25 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
                  >
                    {error}
                  </div>
                )}

                {revealedSecret && (
                  <div className="mt-3 rounded-2xl border border-success/30 bg-success-soft p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-success">
                        הטוקן החדש שלך (מוצג פעם אחת בלבד!):
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy("token", revealedSecret)}
                        className="inline-flex items-center gap-1 rounded-full bg-success px-3 py-1 text-[11px] font-semibold text-white"
                      >
                        {copiedKey === "token" ? (
                          <>
                            <Check className="h-3 w-3" />
                            הועתק
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            העתק טוקן
                          </>
                        )}
                      </button>
                    </div>
                    <div
                      dir="ltr"
                      className="mt-2 select-all break-all rounded-xl bg-card/90 px-3 py-2 font-mono text-xs font-semibold text-ink"
                    >
                      {revealedSecret}
                    </div>
                  </div>
                )}

                <form
                  onSubmit={handleCreateToken}
                  className="mt-3 flex items-center gap-2"
                >
                  <input
                    id="intake-token-label-input"
                    type="text"
                    value={labelInput}
                    onChange={(e) => setLabelInput(e.target.value)}
                    placeholder="שם המכשיר (למשל: אייפון של מתן)"
                    maxLength={60}
                    className="h-9 min-w-0 flex-1 rounded-full border border-hairline bg-card/90 px-3.5 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:outline-none sm:text-xs"
                  />
                  <button
                    id="create-intake-token-button"
                    type="submit"
                    disabled={creating}
                    className="liquid-brand-btn inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-60"
                  >
                    {creating ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    <span>הנפק טוקן</span>
                  </button>
                </form>

                {loading ? (
                  <div className="mt-3 flex items-center gap-2 text-xs text-ink-muted">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    טוען טוקנים...
                  </div>
                ) : tokens.length > 0 ? (
                  <ul className="mt-3 space-y-2">
                    {tokens.map((token) => (
                      <li
                        key={token.id}
                        className="flex items-center justify-between gap-2 rounded-2xl border border-hairline/80 bg-card/90 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ink">
                            {token.label}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                            <span dir="ltr" className="font-mono">
                              {token.tokenPrefix}
                            </span>
                            <span>
                              {token.lastUsedAt
                                ? `שימוש אחרון: ${formatHebrewDateTime(token.lastUsedAt)}`
                                : "טרם נעשה שימוש"}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={revokingId === token.id}
                          onClick={() => handleRevoke(token.id)}
                          aria-label={`בטל טוקן ${token.label}`}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-danger-soft hover:text-danger disabled:opacity-50"
                        >
                          {revokingId === token.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-3 text-[11px] text-ink-muted">
                    אין עדיין טוקנים פעילים. הנפק טוקן ראשון והדבק אותו בקיצור
                    הדרך באייפון.
                  </p>
                )}
              </>
            )}
          </div>

          {/* 4-Step Apple Shortcuts Guide */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold text-ink">
              <Share2 className="h-4 w-4 text-brand" />
              <span>הגדרה מהירה ב-Apple Shortcuts (פעם אחת, דקה אחת)</span>
            </div>
            <ol className="space-y-2 text-xs leading-relaxed text-ink-secondary">
              <li className="flex gap-2.5 rounded-2xl bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
                  1
                </span>
                <span>
                  פתח את אפליקציית <strong>קיצורים (Shortcuts)</strong> באייפון,
                  צור קיצור חדש בשם <strong>&ldquo;הוסף לכספת&rdquo;</strong>{" "}
                  והפעל בהגדרות (ⓘ) את{" "}
                  <strong>הצג בגיליון השיתוף (Show in Share Sheet)</strong>{" "}
                  עבור תמונות, קבצי PDF וטקסט.
                </span>
              </li>
              <li className="flex gap-2.5 rounded-2xl bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
                  2
                </span>
                <span>
                  הוסף פעולה <strong>Get Contents of URL</strong> עם הכתובת
                  שלמעלה, שיטה <strong dir="ltr">POST</strong>, וכותרת (Header):{" "}
                  <code
                    dir="ltr"
                    className="rounded-md bg-card px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    X-Vault-Token
                  </code>{" "}
                  עם הטוקן האישי שלך.
                </span>
              </li>
              <li className="flex gap-2.5 rounded-2xl bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
                  3
                </span>
                <span>
                  ב-Request Body בחר <strong>Form</strong> והוסף שדה אחד{" "}
                  <code
                    dir="ltr"
                    className="rounded-md bg-card px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    file
                  </code>{" "}
                  (מסוג <strong>File</strong>) עם הערך{" "}
                  <strong>Shortcut Input</strong> — השרת מזהה אוטומטית תמונות,
                  קבצי PDF וגם הודעות וואטסאפ/SMS!
                </span>
              </li>
              <li className="flex gap-2.5 rounded-2xl bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand text-[11px] font-bold text-white">
                  4
                </span>
                <span>
                  הוסף <strong>Get Dictionary Value</strong> לשדה{" "}
                  <code
                    dir="ltr"
                    className="rounded-md bg-card px-1.5 py-0.5 font-mono text-[11px]"
                  >
                    message
                  </code>{" "}
                  ואז <strong>Show Notification</strong> — כך תקבל התראה מידית
                  כשהשובר נשמר או אם כבר קיים כפול בכספת!
                </span>
              </li>
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
