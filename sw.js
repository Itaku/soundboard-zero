// Service worker — offline mode.
//
// Strategy: pre-cache the app shell on install, then serve every same-origin
// GET cache-first while revalidating in the background (stale-while-
// revalidate). The first online visit fills the cache; after that the board
// loads and runs with no connection. Anything else the page fetches (extra
// locales, optional scripts) is cached the same way as it is requested, so
// this file stays generic — it never names optional content.
//
// Keep VERSION in sync with APP_VERSION in app.js: a deploy changes this
// file's bytes, which is what makes the browser install the new worker and
// lets the page surface its "new version ready" toast.
const VERSION = '1.12.1';
const CACHE_NAME = 'sb-shell-v' + VERSION;

// Core shell. './' is the served index page, cached under the site root so
// offline navigations to the origin hit it.
const PRECACHE = [
  './',
  'app.js',
  'style.css',
  'tour.js',
  'config.js',
  'qr.js',
  'jszip.min.js',
  'logo.png',
  'localizations/index.js',
  'localizations/en-US.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Fetch each file individually ({cache:'no-cache'} revalidates against
    // the server instead of trusting the HTTP cache) and tolerate individual
    // failures — one missing file must not block offline support for the rest.
    await Promise.all(PRECACHE.map(async (path) => {
      try {
        const res = await fetch(path, { cache: 'no-cache' });
        if (res.status === 200 && !res.redirected) await cache.put(path, res);
      } catch (_e) {}
    }));
    // Take over without waiting for every tab to close.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;  // e.g. Companion — goes direct
  if (url.pathname.startsWith('/api/')) return;     // live endpoints, never cached

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    // ignoreSearch on navigations so cache-buster queries still hit the shell.
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });

    const refresh = (async () => {
      try {
        const res = await fetch(req);
        // Cache only plain same-origin successes — no partials, no redirects
        // (a stored redirect breaks later offline navigations).
        if (res && res.status === 200 && res.type === 'basic' && !res.redirected) {
          await cache.put(req, res.clone());
        }
        return res;
      } catch (_e) { return undefined; }
    })();

    if (cached) {
      event.waitUntil(refresh);  // keep the worker alive to finish revalidating
      return cached;
    }
    const net = await refresh;
    if (net) return net;
    // Offline navigation to a page we never cached: fall back to the shell.
    if (req.mode === 'navigate') {
      const shell = await cache.match('./');
      if (shell) return shell;
    }
    return Response.error();
  })());
});
