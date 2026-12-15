/* sw.js — Mercatino Borgo Cavour — v20 (riscritto) */
/* Regola d'oro: in cache SOLO la shell statica. Mai Firebase, mai gstatic, mai API. */
/* Il vecchio SW corrotto viene sostituito: basta sovrascrivere questo file e ricaricare. */

const CACHE = 'mercatino-v20';

const APP_SHELL = [
  './',
  './index.html',
  './espositore.html',
  './trova-banco.html',
  './firebase-config.js',
  './manifest-org.json',
  './manifest-esp.json',
  './icon-192.png',
  './icon-512.png',
];

/* --- Install: precache shell, non bloccare se un file manca --- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch((err) => console.warn('[SW] precache parziale:', err))
      .then(() => self.skipWaiting())
  );
});

/* --- Activate: cancella TUTTE le cache vecchie (incluso il SW corrotto) --- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* --- Messaggio dalla pagina: attiva subito il nuovo SW --- */
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

function isNetworkOnly(url) {
  // Firebase RTDB + Auth + SDK: mai in cache, sempre rete.
  // Se li metti in cache, l'app mostra dati vecchi o si rompe.
  return (
    url.hostname.includes('firebasedatabase.app') ||
    url.hostname.includes('firebaseapp.com') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('gstatic.com') ||
    url.hostname.includes('firebaseio.com') ||
    url.pathname.startsWith('/__/') // Firebase Hosting reserved
  );
}

function isAppShellRequest(request, url) {
  // Navigazioni: index / espositore / root, anche con ?code=... (link QR)
  if (request.mode === 'navigate') return true;
  // Asset statici della shell, stessa origine
  return url.origin === self.location.origin && (
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.json') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.jpg') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.css')
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // 1) Firebase / CDN: solo rete, nessun fallback in cache
  if (isNetworkOnly(url)) {
    event.respondWith(fetch(request));
    return;
  }

  // 2) Navigazioni: network-first, fallback alla shell in cache.
  //    Così l'organizzatore vede SEMPRE l'ultima versione quando c'è rete,
  //    e l'app si apre comunque offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          // Salva una copia pulita della shell (senza query ?code=...)
          // così il link QR offline continua a funzionare.
          const clean = new URL(request.url);
          clean.search = '';
          if (res.ok && clean.origin === self.location.origin) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(clean.pathname + clean.hash, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(request, { ignoreSearch: true })
          .then((hit) => hit || caches.match('./espositore.html'))
          .then((hit) => hit || caches.match('./index.html')))
    );
    return;
  }

  // 3) Asset shell stessa origine: stale-while-revalidate (veloce + aggiornato)
  if (isAppShellRequest(request, url)) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
        const network = fetch(request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
          }
          return res;
        }).catch(() => cached);
        return cached || network;
      })
    );
    return;
  }

  // 4) Tutto il resto (cross-origin non-Firebase): solo rete, senza cache
  event.respondWith(fetch(request));
});
