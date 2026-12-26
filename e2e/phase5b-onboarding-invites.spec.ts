import { expect, test } from "@playwright/test";
import {
  buildWhatsAppInviteUrl,
  extractInviteDestination,
  sanitizeInternalRedirectPath,
} from "../src/lib/invite-utils";

test.describe("Phase 5B — Invite Utils, Onboarding, Legal Pages & Settings Links", () => {
  test("sanitizeInternalRedirectPath blocks open redirects and keeps safe internal paths", () => {
    expect(sanitizeInternalRedirectPath("/join/abc123456789")).toBe(
      "/join/abc123456789"
    );
    expect(sanitizeInternalRedirectPath("/onboarding?mode=new")).toBe(
      "/onboarding?mode=new"
    );
    expect(sanitizeInternalRedirectPath("https://evil.example/steal")).toBe("/");
    expect(sanitizeInternalRedirectPath("//evil.example/steal")).toBe("/");
    expect(sanitizeInternalRedirectPath("/\\evil.example")).toBe("/");
    expect(sanitizeInternalRedirectPath("/join/ok\r\nSet-Cookie: bad=1")).toBe(
      "/"
    );
    expect(sanitizeInternalRedirectPath(undefined, "/login")).toBe("/login");
  });

  test("extractInviteDestination parses URLs, full WhatsApp messages, E2EE fragments, and bare tokens", () => {
    expect(
      extractInviteDestination(
        "https://family-gift-cards.vercel.app/join/AbCdEf1234567890_-"
      )
    ).toEqual({ token: "AbCdEf1234567890_-", hash: "" });

    expect(
      extractInviteDestination(
        'היי! הוזמנת להצטרף לכספת המשפחתית "משפחת כהן"\n\nלהצטרפות מהירה:\nhttps://family-gift-cards.vercel.app/join/TokEn_9876543210#vk=SecretFrag123'
      )
    ).toEqual({ token: "TokEn_9876543210", hash: "#vk=SecretFrag123" });

    expect(extractInviteDestination("/join/DirectPathToken1234")).toEqual({
      token: "DirectPathToken1234",
      hash: "",
    });

    expect(extractInviteDestination("BareToken_1234567890")).toEqual({
      token: "BareToken_1234567890",
      hash: "",
    });

    expect(extractInviteDestination("short")).toBeNull();
    expect(extractInviteDestination("https://example.com/not-an-invite")).toBeNull();

    const waUrl = buildWhatsAppInviteUrl({
      householdName: "משפחת לוי",
      inviteUrl: "https://family-gift-cards.vercel.app/join/AbCdEf1234567890",
    });
    expect(waUrl.startsWith("https://wa.me/?text=")).toBe(true);
    expect(decodeURIComponent(waUrl)).toContain("משפחת לוי");
    expect(decodeURIComponent(waUrl)).toContain("/join/AbCdEf1234567890");
  });

  test("/onboarding segmented mode switcher and WhatsApp invite paste flow", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/onboarding");
    await expect(
      page.getByRole("heading", { level: 1 })
    ).toBeVisible();
    await expect(page.locator("#onboarding-create-form")).toBeVisible();

    // Switch to Join via Invite Link tab
    await page.locator("#onboarding-tab-join").click();
    await expect(page.locator("#onboarding-join-form")).toBeVisible();

    // Invalid invite input shows Hebrew validation error
    await page.locator("#onboarding-invite-input").fill("not valid");
    await page.locator("#onboarding-join-submit").click();
    await expect(page.locator("#onboarding-error")).toContainText(
      "לא זיהינו קישור או קוד הזמנה תקין"
    );

    // Pasting a full WhatsApp message navigates straight to /join/<token>
    await page
      .locator("#onboarding-invite-input")
      .fill(
        "היי! להצטרפות לכספת:\nhttps://family-gift-cards.vercel.app/join/DemoInviteToken123456"
      );
    await page.locator("#onboarding-join-submit").click();

    await page.waitForURL("**/join/DemoInviteToken123456");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "קישור ההזמנה"
    );
    expect(errors).toEqual([]);
  });

  test("/privacy and /terms render in Hebrew RTL and are linked from /login and Settings", async ({
    page,
  }) => {
    // 1. Linked from /login
    await page.goto("/login");
    await expect(page.getByRole("link", { name: "מדיניות פרטיות" })).toBeVisible();
    await expect(page.getByRole("link", { name: "תנאי שימוש" })).toBeVisible();

    await page.getByRole("link", { name: "מדיניות פרטיות" }).click();
    await page.waitForURL("**/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "מדיניות פרטיות"
    );
    await expect(page.getByText("במצב הרגיל השרת מפענח קודים.")).toBeVisible();

    await page.getByRole("link", { name: "מעבר לתנאי השימוש" }).click();
    await page.waitForURL("**/terms");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "תנאי שימוש"
    );

    // 2. Linked from VaultSettingsModal inside the main app
    await page.goto("/");
    await page.locator("#desktop-settings-button").click();
    await expect(page.locator("#vault-settings-modal")).toBeVisible();
    await expect(page.locator("#settings-privacy-link")).toHaveAttribute(
      "href",
      "/privacy"
    );
    await expect(page.locator("#settings-terms-link")).toHaveAttribute(
      "href",
      "/terms"
    );
  });
});
