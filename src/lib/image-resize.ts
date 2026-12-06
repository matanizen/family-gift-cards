"use client";

export interface PreparedScanImage {
  file: File;
  previewUrl: string;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.84;

/**
 * Resizes and compresses large phone camera photos (often 4–12 MB on iPhone)
 * down to ~150–350 KB JPEG on a client canvas in a single pass.
 *
 * Uses `URL.createObjectURL` instead of allocating a giant base64 Data URL and
 * encodes the canvas only once (`toBlob`), cutting memory & latency on mobile.
 */
export async function prepareImageForScan(
  originalFile: File
): Promise<PreparedScanImage> {
  const sourceObjectUrl = URL.createObjectURL(originalFile);

  try {
    const img = await loadHtmlImage(sourceObjectUrl);
    const scale = Math.min(
      1,
      MAX_DIMENSION / Math.max(img.naturalWidth || 1, img.naturalHeight || 1)
    );
    const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return { file: originalFile, previewUrl: sourceObjectUrl };
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    );

    if (!blob) {
      return { file: originalFile, previewUrl: sourceObjectUrl };
    }

    URL.revokeObjectURL(sourceObjectUrl);

    const baseName = originalFile.name.replace(/\.[^.]+$/, "") || "scan";
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
    });

    const previewUrl = URL.createObjectURL(blob);
    return { file: compressedFile, previewUrl };
  } catch {
    // Graceful fallback if the browser cannot decode the image on canvas
    return { file: originalFile, previewUrl: sourceObjectUrl };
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
