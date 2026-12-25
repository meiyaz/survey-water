// Underground water flow map: which underground stream feeds each borewell, drawn moving on the map.
// In hard rock the water table follows the land, only more gently. Ground height (SRTM, ~30 m, from the public
// AWS Terrain Tiles) is smoothed over about 250 m, and the depth to water from nearby government wells is taken
// off it: that is the height of the water table above sea level. Water moves downhill on that surface and gathers
// into streams. Mapped cracks (Bhuvan lineaments) carry water easily, so the surface is set a little lower along them
// and a little higher along dykes. A pumped bore draws from the strongest stream within its reach. Bores whose own
// records differ (salt, or depths of water too far apart for one crack) are never put on the same stream.
import { map, fitBounds } from './map.js';
import { sheet, esc, icon, toast, backLayer, $$ } from './ui.js';
import { stationsNear } from './groundwater.js';
import { haversine, makeLocal, fmtDist } from './geo.js';
import { getWells, strikesOf } from './bore.js';
import { cracksIn, within } from './clues.js';
import { getSettings } from './db.js';

const TILE = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
// Worked out over ±3.5 km in 50 m cells (¼ ha each), drawn over ±2.5 km: the margin keeps edge effects off the map
const VIEW = 2500, HALF = 3500, STEP = 50, N = 2 * HALF / STEP + 1, VM = (HALF - VIEW) / STEP, MID = (N - 1) / 2, HA = STEP * STEP / 1e4;
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirName = deg => DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/* ---------- Ground height ---------- */
const lon2x = (lon, z) => ((lon + 180) / 360) * 2 ** z;
const lat2y = (lat, z) => { const r = (lat * Math.PI) / 180; return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z; };

async function loadTile(z, x, y) {
  const r = await fetch(TILE(z, x, y), { mode: 'cors' });
  if (!r.ok) throw new Error('Ground height not available');
  const bmp = await createImageBitmap(await r.blob());
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data, e = new Float32Array(c.width * c.height);
  for (let i = 0; i < e.length; i++) e[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768; // Terrarium encoding
  return e;
}

/** Ground height (m) anywhere in the box [s, w, n, e], from terrain tiles at zoom z, with bilinear smoothing. */
export async function demSampler(s, w, n, e, z) {
  const x0 = Math.floor((lon2x(w, z) * 256 - 2) / 256), x1 = Math.floor((lon2x(e, z) * 256 + 2) / 256);
  const y0 = Math.floor((lat2y(n, z) * 256 - 2) / 256), y1 = Math.floor((lat2y(s, z) * 256 + 2) / 256);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 9) throw new Error('Area too large');
  const tiles = {}, jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push(loadTile(z, x, y).then(t => { tiles[`${x},${y}`] = t; }));
  await Promise.all(jobs);
  const px = (X, Y) => { const tx = Math.floor(X / 256), ty = Math.floor(Y / 256), t = tiles[`${tx},${ty}`]; return t ? t[(Y - ty * 256) * 256 + (X - tx * 256)] : NaN; };
  return (lat, lon) => {
    const fx = lon2x(lon, z) * 256 - 0.5, fy = lat2y(lat, z) * 256 - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
    return (px(ix, iy) * (1 - ax) + px(ix + 1, iy) * ax) * (1 - ay) + (px(ix, iy + 1) * (1 - ax) + px(ix + 1, iy + 1) * ax) * ay;
  };
}

/* ---------- Grid helpers ---------- */
export function blur(v, n, r) {
  const tmp = new Float64Array(n * n), out = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let t = 0, c = 0;
    for (let k = -r; k <= r; k++) { const ii = Math.min(n - 1, Math.max(0, i + k)); t += v[j * n + ii]; c++; }
    tmp[j * n + i] = t / c;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let t = 0, c = 0;
    for (let k = -r; k <= r; k++) { const jj = Math.min(n - 1, Math.max(0, j + k)); t += tmp[jj * n + i]; c++; }
    out[j * n + i] = t / c;
  }
  return out;
}

/** Raise every hollow to its spill level (priority flood), so water can always flow on to the edge. */
export function fillHollows(h, n) {
  const f = Float64Array.from(h), done = new Uint8Array(n * n), heap = [];
  const push = (v, k) => {
    heap.push([v, k]);
    for (let c = heap.length - 1; c;) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ;) {
        const l = 2 * c + 1, r = l + 1; let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
      }
    }
    return top;
  };
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (!i || !j || i === n - 1 || j === n - 1) { done[j * n + i] = 1; push(f[j * n + i], j * n + i); }
  while (heap.length) {
    const [v, k] = pop(), i = k % n, j = (k / n) | 0;
    for (const [di, dj] of NB) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const q = jj * n + ii;
      if (done[q]) continue;
      done[q] = 1; f[q] = Math.max(f[q], v + 1e-3); push(f[q], q);
    }
  }
  return f;
}

