"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Maximize2,
  Minimize2,
  QrCode,
  ScanBarcode,
  Sun,
  X,
} from "lucide-react";
import {
  CheckoutCodeSvg,
  type CheckoutCodeFormat,
} from "@/components/CheckoutCodeSvg";
import {
  canEncodeCode128,
  formatCodeForDictation,
  hasCodeSeparators,
  stripCodeSeparators,
} from "@/lib/checkout-codes";
import { Dialog, DialogShell } from "@/components/ui/ModalShell";
import { onTabListKeyDown } from "@/components/ui/keyboardPatterns";
import { formatMoney, type BalanceVaultItem } from "@/types/vault";

interface CashierCodeModalProps {
  item: BalanceVaultItem;
  code: string;
  pinCode?: string;
  initialFormat?: CheckoutCodeFormat;
  isCopied: boolean;
  onCopyCode: (id: string, value: string) => void;
  onClose: () => void;
}

interface ScreenWakeLockSentinel {
  release: () => Promise<void>;
}

/**
 * "Show to Cashier" checkout modal. Chrome follows the theme (tokens,
 * dark mode included); only the code surface itself stays pure white
 * (--surface-code) in both modes for scanner quiet zones.
 * Keeps the screen awake via the Screen Wake Lock API (where supported), renders
 * crisp vector Code 128 & QR codes with full quiet zones, offers 1-tap full-screen
 * landscape stretching for borderline 2D scanners, groups long numeric codes into
 * 4-digit chunks for paper-only 1D laser cashier fallback, and shows PIN/CVV right
 * underneath for fast checkout.
 */
