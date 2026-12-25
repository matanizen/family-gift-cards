import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #71: list layout animation + card→detail shared element.
 * Measured in a real browser at iPhone size against the demo vault:
 * view-transition group animations (duration/delay), DOM node identity
 * across filter/sort (no remount), the identity morph pairing on first
 * detail open, and the reduced-motion / unsupported fallbacks.
 * Pure naming/stagger/gate logic is pinned in
 * src/lib/__tests__/view-transitions.test.ts.
 */

interface VtAnimationSample {
  pseudo: string;
  duration: number;
  delay: number;
}

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('#vault-workspace[data-hydrated="true"]')).toBeVisible();
}

/** Count startViewTransition calls so fallbacks can prove none ran. */
async function countViewTransitions(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __vtCount: number };
    w.__vtCount = 0;
    const original = document.startViewTransition?.bind(document);
    if (original) {
      document.startViewTransition = ((callback: () => void) => {
        w.__vtCount++;
        return original(callback);
      }) as typeof document.startViewTransition;
    }
  });
}

async function vtCount(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __vtCount: number }).__vtCount
  );
}

/** Live view-transition pseudo animations, sampled from the browser. */
async function vtAnimations(page: Page): Promise<VtAnimationSample[]> {
  return page.evaluate(() =>
    document
      .getAnimations()
      .flatMap((a) => {
        const effect = a.effect as KeyframeEffect | null;
        const pseudo = effect?.pseudoElement;
        if (!effect || !pseudo?.includes("view-transition")) return [];
        return [
          {
            pseudo,
            duration: Number(effect.getTiming().duration),
            delay: Number(effect.getTiming().delay),
          },
        ];
      })
  );
}

async function vtKind(page: Page): Promise<string | null> {
  return page.evaluate(() => document.documentElement.dataset.vtKind ?? null);
}

async function cardOrder(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll(".vault-card")].map((c) => c.id)
  );
}

