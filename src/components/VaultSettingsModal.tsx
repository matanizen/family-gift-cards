"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileJson,
  FileSpreadsheet,
  HardDrive,
  Home,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  Monitor,
  Moon,
  Pencil,
  Plus,
  ScanBarcode,
  Settings,
  Share2,
  Shield,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteHouseholdAction,
  getHouseholdUsageSummaryAction,
  leaveHouseholdAction,
  renameHouseholdAction,
  switchHouseholdAction,
} from "@/app/actions/household";
import type { FamilyMember, HouseholdSummary } from "@/lib/auth";
import { clearHouseholdVaultKey } from "@/lib/crypto/e2ee-keystore";
import { buildRecommendAppWhatsAppUrl } from "@/lib/invite-utils";
import {
  clearOfflinePagesCache,
  clearOfflineVaultCache,
  reloadToAppPath,
} from "@/lib/offline-cache";
import { useThemePreference, type ThemePreference } from "@/lib/theme";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { downloadVaultBackup } from "@/lib/vault-export";
import type { VaultItem } from "@/types/vault";

interface VaultSettingsModalProps {
  items: VaultItem[];
  isLiveMode?: boolean;
  currentMember?: FamilyMember | null;
  households?: HouseholdSummary[];
  onClose: () => void;
  onOpenShortcutSetup: () => void;
  onOpenE2eeUpgrade?: () => void;
  onLockE2eeDevice?: () => void;
  onNotify: (message: string) => void;
}

const THEME_OPTIONS: {
  id: ThemePreference;
  label: string;
  icon: typeof Monitor;
}[] = [
  { id: "system", label: "אוטומטי", icon: Monitor },
  { id: "light", label: "בהיר", icon: Sun },
  { id: "dark", label: "כהה", icon: Moon },
];

const INPUT_CLASS =
  "block h-10 w-full min-w-0 max-w-full appearance-none rounded-2xl border border-hairline bg-card/85 px-3 text-base text-ink placeholder:text-ink-muted focus:border-brand focus:bg-card focus:outline-none sm:text-xs";

