// Water clues, field by field: what public data can say about one field against the next. The country is cut into
// fixed squares of 0.04° (about 4.4 km). For each square four clues are put together, then scored 0–100:
//   1. Summer green   – how green the ground stays in March–May, from 10 m Sentinel-2 images of the last 3 summers.
//                       Land that stays green then is being fed by water from below or from nearby wells.
//   2. Crack lines    – fractures and faults mapped by ISRO (Bhuvan lineaments, 1:50,000).
//   3. Lie of the land – how low the ground is, and how much land drains toward it (SRTM, ~30 m).
//   4. Landform       – how deeply the rock is weathered (TNGIS geomorphology in Tamil Nadu; elsewhere the
//                       landform from Bhuvan's national map, 1:50,000, which does not give the weathering depth).
// How far to trust it: tested on 289 government open wells in hard rock. Where the land around was in the greenest
// third, the summer level was typically 6.0 m down, against 8.6 m in the driest third (rank correlation -0.32). It
// also explained a little of what the nearest wells could not (-0.15, p = 0.009). Ground shape and crack lines did
// not predict the water LEVEL in 5,070 wells, so levels are never adjusted by them; they count here only toward how
// much a bore may yield, at modest weight. This is a chance, never a promise of water.
import { demSampler, blur, fillHollows, route } from './flowmap.js';
import { TNGIS_WMS, BHUVAN2_WMS, LYR, wfs, landformAt, prospectFromLandform, inTN, osmWater } from './sources.js';
import { LINEAMENT, LANDFORM, statesFor } from './states.js';
import { makeLocal, pointInRing, distPointSeg, fmtDist } from './geo.js';
import { db } from './db.js';

export const TILE = 0.04;      // degrees
const GP = 440, CELL = 50, MARGIN = 1500; // greenness pixels per side (10 m); terrain cell and margin (m)
const PC = 'https://planetarycomputer.microsoft.com/api';
const CRACKS = 'https://bhuvan-vec2.nrsc.gov.in/bhuvan/wms';
const KEEP = 60 * 864e5, MAX_KEPT = 40;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const tileOf = (lat, lon) => [Math.floor(lon / TILE + 1e-9), Math.floor(lat / TILE + 1e-9)];
export const tileBox = (x, y) => ({ w: +(x * TILE).toFixed(4), s: +(y * TILE).toFixed(4), e: +((x + 1) * TILE).toFixed(4), n: +((y + 1) * TILE).toFixed(4) });

async function retry(fn, tries = 3, gap = 1200) {
  for (let i = 1; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries || !navigator.onLine) throw e; await new Promise(r => { setTimeout(r, gap * i); }); }
  }
}
/** Gives up waiting after `ms`. */
export const within = (ms, p) => Promise.race([p, new Promise((_, no) => { setTimeout(no, ms, new Error('too slow')); })]);
const timed = (ms = 25000) => (AbortSignal.timeout ? { signal: AbortSignal.timeout(ms) } : {});
async function pixels(url) {
  const r = await fetch(url, { mode: 'cors', ...timed(30000) });
  if (!r.ok) throw new Error(`Image server returned ${r.status}`);
  const bmp = await createImageBitmap(await r.blob()), c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}

/* ---------- 1. Summer green ---------- */
/** The last three finished summers (March to May). */
export function summers(now = new Date()) { const y = now.getFullYear() - (now.getMonth() < 5 ? 1 : 0); return [y - 2, y - 1, y]; }

async function clearImages(b, year) {
  const r = await fetch(`${PC}/stac/v1/search`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, ...timed(),
    body: JSON.stringify({ collections: ['sentinel-2-l2a'], bbox: [b.w, b.s, b.e, b.n], datetime: `${year}-03-01T00:00:00Z/${year}-05-25T23:59:59Z`, query: { 'eo:cloud_cover': { lt: 35 } },
      sortby: [{ field: 'eo:cloud_cover', direction: 'asc' }], limit: 12, fields: { include: ['id', 'geometry', 'properties.datetime', 'properties.eo:cloud_cover'], exclude: ['assets', 'links'] } }),
  });
  if (!r.ok) throw new Error(`Satellite catalogue returned ${r.status}`);
  const out = [];
  for (const f of (await r.json()).features || []) {
    const ring = f.geometry?.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry?.coordinates?.[0]?.[0], t = Date.parse(f.properties.datetime);
    const whole = ring && [[b.w, b.s], [b.e, b.s], [b.e, b.n], [b.w, b.n]].every(p => pointInRing(p, ring));
    if (whole && out.every(o => Math.abs(o.t - t) > 10 * 864e5)) out.push({ id: f.id, t });
    if (out.length === 2) break;
  }
  return out;
}

