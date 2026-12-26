import { expect, test, type Page } from "@playwright/test";

/**
 * Issues #66 (press feedback + hover gating) and #68 (≥44px targets,
 * aria-pressed, focus-visible), measured in a real browser at iPhone size.
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('#vault-workspace[data-hydrated="true"]')).toBeVisible();
}

/** Every visible tappable element inside `root` smaller than 44×44. */
async function undersizedTargets(page: Page, root = "body") {
  return page.evaluate((rootSelector) => {
    const scope = document.querySelector(rootSelector);
    if (!scope) return [`missing root ${rootSelector}`];
    const selector =
      'button, a[href], select, textarea, [role="button"], [tabindex="0"], ' +
      'input:not([type="hidden"]):not([type="file"]):not([type="checkbox"]):not([type="radio"])';
    const offenders: string[] = [];
    for (const el of scope.querySelectorAll(selector)) {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (
        rect.width === 0 ||
        rect.height === 0 ||
        style.display === "none" ||
        style.visibility === "hidden"
      ) {
        continue;
      }
      if (rect.width < 43.5 || rect.height < 43.5) {
        const label =
          el.getAttribute("aria-label") ??
          el.id ??
          el.textContent?.trim().slice(0, 30) ??
          el.tagName;
        offenders.push(
          `${label}: ${Math.round(rect.width)}×${Math.round(rect.height)}`,
        );
      }
    }
    return offenders;
  }, root);
}

