const APP_VERSION = 'rc-f46ceb2c113f';
const ASSET_VERSION = 'sw-1';
const CACHE_PREFIX = 'relay-chat-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;

const PRECACHE_PATHS = [
  './index.html',
  './favicon.png',
  './style.css?v=sw-1',
  './lib/qr/qrcodegen.js?v=sw-1',
  './lib/qr/jsQR.js?v=sw-1',
  './app.js?v=sw-1',
  './room.mjs?v=sw-1',
  './files.mjs?v=sw-1',
  './pairing.mjs?v=sw-1',
  './src/crypto/auth.mjs?v=sw-1',
  './src/ui/constants.mjs',
  './src/ui/dom.mjs',
  './src/ui/files-ui.mjs',
  './src/ui/identity-ui.mjs',
  './src/ui/invites.mjs',
  './src/ui/lobby-pairing.mjs',
  './src/ui/messages.mjs',
  './src/ui/modal.mjs',
  './src/ui/protocol.mjs',
  './src/ui/room-ui.mjs',
  './src/ui/storage.mjs',
  './src/ui/sw-updates.mjs',
  './src/ui/template.mjs',
  './src/ui/toasts.mjs',
  './src/ui/transport.mjs',
  './src/ui/trusted-devices.mjs',
  './src/ui/verify-scanner.mjs',
  './src/ui/voice.mjs',
  './lib/cpace.bundle.mjs?v=sw-1',
  './lib/file-archive.mjs?v=sw-1',
  './lib/identity.bundle.mjs?v=sw-1',
  './lib/nostr-secp.mjs?v=sw-1',
  './lib/nostr.bundle.mjs?v=sw-1',
  './lib/pairing-progress.mjs?v=sw-1',
  './lib/password-session.mjs?v=sw-1',
  './lib/peer-lanes.mjs?v=sw-1',
  './lib/relay-fallback.mjs?v=sw-1',
  './lib/sealed-media-worker.mjs?v=sw-1',
  './lib/sealed-media.mjs?v=sw-1',
  './lib/sha256.mjs?v=sw-1',
  './lib/storage-worker.mjs?v=sw-1',
  './lib/transfer.mjs?v=sw-1'
];

((scope) => {
  if (typeof ServiceWorkerGlobalScope === 'undefined' || !(scope instanceof ServiceWorkerGlobalScope)) return;

  const baseUrl = new URL('./', scope.registration?.scope || scope.location.href);
  const indexUrl = new URL('./index.html', baseUrl);
  const swPath = new URL(scope.location.href).pathname;
  const precacheUrls = PRECACHE_PATHS.map(path => new URL(path, baseUrl).href);
  const precacheSet = new Set(precacheUrls);

  async function fetchFresh(url) {
    const response = await fetch(new Request(url, { cache: 'reload' }));
    if (!response.ok || response.type === 'opaque') {
      throw new Error(`Precache failed for ${url}: HTTP ${response.status}`);
    }
    if (!response.redirected) return response;
    const headers = new Headers(response.headers);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }

  async function precacheAll() {
    const cache = await caches.open(CACHE_NAME);
    const queue = [...precacheUrls];
    const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const url = queue.shift();
        const response = await fetchFresh(url);
        await cache.put(url, response);
      }
    });
    await Promise.all(workers);
  }

  async function serveNavigation(request) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(indexUrl.href);
    if (cached) return cached;
    return fetch(request);
  }

  async function servePrecachedAsset(request, assetUrl) {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(assetUrl);
    if (cached) return cached;
    return fetch(request);
  }

  scope.addEventListener('install', event => {
    event.waitUntil(precacheAll().catch(async error => {
      await caches.delete(CACHE_NAME).catch(() => {});
      throw error;
    }));
  });

  scope.addEventListener('activate', event => {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      );
      await scope.clients.claim();
    })());
  });

  scope.addEventListener('message', event => {
    const type = event.data?.type;
    if (type === 'SKIP_WAITING') {
      void scope.skipWaiting();
      return;
    }
    if (type === 'GET_VERSION') {
      const payload = { type: 'VERSION', version: APP_VERSION };
      if (event.ports?.[0]) event.ports[0].postMessage(payload);
      else event.source?.postMessage(payload);
    }
  });

  scope.addEventListener('fetch', event => {
    const { request } = event;
    if (request.method !== 'GET') return;
    if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;

    const url = new URL(request.url);
    url.hash = '';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (url.origin !== baseUrl.origin) return;
    if (url.pathname === swPath) return;

    if (request.mode === 'navigate') {
      if (url.pathname === baseUrl.pathname || url.pathname === indexUrl.pathname) {
        event.respondWith(serveNavigation(request));
      }
      return;
    }

    if (!precacheSet.has(url.href)) return;
    event.respondWith(servePrecachedAsset(request, url.href));
  });
})(self);
