// Night Games service worker. One job: when a page cannot be loaded (no internet,
// or the game server is down), show /offline.html instead of the browser's error
// page. It does not cache the app, API calls or the game socket, so players always
// get the live version when the server is reachable.
const CACHE = 'night-games-offline-v1';
const OFFLINE_URL = '/offline.html';
// Give up on a page that does not start loading in this long (a hung server).
const NAVIGATION_TIMEOUT_MS = 15000;
// Refresh the stored offline page at most this often (it may change with a deploy).
const REFRESH_EVERY_MS = 60 * 60 * 1000;
let refreshedAt = 0;

/** Gateways (Cloudflare, nginx) answer these when the app server behind them is down. */
const isServerDown = (status) => status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);

const storeOfflinePage = async () => {
  const cache = await caches.open(CACHE);
  await cache.add(new Request(OFFLINE_URL, { cache: 'reload' }));
  refreshedAt = Date.now();
};

self.addEventListener('install', (event) => {
  event.waitUntil(storeOfflinePage().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((name) => name.startsWith('night-games-') && name !== CACHE).map((name) => caches.delete(name)));
      if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
      await self.clients.claim();
    })(),
  );
});

const offlinePage = async () =>
  (await caches.match(OFFLINE_URL, { cacheName: CACHE })) ||
  new Response(
    '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Night Games</title>' +
      '<body style="background:#030712;color:#e5e7eb;font-family:system-ui;display:grid;place-items:center;min-height:100vh;margin:0">' +
      '<p>Night Games can\'t be reached right now. <a style="color:#fbbf24" href="">Try again</a></p>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname === OFFLINE_URL) return;

  event.respondWith(
    (async () => {
      let timer;
      try {
        const response = await Promise.race([
          Promise.resolve(event.preloadResponse).then((preloaded) => preloaded || fetch(request)),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('timed out')), NAVIGATION_TIMEOUT_MS);
          }),
        ]);
        if (isServerDown(response.status)) return offlinePage();
        // The server answered: keep the stored offline page up to date now and then.
        if (response.ok && Date.now() - refreshedAt > REFRESH_EVERY_MS) event.waitUntil(storeOfflinePage().catch(() => {}));
        return response;
      } catch {
        return offlinePage();
      } finally {
        clearTimeout(timer);
      }
    })(),
  );
});
