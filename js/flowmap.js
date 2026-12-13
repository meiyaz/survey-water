// Underground water flow map around a spot: which way the shallow groundwater moves, and the land it comes from.
// In hard rock the water table follows the land, only more gently. Ground height (SRTM, ~30 m, from the public
// AWS Terrain Tiles) is smoothed over about 500 m, and the depth to water from nearby government wells is taken
// off it: that is the height of the water table above sea level. Water moves downhill on that surface.
// Following it backwards from the spot outlines the land whose rain soaks in and flows to it.
import { map, fitBounds } from './map.js';
import { sheet, esc, icon, toast, backLayer } from './ui.js';
import { stationsNear } from './groundwater.js';
import { haversine } from './geo.js';

const TILE = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
// Worked out over ±3.5 km in 100 m cells (1 ha each), drawn over ±2.5 km: the margin keeps edge effects off the map
const VIEW = 2500, HALF = 3500, STEP = 100, N = 2 * HALF / STEP + 1, VM = (HALF - VIEW) / STEP;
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

/** Contour segments of grid v at `level`, in grid coordinates (marching squares). */
function contour(v, n, level) {
  const segs = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = v[j * n + i], b = v[j * n + i + 1], c = v[(j + 1) * n + i + 1], d = v[(j + 1) * n + i];
    const idx = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (d > level ? 1 : 0);
    if (!idx || idx === 15) continue;
    const t = (p, q) => (level - p) / (q - p);
    const T = [i + t(a, b), j], R = [i + 1, j + t(b, c)], B = [i + t(d, c), j + 1], L = [i, j + t(a, d)];
    const mid = (a + b + c + d) / 4 > level;
    const add = (...p) => { for (let x = 0; x < p.length; x += 2) segs.push([p[x], p[x + 1]]); };
    switch (idx) {
      case 1: case 14: add(L, B); break;
      case 2: case 13: add(B, R); break;
      case 3: case 12: add(L, R); break;
      case 4: case 11: add(T, R); break;
      case 6: case 9: add(T, B); break;
      case 7: case 8: add(L, T); break;
      case 5: mid ? add(L, T, B, R) : add(L, B, T, R); break;
      case 10: mid ? add(L, B, T, R) : add(L, T, B, R); break;
    }
  }
  return segs;
}

/** Least-squares plane z = a + b·x + c·y through points [x, y, z] (metres); null if they do not span an area. */
function plane(pts) {
  if (pts.length < 3) return null;
  let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0;
  for (const [x, y, z] of pts) { n++; sx += x; sy += y; sz += z; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; }
  const mx = sx / n, my = sy / n, mz = sz / n;
  const Cxx = sxx / n - mx * mx, Cyy = syy / n - my * my, Cxy = sxy / n - mx * my, Cxz = sxz / n - mx * mz, Cyz = syz / n - my * mz;
  const det = Cxx * Cyy - Cxy * Cxy;
  if (det < 4e10) return null; // points nearly on a line, or within about 1 km of each other
  return { b: (Cxz * Cyy - Cyz * Cxy) / det, c: (Cyz * Cxx - Cxz * Cxy) / det };
}