/** Steepest-descent neighbour of each cell (-1 = flows out of the map), and the area (cells) draining through it. */
export function route(f, n) {
  const rec = new Int32Array(n * n).fill(-1);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i; let best = 0;
    for (const [di, dj] of NB) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const q = jj * n + ii, drop = (f[k] - f[q]) / (di && dj ? Math.SQRT2 : 1);
      if (drop > best) { best = drop; rec[k] = q; }
    }
  }
  const order = [...rec.keys()].sort((a, b) => f[b] - f[a]), acc = new Float64Array(n * n).fill(1);
  for (const k of order) if (rec[k] >= 0) acc[rec[k]] += acc[k];
  return { rec, acc };
}

/* ---------- The analysis ---------- */
const BORES = 2000, MOST = 8;      // m around the spot, and how many bores are worked out
const REACH = 150, REACH_ALT = 250; // m: how far a pumped bore pulls from
const STREAM = 4, SHOW = 10;       // ha draining through: what counts as a stream, and which others are drawn
const cellXY = k => [-HALF + (k % N) * STEP, HALF - ((k / N) | 0) * STEP];
const cellAt = (x, y) => { const i = Math.round((x + HALF) / STEP), j = Math.round((HALF - y) / STEP); return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i; };
const inView = k => { const i = k % N, j = (k / N) | 0; return i >= VM && j >= VM && i < N - VM && j < N - VM; };
const bearingOf = (x, y) => (Math.atan2(x, y) * 180) / Math.PI;
/** Cells within r cells of the given ones. */
function around(cells, r = 1) {
  const s = new Set();
  for (const k of cells) for (let v = -r; v <= r; v++) for (let u = -r; u <= r; u++) { const i = (k % N) + u, j = ((k / N) | 0) + v; if (i >= 0 && j >= 0 && i < N && j < N) s.add(j * N + i); }
  return s;
}
/** The steps of the grid evened out and corners rounded off (Chaikin), ends kept. */
function smooth(p, times = 2) {
  for (let r = 0; r < 4; r++) p = p.map((q, i) => (i && i < p.length - 1 ? [0, 1].map(c => (p[i - 1][c] + 2 * q[c] + p[i + 1][c]) / 4) : q));
  for (; times && p.length > 2; times--) {
    const o = [p[0]];
    for (let i = 0; i < p.length - 1; i++) { const [a, b] = [p[i], p[i + 1]]; if (i) o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]); if (i < p.length - 2) o.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
    o.push(p[p.length - 1]); p = o;
  }
  return p;
}
/** The nearest point of a line to p: {d, q, i} (i: the piece it is on). */
function nearestOn(p, line) {
  let best = { d: Infinity, q: line[0], i: 0 };
  for (let i = 0; i < line.length - 1; i++) {
    const [a, b] = [line[i], line[i + 1]], dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const q = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < best.d) best = { d, q, i };
  }
  return best;
}
/** Do two bores' records differ in salt too much for them to draw the same water? */
export function saltApart(a, b) {
  const s = a.tds, t = b.tds, taste = [a.taste, b.taste];
  return s > 0 && t > 0 ? Math.max(s, t) >= 1.8 * Math.min(s, t) && Math.abs(s - t) >= 400 : taste.includes('Salty') && taste.includes('Sweet');
}
/** Why two bores cannot be on one stream, from their own records: 'salt', 'depth' or null. */
function differ(a, b) {
  if (!a.w || !b.w) return null;
  if (saltApart(a.w, b.w)) return 'salt';
  const A = strikesOf(a.w), B = strikesOf(b.w);
  if (!A.length || !B.length) return null;
  // One crack would have to be steeper than 70° to join them
  const gap = Math.min(...A.flatMap(x => B.map(y => Math.abs((a.g - x.ft * 0.3048) - (b.g - y.ft * 0.3048)))));
  return gap > 15 + 2.75 * Math.hypot(a.x - b.x, a.y - b.y) ? 'depth' : null;
}

