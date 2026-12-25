"use client";

import { useCallback, useEffect, useState } from "react";
import {
  DARK_CANVAS_COLOR,
  LIGHT_CANVAS_COLOR,
  THEME_COOKIE_NAME,
} from "@/lib/manifest-colors";

export type ThemePreference = "system" | "light" | "dark";

export const THEME_STORAGE_KEY = "family-vault-theme";

function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

export function readStoredThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isValidThemePreference(raw) ? raw : "system";
  } catch {
    return "system";
  }
}

export function applyThemePreference(pref: ThemePreference): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (pref === "system") {
    delete root.dataset.theme;
  } else {
    root.dataset.theme = pref;
  }

  // Keep mobile browser / iPhone PWA theme-color aligned with active theme
  const prefersDark =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches;
  const resolvedDark = pref === "dark" || (pref === "system" && prefersDark);
  const metaColor = resolvedDark ? DARK_CANVAS_COLOR : LIGHT_CANVAS_COLOR;

  // Mirror the choice into a cookie so the manifest route can serve
  // launch colors for the chosen mode (issue #69); localStorage alone
  // is invisible to the server.
  try {
    const secure =
      typeof window !== "undefined" && window.location.protocol === "https:"
        ? "; secure"
        : "";
    document.cookie = `${THEME_COOKIE_NAME}=${pref}; path=/; max-age=31536000; samesite=lax${secure}`;
  } catch {
    // Ignore cookie restrictions; manifest falls back to the client hint.
  }
  const allThemeMetas = document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (allThemeMetas.length > 0) {
    allThemeMetas.forEach((tag) => {
      if (pref === "system") {
        const media = tag.getAttribute("media") ?? "";
        if (media.includes("dark")) {
          tag.content = DARK_CANVAS_COLOR;
        } else if (media.includes("light")) {
          tag.content = LIGHT_CANVAS_COLOR;
        } else {
          tag.content = metaColor;
        }
      } else {
        tag.content = metaColor;
      }
    });
  } else if (document.head) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = metaColor;
    document.head.appendChild(meta);
  }
}

export function useThemePreference() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    readStoredThemePreference()
  );

  useEffect(() => {
    applyThemePreference(preference);
  }, [preference]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onSystemChange = () => {
      if (preference === "system") {
        applyThemePreference("system");
      }
    };
    mq.addEventListener("change", onSystemChange);
    return () => {
      mq.removeEventListener("change", onSystemChange);
    };
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    try {
      if (next === "system") {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      }
    } catch {
      // Ignore storage quota / private-mode restrictions
    }
    applyThemePreference(next);
  }, []);

  return { preference, setPreference };
}
