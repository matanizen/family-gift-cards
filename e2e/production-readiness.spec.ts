import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("Production Readiness & Cashier Mode Upgrades", () => {
  test("Cashier Mode: 4-digit grouped dictation display and 1-tap full-screen landscape overlay with LIFO Escape", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Open Cashier Mode on a gift card with separators
    await page.locator("#quick-barcode-demo-fox-2").click();
    const cashierModal = page.locator("#cashier-code-modal");
    await expect(cashierModal).toBeVisible();

    // Strip separators -> reveals 4-digit grouped manual dictation card
    await page.locator("#cashier-strip-separators-toggle").click();
    await expect(page.locator("#cashier-active-code")).toHaveText(
      "6392018455201190"
    );
    await expect(page.locator("#cashier-grouped-code")).toContainText(
      "6392 0184 5520 1190"
    );

    // Open Full-Screen Landscape Mode -> pure #FFFFFF scanning surface
    await page.locator("#cashier-landscape-toggle").click();
    const landscapeOverlay = page.locator("#cashier-landscape-overlay");
    await expect(landscapeOverlay).toBeVisible();
    const landscapeBg = await landscapeOverlay.evaluate(
      (el) => window.getComputedStyle(el).backgroundColor
    );
    expect(landscapeBg).toBe("rgb(255, 255, 255)");
    await expect(landscapeOverlay).toContainText("6392 0184 5520 1190");

    // LIFO Escape: first Escape exits landscape ONLY; second Escape closes Cashier modal
    await page.keyboard.press("Escape");
    await expect(landscapeOverlay).toBeHidden();
    await expect(cashierModal).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(cashierModal).toBeHidden();
  });

  test("SEO, OpenGraph share card, and custom Hebrew 404 route respond cleanly", async ({
    page,
    request,
  }) => {
    const robotsRes = await request.get("/robots.txt");
    expect(robotsRes.status()).toBe(200);
    const robotsText = await robotsRes.text();
    expect(robotsText).toContain("Disallow: /api/");
    expect(robotsText).toContain("Disallow: /join/");
    expect(robotsText).toContain("Allow: /login");

    const sitemapRes = await request.get("/sitemap.xml");
    expect(sitemapRes.status()).toBe(200);
    const sitemapText = await sitemapRes.text();
    expect(sitemapText).toContain("/login");
    expect(sitemapText).toContain("/privacy");
    expect(sitemapText).toContain("/terms");

    const ogRes = await request.get("/opengraph-image");
    expect(ogRes.status()).toBe(200);
    expect(ogRes.headers()["content-type"]).toContain("image/png");

    // Custom Hebrew 404 page
    await page.setViewportSize({ width: 390, height: 844 });
    const notFoundRes = await page.goto("/non-existent-vault-route-404", {
      waitUntil: "networkidle",
    });
    expect(notFoundRes?.status()).toBe(404);
    await expect(page.locator("h1")).toContainText("העמוד שחיפשת לא נמצא");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });

  test("production governance files, self-service account deletion, and telemetry wiring are present", () => {
    const root = process.cwd();
    for (const relPath of [
      ".github/dependabot.yml",
      ".github/workflows/codeql.yml",
      "docs/OPERATIONS.md",
      "src/app/global-error.tsx",
      "src/app/not-found.tsx",
      "src/app/robots.ts",
      "src/app/sitemap.ts",
      "src/app/opengraph-image.tsx",
    ]) {
      expect(
        fs.existsSync(path.join(root, relPath)),
        `Expected ${relPath} to exist`
      ).toBe(true);
    }

    const householdSrc = fs.readFileSync(
      path.join(root, "src/app/actions/household.ts"),
      "utf-8"
    );
    expect(householdSrc).toContain("export async function deleteMyAccountAction");
    expect(householdSrc).toContain("executeAccountDeletion");

    const accountDeletionSrc = fs.readFileSync(
      path.join(root, "src/lib/account-deletion.ts"),
      "utf-8"
    );
    expect(accountDeletionSrc).toContain("auth.admin.deleteUser");
    expect(accountDeletionSrc).not.toContain(".ilike(");

    const settingsSrc = fs.readFileSync(
      path.join(root, "src/components/VaultSettingsModal.tsx"),
      "utf-8"
    );
    expect(settingsSrc).toContain("deleteMyAccountAction");
    expect(settingsSrc).toContain("settings-delete-account-button");

    const layoutSrc = fs.readFileSync(
      path.join(root, "src/app/layout.tsx"),
      "utf-8"
    );
    expect(layoutSrc).toContain("<VercelTelemetry />");
    expect(layoutSrc).not.toContain("<Analytics />");
    expect(layoutSrc).not.toContain("<SpeedInsights />");

    const telemetrySrc = fs.readFileSync(
      path.join(root, "src/components/VercelTelemetry.tsx"),
      "utf-8"
    );
    expect(telemetrySrc).toContain("beforeSend={filterTelemetryEvent}");
    expect(telemetrySrc).toContain("<Analytics");
    expect(telemetrySrc).toContain("<SpeedInsights");
    expect(telemetrySrc).toContain("isSensitiveTelemetryPath");
  });
});
