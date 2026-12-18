'use strict';

const prefix = 'mobile-tm:' + self.registration.scope + ':';
const cacheName = prefix + '38';
const files = [
  './', './index.html', './styles.css', './app.js', './manifest.webmanifest',
  './data.js', './appearance.js',
  './repeat.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(files.map(url=>new Request(url,{cache:'reload'})))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  url.search = '';
  if (event.request.method !== 'GET' || !files.includes(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const hit=await cache.match(url.href);
    if (hit) return hit;
    try {
      const worker=await fetch(self.location.href,{cache:'no-store'});
      const version=(await worker.text()).match(/cacheName = prefix \+ '(\d+)'/);
      if (worker.ok && version && prefix+version[1]===cacheName) {
        await cache.add(new Request(url.href,{cache:'reload'}));
        const restored=await cache.match(url.href);
        if (restored) return restored;
      }
    } catch { }
    return new Response('Ресурс недоступен. Подключитесь к сети и обновите приложение.',{
      status:503,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}
    });
  })());
});
