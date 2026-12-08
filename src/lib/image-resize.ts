"use client";

export interface PreparedScanImage {
  file: File;
  previewUrl?: string;
}

export interface PrepareImageOptions {
  /** Allocate a blob preview URL (caller must revoke it). Defaults to true. */
  createPreview?: boolean;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.84;
const SMALL_JPEG_PASSTHROUGH_BYTES = 250 * 1024;

/**
 * Resizes and compresses large phone camera photos (often 4–12 MB on iPhone)
 * down to ~150–350 KB JPEG on a client canvas in a single pass.
 *
 * Optimizations for iOS Safari:
 * - Skips re-encoding already-small JPEGs within dimension limits (preserves
 *   sharpness on barcodes/small text and saves CPU).
 * - Fills a white background before drawing transparent PNG screenshots so
 *   transparent pixels never turn black in JPEG output.
 * - Zeroes canvas dimensions in `finally` to immediately release WebKit's
 *   strict 256 MB canvas memory budget.
 */
export async function prepareImageForScan(
  originalFile: File,
  options?: PrepareImageOptions
): Promise<PreparedScanImage> {
  const createPreview = options?.createPreview ?? true;
  const sourceObjectUrl = URL.createObjectURL(originalFile);
  let canvas: HTMLCanvasElement | null = null;

  try {
    const img = await loadHtmlImage(sourceObjectUrl);
    const naturalW = img.naturalWidth || 1;
    const naturalH = img.naturalHeight || 1;
    const isAlreadySmallJpeg =
      originalFile.type === "image/jpeg" &&
      originalFile.size <= SMALL_JPEG_PASSTHROUGH_BYTES &&
      Math.max(naturalW, naturalH) <= MAX_DIMENSION;

    if (isAlreadySmallJpeg) {
      if (!createPreview) {
        URL.revokeObjectURL(sourceObjectUrl);
        return { file: originalFile };
      }
      return { file: originalFile, previewUrl: sourceObjectUrl };
    }

    const scale = Math.min(1, MAX_DIMENSION / Math.max(naturalW, naturalH));
    const targetWidth = Math.max(1, Math.round(naturalW * scale));
    const targetHeight = Math.max(1, Math.round(naturalH * scale));

    canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (!createPreview) {
        URL.revokeObjectURL(sourceObjectUrl);
        return { file: originalFile };
      }
      return { file: originalFile, previewUrl: sourceObjectUrl };
    }

    // White backdrop prevents transparent PNG screenshots from turning black in JPEG
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas!.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    );

    if (!blob) {
      if (!createPreview) {
        URL.revokeObjectURL(sourceObjectUrl);
        return { file: originalFile };
      }
      return { file: originalFile, previewUrl: sourceObjectUrl };
    }

    URL.revokeObjectURL(sourceObjectUrl);

    const baseName = originalFile.name.replace(/\.[^.]+$/, "") || "scan";
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
    });

    if (!createPreview) {
      return { file: compressedFile };
    }

    const previewUrl = URL.createObjectURL(blob);
    return { file: compressedFile, previewUrl };
  } catch {
    if (!createPreview) {
      URL.revokeObjectURL(sourceObjectUrl);
      return { file: originalFile };
    }
    return { file: originalFile, previewUrl: sourceObjectUrl };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}
