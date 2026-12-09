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
});
