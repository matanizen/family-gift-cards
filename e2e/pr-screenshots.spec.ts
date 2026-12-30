import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * PR screenshots: deterministic demo-mode captures for before/after
 * review, produced by CI (.github/workflows/pr-screenshots.yml) so PR
 * evidence does not depend on an agent's local sandbox being able to
 * run the app.
 *
 * Opt-in only: the normal e2e suite skips this spec unless
 * SCREENSHOT_DIR is set. CI runs it twice per PR — once on the PR
 * head ("after", SCREENSHOT_STRICT=1: every state must capture) and
 * once on the base commit with this same spec copied over ("before",
 * SCREENSHOT_STRICT=0: a state whose selectors do not exist yet on
 * base is recorded in manifest.json instead of failing, because that
 * absence is often exactly what the PR adds).
 *
 * Determinism: demo data, 390x844 viewport, reduced motion, explicit
 * light/dark theme, animations/transitions/caret disabled, fonts
 * awaited. Demo expiry dates are relative to "today", so before and
 * after are captured in the same CI run and stay comparable.
 */

const OUT_DIR = process.env.SCREENSHOT_DIR;
const STRICT = process.env.SCREENSHOT_STRICT === "1";

type ShotResult = { file: string; ok: boolean; error?: string };

async function stabilize(page: Page) {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        caret-color: transparent !important;
        scroll-behavior: auto !important;
      }
    `,
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  // Let layout settle after font load / style injection.
  await page.waitForTimeout(250);
}

async function gotoVault(page: Page, theme: "light" | "dark") {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
  await page.addInitScript((t) => {
    localStorage.setItem("family-vault-theme", t);
  }, theme);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]'),
  ).toBeVisible();
  await stabilize(page);
}

test.describe("PR screenshots (CI artifact)", () => {
  test.skip(!OUT_DIR, "SCREENSHOT_DIR not set; CI screenshot job only");
  test.describe.configure({ mode: "serial" });

  test("capture key states in demo mode at 390x844", async ({ page }) => {
    test.setTimeout(180_000);
    const outDir = path.resolve(OUT_DIR!);
    await mkdir(outDir, { recursive: true });
    const results: ShotResult[] = [];

    const shot = async (
      file: string,
      arrange: () => Promise<void>,
      options: { clip?: { x: number; y: number; width: number; height: number } } = {},
    ) => {
      try {
        await arrange();
        await stabilize(page);
        await page.screenshot({ path: path.join(outDir, file), ...options });
        results.push({ file, ok: true });
      } catch (error) {
        const message =
          error instanceof Error ? error.message.split("\n")[0] : String(error);
        results.push({ file, ok: false, error: message });
        // Reset to a known state for the next shot; strict mode
        // fails after the manifest is written, so partial evidence
        // and the failure list still land in the artifact.
        await gotoVault(page, "light").catch(() => undefined);
      }
    };

    const header = page.locator("header[data-scroll-chrome]");
    const searchButton = page.locator("#mobile-search-button");
    const input = page.locator("#global-search-input");

    await gotoVault(page, "light");

    await shot("01-vault-list.png", async () => {
      await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();
    });

    await shot(
      "02-search-collapsed.png",
      async () => {
        await expect(searchButton).toBeVisible();
        await expect(header).toHaveAttribute("data-search-open", "false");
      },
      { clip: { x: 0, y: 0, width: 390, height: 220 } },
    );

    await shot("03-search-expanded.png", async () => {
      await searchButton.click();
      await expect(header).toHaveAttribute("data-search-open", "true");
      await expect(input).toBeFocused();
      await input.fill("עזריאלי");
      await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();
    });

    await shot("04-search-empty-state.png", async () => {
      if ((await header.getAttribute("data-search-open")) !== "true") {
        await searchButton.click();
        await expect(header).toHaveAttribute("data-search-open", "true");
      }
      await input.fill("פיצה שלא קיימת");
      await expect(page.locator("#empty-clear-search")).toBeVisible();
    });

    await shot("05-checkout-barcode.png", async () => {
      await gotoVault(page, "light");
      await page.locator("#quick-barcode-demo-fox-2").click();
      await expect(page.locator("#cashier-code-modal")).toBeVisible();
      await expect(
        page.locator('#cashier-code-modal svg[role="img"][aria-label*="ברקוד"]'),
      ).toBeVisible();
    });

    await shot("06-vault-list-dark.png", async () => {
      await gotoVault(page, "dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();
    });

    await shot("07-search-expanded-dark.png", async () => {
      await page.locator("#mobile-search-button").click();
      await expect(header).toHaveAttribute("data-search-open", "true");
      await page.locator("#global-search-input").fill("עזריאלי");
      await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();
    });

    await shot("08-balance-detail-after-deduct.png", async () => {
      await gotoVault(page, "light");
      await page.locator("#vault-card-demo-buyme-1").click();
      await expect(page.locator("#deduct-balance-input")).toBeVisible();
      await page.locator("#deduct-balance-input").fill("50");
      await page.locator("#deduct-balance-submit").click();
      await expect(page.getByRole("dialog")).toContainText("270");
    });

    await writeFile(
      path.join(outDir, "manifest.json"),
      JSON.stringify(
        { strict: STRICT, viewport: "390x844", shots: results },
        null,
        2,
      ),
    );
    const captured = results.filter((r) => r.ok).length;
    console.log(
      `PR screenshots: ${captured}/${results.length} captured into ${outDir}` +
        (STRICT ? " (strict)" : " (before-mode, misses recorded)"),
    );
    expect(captured).toBeGreaterThan(0);
    if (STRICT) expect(captured).toBe(results.length);
  });
});
