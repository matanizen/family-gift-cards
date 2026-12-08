"use client";

import { useMemo } from "react";
import {
  encodeCode128,
  encodeQrCodeSvgPath,
} from "@/lib/checkout-codes";

export type CheckoutCodeFormat = "barcode" | "qr";

interface CheckoutCodeSvgProps {
  value: string;
  format: CheckoutCodeFormat;
  /** Visual height of the barcode in pixels (ignored for square QR) */
  barcodeHeight?: number;
  /** Max display size of the square QR code in pixels */
  qrSize?: number;
  className?: string;
}

/**
 * Pure client-side vector renderer for ISO/IEC 15417 Code 128 barcodes and
 * ISO/IEC 18004 QR codes. Always renders pure `#000000` on `#FFFFFF` with
 * standard quiet zones and `shapeRendering="crispEdges"` for reliable checkout
 * laser and camera scanning on iPhone Retina displays.
 */
export function CheckoutCodeSvg({
  value,
  format,
  barcodeHeight = 76,
  qrSize = 180,
  className = "",
}: CheckoutCodeSvgProps) {
  const barcode = useMemo(
    () => (format === "barcode" ? encodeCode128(value) : null),
    [format, value]
  );

  const qr = useMemo(
    () => (format === "qr" ? encodeQrCodeSvgPath(value) : null),
    [format, value]
  );

  if (format === "barcode") {
    if (!barcode) return null;
    return (
      <svg
        role="img"
        aria-label={`ברקוד עבור ${value}`}
        viewBox={`0 0 ${barcode.totalWidth} 1`}
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
        style={{ height: `${barcodeHeight}px` }}
        className={`block w-full bg-white ${className}`}
      >
        <rect x="0" y="0" width={barcode.totalWidth} height="1" fill="#FFFFFF" />
        <path d={barcode.pathData} fill="#000000" />
      </svg>
    );
  }

  if (!qr) return null;
  return (
    <svg
      role="img"
      aria-label={`קוד QR עבור ${value}`}
      viewBox={`0 0 ${qr.viewBoxSize} ${qr.viewBoxSize}`}
      shapeRendering="crispEdges"
      style={{ width: `${qrSize}px`, height: `${qrSize}px` }}
      className={`mx-auto block max-w-full bg-white ${className}`}
    >
      <rect
        x="0"
        y="0"
        width={qr.viewBoxSize}
        height={qr.viewBoxSize}
        fill="#FFFFFF"
      />
      <path d={qr.pathData} fill="#000000" />
    </svg>
  );
}
