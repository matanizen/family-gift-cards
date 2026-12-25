import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #70: shrinking dock/header, floating capsule, scroll-edge fade,
 * measured in a real browser at iPhone size. The header reserves its
 * expanded height in flow, so compacting must not move content.
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('#vault-workspace[data-hydrated="true"]')).toBeVisible();
}

async function chromeHeights(page: Page) {
  return page.evaluate(() => {
    const capsule = document.querySelector(".chrome-capsule");
    const dock = document.querySelector('nav[aria-label="ניווט תחתון"] > div');
    const main = document.querySelector("main");
    return {
      capsule: capsule?.getBoundingClientRect().height ?? 0,
      dock: dock?.getBoundingClientRect().height ?? 0,
      // Document position of the content: must not move when chrome shrinks.
      mainDocTop: main
        ? main.getBoundingClientRect().top + window.scrollY
        : -1,
      scrollY: window.scrollY,
    };
  });
}

test.describe("scroll chrome: shrink, capsule, edge fade (#70)", () => {
  test("dock/header shrink on scroll down, restore on scroll up, no content jump", async ({
    page,
  }) => {
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");
    const dock = page.locator('nav[data-scroll-chrome]');
    await expect(header).toHaveAttribute("data-scroll-chrome", "expanded");
    await expect(dock).toHaveAttribute("data-scroll-chrome", "expanded");

    const expanded = await chromeHeights(page);
    expect(expanded.capsule).toBeGreaterThan(100);

    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(header).toHaveAttribute("data-scroll-chrome", "compact");
    await expect(dock).toHaveAttribute("data-scroll-chrome", "compact");
    // Let the 280ms shrink transition settle before measuring.
    await page.waitForTimeout(450);

    const compact = await chromeHeights(page);
    expect(expanded.capsule - compact.capsule).toBeGreaterThanOrEqual(8);
    expect(expanded.dock - compact.dock).toBeGreaterThanOrEqual(8);
    // No layout jump: content document position is unchanged.
    expect(Math.abs(compact.mainDocTop - expanded.mainDocTop)).toBeLessThan(1);

    // Edge fades are visible while content is under the chrome.
    for (const fade of await page.locator(".scroll-edge-fade").all()) {
      await expect(fade).toHaveAttribute("data-visible", "true");
      const opacity = await fade.evaluate(
        (el) => getComputedStyle(el).opacity,
      );
      expect(Number(opacity)).toBeGreaterThan(0.9);
    }

    // Compact targets keep the 44px floor.
    for (const selector of [
      "#mobile-nav-home",
      "#mobile-nav-vouchers",
      "#mobile-nav-documents",
      "#mobile-add-button",
      "#global-search-input",
      "#mobile-expiry-reminders-button",
    ]) {
      const box = await page.locator(selector).boundingBox();
      expect(box, selector).not.toBeNull();
      expect(box!.height, selector).toBeGreaterThanOrEqual(43.5);
      expect(box!.width, selector).toBeGreaterThanOrEqual(43.5);
    }

    // Scroll up restores both.
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect(header).toHaveAttribute("data-scroll-chrome", "expanded");
    await expect(dock).toHaveAttribute("data-scroll-chrome", "expanded");
    await page.waitForTimeout(450);
    const restored = await chromeHeights(page);
    expect(Math.abs(restored.capsule - expanded.capsule)).toBeLessThan(1);
    expect(Math.abs(restored.dock - expanded.dock)).toBeLessThan(1);
  });

  test("focusing search restores and holds the header expanded", async ({
    page,
  }) => {
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(header).toHaveAttribute("data-scroll-chrome", "compact");

    await page.locator("#global-search-input").focus();
    await expect(header).toHaveAttribute("data-scroll-chrome", "expanded");
  });

  test("reduced motion: chrome never shrinks", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");
    const dock = page.locator('nav[data-scroll-chrome]');

    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(300);
    await expect(header).toHaveAttribute("data-scroll-chrome", "expanded");
    await expect(dock).toHaveAttribute("data-scroll-chrome", "expanded");
  });
});
