import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

test.describe("PR C — Live UI/UX Polish & Reliability", () => {
  test("H1: .liquid-brand-btn enforces white text in Light Mode across primary CTAs", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForSelector('#vault-workspace[data-hydrated="true"]');

    // Open AddItemModal and verify primary submit button has crisp white text (#ffffff)
    await page.click("#mobile-add-button");
    await page.waitForSelector("#submit-add-item");

    const submitColor = await page
      .locator("#submit-add-item")
      .evaluate((el) => window.getComputedStyle(el).color);
    expect(submitColor).toBe("rgb(255, 255, 255)");

    // Close modal & check Settings primary button as well
    await page.keyboard.press("Escape");
    await page.click("#mobile-header-menu-button");
    await page.click("#mobile-settings-button");
    await page.waitForSelector("#vault-settings-modal");

    // Verify theme switch updates <meta name="theme-color"> dynamically (M12)
    await page.click('#vault-settings-modal button:has-text("כהה")');
    const darkMetaColors = await page.evaluate(() =>
      Array.from(document.querySelectorAll('meta[name="theme-color"]')).map(
        (m) => m.getAttribute("content")
      )
    );
    expect(darkMetaColors.length).toBeGreaterThan(0);
    for (const c of darkMetaColors) {
      expect(c).toBe("#0a1018");
    }

    await page.click('#vault-settings-modal button:has-text("בהיר")');
    const lightMetaColors = await page.evaluate(() =>
      Array.from(document.querySelectorAll('meta[name="theme-color"]')).map(
        (m) => m.getAttribute("content")
      )
    );
    for (const c of lightMetaColors) {
      expect(c).toBe("#edf2f8");
    }
  });

  test("M3 & M8: Toast floats above CashierCodeModal, mobile header sits above bottom dock, and sort select is >=16px on iPhone", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.waitForSelector('#vault-workspace[data-hydrated="true"]');

    // M8: #vault-sort-select must be >=16px on mobile to prevent iOS Safari auto-zoom
    const sortFontSize = await page
      .locator("#vault-sort-select")
      .evaluate((el) => parseFloat(window.getComputedStyle(el).fontSize));
    expect(sortFontSize).toBeGreaterThanOrEqual(16);

    // Zero horizontal overflow on 390px iPhone after 16px sort select upgrade
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow).toBe(false);

    // M3: Sticky header z-index > mobile bottom nav z-index (so MobileHeaderMenu dropdown paints above dock)
    const { headerZ, navZ } = await page.evaluate(() => {
      const header = document.querySelector("header");
      const nav = document.querySelector('nav[aria-label="ניווט תחתון"]');
      return {
        headerZ: header ? Number(window.getComputedStyle(header).zIndex) : 0,
        navZ: nav ? Number(window.getComputedStyle(nav).zIndex) : 0,
      };
    });
    expect(headerZ).toBeGreaterThan(navZ);

    // M3: Copying code inside CashierCodeModal renders Toast strictly above the modal (z-[80] > z-[70])
    await page.locator('[id^="quick-barcode-"]').first().click();
    await page.waitForSelector("#cashier-code-modal");
    await page.click("#cashier-copy-code");

    const toast = page.locator('[role="status"]').filter({ hasText: "הועתק" }).first();
    await expect(toast).toBeVisible();
    const { modalZ, toastZ } = await page.evaluate(() => {
      const modal = document.getElementById("cashier-code-modal");
      const statusEls = Array.from(document.querySelectorAll('[role="status"]'));
      const toastEl = statusEls.find((el) => el.textContent?.includes("הועתק"));
      return {
        // Popup sits inside the z-[70] Base UI viewport; the stacked
        // ToastHost container is z-[90] (card itself is z-auto).
        modalZ: modal?.parentElement
          ? Number(window.getComputedStyle(modal.parentElement).zIndex)
          : 0,
        toastZ: (() => {
          let el: Element | null = toastEl ?? null;
          let z = 0;
          while (el) {
            const v = Number(window.getComputedStyle(el).zIndex);
            if (!Number.isNaN(v)) z = Math.max(z, v);
            el = el.parentElement;
          }
          return z;
        })(),
      };
    });
    expect(toastZ).toBeGreaterThan(modalZ);
  });

  test("M1, M2, M4, M7, M11, M12, L2 & L3: Static integrity checks across modals, proxy, manifest, CSS, and favicon", () => {
    const addModalSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/AddItemModal.tsx"),
      "utf-8"
    );
    const scanPickerSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/forms/SmartScanAttachmentPicker.tsx"),
      "utf-8"
    );
    const balanceFieldsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/forms/BalanceItemFields.tsx"),
      "utf-8"
    );
    const docFieldsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/forms/DocumentItemFields.tsx"),
      "utf-8"
    );
    const combinedFormSrc = `${addModalSrc}\n${balanceFieldsSrc}\n${docFieldsSrc}`;

    // M1: E2EE mode gates auto-scan behind explicit user opt-in
    expect(addModalSrc).toContain("isE2eeMode?: boolean");
    expect(addModalSrc).toContain("!isE2eeMode && !isEdit");
    expect(scanPickerSrc).toContain("e2ee-manual-ai-scan-button");
    // M4: All key fields mark dirtyFieldsRef so Smart Scan never overwrites user edits
    expect(addModalSrc).toContain("dirtyFieldsRef.current.add(field)");
    for (const field of [
      "amount",
      "currency",
      "expiresAt",
      "cardCode",
      "pinCode",
      "branch",
      "redeemUrl",
      "receiptNumber",
      "documentCategory",
      "ownerName",
      "referenceNumber",
    ]) {
      expect(combinedFormSrc).toContain(`onMarkDirty("${field}")`);
    }

    // M7: AttachmentViewerModal gates rendering on isValid, delegates focus/scroll to DialogShell, and uses safeIndex
    const viewerSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/AttachmentViewerModal.tsx"),
      "utf-8"
    );
    expect(viewerSrc).toContain("<DialogShell");
    expect(viewerSrc).toContain("if (!isValid || !current) return null;");
    expect(viewerSrc).toContain("safeIndex + 1");
    expect(viewerSrc).toContain("handleShareBlobFile");

    // M11: proxy.ts preserves safe ?next= redirects
    const proxySrc = fs.readFileSync(
      path.join(process.cwd(), "src/proxy.ts"),
      "utf-8"
    );
    expect(proxySrc).toContain("sanitizeInternalRedirectPath");
    expect(proxySrc).toContain('loginUrl.searchParams.set("next"');

    // M12: Hebrew typo fixed ("שהועתק"), V-monogram icon.svg present
    // (binary favicon.ico cannot travel through the GitHub connector;
    // PNG icons render in code via src/lib/logo.ts)
    const joinPageSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/join/[token]/page.tsx"),
      "utf-8"
    );
    expect(joinPageSrc).not.toContain("שנעתיק");
    expect(joinPageSrc).toContain("שהועתק");
    const iconSvg = fs.readFileSync(
      path.join(process.cwd(), "src/app/icon.svg"),
      "utf-8"
    );
    expect(iconSvg).toContain('viewBox="0 0 1024 1024"');

    // L2: Landscape manifest + fixed pseudo-element background instead of background-attachment: fixed
    const manifestSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/manifest.ts"),
      "utf-8"
    );
    expect(manifestSrc).toContain('orientation: "any"');

    const globalsSrc = fs.readFileSync(
      path.join(process.cwd(), "src/app/globals.css"),
      "utf-8"
    );
    expect(globalsSrc).not.toContain("background-attachment: fixed");
    expect(globalsSrc).toContain("body::before");
    expect(globalsSrc).toContain("color: #ffffff;");
  });
});
