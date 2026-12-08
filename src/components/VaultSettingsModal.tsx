"use client";

import { useEffect } from "react";
import {
  Download,
  FileJson,
  FileSpreadsheet,
  Monitor,
  Moon,
  ScanBarcode,
  Settings,
  Smartphone,
  Sun,
  X,
} from "lucide-react";
import { useThemePreference, type ThemePreference } from "@/lib/theme";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";
import { downloadVaultBackup } from "@/lib/vault-export";
import type { VaultItem } from "@/types/vault";

interface VaultSettingsModalProps {
  items: VaultItem[];
  onClose: () => void;
  onOpenShortcutSetup: () => void;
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

export function VaultSettingsModal({
  items,
  onClose,
  onOpenShortcutSetup,
  onNotify,
}: VaultSettingsModalProps) {
  const { preference, setPreference } = useThemePreference();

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

  return (
    <div
      id="vault-settings-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-settings-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-soft text-brand">
              <Settings className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="vault-settings-title"
                className="truncate text-base font-bold text-ink"
              >
                הגדרות וגיבוי
              </h2>
              <p className="truncate text-xs text-ink-muted">
                מצב תצוגה, ייצוא נתונים וקיצורי דרך
              </p>
            </div>
          </div>

          <button
            id="close-settings-modal"
            type="button"
            onClick={onClose}
            aria-label="סגור"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-subtle text-ink-secondary transition-colors hover:bg-hairline hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          {/* Theme Switcher */}
          <section className="rounded-2xl border border-hairline bg-canvas p-4">
            <h3 className="text-xs font-bold text-ink">ערכת נושא ותצוגה</h3>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              בחר בין תצוגה אוטומטית לפי האייפון, מצב בהיר או מצב כהה.
            </p>

            <div
              role="radiogroup"
              aria-label="בחירת ערכת נושא"
              className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl border border-hairline bg-card p-1"
            >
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
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                      active
                        ? "bg-brand text-white shadow-2xs"
                        : "text-ink-secondary hover:bg-subtle hover:text-ink"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-ink-muted">
              <ScanBarcode className="h-3.5 w-3.5 shrink-0 text-brand" />
              <span>
                תצוגת קופה (ברקוד ו-QR) נשארת תמיד על רקע לבן חד לסריקה בטוחה.
              </span>
            </div>
          </section>

          {/* One-Tap Backup Export */}
          <section className="rounded-2xl border border-hairline bg-canvas p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Download className="h-4 w-4 text-brand" />
                <span>גיבוי וייצוא הכספת</span>
              </div>
              <span className="text-[11px] text-ink-muted tabular-nums">
                {items.length} פריטים
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
              הורד עותק מקומי של כל השוברים, היתרות, הקודים והמסמכים שלך —
              לשקט נפשי (עובד גם ללא חיבור לאינטרנט).
            </p>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                id="export-csv-button"
                type="button"
                disabled={items.length === 0}
                onClick={() => handleExport("csv")}
                className="flex items-center justify-center gap-2 rounded-xl border border-hairline bg-card px-3.5 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand disabled:opacity-50"
              >
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-brand" />
                <span>ייצוא לאקסל (CSV)</span>
              </button>

              <button
                id="export-json-button"
                type="button"
                disabled={items.length === 0}
                onClick={() => handleExport("json")}
                className="flex items-center justify-center gap-2 rounded-xl border border-hairline bg-card px-3.5 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-brand hover:bg-brand-soft hover:text-brand disabled:opacity-50"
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
            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-hairline bg-canvas px-4 py-3 text-right transition-colors hover:border-brand/40 hover:bg-brand-soft/40"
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
            <span className="shrink-0 text-xs font-semibold text-brand">
              הגדר
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
