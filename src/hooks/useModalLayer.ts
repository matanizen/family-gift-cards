"use client";

import { useEffect, useRef } from "react";
import { useBodyScrollLock } from "@/lib/use-body-scroll-lock";

interface LayerEntry {
  id: symbol;
  onEscape: () => void;
  closeOnEscape: boolean;
}

/**
 * LIFO stack of currently open modal layers.
 * Ensures pressing Escape only closes the topmost modal when dialogs are nested
 * (e.g., ItemDetailSheet -> AttachmentViewerModal or CashierCodeModal).
 */
const layerStack: LayerEntry[] = [];
let keydownBound = false;

function handleGlobalKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape") return;
  const top = layerStack[layerStack.length - 1];
  if (!top) return;
  if (!top.closeOnEscape) return;
  e.preventDefault();
  e.stopPropagation();
  top.onEscape();
}

function bindGlobalEscape() {
  if (keydownBound || typeof window === "undefined") return;
  window.addEventListener("keydown", handleGlobalKeyDown);
  keydownBound = true;
}

function unbindGlobalEscapeIfEmpty() {
  if (!keydownBound || layerStack.length > 0 || typeof window === "undefined") {
    return;
  }
  window.removeEventListener("keydown", handleGlobalKeyDown);
  keydownBound = false;
}

export interface UseModalLayerOptions {
  open: boolean;
  onClose: () => void;
  closeOnEscape?: boolean;
  canClose?: boolean;
  lockScroll?: boolean;
}

export function useModalLayer({
  open,
  onClose,
  closeOnEscape = true,
  canClose = true,
  lockScroll = true,
}: UseModalLayerOptions) {
  useBodyScrollLock(open && lockScroll);

  const onCloseRef = useRef(onClose);
  const canCloseRef = useRef(canClose);
  const closeOnEscapeRef = useRef(closeOnEscape);

  useEffect(() => {
    onCloseRef.current = onClose;
    canCloseRef.current = canClose;
    closeOnEscapeRef.current = closeOnEscape;
  });

  useEffect(() => {
    if (!open) return;

    const id = Symbol("modal-layer");
    const entry: LayerEntry = {
      id,
      get closeOnEscape() {
        return closeOnEscapeRef.current && canCloseRef.current;
      },
      onEscape: () => {
        if (canCloseRef.current) {
          onCloseRef.current();
        }
      },
    };

    layerStack.push(entry);
    bindGlobalEscape();

    return () => {
      const idx = layerStack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        layerStack.splice(idx, 1);
      }
      unbindGlobalEscapeIfEmpty();
    };
  }, [open]);
}
