import { expect, test, type Page } from "@playwright/test";

/**
 * Issues #65 + #62: Base UI Drawer/Dialog sheets with drag-to-dismiss,
 * snap points, focus trap/initial/return, animated exits for every modal
 * and the toast, and opacity-only motion under prefers-reduced-motion.
 */

async function openVaultMobile(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "networkidle" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]')
  ).toBeVisible();
}

async function dragSheet(page: Page, fromY: number, deltaY: number, steps = 16, stepMs = 50) {
  await page.mouse.move(195, fromY);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(195, fromY + (deltaY * i) / steps);
    await page.waitForTimeout(stepMs);
  }
  await page.mouse.up();
}

/**
 * Deterministic fast flick: real mouse input in headless CI arrives at
 * whatever rate the runner schedules CDP messages, so the release
 * velocity Base UI computes from event timestamps is a coin flip.
 * Dispatch pointer events with controlled timestamps instead — the
 * gesture is 480px in 80ms (6px/ms, far above the 0.5px/ms fast-swipe
 * threshold) on every run, fast or slow machine alike.
 */
async function flickSheet(page: Page, fromY: number, deltaY: number) {
  await page.evaluate(
    ([startY, delta]) => {
      const target = document.elementFromPoint(195, startY);
      if (!target) throw new Error("no element at flick start point");
      const base = performance.now();
      const fire = (type: string, y: number, atMs: number, buttons: number) => {
        const event = new PointerEvent(type, {
          bubbles: true,
          composed: true,
          cancelable: true,
          clientX: 195,
          clientY: y,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          buttons,
        });
        Object.defineProperty(event, "timeStamp", { value: base + atMs });
        target.dispatchEvent(event);
      };
      fire("pointerdown", startY, 0, 1);
      const steps = 5;
      for (let i = 1; i <= steps; i++) {
        fire("pointermove", startY + (delta * i) / steps, i * 16, 1);
      }
      fire("pointerup", startY + delta, steps * 16, 0);
    },
    [fromY, deltaY] as const
  );
}

/** Poll until the sheet's top edge stops moving (entry/snap animation
 *  settled), instead of sleeping a fixed duration that CI load can
 *  stretch past. */
async function waitForSheetSettled(page: Page, selector: string) {
  await expect
    .poll(
      async () => {
        const y1 = (await page.locator(selector).boundingBox())?.y;
        await page.waitForTimeout(120);
        const y2 = (await page.locator(selector).boundingBox())?.y;
        return y1 !== undefined && y2 !== undefined && Math.abs(y2 - y1) < 1;
      },
      { timeout: 5000 }
    )
    .toBe(true);
}

/** Record whether `selector` ever gains `attr` (exit windows are ~250ms,
 *  shorter than expect.poll intervals under load). */
async function watchAttribute(page: Page, selector: string, attr: string) {
  await page.evaluate(
    ([sel, attribute]) => {
      const w = window as unknown as Record<string, boolean>;
      w.__sawAttr = false;
      const check = () => {
        if (document.querySelector(sel)?.hasAttribute(attribute)) {
          w.__sawAttr = true;
        }
      };
      check();
      new MutationObserver(check).observe(document.body, {
        subtree: true,
        attributes: true,
        childList: true,
      });
    },
    [selector, attr] as const
  );
}

async function sawAttribute(page: Page) {
  return page.evaluate(
    () => (window as unknown as Record<string, boolean>).__sawAttr
  );
}

