import { expect, test } from "@playwright/test";

test.describe("Mobile Header Liquid Glass Dropdown Menu (Option A)", () => {
  test("iPhone 390px header shows only Bell + Menu orb, opens popover within viewport, launches modals, and closes on Escape", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    // Only 2 orbs visible on mobile header: Bell + Menu
    await expect(page.locator("#mobile-expiry-reminders-button")).toBeVisible();
    const menuBtn = page.locator("#mobile-header-menu-button");
    await expect(menuBtn).toBeVisible();
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#mobile-header-dropdown")).toHaveCount(0);

    // Open Liquid Glass dropdown
    await menuBtn.click();
    await expect(menuBtn).toHaveAttribute("aria-expanded", "true");
    const dropdown = page.locator("#mobile-header-dropdown");
    await expect(dropdown).toBeVisible();

    // Dropdown stays strictly inside 390px viewport (zero clipping/overflow)
    const box = await dropdown.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(8);
    expect(box!.x + box!.width).toBeLessThanOrEqual(382);

    // Escape closes dropdown cleanly
    await page.keyboard.press("Escape");
    await expect(dropdown).toHaveCount(0);
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");

    // Re-open and launch Settings modal from inside menu
    await menuBtn.click();
    await page.locator("#mobile-settings-button").click();
    await expect(dropdown).toHaveCount(0);
    await expect(page.locator("#vault-settings-modal")).toBeVisible();
    await page.locator("#close-settings-modal").click();

    // Re-open and launch iPhone Shortcut modal from inside menu
    await menuBtn.click();
    await page.locator("#mobile-shortcut-button").click();
    await expect(dropdown).toHaveCount(0);
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("menu opens with no gray backdrop rectangle and closes on outside click; copy is an icon button matching the barcode button", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const menuBtn = page.locator("#mobile-header-menu-button");
    await menuBtn.click();
    await expect(page.locator("#mobile-header-dropdown")).toBeVisible();

    // No backdrop overlay element anywhere (it rendered as a gray
    // rectangle trapped inside the transformed header capsule).
    await expect(page.locator(".bg-black\\/10")).toHaveCount(0);

    // Outside click still closes via the pointerdown listener.
    await page.mouse.click(380, 700);
    await expect(page.locator("#mobile-header-dropdown")).toHaveCount(0);
    await expect(menuBtn).toHaveAttribute("aria-expanded", "false");

    // Copy-code is icon-only, same size/style as the barcode button.
    const copy = page.locator("#copy-code-demo-buyme-1");
    const barcode = page.locator("#quick-barcode-demo-buyme-1");
    await copy.scrollIntoViewIfNeeded();
    await expect(copy).toHaveAttribute("aria-label", "העתק קוד");
    await expect(copy).toHaveText("");
    const copyBox = await copy.boundingBox();
    const barcodeBox = await barcode.boundingBox();
    expect(copyBox!.width).toBe(barcodeBox!.width);
    expect(copyBox!.height).toBe(barcodeBox!.height);
    expect(copyBox!.width).toBeGreaterThanOrEqual(44);
    expect(copyBox!.height).toBeGreaterThanOrEqual(44);
  });
});
