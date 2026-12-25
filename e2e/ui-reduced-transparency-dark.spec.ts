import { expect, test, type Page } from "@playwright/test";

/**
 * Issue #69: reduced transparency/motion, dark-mode plumbing, manifest
 * for both modes — measured in a real browser under emulated media.
 * Source-level invariants live in
 * src/lib/__tests__/ui-reduced-transparency-dark.test.ts.
 */

async function gotoVault(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]'),
  ).toBeVisible();
}

async function probeStyles(page: Page) {
  return page.evaluate(() => {
    const probe = document.createElement("div");
    probe.className = "liquid-dock animate-spin transition-colors";
    document.body.appendChild(probe);
    const style = getComputedStyle(probe);
    const result = {
      backdropFilter: style.backdropFilter,
      backgroundColor: style.backgroundColor,
      animationName: style.animationName,
      transitionDuration: style.transitionDuration,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      colorScheme: getComputedStyle(document.documentElement).colorScheme,
    };
    probe.remove();
    return result;
  });
}

test.describe("reduced transparency/motion + dark plumbing (#69)", () => {
  test("manual Dark drives tokens + dark: under a light OS", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.addInitScript(() => {
      localStorage.setItem("family-vault-theme", "dark");
    });
    await gotoVault(page);
    const styles = await probeStyles(page);
    // --surface-canvas dark #0a1018.
    expect(styles.bodyBackground).toBe("rgb(10, 16, 24)");
    expect(styles.colorScheme).toBe("dark");
  });

  test("manual Light suppresses a dark OS", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => {
      localStorage.setItem("family-vault-theme", "light");
    });
    await gotoVault(page);
    const styles = await probeStyles(page);
    // --surface-canvas light #edf2f8.
    expect(styles.bodyBackground).toBe("rgb(237, 242, 248)");
    expect(styles.colorScheme).toBe("light");
  });

  test("System follows the OS scheme", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await gotoVault(page);
    const styles = await probeStyles(page);
    expect(styles.bodyBackground).toBe("rgb(10, 16, 24)");
  });

  test("reduced motion: spin holds still, transitions are instant", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await gotoVault(page);
    const styles = await probeStyles(page);
    expect(styles.animationName).toBe("none");
    expect(parseFloat(styles.transitionDuration)).toBeLessThan(0.001);
  });

  test("reduced transparency: glass dock is solid, no backdrop blur", async ({
    page,
  }) => {
    await gotoVault(page);
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    const styles = await probeStyles(page);
    expect(styles.backdropFilter).toBe("none");
    // Solid card surface, fully opaque (no alpha channel in rgb()).
    expect(styles.backgroundColor).toMatch(/^rgb\(/);
  });

  test("manifest launch colors follow the theme cookie", async ({
    page,
    request,
  }) => {
    await gotoVault(page);
    const dark = await request.get("/manifest.webmanifest", {
      headers: { Cookie: "family-vault-theme=dark" },
    });
    expect((await dark.json()).background_color).toBe("#0a1018");
    const light = await request.get("/manifest.webmanifest", {
      headers: { Cookie: "family-vault-theme=light" },
    });
    expect((await light.json()).background_color).toBe("#edf2f8");
    const hinted = await request.get("/manifest.webmanifest", {
      headers: { "Sec-CH-Prefers-Color-Scheme": "dark" },
    });
    expect((await hinted.json()).background_color).toBe("#0a1018");
  });
});
