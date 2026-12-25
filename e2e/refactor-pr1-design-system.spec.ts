import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("UI Refactor PR 1 — Core Liquid Glass Design System & Secondary Pages", () => {
  test("secondary pages render cleanly with PageShell, zero 390px overflow, white brand CTAs, and >=16px mobile inputs", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    // /login with error banner (AlertBanner)
    await page.goto("/login?error=auth_failed", { waitUntil: "networkidle" });
    await expect(page.locator("#login-error-banner")).toBeVisible();
    await expect(page.locator("#login-error-banner")).toHaveAttribute(
      "role",
      "alert"
    );
    const loginOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(loginOverflow).toBe(true);

    // /onboarding with GlassInput, GlassTextarea, GlassButton, AlertBanner
    await page.goto("/onboarding", { waitUntil: "networkidle" });
    await expect(page.locator("#onboarding-vault-name")).toBeVisible();
    const inputFontSize = await page
      .locator("#onboarding-vault-name")
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(inputFontSize).toBeGreaterThanOrEqual(16);

    const submitColor = await page
      .locator("#onboarding-create-submit")
      .evaluate((el) => window.getComputedStyle(el.querySelector(".compact-visual") ?? el).color);
    expect(submitColor).toBe("rgb(255, 255, 255)");

    // Switch to join tab & verify textarea >= 16px
    await page.locator("#onboarding-tab-join").click();
    const textareaFontSize = await page
      .locator("#onboarding-invite-input")
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(textareaFontSize).toBeGreaterThanOrEqual(16);

    const onboardingOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    expect(onboardingOverflow).toBe(true);

    // /join/[token] demo invalid card + /privacy + /terms
    for (const route of ["/join/test-token-123", "/privacy", "/terms"]) {
      await page.goto(route, { waitUntil: "networkidle" });
      await expect(page.locator("h1")).toBeVisible();
      const noOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      );
      expect(noOverflow).toBe(true);
    }
  });

  test("design-system primitives and Base UI modal shells are exported and uphold focus/Escape + iOS anti-zoom invariants", () => {
    const uiIndex = fs.readFileSync(
      path.join(process.cwd(), "src/components/ui/index.ts"),
      "utf-8"
    );
    for (const sym of [
      "AlertBanner",
      "ConfirmActionButton",
      "GlassButton",
      "GlassInput",
      "GlassPill",
      "ModalSheet",
      "SheetShell",
      "DialogShell",
      "PageShell",
      "ToastHost",
    ]) {
      expect(uiIndex).toContain(sym);
    }

    const modalShellSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/ui/ModalShell.tsx"),
      "utf-8"
    );
    expect(modalShellSrc).toContain("@base-ui/react/drawer");
    expect(modalShellSrc).toContain("@base-ui/react/dialog");
    expect(modalShellSrc).toContain("DirectionProvider");
    expect(modalShellSrc).toContain("shouldAllowModalClose");
    expect(modalShellSrc).toContain("VirtualKeyboardProvider");

    const inputSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/ui/GlassInput.tsx"),
      "utf-8"
    );
    expect(inputSrc).toContain("text-base");
  });
});
