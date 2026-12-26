import { expect, test } from "@playwright/test";
import { buildWhatsAppInviteUrl } from "../src/lib/invite-utils";
import {
  DEFAULT_DAILY_AI_SCANS_LIMIT,
  DEFAULT_STORAGE_QUOTA_BYTES,
  formatBytesMb,
  getDailyAiScanLimit,
  getDefaultStorageQuotaBytes,
  getIsraelUsageDateIso,
} from "../src/lib/quotas";

test.describe("Phase 5D — Quotas, Storage Formatting & Family Invite Share", () => {
  test("quota helpers return safe defaults and format storage MB cleanly", () => {
    expect(getDailyAiScanLimit()).toBe(DEFAULT_DAILY_AI_SCANS_LIMIT);
    expect(getDefaultStorageQuotaBytes()).toBe(DEFAULT_STORAGE_QUOTA_BYTES);
    expect(formatBytesMb(0)).toBe("0.0 MB");
    expect(formatBytesMb(12.5 * 1024 * 1024)).toBe("12.5 MB");
    expect(formatBytesMb(250 * 1024 * 1024)).toBe("250 MB");
    expect(getIsraelUsageDateIso()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("buildWhatsAppInviteUrl shares the family invite link in neutral wording", () => {
    const waUrl = buildWhatsAppInviteUrl({
      householdName: "משפחת לוי",
      inviteUrl: "https://family-gift-cards.vercel.app/join/AbCdEf1234567890",
    });
    expect(waUrl.startsWith("https://wa.me/?text=")).toBe(true);
    const decoded = decodeURIComponent(waUrl);
    expect(decoded).toContain("הוזמנת להצטרף לכספת המשפחתית");
    expect(decoded).toContain("/join/AbCdEf1234567890");
    expect(decoded).not.toContain("ממליץ");
    expect(decoded).not.toContain("בחינם");
  });

  test("Settings modal has no recommend-a-friend section", async ({ page }) => {
    await page.goto("/");
    await page.locator("#desktop-settings-button").click();
    await expect(page.locator("#vault-settings-modal")).toBeVisible();
    await expect(page.locator("#settings-recommend-friend")).toHaveCount(0);
    await expect(page.locator("#vault-settings-modal")).not.toContainText(
      "המלץ לחברים"
    );
  });
});
