// Government groundwater observation wells (Tamil Nadu SW&GW Department, via the National Water Data Portal):
// a map layer coloured by depth to water, station details with a chart, and a layered depth profile for any
// point, estimated from the nearest stations. Data: data/gw-tn.json, built by tools/build_groundwater.py.
import { map, isMeasuring, enableOverlay } from './map.js';
import { panel, esc, icon, $, toast, shareOrDownload } from './ui.js';
import { haversine, fmtDist } from './geo.js';
import { getSettings } from './db.js';
import { svgToPng } from './sketch.js';

const DATA_URL = 'data/gw-tn.json';
const FT = 0.3048;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AQ = { U: 'unconfined', C: 'confined', S: 'semi-confined' };
const SEARCH_M = 15000; // look for stations within 15 km

let dataP = null, D = null, unit = 'ft';

/* ---------- Data ---------- */
export function loadStations() {
  if (!dataP) {
    dataP = (async () => {
      const r = await fetch(DATA_URL);
      if (!r.ok) throw new Error('Could not load groundwater data');
      D = parse(await r.json());
      return D;
    })().catch(e => { dataP = null; throw new Error(navigator.onLine ? e.message : 'Groundwater data needs internet the first time'); });
  }
  return dataP;
}

const mIdx = s => +s.slice(0, 4) * 12 + (+s.slice(5, 7) - 1);
export const monthName = m => `${MON[m % 12]} ${Math.floor(m / 12)}`;
const median = a => {
  if (!a.length) return null;
  const b = [...a].sort((x, y) => x - y), h = b.length >> 1;
  return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2;
};

function parse(raw) {
  const m0 = mIdx(raw.m0), lastM = mIdx(raw.last);
  // The source cuts rock names at 50 characters, e.g. "Acidic Rocks (Pegmatite, Granite, Syenite, Rhyolit"
  raw.rocks = raw.rocks.map(r => (r.includes('(') && !r.includes(')') ? `${r.trim()}…)` : r));
  const stations = raw.s.map(a => {
    const [code, name, village, di, lat, lon, ti, depthDm, aq, ri, src, off, lv] = a;
    const tidy = t => (t || '').replace(/[.\s]+$/, '');
    const s = {
      code, name: tidy(name), village: tidy(village), district: raw.districts[di], lat, lon, type: raw.types[ti],
      depth: depthDm == null ? null : depthDm / 10, aq, rock: raw.rocks[ri], src,
      first: m0 + off, levels: lv.map(v => (v == null ? null : v / 10)),
    };
    return Object.assign(s, stationStats(s, lastM));
  });
  return { stations, lastM, built: raw.built };
}

/** Typical shallowest/deepest level, driest month, trend. Levels are metres below ground. */
export function stationStats(s, lastM) {
  const pts = [];
  s.levels.forEach((v, i) => { if (v != null) pts.push([s.first + i, v]); });
  const latest = pts.length ? { m: pts[pts.length - 1][0], v: pts[pts.length - 1][1] } : null;
  const win = (from, to) => pts.filter(([m]) => m > lastM - from && m <= lastM - to).map(p => p[1]);
  // Each of the last 3 years: the shallowest and deepest reading; then the median across years. Using each
  // year's own extremes (not fixed months) follows the local monsoon, which differs across Tamil Nadu.
  const hi = [], lo = [];
  for (let y = 0; y < 3; y++) {
    const w = win(12 * (y + 1), 12 * y);
    if (w.length >= 4) { hi.push(Math.min(...w)); lo.push(Math.max(...w)); }
  }
  const five = win(60, 0);
  // Trend: slope of each calendar year's median level (m per year; positive = water getting deeper)
  const byYear = {};
  pts.forEach(([m, v]) => (byYear[Math.floor(m / 12)] ||= []).push(v));
  const yrs = Object.entries(byYear).filter(([, v]) => v.length >= 4).map(([y, v]) => [+y, median(v)]);
  let trend = null;
  if (yrs.length >= 4) {
    const n = yrs.length, mx = yrs.reduce((t, p) => t + p[0], 0) / n, my = yrs.reduce((t, p) => t + p[1], 0) / n;
    const sxx = yrs.reduce((t, p) => t + (p[0] - mx) ** 2, 0);
    trend = sxx ? yrs.reduce((t, p) => t + (p[0] - mx) * (p[1] - my), 0) / sxx : null;
  }
  const dug = /dug/i.test(s.type || '');
  // A dug well that is dry reads (about) its own depth: the water was at least that deep.
  const dry = dug && s.depth ? win(36, 0).filter(v => v >= s.depth - 0.3).length : 0;
  return {
    latest, high: median(hi), low: median(lo), deep5: five.length ? Math.max(...five) : null,
    trend, dug, dry, recent: !!latest && latest.m >= lastM - 18,
  };
}

