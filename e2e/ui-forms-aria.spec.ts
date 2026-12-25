import { expect, test } from "@playwright/test";

/**
 * Issue #74, measured in a real browser: skip link is the first Tab
 * stop and lands focus on <main>; the header menu and the balance
 * tablist are fully keyboard-operable (RTL arrows); a form error is
 * programmatically associated with its input; decorative Lucide icons
 * are aria-hidden at runtime; text scales to 200% root font size
 * without horizontal overflow; the PIN field asks for a numeric
 * keyboard.
 */

test.describe("forms & ARIA (#74)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]'),
    ).toBeVisible();
  });

  test("skip link first, menu arrows, icons hidden, 200% text", async ({
    page,
  }) => {
    // Skip link: first Tab stop, Enter moves focus to <main>.
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "דלג לתוכן" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();

    // Header menu: ArrowDown opens + focuses first item, arrows move,
    // Escape closes and returns focus to the trigger.
    const trigger = page.locator("#mobile-header-menu-button");
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    const menu = page.locator("#mobile-header-dropdown");
    await expect(menu).toBeVisible();
    const items = menu.locator('[role="menuitem"]');
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();

    // Decorative icons: every Lucide svg is aria-hidden at runtime.
    const unhidden = await page.evaluate(
      () =>
        [...document.querySelectorAll("svg.lucide")].filter(
          (el) => el.getAttribute("aria-hidden") !== "true",
        ).length,
    );
    expect(unhidden).toBe(0);

    // Dynamic Type / browser font size: 200% root scales text and
    // does not break layout horizontally.
    const before = await page
      .locator("#mobile-nav-home")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    const after = await page
      .locator("#mobile-nav-home")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(after).toBeGreaterThanOrEqual(before * 1.9);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("balance tablist RTL arrows + error association + PIN inputMode", async ({
    page,
  }) => {
    // Open the first card via its stretched open-button (keyboard path).
    const openButton = page.locator("button.card-open").first();
    await openButton.focus();
    await page.keyboard.press("Enter");
    const deductTab = page.locator("#balance-tab-deduct");
    await expect(deductTab).toBeVisible();
    await expect(deductTab).toHaveAttribute("aria-selected", "true");
    await expect(deductTab).toHaveAttribute("tabindex", "0");
    await expect(page.locator("#balance-tab-set")).toHaveAttribute(
      "tabindex",
      "-1",
    );

    // Error association: deduct more than the balance.
    await page.locator("#deduct-balance-input").fill("999999");
    await page.locator("#deduct-balance-submit").click();
    const error = page.locator("#deduct-balance-error");
    await expect(error).toBeVisible();
    await expect(page.locator("#deduct-balance-input")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(page.locator("#deduct-balance-input")).toHaveAttribute(
      "aria-describedby",
      "deduct-balance-error",
    );

    // RTL tablist: ArrowLeft moves to the next tab and selects it.
    await deductTab.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator("#balance-tab-set")).toBeFocused();
    await expect(page.locator("#balance-tab-set")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("End");
    await expect(page.locator("#balance-tab-ai")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(deductTab).toBeFocused();

    // Close the sheet, open add-item, PIN asks for numeric keyboard.
    await page.keyboard.press("Escape");
    await page.locator("#mobile-add-button").click();
    const pin = page.locator("#input-pin");
    await expect(pin).toBeVisible();
    await expect(pin).toHaveAttribute("inputmode", "numeric");
  });
});

// CI retrigger: previous run failed in 27s before tests (infra/audit step).
