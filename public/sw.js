/*
 * Cache version: bump CACHE_VERSION to drop every previous ayesha-* cache.
 *
 * ayesha-static-<version> (STATIC_CACHE)
 *   /_next/static/*  cache-first. Hashed JS, CSS, and Next fonts are immutable.
 *   /icons/*, /manifest.webmanifest, and other font files
 *                    stale-while-revalidate.
 *   Only response.ok is stored. The cache is trimmed to about 150 entries.
 *
 * ayesha-pages-<version> (PAGES_CACHE)
 *   Document navigations, network-first. An OK response that was not
 *   redirected is stored under its URL.
 *   Request failed (no network): the saved copy of the SAME URL, else the
 *   offline page. Never a different page.
 *   No answer after NAV_TIMEOUT_MS (server slow, network works): the
 *   "server is slow" page. The request keeps running and is still saved.
 *   Nothing is retried, so a slow page is never rendered twice.
 *   Redirects, 401/403/500, and /login are never stored.
 *
 * On a new version, old caches are deleted and every open app window is
 * reloaded once, so nobody keeps running an old page after a deploy.
 *
 * Not intercepted: /api/*, /logout, RSC fetches, non-GET, and cross-origin requests.
 * Customer data stays in IndexedDB, not in these caches.
 */
const CACHE_VERSION = "d1794833482335";
const STATIC_CACHE = `ayesha-static-${CACHE_VERSION}`;
const PAGES_CACHE = `ayesha-pages-${CACHE_VERSION}`;
const STATIC_CACHE_LIMIT = 150;
const NAV_TIMEOUT_MS = 20000;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keep = new Set([STATIC_CACHE, PAGES_CACHE]);
      const keys = await caches.keys();
      const stale = keys.filter(
        (key) => key.startsWith("ayesha-") && !keep.has(key)
      );
      await Promise.all(stale.map((key) => caches.delete(key)));
      await self.clients.claim();

      // Upgrade (not first install): reload open windows so they leave the old
      // page, whose scripts and server actions no longer exist after a deploy.
      if (stale.length > 0) {
        const windows = await self.clients.matchAll({ type: "window" });
        await Promise.all(
          windows.map((client) =>
            client.navigate(client.url).catch(() => undefined)
          )
        );
      }
    })()
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data.type !== "string") return;

  if (data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }

  if (data.type === "CLEAR_PAGES") {
    event.waitUntil(
      caches.delete(PAGES_CACHE).then(() => {
        const port = event.ports && event.ports[0];
        if (port) port.postMessage({ type: "PAGES_CLEARED" });
        else if (event.source) event.source.postMessage({ type: "PAGES_CLEARED" });
      })
    );
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname === "/logout") return;
  if (isRscRequest(request, url)) return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (isRevalidatedAsset(url)) {
    event.respondWith(staleWhileRevalidate(event, request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(navigate(event, request));
  }
});

function isRscRequest(request, url) {
  return (
    url.searchParams.has("_rsc") ||
    request.headers.has("RSC") ||
    request.headers.has("Next-Router-State-Tree")
  );
}

function isRevalidatedAsset(url) {
  return (
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(?:woff2?|ttf|otf|eot)$/i.test(url.pathname)
  );
}

async function cacheFirst(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      await trimCache(cache, STATIC_CACHE_LIMIT);
    }
    return response;
  } catch {
    return new Response("", { status: 504 });
  }
}

async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then(async (response) => {
      if (response.ok) {
        await cache.put(request, response.clone());
        await trimCache(cache, STATIC_CACHE_LIMIT);
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(refresh);
    return cached;
  }
  const response = await refresh;
  if (response) return response;
  return new Response("", { status: 504 });
}

async function trimCache(cache, limit) {
  const keys = await cache.keys();
  if (keys.length <= limit) return;
  await Promise.all(keys.slice(0, keys.length - limit).map((key) => cache.delete(key)));
}

async function navigate(event, request) {
  const network = fetch(request).then((response) =>
    settleNavigation(request, response)
  );
  // Let a slow response finish and be saved even after the slow page is shown.
  event.waitUntil(network.catch(() => undefined));

  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), NAV_TIMEOUT_MS);
  });

  try {
    const response = await Promise.race([network, timeout]);
    return response || slowPage();
  } catch {
    // The request itself failed: there is no network.
    const cache = await caches.open(PAGES_CACHE);
    const saved = await cache.match(request);
    return saved || offlinePage();
  } finally {
    clearTimeout(timer);
  }
}

async function settleNavigation(request, response) {
  const path = new URL(request.url).pathname;
  const canStore =
    response.ok &&
    !response.redirected &&
    path !== "/login" &&
    response.status !== 401 &&
    response.status !== 403 &&
    response.status !== 500;
  if (!canStore) return response;

  try {
    const cache = await caches.open(PAGES_CACHE);
    await cache.put(request, response.clone());
  } catch {
    // Storage full or unavailable: still show the page; it is just not saved.
  }
  return response;
}

function messagePage(title, text, status) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Ayesha Textile</title><body style="font-family:system-ui,sans-serif;padding:2rem;max-width:36rem"><h1>${title}</h1><p>${text}</p><p><button type="button" onclick="location.reload()" style="font:inherit;padding:0.5rem 0.9rem">Try again</button></p></body></html>`,
    {
      status,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

function offlinePage() {
  return messagePage(
    "You are offline",
    "This page has not been saved on this device yet. Connect to the internet and try again.",
    503
  );
}

function slowPage() {
  return messagePage(
    "The server is slow",
    "Your internet works, but the server or Google Drive is taking too long to answer. Please try again in a moment.",
    504
  );
}
