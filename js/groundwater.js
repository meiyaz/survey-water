// Government groundwater observation wells (Tamil Nadu SW&GW Department, via the National Water Data Portal):
// a map layer coloured by depth to water, station details with a chart, and a layered depth profile for any
// point, estimated from the nearest stations. Data: data/gw-tn.json, built by tools/build_groundwater.py.
import { map, isMeasuring, enableOverlay } from './map.js';
import { panel, esc, icon, $, toast, shareOrDownload } from './ui.js';
import { haversine, fmtDist } from './geo.js';
import { getSettings, saveSettings } from './db.js';
import { svgToPng } from './sketch.js';

const DATA_URL = 'data/gw-tn.json';
const FT = 0.3048;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const AQ = { U: 'unconfined', C: 'confined', S: 'semi-confined' };
const SEARCH_M = 15000; // look for stations within 15 km

// drillPref: how deep to draw the profile (m), 0 = auto; scaleMode: 'true' depth scale or 'stretch' (square root)
let dataP = null, D = null, unit = 'ft', drillPref = 0, scaleMode = 'true';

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
async function refreshUnit() {
  const st = await getSettings();
  unit = st.depthUnit === 'm' ? 'm' : 'ft';
  drillPref = +st.profileM || 0;
  scaleMode = st.profileScale === 'stretch' ? 'stretch' : 'true';
}
export const fmtDepth = (m, u = unit) => (m == null ? '–' : u === 'm' ? `${m < 10 ? m.toFixed(1) : Math.round(m)} m` : `${Math.round(m / FT)} ft`);
const fmtRate = m => (unit === 'm' ? `${Math.abs(m).toFixed(2)} m` : `${(Math.abs(m) / FT).toFixed(1)} ft`);
export function trendText(t) {
  if (t == null) return 'not enough readings';
  if (Math.abs(t) < 0.15) return 'steady';
  return `${t > 0 ? 'falling' : 'rising'} ~${fmtRate(t)} a year`;
}
/** "Acidic Rocks (Pegmatite, Granite, …)" → "Acidic Rocks", short enough for one line of the drawing. */
const shortRock = r => { const s = r.split('(')[0].trim(); return s.length > 24 ? `${s.slice(0, 23)}…` : s; };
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
    <p class="note">Each dot is a government observation well. Colour = how far below ground the water stood at the latest reading${D ? ` (${monthName(D.lastM)})` : ''}. <b>Dark ring</b> = borewell, where water often stands much deeper than in open wells (white ring). Tap a dot for its 6-year record.</p>`;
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
        const m = L.circleMarker([s.lat, s.lon], { renderer, radius: radius(), color: s.dug ? '#fff' : '#111827', weight: s.dug ? 1.5 : 2, opacity: op, fillColor: stationColor(s), fillOpacity: op });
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
/**
 * Inverse-distance blend of the nearest stations in `near` (sorted by distance): up to 4 within `within`
 * metres, or 2.5× the nearest if that is farther. Weights fall with distance², so the nearest well dominates
 * and the others mostly widen the range.
 */
function blend(near, lastM, within) {
  const picks = near.filter(x => x.d <= Math.max(within, near[0].d * 2.5)).slice(0, 4);
  const wt = p => 1 / Math.max(p.d, 300) ** 2;
  const wavg = (get, list = picks) => {
    let t = 0, w = 0;
    for (const p of list) { const v = get(p.s); if (v == null) continue; t += v * wt(p); w += wt(p); }
    return w ? t / w : null;
  };
  const high = wavg(s => s.high), low = Math.max(wavg(s => s.low), high);
  const fresh = picks.filter(p => p.s.latest && p.s.latest.m >= lastM - 2);
  const bores = picks.filter(p => p.s.depth && !p.s.dug).map(p => p.s.depth);
  const any = picks.map(p => p.s.depth || 0);
  const within8 = picks.filter(p => p.d <= 8000).length;
  return {
    picks, high, low, deep5: Math.max(wavg(s => s.deep5) ?? low, low),
    latest: fresh.length ? wavg(s => s.latest.v, fresh) : null,
    reach: bores.length ? Math.max(...bores) : Math.max(...any) || null,
    trend: wavg(s => s.trend), nearest: picks[0].d, far: picks[picks.length - 1].d,
    conf: picks[0].d <= 3000 && within8 >= 2 ? 'Good' : picks[0].d <= 8000 ? 'Fair' : 'Low',
  };
}

/**
 * Water levels at a point from the nearest recent government wells (within 15 km); null if there are none.
 * Hard-rock Tamil Nadu has two layers of water: open (dug) wells show the shallow water table in the weathered
 * rock, while borewells draw on cracks deeper down, where water often stands far lower. When both kinds of
 * well are near, each layer is blended from its own kind: the top-level fields describe the open wells and
 * `deep` the borewells (`layered` true). Otherwise all nearby wells are blended together.
 */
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
  const dugN = near.filter(x => x.s.dug), boreN = near.filter(x => !x.s.dug);
  const layered = !!(dugN.length && boreN.length && dugN[0].d <= Math.max(8000, near[0].d * 2));
  const top = blend(layered ? dugN : near, d.lastM, 6000);
  let deep = null;
  if (layered) { const b = blend(boreN, d.lastM, 8000); deep = { ...b, reach: Math.max(b.reach || 0, b.deep5) }; }
  const mode = key => {
    const c = {};
    for (const p of [...top.picks, ...(deep?.picks || [])]) if (p.s[key]) c[p.s[key]] = (c[p.s[key]] || 0) + 1 / Math.max(p.d, 300) ** 2;
    return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  return { lat, lon, lastM: d.lastM, ...top, layered, deep, rock: mode('rock'), aq: mode('aq'), dryDug: top.picks.filter(p => p.s.dry).length };
}

/** Compact record of an estimate, stored with a site check (metres). */
const r2 = v => +v.toFixed(2);
export const estimateSnapshot = e => e && {
  high: r2(e.high), low: r2(e.low), deep5: r2(e.deep5), reach: e.reach, trend: e.trend == null ? null : +e.trend.toFixed(3),
  rock: e.rock, conf: e.conf, n: e.picks.length, nearest: Math.round(e.nearest), asOf: monthName(e.lastM),
  deep: e.deep && { high: r2(e.deep.high), low: r2(e.deep.low), deep5: r2(e.deep.deep5), reach: e.deep.reach, n: e.deep.picks.length, nearest: Math.round(e.deep.nearest) },
};

const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
const bare = m => fmtDepth(m).replace(/ (ft|m)$/, '');

export function summaryHtml(e) {
  const dp = e.deep;
  const t = e.trend == null || Math.abs(e.trend) < 0.15 ? '' : ` The water table is <b>${e.trend > 0 ? 'falling' : 'rising'}</b> by about ${fmtRate(e.trend)} a year.`;
  return `<p class="gw-sum">${e.layered ? 'In open wells nearby, water' : 'Water'} stands about <b>${fmtDepth(e.high)}</b> below ground after the rains and <b>${fmtDepth(e.low)}</b> in summer.${e.deep5 > e.low + 0.5 ? ` In the driest month of the last 5 years it went down to <b>${fmtDepth(e.deep5)}</b>.` : ''}${t}</p>
    ${dp ? `<p class="gw-sum">In government <b>borewells</b> nearby (up to ${fmtDepth(dp.reach)} deep), water stands at about <b>${fmtDepth(dp.high)}</b> after the rains and <b>${fmtDepth(dp.low)}</b> in summer${dp.deep5 > dp.low + 0.5 ? `, and fell to <b>${fmtDepth(dp.deep5)}</b> in the driest month of 5 years` : ''}.</p>` : ''}
    <div class="small muted">From ${plural(e.picks.length, e.layered ? 'open well' : 'government well')} within ${fmtDist(e.far)} (nearest ${fmtDist(e.nearest)})${dp ? ` and ${plural(dp.picks.length, 'borewell')} within ${fmtDist(dp.far)}` : ''} · coverage: <b class="conf-${e.conf.toLowerCase()}">${e.conf}</b> · readings to ${monthName(e.lastM)}</div>`;
}

/* ---------- Layered depth profile ---------- */
const NICE = { ft: [20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000], m: [5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 700] };
const TICKS = { ft: [0, 10, 20, 30, 50, 75, 100, 150, 200, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000], m: [0, 2, 5, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 250, 300, 400, 500, 700] };
/** Labelled tick spacing for the true depth scale: the first step that gives at most 10 labels. */
const STEPS = { ft: [10, 20, 25, 50, 100, 200, 250, 500], m: [2, 5, 10, 20, 25, 50, 100, 200] };
/** "Show to" choices in the profile (0 = auto). Every value is also in NICE, so it is drawn exactly. */
const DEPTH_CHOICES = { ft: [0, 300, 500, 800, 1000, 1500], m: [0, 100, 150, 250, 300, 500] };
const toUnit = m => (unit === 'm' ? m : m / FT), fromUnit = v => (unit === 'm' ? v : v * FT);
const AUTO_HARD_M = 600 * FT; // auto view in hard rock reaches at least 600 ft, where farm borewells go now
const Q_SHORT = { 0: 'trace', 0.5: '½ in', 1: '1 in', 1.5: '1½ in', 2: '2 in', 3: '3+ in' };
/** Flow at a water strike, as drillers give it: inches of water from the bore. */
export const flowText = q => (q == null ? '' : Q_SHORT[q] ?? `${q} in`);

/** How deep to draw the profile (m): the chosen depth or automatic, extended to fit the deepest record. */
function profileDepth(e, recs) {
  const dp = e.deep, recMax = Math.max(0, ...recs.map(r => r.depth || 0));
  const wb = Math.max(e.reach || 0, e.deep5); // deepest level the open (or all) government wells tell us about
  const auto = Math.max(wb * 1.2, e.deep5 * 1.6, dp ? dp.reach * 1.08 : 0, isHardRock(e.rock) ? AUTO_HARD_M : 0, 12);
  const want = toUnit(Math.max(drillPref || auto, recMax * 1.03));
  const dmax = fromUnit(NICE[unit].find(v => v >= want - 0.01) || Math.ceil(want / 500) * 500);
  return { dmax, recMax, wb, extended: recMax * 1.03 > (drillPref || auto) + 0.5 };
}

/**
 * Where cracks are common in hard rock at this spot. Government borewells are drilled until they meet enough
 * cracks, so the cracked zone runs from the top of the rock down to their depth; with no govt borewell nearby,
 * 100 m (330 ft), which most govt borewells in Tamil Nadu stay within. Below it cracks are fewer and found
 * only at some spots. `wet`: the summer water level in borewells (cracks below it hold water).
 */
const CRACK_DEFAULT_M = 100;
function crackZones(e, recs, wb, dmax) {
  const dp = e.deep;
  const bot = Math.min(dmax, Math.max(dp ? dp.reach : CRACK_DEFAULT_M, wb + 15));
  const deepest = Math.max(0, ...recs.flatMap(r => (r.strikes || []).map(x => x.d)));
  return { bot, deepest, wet: dp ? dp.low : e.low, fromBores: !!dp };
}

/** Crack lines drawn across the rock: many in the cracked zone, few below. A pattern, fixed for each spot. */
function crackTracks(e, cz, wb, dmax, Y, D, x0, x1) {
  let seed = (Math.round(Math.abs(e.lat * 7919 + e.lon * 104729) * 1000) >>> 0) || 7;
  const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const out = [];
  const band = (d0, d1, gap, minLen, skipTop, branch) => {
    let y = Y(d0) + skipTop + gap * (0.3 + rnd() * 0.5);
    const yEnd = Y(d1) - 3;
    while (y < yEnd) {
      const len = (x1 - x0) * (minLen + rnd() * (1 - minLen)), xs = x0 + rnd() * (x1 - x0 - len);
      const tilt = (rnd() - 0.5) * 12, n = Math.max(3, Math.round(len / 8));
      let path = '', pts = [];
      for (let i = 0; i <= n; i++) {
        const yy = y + (tilt * i) / n + (i % 2 ? 1 : -1) * (0.8 + rnd() * 1.4);
        pts.push([xs + (len * i) / n, yy]);
        path += `${i ? 'L' : 'M'}${pts[i][0].toFixed(1)},${yy.toFixed(1)}`;
      }
      if (branch && rnd() < 0.45) { // a short side crack running down from a point on this one
        const [bx, by] = pts[1 + Math.floor(rnd() * (pts.length - 2))], dx = (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 14);
        path += ` M${bx.toFixed(1)},${by.toFixed(1)} L${(bx + dx * 0.5).toFixed(1)},${(by + 3 + rnd() * 3).toFixed(1)} L${(bx + dx).toFixed(1)},${(by + 6 + rnd() * 5).toFixed(1)}`;
      }
      const wet = D(y) > cz.wet;
      out.push(wet
        ? `<path d="${path}" stroke="#bfdbfe" stroke-width="3.2" fill="none" stroke-linejoin="round"/><path d="${path}" stroke="#1d6fb8" stroke-width="1.4" fill="none" stroke-linejoin="round"/>`
        : `<path d="${path}" stroke="#6b7280" stroke-width="1.1" fill="none" stroke-linejoin="round"/>`);
      y += gap * (0.6 + rnd() * 0.9);
    }
  };
  const label = h => (h >= 60 ? 34 : 0); // keep clear of the zone's name
  band(wb, cz.bot, 9, 0.35, label(Y(cz.bot) - Y(wb)), true);
  if (dmax > cz.bot) band(cz.bot, dmax, 50, 0.2, label(Y(dmax) - Y(cz.bot)), false);
  return out.join('');
}

/** Depth (m) ↔ y. True scale, or square root ("stretch top") so the shallow zones get more room. */
function depthScale(top, ph, dmax, mode) {
  const f = d => Math.min(Math.max(0, d), dmax) / dmax;
  return {
    Y: d => top + ph * (mode === 'stretch' ? Math.sqrt(f(d)) : f(d)),
    D: y => { const t = Math.min(Math.max((y - top) / ph, 0), 1); return dmax * (mode === 'stretch' ? t * t : t); },
  };
}

/**
 * SVG cross-section of the ground at a point. The column shows the open-well layer (dry, seasonal, drought,
 * wet-all-year down to the depth of those wells), then hard rock below, drawn down to the chosen depth.
 * Government borewells appear as a pipe inside the ground with the water level inside them. `recs` = your
 * borewell records nearby (metres): [{code, depth, swl, strikes:[{d, q}], dry, pumpLow, mainD}]. The nearest 3
 * are drawn as pipes on the right; every recorded water strike is drawn as a blue crack across the rock.
 * The scale is stored on the <svg> (data-*) so a tap can be turned back into a depth.
 */
export function profileSvg(e, recs = []) {
  const W = 360, H = 524, top = 36, bot = 56, axisX = 42, colX = 48, colW = 104, colR = colX + colW, labX = colR + 10;
  const k = Math.random().toString(36).slice(2, 7);
  const f1 = v => v.toFixed(1);
  const dp = e.deep, hard = isHardRock(e.rock);
  const pipes = recs.slice(0, 3);
  const { dmax, recMax, wb, extended } = profileDepth(e, recs);
  const ph = H - top - bot;
  const { Y, D } = depthScale(top, ph, dmax, scaleMode);
  const pipeX = colR - 14, pipeW = 10;            // government borewell, drawn inside the ground
  const mid = colX + (dp ? colW - 24 : colW) / 2; // zone names stay clear of that pipe

  const rects = [], names = [];
  const zone = (d0, d1, fill, text, tc, sub) => {
    if (d1 <= d0) return;
    const y0 = Y(d0), h = Y(d1) - y0;
    rects.push(`<rect x="${colX}" y="${f1(y0)}" width="${colW}" height="${f1(h)}" fill="${fill}"/>`);
    if (!text || h < 16) return;
    // The rock zone's name sits at its top, clear of the water-strike cracks drawn lower down
    const two = sub && h >= 36, yc = sub && h >= 60 ? y0 + 16 : y0 + h / 2 + (two ? -2 : 4);
    names.push(`<text x="${mid}" y="${f1(yc)}" font-size="11" font-weight="600" text-anchor="middle" fill="${tc}">${text}</text>` +
      (two ? `<text x="${mid}" y="${f1(yc + 13)}" font-size="9.5" text-anchor="middle" fill="${tc}">${sub}</text>` : ''));
  };
  zone(0, e.high, `url(#soil${k})`, 'Dry', '#6b5427');
  zone(e.high, e.low, `url(#season${k})`, 'Seasonal', '#0c4a6e');
  zone(e.low, e.deep5, `url(#drought${k})`, 'Drought', '#0c4a6e');
  zone(e.deep5, wb, '#2f7fc1', 'Wet all year', '#fff');
  const cz = hard ? crackZones(e, recs, wb, dmax) : null;
  if (cz) {
    zone(wb, cz.bot, `url(#frac${k})`, 'Cracked rock', '#1f2937', 'most bore water');
    zone(cz.bot, dmax, `url(#rock${k})`, 'Deep rock', '#374151', 'fewer cracks');
  } else zone(wb, dmax, `url(#rock${k})`, 'No readings', '#374151', 'below govt wells');
  const tracks = cz ? crackTracks(e, cz, wb, dmax, Y, D, colX + 3, colR - (dp ? 24 : 3)) : '';

  // Water strikes from your records: a blue crack across the column at each depth (thicker = more water)
  const cracks = recs.flatMap(r => r.strikes || []).filter(s => s.d > 0 && s.d < dmax).map(s => {
    const y = Y(s.d), x1 = colR - (dp ? 22 : 3);
    let p = `M${colX + 3},${f1(y)}`;
    for (let x = colX + 11, i = 0; x <= x1; x += 8, i++) p += ` L${x},${f1(y + (i % 2 ? 2 : -2))}`;
    return `<path d="${p}" stroke="#0369a1" stroke-width="${f1(1.3 + Math.min(s.q ?? 0.5, 3) * 0.7)}" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');

  // Depth axis, with faint grid lines across the column at each labelled depth
  const ticks = [], grid = [];
  const tick = (v, major) => {
    const y = Y(fromUnit(v));
    ticks.push(`<line x1="${axisX - (major ? 5 : 3)}" x2="${axisX}" y1="${f1(y)}" y2="${f1(y)}" stroke="#64748b"/>` +
      (major ? `<text x="${axisX - 7}" y="${f1(y + 3.5)}" font-size="10" text-anchor="end" fill="#475569">${v}</text>` : ''));
    if (major && v) grid.push(`<line x1="${colX}" x2="${colR}" y1="${f1(y)}" y2="${f1(y)}" stroke="#0f172a" stroke-opacity=".16" stroke-width=".8"/>`);
  };
  const dU = toUnit(dmax);
  if (scaleMode === 'stretch') {
    let lastY = -99;
    for (const v of TICKS[unit]) {
      if (v > dU + 1e-6) break;
      const y = Y(fromUnit(v));
      if (y - lastY < 15 && v !== 0) continue;
      lastY = y; tick(v, true);
    }
  } else {
    const step = STEPS[unit].find(s => dU / s <= 10) || STEPS[unit][STEPS[unit].length - 1];
    const minor = step === 25 ? 5 : step / 2;
    for (let v = 0; v <= dU + 1e-6; v = +(v + minor).toFixed(3)) tick(v, Math.abs(v / step - Math.round(v / step)) < 1e-6);
  }

  // Level labels on the right, spread apart so they never overlap and stay inside the drawing
  const labels = [
    { d: e.high, t: `After rains ~${fmtDepth(e.high)}`, c: '#1d4ed8' },
    { d: e.low, t: `Summer ~${fmtDepth(e.low)}`, c: '#c2410c' },
    e.deep5 > e.low + 0.5 && { d: e.deep5, t: `Driest, 5 yrs: ${fmtDepth(e.deep5)}`, c: '#b91c1c' },
    e.latest != null && { d: e.latest, t: `Now (${monthName(e.lastM)}): ${fmtDepth(e.latest)}`, c: '#0f766e', now: true },
    e.reach && e.reach > e.deep5 && { d: e.reach, t: `${e.layered ? 'Open' : 'Govt'} wells go to ${fmtDepth(e.reach)}`, c: '#1e3a5f' },
    ...(dp ? [
      { d: dp.high, t: `Bore, after rains ~${fmtDepth(dp.high)}`, c: '#1d4ed8', bore: true },
      { d: dp.low, t: `Bore, summer ~${fmtDepth(dp.low)}`, c: '#c2410c', bore: true },
      dp.deep5 > dp.low + 0.5 && { d: dp.deep5, t: `Bore, driest: ${fmtDepth(dp.deep5)}`, c: '#b91c1c', bore: true },
      { d: dp.reach, t: `Govt bores go to ${fmtDepth(dp.reach)}`, c: '#1e3a5f', bore: true },
    ] : []),
  ].filter(Boolean).sort((a, b) => a.d - b.d);
  const gap = 13.5, minY = top + 3, maxY = H - bot - 2;
  labels.forEach((l, i) => { l.y = Y(l.d); l.yl = Math.max(l.y, i ? labels[i - 1].yl + gap : minY); });
  for (let i = labels.length - 1; i >= 0; i--) labels[i].yl = Math.min(labels[i].yl, i < labels.length - 1 ? labels[i + 1].yl - gap : maxY);
  const levelLines = [], boreTicks = [], labs = [];
  for (const l of labels) {
    const y = f1(l.y);
    if (l.bore) boreTicks.push(`<line x1="${pipeX - pipeW / 2 - 3}" x2="${colR}" y1="${y}" y2="${y}" stroke="${l.c}" stroke-width="1.6"/>`);
    else levelLines.push(`<line x1="${colX}" x2="${colR}" y1="${y}" y2="${y}" stroke="${l.c}" stroke-width="${l.now ? 2 : 1.3}" ${l.now ? '' : 'stroke-dasharray="5 3"'}/>`);
    labs.push(`<path d="M${colR},${y} L${colR + 5},${y} L${labX - 3},${f1(l.yl)}" stroke="${l.c}" fill="none" stroke-width="1"/>
      <text x="${labX}" y="${f1(l.yl + 3.5)}" font-size="10.5" fill="${l.c}" font-weight="${l.now ? 700 : 600}">${esc(l.t)}</text>`);
  }
  const nowMark = e.latest != null ? `<path d="M${mid - 6},${f1(Y(e.latest) - 9)} h12 l-6,8 z" fill="#0f766e" stroke="#fff" stroke-width="1"/>` : '';

  // Government borewells: a pipe through the ground, with where water stood inside them
  let pipe = '';
  if (dp) {
    const x0 = pipeX - pipeW / 2, yb = Y(dp.reach);
    const seg = (d0, d1, fill) => (d1 > d0 ? `<rect x="${x0}" y="${f1(Y(d0))}" width="${pipeW}" height="${f1(Y(d1) - Y(d0))}" fill="${fill}"/>` : '');
    pipe = `<rect x="${x0}" y="${top}" width="${pipeW}" height="${f1(yb - top)}" fill="#f1f5f9"/>
      ${seg(dp.high, dp.low, `url(#season${k})`)}${seg(dp.low, dp.deep5, `url(#drought${k})`)}${seg(dp.deep5, dp.reach, '#2f7fc1')}
      <rect x="${x0 - 1.5}" y="${top - 7}" width="${pipeW + 3}" height="${f1(yb - top + 7)}" fill="none" stroke="#1f2937" stroke-width="1.5"/>
      <text x="${pipeX}" y="${top - 11}" font-size="9.5" text-anchor="middle" fill="#1f2937" font-weight="700">bore</text>`;
  }

  // Your borewell records as pipes on the far right: water strikes (ringed = main crack, calculated or from a pump test),
  // measured water level, and how far the level fell while pumping
  const own = pipes.map((r, i) => {
    const x = W - 10 - (pipes.length - 1 - i) * 20, yb = Y(r.depth || 0);
    const dots = (r.strikes || []).filter(s => s.d <= dmax).map(s => {
      const main = r.mainD != null && Math.abs(s.d - r.mainD) < 0.3;
      return `<circle cx="${x}" cy="${f1(Y(s.d))}" r="${f1(3 + Math.min(s.q ?? 0.5, 3) * 1.2)}" fill="#0ea5e9" stroke="${main ? '#0f172a' : '#fff'}" stroke-width="${main ? 2.2 : 1}"/>`;
    }).join('');
    const draw = r.swl != null && r.pumpLow > r.swl
      ? `<line x1="${x}" x2="${x}" y1="${f1(Y(r.swl))}" y2="${f1(Y(r.pumpLow))}" stroke="#ea580c" stroke-width="2.4" stroke-dasharray="3 2"/><line x1="${x - 6}" x2="${x + 6}" y1="${f1(Y(r.pumpLow))}" y2="${f1(Y(r.pumpLow))}" stroke="#ea580c" stroke-width="2.4"/>` : '';
    return `<rect x="${x - 3.5}" y="${top - 4}" width="7" height="${f1(yb - top + 4)}" fill="#e5e7eb" stroke="${r.dry ? '#b91c1c' : '#475569'}" stroke-width="1.2"/>${draw}${dots}
      ${r.swl ? `<path d="M${x - 5},${f1(Y(r.swl) - 4)} h10 l-5,7 z" fill="#1d4ed8" stroke="#fff" stroke-width="1"/>` : ''}
      <text transform="translate(${x - 3},${f1(Math.min(yb + 5, H - bot + 4))}) rotate(90)" font-size="9" fill="${r.dry ? '#b91c1c' : '#334155'}" font-weight="600">${esc(r.code || '')}${r.dry ? ' dry' : ''}</text>`;
  }).join('');

  const far = Math.max(e.far, dp?.far || 0);
  const note = [extended ? `Extended to fit a ${fmtDepth(recMax)} record` : scaleMode === 'stretch' ? 'Depth scale stretched near the top' : 'True depth scale', cz && 'crack lines: pattern only'].filter(Boolean).join(' · ');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" data-top="${top}" data-ph="${ph}" data-dmax="${dmax}" data-mode="${scaleMode}" role="img" aria-label="Water depth profile: ${esc(`after rains ${fmtDepth(e.high)}, summer ${fmtDepth(e.low)}${dp ? `; in borewells ${fmtDepth(dp.high)} to ${fmtDepth(dp.low)}` : ''}; drawn to ${fmtDepth(dmax)}`)}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
    <defs>
      <pattern id="soil${k}" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#ecdcb4"/><circle cx="2" cy="2" r="1" fill="#b5975a"/><circle cx="6.5" cy="6.5" r="1" fill="#b5975a"/></pattern>
      <pattern id="season${k}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="#d8edfb"/><rect width="2.2" height="7" fill="#93c5ea"/></pattern>
      <pattern id="drought${k}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="7" height="7" fill="#b9dbf3"/><rect width="2.2" height="7" fill="#6aa9da"/></pattern>
      <pattern id="rock${k}" width="26" height="16" patternUnits="userSpaceOnUse"><rect width="26" height="16" fill="#c3c8cf"/><path d="M0 11 L7 7 L12 10 L18 5 L26 8" stroke="#b0b6be" fill="none" stroke-width="1"/></pattern>
      <pattern id="frac${k}" width="26" height="16" patternUnits="userSpaceOnUse"><rect width="26" height="16" fill="#d3d7dc"/><path d="M0 11 L7 7 L12 10 L18 5 L26 8" stroke="#bcc2c9" fill="none" stroke-width="1"/></pattern>
    </defs>
    <rect width="${W}" height="${H}" fill="#fff"/>
    <text x="${axisX - 5}" y="${top - 20}" font-size="10" text-anchor="end" fill="#475569">${unit}</text>
    <text x="${mid}" y="${top - 18}" font-size="11" text-anchor="middle" fill="#166534" font-weight="700">Ground level</text>
    ${pipes.length ? `<text x="${W - 4}" y="${top - 18}" font-size="9.5" text-anchor="end" fill="#334155" font-weight="600">Your records</text>` : ''}
    ${rects.join('')}${tracks}${grid.join('')}${levelLines.join('')}${cracks}
    <rect x="${colX}" y="${top - 5}" width="${colW}" height="5" fill="#4d7c0f"/>
    <rect x="${colX}" y="${top}" width="${colW}" height="${ph}" fill="none" stroke="#334155" stroke-width="1"/>
    ${pipe}${boreTicks.join('')}${names.join('')}
    <line x1="${axisX}" x2="${axisX}" y1="${top}" y2="${H - bot}" stroke="#64748b"/>
    ${ticks.join('')}${labs.join('')}${nowMark}${own}
    <text x="${colX}" y="${H - bot + 18}" font-size="11" fill="#1f2937" font-weight="600">${esc(e.rock ? `Rock: ${shortRock(e.rock)}` : 'Rock type not recorded')}${e.aq ? ` (${AQ[e.aq]})` : ''}</text>
    <text x="${colX}" y="${H - bot + 32}" font-size="9.5" fill="#64748b">Govt wells within ${esc(fmtDist(far))} · drawn to ${fmtDepth(dmax)}</text>
    <text x="${colX}" y="${H - bot + 45}" font-size="9.5" fill="#64748b">${note}</text>
  </svg>`;
}

function profileLegend(e, recs) {
  const hard = isHardRock(e.rock), dp = e.deep, wells = e.layered ? 'open' : 'government';
  const { dmax, wb } = profileDepth(e, recs), cz = hard ? crackZones(e, recs, wb, dmax) : null;
  const row = (sw, t) => `<div class="gw-zone"><span class="sw" style="${sw}"></span><div>${t}</div></div>`;
  return `<div class="gw-zones">
    ${row('background:#ecdcb4', `<b>Dry</b> – above the water table even after the rains.`)}
    ${row('background:repeating-linear-gradient(45deg,#d8edfb 0 4px,#93c5ea 4px 6px)', `<b>Seasonal</b> – the water table rises here after the monsoon and drops back in summer. A pump set in this band will run dry in summer.`)}
    ${e.deep5 > e.low + 0.5 ? row('background:repeating-linear-gradient(-45deg,#b9dbf3 0 4px,#6aa9da 4px 6px)', `<b>Drought</b> – how far it fell in the driest month of the last 5 years.`) : ''}
    ${(e.reach || 0) > e.deep5 ? row('background:#2f7fc1', `<b>Wet all year</b> – below the lowest level seen; nearby ${wells} wells (to ${fmtDepth(e.reach)}) had water here every month.`) : ''}
    ${cz ? `${row('background:#d3d7dc', `<b>Cracked rock</b> – from the top of the rock down to about ${fmtDepth(cz.bot)}${cz.fromBores ? ', the depth of nearby govt borewells (they are drilled until they meet enough cracks)' : ', which most govt borewells in Tamil Nadu stay within'}. In ${esc(e.rock)}, water comes only from cracks (fractures), and most borewell water comes from this zone.`)}
      ${row('background:#c3c8cf', `<b>Deep rock</b> – fewer cracks; bores find water this deep only at some spots${cz.deepest > cz.bot ? ` (records nearby: water struck as deep as ${fmtDepth(cz.deepest)})` : ''}.`)}
      ${row('background:#fff;border-top:2px solid #1d6fb8;border-bottom:2px solid #6b7280;border-radius:0', `<b>Crack lines</b> show where cracks are common, not their exact depths – those change from spot to spot. <span style="color:#1d6fb8">Blue</span> = below the summer water level in ${cz.fromBores ? 'govt borewells' : 'nearby wells'} (${fmtDepth(cz.wet)}), so they hold water; <span style="color:#6b7280">grey</span> = above it, dry in summer.`)}`
      : row('background:#c3c8cf', `<b>No readings</b> below the government wells. In ${esc(e.rock || 'this formation')}, water-bearing layers can continue deeper.`)}
    ${dp ? row('background:linear-gradient(#f1f5f9 0 34%,#93c5ea 34% 67%,#2f7fc1 67%);border:1.5px solid #1f2937', `<b>Bore pipe</b> – government borewells nearby (up to ${fmtDepth(dp.reach)} deep): where water stood inside them after the rains, in summer and in the driest month. It is often much deeper than in open wells, because bores draw water from deep cracks and pumping lowers it.`) : ''}
    ${recs.some(r => r.strikes?.length) ? row('background:#fff;border-bottom:4px solid #0369a1;border-radius:0', `<b>Thick blue zigzags</b> – real cracks: depths where water was struck in your borewell records within 5 km. Thicker = more water.`) : ''}
    ${e.latest != null ? row('background:#0f766e;clip-path:polygon(0 0,100% 0,50% 90%)', `<b>Now</b> – latest reading blended from the nearby ${wells} wells.`) : ''}
    ${recs.length ? row('background:#e5e7eb;border:1px solid #475569', `<b>Your records</b> (nearest ${Math.min(3, recs.length)}) – drilled depth; <span style="color:#0ea5e9">●</span> water struck (bigger = more; ringed = main crack feeding the bore), <span style="color:#1d4ed8">▼</span> measured water level, <span style="color:#ea580c">┄</span> how far it falls while pumping (calculated from water level and HP, or measured); red = dry / failed.`) : ''}
  </div>`;
}

/** What a tapped depth means: zone, govt borewell levels, and recorded water strikes close to it. */
function describeDepth(e, recs, d) {
  const dp = e.deep, wells = e.layered ? 'open' : 'government';
  const { dmax, wb } = profileDepth(e, recs), cz = isHardRock(e.rock) ? crackZones(e, recs, wb, dmax) : null;
  const zone = d < e.high ? `Dry – above the ${wells}-well water table even after the rains`
    : d < e.low ? 'Seasonal band – wet after the rains, dry in summer'
      : d < e.deep5 ? 'Drought band – dries out only in the worst years'
        : d < wb ? `Wet all year in nearby ${wells} wells`
          : !isHardRock(e.rock) ? 'Below the government wells – no readings'
            : d < (cz?.bot ?? 0) ? 'Cracked rock – cracks are common at this depth, and most borewell water here comes from this zone. Whether a crack crosses your bore at exactly this depth changes from spot to spot'
              : `Deep rock – cracks are fewer; bores find water this deep only at some spots${cz?.deepest >= d ? ` (records nearby struck water as deep as ${fmtDepth(cz.deepest)})` : ''}`;
  const out = [`<div class="gw-ro-d">${fmtDepth(d)} <span>below ground</span></div>`, `<div>${zone}.</div>`];
  if (dp) {
    out.push(`<div>${d < dp.high ? `In govt borewells nearby, water never rises this high (${fmtDepth(dp.high)} after the rains).`
      : d < dp.low ? `In govt borewells nearby, water is above this depth after the rains but falls below it in summer (${fmtDepth(dp.low)}).`
        : d < dp.deep5 ? `In govt borewells nearby, water stays above this depth except in drought years (${fmtDepth(dp.deep5)}).`
          : d <= dp.reach ? 'In govt borewells nearby, water stayed above this depth in every month of the last 5 years.'
            : `Deeper than the nearby govt borewells (${fmtDepth(dp.reach)}), so no government readings.`}</div>`);
  }
  const tol = fromUnit(unit === 'm' ? 6 : 20);
  const near = recs.flatMap(r => r.strikes.filter(s => Math.abs(s.d - d) <= tol).map(s => `${esc(r.code)} at ${fmtDepth(s.d)}${s.q != null ? ` (${flowText(s.q)})` : ''}`));
  if (recs.length) out.push(`<div>${near.length ? `Water struck within ±${fmtDepth(tol)}: <b>${near.join(', ')}</b>.` : `No recorded water strike within ±${fmtDepth(tol)}.`}</div>`);
  const r0 = recs[0];
  if (r0?.swl != null && r0.pumpLow > r0.swl && d > r0.swl && d < r0.pumpLow) out.push(`<div>In ${esc(r0.code)} this depth is under water at rest but exposed while pumping (level falls from ${fmtDepth(r0.swl)} to ${fmtDepth(r0.pumpLow)}).</div>`);
  return out.join('');
}

/** Exact values with the spread between the individual nearby wells, plus your own measured levels. */
function depthTable(e, recs) {
  const rng = (picks, get) => {
    const v = picks.map(p => get(p.s)).filter(x => x != null);
    if (v.length < 2) return v.length ? 'one well' : '–';
    const lo = Math.min(...v), hi = Math.max(...v);
    return bare(lo) === bare(hi) ? fmtDepth(lo) : `${bare(lo)}–${fmtDepth(hi)}`;
  };
  const row = (label, val, extra = '') => `<tr><th>${label}</th><td>${val}</td><td>${extra}</td></tr>`;
  const layer = (name, x) => `<tr class="grp"><th colspan="3">${name}</th></tr>
    ${row('After rains', fmtDepth(x.high), rng(x.picks, s => s.high))}
    ${row('Summer', fmtDepth(x.low), rng(x.picks, s => s.low))}
    ${row('Driest month, 5 yrs', fmtDepth(x.deep5), rng(x.picks, s => s.deep5))}
    ${x.latest != null ? row(`Now (${monthName(e.lastM)})`, fmtDepth(x.latest), rng(x.picks.filter(p => p.s.latest && p.s.latest.m >= e.lastM - 2), s => s.latest.v)) : ''}
    ${row('Well depth', x.reach ? fmtDepth(x.reach) : '–', rng(x.picks, s => s.depth))}`;
  const own = recs.slice(0, 3).filter(r => r.swl != null || r.pumpLow || r.strikes.length).map(r => `<tr class="grp"><th colspan="3">Your ${esc(r.code)}${r.dist >= 5 ? ` (${fmtDist(r.dist)} away)` : ''}</th></tr>
    ${r.swl != null ? row('Water level, measured', fmtDepth(r.swl), r.swlDate ? esc(r.swlDate) : '') : ''}
    ${r.swlMin != null && r.swlMax > r.swlMin ? row('Your readings range', `${bare(r.swlMin)}–${fmtDepth(r.swlMax)}`, `${r.nRead} readings`) : ''}
    ${r.pumpLow ? row('Lowest while pumping', fmtDepth(r.pumpLow), r.testDate ? `test ${esc(r.testDate)}` : r.calcHp ? `calculated, ${r.calcHp} HP` : '') : ''}
    ${r.strikes.length ? row('Water struck at', r.strikes.map(s => bare(s.d)).join(', ') + ` ${unit}`, r.mainD != null ? `main: ${fmtDepth(r.mainD)}` : '') : ''}`).join('');
  return `<table class="gw-table"><thead><tr><th></th><th>Typical</th><th>Each nearby well</th></tr></thead><tbody>
    ${layer(e.layered ? `Open wells (${e.picks.length}, nearest ${fmtDist(e.nearest)})` : `Government wells (${e.picks.length}, nearest ${fmtDist(e.nearest)})`, e)}
    ${e.deep ? layer(`Govt borewells (${e.deep.picks.length}, nearest ${fmtDist(e.deep.nearest)})`, e.deep) : ''}
    ${own}</tbody></table>
    <p class="small muted">“Typical” blends the nearby wells by distance, so the nearest counts most. “Each nearby well” shows how much they differ from each other: in hard rock, a few hundred metres can change the level by that much. Readings you take in your own bore are the most accurate for it.</p>`;
}

/** Typical level in each calendar month over the last 3 years, blended like the estimate. */
export function monthlyTypical(x, lastM) {
  const per = x.picks.map(p => {
    const by = Array.from({ length: 12 }, () => []);
    p.s.levels.forEach((v, i) => { const m = p.s.first + i; if (v != null && m > lastM - 36) by[m % 12].push(v); });
    return { w: 1 / Math.max(p.d, 300) ** 2, mon: by.map(median) };
  });
  return Array.from({ length: 12 }, (_, k) => {
    let t = 0, w = 0;
    for (const p of per) if (p.mon[k] != null) { t += p.mon[k] * p.w; w += p.w; }
    return w ? t / w : null;
  });
}

function monthChart(e) {
  const series = [{ name: e.layered ? 'Open wells' : 'Govt wells', c: '#2563eb', v: monthlyTypical(e, e.lastM) }];
  if (e.deep) series.push({ name: 'Govt borewells', c: '#7c3aed', v: monthlyTypical(e.deep, e.lastM) });
  const all = series.flatMap(s => s.v).filter(v => v != null);
  if (all.length < 6) return '';
  const W = 360, H = 208, l = 40, r = 10, t = 24, b = 26;
  const step = STEPS[unit].find(s => (toUnit(Math.max(...all)) - toUnit(Math.min(...all))) / s <= 5) || 100;
  const lo = fromUnit(Math.floor(toUnit(Math.min(...all)) / step) * step), hi = fromUnit(Math.ceil(toUnit(Math.max(...all)) / step) * step);
  const X = i => l + (W - l - r) * (i + 0.5) / 12, Y = d => t + (H - t - b) * (d - lo) / Math.max(hi - lo, 0.1);
  const grid = [];
  for (let v = toUnit(lo); v <= toUnit(hi) + 1e-6; v += step) grid.push(`<line x1="${l}" x2="${W - r}" y1="${Y(fromUnit(v)).toFixed(1)}" y2="${Y(fromUnit(v)).toFixed(1)}" stroke="#e5e7eb"/><text x="${l - 5}" y="${(Y(fromUnit(v)) + 3.5).toFixed(1)}" font-size="10" text-anchor="end" fill="#64748b">${+v.toFixed(1)}</text>`);
  const lines = series.map(s => {
    const pts = s.v.map((v, i) => (v == null ? null : [X(i), Y(v)]));
    const d = pts.reduce((a, p, i) => (p ? `${a}${a && pts[i - 1] ? ' L' : ' M'}${p[0].toFixed(1)},${p[1].toFixed(1)}` : a), '');
    return `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="2.2"/>${pts.map(p => (p ? `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="2.6" fill="${s.c}"/>` : '')).join('')}`;
  }).join('');
  const svg = `<svg class="gw-chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Typical water level by month" font-family="system-ui, sans-serif">
    ${grid.join('')}${MON.map((m, i) => `<text x="${X(i).toFixed(1)}" y="${H - 8}" font-size="10" text-anchor="middle" fill="#64748b">${m[0]}</text>`).join('')}
    <text x="${l - 5}" y="${t - 12}" font-size="10" text-anchor="end" fill="#64748b">${unit}</text>${lines}</svg>`;
  const words = series.map(s => {
    const ok = s.v.map((v, i) => [v, i]).filter(([v]) => v != null);
    const sh = ok.reduce((a, c) => (c[0] < a[0] ? c : a)), dp = ok.reduce((a, c) => (c[0] > a[0] ? c : a));
    return `<div><span class="gw-dot" style="background:${s.c}"></span><b>${s.name}:</b> highest in ${MON[sh[1]]} (${fmtDepth(sh[0])}), lowest in ${MON[dp[1]]} (${fmtDepth(dp[0])})</div>`;
  }).join('');
  return `<div class="section-title">Month by month (typical, last 3 years)</div>${svg}<div class="gw-month-key">${words}<div class="small muted">Lower on the chart = deeper water.</div></div>`;
}

/** What your own borewell records within 5 km say about the deep cracks. */
function recordsHtml(recs) {
  if (!recs.length) return `<p class="note">No borewell records within 5 km. Add your own and your neighbours' borewells with their total depth and <b>each depth where water was struck</b>. They appear in this profile, so over time it shows the depths of the water-bearing cracks around you.</p>`;
  const list = a => {
    const u = [...new Set([...a].sort((x, y) => x - y).map(bare))];
    return u.length > 10 ? `${u[0]}–${u[u.length - 1]} ${unit} (${a.length} strikes)` : `${u.join(', ')} ${unit}`;
  };
  const depths = recs.map(r => r.depth), lo = Math.min(...depths), hi = Math.max(...depths);
  const strikes = recs.flatMap(r => r.strikes.map(s => s.d));
  const dry = recs.filter(r => r.dry);
  return `<p class="gw-sum" style="font-size:14.5px">${plural(recs.length, 'borewell')} recorded within 5 km, ${bare(lo) === bare(hi) ? fmtDepth(hi) : `${bare(lo)}–${fmtDepth(hi)}`} deep.
    ${strikes.length ? `Water struck at <b>${list(strikes)}</b>.` : 'No water-strike depths recorded yet: add them with <b>Edit</b> on each borewell.'}
    ${dry.length ? `${dry.length} dry / failed, drilled to ${list(dry.map(r => r.depth))}.` : ''}</p>
    <ul class="list">${recs.slice(0, 6).map(r => `<li data-id="${esc(r.id)}"><span class="swatch" style="background:${r.color || '#1d8f4e'}"></span>
      <div class="grow"><div class="t">${esc(r.code)}${r.name ? ` · ${esc(r.name)}` : ''}</div>
        <div class="s">${fmtDepth(r.depth)} deep${r.strikes.length ? ` · water at ${list(r.strikes.map(s => s.d))}` : ''}${r.mainD != null ? ` · main crack ${fmtDepth(r.mainD)}` : ''}${r.dry ? ' · dry' : ''}</div></div>
      <div class="r">${r.dist < 5 ? 'this one' : fmtDist(r.dist)}</div></li>`).join('')}</ul>`;
}

const wellsList = (head, picks) => `<div class="section-title">${head}</div>
  <ul class="list">${picks.map(({ s, d }) => `<li data-code="${esc(s.code)}"><span class="swatch" style="background:${stationColor(s)}${s.dug ? '' : ';box-shadow:0 0 0 2px #111827'}"></span>
    <div class="grow"><div class="t">${esc(s.name || s.code)}</div><div class="s">${esc(s.type || '')}${s.depth ? `, ${fmtDepth(s.depth)} deep` : ''}</div>
      <div class="s">Water ${bare(s.high)}–${fmtDepth(s.low)} through the year</div></div>
    <div class="r">${fmtDist(d)}</div></li>`).join('')}</ul>`;

/**
 * Full-screen depth profile for a point. `bores` = your borewell records nearby (see profileSvg);
 * `onRecord(id)` opens one, `onAdd()` starts adding a new one.
 */
export async function openProfile(lat, lon, { title = 'Water depth here', bores: recs = [], onRecord, onAdd, onFlow } = {}) {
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
  let svg = profileSvg(e, recs);
  const isOn = v => (v ? Math.abs(fromUnit(v) - drillPref) < 0.5 : !drillPref);
  pn.body.innerHTML = `${summaryHtml(e)}
    <div class="gw-depthsel"><span>Show to</span><div class="seg" data-g="depth">${DEPTH_CHOICES[unit].map(v => `<button data-v="${v}" class="${isOn(v) ? 'on' : ''}">${v || 'Auto'}</button>`).join('')}</div><span>${unit}</span></div>
    <div class="gw-depthsel"><span>Scale</span><div class="seg" data-g="scale">${[['true', 'True depth'], ['stretch', 'Stretch top']].map(([v, l]) => `<button data-v="${v}" class="${scaleMode === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="gw-profile tappable">${svg}</div>
    <div class="gw-readout"><div class="gw-ro-text"><span class="muted">Tap the drawing to read the exact depth at any point.</span></div>
      <div class="gw-ro-btns" hidden><button class="btn small" data-a="up" aria-label="Shallower">▲</button><button class="btn small" data-a="down" aria-label="Deeper">▼</button></div></div>
    ${profileLegend(e, recs)}
    ${onFlow ? `<button class="btn" style="width:100%;margin-bottom:6px" data-a="flow">${icon('nav')} Which way underground water flows here</button>` : ''}
    <div class="section-title">Depth details</div>
    ${depthTable(e, recs)}
    ${monthChart(e)}
    <div class="section-title">Your borewell records nearby</div>
    ${recordsHtml(recs)}
    ${onAdd ? `<button class="btn" style="width:100%" data-a="addrec">${icon('plus')} Add a borewell record</button>` : ''}
    ${wellsList(e.layered ? 'Open (dug) wells used' : 'Government wells used', e.picks)}
    ${e.deep ? wellsList('Government borewells used', e.deep.picks) : ''}
    ${e.dryDug ? `<p class="note">${e.dryDug} nearby dug well${e.dryDug > 1 ? 's' : ''} went dry in the last 3 years, so the summer level was at least that deep there.</p>` : ''}
    <p class="note warn">This shows where water <b>stands</b> in wells nearby, not where a new borewell will strike water. In hard rock, water-bearing cracks can be at very different depths a few hundred metres apart. Use it with your own and your neighbours' records, and get a resistivity survey before drilling.</p>`;

  // Tap-to-read: a cursor line on the drawing and what that depth means
  const gp = $('.gw-profile', pn.body), ro = $('.gw-ro-text', pn.body), roBtns = $('.gw-ro-btns', pn.body);
  let cur = null;
  const scaleOf = el => depthScale(+el.dataset.top, +el.dataset.ph, +el.dataset.dmax, el.dataset.mode);
  const setCursor = d => {
    const el = gp.querySelector('svg');
    const dmax = +el.dataset.dmax;
    cur = Math.min(Math.max(fromUnit(Math.round(toUnit(d))), 0), dmax);
    const y = scaleOf(el).Y(cur).toFixed(1);
    let g = el.querySelector('g.cursor');
    if (!g) { g = document.createElementNS('http://www.w3.org/2000/svg', 'g'); g.setAttribute('class', 'cursor'); el.appendChild(g); }
    g.innerHTML = `<line x1="40" x2="358" y1="${y}" y2="${y}" stroke="#db2777" stroke-width="1.6"/>
      <rect x="1" y="${+y - 9}" width="38" height="18" rx="4" fill="#db2777"/><text x="20" y="${+y + 4}" font-size="11" fill="#fff" text-anchor="middle" font-weight="700">${bare(cur)}</text>`;
    ro.innerHTML = describeDepth(e, recs, cur);
    roBtns.hidden = false;
  };
  gp.onclick = ev => {
    const el = gp.querySelector('svg'), pt = el.createSVGPoint();
    pt.x = ev.clientX; pt.y = ev.clientY;
    setCursor(scaleOf(el).D(pt.matrixTransform(el.getScreenCTM().inverse()).y));
  };
  const nudge = sgn => cur != null && setCursor(cur + sgn * fromUnit(unit === 'm' ? 1 : 5));
  $('[data-a="up"]', pn.body).onclick = () => nudge(-1);
  $('[data-a="down"]', pn.body).onclick = () => nudge(1);
  const redraw = () => { svg = profileSvg(e, recs); gp.innerHTML = svg; if (cur != null) setCursor(cur); };
  pn.body.querySelectorAll('.gw-depthsel button').forEach(b => b.onclick = async () => {
    const g = b.parentElement.dataset.g;
    b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (g === 'depth') { drillPref = +b.dataset.v ? fromUnit(+b.dataset.v) : 0; redraw(); await saveSettings({ profileM: drillPref }); }
    else { scaleMode = b.dataset.v; redraw(); await saveSettings({ profileScale: scaleMode }); }
  });

  const stations = [...e.picks, ...(e.deep?.picks || [])];
  pn.body.querySelectorAll('li[data-code]').forEach(li => li.onclick = () => showStation(stations.find(p => p.s.code === li.dataset.code).s));
  if (onRecord) pn.body.querySelectorAll('li[data-id]').forEach(li => li.onclick = () => { pn.close(); onRecord(li.dataset.id); });
  $('[data-a="addrec"]', pn.body)?.addEventListener('click', () => { pn.close(); onAdd(); });
  $('[data-a="flow"]', pn.body)?.addEventListener('click', () => { pn.close(); onFlow(); });
  const sh = $('[data-a="share"]', pn.el);
  sh.disabled = false;
  sh.onclick = async () => {
    try {
      const file = await svgToPng(svg, 'water-depth-profile.png', 1080, 1572);
      const deepTxt = e.deep ? `; in govt borewells ${fmtDepth(e.deep.high)}–${fmtDepth(e.deep.low)}` : '';
      shareOrDownload({ title, text: `${title}: after rains ${fmtDepth(e.high)}, summer ${fmtDepth(e.low)}${deepTxt} (govt wells within ${fmtDist(Math.max(e.far, e.deep?.far || 0))}, ${monthName(e.lastM)})`, file });
    } catch { toast('Could not make the image'); }
  };
}
