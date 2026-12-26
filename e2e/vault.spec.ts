import { expect, test, type Page } from "@playwright/test";

async function openVault(page: Page) {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(
    page.locator('#vault-workspace[data-hydrated="true"]')
  ).toBeVisible();
}

test.describe("Family Vault PWA — Core E2E & Regression Suite", () => {
  test("desktop RTL layout, single H1, complete search, and clear search", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });

    await openVault(page);

    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "he");
    await expect(page.locator("header h1")).toHaveCount(1);

    // Search by store credit branch ("עזריאלי") — previously missed by global search
    const search = page.locator("#global-search-input-desktop");
    await search.fill("עזריאלי");
    await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();

    // Empty search displays Hebrew clear-search button
    await search.fill("zzzz-no-match");
    await expect(page.locator("#empty-clear-search")).toBeVisible();
    await page.locator("#empty-clear-search").click();
    await expect(search).toHaveValue("");
    await expect(page.locator("#vault-card-demo-buyme-1")).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });

  test("balance deduction Hebrew validation, fractional spend, and undo preserving partial balance", async ({
    page,
  }) => {
    await openVault(page);
    await page.locator("#vault-card-demo-buyme-1").click();

    // Over-balance shows custom Hebrew error (not English browser tooltip)
    await page.locator("#deduct-balance-input").fill("999");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.locator("#deduct-balance-error")).toContainText(
      "הסכום גבוה מהיתרה הזמינה"
    );

    // Fractional deduction (< ₪1) succeeds (previously blocked by min="1")
    await page.locator("#deduct-balance-input").fill("0.5");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.getByRole("dialog")).toContainText("319.5");

    // Deduct another 49.5 -> 270 remaining
    await page.locator("#deduct-balance-input").fill("49.5");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.getByRole("dialog")).toContainText("270");

    // Mark as used -> 0, then reactivate -> restores exact 270 (NOT 500!)
    await page.locator("#toggle-used-button").click();
    await expect(page.locator("#toggle-used-button")).toContainText(
      "החזר לפעיל"
    );
    await page.locator("#toggle-used-button").click();
    await expect(page.getByRole("dialog")).toContainText("270");

    // Escape closes ItemDetailSheet
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("two-step delete confirmation protects against accidental taps", async ({
    page,
  }) => {
    await openVault(page);
    await page.locator("#vault-card-demo-fox-2").click();

    // First click asks for confirmation, item is NOT deleted yet
    await page.locator("#delete-item-button").click();
    await expect(page.locator("#confirm-delete-button")).toBeVisible();
    await page.locator("#cancel-delete-button").click();
    await expect(page.getByRole("dialog")).toBeVisible();

    // Second confirmation actually deletes
    await page.locator("#delete-item-button").click();
    await page.locator("#confirm-delete-button").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator("#vault-card-demo-fox-2")).toHaveCount(0);
  });

  test("document detail sheet shows copyable reference number & tab switch resets sub-filter", async ({
    page,
  }) => {
    await openVault(page);
    await page.locator("#desktop-nav-documents").click();

    // Open car insurance document -> verify reference number POL-8829104 is visible & copyable
    await page.locator("#vault-card-demo-doc-car-5").click();
    await expect(page.getByRole("dialog")).toContainText("POL-8829104");
    await expect(page.locator("#sheet-copy-ref")).toBeVisible();
    await page.keyboard.press("Escape");

    // Filter to empty category, switch to Home and back -> resets to "הכל"
    await page.locator("#doc-filter-כללי").click();
    await expect(page.getByText("לא נמצאו פריטים להצגה")).toBeVisible();
    await page.locator("#desktop-nav-home").click();
    await page.locator("#desktop-nav-documents").click();
    await expect(page.locator("#vault-card-demo-doc-car-5")).toBeVisible();
  });

  test("AddItemModal supports USD gift card, store credit receipt number, and Escape close", async ({
    page,
  }) => {
    await openVault(page);

    // Create a $100 USD Gift Card
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("Amazon Gift Card");
    await page.locator("#input-merchant").fill("Amazon");
    await page.locator("#input-amount").fill("100");
    await page.locator("#input-currency").selectOption("USD");
    await page.locator("#submit-add-item").click();

    await expect(page.getByText("Amazon Gift Card")).toBeVisible();
    await expect(page.getByText("+ $\u2009100")).toBeVisible();

    // Create a Store Credit with receipt number
    await page.locator("#desktop-add-button").click();
    await page.locator("#pick-type-store_credit").click();
    await expect(page.locator("#input-receipt-number")).toBeVisible();
    await page.locator("#input-title").fill("זיכוי בדיקה");
    await page.locator("#input-merchant").fill("Castro");
    await page.locator("#input-amount").fill("150");
    await page.locator("#input-receipt-number").fill("CST-7788");
    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByText("זיכוי בדיקה").click();
    await expect(page.getByRole("dialog")).toContainText("CST-7788");
    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Escape closes AddItemModal
    await page.locator("#desktop-add-button").click();
    await expect(page.locator("#input-title")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("/login?error=auth_failed displays Hebrew error alert", async ({
    page,
  }) => {
    await page.goto("/login?error=auth_failed", {
      waitUntil: "domcontentloaded",
    });
    await expect(page.locator("#login-error-banner")).toBeVisible();
    await expect(page.locator("#login-error-banner")).toContainText(
      "ההתחברות עם Google לא הושלמה"
    );
  });

  test("mobile iPhone (390x844): clean header padding, full-width search, scroll-to-top, and zero modal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openVault(page);

    // Verify top header isn't clipped at y=0 and search bar has ample width
    await expect(page.locator("header h1")).toBeVisible();
    const titleBox = await page.locator("header h1").boundingBox();
    // Search lives in an orb next to the bell; tapping morphs it open.
    await page.locator("#mobile-search-button").click();
    await page.waitForTimeout(450);
    const searchBox = await page.locator("#global-search-input").boundingBox();
    expect(titleBox).not.toBeNull();
    expect(searchBox).not.toBeNull();
    expect(titleBox!.y).toBeGreaterThanOrEqual(8);
    expect(searchBox!.width).toBeGreaterThanOrEqual(300);

    // Scroll down and switch tab -> scrolls back to top (y=0)
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.locator("#mobile-nav-vouchers").click();
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBe(0);

    // Open Add modal and verify zero horizontal overflow across all 3 types
    await page.locator("#mobile-add-button").click({ force: true });
    for (const type of ["gift_card", "store_credit", "document"]) {
      await page.locator(`#pick-type-${type}`).click();
      const overflow = await page.evaluate(() => {
        const form = document.querySelector("form");
        return form ? form.scrollWidth - form.clientWidth : -1;
      });
      expect(overflow).toBeLessThanOrEqual(1);
    }
  });

  test("Phase 3A: edit existing gift card & document updates detail sheet, card, and category filter", async ({
    page,
  }) => {
    await openVault(page);

    // 1. Edit existing Gift Card (BUYME: 320 -> 400)
    await page.locator("#vault-card-demo-buyme-1").click();
    await page.locator("#edit-item-button").click();

    await expect(page.locator("#input-title")).toHaveValue(
      "BUYME ALL — מתנת חג"
    );
    await expect(page.locator("#input-remaining-balance")).toHaveValue("320");

    await page.locator("#input-title").fill("שובר BUYME מעודכן");
    await page.locator("#input-remaining-balance").fill("400");
    await page.locator("#submit-add-item").click();

    // Returns directly to ItemDetailSheet with updated title & balance
    await expect(page.getByRole("dialog")).toContainText("שובר BUYME מעודכן");
    await expect(page.getByRole("dialog")).toContainText("400");
    await page.keyboard.press("Escape");

    await expect(page.locator("#vault-card-demo-buyme-1")).toContainText(
      "שובר BUYME מעודכן"
    );

    // 2. Edit existing Document (change category & reference number)
    await page.locator("#desktop-nav-documents").click();
    await page.locator("#vault-card-demo-doc-car-5").click();
    await page.locator("#edit-item-button").click();

    await page.locator("#input-doc-category").selectOption("אחריות");
    await page.locator("#input-doc-ref").fill("WRN-99001");
    await page.locator("#submit-add-item").click();

    await expect(page.getByRole("dialog")).toContainText("WRN-99001");
    await expect(page.locator("#sheet-copy-ref")).toBeVisible();
    await page.keyboard.press("Escape");

    // Verify updated category filter placement
    await page.locator("#doc-filter-אחריות").click();
    await expect(page.locator("#vault-card-demo-doc-car-5")).toBeVisible();
  });

  test("Phase 3A: multi-file image & PDF attach, zoomable Lightbox, Escape layering, and attachment removal", async ({
    page,
  }) => {
    // Valid 1x1 transparent PNG + minimal PDF payload
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64"
    );
    const tinyPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n",
      "utf-8"
    );

    await openVault(page);
    await page.locator("#vault-card-demo-buyme-1").click();

    // demo-buyme-1 starts with 1 attachment; attach both an image and a PDF -> 3 total
    await page.locator("#quick-attach-input").setInputFiles([
      { name: "voucher-front.png", mimeType: "image/png", buffer: tinyPng },
      { name: "receipt.pdf", mimeType: "application/pdf", buffer: tinyPdf },
    ]);

    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("קבצים מצורפים (3)");
    await expect(sheet).toContainText("receipt.pdf");

    // Click image preview to open Full-Screen Lightbox
    await page.locator('button[aria-label^="הגדל תמונה"]').first().click();
    const lightbox = page.locator("#attachment-lightbox");
    await expect(lightbox).toBeVisible();
    await expect(page.locator("#lightbox-image")).toBeVisible();

    // Zoom in: 100% -> 150%
    await expect(page.locator("#lightbox-zoom-reset")).toContainText("100%");
    await page.locator("#lightbox-zoom-in").click();
    await expect(page.locator("#lightbox-zoom-reset")).toContainText("150%");

    // Navigate to next attachment (PDF)
    await page.locator("#lightbox-next").click();
    await expect(lightbox).toContainText("receipt.pdf");
    await expect(lightbox).toContainText("2 מתוך 2");

    // Escape closes ONLY the Lightbox — ItemDetailSheet remains open!
    await page.keyboard.press("Escape");
    await expect(lightbox).toHaveCount(0);
    await expect(page.locator("#edit-item-button")).toBeVisible();

    // Delete PDF attachment -> count drops from (3) to (2)
    await page.locator('button[aria-label="הסר קובץ receipt.pdf"]').click();
    await expect(page.getByRole("dialog")).toContainText("קבצים מצורפים (2)");
  });

  test("Phase 3B: Smart Balance Suite — brand check preset, direct set balance, AI SMS sync, and usage history", async ({
    page,
  }) => {
    await openVault(page);

    // Open BUYME gift card -> verify one-tap button uses exact redeemUrl & initial history
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.locator("#check-balance-online-button")).toContainText(
      "העתק קוד ובדוק יתרה ב-BUYME"
    );
    await expect(page.locator("#check-balance-online-button")).toHaveAttribute(
      "data-url",
      "https://buyme.co.il"
    );
    await expect(page.locator("#balance-history-toggle")).toContainText(
      "היסטוריית שימוש ויתרה (1)"
    );

    // 1. Direct Set Balance tab: set balance to 215.5 with note
    await page.locator("#balance-tab-set").click();
    await page.locator("#set-balance-input").fill("215.5");
    await page.locator("#set-balance-note").fill("בדיקה באתר BUYME");
    await page.locator("#set-balance-submit").click();

    await expect(page.getByRole("dialog")).toContainText("215.5");
    await expect(page.locator("#balance-history-toggle")).toContainText(
      "היסטוריית שימוש ויתרה (2)"
    );
    await expect(page.locator("#balance-history-list")).toContainText(
      "בדיקה באתר BUYME"
    );

    // 2. AI Sync tab: paste Hebrew SMS with BOTH spend & remaining balance -> prefers remaining balance (130)
    await page.locator("#balance-tab-ai").click();
    await page
      .locator("#ai-sync-text")
      .fill("שלום, בוצעה רכישה על סך ₪85.50 ב-BUYME. יתרתך המעודכנת היא 130 ש״ח");
    await page.locator("#ai-sync-analyze").click();

    await expect(page.locator("#ai-sync-preview")).toBeVisible();
    await expect(page.locator("#ai-sync-preview")).toContainText("130");

    await page.locator("#ai-sync-apply").click();
    await expect(page.locator("#ai-sync-preview")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toContainText("₪\u2009130");
    await expect(page.locator("#balance-history-toggle")).toContainText(
      "היסטוריית שימוש ויתרה (3)"
    );
    await expect(page.locator("#balance-history-list")).toContainText(
      "סריקה מתמונה"
    );

    // 3. Verify gift card WITHOUT redeemUrl (FOX) does NOT show check-balance button
    await page.keyboard.press("Escape");
    await page.locator("#vault-card-demo-fox-2").click();
    await expect(page.locator("#check-balance-online-button")).toHaveCount(0);
  });

  test("Smart Scan auto-fills extracted redeemUrl into AddItemModal and activates balance check link", async ({
    page,
  }) => {
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
      "base64"
    );

    await page.route("**/api/scan", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          item: {
            itemType: "gift_card",
            title: "שובר סרוק עם קישור",
            merchantOrIssuer: "BUYME",
            expiresAt: "2027-06-30",
            amount: 250,
            currency: "ILS",
            cardCode: "BM-SCAN-9988",
            pinCode: "1122",
            redeemUrl: "https://buyme.co.il/gift/9988",
            branch: null,
            receiptNumber: null,
            documentCategory: "כללי",
            ownerName: null,
            referenceNumber: null,
            notes: "נסרק אוטומטית מהתמונה",
            confidence: "high",
          },
        }),
      });
    });

    await openVault(page);
    await page.locator("#desktop-add-button").click();

    await page.locator("#smart-scan-file-input").setInputFiles({
      name: "voucher.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });

    await expect(page.locator("#input-title")).toHaveValue("שובר סרוק עם קישור");
    await expect(page.locator("#input-redeem-url")).toHaveValue(
      "https://buyme.co.il/gift/9988"
    );

    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByText("שובר סרוק עם קישור").click();
    await expect(page.locator("#check-balance-online-button")).toHaveAttribute(
      "data-url",
      "https://buyme.co.il/gift/9988"
    );
  });

  test("Direct-to-Storage 50 MB upgrade: 13 MB PDF attaches and saves cleanly as a document", async ({
    page,
  }) => {
    // Construct a 13 MB valid-header PDF buffer (previously failed at 4.5 MB Vercel & 10 MB app limits)
    const pdfHeader = Buffer.from("%PDF-1.4\n%Large policy document\n", "utf-8");
    const largePdf = Buffer.concat([
      pdfHeader,
      Buffer.alloc(13 * 1024 * 1024 - pdfHeader.length, 0x20),
    ]);

    await openVault(page);
    await page.locator("#desktop-add-button").click();

    await page.locator("#smart-scan-file-input").setInputFiles({
      name: "home-insurance-13mb.pdf",
      mimeType: "application/pdf",
      buffer: largePdf,
    });

    await expect(page.getByRole("dialog")).toContainText(
      "home-insurance-13mb.pdf"
    );
    await page.locator("#input-title").fill("פוליסת ביטוח דירה 13MB");
    await page.locator("#input-merchant").fill("הפניקס");
    await page.locator("#submit-add-item").click();

    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByText("פוליסת ביטוח דירה 13MB").click();
    await expect(page.getByRole("dialog")).toContainText(
      "home-insurance-13mb.pdf"
    );
    await expect(page.getByRole("dialog")).toContainText("צפה PDF");
  });

  test("Smart PDF Scan: uploading a PDF calls /api/scan and auto-fills all document fields", async ({
    page,
  }) => {
    const samplePdf = Buffer.from(
      "%PDF-1.4\n%Insurance Policy Sample\n%%EOF\n",
      "utf-8"
    );

    await page.route("**/api/scan", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          item: {
            itemType: "document",
            title: "פוליסת ביטוח נסיעות משפחתית",
            merchantOrIssuer: "פספורטכארד",
            expiresAt: "2027-04-15",
            amount: null,
            currency: "ILS",
            cardCode: null,
            pinCode: null,
            redeemUrl: null,
            branch: null,
            receiptNumber: null,
            documentCategory: "נסיעות",
            ownerName: "משפחתי",
            referenceNumber: "PC-554433",
            notes: "כיסוי רפואי וכבודה לחופשה בחו״ל",
            confidence: "high",
          },
        }),
      });
    });

    await openVault(page);
    await page.locator("#desktop-add-button").click();

    await page.locator("#smart-scan-file-input").setInputFiles({
      name: "travel-policy.pdf",
      mimeType: "application/pdf",
      buffer: samplePdf,
    });

    await expect(page.locator("#input-title")).toHaveValue(
      "פוליסת ביטוח נסיעות משפחתית"
    );
    await expect(page.locator("#input-merchant")).toHaveValue("פספורטכארד");
    await expect(page.locator("#input-doc-category")).toHaveValue("נסיעות");
    await expect(page.locator("#input-doc-ref")).toHaveValue("PC-554433");
    await expect(page.locator("#input-doc-expiry")).toHaveValue("2027-04-15");

    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByText("פוליסת ביטוח נסיעות משפחתית").click();
    await expect(page.getByRole("dialog")).toContainText("PC-554433");
    await expect(page.getByRole("dialog")).toContainText("travel-policy.pdf");
  });

  test("Phase 3C: Expiry Reminders modal, single & batch .ics Apple Calendar export, and Cron 401 protection", async ({
    page,
    request,
  }) => {
    await openVault(page);

    // 1. Open Expiry Reminders modal via sidebar button & verify grouped expirations + Push card
    await page.locator("#desktop-expiry-reminders-button").click();
    const modal = page.locator("#expiry-reminders-modal");
    await expect(modal).toBeVisible();
    await expect(page.locator("#push-notifications-card")).toBeVisible();
    await expect(modal).toContainText("BUYME ALL — מתנת חג");

    // 2. Batch export .ics file and validate RFC 5545 structure + 2 VALARMs
    const [batchDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#export-all-calendar-button").click(),
    ]);
    expect(batchDownload.suggestedFilename()).toBe(
      "family-vault-expirations.ics"
    );
    const batchStream = await batchDownload.createReadStream();
    let batchContent = "";
    if (batchStream) {
      for await (const chunk of batchStream) {
        batchContent += chunk.toString("utf-8");
      }
    }
    expect(batchContent).toContain("BEGIN:VCALENDAR");
    expect(batchContent).toContain("BEGIN:VALARM");
    expect(batchContent).toContain("TRIGGER:-P13DT15H");
    expect(batchContent).toContain("TRIGGER:-P2DT15H");
    expect(batchContent).toContain("BUYME ALL");

    // 3. Clicking an item in Expiry Reminders modal navigates to ItemDetailSheet
    await modal.getByText("BUYME ALL — מתנת חג").click();
    await expect(modal).toHaveCount(0);
    await expect(page.locator("#add-calendar-reminder-button")).toBeVisible();

    // 4. Single-item .ics export from ItemDetailSheet
    const [singleDownload] = await Promise.all([
      page.waitForEvent("download"),
      page.locator("#add-calendar-reminder-button").click(),
    ]);
    expect(singleDownload.suggestedFilename()).toMatch(/\.ics$/);

    // 5. Cron endpoint rejects unauthenticated calls with HTTP 401 & /sw.js serves cleanly
    const cronRes = await request.get("/api/cron/expiry-reminders");
    expect(cronRes.status()).toBe(401);

    const swRes = await request.get("/sw.js");
    expect(swRes.status()).toBe(200);
    expect(swRes.headers()["content-type"]).toContain("javascript");
    expect(swRes.headers()["cache-control"]).toContain("no-cache");
  });

  test("Phase 3D: Tags editor, tag filtering, and custom document categories", async ({
    page,
  }) => {
    await openVault(page);

    // 1. Tag filter bar renders on Home tab and filters items accurately
    await expect(page.locator("#tag-filter-bar")).toBeVisible();
    await page.locator("#tag-filter-אופנה").click();
    await expect(page.getByText("Dream Card — קבוצת פוקס")).toBeVisible();
    await expect(page.getByText("זיכוי החלפת בגדים")).toBeVisible();
    await expect(page.getByText("ביטוח דירה ותכולה")).toHaveCount(0);

    // Clear tag filter
    await page.locator("#clear-tag-filter").click();
    await expect(page.getByText("ביטוח דירה ותכולה")).toBeVisible();

    // 2. Create a Document with a brand-new custom category ("חינוך") + custom & quick-pick tags
    await page.locator("#desktop-add-button").click();
    await page.locator("#pick-type-document").click();
    await page.locator("#input-title").fill("אישור רישום לצהרון עירוני");
    await page.locator("#input-merchant").fill("עיריית תל אביב");
    await page.locator("#input-doc-category").selectOption("__custom__");
    await expect(page.locator("#input-custom-doc-category")).toBeVisible();
    await page.locator("#input-custom-doc-category").fill("חינוך");

    // Add custom tag via input + Enter, and a quick-pick tag via button
    await page.locator("#input-tag-draft").fill("#צהרון");
    await page.locator("#add-tag-button").click();
    await page
      .locator("#tag-editor")
      .getByRole("button", { name: "+ ילדים" })
      .click();
    await expect(page.locator("#tag-editor")).toContainText("#צהרון");
    await expect(page.locator("#tag-editor")).toContainText("#ילדים");

    await page.locator("#submit-add-item").click();

    // 3. Verify card displays custom category (tags live in the detail
    // sheet since the lean-card change), and Documents tab dynamically
    // creates `#doc-filter-חינוך`
    const createdCard = page
      .locator("article")
      .filter({ hasText: "אישור רישום לצהרון עירוני" });
    await expect(createdCard).toContainText("חינוך");
    await expect(createdCard).not.toContainText("#צהרון");

    await page.locator("#desktop-nav-documents").click();
    const customCategoryPill = page.locator("#doc-filter-חינוך");
    await expect(customCategoryPill).toBeVisible();
    await customCategoryPill.click();
    await expect(page.getByText("אישור רישום לצהרון עירוני")).toBeVisible();
    await expect(page.getByText("ביטוח דירה ותכולה")).toHaveCount(0);

    // 4. Open ItemDetailSheet -> Edit tags (remove #ילדים, add #חוגים) -> click tag in detail sheet to filter
    await page.getByText("אישור רישום לצהרון עירוני").click();
    await expect(page.locator("#detail-sheet-tags")).toContainText("#צהרון");
    await page.locator("#edit-item-button").click();
    await page
      .locator("#tag-editor")
      .getByRole("button", { name: "הסר תגית ילדים" })
      .click();
    await page.locator("#input-tag-draft").fill("חוגים");
    await page.locator("#input-tag-draft").press("Enter");
    await page.locator("#submit-add-item").click();

    // After saving edits, ItemDetailSheet reappears with updated tags
    await expect(page.locator("#detail-sheet-tags")).toContainText("#חוגים");
    await expect(page.locator("#detail-sheet-tags")).not.toContainText(
      "#ילדים"
    );
    await page.locator("#close-detail-sheet").click();

    await expect(createdCard).not.toContainText("#חוגים");
    await expect(createdCard).not.toContainText("#ילדים");

    // Clicking tag inside ItemDetailSheet closes the sheet and activates tag filter
    await page.locator("#doc-filter-הכל").click();
    await expect(page.getByText("ביטוח דירה ותכולה")).toBeVisible();
    await page.getByText("אישור רישום לצהרון עירוני").click();
    await page
      .locator("#detail-sheet-tags")
      .getByRole("button", { name: "#חוגים" })
      .click();
    await expect(page.locator("#clear-tag-filter")).toBeVisible();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("אישור רישום לצהרון עירוני")).toBeVisible();
    await expect(page.getByText("ביטוח דירה ותכולה")).toHaveCount(0);
  });

  test("Phase 3E: Scannable Code 128 Barcode & QR Code display, 1-tap Cashier Mode, separator toggle, and Escape layering", async ({
    page,
  }) => {
    await openVault(page);

    // 1. One-tap Cashier Mode straight from Home card (#quick-barcode-demo-fox-2)
    await page.locator("#quick-barcode-demo-fox-2").click();
    const cashierModal = page.locator("#cashier-code-modal");
    await expect(cashierModal).toBeVisible();
    await expect(page.locator("#cashier-active-code")).toHaveText(
      "6392-0184-5520-1190"
    );
    await expect(page.locator("#cashier-pin-box")).toContainText("8024");

    // Verify crisp client-side Code 128 SVG path rendered
    const barcodePath = cashierModal
      .locator('svg[role="img"][aria-label*="ברקוד"] path')
      .first();
    const initialPathD = await barcodePath.getAttribute("d");
    expect(initialPathD).toBeTruthy();
    expect(initialPathD!.length).toBeGreaterThan(50);

    // 2. Toggle "ללא מקפים" -> strips dashes live and re-encodes barcode
    await page.locator("#cashier-strip-separators-toggle").click();
    await expect(page.locator("#cashier-active-code")).toHaveText(
      "6392018455201190"
    );
    const strippedPathD = await barcodePath.getAttribute("d");
    expect(strippedPathD).toBeTruthy();
    expect(strippedPathD).not.toBe(initialPathD);

    // 3. Switch to QR Code mode -> renders square ISO QR SVG path
    await page.locator("#cashier-mode-qr").click();
    const qrPath = cashierModal
      .locator('svg[role="img"][aria-label*="QR"] path')
      .first();
    const qrPathD = await qrPath.getAttribute("d");
    expect(qrPathD).toBeTruthy();
    expect(qrPathD!.length).toBeGreaterThan(50);

    await page.locator("#close-cashier-modal").click();
    await expect(cashierModal).toHaveCount(0);

    // 4. Inside ItemDetailSheet: inline preview card, QR switch, and Escape layering
    await page.locator("#vault-card-demo-buyme-1").click();
    await expect(page.locator("#checkout-code-card")).toBeVisible();
    await expect(
      page.locator('#checkout-code-card svg[role="img"][aria-label*="ברקוד"]')
    ).toBeVisible();

    await page.locator("#sheet-code-format-qr").click();
    await expect(
      page.locator('#checkout-code-card svg[role="img"][aria-label*="QR"]')
    ).toBeVisible();

    // Open Cashier Mode from detail sheet -> inherits QR format
    await page.locator("#open-cashier-mode-button").click();
    await expect(cashierModal).toBeVisible();
    await expect(
      cashierModal.locator('svg[role="img"][aria-label*="QR"]')
    ).toBeVisible();

    // Pressing Escape closes ONLY CashierCodeModal while keeping ItemDetailSheet open
    await page.keyboard.press("Escape");
    await expect(cashierModal).toHaveCount(0);
    await expect(page.locator("#detail-sheet-title")).toBeVisible();
  });

  test("Phase 3F State Machine: deduct-to-zero panel stability, previousBalance preserved across Edit, and reference-counted nested modal scroll lock", async ({
    page,
  }) => {
    await openVault(page);

    // 1. Create a ₪500 gift card with code, PIN, and tag
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("בדיקת מכונת מצבים");
    await page.locator("#input-merchant").fill("BUYME");
    await page.locator("#input-amount").fill("500");
    await page.locator("#input-code").fill("LIFE-1000-2000");
    await page.locator("#input-pin").fill("7744");
    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByText("בדיקת מכונת מצבים").click();

    // 2. Deduct 180 -> 320, then deduct remaining 320 -> 0 (status flips active -> used)
    await page.locator("#deduct-balance-input").fill("180");
    await page.locator("#deduct-balance-submit").click();
    await expect(page.getByRole("dialog")).toContainText("320");

    await page.locator("#deduct-balance-input").fill("320");
    await page.locator("#deduct-balance-submit").click();

    // SmartBalancePanel stays mounted and cleanly switches to "יתרה" tab while "ניכוי" is disabled
    await expect(page.locator("#balance-tab-deduct")).toBeDisabled();
    await expect(page.locator("#set-balance-input")).toBeVisible();
    await expect(page.locator("#toggle-used-button")).toContainText(
      "החזר לפעיל"
    );

    // 3. Edit notes while item is `used` -> must preserve previousBalance (320, NOT 500!)
    await page.locator("#edit-item-button").click();
    await page.locator("#input-notes").fill("הערה חדשה תוך כדי סטטוס נוצל");
    await page.locator("#submit-add-item").click();

    await expect(page.getByRole("dialog")).toContainText(
      "הערה חדשה תוך כדי סטטוס נוצל"
    );

    // Reactivate -> restores exact ₪320 (proving Edit preserved previousBalance!)
    await page.locator("#toggle-used-button").click();
    await expect(page.getByRole("dialog")).toContainText("₪\u2009320");

    // 4. Nested modal scroll lock: ItemDetailSheet -> CashierCodeModal -> Escape -> Close Sheet
    await page.locator("#open-cashier-mode-button").click();
    await expect(page.locator("#cashier-code-modal")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");

    // Closing inner CashierCodeModal must NOT unlock page scroll while ItemDetailSheet is still open
    await page.keyboard.press("Escape");
    await expect(page.locator("#cashier-code-modal")).toHaveCount(0);
    await expect(page.locator("#detail-sheet-title")).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).toBe("hidden");

    // Closing outer ItemDetailSheet must fully restore page scroll
    await page.locator("#close-detail-sheet").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.style.overflow)
    ).not.toBe("hidden");
  });

  test("Phase 3F Edge Cases: mid-scan user edit protection, unsafe URL & 0-byte rejection, non-ASCII QR fallback, and custom category deletion recovery", async ({
    page,
  }) => {
    // 1. Mid-scan user edit protection: delay /api/scan while user types a custom title
    await page.route("**/api/scan", async (route) => {
      await new Promise((r) => setTimeout(r, 350));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          item: {
            itemType: "gift_card",
            title: "כותרת AI שאמורה להיות מדולגת",
            merchantOrIssuer: "Golf & Co",
            expiresAt: "2028-01-01",
            amount: 250,
            currency: "ILS",
            cardCode: "שובר-עברית-99",
            pinCode: null,
            redeemUrl: null,
            branch: null,
            receiptNumber: null,
            documentCategory: "כללי",
            ownerName: null,
            referenceNumber: null,
            notes: "נסרק אוטומטית",
            tags: ["בית"],
            confidence: "high",
          },
        }),
      });
    });

    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
      "base64"
    );

    await openVault(page);
    await page.locator("#desktop-add-button").click();

    // Reject 0-byte empty file cleanly with Hebrew message
    await page.locator("#smart-scan-file-input").setInputFiles({
      name: "empty.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.alloc(0),
    });
    await expect(page.getByRole("dialog")).toContainText("ריק (0 בתים)");

    // Upload valid image -> while scan is in flight, type custom title
    await page.locator("#smart-scan-file-input").setInputFiles({
      name: "voucher.png",
      mimeType: "image/png",
      buffer: tinyPng,
    });
    await page.locator("#input-title").fill("כותרת ידנית שלי");

    // Wait for delayed scan to complete -> merchant & code auto-fill, manual title is preserved!
    await expect(page.locator("#input-merchant")).toHaveValue("Golf & Co");
    await expect(page.locator("#input-title")).toHaveValue("כותרת ידנית שלי");
    await expect(page.locator("#input-code")).toHaveValue("שובר-עברית-99");

    // 2. Reject unsafe javascript: redeem URL before saving
    await page.locator("#input-redeem-url").fill("javascript:alert(1)");
    await page.locator("#submit-add-item").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "קישור המימוש אינו תקין"
    );

    // Clear invalid URL and save -> open Cashier Mode on non-ASCII code -> auto-falls back to QR!
    await page.locator("#input-redeem-url").fill("");
    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByText("כותרת ידנית שלי").click();
    await expect(page.locator("#sheet-code-format-barcode")).toBeDisabled();
    await expect(
      page.locator('#checkout-code-card svg[role="img"][aria-label*="QR"]')
    ).toBeVisible();
    await page.locator("#close-detail-sheet").click();

    // 3. Create document in custom category "זמני", filter by "זמני", delete it -> auto-recovers to "הכל"!
    await page.locator("#desktop-nav-documents").click();
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("מסמך בקטגוריה זמנית");
    await page.locator("#input-merchant").fill("משרד הפנים");
    await page.locator("#input-doc-category").selectOption("__custom__");
    await page.locator("#input-custom-doc-category").fill("זמני");
    await page.locator("#submit-add-item").click();

    await page.locator("#doc-filter-זמני").click();
    await expect(page.getByText("מסמך בקטגוריה זמנית")).toBeVisible();
    await expect(page.getByText("ביטוח דירה ותכולה")).toHaveCount(0);

    await page.getByText("מסמך בקטגוריה זמנית").click();
    await page.locator("#delete-item-button").click();
    await page.locator("#confirm-delete-button").click();

    // Automatically recovered to "הכל" showing remaining documents instead of dead empty state!
    await expect(page.locator("#doc-filter-זמני")).toHaveCount(0);
    await expect(page.getByText("ביטוח דירה ותכולה")).toBeVisible();
  });

  test("Phase 4A Offline Checkout Mode: Service Worker shell, IndexedDB snapshot across offline reload, offline Cashier Barcode/QR, and read-only write guards", async ({
    page,
    context,
  }) => {
    await openVault(page);

    // 1. Add a fresh voucher while online so IndexedDB persists mutated state
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("שובר אופליין קניון");
    await page.locator("#input-merchant").fill("Rami Levy");
    await page.locator("#input-amount").fill("350");
    await page.locator("#input-code").fill("OFF-9988-7766");
    await page.locator("#input-pin").fill("4321");
    await page.locator("#submit-add-item").click();
    // Wait out the sheet exit animation before querying card text
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("שובר אופליין קניון")).toBeVisible();

    // 2. Wait deterministically for SW app-shell + checkout modal chunk preloads + IndexedDB snapshot
    await expect(
      page.locator('#vault-workspace[data-offline-ready="true"]')
    ).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            if (!("serviceWorker" in navigator) || !("caches" in window)) {
              return false;
            }
            // Wait for activation as a state, not a duration: a
            // registration exists before its worker activates, and
            // `serviceWorker.ready` alone does not prove this page
            // is controlled yet.
            const reg = await navigator.serviceWorker.getRegistration();
            if (
              !reg?.active ||
              reg.active.state !== "activated" ||
              !navigator.serviceWorker.controller
            ) {
              return false;
            }
            // Discover caches by prefix, never by exact versioned
            // name: the static cache version bumps whenever icons
            // change (v1 -> v2 for the V-monogram logo), and opening
            // a stale name creates an empty cache that never fills,
            // so the poll timed out deterministically.
            const cacheNames = await caches.keys();
            const pagesName = cacheNames.find((name) =>
              name.startsWith("family-vault-pages-")
            );
            const staticName = cacheNames.find((name) =>
              name.startsWith("family-vault-static-")
            );
            if (!pagesName || !staticName) return false;

            const pagesCache = await caches.open(pagesName);
            const hasShell = Boolean(await pagesCache.match("/"));
            if (!hasShell) return false;

            const staticCache = await caches.open(staticName);
            const staticKeys = await staticCache.keys();
            if (staticKeys.length < 3) return false;

            const hasSnapshot = await new Promise<boolean>((resolve) => {
              const req = indexedDB.open("family-vault-offline", 1);
              req.onerror = () => resolve(false);
              req.onsuccess = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains("snapshots")) {
                  db.close();
                  resolve(false);
                  return;
                }
                const tx = db.transaction("snapshots", "readonly");
                const getReq = tx.objectStore("snapshots").get("vault");
                getReq.onsuccess = () => {
                  const snap = getReq.result as
                    | { items?: Array<{ title?: string }> }
                    | undefined;
                  db.close();
                  resolve(
                    Boolean(
                      snap?.items?.some((i) => i.title === "שובר אופליין קניון")
                    )
                  );
                };
                getReq.onerror = () => {
                  db.close();
                  resolve(false);
                };
              };
            });
            return hasSnapshot;
          }),
        { timeout: 15_000 }
      )
      .toBe(true);

    // 3. Drop network completely -> verify immediate offline banner
    await context.setOffline(true);
    await expect(page.locator("#offline-mode-banner")).toBeVisible();

    // 4. Cold-reload the entire PWA while 100% OFFLINE!
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]')
    ).toBeVisible();
    await expect(page.locator("#offline-mode-banner")).toBeVisible();

    // Newly added item is restored from IndexedDB snapshot even with 0 bars!
    await expect(page.getByText("שובר אופליין קניון")).toBeVisible();

    // 5. Open ItemDetailSheet & Cashier Mode offline -> Barcode, QR & PIN work!
    await page.getByText("שובר אופליין קניון").click();
    await expect(page.locator("#edit-item-button")).toBeDisabled();
    await expect(page.locator("#toggle-used-button")).toBeDisabled();
    await expect(page.locator("#delete-item-button")).toBeDisabled();
    await expect(page.locator("#checkout-code-card")).toBeVisible();

    await page.locator("#open-cashier-mode-button").click();
    const cashierModal = page.locator("#cashier-code-modal");
    await expect(cashierModal).toBeVisible();
    await expect(page.locator("#cashier-active-code")).toHaveText(
      "OFF-9988-7766"
    );
    await expect(page.locator("#cashier-pin-box")).toContainText("4321");
    await expect(
      cashierModal.locator('svg[role="img"][aria-label*="ברקוד"] path').first()
    ).toBeVisible();

    // Switch to QR mode offline -> renders crisp vector QR
    await page.locator("#cashier-mode-qr").click();
    await expect(
      cashierModal.locator('svg[role="img"][aria-label*="QR"] path').first()
    ).toBeVisible();

    await page.locator("#close-cashier-modal").click();
    await page.locator("#close-detail-sheet").click();

    // 6. Write button is guarded cleanly offline with Hebrew toast
    await page.locator("#desktop-add-button").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText(/אין חיבור לאינטרנט/)).toBeVisible();

    // 7. Restore connectivity -> offline banner clears and adding works again
    await context.setOffline(false);
    await expect(page.locator("#offline-mode-banner")).toHaveCount(0);
    await page.locator("#desktop-add-button").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("Phase 4B Smart Sort, Vouchers multi-currency summary strip, and activity attribution", async ({
    page,
  }) => {
    await openVault(page);

    // 1. Vouchers tab displays compact multi-currency summary strip & expiring chip
    await page.locator("#desktop-nav-vouchers").click();
    const strip = page.locator("#vouchers-summary-strip");
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("₪\u20091,054");
    await expect(strip).toContainText("4 פעילים");
    await expect(strip).toContainText(
      /שובר 1 פג תוקף בקרוב|\d+ פגי תוקף בקרוב/
    );

    // Add a $120 USD gift card -> summary strip dynamically displays secondary currency chip
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-title").fill("שובר דולרי אמזון");
    await page.locator("#input-merchant").fill("Amazon");
    await page.locator("#input-amount").fill("120");
    await page.locator("#input-currency").selectOption("USD");
    await page.locator("#submit-add-item").click();

    await expect(strip).toContainText("+ $\u2009120");
    await expect(strip).toContainText("5 פעילים");

    // 2. Smart Sort: highest balance first (Dream Card 400 -> BUYME 320 -> ZARA 249)
    const sortSelect = page.locator("#vault-sort-select");
    await expect(sortSelect).toBeVisible();
    const pickSort = async (value: string) => {
      await sortSelect.click();
      await page.locator(`[data-sort-option="${value}"]`).click();
    };
    await pickSort("balance_desc");

    const cardHeadings = page.locator("main article h3");
    await expect(cardHeadings.nth(0)).toContainText("Dream Card");
    await expect(cardHeadings.nth(1)).toContainText("BUYME ALL");
    await expect(cardHeadings.nth(2)).toContainText("זיכוי החלפת בגדים");

    // 3. Smart Sort: soonest expiry first -> BUYME (earliest expiry) first, no-expiry items last
    await pickSort("expiry_asc");
    await expect(cardHeadings.nth(0)).toContainText("BUYME ALL");
    await expect(cardHeadings.nth(1)).toContainText("זיכוי החלפת בגדים");

    // 4. Smart Sort: switching to Documents while on balance_desc auto-recovers & hides balance_desc
    await pickSort("balance_desc");
    await page.locator("#desktop-nav-documents").click();
    await expect(sortSelect).toHaveAttribute("data-value", "newest");
    await sortSelect.click();
    await expect(
      page.locator('[data-sort-option="balance_desc"]')
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Hebrew alphabetical sort on Documents works cleanly
    await pickSort("title_asc");
    await expect(cardHeadings.nth(0)).toContainText("ביטוח דירה ותכולה");

    // 5. Family Activity Attribution: deduct ₪20 on BUYME -> actorName appears in balance header & history
    await page.locator("#desktop-nav-vouchers").click();
    await page.locator("#vault-card-demo-buyme-1").click();
    await page.locator("#deduct-balance-input").fill("20");
    await page.locator("#deduct-balance-submit").click();

    await expect(page.locator("#balance-last-updated-meta")).toContainText(
      "· אני"
    );
    await expect(page.locator("#balance-history-list")).toContainText("· אני");
  });

  test("Phase 4C Duplicate Voucher Guard, self-edit exclusion, iOS Shortcut modal, and /api/intake 401 protection", async ({
    page,
    request,
  }) => {
    await openVault(page);

    // 1. Typing an existing voucher code without dashes triggers separator-insensitive duplicate warning
    await page.locator("#desktop-add-button").click();
    await page.locator("#input-code").fill("bm482991047721");

    const dupBanner = page.locator("#duplicate-warning-banner");
    await expect(dupBanner).toBeVisible();
    await expect(dupBanner).toContainText("קוד שובר זהה");
    await expect(dupBanner).toContainText("BUYME ALL");

    // 2. Clicking "פתח פריט קיים" jumps straight to the existing BUYME ItemDetailSheet
    await page.locator("#open-duplicate-item-button").click();
    await expect(page.locator("#detail-sheet-title")).toContainText("BUYME ALL");

    // 3. Editing that same item must NOT flag itself as a duplicate
    await page.locator("#edit-item-button").click();
    await expect(page.locator("#input-code")).toHaveValue("BM-4829-9104-7721");
    await expect(page.locator("#duplicate-warning-banner")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.locator("#close-detail-sheet").click();

    // 4. Open iOS Share-to-Vault Shortcut modal from AddItemModal footer & desktop nav
    await page.locator("#desktop-add-button").click();
    await page.locator("#open-ios-shortcut-guide").click();
    const shortcutModal = page.locator("#ios-shortcut-modal");
    await expect(shortcutModal).toBeVisible();
    await expect(shortcutModal).toContainText("/api/intake");
    await expect(shortcutModal).toContainText("Show in Share Sheet");
    await page.keyboard.press("Escape");
    await expect(shortcutModal).toHaveCount(0);

    await page.locator("#desktop-shortcut-button").click();
    await expect(shortcutModal).toBeVisible();
    await page.locator("#close-ios-shortcut-modal").click();
    await expect(shortcutModal).toHaveCount(0);

    // 5. /api/intake rejects unauthenticated requests with 401 and returns Hebrew message for Shortcuts
    const unauthRes = await request.post("/api/intake", {
      data: { text: "שובר BUYME 200 ש״ח" },
    });
    expect(unauthRes.status()).toBe(401);
    const unauthJson = (await unauthRes.json()) as {
      ok?: boolean;
      error?: string;
      message?: string;
    };
    expect(unauthJson.ok).toBe(false);
    expect(unauthJson.message).toContain("טוקן");
  });

  test("Phase 4D Backup Export (UTF-8 BOM CSV & JSON) and Dark Mode with pure-white Cashier Mode scanner guarantee", async ({
    page,
  }) => {
    const fs = await import("node:fs/promises");
    await openVault(page);

    // 1. Open Settings modal & switch to Dark Mode
    await page.locator("#desktop-settings-button").click();
    const settingsModal = page.locator("#vault-settings-modal");
    await expect(settingsModal).toBeVisible();

    await page.locator("#theme-option-dark").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const darkBg = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor
    );
    expect(darkBg).toBe("rgb(10, 16, 24)");

    // 2. Dark Mode persists across full page reload (zero-FOUC localStorage init)
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]')
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // 3. Scanner guarantee: the code surface stays pure white (#FFFFFF)
    // in Dark Mode, while the modal chrome follows the dark theme.
    await page.locator("#quick-barcode-demo-fox-2").click();
    const cashierModal = page.locator("#cashier-code-modal");
    await expect(cashierModal).toBeVisible();
    const cashierChromeBg = await cashierModal.evaluate(
      (el) => getComputedStyle(el).backgroundColor
    );
    expect(cashierChromeBg).toBe("rgb(21, 32, 46)"); // dark card-solid
    const codeSurfaceBg = await page
      .locator("#cashier-code-surface")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(codeSurfaceBg).toBe("rgb(255, 255, 255)");
    await page.locator("#close-cashier-modal").click();

    // 4. Export Excel-friendly UTF-8 BOM CSV backup
    await page.locator("#desktop-settings-button").click();
    await expect(settingsModal).toBeVisible();

    const csvDownloadPromise = page.waitForEvent("download");
    await page.locator("#export-csv-button").click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toMatch(
      /^family-vault-backup-\d{4}-\d{2}-\d{2}\.csv$/
    );
    const csvPath = await csvDownload.path();
    expect(csvPath).toBeTruthy();
    const csvBytes = await fs.readFile(csvPath!);
    // UTF-8 BOM (EF BB BF) for clean Hebrew rendering in Excel
    expect(csvBytes[0]).toBe(0xef);
    expect(csvBytes[1]).toBe(0xbb);
    expect(csvBytes[2]).toBe(0xbf);
    const csvText = csvBytes.toString("utf8");
    expect(csvText).toContain("כותרת");
    expect(csvText).toContain("BUYME ALL");

    // 5. Export full JSON backup snapshot
    const jsonDownloadPromise = page.waitForEvent("download");
    await page.locator("#export-json-button").click();
    const jsonDownload = await jsonDownloadPromise;
    expect(jsonDownload.suggestedFilename()).toMatch(
      /^family-vault-backup-\d{4}-\d{2}-\d{2}\.json$/
    );
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).toBeTruthy();
    const parsedBackup = JSON.parse(
      await fs.readFile(jsonPath!, "utf8")
    ) as {
      schemaVersion: number;
      itemCount: number;
      items: Array<{ title: string }>;
    };
    expect(parsedBackup.schemaVersion).toBe(1);
    expect(parsedBackup.itemCount).toBeGreaterThanOrEqual(7);
    expect(
      parsedBackup.items.some((item) => item.title.includes("BUYME ALL"))
    ).toBe(true);

    // 6. Switching back to system theme clears explicit data-theme attribute
    await page.locator("#theme-option-system").click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme");
    await page.locator("#close-settings-modal").click();
  });
});
