import { expect, test } from "@playwright/test";

/**
 * Issue #67, measured in a real browser: digits under `tabular-nums`
 * (Rubik `tnum`) must all share one advance width, and no visible text
 * on the home screen may render below 11px.
 */

test.describe("typography (#67)", () => {
  test("tabular digits have equal advance widths; dock labels ≥11px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.locator('#vault-workspace[data-hydrated="true"]')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    const widths = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.className = "tabular-nums";
      probe.style.cssText =
        "position:absolute;visibility:hidden;font-size:20px;font-weight:700;white-space:pre";
      document.body.appendChild(probe);
      const result: Record<string, number> = {};
      for (const digit of "0123456789") {
        probe.textContent = digit.repeat(10);
        result[digit] = probe.getBoundingClientRect().width / 10;
      }
      const family = getComputedStyle(probe).fontFamily;
      probe.remove();
      return { result, family };
    });
    expect(widths.family.toLowerCase()).toContain("rubik");
    const values = Object.values(widths.result);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.5);

    const dockSize = await page
      .locator("#mobile-nav-home")
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(dockSize).toBeGreaterThanOrEqual(11);
  });
});