const NDVI = encodeURIComponent('(B08-B04)/(B08+B04-2000)'); // 2000 = twice the offset in images since 2022
/** {med: greenness of each pixel, the middle of the images; n; years}. Greenness is stored 0–255 for NDVI -0.2 to 0.9. */
async function summerGreen(b) {
  const picks = (await Promise.all(summers().map(y => retry(() => clearImages(b, y)).catch(() => [])))).flat();
  if (!picks.length) throw new Error('No clear summer image');
  const imgs = (await Promise.all(picks.map(p => retry(() => pixels(`${PC}/data/v1/item/bbox/${b.w},${b.s},${b.e},${b.n}/${GP}x${GP}.webp?collection=sentinel-2-l2a&item=${p.id}&assets=B08&assets=B04&expression=${NDVI}&asset_as_band=true&rescale=-0.2,0.9`), 2).catch(() => null)))).map((d, i) => d && { d, t: picks[i].t }).filter(Boolean);
  if (!imgs.length) throw new Error('Satellite images not available');
  const med = new Uint8Array(GP * GP), v = [];
  for (let i = 0; i < med.length; i++) {
    for (let k = 0; k < imgs.length; k++) v[k] = imgs[k].d[i * 4];
    v.length = imgs.length; v.sort((p, q) => p - q);
    med[i] = v.length % 2 ? v[v.length >> 1] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  }
  return { med, n: imgs.length, years: [...new Set(imgs.map(x => new Date(x.t).getFullYear()))] };
}
const ndviOf = v => (v / 255) * 1.1 - 0.2;

/* ---------- 2. Crack lines ---------- */
// Only lines that can carry water count; ridge and shoreline lines do not. A dyke is a wall of rock that holds water back.
const KINDS = [[/fault|shear/i, 'fault', 1], [/joint|fracture/i, 'crack', 1], [/drainage/i, 'stream crack', 0.6], [/dyke/i, 'dyke', 0]];
async function crackLines(b) {
  const layers = statesFor(LINEAMENT, b.w - 0.02, b.s - 0.02, b.e + 0.02, b.n + 0.02).map(k => `lineament:${k}_LN50K_0506`).join(',');
  if (!layers) return []; // outside India: no crack-line map
  const p = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetFeatureInfo', LAYERS: layers, QUERY_LAYERS: layers, STYLES: '', SRS: 'EPSG:4326',
    // The server lets a query reach only so many pixels from the point asked, so a tiny 21-pixel picture is used:
    // then that reach covers the square and the land around it (a 101-pixel one missed about 5 lines in 6)
    BBOX: [b.w - 0.02, b.s - 0.02, b.e + 0.02, b.n + 0.02].map(v => v.toFixed(4)).join(','), WIDTH: 21, HEIGHT: 21, X: 10, Y: 10, BUFFER: 72, FEATURE_COUNT: 1000, INFO_FORMAT: 'application/json',
  });
  const near = c => c[0] > b.w - 0.02 && c[0] < b.e + 0.02 && c[1] > b.s - 0.02 && c[1] < b.n + 0.02;
  const j = await retry(async () => { const r = await fetch(`${CRACKS}?${p}`, timed(20000)); if (!r.ok) throw new Error(`Crack map returned ${r.status}`); return r.json(); }); // an overloaded server answers in HTML: try again
  return (j.features || []).flatMap(f => {
    const k = KINDS.find(([re]) => re.test(f.properties?.Des || ''));
    return k && f.geometry ? (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]).filter(line => line.some(near)).map(line => ({ kind: k[1], w: k[2], line })) : [];
  });
}