/* ---------- The analysis ---------- */
async function analyse(lat, lon) {
  const mLat = 110574, mLon = 111320 * Math.cos((lat * Math.PI) / 180);
  const toLL = (x, y) => [lat + y / mLat, lon + x / mLon];
  const D = await stationsNear(lat, lon, 15000);
  const all = D.stations.filter(s => s.recent && s.high != null).map(s => ({ s, d: haversine([lat, lon], [s.lat, s.lon]) })).filter(x => x.d <= 15000).sort((a, b) => a.d - b.d);
  const dug = all.filter(x => !x.s.known || x.s.dug), bores = all.filter(x => x.s.known && !x.s.dug);
  const top = dug.length && dug[0].d <= Math.max(8000, (all[0]?.d || 0) * 2) ? dug : all; // shallow water table: open wells when near
  const level = s => (s.high + s.low) / 2; // typical depth to water through the year

  const [s, n, w, e] = [lat - HALF / mLat - 0.002, lat + HALF / mLat + 0.002, lon - HALF / mLon - 0.002, lon + HALF / mLon + 0.002];
  const elev = await demSampler(s, w, n, e, 12);
  const g = new Float64Array(N * N), dtw = new Float64Array(N * N);
  const near = top.slice(0, 8);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * STEP, y = HALF - j * STEP, [la, lo] = toLL(x, y);
    g[j * N + i] = elev(la, lo);
    let t = 0, wt = 0;
    // A broad blend (no well counts much closer than 1.5 km), so single wells do not make dimples in the water table
    for (const p of near) { const d = haversine([la, lo], [p.s.lat, p.s.lon]), k = 1 / Math.max(d, 1500) ** 2; t += level(p.s) * k; wt += k; }
    dtw[j * N + i] = wt ? t / wt : 0;
  }
  if (g.some(v => !Number.isFinite(v))) throw new Error('Ground height not available here');
  const ground = blur(blur(g, N, 2), N, 2);
  const h = ground.map((v, k) => v - dtw[k]); // water table height above sea level
  const f = fillHollows(h, N), { rec, acc } = route(f, N);
  const c = (N - 1) / 2, t0 = c * N + c;

  // The land that drains to the spot, and the longest flow line into it. A spot in a hollow of the water table
  // (filled up to its spill level) gathers water from everything that drains into the hollow.
  const donors = Array.from({ length: N * N }, () => []);
  rec.forEach((r, k) => { if (r >= 0) donors[r].push(k); });
  const hollow = f[t0] - h[t0] > 0.3, inArea = new Uint8Array(N * N), seeds = [t0];
  inArea[t0] = 1;
  if (hollow) {
    for (let x = 0; x < seeds.length; x++) {
      const k = seeds[x], i = k % N, j = (k / N) | 0;
      for (const [di, dj] of NB) {
        const ii = i + di, jj = j + dj, q = jj * N + ii;
        if (ii < 0 || jj < 0 || ii >= N || jj >= N || inArea[q]) continue;
        if (f[q] - h[q] > 0.05 && Math.abs(f[q] - f[t0]) < 1) { inArea[q] = 1; seeds.push(q); }
      }
    }
  }
  const pool = new Set(seeds), dist = new Float64Array(N * N), stack = [...seeds];
  let far = t0, edge = false;
  while (stack.length) {
    const k = stack.pop();
    for (const q of donors[k]) {
      if (inArea[q]) continue;
      inArea[q] = 1;
      dist[q] = dist[k] + (Math.abs((q % N) - (k % N)) + Math.abs(((q / N) | 0) - ((k / N) | 0)) === 2 ? STEP * Math.SQRT2 : STEP);
      if (dist[q] > dist[far]) far = q;
      const i = q % N, j = (q / N) | 0;
      if (!i || !j || i === N - 1 || j === N - 1) edge = true;
      stack.push(q);
    }
  }
  const feed = [far]; while (!pool.has(feed[feed.length - 1])) feed.push(rec[feed[feed.length - 1]]);
  if (feed[feed.length - 1] !== t0) feed.push(t0);
  const down = [t0]; while (rec[down[down.length - 1]] >= 0 && down.length < 400) down.push(rec[down[down.length - 1]]);
  // Which way the water goes on, and how fast the water table drops: along the drawn path, about 1 km on
  const off = k => [((k % N) - c) * STEP, (c - ((k / N) | 0)) * STEP];
  const ahead = down.find(k => Math.hypot(...off(k)) >= 1000) ?? down[down.length - 1];
  const [ex, ey] = off(ahead), aheadM = Math.hypot(ex, ey);
  let ax = 0, ay = 0, cnt = 0;
  inArea.forEach((v, k) => { if (v && k !== t0) { ax += (k % N) - c; ay += c - ((k / N) | 0); cnt++; } });


  // Across the wider area: a plane through the water table at government wells within 10 km
  let regional = null;
  try {
    const wide = top.filter(p => p.d <= 10000).slice(0, 12);
    if (wide.length >= 3) {
      const R = 10500, es = await demSampler(lat - R / mLat, lon - R / mLon, lat + R / mLat, lon + R / mLon, 11);
      const pts = wide.map(p => [(p.s.lon - lon) * mLon, (p.s.lat - lat) * mLat, es(p.s.lat, p.s.lon) - level(p.s)]).filter(p => Number.isFinite(p[2]));
      const pl = plane(pts);
      if (pl) regional = { n: pts.length, deg: (Math.atan2(-pl.b, -pl.c) * 180) / Math.PI, perKm: Math.hypot(pl.b, pl.c) * 1000 };
    }
  } catch { /* the regional picture is optional */ }

  return {
    lat, lon, toLL, h, g, ground, rec, acc, inArea, feed, down, edge, regional, stations: near.length, usedDug: top === dug && dug.length > 0,
    areaHa: cnt + 1, fromDeg: cnt ? (Math.atan2(ax, ay) * 180) / Math.PI : null, farM: dist[far], hollow,
    flowDeg: aheadM ? (Math.atan2(ex, ey) * 180) / Math.PI : null, perKm: aheadM ? Math.max(0, (h[t0] - h[ahead]) / aheadM) * 1000 : 0,
    groundHere: g[t0], tableHere: h[t0], accHere: acc[t0], dtwHere: dtw[t0],
  };
}

