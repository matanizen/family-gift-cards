import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("UI Refactor PR 2 — Unified ModalSheet & LIFO Modal Layer", () => {
  test("all feature modals delegate scroll lock, focus trap and Escape handling to ModalSheet or the Base UI shells", () => {
    const componentsDir = path.join(process.cwd(), "src/components");
    const files = fs
      .readdirSync(componentsDir)
      .filter((name) => name.endsWith(".tsx"));

    for (const file of files) {
      const src = fs.readFileSync(path.join(componentsDir, file), "utf-8");
      expect(
        src,
        `${file} should use ModalSheet/SheetShell/DialogShell instead of direct useBodyScrollLock`
      ).not.toContain("useBodyScrollLock");
    }

    for (const sheetModal of [
      "ExpiryRemindersModal.tsx",
      "IosShortcutModal.tsx",
      "FamilyMembersModal.tsx",
      "E2eeUpgradeWizardModal.tsx",
      "VaultSettingsModal.tsx",
    ]) {
      const src = fs.readFileSync(path.join(componentsDir, sheetModal), "utf-8");
      expect(src).toContain("<ModalSheet");
    }

    for (const sheetOverlay of ["AddItemModal.tsx", "ItemDetailSheet.tsx"]) {
      const src = fs.readFileSync(
        path.join(componentsDir, sheetOverlay),
        "utf-8"
      );
      expect(src).toContain("<SheetShell");
    }

    for (const dialogOverlay of [
      "CashierCodeModal.tsx",
      "AttachmentViewerModal.tsx",
    ]) {
      const src = fs.readFileSync(
        path.join(componentsDir, dialogOverlay),
        "utf-8"
      );
      expect(src).toContain("<DialogShell");
    }
  });

  test("mobile modals open, lock body scroll, dismiss via Escape, restore scroll, and maintain zero 390px overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Open mobile header menu -> Settings modal
    await page.locator("#mobile-header-menu-button").click();
    await page.locator("#mobile-settings-button").click();

    const settingsModal = page.locator("#vault-settings-modal");
    await expect(settingsModal).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);

    // Escape closes Settings modal and restores body scroll
    await page.keyboard.press("Escape");
    await expect(settingsModal).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");

    // Open iOS Shortcut modal via mobile header menu -> Escape dismisses cleanly
    await page.locator("#mobile-header-menu-button").click();
    await page.locator("#mobile-shortcut-button").click();
    const shortcutModal = page.locator("#ios-shortcut-modal");
    await expect(shortcutModal).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");

    await page.keyboard.press("Escape");
    await expect(shortcutModal).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");

    // Open Expiry Reminders modal via hero expiring banner -> Escape dismisses cleanly
    await page.locator("#expiring-soon-banner").click();
    const expiryModal = page.locator("#expiry-reminders-modal");
    await expect(expiryModal).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");

    await page.keyboard.press("Escape");
    await expect(expiryModal).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.style.overflow)).toBe("");
  });
});
