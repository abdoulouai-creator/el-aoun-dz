/**
 * sw.js — Service Worker لتطبيق «العون الذكي» v2 (Offline-First)
 * استراتيجية Cache-First لجميع الملفات وجميع ملفات القوانين data/*.json
 * مع مسح الكاش القديم تلقائياً في حدث activate.
 */

const CACHE_NAME = 'el-aoun-v2';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.json',
  './css/styles.css',
  './data/law_09_03.json',
  './data/law_04_02.json',
  './data/law_04_08.json',
  './data/law_21_15.json',
  './data/law_18_05.json',
  './data/sectors.json',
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
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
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

  // لا نخزن طلبات التحليل البصري الخارجية في الكاش المحلي
  if (url.origin !== self.location.origin) {
    return;
  }

  // استراتيجية Cache-First لضمان العمل الكامل في وضع الطيران دون شاشة فارغة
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