/* ---------- Drawing on the map ---------- */
let current = null;

function draw(a) {
  const renderer = L.canvas({ padding: 0.4 });
  const grp = L.layerGroup();
  const ll = (i, j) => a.toLL(-HALF + i * STEP, HALF - j * STEP);
  const llk = k => ll(k % N, (k / N) | 0);
  const inView = k => { const i = k % N, j = (k / N) | 0; return i >= VM && j >= VM && i < N - VM && j < N - VM; };
  const gIn = ([gi, gj]) => gi >= VM && gj >= VM && gi <= N - 1 - VM && gj <= N - 1 - VM;
  const [s, w] = a.toLL(-VIEW - STEP / 2, -VIEW - STEP / 2), [n, e] = a.toLL(VIEW + STEP / 2, VIEW + STEP / 2);

  // Shaded: the land that drains to the spot
  const cv = document.createElement('canvas');
  cv.width = cv.height = (N - 2 * VM) * 4;
  const g2 = cv.getContext('2d');
  g2.filter = 'blur(3px)';
  g2.fillStyle = 'rgba(250, 204, 21, 0.5)';
  a.inArea.forEach((v, k) => { if (v && inView(k)) g2.fillRect(((k % N) - VM) * 4, (((k / N) | 0) - VM) * 4, 4, 4); });
  L.imageOverlay(cv.toDataURL(), [[s, w], [n, e]], { interactive: false, opacity: 0.85 }).addTo(grp);

  // Water table contours (height above sea level)
  const vals = Array.from(a.h).filter((v, k) => Number.isFinite(v) && inView(k)), lo = Math.min(...vals), hi = Math.max(...vals);
  const step = [1, 2, 5, 10, 20, 25, 50, 100].find(x => (hi - lo) / x <= 10) || 200;
  const toLLg = ([gi, gj]) => ll(gi, gj), placed = [];
  for (let lv = Math.ceil(lo / step) * step; lv <= hi; lv += step) {
    const segs = contour(a.h, N, lv).filter(([p, q]) => gIn(p) && gIn(q));
    if (!segs.length) continue;
    L.polyline(segs.map(sg => sg.map(toLLg)), { renderer, color: '#e0f2fe', weight: 1.2, opacity: 0.85, dashArray: '4 4', interactive: false }).addTo(grp);
    const mids = segs.map(([p, q]) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]).filter(m => placed.every(o => Math.hypot(o[0] - m[0], o[1] - m[1]) > 6));
    if (!mids.length) continue;
    const c = (N - 1) / 2, m = mids.reduce((b, x) => (Math.abs(Math.hypot(x[0] - c, x[1] - c) - 12) < Math.abs(Math.hypot(b[0] - c, b[1] - c) - 12) ? x : b));
    placed.push(m);
    L.marker(toLLg(m), { interactive: false, icon: L.divIcon({ className: 'flow-lbl', html: `<span>${lv} m</span>`, iconSize: [0, 0] }) }).addTo(grp);
  }

  // Where underground water gathers: lines along the flow, wider where more land drains through
  const classes = [[20, 1.6], [80, 2.6], [300, 4]];
  classes.forEach(([min, wgt], ci) => {
    const maxA = classes[ci + 1]?.[0] ?? Infinity, segs = [];
    a.acc.forEach((v, k) => { if (v >= min && v < maxA && a.rec[k] >= 0 && inView(k) && inView(a.rec[k])) segs.push([llk(k), llk(a.rec[k])]); });
    if (!segs.length) return;
    L.polyline(segs, { renderer, color: '#082f49', weight: wgt + 2, opacity: 0.45, interactive: false, lineCap: 'round' }).addTo(grp);
    L.polyline(segs, { renderer, color: '#38bdf8', weight: wgt, opacity: 0.95, interactive: false, lineCap: 'round' }).addTo(grp);
  });

  // Arrows: which way the water table slopes, every 500 m
  const H = (i, j) => a.h[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
  const arrows = [];
  let gmax = 0;
  const pts = [];
  for (let j = VM + 3; j < N - VM - 1; j += 6) for (let i = VM + 3; i < N - VM - 1; i += 6) {
    const gx = (H(i + 1, j) - H(i - 1, j)) / (2 * STEP), gy = (H(i, j - 1) - H(i, j + 1)) / (2 * STEP), m = Math.hypot(gx, gy);
    pts.push([i, j, gx, gy, m]); gmax = Math.max(gmax, m);
  }
  for (const [i, j, gx, gy, m] of pts) {
    if (m < gmax * 0.05) continue;
    const len = 80 + 90 * Math.min(1, m / (gmax || 1)), ux = -gx / m, uy = -gy / m;
    const x = -HALF + i * STEP, y = HALF - j * STEP, x2 = x + ux * len, y2 = y + uy * len;
    const hx = x2 - ux * 32, hy = y2 - uy * 32, px = -uy * 20, py = ux * 20;
    arrows.push([a.toLL(x, y), a.toLL(x2, y2)], [a.toLL(hx + px, hy + py), a.toLL(x2, y2), a.toLL(hx - px, hy - py)]);
  }
  L.polyline(arrows, { renderer, color: '#0f172a', weight: 4, opacity: 0.5, interactive: false }).addTo(grp);
  L.polyline(arrows, { renderer, color: '#ffffff', weight: 2, opacity: 0.95, interactive: false }).addTo(grp);

  // The main line feeding the spot (yellow), and where the water goes on (dashed)
  const feedIn = a.feed.slice(Math.max(0, a.feed.findIndex(inView))), downIn = a.down.slice(0, (a.down.findIndex(k => !inView(k)) + 1 || a.down.length + 1) - 1);
  if (feedIn.length > 1) {
    const line = feedIn.map(llk);
    L.polyline(line, { renderer, color: '#422006', weight: 7, opacity: 0.55, interactive: false }).addTo(grp);
    L.polyline(line, { renderer, color: '#facc15', weight: 4, interactive: false }).addTo(grp);
  }
  if (downIn.length > 1) L.polyline(downIn.map(llk), { renderer, color: '#facc15', weight: 3, dashArray: '2 7', interactive: false }).addTo(grp);
  L.circleMarker([a.lat, a.lon], { renderer, radius: 11, color: '#facc15', weight: 3, fill: false, interactive: false }).addTo(grp);
  L.rectangle([[s, w], [n, e]], { renderer, color: '#fff', weight: 1, dashArray: '6 6', fill: false, interactive: false }).addTo(grp);
  grp.addTo(map);
  return { grp, bounds: L.latLngBounds([[s, w], [n, e]]) };
}