/**
 * Crack lines in and around a box, as [{kind, w, line}], from the squares it touches. Kept on the phone: a square
 * already read for the map score is used as it is.
 */
export async function cracksIn(s, w, n, e) {
  const [x0, y0] = tileOf(s, w), [x1, y1] = tileOf(n, e), jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push((async () => {
    const own = `cracks:${x}_${y}`, clue = await db.get('kv', `clue:${x}_${y}`).catch(() => null), ok = r => r && Date.now() - r.t < KEEP && r.lines;
    if (clue?.lv === 3 && ok(clue)) return clue.lines;
    const old = await db.get('kv', own).catch(() => null);
    if (ok(old)) return old.lines;
    const lines = await crackLines(tileBox(x, y));
    remember(own, { t: Date.now(), lines }).catch(() => {});
    return lines;
  })());
  const seen = new Set(); // each square is read with some land around it, so neighbours give the same line twice
  return (await Promise.all(jobs)).flat().filter(l => { const k = JSON.stringify([l.line[0], l.line[l.line.length - 1], l.line.length]); return !seen.has(k) && seen.add(k); });
}

/* ---------- 3. Lie of the land ---------- */
async function terrain(b) {
  const lat = (b.s + b.n) / 2, lon = (b.w + b.e) / 2, loc = makeLocal(lat, lon), [hx, hy] = loc.fwd(b.e, b.n);
  const half = Math.ceil((Math.max(hx, hy) + MARGIN) / CELL) * CELL, n = (2 * half) / CELL + 1;
  const [w, s] = loc.inv(-half - 120, -half - 120), [e, nn] = loc.inv(half + 120, half + 120), elev = await demSampler(s, w, nn, e, 12), g = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const [lo, la] = loc.inv(-half + i * CELL, half - j * CELL); g[j * n + i] = elev(la, lo); }
  if (g.some(v => !Number.isFinite(v))) throw new Error('Ground height not available here');
  const h = blur(blur(g, n, 1), n, 1), around = blur(h, n, 6), { acc } = route(fillHollows(blur(blur(g, n, 2), n, 2), n), n);
  return { h, around, acc, n, half, loc };
}

/* ---------- 4. Landform ---------- */
/** The landform map as a picture: each colour is one kind of landform, and one point of each colour is asked its name. */
async function landforms(b) {
  const N = 110, [x0, y0, x1, y1] = [b.w, b.s, b.e, b.n], mid = [(y0 + y1) / 2, (x0 + x1) / 2];
  // Tamil Nadu's own map also says how deep the rock is weathered; elsewhere the national map of each state
  const tn = inTN(...mid), layers = tn ? LYR.geomorph : statesFor(LANDFORM, x0, y0, x1, y1).map(k => `geomorphology:${k}_GM50K_0506`).join(',');
  if (!layers) return { idx: new Uint8Array(N * N).fill(255), N, names: [] }; // outside India: there is no map to wait for
  const d = await retry(() => pixels(`${tn ? TNGIS_WMS : BHUVAN2_WMS}?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=${layers}&STYLES=&SRS=EPSG:4326&BBOX=${x0},${y0},${x1},${y1}&WIDTH=${N}&HEIGHT=${N}&FORMAT=image/png&TRANSPARENT=true`), 2);
  const cnt = {}, key = i => (d[i * 4 + 3] < 200 ? '' : `${d[i * 4]},${d[i * 4 + 1]},${d[i * 4 + 2]}`);
  for (let i = 0; i < N * N; i++) { const k = key(i); if (k) (cnt[k] ||= []).push(i); }
  const main = Object.entries(cnt).filter(([, l]) => l.length > N * N * 0.004).sort((a, c) => c[1].length - a[1].length).slice(0, tn ? 6 : 8);
  const names = await Promise.all(main.map(async ([k, list]) => {
    // The pixel deepest inside this colour, so a boundary cannot give the neighbour's name
    const same = (i, r) => { const x = i % N, y = (i / N) | 0; return [[r, 0], [-r, 0], [0, r], [0, -r]].every(([p, q]) => x + p >= 0 && x + p < N && y + q >= 0 && y + q < N && key((y + q) * N + x + p) === k); };
    let best = list[list.length >> 1], r = 0;
    for (const i of list) while (r < 12 && same(i, r + 1)) { r++; best = i; }
    const lon = x0 + (((best % N) + 0.5) / N) * TILE, lat = y1 - ((((best / N) | 0) + 0.5) / N) * TILE;
    return prospectFromLandform(await landformAt(lat, lon).catch(() => null));
  }));
  const idx = new Uint8Array(N * N).fill(255);
  main.forEach(([, list], m) => { if (names[m]) for (const i of list) idx[i] = m; });
  // Pixels on the lines between two landforms, and in the hatching of the national map, take the nearest named one
  for (let pass = 0; pass < (tn ? 4 : 40) && idx.includes(255); pass++) { const was = idx.slice(); for (let i = 0; i < N * N; i++) if (was[i] === 255) { const x = i % N, y = (i / N) | 0; for (const [p, q] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + p >= 0 && x + p < N && y + q >= 0 && y + q < N && was[(y + q) * N + x + p] !== 255) { idx[i] = was[(y + q) * N + x + p]; break; } } }
  if (!names.some(Boolean)) throw new Error('Landform map not available');
  return { idx, N, names };
}

