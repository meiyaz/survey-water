// Cracks underground, for one point: how deep the cracks with water were met by the bores drilled around it, your own
// bores first; what going deeper found; the mapped crack lines near (which way they run, how long, where they cross)
// and the direction to lay the survey line. The two halves are different things and are kept apart: the lines are seen
// from above and say nothing of depth; the depths come only from bores.
import { panel, esc, icon, rise, $, $$ } from './ui.js';
import { cracksIn, crossings, TILE, within } from './clues.js';
import { logsNear, keyNumbers, factHtml, ft, inches } from './report.js';
import { surveyPlan, runs, tens } from './geology.js';
import { boreGroup, openCompare } from './compare.js';
import { getWells, pointFacts, showWell } from './bore.js';
import { saltApart } from './flowmap.js';
import { rockAt } from './sources.js';
import { LINEAMENT, statesFor } from './states.js';
import { makeLocal, bearing, fmtDist } from './geo.js';

const FT = 0.3048, BAND = 100 * FT, OWN_M = 1000;
const SOFT = /alluv|sand|gravel|clay|pebble/i;

/* ---------- Depths: from drilled bores ---------- */
// Share of hard-rock bores that met water in each 100 ft they drilled through: 2,610 CGWB test bores, all India
const USUAL = [0.48, 0.36, 0.28, 0.24, 0.2, 0.17, 0.21, 0.14, 0.2, 0.12];
// The bores near are mixed with the usual share, which counts as this many bores. Tested by leaving each bore out:
// bores within 25 km mixed this way foretold where it met water better than the usual share alone (error 0.186 against 0.200), and better than the
// bores near alone (0.194).
const MIX = 8;
/**
 * How often bores met water cracks at each depth: {bands: [{lo, hi (ft), k, n, p}], n, km, deeper: [{ft, k, n}]} or null
 * with fewer than 4 bores. A bore counts for a depth only if it was drilled through it. Bores with no water depths on
 * record are left out, unless they were dry. `at`: the depth of your bore here (ft), to tell what lies below it.
 */
export async function crackDepths(lat, lon, own = [], at = null) {
  const { b } = await logsNear(lat, lon);
  const all = b.filter(x => x.drill && !SOFT.test(x.rock || '') && (x.z.length || (x.lps != null && x.lps < 0.15)));
  const mine = own.filter(r => r.dist <= OWN_M && r.depth && (r.strikes.length || r.dry)).map(r => ({ drill: r.depth, z: r.strikes.map(s => s.d), km: r.dist / 1000 }));
  const R = [15, 25, 40].find(r => all.filter(x => x.km <= r).length >= 8) || 40, use = [...mine, ...all.filter(x => x.km <= R)];
  if (use.length < 4) return null;
  const bands = [];
  for (let i = 0; i < USUAL.length; i++) {
    const lo = i * BAND, hi = lo + BAND, thru = use.filter(x => x.drill >= lo + BAND * 0.75), k = thru.filter(x => x.z.some(d => d >= lo && d < hi)).length;
    if (thru.length < 3) break;
    bands.push({ lo: i * 100, hi: i * 100 + 100, k, n: thru.length, p: (k + MIX * USUAL[i]) / (thru.length + MIX) });
  }
  if (!bands.length) return null;
  const deeper = (at ? [at] : [300, 500, 700]).map(f => { const past = use.filter(x => x.drill >= f * FT + 15); return { ft: f, n: past.length, k: past.filter(x => x.z.some(d => d > f * FT)).length }; }).filter(x => x.n >= 3);
  return { bands, deeper, n: use.length, km: Math.max(1, Math.ceil(Math.max(...use.map(x => x.km)))), mine: mine.length };
}

