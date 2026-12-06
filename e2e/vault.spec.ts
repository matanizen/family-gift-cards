import { expect, test } from "@playwright/test";

test.describe("Family Vault PWA — Core E2E & Regression Suite", () => {
  test("desktop RTL layout, single H1, complete search, and clear search", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await page.goto("/", { waitUntil: "domcontentloaded" });

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    await expect(page.locator("header h1")).toHaveCount(1);

    // Search by store credit branch ("עזריאלי") — previously missed by global search
    const search = page.locator("#global-search-input");
    await search.fill("עזריאלי");
    await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();

    // Empty search displays Hebrew clear-search button
    await search.fill("zzzz-no-match");
    await expect(page.locator("#empty-clear-search")).toBeVisible();
    await page.locator("#empty-clear-search").click();
    await expect(search).toHaveValue("");
    await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test("balance deduction Hebrew validation, fractional spend, and undo preserving partial balance", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#vault-card-demo-buyme-1").click();

    // Over-balance shows custom Hebrew error (not English browser tooltip)
    await page.locator("#deduct-balance-input").fill("999");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.locator("#deduct-balance-error")).toContainText(
      "הסכום גבוה מהיתרה הזמינה"
    );

    // Fractional deduction (< ₪1) succeeds (previously blocked by min="1")
    await page.locator("#deduct-balance-input").fill("0.5");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.getByRole("dialog")).toContainText("319.5");

    // Deduct another 49.5 -> 270 remaining
    await page.locator("#deduct-balance-input").fill("49.5");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.getByRole("dialog")).toContainText("270");

    // Mark as used -> 0, then reactivate -> restores exact 270 (NOT 500!)
    await page.locator("#toggle-used-button").click();
    await expect(page.locator("#toggle-used-button")).toContainText(
      "החזר לפעיל"
    );
    await page.locator("#toggle-used-button").click();
    await expect(page.getByRole("dialog")).toContainText("270");

    // Escape closes ItemDetailSheet
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("two-step delete confirmation protects against accidental taps", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#vault-card-demo-fox-2").click();

    // First click asks for confirmation, item is NOT deleted yet
    await page.locator("#delete-item-button").click();
    await expect(page.locator("#confirm-delete-button")).toBeVisible();
    await page.locator("#cancel-delete-button").click();
    await expect(page.getByRole("dialog")).toBeVisible();

    // Second confirmation actually deletes
    await page.locator("#delete-item-button").click();
    await page.locator("#confirm-delete-button").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("#vault-card-demo-fox-2")).toHaveCount(0);
  });

  test("document detail sheet shows copyable reference number & tab switch resets sub-filter", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await page.locator("#desktop-nav-documents").click();

    // Open car insurance document -> verify reference number POL-8829104 is visible & copyable
    await page.locator("#vault-card-demo-doc-car-5").click();
    await expect(page.getByRole("dialog")).toContainText("POL-8829104");
    await expect(page.locator("#sheet-copy-ref")).toBeVisible();
    await page.keyboard.press("Escape");

    // Filter to empty category, switch to Home and back -> resets to "הכל"
    await page.locator("#doc-filter-כללי").click();
    await expect(page.getByText("לא נמצאו פריטים להצגה")).toBeVisible();
    await page.locator("#desktop-nav-home").click();
    await page.locator("#desktop-nav-documents").click();
    await expect(page.locator("#vault-card-demo-doc-car-5")).toBeVisible();
  });

  test("AddItemModal supports USD gift card, store credit receipt number, and Escape close", async ({
    page,
  }) => {
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Create a $100 USD Gift Card
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("Amazon Gift Card");
    await page.locator("#input-merchant").fill("Amazon");
    await page.locator("#input-amount").fill("100");
    await page.locator("#input-currency").selectOption("USD");
    await page.locator("#submit-add-item").click();

    await expect(page.getByText("Amazon Gift Card")).toBeVisible();
    await expect(page.getByText("+ $\u2009100")).toBeVisible();

    // Create a Store Credit with receipt number
    await page.locator("#desktop-add-button").click();
    await page.locator("#pick-type-store_credit").click();
    await expect(page.locator("#input-receipt-number")).toBeVisible();
    await page.locator("#input-title").fill("זיכוי בדיקה");
    await page.locator("#input-merchant").fill("Castro");
    await page.locator("#input-amount").fill("150");
    await page.locator("#input-receipt-number").fill("CST-7788");
    await page.locator("#submit-add-item").click();

    await page.getByText("זיכוי בדיקה").click();
    await expect(page.getByRole("dialog")).toContainText("CST-7788");
    await page.keyboard.press("Escape");

    // Escape closes AddItemModal
    await page.locator("#desktop-add-button").click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("/login?error=auth_failed displays Hebrew error alert", async ({
    page,
  }) => {
    await page.goto("/login?error=auth_failed", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("#login-error-banner")).toBeVisible();
    await expect(page.locator("#login-error-banner")).toContainText(
      "ההתחברות עם Google לא הושלמה"
    );
  });

  test("mobile iPhone (390x844): clean header padding, full-width search, scroll-to-top, and zero modal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });

    // Verify top header isn't clipped at y=0 and search bar has ample width
    const titleBox = await page.locator("header h1").boundingBox();
    const searchBox = await page.locator("#global-search-input").boundingBox();
    expect(titleBox).not.toBeNull();
    expect(searchBox).not.toBeNull();
    expect(titleBox!.y).toBeGreaterThanOrEqual(8);
    expect(searchBox!.width).toBeGreaterThanOrEqual(300);

    // Scroll down and switch tab -> scrolls back to top (y=0)
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.locator("#mobile-nav-vouchers").click();
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBe(0);

    // Open Add modal and verify zero horizontal overflow across all 3 types
    await page.locator("#mobile-add-button").click({ force: true });
    for (const type of ["gift_card", "store_credit", "document"]) {
      await page.locator(`#pick-type-${type}`).click();
      const overflow = await page.evaluate(() => {
        const form = document.querySelector("form");
        return form ? form.scrollWidth - form.clientWidth : -1;
      });
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });
});
