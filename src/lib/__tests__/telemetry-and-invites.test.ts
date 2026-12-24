import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildRecommendAppWhatsAppUrl,
  buildWhatsAppInviteUrl,
  hasVaultKeyFragment,
  resolveInviteMaxUses,
  stripUrlFragment,
} from "@/lib/invite-utils";
import {
  filterTelemetryEvent,
  isSensitiveTelemetryPath,
  sanitizeTelemetryUrl,
} from "@/lib/telemetry-filter";

describe("Vercel telemetry redaction (Issue #54)", () => {
  it("drops /join/<token>, /login, and /auth/* events completely (never leaks invite tokens)", () => {
    const sensitiveEvents = [
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/join/SuperSecretToken_1234567890#vk=RawVaultKey123",
      },
      {
        type: "vital" as const,
        url: "https://family-gift-cards.vercel.app/join/LiveTokenABC987654321?ref=wa",
        route: "/join/[token]",
      },
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/login?next=%2Fjoin%2FSecretToken123456",
      },
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/auth/callback?code=oauth-secret-code",
      },
      {
        type: "pageview" as const,
        url: "/JOIN/CaseInsensitiveToken123456",
      },
    ];

    for (const event of sensitiveEvents) {
      assert.equal(
        filterTelemetryEvent(event),
        null,
        `Expected sensitive event to be dropped: ${event.url}`
      );
    }

    assert.equal(isSensitiveTelemetryPath("/join/abc123"), true);
    assert.equal(isSensitiveTelemetryPath("/join"), true);
    assert.equal(isSensitiveTelemetryPath("/login"), true);
    assert.equal(isSensitiveTelemetryPath("/auth/callback"), true);
    assert.equal(isSensitiveTelemetryPath("/"), false);
    assert.equal(isSensitiveTelemetryPath("/privacy"), false);
  });

  it("strips query strings and URL hash fragments on non-sensitive routes", () => {
    const sanitized = filterTelemetryEvent({
      type: "pageview" as const,
      url: "https://family-gift-cards.vercel.app/onboarding?invite=abc#vk=secret123",
    });

    assert.deepEqual(sanitized, {
      type: "pageview",
      url: "https://family-gift-cards.vercel.app/onboarding",
    });

    const relativeSanitized = sanitizeTelemetryUrl("/privacy?utm_source=wa#section");
    assert.equal(relativeSanitized, "/privacy");

    // Malformed or empty URLs fail closed
    assert.equal(sanitizeTelemetryUrl(""), null);
    assert.equal(sanitizeTelemetryUrl(null), null);
  });
});

describe("Invite share privacy & single-use E2EE enforcement (Issue #53)", () => {
  it("strips #vk= and any fragment from WhatsApp invite URLs so raw HVK never transits wa.me", () => {
    const rawHvk = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-ABCD";
    const waUrl = buildWhatsAppInviteUrl({
      householdName: "משפחת כהן",
      inviteUrl: `https://family-gift-cards.vercel.app/join/Token1234567890#vk=${rawHvk}`,
      isE2ee: true,
    });

    const decoded = decodeURIComponent(waUrl);
    assert.ok(waUrl.startsWith("https://wa.me/?text="));
    const inviteUrlMatch = decoded.match(/https:\/\/family-gift-cards\.vercel\.app\/join\/[^\s]+/);
    assert.ok(inviteUrlMatch);
    const parsedInviteUrl = new URL(inviteUrlMatch[0]);
    assert.equal(parsedInviteUrl.hostname, "family-gift-cards.vercel.app");
    assert.equal(parsedInviteUrl.pathname, "/join/Token1234567890");
    assert.equal(decoded.includes("#vk="), false);
    assert.equal(decoded.includes(rawHvk), false);
    assert.equal(waUrl.includes(rawHvk), false);
    assert.ok(decoded.includes("בנפרד"));
  });

  it("rejects query-smuggled vk= parameters in WhatsApp invite URLs", () => {
    assert.throws(
      () =>
        buildWhatsAppInviteUrl({
          householdName: "משפחת כהן",
          inviteUrl:
            "https://family-gift-cards.vercel.app/join/Token1234567890?vk=SmuggledKey123",
        }),
      /Vault keys must never be sent/
    );
    assert.equal(hasVaultKeyFragment("https://app.test/join/abc#vk=123"), true);
    assert.equal(hasVaultKeyFragment("https://app.test/join/abc?vk=123"), true);
    assert.equal(
      stripUrlFragment("https://app.test/join/abc#vk=123"),
      "https://app.test/join/abc"
    );
  });

  it("strips fragments from recommend-a-friend WhatsApp URLs too", () => {
    const recUrl = buildRecommendAppWhatsAppUrl(
      "https://family-gift-cards.vercel.app/#vk=never"
    );
    const decoded = decodeURIComponent(recUrl);
    assert.equal(decoded.includes("#vk="), false);
    assert.equal(decoded.includes("never"), false);
  });

  it("enforces maxUses = 1 for E2EE households regardless of requested maxUses", () => {
    assert.equal(resolveInviteMaxUses("e2ee", 5), 1);
    assert.equal(resolveInviteMaxUses("e2ee", 10), 1);
    assert.equal(resolveInviteMaxUses("e2ee", 1), 1);
    assert.equal(resolveInviteMaxUses("standard", 5), 5);
    assert.equal(resolveInviteMaxUses("standard", 99), 10);
    assert.equal(resolveInviteMaxUses("standard", 0), 1);
  });
});
