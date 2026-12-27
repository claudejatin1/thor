// Keeps a copy of Thunderwake on the device, so that it can be installed and played without a connection.
//
// Online, the page comes from the network and the copy is refreshed. A new push shows up on the next launch, and
// there is no version number to change here. Offline, or when the connection hangs, the copy is used.
//
// All the sites on claudejatin1.github.io share one cache store. Only touch the cache named here.
const CACHE = 'thunderwake';
const FILES = ['./', 'manifest.webmanifest', 'icons/icon-192.png'];
const HOME = new URL('./', self.location).href;

self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { if (e.request.method === 'GET' && e.request.url.startsWith(HOME)) e.respondWith(load(e)); });

async function load(e) {
  const page = e.request.mode === 'navigate', key = e.request.url.split(/[?#]/)[0].replace(/\/index\.html$/, '/'); // one copy, whatever follows the address
  const cache = await caches.open(CACHE), own = await cache.match(key), copy = own || (page ? await cache.match(HOME) : undefined);
  try {
    // no-cache asks whether the file has changed; without it browsers reuse the old one for ten minutes
    const net = page ? fetch(e.request.url, { cache: 'no-cache', redirect: 'manual' }) : fetch(e.request);
    const res = await (copy ? Promise.race([net, new Promise((_, no) => setTimeout(no, 5000, new Error('slow')))]) : net);
    const tag = res.headers.get('etag');
    if (res.status === 200 && !(own && tag && own.headers.get('etag') === tag)) e.waitUntil(cache.put(key, res.clone()).catch(() => {}));
    return res.ok || res.type === 'opaqueredirect' || !copy ? res : copy;
  } catch (err) { if (copy) return copy; throw err; }
}