/* ---------- One square, with everything ---------- */
const live = new Map();
async function remember(k, rec) {
  await db.put('kv', rec, k);
  const ix = ((await db.get('kv', 'clueIndex')) || []).filter(x => x !== k).concat(k);
  while (ix.length > MAX_KEPT) await db.del('kv', ix.shift());
  await db.put('kv', ix, 'clueIndex');
}
/** The clues of one square. Slow map servers are waited for, and what cannot be had is listed in `missing`. */
export function clueTile(x, y) {
  const k = `clue:${x}_${y}`;
  if (!live.has(k)) {
    const p = (async () => {
      const b = tileBox(x, y), old = await db.get('kv', k).catch(() => null), fresh = old && Date.now() - old.t < KEEP ? old : null;
      if (old && old.lv !== 3) { delete old.lines; if (fresh) delete fresh.lines; } // kept before crack lines were read in full
      // The landform and crack servers can be slow: after a few seconds the rest goes ahead, and a late answer is kept for next time
      const part = (name, fn) => {
        if (fresh?.[name]) return Promise.resolve(fresh[name]);
        const job = fn(b);
        return within(name === 'green' ? 45000 : 8000, job).catch(err => {
          job.then(async v => { const rec = await db.get('kv', k); const old2 = name === 'lines' && rec?.lv !== 3; if (rec && (!rec[name] || old2)) { await db.put('kv', { ...rec, [name]: v, ...(name === 'lines' ? { lv: 3 } : {}) }, k); live.delete(k); } }).catch(() => {});
          console.warn(name, err.message);
          return old?.[name] || null;
        });
      };
      const [green, lines, forms, ter] = await Promise.all([part('green', summerGreen), part('lines', crackLines), part('forms', landforms), terrain(b).catch(err => { console.warn('terrain', err.message); return null; })]);
      if (!green && !ter) throw new Error(navigator.onLine ? 'The satellite and ground-height servers did not answer' : 'This area needs internet the first time');
      if (green && (!fresh || ['green', 'lines', 'forms'].some(n => !fresh[n] && ({ green, lines, forms })[n]))) remember(k, { t: fresh?.t || Date.now(), lv: 3, green, lines, forms }).catch(() => {});
      return build(x, y, b, { green, lines, forms, ter });
    })();
    live.set(k, p);
    p.then(t => { if (t.missing.length) setTimeout(() => live.delete(k), 60000); }, () => live.delete(k)); // ask again later for what was missing
    if (live.size > 14) live.delete(live.keys().next().value);
  }
  return live.get(k);
}