test.describe("press feedback, hover gating, touch targets, focus (#66, #68)", () => {
  test("every visible tappable element is ≥44×44 on home, vouchers and documents", async ({
    page,
  }) => {
    await gotoVault(page);
    expect(await undersizedTargets(page)).toEqual([]);

    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator("#voucher-filter-bar")).toBeVisible();
    expect(await undersizedTargets(page)).toEqual([]);

    await page.locator("#mobile-nav-documents").click();
    await expect(page.locator("#doc-filter-bar")).toBeVisible();
    expect(await undersizedTargets(page)).toEqual([]);
  });

  test("filters expose aria-pressed and clear-search is a 44px target", async ({
    page,
  }) => {
    await gotoVault(page);
    await page.locator("#mobile-nav-vouchers").click();

    const all = page.locator("#voucher-filter-all");
    const giftCards = page.locator("#voucher-filter-gift_card");
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expect(giftCards).toHaveAttribute("aria-pressed", "false");
    await giftCards.click();
    await expect(giftCards).toHaveAttribute("aria-pressed", "true");
    await expect(all).toHaveAttribute("aria-pressed", "false");

    const tagFilter = page.locator("#tag-filter-bar button[aria-pressed]").first();
    if ((await tagFilter.count()) > 0) {
      await expect(tagFilter).toHaveAttribute("aria-pressed", "false");
      await tagFilter.click();
      await expect(tagFilter).toHaveAttribute("aria-pressed", "true");
    }

    // Compact visuals: filter pill frame 36px, tag chip 32px, both
    // inside 44px hit boxes.
    const pillHeights = await giftCards.evaluate((el) => ({
      hit: el.getBoundingClientRect().height,
      visual: el.querySelector(".compact-visual")?.getBoundingClientRect()
        .height,
    }));
    expect(pillHeights.hit).toBeGreaterThanOrEqual(44);
    expect(pillHeights.visual).toBe(36);
    if ((await tagFilter.count()) > 0) {
      const tagHeights = await tagFilter.evaluate((el) => ({
        hit: el.getBoundingClientRect().height,
        visual: el.querySelector(".compact-visual")?.getBoundingClientRect()
          .height,
      }));
      expect(tagHeights.hit).toBeGreaterThanOrEqual(44);
      expect(tagHeights.visual).toBe(32);
    }

    await page.locator("#mobile-search-button").click();
    await page.locator("#global-search-input").fill("BUYME");
    const clear = page.locator('button[aria-label="נקה חיפוש"]:visible');
    const box = await clear.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await clear.click();
    await expect(page.locator("#global-search-input")).toHaveValue("");
  });

  test("card scales on press, inner actions do not scale the card, detail targets ≥44", async ({
    page,
  }) => {
    await gotoVault(page);
    const card = page.locator("#vault-card-demo-buyme-1");
    await card.scrollIntoViewIfNeeded();
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();

    // Press on the card body (title area, away from inner buttons).
    await page.mouse.move(cardBox!.x + 60, cardBox!.y + 30);
    await page.mouse.down();
    await page.waitForTimeout(250);
    const pressedTransform = await card.evaluate(
      (el) => getComputedStyle(el).transform,
    );
    expect(pressedTransform).toContain("matrix(0.98");
    await page.mouse.up();

    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(
      await undersizedTargets(page, '[role="dialog"]'),
    ).toEqual([]);
    await page.locator("#close-detail-sheet").click();
    await expect(dialog).toHaveCount(0);

    // Pressing copy must not scale the whole card.
    const copy = page.locator("#copy-code-demo-buyme-1");
    await copy.scrollIntoViewIfNeeded();
    const copyBox = await copy.boundingBox();
    await page.mouse.move(
      copyBox!.x + copyBox!.width / 2,
      copyBox!.y + copyBox!.height / 2,
    );
    await page.mouse.down();
    await page.waitForTimeout(250);
    const cardTransform = await card.evaluate(
      (el) => getComputedStyle(el).transform,
    );
    expect(cardTransform).not.toContain("0.98");
    await page.mouse.up();
  });

  test("hover styles do not apply on a coarse pointer (no stuck hover)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    await gotoVault(page);
    expect(
      await page.evaluate(
        () => matchMedia("(hover: hover) and (pointer: fine)").matches,
      ),
    ).toBe(false);

    const card = page.locator("main article").first();
    await card.scrollIntoViewIfNeeded();
    const box = await card.boundingBox();
    await page.mouse.move(box!.x + 60, box!.y + 30);
    await page.waitForTimeout(300);
    // No hover-lift transform on touch.
    expect(
      await card.evaluate((el) => getComputedStyle(el).transform),
    ).toBe("none");
    await context.close();
  });

  test("reduced motion: press feedback is opacity, not scale", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoVault(page);
    const card = page.locator("#vault-card-demo-buyme-1");
    await card.scrollIntoViewIfNeeded();
    const box = await card.boundingBox();
    await page.mouse.move(box!.x + 60, box!.y + 30);
    await page.mouse.down();
    await page.waitForTimeout(100);
    const style = await card.evaluate((el) => {
      const computed = getComputedStyle(el);
      return { transform: computed.transform, opacity: computed.opacity };
    });
    expect(style.transform).toBe("none");
    expect(Number(style.opacity)).toBeLessThan(1);
    await page.mouse.up();
  });

  test("keyboard Tab walk shows a 3px focus ring on every stop", async ({
    page,
  }) => {
    await gotoVault(page);
    const checked: string[] = [];
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        // Compact chips ring their inner visual pill, not the hit box.
        const style = getComputedStyle(
          el.querySelector?.(".compact-visual") ?? el
        );
        return {
          label: el.id || el.getAttribute("aria-label") || el.tagName,
          outlineWidth: style.outlineWidth,
          outlineStyle: style.outlineStyle,
        };
      });
      if (!stop) continue;
      checked.push(stop.label);
      expect(stop.outlineStyle, stop.label).toBe("solid");
      expect(stop.outlineWidth, stop.label).toBe("3px");
    }
    expect(checked.length).toBeGreaterThanOrEqual(8);
  });

  test("add-item sheet: targets ≥44, type picker aria-pressed, remove-tag ≥44", async ({
    page,
  }) => {
    await gotoVault(page);
    await page.locator("#mobile-add-button").click();
    const dialog = page.locator(
      '[role="dialog"][aria-labelledby="add-item-title"]',
    );
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(400);
    expect(
      await undersizedTargets(page, '[role="dialog"]'),
    ).toEqual([]);

    await expect(page.locator("#pick-type-gift_card")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator("#pick-type-document").click();
    await expect(page.locator("#pick-type-document")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator("#pick-type-gift_card")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await page.locator("#input-tag-draft").fill("בדיקה");
    await page.locator("#add-tag-button").click();
    const removeTag = page.getByRole("button", { name: "הסר תגית בדיקה" });
    const box = await removeTag.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await removeTag.click();
    await expect(removeTag).toHaveCount(0);
  });
});