export function CashierCodeModal({
  item,
  code,
  pinCode,
  initialFormat = "barcode",
  isCopied,
  onCopyCode,
  onClose,
}: CashierCodeModalProps) {
  const supportsBarcode = canEncodeCode128(code);
  const [format, setFormat] = useState<CheckoutCodeFormat>(
    initialFormat === "barcode" && supportsBarcode ? "barcode" : "qr"
  );
  const [stripSeparators, setStripSeparators] = useState(false);
  const [isLandscape, setIsLandscape] = useState(false);

  const hasSeparators = hasCodeSeparators(code);
  const strippedCode = hasSeparators ? stripCodeSeparators(code) : code;
  const activeCode =
    stripSeparators && strippedCode.length > 0 ? strippedCode : code;
  const groupedCode = formatCodeForDictation(activeCode);
  const activeSupportsBarcode = canEncodeCode128(activeCode);
  const effectiveFormat: CheckoutCodeFormat =
    format === "barcode" && activeSupportsBarcode ? "barcode" : "qr";

  // Escape exits the landscape overlay first, then closes the modal.
  const handleEscapeIntercept = useCallback(() => {
    if (isLandscape) {
      setIsLandscape(false);
      return true;
    }
    return false;
  }, [isLandscape]);

  // Keep screen awake while standing in the checkout line (best-effort)
  useEffect(() => {
    let sentinel: ScreenWakeLockSentinel | null = null;
    let released = false;

    const requestLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: "screen") => Promise<ScreenWakeLockSentinel> };
        };
        if (!nav.wakeLock || released) return;
        sentinel = await nav.wakeLock.request("screen");
      } catch {
        // Unsupported or blocked by battery-saver mode — fail silently
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void requestLock();
      }
    };

    void requestLock();
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      released = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, []);

  return (
    <DialogShell
      ariaLabelledBy="cashier-modal-title"
      onClose={onClose}
      onEscapeIntercept={handleEscapeIntercept}
      zIndexClass="z-[70]"
      dialogId="cashier-code-modal"
      backdropClassName="modal-backdrop--strong"
      viewportClassName="items-center justify-center p-3 sm:p-6"
      popupClassName="flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-sheet bg-card-solid text-ink shadow-overlay"
    >
      {({ requestClose }) => (
        <>
        {/* Top Bar: Merchant, Balance & Close */}
        <div className="flex items-start justify-between gap-3 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-xs type-title text-ink-muted">
                {item.merchantOrIssuer}
              </span>
              <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs type-action text-brand-text tabular-nums">
                {formatMoney(
                  item.metadata.remainingBalance,
                  item.metadata.currency
                )}
              </span>
            </div>
            <Dialog.Title
              id="cashier-modal-title"
              className="mt-0.5 truncate text-base type-title text-ink"
            >
              {item.title}
            </Dialog.Title>
          </div>

          <button
            id="close-cashier-modal"
            type="button"
            onClick={requestClose}
            aria-label="סגור תצוגת קופה"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-control text-ink-secondary transition-colors duration-fast ease-house hover:bg-hairline hover:text-ink"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable scanning surface (themed chrome, white code box) */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          {/* Format Toggle: Barcode vs QR with Gliding Pill Indicator */}
          <div
            role="tablist"
            onKeyDown={onTabListKeyDown}
            aria-label="פורמט סריקה"
            className="rounded-full bg-control p-1"
          >
            <div className="relative grid grid-cols-2">
              <span
                aria-hidden="true"
                className="liquid-tab-indicator-cashier pointer-events-none absolute inset-y-0 right-0 w-1/2 rounded-full"
                style={{
                  transform: `translate3d(${
                    effectiveFormat === "barcode" ? 0 : -100
                  }%, 0, 0)`,
                }}
              />
              <button
                id="cashier-mode-barcode"
                type="button"
                role="tab"
                aria-selected={effectiveFormat === "barcode"}
                tabIndex={effectiveFormat === "barcode" ? 0 : -1}
                disabled={!activeSupportsBarcode}
                onClick={() => setFormat("barcode")}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs type-action transition-colors duration-base ease-house disabled:opacity-disabled ${
                  effectiveFormat === "barcode"
                    ? "text-ink"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                <ScanBarcode className="h-4 w-4" />
                <span>ברקוד (Code 128)</span>
              </button>
              <button
                id="cashier-mode-qr"
                type="button"
                role="tab"
                aria-selected={effectiveFormat === "qr"}
                tabIndex={effectiveFormat === "qr" ? 0 : -1}
                onClick={() => setFormat("qr")}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs type-action transition-colors duration-base ease-house ${
                  effectiveFormat === "qr"
                    ? "text-ink"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                <QrCode className="h-4 w-4" />
                <span>קוד QR</span>
              </button>
            </div>
          </div>

          {/* Pure-white code box in both modes (scanner quiet zone) */}
          <div
            id="cashier-code-surface"
            className="rounded-control border-2 border-code-border bg-code px-4 py-6 text-code-ink"
          >
            <div key={effectiveFormat} className="animate-tab-panel-in">
              <CheckoutCodeSvg
                value={activeCode}
                format={effectiveFormat}
                barcodeHeight={116}
                qrSize={220}
              />
            </div>

            <div
              id="cashier-active-code"
              dir="ltr"
              className="mt-4 select-all break-all text-center font-mono text-xl font-bold tracking-wider text-code-ink"
            >
              {activeCode}
            </div>

            {groupedCode !== activeCode && (
              <div
                id="cashier-grouped-code"
                className="mt-2.5 flex flex-col items-center gap-0.5 rounded-control border border-code-border bg-code px-3 py-2 text-center"
              >
                <span className="text-caption type-title text-code-ink/70">
                  תצוגה מחולקת להקלדה מהירה בקופה
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-lg font-extrabold tracking-[0.14em] text-code-ink tabular-nums"
                >
                  {groupedCode}
                </span>
              </div>
            )}
          </div>

          {/* Controls Row: Copy Code + Landscape Full-Screen + Optional Strip Separators */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              id="cashier-copy-code"
              type="button"
              onClick={() => onCopyCode(item.id, activeCode)}
              className={`inline-flex items-center gap-1.5 rounded-control px-4 py-2 text-xs type-action transition-colors duration-fast ease-house ${
                isCopied
                  ? "bg-success-soft text-success"
                  : "bg-brand-solid text-white hover:bg-brand-solid-hover"
              }`}
            >
              {isCopied ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  הועתק ללוח
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  העתק קוד
                </>
              )}
            </button>

            <button
              id="cashier-landscape-toggle"
              type="button"
              onClick={() => setIsLandscape(true)}
              className="inline-flex items-center gap-1.5 rounded-control border border-hairline bg-card-solid px-4 py-2 text-xs type-action text-ink transition-colors duration-fast ease-house hover:bg-control"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>מסך רחב</span>
            </button>

            {hasSeparators && strippedCode.length > 0 && (
              <button
                id="cashier-strip-separators-toggle"
                type="button"
                aria-pressed={stripSeparators}
                onClick={() => setStripSeparators((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-control border px-4 py-2 text-xs type-action transition-colors duration-fast ease-house ${
                  stripSeparators
                    ? "border-brand-solid bg-brand-solid text-white"
                    : "border-hairline bg-card-solid text-ink-secondary hover:bg-control"
                }`}
              >
                <span>{stripSeparators ? "קוד ללא מקפים ✓" : "ללא מקפים"}</span>
              </button>
            )}
          </div>

          {/* Prominent PIN / CVV Pill if available */}
          {pinCode && (
            <div
              id="cashier-pin-box"
              className="flex items-center justify-between gap-3 rounded-control border border-hairline bg-control px-4 py-3"
            >
              <div className="flex items-center gap-2 text-xs type-title text-ink-secondary">
                <KeyRound className="h-4 w-4 text-ink" />
                <span>קוד סודי (PIN / CVV)</span>
              </div>
              <span
                dir="ltr"
                className="select-all font-mono text-lg font-bold tracking-widest text-ink"
              >
                {pinCode}
              </span>
            </div>
          )}

          {/* Subtle Brightness & Laser Fallback Tip */}
          <p className="flex items-center justify-center gap-1.5 text-center text-caption leading-relaxed text-ink-muted">
            <Sun className="h-3.5 w-3.5 shrink-0 text-gold" />
            <span>
              העלה בהירות מסך לסריקה מהירה · סורק לייזר ישן לא קורא מסך? לחץ
              &quot;מסך רחב&quot; להקראה והקלדה נוחה
            </span>
          </p>
        </div>

      {/* Full-screen landscape code overlay: white code surface in both modes */}
      {isLandscape && (
        <div
          id="cashier-landscape-overlay"
          className="fixed inset-0 z-[75] flex flex-col items-center justify-center bg-code p-4 text-code-ink"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            id="close-cashier-landscape"
            type="button"
            onClick={() => setIsLandscape(false)}
            aria-label="צא ממסך רחב"
            className="fixed top-4 right-4 z-10 inline-flex items-center gap-1.5 rounded-control bg-brand-solid px-3.5 py-2 text-xs type-action text-white shadow-raised hover:bg-brand-solid-hover"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>חזרה</span>
          </button>

          <div className="flex w-[min(84dvh,560px)] rotate-90 flex-col items-center justify-center gap-4 bg-code px-4 py-3 sm:w-[min(90vw,680px)] sm:rotate-0">
            <div className="text-center text-xs type-title text-code-ink/70">
              {item.merchantOrIssuer} · {item.title}
            </div>
            <div className="w-full bg-code px-2">
              <CheckoutCodeSvg
                value={activeCode}
                format={effectiveFormat}
                barcodeHeight={148}
                qrSize={260}
              />
            </div>
            <div
              dir="ltr"
              className="select-all text-center font-mono text-2xl font-extrabold tracking-[0.14em] text-code-ink tabular-nums sm:text-3xl"
            >
              {groupedCode}
            </div>
            {pinCode && (
              <div className="inline-flex items-center gap-2 rounded-full border border-code-border bg-code px-4 py-1.5 text-sm type-title text-code-ink">
                <span className="text-xs type-title text-code-ink/70">
                  PIN:
                </span>
                <span dir="ltr" className="font-mono tracking-widest">
                  {pinCode}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
        </>
      )}
    </DialogShell>
  );
}
