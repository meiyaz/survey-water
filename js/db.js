// Tiny IndexedDB wrapper. All data stays on the device.
const DB_NAME = 'landwell';
const VERSION = 1;
let dbp;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('wells')) db.createObjectStore('wells', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('readings')) db.createObjectStore('readings', { keyPath: 'id' }).createIndex('wellId', 'wellId');
      if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' }).createIndex('wellId', 'wellId');
      if (!db.objectStoreNames.contains('parcels')) db.createObjectStore('parcels', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then(r => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export const db = {
  all: store => tx(store, 'readonly', s => wrap(s.getAll())),
  get: (store, key) => tx(store, 'readonly', s => wrap(s.get(key))),
  put: (store, val, key) => tx(store, 'readwrite', s => wrap(key === undefined ? s.put(val) : s.put(val, key))),
  del: (store, key) => tx(store, 'readwrite', s => wrap(s.delete(key))),
  clear: store => tx(store, 'readwrite', s => wrap(s.clear())),
  byIndex: (store, index, key) => tx(store, 'readonly', s => wrap(s.index(index).getAll(key))),
  async delWhere(store, index, key) {
    const rows = await this.byIndex(store, index, key);
    await tx(store, 'readwrite', s => Promise.all(rows.map(r => wrap(s.delete(r.id)))));
  },
};

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- Settings ---------- */
const DEFAULTS = { depthUnit: 'ft', gpsSeconds: 45, spacingM: 50, basemap: 'sat', overlays: {}, profileM: 0, profileScale: 'true' };
let settingsCache = null;
export async function getSettings() {
  if (!settingsCache) settingsCache = { ...DEFAULTS, ...((await db.get('kv', 'settings')) || {}) };
  return settingsCache;
}
export async function saveSettings(patch) {
  settingsCache = { ...(await getSettings()), ...patch };
  await db.put('kv', settingsCache, 'settings');
  return settingsCache;
}
