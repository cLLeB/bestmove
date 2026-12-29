// Keeps the page working without a connection, and receives pictures shared to it.
const V = 'bestmove-__VERSION__';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(__FILES__)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('bestmove-') && n !== V).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/share')) {
    e.respondWith((async () => {
      const f = (await e.request.formData()).get('picture');
      if (f) await (await caches.open('shared')).put('picture', new Response(f));
      return Response.redirect('./?shared', 303);
    })());
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then(async (c) => (await c.match(e.request, { ignoreSearch: true })) || fetch(e.request)));
});