test.describe("Base UI modal sheets — drag, focus, exit animations (#65, #62)", () => {
  test("focus moves into the sheet, Tab is trapped, Escape animates out and focus returns to the opener", async ({
    page,
  }) => {
    await openVaultMobile(page);
    const banner = page.locator("#expiring-soon-banner");
    await banner.focus();
    await banner.click();

    const modal = page.locator("#expiry-reminders-modal");
    await expect(modal).toBeVisible();
    await page.waitForTimeout(400);

    // Initial focus inside the dialog; page scroll locked (Base UI locks <html>)
    expect(
      await page.evaluate(
        () => !!document.activeElement?.closest('[role="dialog"]')
      )
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");

    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      expect(
        await page.evaluate(
          () => !!document.activeElement?.closest('[role="dialog"]')
        )
      ).toBe(true);
    }

    await watchAttribute(page, "#expiry-reminders-modal", "data-ending-style");
    await page.keyboard.press("Escape");
    // Exit animation: still mounted briefly in the ending state, not a
    // single-frame disappearance.
    await expect.poll(() => sawAttribute(page), { timeout: 3000 }).toBe(true);
    await expect(modal).toHaveCount(0, { timeout: 3000 });
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(
      "expiring-soon-banner"
    );
    await expect(page.locator(".modal-backdrop")).toHaveCount(0);
  });

  test("sheet snaps to the peek detent, back to full, and a fast flick dismisses", async ({
    page,
  }) => {
    await openVaultMobile(page);
    await page.locator("#mobile-header-menu-button").click();
    await page.locator("#mobile-settings-button").click();
    const modal = page.locator("#vault-settings-modal");
    await expect(modal).toBeVisible();
    await waitForSheetSettled(page, "#vault-settings-modal");

    const full = await modal.boundingBox();
    expect(full).not.toBeNull();

    // Slow drag down past the midpoint: snaps to the 0.55 peek detent.
    await dragSheet(page, full!.y + 30, 260);
    await expect
      .poll(async () => (await modal.boundingBox())?.y, { timeout: 5000 })
      .toBeGreaterThan(full!.y + 200);
    await waitForSheetSettled(page, "#vault-settings-modal");
    const peek = await modal.boundingBox();
    expect(peek).not.toBeNull();
    expect(peek!.y).toBeLessThan(844 * 0.55);

    // Drag back up: returns to the full detent.
    await dragSheet(page, peek!.y + 30, -260);
    await expect
      .poll(
        async () => {
          const y = (await modal.boundingBox())?.y;
          return y === undefined ? Number.POSITIVE_INFINITY : Math.abs(y - full!.y);
        },
        { timeout: 5000 }
      )
      .toBeLessThan(4);
    const restored = await modal.boundingBox();
    expect(restored).not.toBeNull();

    // Rubber-band: dragging up past the top is damped, not 1:1.
    await page.mouse.move(195, restored!.y + 30);
    await page.mouse.down();
    await page.mouse.move(195, restored!.y - 120, { steps: 8 });
    await page.waitForTimeout(80);
    const rubberBandY = await page.evaluate(() => {
      const el = document.querySelector("#vault-settings-modal");
      const matrix = new DOMMatrixReadOnly(getComputedStyle(el!).transform);
      return matrix.m42;
    });
    expect(rubberBandY).toBeLessThan(0);
    expect(rubberBandY).toBeGreaterThan(-40);
    await page.mouse.up();
    await waitForSheetSettled(page, "#vault-settings-modal");

    // Fast flick down dismisses with the exit animation.
    const box = await modal.boundingBox();
    await flickSheet(page, box!.y + 30, 480);
    await expect(modal).toHaveCount(0, { timeout: 3000 });
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("");
  });

  test("nested cashier dialog: Escape is LIFO, scroll stays locked, focus returns into the sheet", async ({
    page,
  }) => {
    await openVaultMobile(page);
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(450);

    await page.locator("#open-cashier-mode-button").click();
    await expect(page.locator("#cashier-code-modal")).toBeVisible();
    await page.waitForTimeout(400);
    expect(
      await page.evaluate(
        () => !!document.activeElement?.closest("#cashier-code-modal")
      )
    ).toBe(true);

    // Landscape overlay consumes the first Escape.
    await page.locator("#cashier-landscape-toggle").click();
    await expect(page.locator("#cashier-landscape-overlay")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#cashier-landscape-overlay")).toHaveCount(0);
    await expect(page.locator("#cashier-code-modal")).toBeVisible();

    // Second Escape closes only the cashier dialog; sheet stays, locked.
    await page.keyboard.press("Escape");
    await expect(page.locator("#cashier-code-modal")).toHaveCount(0, {
      timeout: 3000,
    });
    await expect(page.locator("#detail-sheet-title")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(
      "open-cashier-mode-button"
    );

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 3000 });
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("");
  });

  test("reduced motion: exit is opacity-only with no translation", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openVaultMobile(page);
    await page.locator("#expiring-soon-banner").click();
    const modal = page.locator("#expiry-reminders-modal");
    await expect(modal).toBeVisible();
    await page.waitForTimeout(400);

    await page.keyboard.press("Escape");
    const during = await page.evaluate(() => {
      const el = document.querySelector("#expiry-reminders-modal");
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { transitionProperty: cs.transitionProperty };
    });
    expect(during?.transitionProperty).toBe("opacity");
    await expect(modal).toHaveCount(0, { timeout: 3000 });
  });

  test("toast animates out instead of disappearing in one frame", async ({
    page,
  }) => {
    await openVaultMobile(page);
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForTimeout(450);
    await page.locator("#open-cashier-mode-button").click();
    await expect(page.locator("#cashier-code-modal")).toBeVisible();
    await page.waitForTimeout(400);
    await page.locator("#cashier-copy-code").click();

    const toast = page.locator('[role="status"][data-exiting], [role="status"].animate-toast-in');
    await expect(toast).toBeVisible();
    await watchAttribute(page, '[role="status"]', "data-exiting");
    // Auto-dismiss after ~2.6s passes through the exiting state.
    await expect.poll(() => sawAttribute(page), { timeout: 8000 }).toBe(true);
    await expect(toast).toHaveCount(0, { timeout: 3000 });
  });
});
