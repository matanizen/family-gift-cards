"use client";

import { useEffect, useState } from "react";
import {
  buildDisplacementPixels,
  isChromiumEngine,
} from "@/lib/glass-refraction";

/**
 * Progressive-enhancement refraction for the floating dock (issue #72).
 *
 * Renders nothing and sets no attribute unless the engine is Chromium
 * (see glass-refraction.ts): on iPhone/WebKit and Firefox this component
 * is inert and the dock keeps the baseline frosted glass. The map is a
 * fixed capsule stretched by feImage, so scroll/resize never regenerates
 * it; reduced transparency / forced colors turn it back off live.
 */

const MAP_WIDTH = 360;
const MAP_HEIGHT = 72;

function buildMapDataUrl(): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = MAP_WIDTH;
  canvas.height = MAP_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pixels = buildDisplacementPixels(
    MAP_WIDTH,
    MAP_HEIGHT,
    MAP_HEIGHT / 2,
    16,
  );
  ctx.putImageData(new ImageData(pixels, MAP_WIDTH, MAP_HEIGHT), 0, 0);
  return canvas.toDataURL("image/png");
}

export function DockRefraction() {
  const [mapUrl, setMapUrl] = useState<string | null>(null);

  useEffect(() => {
    const nav = navigator as Navigator & {
      userAgentData?: { brands?: Array<{ brand: string }> };
    };
    if (
      !isChromiumEngine({
        userAgent: nav.userAgent,
        vendor: nav.vendor,
        brands: nav.userAgentData?.brands,
      }) ||
      !CSS.supports("backdrop-filter", "url(#glass-dock-refraction)")
    ) {
      return;
    }

    const reducedTransparency = window.matchMedia(
      "(prefers-reduced-transparency: reduce)",
    );
    const forcedColors = window.matchMedia("(forced-colors: active)");

    const apply = () => {
      if (reducedTransparency.matches || forcedColors.matches) {
        delete document.documentElement.dataset.glassRefraction;
        setMapUrl(null);
        return;
      }
      const url = buildMapDataUrl();
      if (!url) return;
      setMapUrl(url);
      document.documentElement.dataset.glassRefraction = "on";
    };

    apply();
    reducedTransparency.addEventListener("change", apply);
    forcedColors.addEventListener("change", apply);
    return () => {
      reducedTransparency.removeEventListener("change", apply);
      forcedColors.removeEventListener("change", apply);
      delete document.documentElement.dataset.glassRefraction;
    };
  }, []);

  if (!mapUrl) return null;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="0"
      height="0"
      className="absolute"
    >
      <defs>
        <filter
          id="glass-dock-refraction"
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={mapUrl}
            x="0"
            y="0"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="map"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale="26"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>
    </svg>
  );
}
