import { expect, test } from "@playwright/test";
import { buildRecommendAppWhatsAppUrl } from "../src/lib/invite-utils";
import {
  DEFAULT_DAILY_AI_SCANS_LIMIT,
  DEFAULT_STORAGE_QUOTA_BYTES,
  formatBytesMb,
  getDailyAiScanLimit,
  getDefaultStorageQuotaBytes,
  getIsraelUsageDateIso,
} from "../src/lib/quotas";

test.describe("Phase 5D — Quotas, Storage Formatting & Recommend-a-Friend Share", () => {
  test("quota helpers return safe defaults and format storage MB cleanly", () => {
    expect(getDailyAiScanLimit()).toBe(DEFAULT_DAILY_AI_SCANS_LIMIT);
    expect(getDefaultStorageQuotaBytes()).toBe(DEFAULT_STORAGE_QUOTA_BYTES);
    expect(formatBytesMb(0)).toBe("0.0 MB");
    expect(formatBytesMb(12.5 * 1024 * 1024)).toBe("12.5 MB");
    expect(formatBytesMb(250 * 1024 * 1024)).toBe("250 MB");
    expect(getIsraelUsageDateIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("buildRecommendAppWhatsAppUrl shares standalone app origin without any private invite token", () => {
    const waUrl = buildRecommendAppWhatsAppUrl(
      "https://family-gift-cards.vercel.app/"
    );
    expect(waUrl.startsWith("https://wa.me/?text=")).toBe(true);
    const decoded = decodeURIComponent(waUrl);
    expect(decoded).toContain("https://family-gift-cards.vercel.app");
    expect(decoded).not.toContain("/join/");
    expect(decoded).not.toContain("#vk=");
  });

  test("Settings modal renders Recommend-a-Friend WhatsApp & Copy controls", async ({
    page,
  }) => {
    await page.goto("/");
    await page.locator("#desktop-settings-button").click();
    await expect(page.locator("#vault-settings-modal")).toBeVisible();

    const recommendCard = page.locator("#settings-recommend-friend");
    await expect(recommendCard).toBeVisible();
    await expect(recommendCard).toContainText("המלץ לחברים");

    const waBtn = page.locator("#recommend-friend-whatsapp");
    await expect(waBtn).toBeVisible();
    const href = await waBtn.getAttribute("href");
    expect(href).toBeTruthy();
    expect(href!.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(href!)).not.toContain("/join/");

    await expect(page.locator("#recommend-friend-copy")).toBeVisible();
  });
});