function formatMbLabel(bytes: number): string {
  const mb = Math.max(0, bytes) / (1024 * 1024);
  return mb >= 100 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export function VaultSettingsModal({
  items,
  isLiveMode = false,
  currentMember = null,
  households = [],
  onClose,
  onOpenShortcutSetup,
  onOpenE2eeUpgrade,
  onLockE2eeDevice,
  onNotify,
}: VaultSettingsModalProps) {
  const router = useRouter();
  const { preference, setPreference } = useThemePreference();

  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [vaultNameDraft, setVaultNameDraft] = useState(
    currentMember?.householdName ?? ""
  );
  const [renaming, setRenaming] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [showDeleteBox, setShowDeleteBox] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingVault, setDeletingVault] = useState(false);
  const [householdError, setHouseholdError] = useState<string | null>(null);
  const [copiedAppLink, setCopiedAppLink] = useState(false);
  const [usage, setUsage] = useState<{
    aiUsedToday: number;
    aiDailyLimit: number;
    storageUsedBytes: number;
    storageQuotaBytes: number;
  } | null>(null);

  const isBusy =
    switchingId !== null || renaming || leaving || deletingVault;
  const isAdmin = currentMember?.role === "admin";
  const appOrigin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://family-gift-cards.vercel.app";
  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  useBodyScrollLock(true);

  useEffect(() => {
    if (!isLiveMode || !currentMember) return;
    let cancelled = false;
    void getHouseholdUsageSummaryAction().then((res) => {
      if (
        !cancelled &&
        res.aiDailyLimit !== undefined &&
        res.storageQuotaBytes !== undefined
      ) {
        setUsage({
          aiUsedToday: res.aiUsedToday ?? 0,
          aiDailyLimit: res.aiDailyLimit,
          storageUsedBytes: res.storageUsedBytes ?? 0,
          storageQuotaBytes: res.storageQuotaBytes,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveMode, currentMember]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose, isBusy]);

  const handleCopyRecommendLink = async () => {
    try {
      await navigator.clipboard.writeText(appOrigin);
      setCopiedAppLink(true);
      onNotify("קישור האפליקציה הועתק — כל חבר יקבל כספת פרטית משלו!");
      window.setTimeout(() => setCopiedAppLink(false), 2500);
    } catch {
      onNotify("לא ניתן להעתיק אוטומטית — נסה לשתף בוואטסאפ");
    }
  };

  const handleNativeRecommendShare = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: "הכספת המשפחתית",
        text: 'אפליקציה חינמית ומאובטחת לניהול שוברי מתנה, זיכויים ומסמכים של המשפחה — פתח כספת פרטית משלך:',
        url: appOrigin,
      });
    } catch {
      // Dismissed by user
    }
  };

  const handleExport = (format: "csv" | "json") => {
    try {
      downloadVaultBackup(items, format);
      onNotify(
        format === "csv"
          ? `קובץ אקסל (CSV) הורד (${items.length} פריטים)`
          : `גיבוי JSON מלא הורד (${items.length} פריטים)`
      );
    } catch {
      onNotify("ייצוא הגיבוי נכשל. נסה שוב.");
    }
  };

  const handleSwitchHousehold = async (target: HouseholdSummary) => {
    if (isBusy || target.id === currentMember?.householdId) return;
    setHouseholdError(null);
    setSwitchingId(target.id);
    try {
      const res = await switchHouseholdAction(target.id);
      if (res.error) {
        setHouseholdError(res.error);
        return;
      }
      await clearOfflinePagesCache();
      onNotify(`עברת אל "${target.name}"`);
      onClose();
      reloadToAppPath("/");
    } catch {
      setHouseholdError("החלפת הכספת נכשלה. בדוק את החיבור ונסה שוב.");
    } finally {
      setSwitchingId(null);
    }
  };

  const handleRenameHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy || !currentMember) return;
    const trimmed = vaultNameDraft.trim();
    if (trimmed === currentMember.householdName.trim()) return;
    setHouseholdError(null);
    setRenaming(true);
    try {
      const res = await renameHouseholdAction({
        name: trimmed,
        expectedHouseholdId: currentMember.householdId,
      });
      if (res.error) {
        setHouseholdError(res.error);
        return;
      }
      if (res.name) {
        setVaultNameDraft(res.name);
      }
      onNotify(`שם הכספת עודכן ל-"${res.name}"`);
      router.refresh();
    } catch {
      setHouseholdError("שינוי שם הכספת נכשל. נסה שוב.");
    } finally {
      setRenaming(false);
    }
  };

  const handleLeaveHousehold = async () => {
    if (isBusy) return;
    setHouseholdError(null);
    setLeaving(true);
    try {
      const res = await leaveHouseholdAction(currentMember?.householdId);
      if (res.error) {
        setHouseholdError(res.error);
        setConfirmLeave(false);
        return;
      }
      if (currentMember) {
        await Promise.allSettled([
          clearHouseholdVaultKey(currentMember.householdId, currentMember.email),
          clearOfflineVaultCache(),
        ]);
      }
      onNotify("עזבת את הכספת בהצלחה");
      onClose();
      if (res.hasRemainingVaults) {
        reloadToAppPath("/");
      } else {
        reloadToAppPath("/onboarding");
      }
    } catch {
      setHouseholdError("עזיבת הכספת נכשלה. נסה שוב.");
    } finally {
      setLeaving(false);
    }
  };

  const handleDeleteHousehold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;
    setHouseholdError(null);
    setDeletingVault(true);
    try {
      const res = await deleteHouseholdAction({
        confirmName: deleteConfirmText,
        expectedHouseholdId: currentMember?.householdId,
      });
      if (res.error) {
        setHouseholdError(res.error);
        return;
      }
      if (currentMember) {
        await Promise.allSettled([
          clearHouseholdVaultKey(currentMember.householdId, currentMember.email),
          clearOfflineVaultCache(),
        ]);
      }
      onNotify("הכספת וכל הנתונים נמחקו לצמיתות");
      onClose();
      if (res.hasRemainingVaults) {
        reloadToAppPath("/");
      } else {
        reloadToAppPath("/onboarding");
      }
    } catch {
      setHouseholdError("מחיקת הכספת נכשלה. נסה שוב.");
    } finally {
      setDeletingVault(false);
    }
  };

  return (
    <div
      id="vault-settings-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-settings-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={() => {
        if (!isBusy) onClose();
      }}
    >
      <div
        className="liquid-sheet animate-sheet-up pb-safe flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[32px] sm:rounded-[32px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-ink-muted/30" />
        </div>

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline/80 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <Settings className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="vault-settings-title"
                className="truncate text-base font-bold tracking-tight text-ink"
              >
                הגדרות וגיבוי
              </h2>
              <p className="truncate text-xs text-ink-muted">
                {isLiveMode && currentMember
                  ? currentMember.householdName
                  : "מצב תצוגה, ייצוא נתונים וקיצורי דרך"}
              </p>
            </div>
          </div>

          <button
            id="close-settings-modal"
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="סגור"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle/90 text-ink-secondary transition-colors hover:bg-hairline hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          {/* Household Switcher & Management (Live Mode) */}
          {isLiveMode && currentMember && (
            <section className="space-y-3 rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                  <Home className="h-4 w-4 text-brand" />
                  <span>הכספות המשפחתיות שלי</span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-semibold text-brand">
                  <Lock className="h-3 w-3" />
                  {currentMember.encryptionMode === "e2ee"
                    ? "הצפנה מקצה לקצה"
                    : "מוצפן AES-256"}
                </span>
              </div>

              {/* Vault Switcher List */}
              {households.length > 0 && (
                <div className="space-y-1.5">
                  {households.map((vault) => {
                    const isActive = vault.id === currentMember.householdId;
                    const isSwitching = switchingId === vault.id;
                    return (
                      <button
                        key={vault.id}
                        type="button"
                        disabled={isBusy || isActive}
                        onClick={() => handleSwitchHousehold(vault)}
                        className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-right transition-colors ${
                          isActive
                            ? "border-brand/40 bg-brand-soft/60 text-ink"
                            : "border-hairline/80 bg-card/80 text-ink-secondary hover:border-brand/30 hover:text-ink"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-xs font-bold">
                            {vault.name}
                          </span>
                          {vault.role === "admin" && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
                              <Shield className="h-2.5 w-2.5 text-brand" />
                              מנהל
                            </span>
                          )}
                        </div>
                        {isSwitching ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-brand" />
                        ) : isActive ? (
                          <Check className="h-4 w-4 shrink-0 text-brand" />
                        ) : (
                          <span className="shrink-0 text-[11px] font-semibold text-brand">
                            עבור
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              <Link
                href="/onboarding?mode=new"
                onClick={onClose}
                className="flex items-center justify-center gap-1.5 rounded-full border border-dashed border-brand/40 bg-brand-soft/25 px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft/50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>צור או הצטרף לכספת נוספת</span>
              </Link>

              {/* Rename Vault (Admin Only) */}
              {isAdmin && (
                <form
                  onSubmit={handleRenameHousehold}
                  className="space-y-1.5 border-t border-hairline/70 pt-3"
                >
                  <label
                    htmlFor="rename-vault-input"
                    className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-secondary"
                  >
                    <Pencil className="h-3 w-3 text-brand" />
                    <span>שינוי שם הכספת הנוכחית</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="rename-vault-input"
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={vaultNameDraft}
                      onChange={(e) => setVaultNameDraft(e.target.value)}
                      className={INPUT_CLASS}
                    />
                    <button
                      type="submit"
                      disabled={
                        isBusy ||
                        vaultNameDraft.trim().length < 2 ||
                        vaultNameDraft.trim() ===
                          currentMember.householdName.trim()
                      }
                      className="liquid-brand-btn flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold disabled:opacity-50"
                    >
                      {renaming && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>שמור</span>
                    </button>
                  </div>
                </form>
              )}

              {householdError && (
                <p
                  role="alert"
                  className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
                >
                  {householdError}
                </p>
              )}

              {/* Security & Zero-Knowledge E2EE Upgrade / Lock */}
              <div className="space-y-2 border-t border-hairline/70 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-ink-secondary">
                    רמת אבטחת נתונים
                  </span>
                  <span className="text-[11px] font-bold text-brand">
                    {currentMember.encryptionMode === "e2ee"
                      ? "Zero-Knowledge (מקצה לקצה)"
                      : "הצפנת מעטפה AES-256"}
                  </span>
                </div>

                {currentMember.encryptionMode === "e2ee" ? (
                  <div className="space-y-2">
                    <p className="text-[11px] leading-relaxed text-ink-muted">
                      כל הפריטים, הקודים והקבצים המצורפים מוצפנים בדפדפן בלבד.
                    </p>
                    {onLockE2eeDevice && (
                      <button
                        id="settings-lock-e2ee-button"
                        type="button"
                        disabled={isBusy}
                        onClick={onLockE2eeDevice}
                        className="flex w-full items-center justify-center gap-1.5 rounded-full border border-hairline bg-card/90 py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand disabled:opacity-50"
                      >
                        <Lock className="h-3.5 w-3.5 text-brand" />
                        <span>נעל כספת במכשיר זה</span>
                      </button>
                    )}
                  </div>
                ) : (
                  isAdmin &&
                  onOpenE2eeUpgrade && (
                    <div className="space-y-2">
                      <p className="text-[11px] leading-relaxed text-ink-muted">
                        רוצה שגם שרת האפליקציה לא יוכל לקרוא שמות שוברים, קודים
                        או תמונות? שדרג להצפנה מקצה לקצה עם מפתח שחזור אישי.
                      </p>
                      <button
                        id="settings-upgrade-e2ee-button"
                        type="button"
                        disabled={isBusy}
                        onClick={onOpenE2eeUpgrade}
                        className="flex w-full items-center justify-center gap-1.5 rounded-full border border-brand/35 bg-brand-soft/45 py-2 text-xs font-semibold text-brand transition-colors hover:bg-brand-soft disabled:opacity-50"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>שדרג להצפנה מקצה לקצה (Zero-Knowledge)</span>
                      </button>
                    </div>
                  )
                )}
              </div>
            </section>
          )}

          {/* Theme Switcher */}
          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <h3 className="text-xs font-bold text-ink">ערכת נושא ותצוגה</h3>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              בחר בין תצוגה אוטומטית לפי האייפון, מצב בהיר או מצב כהה.
            </p>

            <div
              role="radiogroup"
              aria-label="בחירת ערכת נושא"
              className="mt-3 rounded-full bg-subtle/85 p-1"
            >
              <div className="relative grid grid-cols-3">
                <span
                  aria-hidden="true"
                  className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/3 rounded-full"
                  style={{
                    transform: `translate3d(${
                      Math.max(
                        0,
                        THEME_OPTIONS.findIndex((opt) => opt.id === preference)
                      ) * -100
                    }%, 0, 0)`,
                  }}
                />
                {THEME_OPTIONS.map(({ id, label, icon: Icon }) => {
                  const active = preference === id;
                  return (
                    <button
                      key={id}
                      id={`theme-option-${id}`}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setPreference(id)}
                      className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-semibold transition-colors duration-200 ${
                        active
                          ? "text-brand"
                          : "text-ink-secondary hover:text-ink"
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex items-center gap-1.5 text-[11px] text-ink-muted">
              <ScanBarcode className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span>
                תצוגת קופה (ברקוד ו-QR) נשארת תמיד על רקע לבן חד לסריקה בטוחה.
              </span>
            </div>
          </section>

          {/* One-Tap Backup Export */}
          <section className="rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Download className="h-4 w-4 text-brand" />
                <span>גיבוי וייצוא הכספת</span>
              </div>
              <span className="rounded-full bg-subtle/80 px-2.5 py-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                {items.length} פריטים
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
              הורד עותק מקומי של כל השוברים, היתרות, הקודים והמסמכים שלך —
              לשקט נפשי (עובד גם ללא חיבור לאינטרנט).
            </p>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                id="export-csv-button"
                type="button"
                disabled={items.length === 0}
                onClick={() => handleExport("csv")}
                className="flex items-center justify-center gap-2 rounded-full border border-hairline bg-card/90 px-4 py-2.5 text-xs font-semibold text-ink transition-all hover:border-brand hover:bg-brand-soft hover:text-brand active:scale-[0.98] disabled:opacity-50"
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-brand" />
                <span>ייצוא לאקסל (CSV)</span>
              </button>

              <button
                id="export-json-button"
                type="button"
                disabled={items.length === 0}
                onClick={() => handleExport("json")}
                className="flex items-center justify-center gap-2 rounded-full border border-hairline bg-card/90 px-4 py-2.5 text-xs font-semibold text-ink transition-all hover:border-brand hover:bg-brand-soft hover:text-brand active:scale-[0.98] disabled:opacity-50"
              >
                <FileJson className="h-4 w-4 shrink-0 text-brand" />
                <span>גיבוי מלא (JSON)</span>
              </button>
            </div>
          </section>

          {/* Quick Jump to iPhone Share Shortcut */}
          <button
            id="settings-open-shortcut-button"
            type="button"
            onClick={onOpenShortcutSetup}
            className="flex w-full items-center justify-between gap-3 rounded-[22px] border border-hairline/80 bg-card/70 px-4 py-3.5 text-right backdrop-blur-sm transition-colors hover:border-brand/40 hover:bg-brand-soft/45"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <Smartphone className="h-4.5 w-4.5 shrink-0 text-brand" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-ink">
                  שיתוף ישיר מהאייפון (Shortcuts)
                </div>
                <div className="text-[11px] text-ink-muted">
                  ניהול טוקנים והגדרת הוספה בלחיצה מוואטסאפ/SMS
                </div>
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
              הגדר
            </span>
          </button>

          {/* Household Usage & Quotas (Live Mode) */}
          {isLiveMode && usage && (
            <section
              id="settings-usage-quotas"
              className="space-y-3 rounded-[22px] border border-hairline/80 bg-card/70 p-4 backdrop-blur-sm"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <HardDrive className="h-4 w-4 text-brand" />
                <span>שימוש ומכסות הכספת</span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-ink-secondary">נפח אחסון קבצים</span>
                  <span dir="ltr" className="font-mono font-semibold text-ink">
                    {formatMbLabel(usage.storageUsedBytes)} /{" "}
                    {formatMbLabel(usage.storageQuotaBytes)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-subtle">
                  <div
                    className="h-full rounded-full bg-brand transition-all duration-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (usage.storageUsedBytes /
                            Math.max(1, usage.storageQuotaBytes)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-subtle/70 px-3 py-2 text-[11px]">
                <span className="flex items-center gap-1.5 text-ink-secondary">
                  <Sparkles className="h-3.5 w-3.5 text-brand" />
                  <span>סריקות AI היום</span>
                </span>
                <span className="font-bold text-ink tabular-nums">
                  {usage.aiUsedToday} / {usage.aiDailyLimit}
                </span>
              </div>
            </section>
          )}

          {/* Recommend a Friend (Shares standalone app URL — never sender's private vault!) */}
          <section
            id="settings-recommend-friend"
            className="space-y-2.5 rounded-[22px] border border-brand/20 bg-brand-soft/30 p-4 backdrop-blur-sm"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
              <Sparkles className="h-4 w-4 text-brand" />
              <span>המלץ לחברים ומשפחות אחרות</span>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-secondary">
              שתף את האפליקציה עם חברים — כל משפחה מקבלת כספת פרטית ומבודדת
              משלה, ללא כל גישה לכספת שלך.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <a
                id="recommend-friend-whatsapp"
                href={buildRecommendAppWhatsAppUrl(appOrigin)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#25D366] px-3.5 py-2 text-xs font-bold text-white shadow-xs transition-opacity hover:opacity-90"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span>שתף בוואטסאפ</span>
              </a>
              <button
                id="recommend-friend-copy"
                type="button"
                onClick={handleCopyRecommendLink}
                className="inline-flex items-center justify-center gap-1.5 rounded-full border border-hairline bg-card/90 px-3.5 py-2 text-xs font-semibold text-ink hover:border-brand hover:text-brand"
              >
                {copiedAppLink ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{copiedAppLink ? "הועתק!" : "העתק קישור"}</span>
              </button>
              {canNativeShare && (
                <button
                  type="button"
                  onClick={handleNativeRecommendShare}
                  aria-label="שתף אפליקציה"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-card/90 text-ink-secondary hover:border-brand hover:text-brand"
                >
                  <Share2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </section>

          {/* Danger Zone: Leave / Delete Vault (Live Mode) */}
          {isLiveMode && currentMember && (
            <section className="space-y-2.5 rounded-[22px] border border-danger/20 bg-danger-soft/30 p-4">
              <div className="flex items-center gap-1.5 text-xs font-bold text-danger">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>אזור מתקדם — עזיבה או מחיקת כספת</span>
              </div>

              {/* Leave Vault */}
              {!confirmLeave ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setConfirmLeave(true);
                    setShowDeleteBox(false);
                    setHouseholdError(null);
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-full border border-danger/30 bg-card/85 px-3.5 py-2 text-xs font-semibold text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>עזוב את הכספת הזו</span>
                </button>
              ) : (
                <div className="space-y-2 rounded-2xl border border-danger/30 bg-card/90 p-3 text-xs">
                  <p className="text-ink-secondary">
                    לאחר עזיבת &quot;{currentMember.householdName}&quot; לא תוכל
                    לצפות בפריטים שבה עד שתוזמן מחדש. להמשיך?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={leaving}
                      onClick={() => setConfirmLeave(false)}
                      className="flex-1 rounded-full border border-hairline bg-card py-1.5 text-xs font-semibold text-ink-secondary"
                    >
                      ביטול
                    </button>
                    <button
                      type="button"
                      disabled={leaving}
                      onClick={handleLeaveHousehold}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-full bg-danger py-1.5 text-xs font-semibold text-white disabled:opacity-60"
                    >
                      {leaving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>אשר עזיבה</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Permanent Delete Vault (Admin Only) */}
              {isAdmin &&
                (!showDeleteBox ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setShowDeleteBox(true);
                      setConfirmLeave(false);
                      setDeleteConfirmText("");
                      setHouseholdError(null);
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-full bg-danger/10 px-3.5 py-2 text-xs font-semibold text-danger transition-colors hover:bg-danger hover:text-white disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>מחק כספת וכל הנתונים לצמיתות</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleDeleteHousehold}
                    className="space-y-2.5 rounded-2xl border border-danger/40 bg-card/95 p-3 text-xs"
                  >
                    <p className="font-semibold text-danger">
                      פעולה בלתי הפיכה! כל השוברים, הקבצים המצורפים וחברי המשפחה
                      בכספת זו יימחקו מיידית.
                    </p>
                    <p className="text-[11px] text-ink-secondary">
                      לאישור, הקלד בדיוק את שם הכספת:{" "}
                      <strong className="text-ink">
                        {currentMember.householdName}
                      </strong>
                    </p>
                    <input
                      type="text"
                      required
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder={currentMember.householdName}
                      className={INPUT_CLASS}
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={deletingVault}
                        onClick={() => setShowDeleteBox(false)}
                        className="flex-1 rounded-full border border-hairline bg-card py-1.5 text-xs font-semibold text-ink-secondary"
                      >
                        ביטול
                      </button>
                      <button
                        type="submit"
                        disabled={
                          deletingVault ||
                          deleteConfirmText.trim() !==
                            currentMember.householdName.trim()
                        }
                        className="inline-flex flex-1 items-center justify-center gap-1 rounded-full bg-danger py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {deletingVault && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        <span>מחק לצמיתות</span>
                      </button>
                    </div>
                  </form>
                ))}
            </section>
          )}

          {/* Privacy & Terms Footer Links */}
          <footer className="flex items-center justify-center gap-4 pt-1 text-xs text-ink-muted">
            <Link
              id="settings-privacy-link"
              href="/privacy"
              onClick={onClose}
              className="transition-colors hover:text-brand hover:underline"
            >
              מדיניות פרטיות
            </Link>
            <span aria-hidden="true">•</span>
            <Link
              id="settings-terms-link"
              href="/terms"
              onClick={onClose}
              className="transition-colors hover:text-brand hover:underline"
            >
              תנאי שימוש
            </Link>
          </footer>
        </div>
      </div>
    </div>
  );
}
