/**
 * Self-built haptics (issue #76). No dependency: `web-haptics` is
 * broken since iOS 26.5, and navigator.vibrate does not exist on iOS.
 * The one reliable web trigger on iPhone is toggling a real
 * `<input type="checkbox" switch>` (iOS 17.4+): the system plays a
 * single tick. We keep one hidden switch + label and click the label.
 *
 * Rules: 3–4 key actions only (tab switch, copy, card swipe action,
 * pull-to-refresh trigger), one tick each, never on scroll/hover.
 * The switch is aria-hidden + tabindex=-1 so VoiceOver never lands on
 * it; it is not display:none (iOS only ticks for rendered switches).
 * On non-iOS / desktop this is a harmless no-op toggle.
 */

let label: HTMLLabelElement | null = null;

function ensureSwitch(): HTMLLabelElement | null {
  if (typeof document === "undefined") return null;
  if (label && document.body.contains(label)) return label;
  const input = document.createElement("input");
  input.type = "checkbox";
  input.setAttribute("switch", "");
  input.id = "haptic-switch";
  input.tabIndex = -1;
  input.setAttribute("aria-hidden", "true");
  label = document.createElement("label");
  label.htmlFor = "haptic-switch";
  label.setAttribute("aria-hidden", "true");
  label.dataset.hapticSwitch = "true";
  // Rendered but invisible and out of the way; pointer-events none so
  // it can never intercept a tap.
  label.style.cssText =
    "position:fixed;inset-inline-start:-100px;bottom:-100px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden";
  label.appendChild(input);
  document.body.appendChild(label);
  return label;
}

/** One subtle tick. Safe to call anywhere; no-op off-device. */
export function hapticTick(): void {
  try {
    // Respect reduced motion as the closest "less sensory feedback"
    // signal the web exposes.
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    ensureSwitch()?.click();
  } catch {
    // Haptics must never break the action they decorate.
  }
}
