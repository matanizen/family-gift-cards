"use client";

import {
  Check,
  Copy,
  Expand,
  QrCode,
  ScanBarcode,
} from "lucide-react";
import {
  CheckoutCodeSvg,
  type CheckoutCodeFormat,
} from "@/components/CheckoutCodeSvg";

export interface ItemCheckoutPassCardProps {
  itemId: string;
  cardCode?: string;
  pinCode?: string;
  docRefNumber?: string;
  showScanner: boolean;
  cardCodeSupportsBarcode: boolean;
  effectiveCodeFormat: CheckoutCodeFormat;
  copiedItemId: string | null;
  onSelectCodeFormat: (format: CheckoutCodeFormat) => void;
  onOpenCashier: () => void;
  onCopyCode: (id: string, value: string) => void;
}

export function ItemCheckoutPassCard({
  itemId,
  cardCode,
  pinCode,
  docRefNumber,
  showScanner,
  cardCodeSupportsBarcode,
  effectiveCodeFormat,
  copiedItemId,
  onSelectCodeFormat,
  onOpenCashier,
  onCopyCode,
}: ItemCheckoutPassCardProps) {
  return (
    <>
      {/* Unified Checkout Pass Card (Code + Barcode/QR + PIN on one solid, max-contrast surface) */}
      {(cardCode || pinCode) && (
        <div className="divide-y divide-hairline/70 overflow-hidden rounded-card border border-hairline/80 bg-card-solid shadow-card">
          {cardCode && (
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 text-right">
                <div className="text-caption font-medium text-ink-muted">
                  קוד שובר / מספר כרטיס
                </div>
                <div
                  dir="ltr"
                  className="mt-0.5 select-all break-all text-right font-mono text-subhead font-semibold tracking-wider text-ink"
                >
                  {cardCode}
                </div>
              </div>
              <button
                id="sheet-copy-code"
                type="button"
                onClick={() => onCopyCode(itemId, cardCode)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-control active:scale-95 ${
                  copiedItemId === itemId
                    ? "bg-success-soft text-success"
                    : "bg-brand-soft text-brand-text hover:bg-brand-solid hover:text-white"
                }`}
              >
                {copiedItemId === itemId ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    הועתק
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    העתק
                  </>
                )}
              </button>
            </div>
          )}

          {/* Scannable Barcode / QR Code Preview (strictly pure #FFFFFF surface) */}
          {cardCode && showScanner && (
            <div id="checkout-code-card" className="p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-full bg-subtle/85 p-0.5">
                  <div className="relative grid grid-cols-2">
                    <span
                      aria-hidden="true"
                      className="liquid-tab-indicator pointer-events-none absolute inset-y-0 right-0 w-1/2 rounded-full"
                      style={{
                        transform: `translate3d(${
                          effectiveCodeFormat === "barcode" ? 0 : -100
                        }%, 0, 0)`,
                      }}
                    />
                    <button
                      id="sheet-code-format-barcode"
                      type="button"
                      aria-pressed={effectiveCodeFormat === "barcode"}
                      disabled={!cardCodeSupportsBarcode}
                      onClick={() => onSelectCodeFormat("barcode")}
                      className={`relative z-10 inline-flex items-center justify-center gap-1 rounded-full px-3 py-1 text-caption font-semibold transition-colors duration-fast ease-house duration-base ease-house disabled:opacity-40 ${
                        effectiveCodeFormat === "barcode"
                          ? "text-brand-text"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <ScanBarcode className="h-3.5 w-3.5" />
                      ברקוד
                    </button>
                    <button
                      id="sheet-code-format-qr"
                      type="button"
                      aria-pressed={effectiveCodeFormat === "qr"}
                      onClick={() => onSelectCodeFormat("qr")}
                      className={`relative z-10 inline-flex items-center justify-center gap-1 rounded-full px-3 py-1 text-caption font-semibold transition-colors duration-fast ease-house duration-base ease-house ${
                        effectiveCodeFormat === "qr"
                          ? "text-brand-text"
                          : "text-ink-muted hover:text-ink"
                      }`}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      QR
                    </button>
                  </div>
                </div>

                <button
                  id="open-cashier-mode-button"
                  type="button"
                  onClick={onOpenCashier}
                  className="liquid-brand-btn inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  <Expand className="h-3.5 w-3.5" />
                  <span>הצג לקופאי</span>
                </button>
              </div>

              {/* Strictly pure #FFFFFF surface for optical barcode scanners in Light & Dark Mode */}
              <button
                id="checkout-code-preview-trigger"
                type="button"
                onClick={onOpenCashier}
                aria-label="הגדל ברקוד או קוד QR לסריקה בקופה"
                className="block w-full rounded-control border border-neutral-200 bg-white px-3 py-3 transition-colors duration-fast ease-house hover:border-brand/50"
              >
                <div key={effectiveCodeFormat} className="animate-tab-panel-in">
                  <CheckoutCodeSvg
                    value={cardCode}
                    format={effectiveCodeFormat}
                    barcodeHeight={58}
                    qrSize={132}
                  />
                </div>
                <span
                  dir="ltr"
                  className="mt-1.5 block truncate text-center font-mono text-caption font-semibold tracking-wider text-neutral-700"
                >
                  {cardCode}
                </span>
              </button>
            </div>
          )}

          {pinCode && (
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 text-right">
                <div className="text-caption font-medium text-ink-muted">
                  קוד סודי (PIN / CVV)
                </div>
                <div
                  dir="ltr"
                  className="mt-0.5 select-all text-right font-mono text-subhead font-semibold tracking-widest text-ink"
                >
                  {pinCode}
                </div>
              </div>
              <button
                id="sheet-copy-pin"
                type="button"
                onClick={() => onCopyCode(`${itemId}-pin`, pinCode)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-control active:scale-95 ${
                  copiedItemId === `${itemId}-pin`
                    ? "bg-success-soft text-success"
                    : "bg-subtle/90 text-ink-secondary hover:bg-hairline"
                }`}
              >
                {copiedItemId === `${itemId}-pin` ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    הועתק
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    העתק
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Document Reference / Policy Number Box with One-Tap Copy */}
      {docRefNumber && (
        <div className="flex items-center justify-between gap-3 rounded-card border border-hairline/80 bg-card-solid shadow-card px-4 py-3">
          <div className="min-w-0 flex-1 text-right">
            <div className="text-caption font-medium text-ink-muted">
              מספר פוליסה / אסמכתא
            </div>
            <div
              dir="ltr"
              className="mt-0.5 select-all break-all text-right font-mono text-subhead font-semibold tracking-wider text-ink"
            >
              {docRefNumber}
            </div>
          </div>
          <button
            id="sheet-copy-ref"
            type="button"
            onClick={() => onCopyCode(`${itemId}-ref`, docRefNumber)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-control active:scale-95 ${
              copiedItemId === `${itemId}-ref`
                ? "bg-success-soft text-success"
                : "bg-brand-soft text-brand-text hover:bg-brand-solid hover:text-white"
            }`}
          >
            {copiedItemId === `${itemId}-ref` ? (
              <>
                <Check className="h-3.5 w-3.5" />
                הועתק
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                העתק
              </>
            )}
          </button>
        </div>
      )}
    </>
  );
}
