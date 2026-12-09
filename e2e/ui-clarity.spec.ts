import { expect, test } from "@playwright/test";

test.describe("Apple Wallet UI Clarity & Mobile Layout Polish", () => {
  test("iPhone (390x844): above-the-fold Hero + first card, single-row filter bars, zero overflow, and pinned ItemDetailSheet footer", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]')
    ).toBeVisible();

    // 1. Home Hero & first active card both visible cleanly above the fold on iPhone
    const heroBox = await page.locator("#home-balance-hero").boundingBox();
    const firstCardBox = await page.locator("main article").first().boundingBox();
    expect(heroBox).not.toBeNull();
    expect(firstCardBox).not.toBeNull();
    expect(heroBox!.height).toBeLessThanOrEqual(210);
    expect(firstCardBox!.y).toBeLessThan(560);

    // Verify zero horizontal page overflow on Home
    const homeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(homeOverflow).toBeLessThanOrEqual(1);

    // 2. Vouchers tab: compact summary strip + single-row filter strip + zero overflow
    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator("#vouchers-summary-strip")).toBeVisible();
    const voucherFilterBar = await page
      .locator("#voucher-filter-bar")
      .boundingBox();
    expect(voucherFilterBar).not.toBeNull();
    expect(voucherFilterBar!.height).toBeLessThanOrEqual(46);

    const vouchersOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(vouchersOverflow).toBeLessThanOrEqual(1);

    // 3. Documents tab: single-row scrollable category strip + zero overflow
    await page.locator("#mobile-nav-documents").click();
    const docFilterBar = await page.locator("#doc-filter-bar").boundingBox();
    expect(docFilterBar).not.toBeNull();
    expect(docFilterBar!.height).toBeLessThanOrEqual(46);

    const docsOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(docsOverflow).toBeLessThanOrEqual(1);

    // 4. ItemDetailSheet: unified Checkout Pass (pure white barcode surface) + pinned action footer
    await page.locator("#mobile-nav-home").click();
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.locator("#detail-sheet-title")).toBeVisible();
    await expect(page.locator("#checkout-code-card")).toBeVisible();

    const previewBg = await page
      .locator("#checkout-code-preview-trigger")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(previewBg).toBe("rgb(255, 255, 255)");

    // Pinned footer buttons settle cleanly inside the 844px iPhone viewport without scrolling
    await expect
      .poll(async () => {
        const toggleBox = await page
          .locator("#toggle-used-button")
          .boundingBox();
        const deleteBox = await page
          .locator("#delete-item-button")
          .boundingBox();
        if (!toggleBox || !deleteBox) return Infinity;
        return Math.max(
          toggleBox.y + toggleBox.height,
          deleteBox.y + deleteBox.height
        );
      })
      .toBeLessThanOrEqual(844);

    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
});