/* ---------- Units & colours ---------- */
async function refreshUnit() { unit = (await getSettings()).depthUnit === 'm' ? 'm' : 'ft'; }
export const fmtDepth = (m, u = unit) => (m == null ? '–' : u === 'm' ? `${m < 10 ? m.toFixed(1) : Math.round(m)} m` : `${Math.round(m / FT)} ft`);
const fmtRate = m => (unit === 'm' ? `${Math.abs(m).toFixed(2)} m` : `${(Math.abs(m) / FT).toFixed(1)} ft`);
export function trendText(t) {
  if (t == null) return 'not enough readings';
  if (Math.abs(t) < 0.15) return 'steady';
  return `${t > 0 ? 'falling' : 'rising'} ~${fmtRate(t)} a year`;
}
/** "Acidic Rocks (Pegmatite, Granite, …)" → "Acidic Rocks", short enough for one line of the drawing. */
const shortRock = r => { const s = r.split('(')[0].trim(); return s.length > 30 ? `${s.slice(0, 29)}…` : s; };
const HARD = /gneiss|charnockite|granite|basement|schist|quartzite|pegmatite|khondalite|syenite|basalt|phyllite|crystalline|acidic|basic|ultrabasic|anorthosite|migmatite/i;
export const isHardRock = rock => HARD.test(rock || '');

const SCALE = [[3, '#1e40af'], [6, '#2563eb'], [10, '#0891b2'], [20, '#ca8a04'], [40, '#ea580c'], [Infinity, '#dc2626']];
export const levelColor = v => (v == null ? '#9ca3af' : SCALE.find(([t]) => v <= t)[1]);
const stationColor = s => (s.latest && s.latest.m >= D.lastM - 6 ? levelColor(s.latest.v) : '#9ca3af');

export function gwLegendHtml() {
  let lo = 0;
  const rows = SCALE.map(([t, c]) => {
    const label = t === Infinity ? `deeper than ${fmtDepth(lo)}` : lo === 0 ? `up to ${fmtDepth(t)}` : `${fmtDepth(lo).replace(/ (ft|m)$/, '')}–${fmtDepth(t)}`;
    lo = t;
    return `<div class="gw-key"><span style="background:${c}"></span>${label}</div>`;
  });
  return `<div class="gw-scale">${rows.join('')}<div class="gw-key"><span style="background:#9ca3af"></span>no recent reading</div></div>
    <p class="note">Each dot is a government observation well. Colour = how far below ground the water stood at the latest reading${D ? ` (${monthName(D.lastM)})` : ''}. Tap a dot for its 6-year record.</p>`;
}

