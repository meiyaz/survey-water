// LandWell service worker: offline app shell, cached map tiles, last-known land lookups.
const VERSION = 'v1.20.0';
const SHELL = `lw-shell-${VERSION}`;
const TILES = 'lw-tiles-v1';
const API = 'lw-api-v1';
const GW = 'lw-gw-v1'; // government well squares: kept across app updates
const MAX_TILES = 4000;

const SHELL_FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/ui.js', 'js/map.js', 'js/geo.js', 'js/gps.js', 'js/db.js', 'js/sources.js',
  'js/land.js', 'js/sketch.js', 'js/bore.js', 'js/io.js', 'js/districts.js', 'js/groundwater.js', 'js/pumptest.js', 'js/flowmap.js', 'js/pumpcalc.js',
  'js/tools.js', 'js/bestspot.js', 'js/drilllog.js', 'js/drillcost.js', 'js/weather.js', 'js/watertoday.js', 'js/lowwater.js', 'js/cropplan.js', 'js/sizing.js',
  'js/clues.js', 'js/gwmap.js', 'js/plot.js', 'js/geology.js', 'js/cracks.js', 'js/compare.js', 'js/harvest.js', 'js/walk.js', 'js/i18n.js', 'js/ta.js', 'js/states.js', 'js/report.js', 'js/locator.js', 'js/fullreport.js', 'js/pdf.js', 'js/qr.js', 'data/gw/index.json', 'data/bh/index.json',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
];

self.addEventListener('install', e => {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages allows 10 min), so an update never installs stale files.
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { mode: u.startsWith('http') ? 'cors' : 'same-origin', cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('lw-shell-') && k !== SHELL).map(k => caches.delete(k)));
    // Landform answers used to include the whole outline (about 17 MB each): drop any saved ones
    const api = await caches.open(API);
    await Promise.all((await api.keys()).filter(r => /geomorphology/.test(r.url) && !/propertyName/i.test(r.url)).map(r => api.delete(r)));
    await self.clients.claim();
  })());
});

const isTile = u =>
  /arcgisonline\.com\/ArcGIS\/rest\/services\/.+\/tile\//.test(u.href) ||
  /tile\.openstreetmap\.org/.test(u.host) ||
  /elevation-tiles-prod\/terrarium\//.test(u.pathname) ||
  (/(tngis\.tn\.gov\.in|nrsc\.gov\.in)$/.test(u.host) && /request=getmap/i.test(u.search));
const isApi = u => (/^(tngis\.tn\.gov\.in|bhuvan-vec2\.nrsc\.gov\.in)$/.test(u.host) && /request=(getfeatureinfo|getfeature)/i.test(u.search)) || u.host === 'macrostrat.org';
const isWellSquare = u => u.origin === location.origin && /\/data\/(gw|bh)\/-?\d+_-?\d+\.json$/.test(u.pathname);

let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try {
    const c = await caches.open(TILES);
    const keys = await c.keys();
    if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES).map(k => c.delete(k)));
  } finally { trimming = false; }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // App navigation: network first, fall back to cached shell (offline)
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => {
      const copy = r.clone(); caches.open(SHELL).then(c => c.put('index.html', copy));
      return r;
    }).catch(() => caches.match('index.html')));
    return;
  }

  // Map tiles: cache first. Opaque (no-CORS) responses are not stored – they waste storage quota.
  if (isTile(url)) {
    e.respondWith((async () => {
      const c = await caches.open(TILES);
      const hit = await c.match(req);
      if (hit) return hit;
      try {
        const r = await fetch(req);
        if (r.ok && r.type !== 'opaque') { c.put(req, r.clone()); trimTiles(); }
        return r;
      } catch {
        return new Response('', { status: 504 });
      }
    })());
    return;
  }

  // Government well squares: their address carries the build date, so a kept copy is right until the data is rebuilt
  if (isWellSquare(url)) {
    e.respondWith((async () => {
      const c = await caches.open(GW);
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) {
        await Promise.all((await c.keys()).filter(k => new URL(k.url).pathname === url.pathname).map(k => c.delete(k))); // the older build
        c.put(req, r.clone());
      }
      return r;
    })());
    return;
  }

  // Land-record lookups: network first, cached answer when offline.
  // Retry copies carry _r=n (see getJSON in js/sources.js); cache them under the plain address.
  if (isApi(url)) {
    e.respondWith((async () => {
      const c = await caches.open(API);
      const key = url.searchParams.has('_r') ? req.url.replace(/&_r=\d+$/, '') : req.url;
      try {
        const r = await fetch(req);
        if (r.ok) c.put(key, r.clone());
        return r;
      } catch {
        const hit = await c.match(key);
        if (hit) return hit;
        throw new Error('offline');
      }
    })());
    return;
  }

  // App files & libraries: stale-while-revalidate
  if (url.origin === location.origin || url.host === 'unpkg.com') {
    e.respondWith((async () => {
      const c = await caches.open(SHELL);
      const hit = await c.match(req, { ignoreSearch: url.origin === location.origin });
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || new Response('Offline', { status: 503 });
    })());
  }
});