export async function analyse(lat, lon, title) {
  const loc = makeLocal(lat, lon), toLL = ([x, y]) => { const [lo, la] = loc.inv(x, y); return [la, lo]; };
  const [w, s] = loc.inv(-HALF - 200, -HALF - 200), [e, n] = loc.inv(HALF + 200, HALF + 200);
  const [vw, vs] = loc.inv(-VIEW, -VIEW), [ve, vn] = loc.inv(VIEW, VIEW);
  const [D, elev, cracks] = await Promise.all([stationsNear(lat, lon, 15000), demSampler(s, w, n, e, 12), within(10000, cracksIn(vs, vw, vn, ve)).catch(() => null)]);
  const all = D.stations.filter(x => x.recent && x.high != null).map(x => ({ s: x, d: haversine([lat, lon], [x.lat, x.lon]) })).filter(x => x.d <= 15000).sort((a, b) => a.d - b.d);
  const dug = all.filter(x => !x.s.known || x.s.dug);
  const top = dug.length && dug[0].d <= Math.max(8000, (all[0]?.d || 0) * 2) ? dug : all; // shallow water table: open wells when near
  const near = top.slice(0, 8).map(p => ({ xy: loc.fwd(p.s.lon, p.s.lat), level: (p.s.high + p.s.low) / 2 })); // typical depth to water through the year

  const g = new Float64Array(N * N), dtw = new Float64Array(N * N);
  for (let k = 0; k < N * N; k++) {
    const [x, y] = cellXY(k); g[k] = elev(...toLL([x, y]));
    let t = 0, wt = 0;
    // A broad blend (no well counts much closer than 1.5 km), so single wells do not make dimples in the water table
    for (const p of near) { const q = 1 / Math.max(Math.hypot(p.xy[0] - x, p.xy[1] - y), 1500) ** 2; t += p.level * q; wt += q; }
    dtw[k] = wt ? t / wt : 0;
  }
  if (g.some(v => !Number.isFinite(v))) throw new Error('Ground height not available here');
  const table = blur(blur(g, N, 2), N, 2).map((v, k) => v - dtw[k]); // water table height above sea level
  // Cracks as easy paths: 2 m lower along them (less where a stream only follows one), and dykes 2 m higher
  const crack = new Float32Array(N * N), h = Float64Array.from(table);
  for (const l of cracks || []) l.line.slice(1).forEach((c, i) => {
    const a = loc.fwd(...l.line[i]), b = loc.fwd(...c), m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25));
    for (let t = 0; t <= m; t++) { const k = cellAt(a[0] + ((b[0] - a[0]) * t) / m, a[1] + ((b[1] - a[1]) * t) / m); if (k >= 0) crack[k] = l.w ? Math.max(crack[k], l.w) : crack[k] || -1; }
  });
  crack.forEach((v, k) => { h[k] -= 2 * v; });
  const f = fillHollows(h, N), { rec, acc } = route(f, N), donors = Array.from({ length: N * N }, () => []);
  rec.forEach((r, k) => { if (r >= 0) donors[r].push(k); });

  const up = (k, min) => { const p = [k]; for (;;) { const d = donors[p[p.length - 1]]; if (!d.length) break; const b = d.reduce((x, y) => (acc[y] > acc[x] ? y : x)); if (acc[b] * HA < min) break; p.push(b); } return p.reverse(); };
  const down = k => { const p = [k]; while (rec[p[p.length - 1]] >= 0) p.push(rec[p[p.length - 1]]); return p; };
  /** The strongest stream within reach of a point: {k, s}, or null. */
  const pick = (b, reach, not) => {
    let best = null; const r = Math.ceil(reach / STEP), k0 = cellAt(b.x, b.y);
    for (const k of around([k0], r)) {
      const [x, y] = cellXY(k), d = Math.hypot(x - b.x, y - b.y), ha = acc[k] * HA;
      if (d > reach || ha < (crack[k] > 0 ? 1 : STREAM) || not?.has(k)) continue; // a mapped crack counts even with little land above it
      const v = Math.log10(1 + ha) * (1 + 0.5 * Math.max(0, crack[k])) * Math.exp(-d / 120);
      if (!best || v > best.s) best = { k, s: v };
    }
    return best;
  };

  // The bores on this map, and the spot itself when it is not one of them
  const list = getWells().filter(x => x.status !== 'recharge').map(x => { const [X, Y] = loc.fwd(x.lon, x.lat); return { w: x, id: x.id, code: x.code, x: X, y: Y, d: Math.hypot(X, Y), dry: x.status === 'dry' }; })
    .filter(b => b.d <= BORES).sort((a, b) => a.d - b.d).slice(0, MOST);
  if (!list.length || list[0].d > 15) list.unshift({ w: null, id: null, code: title, x: 0, y: 0, d: 0, spot: true });
  for (const b of list) { b.k = cellAt(b.x, b.y); b.g = elev(...toLL([b.x, b.y])); b.best = b.dry ? null : pick(b, REACH); }

  const groups = [], tail = p => p.slice(-10);
  const same = (p, q) => { const f2 = (a, b) => { const S = around(b), t = tail(a); return t.filter(k => S.has(k)).length / t.length; }; return f2(p, q) >= 0.6 || f2(q, p) >= 0.6; };
  for (const b of list.filter(x => !x.dry).sort((p, q) => (q.best?.s ?? -1) - (p.best?.s ?? -1))) {
    const barred = new Set(); let hit = b.best;
    for (let tries = 0; hit && tries < 4; tries++) {
      const stem = up(hit.k, 0.5), grp = groups.find(x => same(stem, x.stem));
      if (!grp) { groups.push({ stem, k: hit.k, bores: [b] }); break; }
      const other = grp.bores.map(o => ({ o, why: differ(b, o) })).find(x => x.why);
      if (!other) { grp.bores.push(b); if (stem.length > grp.stem.length) { grp.stem = stem; grp.k = hit.k; } break; }
      b.apart = { why: other.why, code: other.o.code };
      for (const k of around([...grp.stem, ...down(grp.k)])) barred.add(k);
      hit = pick(b, REACH_ALT, barred);
    }
    b.entry = hit?.k ?? null;
    b.group = groups.find(x => x.bores.includes(b)) || null;
    // No stream of its own: a crack known only from its records, else slow seepage from the land above
    if (!b.group) { b.kind = b.apart ? 'own' : 'seep'; b.path = smooth(up(b.k, 0).map(cellXY)); } else b.kind = 'stream';
  }
  // A bore beside the thin upper part of a stream drawn for another bore draws from that one
  for (const b of list) if (b.kind === 'seep') {
    const o = groups.filter(x => !x.bores.some(m => differ(b, m))).flatMap(x => x.stem.map(k => { const [X, Y] = cellXY(k); return { x, k, d: Math.hypot(X - b.x, Y - b.y) }; })).sort((p, q) => p.d - q.d)[0];
    if (o?.d <= 100) { b.kind = 'stream'; b.group = o.x; b.entry = o.k; o.x.bores.push(b); }
  }
  groups.sort((p, q) => Math.min(...p.bores.map(b => b.d)) - Math.min(...q.bores.map(b => b.d)));
  const taken = new Set(groups.flatMap(x => x.stem));
  groups.forEach((x, i) => {
    x.bores.sort((p, q) => p.d - q.d);
    x.name = 'ABCDEFGH'[i]; x.color = COLORS[i] || '#e5e7eb';
    x.line = smooth(x.stem.map(cellXY));
    const go = down(x.k), stop = go.findIndex((k, m) => m && taken.has(k)); x.on = smooth((stop > 0 ? go.slice(0, stop + 1) : go).map(cellXY)); go.forEach(k => taken.add(k));
    const t = tail(x.stem); x.crack = t.filter(k => crack[k] > 0).length >= t.length * 0.4;
  });
  for (const b of list) {
    if (b.group) {
      const whole = [...b.group.line, ...b.group.on.slice(1)]; b.near = nearestOn([b.x, b.y], whole);
      b.from = dirFrom(b, whole.slice(0, b.near.i + 1).concat([b.near.q]));
      b.area = b.entry;
    } else if (!b.dry) { b.from = dirFrom(b, b.path); b.area = b.k; }
    if (!b.group) { // how far the nearest stream is, of those drawn
      const o = [...around([b.k], 10)].filter(k => acc[k] * HA >= SHOW).map(k => { const [x, y] = cellXY(k); return { d: Math.hypot(x - b.x, y - b.y), deg: bearingOf(x - b.x, y - b.y) }; }).sort((p, q) => p.d - q.d)[0];
      if (o?.d <= 500) b.miss = o;
    }
  }
  // Which way the water goes on, and how fast the water table drops, over about 1 km
  const t0 = MID * N + MID, dn = down(t0), ahead = dn.find(k => Math.hypot(...cellXY(k)) >= 1000) ?? dn[dn.length - 1], [ex, ey] = cellXY(ahead), aheadM = Math.hypot(ex, ey);
  // The other streams, as whole lines from their heads
  const seen = new Set(taken), rest = [];
  const heads = [...acc.keys()].filter(k => acc[k] * HA >= SHOW && !donors[k].some(q => acc[q] * HA >= SHOW)).sort((p, q) => acc[p] - acc[q]);
  for (const k0 of heads) {
    const p = []; let k = k0;
    while (k >= 0) { p.push(k); if (seen.has(k) && p.length > 1) break; seen.add(k); k = rec[k]; }
    const v = p.filter(inView); if (v.length > 2) rest.push({ line: smooth(v.map(cellXY)), ha: Math.max(...v.map(q => acc[q])) * HA });
  }
  /** The land whose rain feeds a cell: {cells, edge}. */
  const land = k0 => { const cells = [k0]; let edge = false; for (let i = 0; i < cells.length; i++) { const k = cells[i], x = k % N, y = (k / N) | 0; if (!x || !y || x === N - 1 || y === N - 1) edge = true; cells.push(...donors[k]); } return { cells, edge }; };
  return { lat, lon, toLL, list, groups, rest, land, noCracks: !cracks, cracks: (cracks || []).filter(l => l.w).map(l => l.line.map(c => loc.fwd(...c))).filter(l => l.some(p => Math.hypot(...p) < VIEW * 1.4)), hollow: f[t0] - h[t0] > 2.5, flowDeg: aheadM ? bearingOf(ex, ey) : null, perKm: aheadM ? Math.max(0, (table[t0] - table[ahead]) / aheadM) * 1000 : 0 };
}
/** Which side water comes to a bore from: toward the point about 600 m up its line. */
function dirFrom(b, line) {
  let L = 0;
  for (let i = line.length - 1; i > 0; i--) { L += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]); if (L >= 600) return bearingOf(line[i - 1][0] - b.x, line[i - 1][1] - b.y); }
  return L < 60 ? null : bearingOf(line[0][0] - b.x, line[0][1] - b.y);
}