/* ---------- Map layer ---------- */
export function gwLayer() {
  const renderer = L.canvas({ padding: 0.4 });
  const lg = L.layerGroup([], { attribution: 'Water levels © TN SW&GW Dept / NWDP' });
  let built = false, op = 1;
  const radius = () => { const z = map.getZoom(); return z < 9 ? 3.5 : z < 12 ? 5 : z < 15 ? 7 : 9; };
  const resize = () => { const r = radius(); lg.eachLayer(m => m.setRadius(r)); };
  lg.on('add', async () => {
    map.on('zoomend', resize);
    if (built) return;
    built = true;
    try {
      await refreshUnit();
      const d = await loadStations();
      for (const s of d.stations) {
        const m = L.circleMarker([s.lat, s.lon], { renderer, radius: radius(), color: '#fff', weight: 1.5, opacity: op, fillColor: stationColor(s), fillOpacity: op });
        m.on('click', e => {
          L.DomEvent.stopPropagation(e);
          if (isMeasuring() || !$('#crosshair').hidden) { map.fire('click', { latlng: e.latlng }); return; }
          showStation(s);
        });
        lg.addLayer(m);
      }
    } catch (e) { built = false; toast(e.message, 3500); }
  });
  lg.on('remove', () => map.off('zoomend', resize));
  lg.setOpacity = v => { op = v; lg.eachLayer(m => m.setStyle({ opacity: v, fillOpacity: v })); return lg; };
  return lg;
}

/* ---------- Station details ---------- */
export async function showStation(s) {
  await refreshUnit();
  const pn = panel({
    title: s.name || s.code,
    body: `<div class="small muted">${esc([s.village, s.district].filter(Boolean).join(' · '))} · govt observation well ${esc(s.code)}</div>
      <div class="grid3" style="margin-top:10px">
        <div class="stat"><b>${fmtDepth(s.latest?.v)}</b><small>${s.latest ? `latest · ${monthName(s.latest.m)}` : 'no reading'}</small></div>
        <div class="stat"><b>${fmtDepth(s.high)}</b><small>after rains</small></div>
        <div class="stat"><b>${fmtDepth(s.low)}</b><small>summer</small></div></div>
      <div class="section-title">Depth to water since ${monthName(s.first)}</div>
      ${chartSvg(s)}
      <dl class="kv card">
        <dt>Well</dt><dd>${esc(s.type || '–')}${s.depth ? `, ${fmtDepth(s.depth)} deep` : ''}</dd>
        <dt>Rock</dt><dd>${esc(s.rock || '–')}${s.aq ? ` · ${AQ[s.aq]} aquifer` : ''}</dd>
        <dt>Driest month, 5 yrs</dt><dd>${fmtDepth(s.deep5)}</dd>
        <dt>Trend</dt><dd>${trendText(s.trend)}</dd>
        ${s.dry ? `<dt>Went dry</dt><dd>${s.dry} month${s.dry > 1 ? 's' : ''} in the last 3 years</dd>` : ''}
        <dt>Readings</dt><dd>${s.src === 't' ? 'Automatic sensor, monthly' : 'Manual, monthly'}</dd>
        <dt>Lat, Lon</dt><dd class="mono">${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}</dd>
      </dl>
      <p class="note">Depth to water = how far below ground the water stood in this government well. “After rains” and “summer” are the typical shallowest and deepest levels of the last 3 years. Source: Tamil Nadu SW&GW Department via the National Water Data Portal.</p>`,
    foot: `<button class="btn" data-a="maps">${icon('pin')} Google Maps</button><button class="btn water" data-a="profile">${icon('drop')} Depth profile here</button>`,
  });
  $('[data-a="maps"]', pn.el).onclick = () => window.open(`https://www.google.com/maps?q=${s.lat},${s.lon}`, '_blank');
  $('[data-a="profile"]', pn.el).onclick = () => openProfile(s.lat, s.lon, { title: `Water depth at ${s.name || s.code}` });
}

