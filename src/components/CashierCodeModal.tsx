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
import { useModalLayer } from "@/hooks/useModalLayer";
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
 * Full-screen high-contrast bright-white "Show to Cashier" checkout modal.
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

  const handleDismiss = useCallback(() => {
    if (isLandscape) {
      setIsLandscape(false);
      return;
    }
    onClose();
  }, [isLandscape, onClose]);

  // Unified LIFO modal layer: locks scroll and ensures Escape exits landscape first, then modal
  useModalLayer({ open: true, onClose: handleDismiss });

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
    <div
      id="cashier-code-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cashier-modal-title"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-xs sm:p-6"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-[32px] bg-white text-[#111111] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar: Merchant, Balance & Close */}
        <div className="flex items-start justify-between gap-3 border-b border-neutral-200 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate text-xs font-semibold text-neutral-500">
                {item.merchantOrIssuer}
              </span>
              <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-[#007aff] tabular-nums">
                {formatMoney(
                  item.metadata.remainingBalance,
                  item.metadata.currency
                )}
              </span>
            </div>
            <h2
              id="cashier-modal-title"
              className="mt-0.5 truncate text-base font-bold text-neutral-900"
            >
              {item.title}
            </h2>
          </div>

          <button
            id="close-cashier-modal"
            type="button"
            onClick={onClose}
            aria-label="סגור תצוגת קופה"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-700 transition-colors hover:bg-neutral-200 hover:text-black"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Scrollable Pure-White High-Contrast Scanning Surface */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5">
          {/* Format Toggle: Barcode vs QR with Gliding Pill Indicator */}
          <div
            role="tablist"
            aria-label="פורמט סריקה"
            className="rounded-full bg-neutral-100 p-1"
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
                disabled={!activeSupportsBarcode}
                onClick={() => setFormat("barcode")}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition-colors duration-200 disabled:opacity-40 ${
                  effectiveFormat === "barcode"
                    ? "text-neutral-950"
                    : "text-neutral-600 hover:text-neutral-900"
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
                onClick={() => setFormat("qr")}
                className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition-colors duration-200 ${
                  effectiveFormat === "qr"
                    ? "text-neutral-950"
                    : "text-neutral-600 hover:text-neutral-900"
                }`}
              >
                <QrCode className="h-4 w-4" />
                <span>קוד QR</span>
              </button>
            </div>
          </div>

          {/* Pure White High-Contrast Code Box */}
          <div className="rounded-2xl border-2 border-neutral-200 bg-white px-4 py-6">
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
              className="mt-4 select-all break-all text-center font-mono text-xl font-bold tracking-wider text-black"
            >
              {activeCode}
            </div>

            {groupedCode !== activeCode && (
              <div
                id="cashier-grouped-code"
                className="mt-2.5 flex flex-col items-center gap-0.5 rounded-xl bg-neutral-100 px-3 py-2 text-center"
              >
                <span className="text-[10px] font-semibold text-neutral-500">
                  תצוגה מחולקת להקלדה מהירה בקופה
                </span>
                <span
                  dir="ltr"
                  className="font-mono text-lg font-extrabold tracking-[0.14em] text-black tabular-nums"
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
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-colors ${
                isCopied
                  ? "bg-emerald-100 text-emerald-800"
                  : "bg-neutral-900 text-white hover:bg-neutral-800"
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
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300 bg-white px-4 py-2 text-xs font-semibold text-neutral-800 transition-colors hover:bg-neutral-100"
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
                className={`inline-flex items-center gap-1.5 rounded-full border px-4 py-2 text-xs font-semibold transition-colors ${
                  stripSeparators
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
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
              className="flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-neutral-50 px-4 py-3"
            >
              <div className="flex items-center gap-2 text-xs font-semibold text-neutral-600">
                <KeyRound className="h-4 w-4 text-neutral-800" />
                <span>קוד סודי (PIN / CVV)</span>
              </div>
              <span
                dir="ltr"
                className="select-all font-mono text-lg font-bold tracking-widest text-black"
              >
                {pinCode}
              </span>
            </div>
          )}

          {/* Subtle Brightness & Laser Fallback Tip */}
          <p className="flex items-center justify-center gap-1.5 text-center text-[11px] leading-relaxed text-neutral-500">
            <Sun className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>
              העלה בהירות מסך לסריקה מהירה · סורק לייזר ישן לא קורא מסך? לחץ
              &quot;מסך רחב&quot; להקראה והקלדה נוחה
            </span>
          </p>
        </div>
      </div>

      {/* Full-Screen Pure-White Rotated Landscape Barcode / Large-Print Overlay */}
      {isLandscape && (
        <div
          id="cashier-landscape-overlay"
          className="fixed inset-0 z-[75] flex flex-col items-center justify-center bg-white p-4 text-[#111111]"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            id="close-cashier-landscape"
            type="button"
            onClick={() => setIsLandscape(false)}
            aria-label="צא ממסך רחב"
            className="fixed top-4 right-4 z-10 inline-flex items-center gap-1.5 rounded-full bg-neutral-900 px-3.5 py-2 text-xs font-bold text-white shadow-md hover:bg-neutral-800"
          >
            <Minimize2 className="h-3.5 w-3.5" />
            <span>חזרה</span>
          </button>

          <div className="flex w-[min(84dvh,560px)] rotate-90 flex-col items-center justify-center gap-4 bg-white px-4 py-3 sm:w-[min(90vw,680px)] sm:rotate-0">
            <div className="text-center text-xs font-bold text-neutral-500">
              {item.merchantOrIssuer} · {item.title}
            </div>
            <div className="w-full bg-white px-2">
              <CheckoutCodeSvg
                value={activeCode}
                format={effectiveFormat}
                barcodeHeight={148}
                qrSize={260}
              />
            </div>
            <div
              dir="ltr"
              className="select-all text-center font-mono text-2xl font-extrabold tracking-[0.14em] text-black tabular-nums sm:text-3xl"
            >
              {groupedCode}
            </div>
            {pinCode && (
              <div className="inline-flex items-center gap-2 rounded-full border border-neutral-200 bg-neutral-100 px-4 py-1.5 text-sm font-bold text-black">
                <span className="text-xs font-semibold text-neutral-600">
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
    </div>
  );
}