/* ---------- Drawing on the map ---------- */
// Told apart by colour and letter; checked for colour-blind sight. Streams that feed no bore here are pale blue.
export const COLORS = ['#ffc233', '#ff5c9e', '#35d07f', '#a58bff', '#ff7a33'], PALE = '#9bd8ff', DARK = '#04161f';
let current = null;

function draw(a, onTap) {
  for (const [name, z] of [['flowbase', 452], ['flow', 455]]) if (!map.getPane(name)) { const p = map.createPane(name); p.style.zIndex = z; p.style.pointerEvents = 'none'; }
  const base = L.svg({ pane: 'flowbase', padding: 1.5 }), renderer = L.svg({ pane: 'flow', padding: 0.4 }), grp = L.layerGroup(), sets = new Map(), shade = L.layerGroup().addTo(grp);
  const ll = line => line.map(a.toLL), o = { renderer, pane: 'flow', interactive: false, lineCap: 'round', lineJoin: 'round', smoothFactor: 1, noClip: true };
  // The map under it is darkened, so the water stands out
  L.rectangle([[-85, -180], [85, 180]], { renderer: base, pane: 'flowbase', stroke: false, fillColor: '#06202f', fillOpacity: 0.5, interactive: false }).addTo(grp);
  /** A stream: dark edge, colour, and drops moving along it the way the water goes. */
  const stream = (lines, color, w, { op = 1, to = grp, tap } = {}) => {
    const items = [L.polyline(lines, { ...o, color: DARK, weight: w + 4, opacity: 0.55 * op }), L.polyline(lines, { ...o, color, weight: w, opacity: op }),
      L.polyline(lines, { ...o, color: '#fff', weight: Math.max(2, w * 0.62), opacity: op, className: w > 3 ? 'flow-drops' : 'flow-drops thin' })];
    if (tap) items.push(L.polyline(lines, { ...o, interactive: true, opacity: 0, weight: 26, className: 'flow-tap' }).on('click', ev => { L.DomEvent.stopPropagation(ev); tap(); }));
    items.forEach(x => x.addTo(to));
  };
  if (a.cracks.length) L.polyline(a.cracks.map(ll), { ...o, color: '#fff', weight: 2, opacity: 0.75, dashArray: '7 7', lineCap: 'butt' }).addTo(grp);
  for (const [min, max, w] of [[SHOW, 60, 1.6], [60, 300, 2.4], [300, Infinity, 3]]) {
    const l = a.rest.filter(r => r.ha >= min && r.ha < max).map(r => ll(r.line)); if (l.length) stream(l, PALE, w, { op: 0.6 });
  }
  const arrow = (to, p, deg, color) => L.marker(a.toLL(p), { pane: 'flow', interactive: false, icon: L.divIcon({ className: 'flow-arrow', iconSize: [0, 0], html: `<svg viewBox="-10 -10 20 20" style="transform:translate(-50%,-50%) rotate(${deg.toFixed(0)}deg)"><path d="M-6,5 L0,-6 L6,5 L0,2 Z" fill="${color}" stroke="${DARK}" stroke-width="1.5"/></svg>` }) }).addTo(to);
  const along = (to, line, color, tag, gap) => { let L0 = 0, next = 60; for (let i = line.length - 1; i > 0; i--) { const [p, q] = [line[i - 1], line[i]]; L0 += Math.hypot(q[0] - p[0], q[1] - p[1]); if (L0 >= next && Math.hypot(p[0] - tag[0], p[1] - tag[1]) > 110) { arrow(to, p, bearingOf(q[0] - p[0], q[1] - p[1]), color); next = L0 + gap; } } };
  for (const x of a.groups) {
    const to = L.layerGroup().addTo(grp); sets.set(x, to);
    const tap = () => onTap(x.bores[0]);
    stream([ll(x.on)], x.color, 3, { op: 0.55, to });
    stream([ll(x.line)], x.color, 6, { to, tap });
    for (const b of x.bores) if (b.near.d > 12) stream([ll([b.near.q, [b.x, b.y]])], x.color, 3.4, { to });
    // Its letter, about 180 m up from the nearest bore, clear of the pins
    let i = Math.min(x.bores.reduce((m, b) => Math.min(m, b.near.i), Infinity), x.line.length - 1), L0 = 0;
    while (i > 0 && L0 < 180) { L0 += Math.hypot(x.line[i][0] - x.line[i - 1][0], x.line[i][1] - x.line[i - 1][1]); i--; }
    along(to, x.line, x.color, x.line[i], 400);
    L.marker(a.toLL(x.line[i]), { pane: 'flow', interactive: false, icon: L.divIcon({ className: 'flow-tag', iconSize: [0, 0], html: `<span translate="no" style="background:${x.color}">${x.name}</span>` }) }).addTo(to);
  }
  for (const b of a.list) {
    if (b.kind !== 'seep' && b.kind !== 'own') continue;
    const to = L.layerGroup().addTo(grp); sets.set(b, to);
    if (b.kind === 'seep' && b.path.length > 1) stream([ll(b.path)], '#fff', 1.6, { op: 0.75, to });
    // A crack only its records speak of: rings closing in on the bore, as its direction is not known
    if (b.kind === 'own') L.marker(a.toLL([b.x, b.y]), { pane: 'flow', interactive: false, icon: L.divIcon({ className: 'flow-own', iconSize: [0, 0], html: '<i></i><i></i>' }) }).addTo(to);
  }
  const spot = a.list.find(b => b.spot);
  if (spot) L.circleMarker([a.lat, a.lon], { ...o, radius: 9, color: '#fff', weight: 3, fillColor: '#0369a1', fillOpacity: 1 }).addTo(grp);
  grp.addTo(map);
  document.body.classList.add('flow-on');
  return {
    grp,
    /** Bring one bore's stream forward and shade the land that feeds it; null shows all alike. */
    focus(b) {
      const on = b && (b.group || b);
      for (const [x, to] of sets) to.eachLayer(l => { const el = l.getElement?.(); if (el) el.style.opacity = !on || x === on ? '' : '0.22'; });
      shade.clearLayers();
      if (!b || b.area == null) return;
      const cv = document.createElement('canvas'), n = N - 2 * VM; cv.width = cv.height = n * 4;
      const c = cv.getContext('2d'); c.filter = 'blur(3px)'; c.fillStyle = b.group?.color || '#fff';
      for (const k of a.land(b.area).cells) if (inView(k)) c.fillRect(((k % N) - VM) * 4, (((k / N) | 0) - VM) * 4, 4, 4);
      const r = VIEW + STEP / 2; L.imageOverlay(cv.toDataURL(), [a.toLL([-r, -r]), a.toLL([r, r])], { pane: 'flowbase', interactive: false, opacity: 0.4 }).addTo(shade);
    },
  };
}