test.describe("view transitions (#71)", () => {
  test("filter animates surviving cards to new positions without remount", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await countViewTransitions(page);
    await gotoVault(page);
    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator(".vault-card")).toHaveCount(4);

    // Mark a surviving card's DOM node: a remount would lose the marker.
    await page.evaluate(() => {
      const card = document.querySelector("#vault-card-demo-buyme-1") as
        | (Element & { __vtMarker?: string })
        | null;
      if (card) card.__vtMarker = "same-node";
    });

    await page.locator("#voucher-filter-gift_card").click();
    // The pressed state is urgent (flushSync), not deferred by the VT.
    await expect(page.locator("#voucher-filter-gift_card")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect
      .poll(async () => (await vtAnimations(page)).length, { timeout: 2000 })
      .toBeGreaterThan(0);
    const animations = await vtAnimations(page);
    const groups = animations.filter((a) =>
      a.pseudo.startsWith("::view-transition-group(vault-card-")
    );
    expect(groups.length).toBeGreaterThanOrEqual(2);
    expect(groups.every((a) => a.duration === 320)).toBe(true);
    // Stagger: some card waits a step, none waits past the 8-item cap.
    const delays = animations.map((a) => a.delay);
    expect(Math.max(...delays)).toBeLessThanOrEqual(168);
    expect(delays.some((d) => d > 0)).toBe(true);
    expect(await vtKind(page)).toBe("list");

    await expect(page.locator(".vault-card")).toHaveCount(2);
    await expect.poll(() => vtKind(page), { timeout: 3000 }).toBeNull();
    const marker = await page.evaluate(
      () =>
        (
          document.querySelector("#vault-card-demo-buyme-1") as
            | (Element & { __vtMarker?: string })
            | null
        )?.__vtMarker ?? null
    );
    expect(marker).toBe("same-node");
    expect(errors).toEqual([]);
  });

  test("sort reorders with staggered group animations, nodes preserved", async ({
    page,
  }) => {
    await countViewTransitions(page);
    await gotoVault(page);
    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator(".vault-card")).toHaveCount(4);
    const before = await cardOrder(page);
    await page.evaluate(() => {
      document
        .querySelectorAll(".vault-card")
        .forEach((c) => ((c as Element & { __vtMarker?: string }).__vtMarker = c.id));
    });

    // Sort is a popover menu since #93, not a native <select>.
    await page.locator("#vault-sort-select").click();
    await page.locator('[data-sort-option="title_asc"]').click();
    await expect
      .poll(
        async () =>
          (await vtAnimations(page)).filter((a) =>
            a.pseudo.startsWith("::view-transition-group(vault-card-")
          ).length,
        { timeout: 2000 }
      )
      .toBe(4);
    const groups = (await vtAnimations(page)).filter((a) =>
      a.pseudo.startsWith("::view-transition-group(vault-card-")
    );
    // Destination-index stagger for 4 cards: 0/24/48/72ms.
    expect(groups.map((a) => a.delay).sort((x, y) => x - y)).toEqual([
      0, 24, 48, 72,
    ]);

    await expect.poll(() => vtKind(page), { timeout: 3000 }).toBeNull();
    const after = await cardOrder(page);
    expect(after).not.toEqual(before);
    expect([...after].sort()).toEqual([...before].sort());
    const markers = await page.evaluate(() =>
      [...document.querySelectorAll(".vault-card")].map(
        (c) => (c as Element & { __vtMarker?: string }).__vtMarker ?? null
      )
    );
    expect(markers).toEqual(after);
  });

  test("card tap morphs identity into the detail sheet header (first open)", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await countViewTransitions(page);
    await gotoVault(page);
    // Idle preload of the detail chunk (600ms timer) must land so the
    // sheet renders synchronously inside the transition update.
    await page.waitForTimeout(1500);

    await page.locator("#vault-card-demo-buyme-1").click();
    await expect
      .poll(
        async () =>
          (await vtAnimations(page)).some((a) =>
            a.pseudo.startsWith(
              "::view-transition-group(vault-identity-demo-buyme-1-"
            )
          ),
        { timeout: 2000 }
      )
      .toBe(true);
    expect(await vtKind(page)).toBe("detail");
    // Sheet is already mounted (no loading spinner) while morphing.
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    const names = await page.evaluate(() => {
      const header = document.querySelector(
        '[role="dialog"] [data-vault-identity]'
      );
      const card = document.querySelector(
        "#vault-card-demo-buyme-1 [data-vault-identity]"
      );
      return {
        header: header ? getComputedStyle(header).viewTransitionName : null,
        card: card ? getComputedStyle(card).viewTransitionName : null,
      };
    });
    expect(names.header).toMatch(/^vault-identity-demo-buyme-1-/);
    // The card gave up the name inside the update: exactly one owner.
    expect(names.card).toBe("none");

    await expect.poll(() => vtKind(page), { timeout: 3000 }).toBeNull();
    const focusedRole = await page.evaluate(
      () => document.activeElement?.getAttribute("role")
    );
    expect(focusedRole).toBe("dialog");

    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("reduced motion: no view transition runs, everything still works", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await countViewTransitions(page);
    await gotoVault(page);
    await page.waitForTimeout(1200);
    await page.locator("#mobile-nav-vouchers").click();
    await page.locator("#voucher-filter-gift_card").click();
    await expect(page.locator(".vault-card")).toHaveCount(2);
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await vtCount(page)).toBe(0);
    expect(await vtKind(page)).toBeNull();
    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("unsupported browser: plain updates, no remount flash, no errors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(document, "startViewTransition", {
        value: undefined,
        configurable: true,
      });
    });
    await gotoVault(page);
    await page.waitForTimeout(1200);
    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator(".vault-card")).toHaveCount(4);
    await page.evaluate(() => {
      const card = document.querySelector("#vault-card-demo-buyme-1") as
        | (Element & { __vtMarker?: string })
        | null;
      if (card) card.__vtMarker = "same-node";
    });
    await page.locator("#voucher-filter-gift_card").click();
    await expect(page.locator(".vault-card")).toHaveCount(2);
    const marker = await page.evaluate(
      () =>
        (
          document.querySelector("#vault-card-demo-buyme-1") as
            | (Element & { __vtMarker?: string })
            | null
        )?.__vtMarker ?? null
    );
    expect(marker).toBe("same-node");
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("dark mode + RTL: morph still pairs, direction from layout", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await countViewTransitions(page);
    await gotoVault(page);
    await page.waitForTimeout(1500);
    expect(
      await page.evaluate(() => document.documentElement.dir)
    ).toBe("rtl");
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect
      .poll(
        async () =>
          (await vtAnimations(page)).some((a) =>
            a.pseudo.includes("vault-identity-demo-buyme-1-")
          ),
        { timeout: 2000 }
      )
      .toBe(true);
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect.poll(() => vtKind(page), { timeout: 3000 }).toBeNull();
  });

  test("rapid filter taps interrupt cleanly and settle consistent", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await countViewTransitions(page);
    await gotoVault(page);
    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator(".vault-card")).toHaveCount(4);
    await page.locator("#voucher-filter-gift_card").click();
    await page.locator("#voucher-filter-all").click();
    await page.locator("#voucher-filter-store_credit").click();
    await expect(page.locator(".vault-card")).toHaveCount(2);
    await expect(
      page.locator("#voucher-filter-store_credit")
    ).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => vtKind(page), { timeout: 3000 }).toBeNull();
    expect(errors).toEqual([]);
  });
});
