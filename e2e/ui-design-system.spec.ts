import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

function listFilesRecursive(dir: string, exts: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

test.describe("UI Architecture & Liquid Glass Design System — Final Regression Suite", () => {
  test("static architecture invariants: modular layers, zero divide-x-reverse, zero direct useBodyScrollLock in components", () => {
    const srcDir = path.join(process.cwd(), "src");
    const allSrcFiles = listFilesRecursive(srcDir, [".ts", ".tsx", ".css"]);

    // Guard against Tailwind v3 divide-x-reverse regression in Tailwind v4 RTL
    for (const file of allSrcFiles) {
      const content = fs.readFileSync(file, "utf-8");
      expect(
        content,
        `${path.relative(process.cwd(), file)} must not use divide-x-reverse in Tailwind v4 RTL`
      ).not.toContain("divide-x-reverse");
    }

    // Guard against direct useBodyScrollLock usage anywhere under src/components/
    const allComponentFiles = listFilesRecursive(
      path.join(srcDir, "components"),
      [".ts", ".tsx"]
    );
    for (const file of allComponentFiles) {
      const content = fs.readFileSync(file, "utf-8");
      expect(
        content,
        `${path.relative(process.cwd(), file)} should delegate scroll lock to ModalSheet or the Base UI shells`
      ).not.toContain("useBodyScrollLock");
    }

    // Verify every modular architecture layer is populated
    const expectedFiles = [
      // Core Liquid Glass primitives
      "src/components/ui/AlertBanner.tsx",
      "src/components/ui/ConfirmActionButton.tsx",
      "src/components/ui/GlassButton.tsx",
      "src/components/ui/GlassInput.tsx",
      "src/components/ui/GlassPill.tsx",
      "src/components/ui/ModalSheet.tsx",
      "src/components/ui/PageShell.tsx",
      "src/components/ui/ToastHost.tsx",
      "src/components/ui/index.ts",
      // Workspace chrome sections
      "src/components/vault/VaultDesktopSidebar.tsx",
      "src/components/vault/VaultHeader.tsx",
      "src/components/vault/VaultHeroCard.tsx",
      "src/components/vault/VaultFilterBar.tsx",
      "src/components/vault/VaultEmptyState.tsx",
      "src/components/vault/VaultBottomDock.tsx",
      // Form sub-components
      "src/components/forms/SmartScanAttachmentPicker.tsx",
      "src/components/forms/BalanceItemFields.tsx",
      "src/components/forms/DocumentItemFields.tsx",
      "src/components/forms/TagEditor.tsx",
      // Detail sub-components
      "src/components/detail/ItemCheckoutPassCard.tsx",
      "src/components/detail/ItemMetadataCard.tsx",
      "src/components/detail/ItemAttachmentsSection.tsx",
      // Shared stateful hooks
      "src/hooks/useExitPresence.ts",
      "src/components/ui/ModalShell.tsx",
      "src/hooks/useE2eeSession.ts",
      "src/hooks/useOfflineVault.ts",
      "src/hooks/useVaultRealtime.ts",
      "src/hooks/useVaultFilters.ts",
    ];

    for (const relPath of expectedFiles) {
      expect(
        fs.existsSync(path.join(process.cwd(), relPath)),
        `Expected modular architecture file to exist: ${relPath}`
      ).toBe(true);
    }

    // Verify VaultWorkspace.tsx composes all 6 vault sections and all 4 domain hooks
    const workspaceSrc = fs.readFileSync(
      path.join(srcDir, "components/VaultWorkspace.tsx"),
      "utf-8"
    );
    for (const symbol of [
      "<VaultDesktopSidebar",
      "<VaultHeader",
      "<VaultHeroCard",
      "<VaultFilterBar",
      "<VaultEmptyState",
      "<VaultBottomDock",
      "useE2eeSession(",
      "useOfflineVault(",
      "useVaultRealtime(",
      "useVaultFilters(",
    ]) {
      expect(workspaceSrc).toContain(symbol);
    }
  });

  test("mobile (390px) Light & Dark Mode: zero overflow, >=16px inputs, empty state, and pure #FFFFFF Cashier surface", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Core extracted sections render cleanly on mobile
    await expect(page.locator("#home-balance-hero")).toBeVisible();
    await expect(page.locator("#mobile-search-button")).toBeVisible();
    await page.locator("#mobile-search-button").click();
    await expect(page.locator("#global-search-input")).toBeVisible();
    await expect(page.locator("#mobile-add-button")).toBeVisible();
    await expect(page.locator("#desktop-add-button")).toBeHidden();

    // Zero horizontal overflow in Light Mode
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);

    // Search input and Sort select obey >=16px iOS anti-zoom invariant
    const searchFontSize = await page
      .locator("#global-search-input")
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(searchFontSize).toBeGreaterThanOrEqual(16);

    const sortFontSize = await page
      .locator("#vault-sort-select")
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(sortFontSize).toBeGreaterThanOrEqual(16);

    // VaultEmptyState renders on non-matching search and clears cleanly
    await page.locator("#global-search-input").fill("zzzz-no-match-9999");
    await expect(page.locator("#empty-clear-search")).toBeVisible();
    await expect(
      page.getByText("לא נמצאו תוצאות עבור ״zzzz-no-match-9999״"),
    ).toBeVisible();
    await expect(page.locator("#empty-add-item-button")).toBeVisible();
    await page.locator("#empty-clear-search").click();
    await expect(page.locator("#home-balance-hero")).toBeVisible();

    // AddItemModal opens via VaultBottomDock orb & all visible inputs have >=16px fontSize
    await page.locator("#mobile-add-button").click();
    const addModal = page.locator('[role="dialog"][aria-labelledby="add-item-title"]');
    await expect(addModal).toBeVisible();
    const minModalInputFontSize = await addModal.evaluate((root) => {
      const fields = Array.from(
        root.querySelectorAll("input, select, textarea")
      ).filter((el) => {
        const input = el as HTMLInputElement;
        if (input.type === "file" || input.type === "hidden") return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
      });
      return Math.min(
        ...fields.map((el) => parseFloat(window.getComputedStyle(el).fontSize))
      );
    });
    expect(minModalInputFontSize).toBeGreaterThanOrEqual(16);

    await page.keyboard.press("Escape");
    await expect(addModal).toBeHidden();

    // Enable Dark Mode via VaultSettingsModal
    await page.locator("#mobile-header-menu-button").click();
    await page.locator("#mobile-settings-button").click();
    await expect(page.locator("#vault-settings-modal")).toBeVisible();
    await page.locator("#theme-option-dark").click();
    await page.keyboard.press("Escape");
    await expect(page.locator("#vault-settings-modal")).toBeHidden();

    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);

    // Cashier chrome follows the theme; the code surface itself MUST
    // remain pure #FFFFFF even in Dark Mode (scanner quiet zone).
    await page.locator('button[aria-label="הצג ברקוד לקופאי"]').first().click();
    const cashierModal = page.locator("#cashier-code-modal");
    await expect(cashierModal).toBeVisible();
    const cashierBg = await cashierModal.evaluate(
      (el) => window.getComputedStyle(el).backgroundColor
    );
    expect(cashierBg).toBe("rgb(21, 32, 46)"); // dark --surface-card-solid
    const codeBg = await page
      .locator("#cashier-code-surface")
      .evaluate((el) => window.getComputedStyle(el).backgroundColor);
    expect(codeBg).toBe("rgb(255, 255, 255)");

    await page.keyboard.press("Escape");
    await expect(cashierModal).toBeHidden();
  });

  test("desktop (1280px) VaultDesktopSidebar navigation, contextual VaultFilterBar, and zero overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/", { waitUntil: "networkidle" });

    // Desktop sidebar is visible; mobile bottom dock is hidden
    await expect(page.locator("#desktop-add-button")).toBeVisible();
    await expect(page.locator("#mobile-add-button")).toBeHidden();
    await expect(page.locator("#home-balance-hero")).toBeVisible();

    // Navigate to Vouchers tab via VaultDesktopSidebar
    await page.locator("#desktop-nav-vouchers").click();
    await expect(page.locator("#vouchers-summary-strip")).toBeVisible();
    await expect(page.locator("#voucher-filter-bar")).toBeVisible();
    await expect(page.locator("#home-balance-hero")).toBeHidden();

    // Navigate to Documents tab via VaultDesktopSidebar
    await page.locator("#desktop-nav-documents").click();
    await expect(page.locator("#doc-filter-bar")).toBeVisible();

    // Navigate back to Home tab
    await page.locator("#desktop-nav-home").click();
    await expect(page.locator("#home-balance-hero")).toBeVisible();

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      )
    ).toBe(true);
  });
});
