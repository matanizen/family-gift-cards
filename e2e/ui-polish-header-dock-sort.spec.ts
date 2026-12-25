import { expect, test, type Page } from "@playwright/test";

/**
 * Production polish after #70 (Matan's device feedback):
 * 1. No scroll-edge fade at all (removed entirely after device
 *    feedback: even masked blur looked odd over the hero in scroll).
 * 2. Tab switch while the dock is compact — from a shallow scroll too,
 *    where jump inference used to miss it — must expand the chrome in
 *    the same batch as the tab change, so dock layout is static while
 *    the indicator glides. A tap focusing a tab must not force-expand.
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
  test("no scroll-edge fade exists, scrolled or not", async ({ page }) => {
    await gotoVault(page);
    await expect(page.locator(".scroll-edge-fade")).toHaveCount(0);
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(300);
    await expect(page.locator(".scroll-edge-fade")).toHaveCount(0);
  });

  for (const scrollY of [220, 900]) {
    test(`tab switch while dock compact (scrollY=${scrollY}): layout static, indicator glides`, async ({
      page,
    }) => {
      await gotoVault(page);
      const dock = page.locator("nav[data-scroll-chrome]");
      await page.evaluate((y) => window.scrollTo(0, y), scrollY);
      await expect(dock).toHaveAttribute("data-scroll-chrome", "compact");
      await page.waitForTimeout(450);
      const compactBox = await dock.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height };
      });

      // Sample dock layout + indicator position every frame from the
      // tap. Chrome must already be at its expanded size in the first
      // sample (expanded in the tab-change batch) and stay there,
      // while the indicator's x actually moves (it glides, not snaps).
      await page.locator("#mobile-nav-vouchers").click();
      const samples = await page.evaluate(async () => {
        const nav = document.querySelector("nav[data-scroll-chrome]")!;
        const inner = nav.firstElementChild!;
        const indicator = nav.querySelector(".liquid-tab-indicator")!;
        const frames: { w: number; h: number; x: number }[] = [];
        for (let i = 0; i < 24; i++) {
          const r = inner.getBoundingClientRect();
          frames.push({
            w: r.width,
            h: r.height,
            x: indicator.getBoundingClientRect().x,
          });
          await new Promise((res) => requestAnimationFrame(res));
        }
        return frames;
      });
      await expect(dock).toHaveAttribute("data-scroll-chrome", "expanded");
      const last = samples[samples.length - 1];
      expect(last.h).toBeGreaterThan(compactBox.height + 4);
      // Layout static from the very first frame after the tap: no
      // intermediate widths/heights under the gliding pill. This is
      // the shallow-scroll case jump inference used to miss.
      for (const f of samples) {
        expect(Math.abs(f.h - last.h)).toBeLessThan(1.5);
        expect(Math.abs(f.w - last.w)).toBeLessThan(1.5);
      }
      // Indicator really glided: its x changed across frames.
      const xs = samples.map((f) => f.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(20);
      // Indicator keeps its glide transition.
      const indicatorTransition = await page
        .locator('nav[aria-label="ניווט תחתון"] .liquid-tab-indicator')
        .evaluate((el) => getComputedStyle(el).transitionProperty);
      expect(indicatorTransition).toContain("transform");
    });
  }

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
      // Ring hugs the compact visual pill inside the 44px hit box.
      const cs = getComputedStyle(el.querySelector(".compact-visual") ?? el);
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
