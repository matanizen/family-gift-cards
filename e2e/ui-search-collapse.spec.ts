import { expect, test, type Page } from "@playwright/test";

/**
 * Mobile search morph: search lives in an orb next to the expiry bell,
 * tapping it expands the pill in the header row and focuses the input
 * (keyboard), scrolling the list collapses it back into the orb while
 * KEEPING the filter active (gold dot on the orb), and reopening
 * restores the query. Demo mode, iPhone viewport.
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]'),
  ).toBeVisible();
}

test.describe("mobile search orb morph", () => {
  test("tap opens + focuses, typing filters, scroll collapses keeping filter, reopen restores, clear resets", async ({
    page,
  }) => {
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");
    const searchButton = page.locator("#mobile-search-button");
    const bell = page.locator("#mobile-expiry-reminders-button");
    const input = page.locator("#global-search-input");

    // Collapsed: orb next to the bell, same row, 44px target.
    await expect(searchButton).toBeVisible();
    await expect(header).toHaveAttribute("data-search-open", "false");
    const searchBox = await searchButton.boundingBox();
    const bellBox = await bell.boundingBox();
    expect(searchBox).not.toBeNull();
    expect(bellBox).not.toBeNull();
    expect(searchBox!.width).toBeGreaterThanOrEqual(44);
    expect(searchBox!.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(searchBox!.y - bellBox!.y)).toBeLessThan(2);
    // RTL: search orb sits inline-start of the bell (to its right).
    expect(searchBox!.x).toBeGreaterThan(bellBox!.x);

    const capsuleBefore = await page
      .locator(".chrome-capsule")
      .evaluate((el) => el.getBoundingClientRect().height);

    // Tap: pill morphs open in the same row, input focused.
    await searchButton.click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    await expect(input).toBeFocused();
    await page.waitForTimeout(450);
    const openBox = await input.boundingBox();
    expect(openBox).not.toBeNull();
    expect(openBox!.width).toBeGreaterThanOrEqual(300);
    // No layout jump: capsule height unchanged by the morph.
    const capsuleOpen = await page
      .locator(".chrome-capsule")
      .evaluate((el) => el.getBoundingClientRect().height);
    expect(Math.abs(capsuleOpen - capsuleBefore)).toBeLessThan(1);

    // Typing filters (existing behavior + empty state from #108).
    await input.fill("עזריאלי");
    await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();

    // A one-result list cannot scroll, so collapse here comes from
    // tapping elsewhere (blur); scroll-collapse is covered below with
    // a long list. Either way the filter must survive.
    await page.getByText("נמצאו 1 תוצאות").click();
    await expect(header).toHaveAttribute("data-search-open", "false");
    await expect(searchButton).toBeVisible();
    await expect(searchButton).toHaveAttribute(
      "aria-label",
      "חיפוש, פילטר פעיל",
    );
    await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();

    // Reopening restores the query intact.
    await searchButton.click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    await expect(input).toHaveValue("עזריאלי");
    await expect(input).toBeFocused();

    // X with text clears ONLY: pill stays open, input keeps focus
    // (keyboard stays up), full list returns. The X never closes;
    // only an outside tap or scrolling does.
    await page.locator('button[aria-label="נקה חיפוש"]:visible').click();
    await expect(input).toHaveValue("");
    await expect(header).toHaveAttribute("data-search-open", "true");
    await expect(input).toBeFocused();
    await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();
    // Empty query: no X at all (no close-on-X path), and no
    // close-search button anywhere.
    await expect(
      page.locator('button[aria-label="נקה חיפוש"]:visible'),
    ).toHaveCount(0);
    await expect(page.locator('button[aria-label="סגירת חיפוש"]')).toHaveCount(0);

    // Scrolling after the clear collapses to a PLAIN orb: no active
    // filter, so no gold dot / "פילטר פעיל" label.
    await page.waitForTimeout(700);
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(header).toHaveAttribute("data-search-open", "false");
    await expect(searchButton).toHaveAttribute("aria-label", "חיפוש בכספת");
    await page.evaluate(() => window.scrollTo(0, 0));

    // Escape closes and returns focus to the orb.
    await searchButton.click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    await expect(input).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(header).toHaveAttribute("data-search-open", "false");
    await expect(searchButton).toBeFocused();

    // Scrolling a long list collapses the pill back into the orb.
    await searchButton.click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    await page.waitForTimeout(700);
    await page.evaluate(() => window.scrollTo(0, 500));
    await expect(header).toHaveAttribute("data-search-open", "false");
    await expect(searchButton).toBeVisible();
  });

  test("blur with empty query collapses; tab switch while open resets cleanly", async ({
    page,
  }) => {
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");

    await page.locator("#mobile-search-button").click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    // Tap elsewhere (hero area) -> blur -> collapse.
    await page.locator("#home-balance-hero").click({ position: { x: 40, y: 40 } });
    await expect(header).toHaveAttribute("data-search-open", "false");

    // Open with a query, then switch tab: query clears, pill closes,
    // dock indicator still lands (no stuck chrome).
    await page.locator("#mobile-search-button").click();
    await page.locator("#global-search-input").fill("BUYME");
    await page.locator("#mobile-nav-vouchers").click();
    await expect(header).toHaveAttribute("data-search-open", "false");
    await expect(page.locator("#mobile-search-button")).toHaveAttribute(
      "aria-label",
      "חיפוש בכספת",
    );
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("reduced motion: morph is instant, states still work", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoVault(page);
    const header = page.locator("header[data-scroll-chrome]");
    await page.locator("#mobile-search-button").click();
    await expect(header).toHaveAttribute("data-search-open", "true");
    await expect(page.locator("#global-search-input")).toBeFocused();
    const duration = await page
      .locator(".search-morph")
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(duration).toBe("0s");
  });
});