/** Streams and tanks of one square (with about 1 km around it), kept on the phone: {streams, tanks} of shapes. */
const hydro = new Map();
export function hydroTile(x, y) {
  const k = `hydro:${x}_${y}`;
  if (!hydro.has(k)) {
    const p = (async () => {
      const old = await db.get('kv', k).catch(() => null);
      if (old && Date.now() - old.t < KEEP) return old;
      const b = tileBox(x, y), bbox = [b.w - 0.01, b.s - 0.01, b.e + 0.01, b.n + 0.01], thin = c => (typeof c[0] === 'number' ? [+c[0].toFixed(5), +c[1].toFixed(5)] : c.map(thin));
      let rec;
      if (inTN((b.s + b.n) / 2, (b.w + b.e) / 2)) {
        const [s, t] = await Promise.all([LYR.drainage, LYR.waterbody].map(l => wfs(l, { bbox, max: 500, props: ['the_geom'] }).catch(() => wfs(l, { bbox, max: 500 }))));
        rec = { t: Date.now(), streams: s, tanks: t };
        for (const n of ['streams', 'tanks']) rec[n] = rec[n].filter(f => f.geometry).map(f => ({ type: f.geometry.type, coordinates: thin(f.geometry.coordinates) }));
      } else { // OpenStreetMap: fewer small streams than the state map
        const o = await osmWater(bbox);
        rec = { t: Date.now(), streams: o.streams.map(({ type, coordinates }) => ({ type, coordinates })), tanks: o.tanks.map(({ type, coordinates }) => ({ type, coordinates })) };
      }
      remember(k, rec).catch(() => {});
      return rec;
    })();
    hydro.set(k, p); p.catch(() => hydro.delete(k));
    if (hydro.size > 8) hydro.delete(hydro.keys().next().value);
  }
  return hydro.get(k);
}

function build(x, y, b, { green, lines, forms, ter }) {
  const missing = [!green && 'summer green', !lines && 'crack lines', !forms && 'landform', !ter && 'ground height'].filter(Boolean);
  const loc = makeLocal((b.s + b.n) / 2, (b.w + b.e) / 2);
  // Greenness evened out over about 70 m: water below does not end at a fence
  const soft = green && blur(Float64Array.from(green.med), GP, 3);
  const segs = (lines || []).flatMap((l, li) => l.line.slice(1).map((c, i) => ({ li, kind: l.kind, w: l.w, a: loc.fwd(l.line[i][0], l.line[i][1]), b: loc.fwd(c[0], c[1]) })));
  const crosses = crossings(segs);
  const gi = (la, lo) => clamp(Math.floor(((b.n - la) / TILE) * GP), 0, GP - 1) * GP + clamp(Math.floor(((lo - b.w) / TILE) * GP), 0, GP - 1);
  const bil = (v, px, py) => {
    const { n, half } = ter, fx = clamp((px + half) / CELL, 0, n - 1.001), fy = clamp((half - py) / CELL, 0, n - 1.001), i = fx | 0, j = fy | 0, p = fx - i, q = fy - j;
    return (v[j * n + i] * (1 - p) + v[j * n + i + 1] * p) * (1 - q) + (v[(j + 1) * n + i] * (1 - p) + v[(j + 1) * n + i + 1] * p) * q;
  };
  /** Every clue at a point. */
  const at = (la, lo) => {
    const p = loc.fwd(lo, la), o = {};
    if (green) { const i = gi(la, lo); o.ndvi = ndviOf(green.med[i]); o.green = ndviOf(soft[i]); o.water = o.ndvi < 0 && o.green < 0.05; }
    if (lines) {
      o.crack = null; let km = 0;
      for (const s of segs) {
        const d = distPointSeg(p, s.a, s.b);
        if (s.w) { if (!o.crack || d / s.w < o.crack.d / o.crack.s.w) o.crack = { d, s }; if (Math.hypot((s.a[0] + s.b[0]) / 2 - p[0], (s.a[1] + s.b[1]) / 2 - p[1]) < 1000) km += Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]) / 1000; }
        else if (!o.dyke || d < o.dyke.d) o.dyke = { d, s };
      }
      o.density = km / Math.PI; // km of crack line in each km² around the point
      for (const c of crosses) { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (!o.cross || d < o.cross.d) o.cross = { d, at: loc.inv(c[0], c[1]) }; }
      if (o.crack) o.crack.dir = direction(o.crack.s);
      if (o.dyke && ter) { const q = nearestOn(p, o.dyke.s), dh = bil(ter.h, ...p) - bil(ter.h, ...q); o.dyke.side = dh > 0.5 ? 'up' : dh < -0.5 ? 'down' : 'level'; }
    }
    if (ter) {
      o.h = bil(ter.h, ...p); o.low = bil(ter.around, ...p) - o.h;
      o.slope = (Math.atan(Math.hypot(bil(ter.h, p[0] + CELL, p[1]) - bil(ter.h, p[0] - CELL, p[1]), bil(ter.h, p[0], p[1] + CELL) - bil(ter.h, p[0], p[1] - CELL)) / (2 * CELL)) * 180) / Math.PI;
      const i = Math.round((p[0] + ter.half) / CELL), j = Math.round((ter.half - p[1]) / CELL); let m = 0;
      for (const [u, v] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) m = Math.max(m, ter.acc[(j + v) * ter.n + i + u] || 0);
      o.ha = (m * CELL * CELL) / 1e4;
    }
    if (forms) { const N = forms.N, i = clamp(Math.floor(((b.n - la) / TILE) * N), 0, N - 1) * N + clamp(Math.floor(((lo - b.w) / TILE) * N), 0, N - 1); o.form = forms.names[forms.idx[i]] || null; }
    o.parts = partsOf(o); o.score = o.water ? null : Math.round(clamp(Object.values(o.parts).reduce((s, v) => s + v, 0), 0, 100));
    return o;
  };
  return { x, y, b, at, missing, green, lines: lines || [], segs, crosses: crosses.map(c => loc.inv(c[0], c[1])), years: green?.years || [], images: green?.n || 0 };
}

