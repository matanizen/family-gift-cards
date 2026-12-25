import { expect, test, type Page } from "@playwright/test";

/**
 * Production polish after #70 (Matan's device feedback):
 * 1. Scroll-edge fade must not paint a milky canvas band over saturated
 *    surfaces — masked backdrop blur + faint tint, short strip.
 * 2. Tab switch while the dock is compact must not animate dock layout
 *    under the gliding indicator (instant snap on programmatic jump),
 *    and a tap focusing a tab must not force-expand the dock.
 * 3. Sort is a compact popover menu (not a native select grey block);
 *    no focus ring after touch, ring present for keyboard.
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]')
  ).toBeVisible();
}

test.describe("UI polish: header fade, dock tab switch, sort menu", () => {
  test("top edge fade is a short masked blur, not a canvas wash", async ({
    page,
  }) => {
    await gotoVault(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const fade = page.locator(".scroll-edge-fade--top");
    await expect(fade).toHaveAttribute("data-visible", "true");
    const style = await fade.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        height: el.getBoundingClientRect().height,
        backdropFilter: cs.backdropFilter + " " + (cs as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter,
        maskImage: cs.maskImage,
        backgroundImage: cs.backgroundImage,
      };
    });
    expect(style.height).toBeLessThanOrEqual(24);
    // backdrop-filter blur itself is source-guarded in unit tests:
    // headless Chromium reports computed backdrop-filter as none.
    expect(style.maskImage).toContain("linear-gradient");
    // Faint tint only: no near-opaque canvas stop (the old 88% wash).
    expect(style.backgroundImage).not.toMatch(/88%|92%/);
  });

  test("tab switch while dock compact snaps layout, indicator still glides", async ({
    page,
  }) => {
    await gotoVault(page);
    const dock = page.locator("nav[data-scroll-chrome]");
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(dock).toHaveAttribute("data-scroll-chrome", "compact");
    await page.waitForTimeout(450);
    const compactHeight = await dock.evaluate(
      (el) => el.getBoundingClientRect().height
    );

    // Tap another tab: scroll jumps to top, dock expands. Sample the
    // dock height over the next frames — with the instant snap it is
    // at full height immediately, not animating through intermediates.
    await page.locator("#mobile-nav-vouchers").click();
    const samples = await page.evaluate(async () => {
      const nav = document.querySelector("nav[data-scroll-chrome]")!;
      const heights: number[] = [];
      for (let i = 0; i < 8; i++) {
        heights.push(nav.getBoundingClientRect().height);
        await new Promise((r) => requestAnimationFrame(r));
      }
      return heights;
    });
    await expect(dock).toHaveAttribute("data-scroll-chrome", "expanded");
    const expandedHeight = samples[samples.length - 1];
    expect(expandedHeight).toBeGreaterThan(compactHeight + 4);
    // No intermediate layout heights after the first sample.
    for (const h of samples.slice(1)) {
      expect(Math.abs(h - expandedHeight)).toBeLessThan(1.5);
    }
    // Indicator keeps its glide transition.
    const indicatorTransition = await page
      .locator('nav[aria-label="ניווט תחתון"] .liquid-tab-indicator')
      .evaluate((el) => getComputedStyle(el).transitionProperty);
    expect(indicatorTransition).toContain("transform");
  });

  test("sort menu is a compact popover; no ring after tap, ring on keyboard", async ({
    page,
  }) => {
    await gotoVault(page);
    const sortButton = page.locator("#vault-sort-select");
    await expect(sortButton).toBeVisible();
    // Not a native select anymore.
    expect(await sortButton.evaluate((el) => el.tagName)).toBe("BUTTON");

    await sortButton.click();
    const menu = page.locator("#vault-sort-menu");
    await expect(menu).toBeVisible();
    const menuBox = await menu.boundingBox();
    expect(menuBox).not.toBeNull();
    expect(menuBox!.width).toBeLessThanOrEqual(240);
    await expect(
      menu.locator('[data-sort-option="newest"]')
    ).toHaveAttribute("aria-checked", "true");

    await menu.locator('[data-sort-option="balance_desc"]').click();
    await expect(menu).toBeHidden();
    await expect(sortButton).toHaveAttribute("data-value", "balance_desc");
    // Touch/click focus must not leave the blue ring hanging.
    const outlineAfterTap = await sortButton.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: cs.outlineWidth, style: cs.outlineStyle };
    });
    expect(
      outlineAfterTap.style === "none" || outlineAfterTap.width === "0px"
    ).toBe(true);

    // Keyboard: tabbing to the button shows the ring, arrows open menu.
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await sortButton.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    const outlineKeyboard = await sortButton.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { width: cs.outlineWidth, style: cs.outlineStyle };
    });
    expect(outlineKeyboard.style).toBe("solid");
    expect(parseFloat(outlineKeyboard.width)).toBeGreaterThanOrEqual(3);

    await page.keyboard.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(sortButton).toBeFocused();
  });
});