function summaryHtml(a, title) {
  const ha = a.areaHa, ac = ha * 2.471, where = a.hollow ? 'hollow' : ha <= 3 ? 'ridge' : ha >= 60 ? 'valley' : 'slope';
  const lines = [];
  const toward = a.flowDeg == null ? '' : `<b>${dirName(a.flowDeg)}</b>`;
  lines.push(a.hollow
    ? `This spot is in a <b>hollow</b> of the water table, where underground water from all around gathers (like under a tank bed)${toward ? `; when it fills, the water spills on toward the ${toward}` : ''}.`
    : a.perKm < 1 ? `The water table is almost <b>flat</b> here, so underground water moves very slowly${toward ? `, toward the ${toward}` : ''}.`
      : `Underground water here moves toward the ${toward}; the water table drops about <b>${a.perKm.toFixed(a.perKm < 10 ? 1 : 0)} m per km</b>.`);
  if (where === 'ridge') lines.push('This spot is on <b>high ground</b>: underground water flows away from it on most sides, so only rain falling close by feeds it. Bores on high ground usually give less water and dry up sooner.');
  else lines.push(`Water reaching this spot soaks in over about <b>${ha < 100 ? Math.round(ha) : Math.round(ha / 10) * 10} ha</b> (${Math.round(ac)} acres) of land${a.fromDeg != null ? `, mostly to the <b>${dirName(a.fromDeg)}</b>` : ''}, up to ${a.farM >= 1000 ? `${(a.farM / 1000).toFixed(1)} km` : `${Math.round(a.farM / 10) * 10} m`} away${a.edge ? ' – and more beyond the map' : ''} (yellow shading). ${where === 'valley' ? 'It sits in a <b>valley</b> where underground water from a large area gathers – usually the better place for borewells.' : where === 'hollow' ? 'Spots where water gathers are usually the better places for borewells.' : 'It is on a <b>slope</b>: water from the land above passes through on its way downhill.'}`);
  if (where !== 'ridge') lines.push('Rain soaking into the shaded land feeds this spot. Farm ponds, recharge pits or check dams there – best on the yellow line, close to the spot – put water back where this bore can use it.');
  if (a.regional) lines.push(`Across the wider area (${a.regional.n} govt wells within 10 km), the water table slopes down toward the <b>${dirName(a.regional.deg)}</b>, about ${a.regional.perKm.toFixed(1)} m per km.`);
  lines.push(`Ground here is about ${Math.round(a.groundHere)} m above sea level; the water table about ${Math.round(a.tableHere)} m.`);
  const key = (sw, t) => `<div class="flow-k"><span class="sw" style="${sw}"></span><span>${t}</span></div>`;
  return `<div class="sh-head"><h2>Underground water flow<span class="sub">${esc(title)}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="flow-sum">${lines.map(t => `<p>${t}</p>`).join('')}</div>
    <div class="flow-keys">
      ${key('background:#fff;height:3px;box-shadow:0 0 0 1px #0f172a', 'Arrows – which way underground water moves')}
      ${key('background:#38bdf8;height:4px', 'Blue lines – where underground water gathers (wider = more land drains through)')}
      ${key('background:#facc15;height:4px', 'Yellow line – the main path feeding this spot; dotted – where it goes on')}
      ${key('background:rgba(250,204,21,.45)', 'Shaded – land whose rain soaks in and flows to this spot')}
      ${key('border-top:1.5px dashed #7dd3fc;height:0', 'Dashed lines – height of the water table (m above sea level)')}
    </div>
    <p class="small muted">How it is worked out: in hard rock the water table follows the land, more gently. Ground height (SRTM via AWS Terrain Tiles, ~30 m) is smoothed over about 500 m, and the depth to water from ${a.stations ? `${a.stations} nearby govt ${a.usedDug ? 'open ' : ''}wells` : 'nearby wells (none within 15 km – the land alone was used)'} is taken off it. This is the shallow water. Deep cracks (300–800 ft) can bring water from farther away along crack lines that no public map shows.</p>
    <div class="row"><button class="btn" data-a="fit">${icon('target')} Show whole area</button><button class="btn water" data-a="close2">Done</button></div>`;
}