/** Where two crack lines of different direction meet (or nearly meet): [[x, y]] in metres. Dykes count too. */
export function crossings(segs) {
  const out = [], ang = s => Math.atan2(s.b[1] - s.a[1], s.b[0] - s.a[0]);
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.li === t.li || (!s.w && !t.w)) continue;
    let da = Math.abs(ang(s) - ang(t)) % Math.PI; da = Math.min(da, Math.PI - da);
    if (da < 0.44) continue; // nearly parallel: not a crossing (25°)
    const r = [s.b[0] - s.a[0], s.b[1] - s.a[1]], q = [t.b[0] - t.a[0], t.b[1] - t.a[1]], den = r[0] * q[1] - r[1] * q[0];
    const u = ((t.a[0] - s.a[0]) * q[1] - (t.a[1] - s.a[1]) * q[0]) / den, v = ((t.a[0] - s.a[0]) * r[1] - (t.a[1] - s.a[1]) * r[0]) / den;
    const lu = Math.hypot(...r), lv = Math.hypot(...q), slack = u2 => 40 / u2; // lines from a 1:50,000 map may stop just short of each other
    if (u > -slack(lu) && u < 1 + slack(lu) && v > -slack(lv) && v < 1 + slack(lv)) out.push([s.a[0] + u * r[0], s.a[1] + u * r[1]]);
  }
  return out;
}
const nearestOn = (p, s) => { const d = [s.b[0] - s.a[0], s.b[1] - s.a[1]], L2 = d[0] ** 2 + d[1] ** 2 || 1, k = clamp(((p[0] - s.a[0]) * d[0] + (p[1] - s.a[1]) * d[1]) / L2, 0, 1); return [s.a[0] + k * d[0], s.a[1] + k * d[1]]; };
/** The compass direction a line runs: 0–180°, from north through east. */
const direction = s => ((Math.atan2(s.b[0] - s.a[0], s.b[1] - s.a[1]) * 180) / Math.PI + 360) % 180;