/* ---------- The sheet ---------- */
const about = d => (d < 995 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : fmtDist(d));
/** What the map says about one bore: {main, notes, sure}. */
export function rowText(b, a, unit = 'ft') {
  const from = b.from == null ? '' : `<b>${dirName(b.from)}</b>`, x = b.group, notes = [];
  let main;
  if (b.dry) main = b.miss ? `Dry. The nearest stream runs about ${about(b.miss.d)} to the <b>${dirName(b.miss.deg)}</b>` : 'Dry. No stream runs within 500 m';
  else if (x) main = b.near.d < 30 ? (from ? `Stream ${x.name} comes from the ${from} and passes right by it` : `Stream ${x.name} starts right by it`) : from ? `Stream ${x.name} comes from the ${from} and passes about ${about(b.near.d)} away` : `Stream ${x.name} starts about ${about(b.near.d)} away`;
  else if (b.kind === 'own') main = 'Fed by a crack of its own. Which way it runs is not known';
  else main = from ? `No stream close by. Water only seeps in slowly from the ${from}` : 'High ground, no stream close by. Only rain falling here feeds it';
  if (b.apart) notes.push(b.apart.why === 'salt' ? `Not the same water as ${esc(b.apart.code)}: the salt differs` : `Not the same water as ${esc(b.apart.code)}: it comes in at a very different depth`);
  if (x?.crack) notes.push('Follows a mapped crack in the rock');
  const st = b.w && !b.dry ? strikesOf(b.w) : [];
  if (b.kind === 'seep' && b.miss) notes.push(`The nearest stream runs about ${about(b.miss.d)} to the <b>${dirName(b.miss.deg)}</b>`);
  if (st.length) notes.push(`Water comes in at ${st.map(z => Math.round(unit === 'm' ? z.ft * 0.3048 : z.ft)).join(', ')} ${unit === 'm' ? 'm' : 'ft'}`);
  const sure = x && b.near.d < 100 && a.perKm >= 1 && (x.crack || b.area != null && a.land(b.area).cells.length * HA >= 20);
  return { main, notes, sure };
}
function rowOf(b, a, unit) {
  const { main, notes, sure } = rowText(b, a, unit), x = b.group;
  return `<li data-i="${a.list.indexOf(b)}" role="button" tabindex="0"><span class="flow-b" translate="no" style="background:${x ? x.color : '#dbe3e8'}">${x ? x.name : b.dry ? '×' : '·'}</span>
    <div class="grow"><div class="t"${b.w ? ' translate="no"' : ''}>${esc(b.code)}</div><div class="s">${main}</div>${notes.map(t => `<div class="s">${t}</div>`).join('')}<div class="s flow-land" hidden></div></div>
    <div class="r">${b.dry || b.kind === 'own' ? '' : `<span class="flow-sure${sure ? ' yes' : ''}">${sure ? 'Likely' : 'Less sure'}</span>`}</div></li>`;
}
function summaryHtml(a, title, unit) {
  const toward = a.flowDeg == null ? '' : `<b>${dirName(a.flowDeg)}</b>`, tips = [];
  const lead = a.hollow ? 'Underground water <b>gathers</b> here from all around, as under a tank bed.' : a.perKm < 1 || !toward ? 'The water table is almost <b>flat</b> here, so water moves very slowly.' : `Underground water here moves toward the ${toward}.`;
  for (const x of a.groups) {
    const b = x.bores.filter(o => o.w && o.w.status !== 'candidate'); if (b.length < 2) continue;
    tips.push(`${b.map(o => esc(o.code)).join(', ')} look to share stream ${x.name}. Running their motors together can lower them all.`);
    const lack = b.filter(o => !strikesOf(o.w).length || !(o.w.tds || o.w.taste));
    if (lack.length) tips.push(`Add water depths and TDS for ${lack.map(o => esc(o.code)).join(', ')} (tap the bore, then Edit). If their water differs, the map gives each its own stream.`);
  }
  if (a.groups.length) tips.push('To refill a bore, dig the recharge pit beside its stream, on the side the water comes from.');
  if (a.noCracks) tips.push('The crack map did not answer. Open this again later for a closer result.');
  const key = (cls, style, t) => `<div class="flow-k"><span class="sw ${cls}" style="${style}"></span><span>${t}</span></div>`;
  return `<div class="sh-head"><h2>Underground water flow<span class="sub">${esc(title)}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="flow-sum"><p>${lead}</p></div>
    <div class="section-title">Which stream feeds each bore</div>
    <ul class="list flow-list">${a.list.map(b => rowOf(b, a, unit)).join('')}</ul>
    ${tips.map(t => `<p class="note">${t}</p>`).join('')}
    <div class="flow-keys">
      ${key('', 'background:linear-gradient(90deg,#ffc233 50%,#ff5c9e 50%);height:6px', 'Stream that feeds a bore. The drops move the way the water goes')}
      ${key('', `background:${PALE};height:3px`, 'Other underground streams')}
      ${a.cracks.length ? key('', 'height:0;border-top:3px dashed #64748b;border-radius:0', 'Mapped crack in the rock') : ''}
      ${key('', 'background:rgba(255,194,51,.4)', 'Land whose rain feeds the bore you tapped')}
    </div>
    <p class="small muted">Worked out from the shape of the land, well levels, mapped cracks and your bore records, good to about 100 m. It is not a measurement: deep cracks can run another way.</p>
    <div class="row"><button class="btn" data-a="fit">${icon('target')} Show all</button><button class="btn water" data-a="close2">Done</button></div>`;
}

