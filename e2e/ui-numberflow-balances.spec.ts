import { expect, test, type Page } from "@playwright/test";

/**
 * NumberFlow balances: deduction / mark-used / reactivate roll the
 * live balance digits (detail panel, card, hero) while the layout
 * stays exactly as before — digits LTR, ₪ visually right of them,
 * DOM text still "₪\u2009320" like formatMoney. Reduced motion
 * swaps the value instantly.
 */

async function openVaultMobile(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]')
  ).toBeVisible();
}

test.describe("NumberFlow animated balances", () => {
  test("deduction and mark-used update detail, card and hero balances", async ({
    page,
  }) => {
    await openVaultMobile(page);

    // Hero total + card balance are animated-money, LTR, ₪ right of digits.
    const heroMoney = page.locator("#home-balance-hero [data-animated-money]").first();
    await expect(heroMoney).toHaveAttribute("dir", "ltr");
    await expect(heroMoney).toContainText("₪\u20091,054");
    const heroBoxes = await heroMoney.evaluate((el) => {
      const symbol = el.querySelector('[aria-hidden="true"] > span')!.getBoundingClientRect();
      const digits = el.querySelector("number-flow-react")!.getBoundingClientRect();
      return { symbolX: symbol.x, digitsRight: digits.right };
    });
    expect(heroBoxes.symbolX).toBeGreaterThanOrEqual(heroBoxes.digitsRight - 1);

    const cardMoney = page.locator(
      "#vault-card-demo-buyme-1 [data-animated-money]"
    );
    await expect(cardMoney).toContainText("₪\u2009320");

    // Detail panel: deduct 50 -> 270, mark used -> 0, reactivate -> 270.
    await page.locator("#vault-card-demo-buyme-1").click();
    const detailMoney = page
      .getByRole("dialog")
      .locator("[data-animated-money]")
      .first();
    await expect(detailMoney).toContainText("₪\u2009320");
    await expect(detailMoney.locator("number-flow-react")).toHaveCount(1);

    await page.locator("#deduct-balance-input").fill("50");
    await page.locator("#deduct-balance-submit").click();
    await expect(detailMoney).toContainText("₪\u2009270");

    await page.locator("#toggle-used-button").scrollIntoViewIfNeeded();
    await page.locator("#toggle-used-button").click();
    await expect(detailMoney).toContainText("₪\u20090");

    await page.locator("#toggle-used-button").click();
    await expect(detailMoney).toContainText("₪\u2009270");

    // Close: card + hero reflect the deduction (1,054 - 50).
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(cardMoney).toContainText("₪\u2009270");
    await expect(heroMoney).toContainText("₪\u20091,004");
  });

  test("reduced motion still lands on the exact new balance", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openVaultMobile(page);
    await page.locator("#vault-card-demo-buyme-1").click();
    const detailMoney = page
      .getByRole("dialog")
      .locator("[data-animated-money]")
      .first();
    await expect(detailMoney).toContainText("₪\u2009320");

    await page.locator("#deduct-balance-input").fill("19.5");
    await page.locator("#deduct-balance-submit").click();
    await expect(detailMoney).toContainText("₪\u2009300.5");
  });
});