/**
 * Show the underground water flow around a spot on the map, with a summary in the sheet. `onClose` runs when
 * the user closes it (to bring back what was in the sheet before).
 */
export async function openFlowMap(lat, lon, { title = 'This spot', onClose } = {}) {
  closeFlowMap(false);
  toast('Working out the water flow…', 4000);
  let a;
  try { a = await analyse(lat, lon); } catch (err) {
    toast(navigator.onLine ? `Could not draw the flow map: ${err.message}` : 'The flow map needs internet the first time for an area', 5000);
    return;
  }
  const d = draw(a);
  const body = sheet.show(summaryHtml(a, title), 'half');
  const fit = () => fitBounds(d.bounds, 16);
  fit();
  const bl = backLayer(() => closeFlowMap(true));
  // Anything else shown in the sheet (another well, the home list) takes the flow map off the map
  const mo = new MutationObserver(() => { if (!sheet.body.querySelector('.flow-sum')) closeFlowMap(false); });
  mo.observe(sheet.body, { childList: true });
  current = { ...d, bl, mo, onClose };
  body.querySelector('[data-a="fit"]').onclick = fit;
  body.querySelectorAll('[data-a="close"],[data-a="close2"]').forEach(b => { b.onclick = () => closeFlowMap(true); });
}

export function closeFlowMap(restore = true) {
  if (!current) return;
  const c = current; current = null;
  c.grp.remove();
  c.mo.disconnect();
  c.bl.close();
  if (restore) c.onClose?.();
}
