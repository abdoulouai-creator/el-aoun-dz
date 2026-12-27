/**
 * sw.js — Service Worker لتطبيق «العون الذكي» (Offline-First)
 * استراتيجية Cache-First لجميع ملفات التطبيق وقاعدة البيانات data/laws.json
 * لضمان العمل الفوري 100% بدون إنترنت بعد أول زيارة.
 */

const CACHE_NAME = 'el-aoun-dz-v1.0.0';

const APP_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './data/laws.json',
  './js/db.js',
  './js/classifier.js',
  './js/camera.js',
  './js/app.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((oldKey) => caches.delete(oldKey))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // لا نخزن طلبات الذكاء البصري الخارجية (Puter.js أو نقاط النهاية الأونلاين) في الكاش المحلي
  if (url.origin !== self.location.origin) {
    return;
  }

  // استراتيجية Cache-First مع تجاهل Query Strings (مثل ?fbclid= أو ?utm_)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
            const cleanUrl = url.origin + url.pathname;
            const clone = networkRes.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(cleanUrl, clone)).catch(() => {})
            );
          }
          return networkRes;
        })
        .catch(() => {
          if (req.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
    })
  );
});