/**
 * Show the underground streams around a spot on the map and which one feeds each bore there. `onClose` runs when
 * the user closes it (to bring back what was in the sheet before).
 */
export async function openFlowMap(lat, lon, { title = 'This spot', onClose } = {}) {
  closeFlowMap(false);
  toast('Working out the water flow…', 4000);
  let a, unit;
  try { [a, { depthUnit: unit }] = await Promise.all([analyse(lat, lon, title), getSettings()]); } catch (err) {
    toast(navigator.onLine ? `Could not draw the flow map: ${err.message}` : 'The flow map needs internet the first time for an area', 5000);
    return;
  }
  const d = draw(a, b => focus(b));
  const body = sheet.show(summaryHtml(a, title, unit), 'half');
  const rows = $$('li[data-i]', body), box = (pts, m) => { const x = pts.map(p => p[0]), y = pts.map(p => p[1]), c = v => Math.max(-VIEW, Math.min(VIEW, v)); return L.latLngBounds([a.toLL([c(Math.min(...x) - m), c(Math.min(...y) - m)]), a.toLL([c(Math.max(...x) + m), c(Math.max(...y) + m)])]); };
  const all = () => { d.focus(null); rows.forEach(r => { r.classList.remove('on'); $$('.flow-land', r)[0].hidden = true; }); fitBounds(box(a.list.filter(b => b.d <= 400).map(b => [b.x, b.y]), 170), 17); };
  /** One bore: its stream, the land that feeds it, and the view drawn back to show where it comes from. */
  const focus = b => {
    d.focus(b);
    rows.forEach(r => {
      const on = a.list[+r.dataset.i] === b, el = $$('.flow-land', r)[0]; r.classList.toggle('on', on);
      if (on && b.area != null) { const l = a.land(b.area), ac = l.cells.length * HA * 2.471; el.innerHTML = `Rain on ${l.edge ? 'over' : 'about'} <b>${ac < 100 ? Math.max(1, Math.round(ac)) : (Math.round(ac / 10) * 10).toLocaleString('en-IN')} acres</b> feeds it (shaded)`; }
      el.hidden = !on || b.area == null;
      if (on) r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    if (sheet.state === 'full') sheet.set('half');
    fitBounds(box([[b.x, b.y], ...(b.group?.line || b.path || [])], 150), 17);
  };
  if (a.list.length > 1) all(); else focus(a.list[0]);
  const bl = backLayer(() => closeFlowMap(true));
  // Anything else shown in the sheet (another well, the home list) takes the flow map off the map
  const mo = new MutationObserver(() => { if (!sheet.body.querySelector('.flow-sum')) closeFlowMap(false); });
  mo.observe(sheet.body, { childList: true });
  current = { ...d, bl, mo, onClose, tapped: id => { const b = a.list.find(x => x.id === id); if (b) focus(b); return !!b; } };
  rows.forEach(r => { r.onclick = () => focus(a.list[+r.dataset.i]); r.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); r.onclick(); } }; });
  body.querySelector('[data-a="fit"]').onclick = all;
  body.querySelectorAll('[data-a="close"],[data-a="close2"]').forEach(b => { b.onclick = () => closeFlowMap(true); });
}
/** A bore's pin was tapped: with the flow map open it shows that bore's stream, and true comes back. */
export const flowTapped = id => !!current?.tapped(id);

export function closeFlowMap(restore = true) {
  if (!current) return;
  const c = current; current = null;
  c.grp.remove();
  document.body.classList.remove('flow-on');
  c.mo.disconnect();
  c.bl.close();
  if (restore) c.onClose?.();
}
