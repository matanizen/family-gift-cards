import { expect, test } from "@playwright/test";

/**
 * Issue #73, measured in a real browser: the radius/motion tokens must
 * resolve to their declared values on real elements (a token that
 * Tailwind does not emit would silently fall back to square corners /
 * instant transitions), and no element on the home screen may carry a
 * `transition-property: all`.
 */

test.describe("design tokens (#73)", () => {
  test("radius and motion tokens resolve; no transition-all anywhere", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]'),
    ).toBeVisible();

    const measured = await page.evaluate(() => {
      const probe = (className: string) => {
        const el = document.createElement("div");
        el.className = className;
        document.body.appendChild(el);
        const style = getComputedStyle(el);
        const result = {
          radius: style.borderTopLeftRadius,
          duration: style.transitionDuration,
          timing: style.transitionTimingFunction,
          property: style.transitionProperty,
        };
        el.remove();
        return result;
      };
      // `transition-property: all` is also the computed default with a
      // 0s duration (no transition at all); only a live one counts.
      const allTransition = [...document.querySelectorAll("*")].filter(
        (el) => {
          const style = getComputedStyle(el);
          return (
            style.transitionProperty === "all" &&
            style.transitionDuration !== "0s"
          );
        },
      ).length;
      return {
        control: probe("rounded-control"),
        card: probe("rounded-card"),
        sheet: probe("rounded-sheet"),
        controlTransition: probe("transition-control"),
        progressTransition: probe("transition-progress"),
        allTransition,
      };
    });

    expect(measured.control.radius).toBe("14px");
    expect(measured.card.radius).toBe("22px");
    expect(measured.sheet.radius).toBe("30px");
    expect(measured.controlTransition.duration).toBe("0.16s");
    expect(measured.controlTransition.timing).toContain(
      "cubic-bezier(0.22, 1, 0.36, 1)",
    );
    expect(measured.controlTransition.property).not.toContain("width");
    expect(measured.progressTransition.property).toContain("width");
    expect(measured.progressTransition.duration).toBe("0.32s");
    expect(measured.allTransition).toBe(0);
  });
});
