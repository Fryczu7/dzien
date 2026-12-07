// Prosty cache powłoki apki; dane zawsze z sieci (Supabase).
const CACHE = 'dzien-v44';
const SHELL = ['./', './index.html', './lib.js', './spizarnia.js', './glos.js', './produkty-odzywcze.js', './push.js', './vendor/supabase.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-180.png',
  ...['sora-latin-400', 'sora-latin-ext-400', 'sora-latin-600', 'sora-latin-ext-600', 'chakra-petch-latin-700', 'chakra-petch-latin-ext-700', 'cinzel-latin-800', 'cinzel-latin-ext-800', 'jetbrains-mono-latin-500', 'jetbrains-mono-latin-ext-500', 'jetbrains-mono-latin-700', 'jetbrains-mono-latin-ext-700'].map(f => './fonts/' + f + '-normal.woff2')];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // network-first, żeby poprawki docierały od razu; cache tylko offline
  e.respondWith(
    fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('./index.html')))
  );
});
// Kliknięcie w powiadomienie – pokaż otwartą apkę (focus) albo ją otwórz. Alarm stopera (tag „praca”) prowadzi
// do karty Praca: otwarte okno dostaje {type:'praca'}, nowe otwiera się na …#praca. Przeglądarka nie pozwala apce
// samej wyskoczyć na wierzch – dopiero kliknięcie w powiadomienie ją pokazuje.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const praca = e.notification.tag === 'praca';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async cs => {
    const c = cs.find(x => x.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow(praca ? './#praca' : './');
    const f = await c.focus().catch(() => c);
    if (praca) (f || c).postMessage({ type: 'praca' });
  }));
});
// Powiadomienie z serwera (Web Push: koniec godziny pracy, koniec przerwy) – działa też przy zablokowanym telefonie.
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Statly', {
    body: d.body || '', tag: d.tag || 'praca', renotify: true, requireInteraction: true,
    icon: './icon-192.png', badge: './icon-192.png', data: { url: d.url || './' },
  }).then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    // Otwarta apka dostaje znać (np. żeby odświeżyć stoper zamknięty przez serwer).
    .then(cs => cs.forEach(c => c.postMessage({ type: 'push', title: d.title || '', body: d.body || '', at: Date.now() }))));
});
