import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #71 card→detail shared element, after the list layout morph
 * was removed: on device it read as slow ghosting (~0.5s of overlapping
 * card snapshots) and the root snapshot flattened the glass dock, so
 * the dock appeared to vanish and return on every filter tap. Filter /
 * sort / tag now apply instantly with a short entering-card fade.
 * Measured here at iPhone size against the demo vault: no view
 * transition runs for filter/sort, the dock's box and opacity are
 * static across the change, DOM node identity is preserved, the
 * identity morph still pairs on first detail open, and the
 * reduced-motion / unsupported fallbacks hold. Pure naming/gate logic
 * is pinned in src/lib/__tests__/view-transitions.test.ts.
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
  test("filter applies instantly, dock stays put, nodes preserved", async ({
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

    // Sample the dock every frame across the filter change: it must
    // never move, shrink, or fade (the old root snapshot flattened
    // its glass, so it appeared to vanish and return).
    await page.evaluate(() => {
      const w = window as unknown as {
        __dockSamples: Array<{ x: number; y: number; w: number; h: number; o: string }>;
      };
      w.__dockSamples = [];
      const dock = document.querySelector('nav[aria-label="ניווט תחתון"]');
      const sample = () => {
        if (dock) {
          const r = dock.getBoundingClientRect();
          w.__dockSamples.push({
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            o: getComputedStyle(dock).opacity,
          });
        }
        if (w.__dockSamples.length < 40) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    // Measure inside the page: wall-clock around a Playwright click
    // includes CDP round-trips and runner scheduling, which alone can
    // exceed the budget on a loaded CI machine (observed 671ms) even
    // though the filter itself applied in one frame. In-page timing
    // from click dispatch to the settled DOM is the actual product
    // behavior under test.
    const settleMs = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const button = document.querySelector<HTMLElement>(
            "#voucher-filter-gift_card"
          );
          if (!button) return resolve(Number.POSITIVE_INFINITY);
          const startedAt = performance.now();
          const check = () => {
            const settled =
              button.getAttribute("aria-pressed") === "true" &&
              document.querySelectorAll(".vault-card").length === 2;
            if (settled) {
              resolve(performance.now() - startedAt);
            } else if (performance.now() - startedAt > 5000) {
              resolve(Number.POSITIVE_INFINITY);
            } else {
              requestAnimationFrame(check);
            }
          };
          button.click();
          requestAnimationFrame(check);
        })
    );
    await expect(page.locator("#voucher-filter-gift_card")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(page.locator(".vault-card")).toHaveCount(2);
    // Instant: settled well under the old ~490ms morph+stagger.
    expect(settleMs).toBeLessThan(400);
    // Let the dock sampler collect its full window.
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as { __dockSamples: unknown[] })
                .__dockSamples.length
          ),
        { timeout: 5000 }
      )
      .toBeGreaterThanOrEqual(40);

    // No view transition ran for the filter, and none is tagged.
    expect(await vtCount(page)).toBe(0);
    expect(await vtKind(page)).toBeNull();
    expect(await vtAnimations(page)).toEqual([]);

    const samples = await page.evaluate(
      () =>
        (
          window as unknown as {
            __dockSamples: Array<{ x: number; y: number; w: number; h: number; o: string }>;
          }
        ).__dockSamples
    );
    expect(samples.length).toBeGreaterThan(10);
    const first = samples[0];
    for (const sample of samples) {
      expect(Math.abs(sample.x - first.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(sample.y - first.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(sample.w - first.w)).toBeLessThanOrEqual(1);
      expect(Math.abs(sample.h - first.h)).toBeLessThanOrEqual(1);
      expect(sample.o).toBe("1");
    }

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

  test("sort reorders instantly, nodes preserved, no transition", async ({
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
      .poll(() => cardOrder(page), { timeout: 2000 })
      .not.toEqual(before);
    const after = await cardOrder(page);
    expect([...after].sort()).toEqual([...before].sort());
    expect(await vtCount(page)).toBe(0);
    expect(await vtKind(page)).toBeNull();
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

  test("rapid filter taps settle consistent with no transition", async ({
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
    expect(await vtCount(page)).toBe(0);
    expect(await vtKind(page)).toBeNull();
    expect(errors).toEqual([]);
  });
});
