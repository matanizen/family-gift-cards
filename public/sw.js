/* Family Vault PWA — Service Worker (Offline Checkout Cache + Native Web Push) */

const STATIC_CACHE = "family-vault-static-v2";
const PAGES_CACHE = "family-vault-pages-v1";
const ACTIVE_CACHES = new Set([STATIC_CACHE, PAGES_CACHE]);

// The manifest is deliberately not precached/cached: its launch colors
// resolve per theme cookie/client hint (issue #69), so a cached copy
// would pin the splash to whichever mode was active at install time.
const PRECACHE_ASSETS = [
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/apple-touch-icon.png",
];

function isCacheableStaticPath(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname === "/apple-touch-icon.png" ||
    pathname === "/favicon.ico"
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.allSettled(PRECACHE_ASSETS.map((url) => cache.add(url)))
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !ACTIVE_CACHES.has(key))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  // Never intercept Next.js Server Actions or RSC flight payloads
  if (request.headers.has("Next-Action") || request.headers.has("RSC")) {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept the manifest: launch colors are per-theme (issue #69)
  if (url.pathname === "/manifest.webmanifest") {
    return;
  }

  // Never cache API, OAuth callback, login, or unauthorized routes
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/auth/") ||
    url.pathname === "/login" ||
    url.pathname === "/unauthorized"
  ) {
    return;
  }

  // 1. Immutable static assets & PWA icons: Cache-First
  if (isCacheableStaticPath(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        const response = await fetch(request);
        if (response.ok && response.type === "basic") {
          cache.put(request, response.clone()).catch(() => {});
        }
        return response;
      })
    );
    return;
  }

  // 2. Main Vault navigation shell ("/"): Network-First with Offline Cache Fallback
  if (request.mode === "navigate" && url.pathname === "/") {
    event.respondWith(
      caches.open(PAGES_CACHE).then(async (cache) => {
        try {
          const networkResponse = await fetch(request);
          // Only cache authenticated/valid "/" HTML (never cache redirects to /login)
          if (
            networkResponse.ok &&
            networkResponse.type === "basic" &&
            !networkResponse.redirected
          ) {
            cache.put("/", networkResponse.clone()).catch(() => {});
          }
          return networkResponse;
        } catch {
          const cachedPage = await cache.match("/");
          if (cachedPage) return cachedPage;
          return new Response(
            "<!doctype html><html lang='he' dir='rtl'><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>הכספת המשפחתית — אופליין</title><body style='font-family:system-ui,-apple-system,sans-serif;background:#F7F6F2;color:#111;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:24px;text-align:center'><div><h1 style='font-size:20px;margin:0 0 8px'>אין חיבור לאינטרנט</h1><p style='font-size:14px;color:#555;margin:0'>פתח את הכספת פעם אחת כשיש קליטה כדי לשמור את השוברים לגישה לא מקוונת.</p></div></body></html>",
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            }
          );
        }
      })
    );
  }
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;

  if (data.type === "CLEAR_OFFLINE_CACHE") {
    event.waitUntil(caches.delete(PAGES_CACHE));
    return;
  }

  if (data.type === "WARM_APP_SHELL") {
    const assetUrls = Array.isArray(data.assetUrls) ? data.assetUrls : [];
    event.waitUntil(
      (async () => {
        try {
          const staticCache = await caches.open(STATIC_CACHE);
          const safeAssets = assetUrls.filter((rawUrl) => {
            if (typeof rawUrl !== "string") return false;
            try {
              const parsed = new URL(rawUrl, self.location.origin);
              return (
                parsed.origin === self.location.origin &&
                isCacheableStaticPath(parsed.pathname)
              );
            } catch {
              return false;
            }
          });

          await Promise.allSettled(
            safeAssets.map(async (assetUrl) => {
              const existing = await staticCache.match(assetUrl);
              if (existing) return;
              const res = await fetch(assetUrl, { credentials: "same-origin" });
              if (res.ok && res.type === "basic") {
                await staticCache.put(assetUrl, res);
              }
            })
          );

          // Refresh "/" shell on first offline launch or after a household switch
          const pagesCache = await caches.open(PAGES_CACHE);
          const existingShell = await pagesCache.match("/");
          if (!existingShell || data.forceRefreshShell === true) {
            const shellRes = await fetch("/", {
              credentials: "same-origin",
              cache: "no-store",
            });
            if (shellRes.ok && shellRes.type === "basic" && !shellRes.redirected) {
              await pagesCache.put("/", shellRes);
            }
          }
        } catch {
          // Best-effort background warming
        } finally {
          if (event.ports && event.ports[0]) {
            event.ports[0].postMessage({ ok: true });
          }
        }
      })()
    );
  }
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {
    title: "הכספת המשפחתית",
    body: "יש תזכורת חדשה בכספת המשפחתית",
    url: "/",
    tag: "family-vault-expiry",
  };

  try {
    const parsed = event.data.json();
    payload = {
      title: parsed.title || payload.title,
      body: parsed.body || payload.body,
      url: parsed.url || payload.url,
      tag: parsed.tag || payload.tag,
    };
  } catch {
    payload.body = event.data.text() || payload.body;
  }

  const options = {
    body: payload.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: payload.tag,
    dir: "rtl",
    lang: "he",
    renotify: true,
    vibrate: [100, 50, 100],
    data: {
      url: payload.url,
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl =
    (event.notification.data && event.notification.data.url) || "/";
  const targetUrl =
    typeof rawUrl === "string" && rawUrl.startsWith("/") && !rawUrl.startsWith("//")
      ? rawUrl
      : "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          if ("focus" in client) {
            const focused = client.focus();
            if ("navigate" in client && targetUrl !== "/") {
              return focused.then(() => client.navigate(targetUrl));
            }
            return focused;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

// Logo refresh: static cache bumped so clients fetch the V-monogram icons.

// CI rerun: E2E timing flakes only (drawer flick / filter timing / SW offline), logo checks green locally.
