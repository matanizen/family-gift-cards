"use client";

export interface PreparedScanImage {
  file: File;
  previewUrl: string;
}

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.84;

/**
 * Resizes and compresses large phone camera photos (often 4–12 MB on iPhone)
 * down to ~150–350 KB JPEG on a client canvas before uploading to `/api/scan`.
 *
 * Why this matters:
 * 1. Vercel Serverless Functions enforce a 4.5 MB request body limit.
 * 2. Smaller images upload dramatically faster on mobile cellular networks
 *    while preserving crisp text legibility for Gemini Vision.
 */
export async function prepareImageForScan(
  originalFile: File
): Promise<PreparedScanImage> {
  const dataUrl = await readFileAsDataUrl(originalFile);

  try {
    const img = await loadHtmlImage(dataUrl);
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
      return { file: originalFile, previewUrl: dataUrl };
    }

    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY)
    );

    if (!blob) {
      return { file: originalFile, previewUrl: dataUrl };
    }

    const baseName = originalFile.name.replace(/\.[^.]+$/, "") || "scan";
    const compressedFile = new File([blob], `${baseName}.jpg`, {
      type: "image/jpeg",
    });

    // Generate a lightweight preview data URL for the modal & detail sheet
    const previewUrl = canvas.toDataURL("image/jpeg", 0.72);
    return { file: compressedFile, previewUrl };
  } catch {
    // Graceful fallback if the browser cannot decode the image on canvas
    return { file: originalFile, previewUrl: dataUrl };
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}
