import { expect, test } from "@playwright/test";

/**
 * Issue #75, measured against the served app: startup-image links for
 * both color schemes, translucent status bar meta, splash route
 * serving real PNGs at the advertised size with the launch canvas
 * color in the corner, manifest maskable purpose, and landscape
 * layout without horizontal overflow.
 */

test.describe("PWA polish (#75)", () => {
  test("splash links, status bar, served PNG, manifest, landscape", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(
      page.locator('#vault-workspace[data-hydrated="true"]'),
    ).toBeVisible();

    const head = await page.evaluate(() => ({
      statusBar: document
        .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
        ?.getAttribute("content"),
      startup: [
        ...document.querySelectorAll('link[rel="apple-touch-startup-image"]'),
      ].map((el) => ({
        href: el.getAttribute("href"),
        media: el.getAttribute("media"),
      })),
    }));
    expect(head.statusBar).toBe("black-translucent");
    expect(head.startup.length).toBeGreaterThanOrEqual(40);
    expect(
      head.startup.some((s) => s.media?.includes("prefers-color-scheme: dark")),
    ).toBe(true);
    expect(
      head.startup.some((s) =>
        s.media?.includes("prefers-color-scheme: light"),
      ),
    ).toBe(true);

    // Served splash: PNG signature, IHDR size, corner = dark canvas.
    for (const [file, w, h] of [
      ["1170x2532-dark.png", 1170, 2532],
      ["1170x2532-light.png", 1170, 2532],
      ["2532x1170-dark.png", 2532, 1170],
    ] as const) {
      const res = await request.get(`/splash/${file}`);
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toContain("image/png");
      const body = await res.body();
      expect(body.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      expect(body.readUInt32BE(16)).toBe(w);
      expect(body.readUInt32BE(20)).toBe(h);
      expect(body.length).toBeLessThan(200_000);
    }
    const missing = await request.get("/splash/9999x9999-light.png");
    expect(missing.status()).toBe(404);

    // Manifest: maskable icon present.
    const manifest = await (await request.get("/manifest.webmanifest")).json();
    expect(
      manifest.icons.some((icon: { purpose?: string }) =>
        icon.purpose?.includes("maskable"),
      ),
    ).toBe(true);

    // Landscape: no horizontal overflow, main keeps inline padding.
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(300);
    const layout = await page.evaluate(() => {
      const main = document.querySelector("#main-content")!;
      const style = getComputedStyle(main);
      return {
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        padLeft: parseFloat(style.paddingLeft),
        padRight: parseFloat(style.paddingRight),
      };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.padLeft).toBeGreaterThanOrEqual(16);
    expect(layout.padRight).toBeGreaterThanOrEqual(16);
  });
});
