"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  Share2,
  Smartphone,
  Trash2,
} from "lucide-react";
import {
  createIntakeTokenAction,
  listIntakeTokensAction,
  revokeIntakeTokenAction,
  type IntakeTokenSummary,
} from "@/app/actions/intake";
import { AlertBanner, GlassButton, ModalSheet } from "@/components/ui";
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
    <ModalSheet
      open
      onClose={onClose}
      dialogId="ios-shortcut-modal"
      titleId="ios-shortcut-modal-title"
      closeButtonId="close-ios-shortcut-modal"
      title="שיתוף ישיר לאייפון (WhatsApp / SMS)"
      subtitle="שלח שובר, תמונה או PDF בלחיצה אחת מתפריט השיתוף"
      icon={<Smartphone className="h-5 w-5" />}
      maxWidth="lg"
      bodyClassName="space-y-4"
    >
      {/* Endpoint URL Card */}
      <div className="rounded-card border border-hairline/80 bg-card-solid shadow-card p-3.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-ink-secondary">
            כתובת ה-API לקיצור הדרך
          </span>
          <button
            id="copy-intake-url-button"
            type="button"
            onClick={() => handleCopy("url", endpointUrl)}
            className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-caption font-semibold text-brand-text transition-colors duration-fast ease-house hover:bg-brand-solid hover:text-white"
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
          className="mt-2 select-all break-all rounded-control border border-hairline bg-card/90 px-3 py-2 font-mono text-xs text-ink"
        >
          {endpointUrl}
        </div>
      </div>

      {/* Personal Intake Token Manager */}
      <div className="rounded-card border border-hairline/80 bg-card-solid shadow-card p-4">
        <div className="flex items-center gap-2 text-xs font-bold text-ink">
          <KeyRound className="h-4 w-4 text-brand-text" />
          <span>טוקן אישי מאובטח</span>
        </div>

        {!isLiveMode ? (
          <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
            יצירת טוקנים אישיים פעילה במצב ענן מחובר עם Supabase. לאחר התחברות,
            תוכל להנפיק כאן טוקן אישי ולבטל אותו בכל רגע.
          </p>
        ) : (
          <>
            {migrationRequired && (
              <AlertBanner variant="warning" className="mt-3 p-3">
                יש להריץ את קובץ המיגרציה{" "}
                <code dir="ltr" className="font-mono font-bold">
                  004_intake_tokens.sql
                </code>{" "}
                ב-Supabase SQL Editor כדי להפעיל טוקנים אישיים.
              </AlertBanner>
            )}

            {error && (
              <AlertBanner variant="error" showIcon={false} className="mt-3">
                {error}
              </AlertBanner>
            )}

            {revealedSecret && (
              <div className="mt-3 rounded-control border border-success/30 bg-success-soft p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-success">
                    הטוקן החדש שלך (מוצג פעם אחת בלבד!):
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy("token", revealedSecret)}
                    className="inline-flex items-center gap-1 rounded-full bg-success-solid px-3 py-1 text-caption font-semibold text-white"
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
                  className="mt-2 select-all break-all rounded-control bg-card/90 px-3 py-2 font-mono text-xs font-semibold text-ink"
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
                className="h-9 min-w-0 flex-1 rounded-full border border-hairline bg-card/90 px-3.5 text-base text-ink placeholder:text-ink-muted focus:border-brand sm:text-xs"
              />
              <GlassButton
                id="create-intake-token-button"
                type="submit"
                variant="brand"
                size="sm"
                loading={creating}
                className="shrink-0 px-4"
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                <span>הנפק טוקן</span>
              </GlassButton>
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
                        className="flex items-center justify-between gap-2 rounded-control border border-hairline/80 bg-card/90 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ink">
                            {token.label}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-caption text-ink-muted">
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
                  <p className="mt-3 text-caption text-ink-muted">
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
              <Share2 className="h-4 w-4 text-brand-text" />
              <span>הגדרה מהירה ב-Apple Shortcuts (פעם אחת, דקה אחת)</span>
            </div>
            <ol className="space-y-2 text-xs leading-relaxed text-ink-secondary">
              <li className="flex gap-2.5 rounded-control bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-solid text-caption font-bold text-white">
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
              <li className="flex gap-2.5 rounded-control bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-solid text-caption font-bold text-white">
                  2
                </span>
                <span>
                  הוסף פעולה <strong>Get Contents of URL</strong> עם הכתובת
                  שלמעלה, שיטה <strong dir="ltr">POST</strong>, וכותרת (Header):{" "}
                  <code
                    dir="ltr"
                    className="rounded-control bg-card px-1.5 py-0.5 font-mono text-caption"
                  >
                    X-Vault-Token
                  </code>{" "}
                  עם הטוקן האישי שלך.
                </span>
              </li>
              <li className="flex gap-2.5 rounded-control bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-solid text-caption font-bold text-white">
                  3
                </span>
                <span>
                  ב-Request Body בחר <strong>Form</strong> והוסף שדה אחד{" "}
                  <code
                    dir="ltr"
                    className="rounded-control bg-card px-1.5 py-0.5 font-mono text-caption"
                  >
                    file
                  </code>{" "}
                  (מסוג <strong>File</strong>) עם הערך{" "}
                  <strong>Shortcut Input</strong> — השרת מזהה אוטומטית תמונות,
                  קבצי PDF וגם הודעות וואטסאפ/SMS!
                </span>
              </li>
              <li className="flex gap-2.5 rounded-control bg-subtle/65 p-3">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-solid text-caption font-bold text-white">
                  4
                </span>
                <span>
                  הוסף <strong>Get Dictionary Value</strong> לשדה{" "}
                  <code
                    dir="ltr"
                    className="rounded-control bg-card px-1.5 py-0.5 font-mono text-caption"
                  >
                    message
                  </code>{" "}
                  ואז <strong>Show Notification</strong> — כך תקבל התראה מידית
                  כשהשובר נשמר או אם כבר קיים כפול בכספת!
                </span>
              </li>
            </ol>
          </div>
    </ModalSheet>
  );
}
