import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  consumePendingInviteVaultKey,
  hasPendingInviteVaultKey,
  stashPendingInviteVaultKey,
} from "@/lib/crypto/e2ee-keystore";
import {
  buildRecommendAppWhatsAppUrl,
  buildSanitizedJoinLocation,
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
  it("drops /join/<token>, /login, /auth/*, and percent-encoded or malformed sensitive routes completely", () => {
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
      // Percent-encoded and double-encoded bypass attempts
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/%6aoin/EncodedToken123456",
      },
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/join%2fEncodedSlashToken123",
      },
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/%256aoin/DoubleEncodedToken123",
      },
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/login%3fnext=/join/Token123",
      },
      // Malformed percent-encoding must fail closed
      {
        type: "pageview" as const,
        url: "https://family-gift-cards.vercel.app/%E0%A4%A/broken",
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
    assert.equal(isSensitiveTelemetryPath("/%6aoin/abc123"), true);
    assert.equal(isSensitiveTelemetryPath("/join%2fabc123"), true);
    assert.equal(isSensitiveTelemetryPath("/%E0%A4%A"), true);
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

  it("onboarding paste-invite flow uses hard document navigation (never router.push) so telemetry scripts unload", () => {
    const onboardingSrc = fs.readFileSync(
      path.join(process.cwd(), "src/components/OnboardingClient.tsx"),
      "utf-8"
    );
    assert.equal(onboardingSrc.includes("router.push"), false);
    assert.ok(onboardingSrc.includes("window.location.assign("));
  });
});

describe("Invite share privacy, fragment stripping & legacy key expiry (Issue #53)", () => {
  it("strips #vk= and any fragment from WhatsApp invite URLs so raw HVK never transits wa.me", () => {
    const rawHvk = "aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-ABCD";
    const expectedInviteUrl =
      "https://family-gift-cards.vercel.app/join/Token1234567890";
    const waUrl = buildWhatsAppInviteUrl({
      householdName: "משפחת כהן",
      inviteUrl: `${expectedInviteUrl}#vk=${rawHvk}`,
      isE2ee: true,
    });

    const parsedWa = new URL(waUrl);
    assert.equal(parsedWa.origin, "https://wa.me");
    const textParam = parsedWa.searchParams.get("text") ?? "";
    const lines = textParam.split("\n");
    assert.ok(lines.includes(expectedInviteUrl));
    assert.equal(textParam.includes("#vk="), false);
    assert.equal(textParam.includes(rawHvk), false);
    assert.equal(waUrl.includes(rawHvk), false);
    assert.ok(textParam.includes("בנפרד"));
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

  it("strips any malformed #vk= fragment or ?vk= query param unconditionally on /join", () => {
    assert.deepEqual(
      buildSanitizedJoinLocation("/join/Token123", "", "#vk=short_malformed"),
      { cleanedUrl: "/join/Token123", changed: true }
    );
    assert.deepEqual(
      buildSanitizedJoinLocation("/join/Token123", "?vk=leaked&ref=ok", ""),
      { cleanedUrl: "/join/Token123?ref=ok", changed: true }
    );
    assert.deepEqual(
      buildSanitizedJoinLocation("/join/Token123", "?VK=LEAKED", "#anything"),
      { cleanedUrl: "/join/Token123", changed: true }
    );
    assert.deepEqual(
      buildSanitizedJoinLocation("/join/Token123", "?ref=ok", ""),
      { cleanedUrl: "/join/Token123?ref=ok", changed: false }
    );
  });

  it("immediately purges legacy sessionStorage stashed keys missing expiresAt", () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    try {
      const storageKey = "fv_pending_e2ee_vk";
      // Simulate a pre-PR legacy record written without `expiresAt`
      store.set(
        storageKey,
        JSON.stringify({
          householdId: "hh-legacy",
          rawKeyB64Url: "LegacyRawKey012345678901234567890123456789",
        })
      );

      assert.equal(hasPendingInviteVaultKey("hh-legacy"), false);
      assert.equal(store.has(storageKey), false);
      assert.equal(consumePendingInviteVaultKey("hh-legacy"), null);

      // Freshly stashed keys with a valid expiresAt work once and are cleared on consume
      stashPendingInviteVaultKey(
        "hh-fresh",
        "FreshRawKey0123456789012345678901234567890"
      );
      assert.equal(hasPendingInviteVaultKey("hh-fresh"), true);
      assert.equal(
        consumePendingInviteVaultKey("hh-fresh"),
        "FreshRawKey0123456789012345678901234567890"
      );
      assert.equal(hasPendingInviteVaultKey("hh-fresh"), false);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }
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