/** The ground as a column: a bar for each 100 ft, as long as cracks with water are common there, and your bores beside it. */
function depthSvg(c, own) {
  const W = 340, top = 24, row = 36, x0 = 44, full = 118, H = top + c.bands.length * row + 8, deep = c.bands.length * BAND, Y = d => top + (d / BAND) * row, f1 = v => v.toFixed(1);
  const mine = own.filter(r => r.dist <= OWN_M && r.strikes.length).slice(0, 3), max = Math.max(0.4, ...c.bands.map(b => b.p)), px = i => W - 20 - (mine.length - 1 - i) * 34;
  const bars = c.bands.map((b, i) => {
    const y = top + i * row, w = Math.max(3, (b.p / max) * full);
    return `<rect x="${x0}" y="${y}" width="${W - x0}" height="${row}" fill="${i % 2 ? '#eef1f5' : '#f6f8fa'}"/>
      <rect class="ck-b" style="--i:${i}" x="${x0}" y="${y + 8}" width="${f1(w)}" height="${row - 16}" rx="4" fill="#1f4fe0"/>
      <text x="${f1(x0 + w + 7)}" y="${y + 17}" font-size="13" font-weight="700" fill="#0f1b2d">${Math.round(b.p * 100)}%</text>
      <text x="${f1(x0 + w + 7)}" y="${y + 29}" font-size="9.5" fill="#5b6675">${b.k} of ${b.n} bores</text>`;
  }).join('');
  const ticks = [...c.bands.map(b => b.lo), c.bands[c.bands.length - 1].hi].map((v, i) => `<text x="${x0 - 7}" y="${top + i * row + 4}" font-size="10.5" text-anchor="end" fill="#5b6675">${v}</text>`).join('');
  const pipes = mine.map((r, i) => {
    const x = px(i), end = Math.min(deep, r.depth || Math.max(...r.strikes.map(s => s.d)) + 5);
    return `<text x="${x}" y="${top - 8}" font-size="10" font-weight="700" text-anchor="middle" fill="#0f1b2d" translate="no">${esc(String(r.code).slice(0, 6))}</text>
      <line x1="${x}" x2="${x}" y1="${top}" y2="${f1(Y(end))}" stroke="#0f1b2d" stroke-width="3"/>${r.strikes.filter(s => s.d <= deep).map(s => `<path d="M${x - 13},${f1(Y(s.d) + 2)} l6,-4 l7,4 l7,-4 l6,4" fill="none" stroke="#d97a10" stroke-width="3" stroke-linejoin="round"/>`).join('')}`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="How often bores met water at each depth">
    <text x="${x0 - 7}" y="${top - 8}" font-size="10" text-anchor="end" fill="#5b6675">ft</text>${bars}${ticks}${pipes}<line x1="${x0}" x2="${W}" y1="${top}" y2="${top}" stroke="#8a4b1f" stroke-width="2"/></svg>`;
}

/* ---------- Lines: from the map ---------- */
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const toward = (lat, lon, at) => DIRS[Math.round(bearing([lat, lon], [at.lat, at.lon]) / 45) % 8];
const NAME = { fault: 'Fault', crack: 'Crack', 'stream crack': 'Crack with a stream', dyke: 'Dyke' };
/**
 * Mapped lines around a point, nearest first: {lines: [{kind, d, at, dir, to, len, line}], crosses: [{d, at}], main: {deg, share} or
 * null, reach (m)}, or null when the crack map did not answer. Looks 2 km around, and 6 km when nothing is that close.
 */
export async function linesNear(lat, lon) {
  const loc = makeLocal(lat, lon), read = async wide => {
    const raw = await cracksIn(lat - wide, lon - wide, lat + wide, lon + wide), reach = wide ? 6000 : 2000;
    const lines = raw.map(l => {
      const p = l.line.map(c => loc.fwd(c[0], c[1])); let d = Infinity, at = null, deg = 0, len = 0;
      for (let i = 1; i < p.length; i++) {
        const [ax, ay] = p[i - 1], dx = p[i][0] - ax, dy = p[i][1] - ay, L = Math.hypot(dx, dy) || 1, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (L * L))), x = ax + t * dx, y = ay + t * dy, q = Math.hypot(x, y);
        len += L; if (q < d) { d = q; at = loc.inv(x, y); deg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 180; }
      }
      return { kind: l.kind, w: l.w, line: l.line, p, d, at: at && { lat: at[1], lon: at[0] }, dir: deg, len };
    }).filter(l => l.d <= reach).sort((a, b) => a.d - b.d);
    return { lines, reach, loc };
  };
  let r = await read(0);
  if (!r.lines.some(l => l.w)) r = await read(TILE);
  const segs = r.lines.flatMap((l, li) => l.p.slice(1).map((c, i) => ({ li, w: l.w, a: l.p[i], b: c })));
  const crosses = crossings(segs).map(c => { const q = r.loc.inv(...c); return { d: Math.hypot(...c), at: { lat: q[1], lon: q[0] } }; }).filter(c => c.d <= r.reach).sort((a, b) => a.d - b.d);
  // The usual direction: length of crack line in each of 8 directions, inside the circle only
  const bins = Array(8).fill(0);
  for (const s of segs) if (s.w && Math.hypot((s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2) <= r.reach) bins[Math.round(((((Math.atan2(s.b[0] - s.a[0], s.b[1] - s.a[1]) * 180) / Math.PI) + 360) % 180) / 22.5) % 8] += Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]);
  const tot = bins.reduce((a, b) => a + b, 0), top = bins.indexOf(Math.max(...bins)), n = r.lines.filter(l => l.w).length;
  return { lines: r.lines, crosses, reach: r.reach, main: n >= 3 && bins[top] / tot >= 0.35 ? { deg: top * 22.5, share: bins[top] / tot } : null };
}

/** The spot from above, with the lines, your bores and the crossings. Tapping a line in the list lights it. */
function crackMap(box, { lat, lon, near, own }) {
  const G = window.L, map = G.map(box, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomSnap: 0.25, fadeAnimation: false, zoomAnimation: false });
  G.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 20, crossOrigin: true, attribution: 'Imagery © Esri, Maxar · Cracks © NRSC' }).addTo(map);
  map.attributionControl.setPrefix(false).setPosition('topright');
  const ll = l => l.line.map(c => [c[1], c[0]]), shown = near.lines.slice(0, 4), first = shown.find(l => l.w), far = Math.max(400, Math.min(near.reach, (shown[Math.min(1, shown.length - 1)] || first).d * 1.25));
  map.fitBounds(G.latLng(lat, lon).toBounds(far * 2), { padding: [14, 14] });
  const drawn = near.lines.map(l => { G.polyline(ll(l), { color: '#fff', weight: 6, opacity: 0.55, interactive: false }).addTo(map); return G.polyline(ll(l), { color: l.w ? '#e11d8f' : '#111827', weight: 3.5, dashArray: l.w ? '8 6' : null, interactive: false }).addTo(map); });
  near.crosses.forEach(c => G.circleMarker([c.at.lat, c.at.lon], { radius: 7, color: '#e11d8f', weight: 2.5, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(map));
  own.filter(r => r.dist > 15).forEach(r => G.circleMarker([r.lat, r.lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#1f4fe0', fillOpacity: 1, interactive: false }).addTo(map));
  const pin = (at, html, cls) => G.marker([at.lat, at.lon], { interactive: false, icon: G.divIcon({ className: '', iconSize: [0, 0], html: `<div class="${cls}">${html}</div>` }) }).addTo(map);
  shown.forEach((l, i) => pin(l.at, i + 1, 'ck-n on-map')); pin({ lat, lon }, '', 'bs-pin sm');
  return {
    light: i => { drawn.forEach((p, j) => p.setStyle({ weight: j === i ? 6 : 3.5 })); map.fitBounds(G.latLng(lat, lon).toBounds(Math.max(400, shown[i].d * 1.25) * 2), { padding: [14, 14] }); },
    remove: () => map.remove(),
  };
}

/* ---------- On screen ---------- */
const card = (ic, tint, title, html, src = '') => `<section class="fd"><h3><span class="tint ${tint}">${icon(ic)}</span><span class="s">${title}</span></h3>${html}${src ? `<p class="fd-src">${src}</p>` : ''}</section>`;
const feet = r => r.strikes.map(s => Math.round(s.d / FT)).sort((a, b) => a - b).join(', ');

/** Your bores within 1 km that have water depths on record, and whether their depths fit one crack. */
function mineHtml(own, crack) {
  const m = own.filter(r => r.dist <= OWN_M && r.strikes.length), close = m.filter(r => r.dist <= 300), bare = own.filter(r => r.dist <= 300 && !r.strikes.length && !r.dry);
  if (!m.length && !bare.length) return '';
  // Three depths always lie on one plane, so they prove nothing; a fourth that fits does say something
  const here = m.some(r => r.dist <= 15), say = close.some(a => close.some(b => saltApart(a, b))) ? 'Their water differs in salt, so they draw on different cracks.'
    : crack?.codes.length > 3 ? `Your ${crack.codes.length} bores fit one crack${crack.dip >= 3 ? `, tilted ${Math.round(crack.dip)}°` : ', lying nearly flat'}.${here ? '' : ` It would pass under this spot at about <b>${ft(crack.d)}</b>.`}`
    : crack ? `Three depths cannot show if this is one crack or three.${here ? '' : ` If it is one, it would pass under this spot at about <b>${ft(crack.d)}</b>.`}`
    : close.length >= 3 ? 'These depths do not point to one shared crack. Treat each bore as its own water zone.' : '';
  return card('well', 'earth', 'Your bores', `${m.length ? `<ul class="list ck-l">${m.slice(0, 6).map(r => `<li data-id="${esc(r.id)}"><div class="grow"><div class="t">${esc(r.code)}</div><div class="s">${r.dist > 3 ? `<span class="s">${r.dist < 1000 ? `${Math.round(r.dist)} m` : fmtDist(r.dist)}</span> · ` : ''}<span class="s">Cracks at ${feet(r)} ft</span></div></div>${r.lph ? `<b class="s">${inches(r.lph)} inch</b>` : ''}</li>`).join('')}</ul>` : ''}
    ${say ? `<p class="pc-line">${say}</p>` : ''}${bare.length ? `<p class="small muted"><span class="s">No water depths on record:</span> <span translate="no">${bare.map(r => esc(r.code)).join(', ')}</span></p>` : ''}
    ${close.length >= 2 ? `<button class="btn" style="width:100%" data-a="cmp">${icon('chart')} Compare: which way the crack runs</button>` : ''}`, m.length ? 'Your records' : '');
}

function depthHtml(c, own, at, soft) {
  if (soft) return card('layers', 'blue', 'How deep the cracks are', '<p class="pc-line">The ground here is sand and clay. Water sits between the grains, not in cracks.</p>');
  if (!c) return card('layers', 'blue', 'How deep the cracks are', '<p class="pc-line">Too few bores with water depths on record within 40 km.</p>');
  const best = [...c.bands].sort((a, b) => b.p - a.p)[0];
  return card('layers', 'blue', 'How deep the cracks are', `<p class="pc-line">Chance that a bore meets a crack with water in each 100 ft. Most often at <b>${best.lo}–${best.hi} ft</b>.</p>
    <div class="ck-d">${depthSvg(c, own)}</div>${own.some(r => r.dist <= OWN_M && r.strikes.length) ? '<p class="small muted ck-k"><i></i><span class="s">Where your bores met water</span></p>' : ''}
    ${c.deeper.length ? `<h4 class="ck-h">Does going deeper help?</h4>${c.deeper.map(x => `<div class="rp-b"><div class="rp-bt"><span class="s">${at ? `Below your ${x.ft} ft` : `Below ${x.ft} ft`}</span><b class="s">${x.k} of ${x.n} found water</b></div><div class="rp-bl"><i style="width:${Math.max(2, (100 * x.k) / x.n).toFixed(0)}%"></i></div></div>`).join('')}` : ''}`,
  `<span class="s">${c.n} bores within ${c.km} km that have water depths on record.</span> <span class="s">The % also leans on the usual figure for hard rock in India.</span>`);
}

function linesHtml(near, lat, lon) {
  if (!near) return card('nav', 'orange', 'Mapped cracks near', '<p class="pc-line">The crack map did not answer. Open this again later.</p>');
  if (!statesFor(LINEAMENT, lon, lat).length) return card('nav', 'orange', 'Mapped cracks near', '<p class="pc-line">There is no crack map for this area. Only a survey can find cracks here.</p>');
  if (!near.lines.length) return card('nav', 'orange', 'Mapped cracks near', '<p class="pc-line">None mapped within 6 km. Small cracks are not on the map: only a survey can find them.</p>');
  const c = near.crosses[0];
  return card('nav', 'orange', 'Mapped cracks near', `<div class="ck-map"></div>
    ${near.main ? `<p class="pc-line">Most cracks here run <b>${runs(near.main.deg)}</b>.</p>` : ''}${c ? `<p class="pc-line">Two lines cross <b>${tens(c.d)}</b> ${toward(lat, lon, c.at)} of this spot. Rock is most broken there. <button class="linkish" data-go="x">Walk there</button></p>` : ''}
    <ul class="list ck-l">${near.lines.slice(0, 4).map((l, i) => `<li data-l="${i}"><span class="ck-n${l.w ? '' : ' dk'}">${i + 1}</span><div class="grow"><div class="t">${NAME[l.kind]}</div>
      <div class="s">${l.d < 25 ? 'at this spot' : `${tens(l.d)} ${toward(lat, lon, l.at)}`}</div><div class="s">Runs ${runs(l.dir)}</div><div class="s">${l.len < 950 ? tens(l.len) : `${(l.len / 1000).toFixed(1)} km`} long</div>${l.w ? '' : '<div class="s">holds water back</div>'}</div>${l.w && l.d <= 2000 ? `<button class="btn small" data-go="${i}">${icon('nav')} Walk there</button>` : ''}</li>`).join('')}</ul>`,
  'ISRO crack map, seen from satellites: good to about 50 m, and it gives no depth.');
}

/** The screen. `firstId`: a bore of yours at this point; `title`: what to call the place. */
export function openCracks(lat, lon, { title = 'This spot', firstId = null } = {}) {
  let mini = null, open = true;
  const pn = panel({ title: 'Cracks underground', body: `<p class="ck-t">${esc(title)}</p><div class="ck-top"><div class="loading"><span class="spinner"></span> Reading drilled bores nearby…</div></div><div class="ck-mid"><div class="loading"><span class="spinner"></span> Reading the crack map…</div></div><div class="ck-end"></div>`, onClose: () => { open = false; mini?.remove(); } });
  const put = (sel, html) => { const el = $(sel, pn.body); el.innerHTML = html; return el; };
  const walk = (at, label) => import('./locator.js').then(m => m.openLocator({ target: { id: 'crack', label, lat: at.lat, lon: at.lon, acc: 50, kind: 'crack' } }));
  const facts = pointFacts(lat, lon, firstId).catch(() => null), lines = within(45000, linesNear(lat, lon)).catch(err => { console.warn('cracks', err); return null; });

  facts.then(async f => {
    const rep = f?.rep, own = f?.own || [], here = rep?.here, rock = rep?.rock || (await within(5000, rockAt(lat, lon)).catch(() => null))?.lith || '', soft = SOFT.test(rock) && !own.some(r => r.dist <= OWN_M && r.strikes.length);
    const at = here?.depth ? Math.round(here.depth / FT) : null, c = soft ? null : await crackDepths(lat, lon, own, at).catch(() => null);
    if (!open) return;
    const keys = rep ? keyNumbers(rep).slice(0, 3).filter(k => k[1] !== '–' && k[1] !== 'Not clear') : [];
    const el = put('.ck-top', `${keys.length ? `<div class="facts4 card">${keys.map(factHtml).join('')}</div>` : ''}${mineHtml(own, f?.crack)}${depthHtml(c, own, at, soft)}`);
    rise(el.children);
    $$('[data-id]', el).forEach(li => { li.onclick = () => { pn.close(); showWell(li.dataset.id, { fly: true }); }; });
    $('[data-a="cmp"]', el)?.addEventListener('click', () => { const w = getWells().find(x => x.id === own.find(r => r.dist <= 300 && r.strikes.length)?.id); if (w) { pn.close(); openCompare(boreGroup(w)); } });
  });
  Promise.all([lines, facts]).then(([near, f]) => {
    if (!open) return;
    const el = put('.ck-mid', linesHtml(near, lat, lon)), box = $('.ck-map', el), first = near?.lines.find(l => l.w);
    if (box) { try { mini = crackMap(box, { lat, lon, near, own: f?.own || [] }); } catch (err) { console.warn('crack map', err); box.remove(); } }
    $$('[data-l]', el).forEach(li => { li.onclick = () => { mini?.light(+li.dataset.l); $$('[data-l]', el).forEach(x => x.classList.toggle('on', x === li)); }; });
    $$('[data-go]', el).forEach(b => { b.onclick = e => { e.stopPropagation(); if (b.dataset.go === 'x') walk(near.crosses[0].at, 'Crack crossing'); else walk(near.lines[+b.dataset.go].at, `Crack line ${+b.dataset.go + 1}`); }; });
    rise(put('.ck-end', `${card('target', 'green', 'Find the crack under your land', `<p class="pc-line">${surveyPlan({ crack: first || null })}</p>`)}
      <p class="fd-end">No map shows the crack under one spot. Depths come from bores near, lines from satellites. A survey on the ground settles it.</p>`).children);
  });
  return pn;
}