function chartSvg(s) {
  const pts = [];
  s.levels.forEach((v, i) => { if (v != null) pts.push([s.first + i, v]); });
  if (pts.length < 2) return '<p class="hint">Not enough readings for a chart.</p>';
  const W = 340, H = 150, L0 = 44, R = 8, T = 10, B = 22;
  const m0 = pts[0][0], m1 = pts[pts.length - 1][0];
  const vs = pts.map(p => p[1]);
  const vmin = Math.max(0, Math.min(...vs)), vmax = Math.max(...vs, vmin + 1);
  const X = m => L0 + ((m - m0) / Math.max(1, m1 - m0)) * (W - L0 - R);
  const Y = v => T + ((v - vmin) / (vmax - vmin)) * (H - T - B); // deeper = lower
  let d = '', prev = null;
  for (const [m, v] of pts) { d += `${prev == null || m - prev > 2 ? 'M' : 'L'}${X(m).toFixed(1)},${Y(v).toFixed(1)} `; prev = m; }
  const years = [];
  for (let y = Math.ceil(m0 / 12); y * 12 <= m1; y++) years.push(y);
  const ref = (v, c) => (v == null ? '' : `<line x1="${L0}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" stroke="${c}" stroke-dasharray="4 3" stroke-width="1.2"/>`);
  return `<svg class="gw-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Depth to water over time">
    <rect x="${L0}" y="${T}" width="${W - L0 - R}" height="${H - T - B}" fill="#f1f5f9"/>
    ${years.map(y => `<line x1="${X(y * 12).toFixed(1)}" x2="${X(y * 12).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="#dbe2ea"/><text x="${X(y * 12).toFixed(1)}" y="${H - 7}" font-size="10" text-anchor="middle" fill="#64748b">${y}</text>`).join('')}
    ${ref(s.high, '#2563eb')}${ref(s.low, '#ea580c')}
    <path d="${d}" fill="none" stroke="#0369a1" stroke-width="2"/>
    ${pts.map(([m, v]) => `<circle cx="${X(m).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="1.8" fill="#0369a1"/>`).join('')}
    <text x="${L0 - 5}" y="${T + 9}" font-size="10" text-anchor="end" fill="#64748b">${fmtDepth(vmin)}</text>
    <text x="${L0 - 5}" y="${H - B}" font-size="10" text-anchor="end" fill="#64748b">${fmtDepth(vmax)}</text>
  </svg>
  <div class="small muted gw-chart-key"><span><i style="border-color:#2563eb"></i>after rains</span><span><i style="border-color:#ea580c"></i>summer</span><span>lower on the chart = deeper</span></div>`;
}

/* ---------- Estimate at a point ---------- */
/** Inverse-distance blend of the nearest recent stations (up to 4 within 15 km). Returns null if none. */
export async function estimateAt(lat, lon) {
  await refreshUnit();
  const d = await loadStations();
  const near = [];
  for (const s of d.stations) {
    if (!s.recent || s.high == null) continue;
    const dist = haversine([lat, lon], [s.lat, s.lon]);
    if (dist <= SEARCH_M) near.push({ s, d: dist });
  }
  if (!near.length) return null;
  near.sort((a, b) => a.d - b.d);
  // Up to 4 stations within 6 km (or 2.5× the nearest, if that is farther). Weights fall with distance²,
  // so the nearest well dominates and the others mostly widen the range.
  const picks = near.filter(x => x.d <= Math.max(6000, near[0].d * 2.5)).slice(0, 4);
  const wt = p => 1 / Math.max(p.d, 300) ** 2;
  const wavg = (get, list = picks) => {
    let t = 0, w = 0;
    for (const p of list) { const v = get(p.s); if (v == null) continue; t += v * wt(p); w += wt(p); }
    return w ? t / w : null;
  };
  const mode = key => {
    const c = {};
    for (const p of picks) if (p.s[key]) c[p.s[key]] = (c[p.s[key]] || 0) + wt(p);
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  const bores = picks.filter(p => p.s.depth && !p.s.dug).map(p => p.s.depth);
  const anyDepth = picks.map(p => p.s.depth || 0);
  const high = wavg(s => s.high), low = Math.max(wavg(s => s.low), high);
  const fresh = picks.filter(p => p.s.latest && p.s.latest.m >= d.lastM - 2);
  const within8 = picks.filter(p => p.d <= 8000).length;
  return {
    lat, lon, picks, lastM: d.lastM, high, low,
    deep5: Math.max(wavg(s => s.deep5) ?? low, low),
    latest: fresh.length ? wavg(s => s.latest.v, fresh) : null,
    reach: bores.length ? Math.max(...bores) : Math.max(...anyDepth) || null,
    rock: mode('rock'), aq: mode('aq'), trend: wavg(s => s.trend),
    nearest: picks[0].d, far: picks[picks.length - 1].d,
    conf: picks[0].d <= 3000 && within8 >= 2 ? 'Good' : picks[0].d <= 8000 ? 'Fair' : 'Low',
    dryDug: picks.filter(p => p.s.dry).length,
  };
}

/** Compact record of an estimate, stored with a site check (metres). */
export const estimateSnapshot = e => e && {
  high: +e.high.toFixed(2), low: +e.low.toFixed(2), deep5: +e.deep5.toFixed(2), reach: e.reach, trend: e.trend == null ? null : +e.trend.toFixed(3),
  rock: e.rock, conf: e.conf, n: e.picks.length, nearest: Math.round(e.nearest), asOf: monthName(e.lastM),
};

export function summaryHtml(e) {
  const t = e.trend == null || Math.abs(e.trend) < 0.15 ? '' : ` The water table is <b>${e.trend > 0 ? 'falling' : 'rising'}</b> by about ${fmtRate(e.trend)} a year.`;
  return `<p class="gw-sum">Water stands about <b>${fmtDepth(e.high)}</b> below ground after the rains and <b>${fmtDepth(e.low)}</b> in summer.${e.deep5 > e.low + 0.5 ? ` In the driest month of the last 5 years it went down to <b>${fmtDepth(e.deep5)}</b>.` : ''}${t}</p>
    <div class="small muted">From ${e.picks.length} government well${e.picks.length > 1 ? 's' : ''} within ${fmtDist(e.far)} (nearest ${fmtDist(e.nearest)}) · coverage: <b class="conf-${e.conf.toLowerCase()}">${e.conf}</b> · readings to ${monthName(e.lastM)}</div>`;
}

/* ---------- Layered depth profile ---------- */
const NICE = { ft: [20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000], m: [5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 700] };
const TICKS = { ft: [0, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 750, 1000, 1500, 2000], m: [0, 2, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 500, 700] };
const toUnit = m => (unit === 'm' ? m : m / FT), fromUnit = v => (unit === 'm' ? v : v * FT);

/**
 * SVG cross-section of the ground at a point: dry zone, seasonal zone, drought zone, wet-all-year zone down to
 * the deepest nearby govt well, and unknown rock below. `bores` = your own nearby borewells
 * [{code, depth, first, swl}] in metres, drawn alongside as pipes. Depth scale is square-root so the
 * shallow zones stay readable next to deep borewells.
 */
export function profileSvg(e, bores = []) {
  const W = 360, H = 450, top = 36, bot = 50, axisX = 44, colX = 52, colW = 100, colR = colX + colW, labX = colR + 14;
  const k = Math.random().toString(36).slice(2, 7);
  bores = bores.slice(0, 2);
  const ownMax = Math.max(0, ...bores.map(b => b.depth || 0));
  const known = Math.max(e.reach || 0, e.deep5);
  const want = toUnit(Math.max(known * 1.2, e.deep5 * 1.6, ownMax * 1.06, 12));
  const dmax = fromUnit(NICE[unit].find(v => v >= want) || Math.ceil(want / 500) * 500);
  const ph = H - top - bot;
  const Y = d => top + ph * Math.sqrt(Math.min(Math.max(0, d), dmax) / dmax);
  const hard = isHardRock(e.rock);
  const zone = (d0, d1, fill, text, tc) => {
    if (d1 <= d0) return '';
    const y0 = Y(d0), y1 = Y(d1), h = y1 - y0;
    return `<rect x="${colX}" y="${y0.toFixed(1)}" width="${colW}" height="${h.toFixed(1)}" fill="${fill}"/>` +
      (text && h >= 16 ? `<text x="${colX + colW / 2}" y="${(y0 + h / 2 + 4).toFixed(1)}" font-size="11" font-weight="600" text-anchor="middle" fill="${tc}">${text}</text>` : '');
  };
  const wetEnd = Math.max(e.reach || 0, e.deep5);
  const zones = [
    zone(0, e.high, `url(#soil${k})`, 'Dry', '#6b5427'),
    zone(e.high, e.low, `url(#season${k})`, 'Seasonal', '#0c4a6e'),
    zone(e.low, e.deep5, `url(#drought${k})`, 'Drought', '#0c4a6e'),
    zone(e.deep5, wetEnd, '#2f7fc1', 'Wet all year', '#fff'),
    zone(wetEnd, dmax, `url(#rock${k})`, hard ? 'Cracks only?' : 'Unknown', '#374151'),
  ].join('');

  // Depth axis
  const ticks = [];
  let lastY = -99;
  for (const v of TICKS[unit]) {
    const dm = fromUnit(v);
    if (dm > dmax + 1e-6) break;
    const y = Y(dm);
    if (y - lastY < 15 && v !== 0) continue;
    lastY = y;
    ticks.push(`<line x1="${axisX - 3}" x2="${axisX}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#64748b"/><text x="${axisX - 5}" y="${(y + 3.5).toFixed(1)}" font-size="10" text-anchor="end" fill="#475569">${v}</text>`);
  }

  // Level labels on the right, pushed apart so they never overlap
  const labels = [
    { d: e.high, t: `After rains ~${fmtDepth(e.high)}`, c: '#1d4ed8' },
    { d: e.low, t: `Summer ~${fmtDepth(e.low)}`, c: '#c2410c' },
    e.deep5 > e.low + 0.5 ? { d: e.deep5, t: `Driest, 5 yrs: ${fmtDepth(e.deep5)}`, c: '#b91c1c' } : null,
    e.latest != null ? { d: e.latest, t: `Now (${monthName(e.lastM)}): ${fmtDepth(e.latest)}`, c: '#0f766e', now: true } : null,
    e.reach && e.reach > e.deep5 ? { d: e.reach, t: `Govt wells go to ${fmtDepth(e.reach)}`, c: '#1e3a5f' } : null,
  ].filter(Boolean).sort((a, b) => a.d - b.d);
  let ly = -99;
  const lab = labels.map(l => {
    const y = Y(l.d), yl = Math.min(Math.max(y, ly + 14), H - bot - 2);
    ly = yl;
    return `<path d="M${colR},${y.toFixed(1)} L${colR + 6},${y.toFixed(1)} L${labX - 3},${yl.toFixed(1)}" stroke="${l.c}" fill="none" stroke-width="1"/>
      <line x1="${colX}" x2="${colR}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${l.c}" stroke-width="${l.now ? 2 : 1.3}" ${l.now ? '' : 'stroke-dasharray="5 3"'}/>
      <text x="${labX}" y="${(yl + 3.5).toFixed(1)}" font-size="11" fill="${l.c}" font-weight="${l.now ? 700 : 600}">${esc(l.t)}</text>`;
  }).join('');
  const nowMark = e.latest != null ? `<path d="M${colX + colW / 2 - 6},${(Y(e.latest) - 9).toFixed(1)} h12 l-6,8 z" fill="#0f766e" stroke="#fff" stroke-width="1"/>` : '';

  // Your own borewells as pipes on the far right
  const ownX0 = W - 16 - (bores.length - 1) * 30;
  const own = bores.map((b, i) => {
    const x = ownX0 + i * 30, yb = Y(b.depth || 0);
    return `<rect x="${x - 3.5}" y="${top}" width="7" height="${(yb - top).toFixed(1)}" fill="#e5e7eb" stroke="#475569" stroke-width="1"/>
      ${b.first ? `<circle cx="${x}" cy="${Y(b.first).toFixed(1)}" r="4.5" fill="#0ea5e9" stroke="#fff" stroke-width="1"/>` : ''}
      ${b.swl ? `<path d="M${x - 5},${(Y(b.swl) - 4).toFixed(1)} h10 l-5,7 z" fill="#1d4ed8" stroke="#fff" stroke-width="1"/>` : ''}
      <text x="${x}" y="${(Math.min(yb + 12, H - bot + 12)).toFixed(1)}" font-size="9.5" text-anchor="middle" fill="#334155" font-weight="600">${esc(b.code || '')}</text>`;
  }).join('');

  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water depth profile: ${esc(`after rains ${fmtDepth(e.high)}, summer ${fmtDepth(e.low)}`)}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
    <defs>
      <pattern id="soil${k}" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#ecdcb4"/><circle cx="2" cy="2" r="1" fill="#b5975a"/><circle cx="6.5" cy="6.5" r="1" fill="#b5975a"/></pattern>
      <pattern id="season${k}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#d8edfb"/><rect width="2.2" height="7" fill="#93c5ea"/></pattern>
      <pattern id="drought${k}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="7" height="7" fill="#b9dbf3"/><rect width="2.2" height="7" fill="#6aa9da"/></pattern>
      <pattern id="rock${k}" width="26" height="16" patternUnits="userSpaceOnUse"><rect width="26" height="16" fill="#c3c8cf"/><path d="M0 11 L7 7 L12 10 L18 5 L26 8" stroke="#8d949e" fill="none" stroke-width="1.1"/></pattern>
    </defs>
    <rect width="${W}" height="${H}" fill="#fff"/>
    <text x="${axisX - 5}" y="${top - 20}" font-size="10" text-anchor="end" fill="#475569">${unit}</text>
    <text x="${colX + colW / 2}" y="${top - 18}" font-size="11" text-anchor="middle" fill="#166534" font-weight="700">Ground level</text>
    ${bores.length ? `<text x="${W - 8}" y="${top - 18}" font-size="10" text-anchor="end" fill="#334155" font-weight="600">Your bores</text>` : ''}
    ${zones}
    <rect x="${colX}" y="${top - 5}" width="${colW}" height="5" fill="#4d7c0f"/>
    <rect x="${colX}" y="${top}" width="${colW}" height="${ph}" fill="none" stroke="#334155" stroke-width="1"/>
    <line x1="${axisX}" x2="${axisX}" y1="${top}" y2="${H - bot}" stroke="#64748b"/>
    ${ticks.join('')}${lab}${nowMark}${own}
    <text x="${colX}" y="${H - bot + 20}" font-size="11.5" fill="#1f2937" font-weight="600">${esc(e.rock ? `Rock: ${shortRock(e.rock)}` : 'Rock type not recorded')}${e.aq ? ` · ${AQ[e.aq]}` : ''}</text>
    <text x="${colX}" y="${H - bot + 36}" font-size="9.5" fill="#64748b">Govt wells within ${esc(fmtDist(e.far))} · depth scale stretched near the top</text>
  </svg>`;
}

function profileLegend(e, bores) {
  const hard = isHardRock(e.rock);
  const row = (sw, t) => `<div class="gw-zone"><span class="sw" style="${sw}"></span><div>${t}</div></div>`;
  return `<div class="gw-zones">
    ${row('background:#ecdcb4', `<b>Dry</b> – above the water table even after the rains.`)}
    ${row('background:repeating-linear-gradient(45deg,#d8edfb 0 4px,#93c5ea 4px 6px)', `<b>Seasonal</b> – the water table rises here after the monsoon and drops back in summer. A pump set in this band will run dry in summer.`)}
    ${e.deep5 > e.low + 0.5 ? row('background:repeating-linear-gradient(-45deg,#b9dbf3 0 4px,#6aa9da 4px 6px)', `<b>Drought</b> – how far it fell in the driest month of the last 5 years.`) : ''}
    ${(e.reach || 0) > e.deep5 ? row('background:#2f7fc1', `<b>Wet all year</b> – below the lowest level seen; nearby government wells (to ${fmtDepth(e.reach)}) had water here every month.`) : ''}
    ${row('background:#c3c8cf', hard
      ? `<b>Below that: no government readings.</b> In hard rock like ${esc(e.rock)}, water comes only from cracks (fractures). Their depth varies from spot to spot – a resistivity survey or nearby drilling records are the only guide.`
      : `<b>Below that: no government readings.</b> In ${esc(e.rock || 'this formation')}, water-bearing layers can continue deeper.`)}
    ${row('background:#0f766e;clip-path:polygon(0 0,100% 0,50% 90%)', `<b>Now</b> – latest reading blended from the nearby wells.`)}
    ${bores.length ? row('background:#e5e7eb;border:1px solid #475569', `<b>Your bores</b> – drilled depth; <span style="color:#0ea5e9">●</span> where water was first found, <span style="color:#1d4ed8">▼</span> water level you recorded.`) : ''}
  </div>`;
}

export async function openProfile(lat, lon, { title = 'Water depth here', bores = [] } = {}) {
  await refreshUnit();
  const pn = panel({
    title,
    body: `<div class="loading"><span class="spinner"></span> Reading nearby government wells…</div>`,
    foot: `<button class="btn" data-a="map">${icon('layers')} Govt wells on map</button><button class="btn water" data-a="share" disabled>${icon('share')} Share image</button>`,
  });
  $('[data-a="map"]', pn.el).onclick = () => { pn.close(); enableOverlay('gwlevels'); map.setView([lat, lon], Math.min(Math.max(map.getZoom(), 12), 13)); };
  let e;
  try { e = await estimateAt(lat, lon); }
  catch (err) { pn.body.innerHTML = `<p class="note warn">${esc(err.message)}</p>`; return; }
  if (!e) {
    pn.body.innerHTML = `<p class="note">No government observation well with recent readings within ${SEARCH_M / 1000} km of this point. Tap <b>Govt wells on map</b> to see the nearest ones.</p>`;
    return;
  }
  const svg = profileSvg(e, bores);
  pn.body.innerHTML = `${summaryHtml(e)}
    <div class="gw-profile">${svg}</div>
    ${profileLegend(e, bores)}
    <div class="section-title">Government wells used</div>
    <ul class="list">${e.picks.map(({ s, d }) => `<li data-code="${esc(s.code)}"><span class="swatch" style="background:${stationColor(s)}"></span>
      <div class="grow"><div class="t">${esc(s.name || s.code)}</div><div class="s">${esc(s.type || '')}${s.depth ? `, ${fmtDepth(s.depth)} deep` : ''}</div>
        <div class="s">Water ${fmtDepth(s.high).replace(/ (ft|m)$/, '')}–${fmtDepth(s.low)} through the year</div></div>
      <div class="r">${fmtDist(d)}</div></li>`).join('')}</ul>
    ${e.dryDug ? `<p class="note">${e.dryDug} nearby dug well${e.dryDug > 1 ? 's' : ''} went dry in the last 3 years, so the summer level was at least that deep there.</p>` : ''}
    <p class="note warn">This shows where water <b>stands</b> in government wells nearby, not a promise of where a new borewell will strike water. Water levels change over short distances in hard rock. Use it with your own and your neighbours' borewell records, and get a resistivity survey before drilling.</p>`;
  pn.body.querySelectorAll('li[data-code]').forEach(li => li.onclick = () => showStation(e.picks.find(p => p.s.code === li.dataset.code).s));
  const sh = $('[data-a="share"]', pn.el);
  sh.disabled = false;
  sh.onclick = async () => {
    try {
      const file = await svgToPng(svg, 'water-depth-profile.png', 1080, 1350);
      shareOrDownload({ title, text: `${title}: after rains ${fmtDepth(e.high)}, summer ${fmtDepth(e.low)} (govt wells within ${fmtDist(e.far)}, ${monthName(e.lastM)})`, file });
    } catch { toast('Could not make the image'); }
  };
}
