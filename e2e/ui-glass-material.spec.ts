import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #72 (glass material): sharper blur, continuous specular rim,
 * one tinted primary CTA per screen, Chromium-only dock refraction —
 * measured as computed styles at iPhone size. The e2e browser is
 * Chromium, so the refraction gate is expected ON here; the WebKit/
 * Firefox rejection is covered by ui-glass-material.test (unit).
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator('#vault-workspace[data-hydrated="true"]')).toBeVisible();
}

async function visibleBrandButtons(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll(".liquid-brand-btn")].filter((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== "none" &&
        style.visibility !== "hidden"
      );
    }).length,
  );
}

test.describe("glass material refinement (#72)", () => {
  test("dock/header use sharp blur and the gradient rim", async ({ page }) => {
    await gotoVault(page);

    const dock = await page.evaluate(() => {
      const el = document.querySelector("nav .liquid-dock");
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        backdropFilter: style.backdropFilter,
        backgroundImage: style.backgroundImage,
        borderTopColor: style.borderTopColor,
        refraction: document.documentElement.dataset.glassRefraction ?? null,
      };
    });
    expect(dock).not.toBeNull();
    // Chromium e2e: engine gate on, displacement in the filter chain.
    expect(dock?.refraction).toBe("on");
    expect(dock?.backdropFilter).toContain("url(");
    expect(dock?.backdropFilter).toContain("blur(8px)");
    // Rim: fill layer + rim gradient layer, transparent border between.
    expect(dock?.backgroundImage.match(/linear-gradient/g)?.length).toBe(2);
    expect(dock?.borderTopColor).toBe("rgba(0, 0, 0, 0)");

    const headerBlur = await page.evaluate(() => {
      const el = document.querySelector(".chrome-capsule");
      return el ? getComputedStyle(el).backdropFilter : null;
    });
    expect(headerBlur).toContain("blur(16px)");
  });

  test("one tinted primary CTA on home and vouchers; active pill is soft", async ({
    page,
  }) => {
    await gotoVault(page);
    expect(await visibleBrandButtons(page)).toBe(1);

    await page.locator("#mobile-nav-vouchers").click();
    await expect(page.locator("#voucher-filter-bar")).toBeVisible();
    expect(await visibleBrandButtons(page)).toBe(1);

    const activePill = await page.evaluate(() => {
      const el = document.querySelector("#voucher-filter-all");
      if (!el) return null;
      // Tint lives on the compact visual pill inside the hit box.
      const style = getComputedStyle(el.querySelector(".compact-visual") ?? el);
      return {
        backgroundImage: style.backgroundImage,
        color: style.color,
        ariaPressed: el.getAttribute("aria-pressed"),
      };
    });
    expect(activePill?.ariaPressed).toBe("true");
    expect(activePill?.backgroundImage).toBe("none");
    // brand-text (petrol #0a4f5e), not white-on-brand.
    expect(activePill?.color).toBe("rgb(10, 79, 94)");
  });

  test("rim and dock survive dark mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await gotoVault(page);
    const dock = await page.evaluate(() => {
      const el = document.querySelector("nav .liquid-dock");
      if (!el) return null;
      const style = getComputedStyle(el);
      return {
        backgroundImage: style.backgroundImage,
        boxShadow: style.boxShadow,
      };
    });
    expect(dock?.backgroundImage.match(/linear-gradient/g)?.length).toBe(2);
    expect(dock?.boxShadow).toContain("inset");
  });

  test("reduced transparency: solid dock, no refraction, no rim layers", async ({
    page,
  }) => {
    await gotoVault(page);
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.querySelector("nav .liquid-dock");
          if (!el) return null;
          const style = getComputedStyle(el);
          return {
            backdropFilter: style.backdropFilter,
            backgroundImage: style.backgroundImage,
            refraction:
              document.documentElement.dataset.glassRefraction ?? null,
          };
        }),
      )
      .toEqual({
        backdropFilter: "none",
        backgroundImage: "none",
        refraction: null,
      });
  });
});
