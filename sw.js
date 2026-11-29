/* Offline support. Network-first so a new deploy is always picked up (and the
 * in-app update notifier keeps working); the cache is only a fallback. */
const BASE = self.registration.scope;
const PREFIX = 'backerfee:' + new URL(BASE).pathname + ':';
const CACHE = PREFIX + 'v3.3.0';
const SHELL = [
  './', './index.html', './style.css', './script.js', './calculator-utils.js',
  './productivity-utils.js', './workflow-utils.js', './intelligence-utils.js', './ui-enhancements.js', './value-hints.js', './update-notifier.js', './pwa.js',
  './fonts/fonts.css', './fonts/poppins-400.woff', './fonts/poppins-500.woff',
  './fonts/poppins-600.woff', './fonts/poppins-700.woff',
  './mascots/afro-directions.webp', './mascots/afro-reactions.webp',
  './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png'
].map((path) => new URL(path, BASE).href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(BASE)) return;
  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response.ok && response.type === 'basic') {
          const copy = response.clone();
          try { await (await caches.open(CACHE)).put(request, copy); } catch { /* Cache quota must not block online use. */ }
        }
        return response;
      })
      .catch(() => caches.open(CACHE).then(async (cache) => (await cache.match(request, { ignoreSearch: true })) || (request.mode === 'navigate' ? (await cache.match(new URL('./index.html', BASE).href)) || Response.error() : Response.error())))
  );
});