/** Points out of 100: summer green 40, crack line 18, lie of the land 22, landform 20. A missing clue gives its middle value. */
function partsOf(o) {
  const steep = o.slope > 8 ? 0.35 : o.slope > 4 ? 0.7 : 1; // green on a hillside is forest, not well water
  const green = o.green == null ? 16 : 40 * clamp((o.green - 0.15) / 0.45, 0, 1) * steep;
  // Where two crack lines cross the rock is broken more: a geologist looks there first
  const crack = o.crack === undefined ? 5 : o.crack ? 18 * Math.min(1, o.crack.s.w * Math.exp(-o.crack.d / 160) + (o.cross ? 0.6 * Math.exp(-o.cross.d / 200) : 0)) : 0;
  // A dyke holds water back on its upper side and leaves the lower side short
  const dyke = o.dyke?.d < 150 ? (o.dyke.side === 'up' ? 3 : o.dyke.side === 'down' ? -3 : 0) : 0;
  const land = (o.ha == null ? 10 : 12 * clamp(Math.log10(1 + o.ha) / 2.2, 0, 1) + 10 * clamp(0.5 + o.low / 5, 0, 1) - (o.slope > 8 ? 12 : o.slope > 4 ? 5 : 0)) + dyke;
  const form = o.form === undefined ? 10 : 20 * clamp((o.form?.score ?? 1.5) / 3, 0, 1);
  return { green, crack, land, form };
}

/* ---------- Reading it ---------- */
// Cut points: 15, 40, 60 and 85 in 100 of the farmland points sampled in 16 squares across Tamil Nadu score below these
export const LEVELS = [
  { upTo: 26, name: 'Weak', color: '#b45309' }, { upTo: 38, name: 'Below usual', color: '#e7ab69' }, { upTo: 49, name: 'Usual', color: '#eceff2' },
  { upTo: 60, name: 'Better', color: '#7fb3ea' }, { upTo: 101, name: 'Best', color: '#1b5fc0' },
];
export const levelOf = s => LEVELS.find(l => s < l.upTo) || LEVELS[4];

const LINE = { fault: 'A fault in the rock', crack: 'A crack line in the rock', 'stream crack': 'A stream that follows a crack line' };
const tens = d => (d < 995 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : fmtDist(d));
/** What the satellite and the crack map say about a point: [sign, text]. */
export function clueReasons(o) {
  const r = [];
  if (o.green != null) r.push(o.slope > 8 && o.green >= 0.28 ? ['•', 'Green in summer, but on a slope: more likely forest than ground water']
    : o.green >= 0.42 ? ['+', 'The ground here stays well green through summer: water is close by'] : o.green >= 0.28 ? ['•', 'Partly green in summer'] : ['–', 'Dry and bare in the last summers']);
  if (o.crack && o.crack.d < 600) r.push([o.crack.d < 250 ? '+' : '•', `${LINE[o.crack.s.kind]} is mapped about ${tens(o.crack.d)} away`]);
  if (o.cross && o.cross.d < 300) r.push(['+', `Two crack lines cross about ${tens(o.cross.d)} away`]);
  if (o.dyke && o.dyke.d < 200) r.push([o.dyke.side === 'up' ? '+' : o.dyke.side === 'down' ? '–' : '•', o.dyke.side === 'up' ? `On the upper side of a dyke (a wall of hard rock) about ${tens(o.dyke.d)} away, where it holds water back` : o.dyke.side === 'down' ? `On the lower side of a dyke about ${tens(o.dyke.d)} away: the dyke holds water back from here` : `A dyke (a wall of hard rock) runs about ${tens(o.dyke.d)} away. It can hold water back on its upper side`]);
  return r;
}

/** The clues anywhere inside a box, from as many squares as it touches: {at(lat, lon), tiles, missing}. */
export async function cluesFor(s, w, n, e) {
  const [x0, y0] = tileOf(s, w), [x1, y1] = tileOf(n, e), jobs = [];
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 6) throw new Error('that area is too large');
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(clueTile(x, y));
  const tiles = await Promise.all(jobs);
  return { tiles, missing: [...new Set(tiles.flatMap(t => t.missing))], years: [...new Set(tiles.flatMap(t => t.years))].sort(), at: (la, lo) => { const [x, y] = tileOf(la, lo); return (tiles.find(t => t.x === x && t.y === y) || tiles[0]).at(la, lo); } };
}
