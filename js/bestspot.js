// Best spot in my land: compares points all over a field and marks the three most promising places to drill.
// Each point is scored on what public maps and the user's own records can tell at field scale: the landform, how
// low the ground lies compared with its surroundings, how much land drains its underground water through the
// point, the distance to stream lines (streams often follow cracks in the rock), slope, and how far it is from
// bores that already exist. The maps are coarse (ground height ~30 m, landform 1:50,000), so the result says
// plainly when a field scores the same everywhere. It narrows down where to survey; it cannot see a crack.
import { map, fitBounds, drawArea } from './map.js';
import { demSampler, blur, fillHollows, route } from './flowmap.js';
import { wfs, LYR, landformAt, prospectFromLandform, parcelAt } from './sources.js';
import { sheet, popover, toast, esc, icon, backLayer, $, $$ } from './ui.js';
import { db, uid, getSettings } from './db.js';
import { haversine, fmtDist, fmtLatLon, makeLocal, pointInRing, distPointSeg, polygonsOf, measurePolygon, areaUnits, distanceToGeometry, n2 } from './geo.js';
import { sfNo } from './land.js';
import { getWells, reload, nextCode, runSiteCheck, boreHome, showWell, placeNow } from './bore.js';

const CELL = 50, MARGIN = 2000; // terrain grid (m), and how far beyond the field it reaches, to see what drains in
const WET = 20; // m: closer than this to a mapped stream or tank counts as in it (the lines are only good to tens of metres)
const RAMP = ['#0e3d7e', '#1b64be', '#338ced', '#84b9f3', '#e0efff'];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- Choosing the field ---------- */
const savedLands = async () => (await db.all('parcels')).filter(r => polygonsOf(r.geometry).length).sort((a, b) => b.savedAt - a.savedAt);
/** With no field given, finds it: a saved land here, else the survey parcel here, else 100 m × 100 m around the place. */
export async function openBestSpot(geometry, name) {
  if (geometry) return run(geometry, name);
  const at = await placeNow(), P = [at.lat, at.lon], far = at.how !== 'map';
  const holds = g => polygonsOf(g).some(([o, ...h]) => pointInRing([at.lon, at.lat], o) && !h.some(x => pointInRing([at.lon, at.lat], x)));
  const own = (await savedLands()).map(r => ({ r, d: holds(r.geometry) ? 0 : distanceToGeometry(P, r.geometry) })).sort((a, b) => a.d - b.d)[0];
  if (own && (own.d < 100 || (far && map.getZoom() < 14))) return run(own.r.geometry, landName(own.r));
  sheet.show('<div class="sh-head"><h2>Best spot</h2></div><div class="loading"><span class="spinner"></span> Finding the field here…</div>', 'peek');
  const f = await Promise.race([parcelAt(at.lat, at.lon).catch(() => null), new Promise(r => { setTimeout(r, 12000, null); })]);
  const area = f && polygonsOf(f.geometry).length ? measurePolygon(f.geometry).area : 0;
  if (area > 200 && area < 4e5) return run(f.geometry, `S.F. ${sfNo(f.properties)}`);
  const loc = makeLocal(at.lat, at.lon), ring = [[-50, -50], [50, -50], [50, 50], [-50, 50], [-50, -50]].map(([x, y]) => loc.inv(x, y));
  run({ type: 'Polygon', coordinates: [ring] }, 'The land around this spot');
}
async function otherField() {
  const lands = (await savedLands()).slice(0, 6);
  const p = popover(`<h3>Another field</h3><ul class="menu-list">
    ${lands.map(r => `<li><button data-id="${r.id}">${icon('parcel')}<span><b>${esc(landName(r))}</b><br><span class="small muted">${n2(areaUnits(measurePolygon(r.geometry).area).acres)} acres · saved land</span></span></button></li>`).join('')}
    <li><button data-id="">${icon('edit')}<span><b>Draw the field on the map</b><br><span class="small muted">Tap its corners on the satellite image</span></span></button></li></ul>
    ${lands.length ? '' : '<p class="small muted">Tip: in Land mode, tap your land and Save it; then it shows up here with its exact boundary.</p>'}`);
  $$('[data-id]', p.el).forEach(b => {
    b.onclick = () => {
      p.close();
      const r = lands.find(x => x.id === b.dataset.id);
      setTimeout(() => {
        if (r) return run(r.geometry, landName(r));
        if (map.getZoom() < 16) toast('Zoom in to your field, then tap its corners', 4000);
        drawArea({
          title: 'Draw the field', hint: 'Tap the corners of the field', done: 'Find best spots', onCancel: () => boreHome(),
          onDone: pts => { const ring = pts.map(q => [q.lng, q.lat]); ring.push(ring[0]); run({ type: 'Polygon', coordinates: [ring] }, 'Drawn field'); },
        });
      }, 60);
    };
  });
}
const landName = r => r.name || `S.F. ${sfNo(r.props)}`;

/* ---------- The analysis ---------- */
async function terrain(lat, lon, R) {
  const half = Math.ceil((R + MARGIN) / CELL) * CELL, n = (2 * half) / CELL + 1, loc = makeLocal(lat, lon);
  const [w, s] = loc.inv(-half - 120, -half - 120), [e, nn] = loc.inv(half + 120, half + 120);
  const elev = await demSampler(s, w, nn, e, 12);
  const g = new Float64Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const [lo, la] = loc.inv(-half + i * CELL, half - j * CELL); g[j * n + i] = elev(la, lo); }
  if (g.some(v => !Number.isFinite(v))) throw new Error('Ground height not available here');
  const near = blur(blur(g, n, 1), n, 1); // the ground itself, with the noise of single pixels evened out
  const table = fillHollows(blur(blur(g, n, 2), n, 2), n), { acc } = route(table, n); // the water table follows the land, smoother
  const at = (v, x, y) => {
    const fx = clamp((x + half) / CELL, 0, n - 1.001), fy = clamp((half - y) / CELL, 0, n - 1.001), i = fx | 0, j = fy | 0, a = fx - i, b = fy - j;
    return (v[j * n + i] * (1 - a) + v[j * n + i + 1] * a) * (1 - b) + (v[(j + 1) * n + i] * (1 - a) + v[(j + 1) * n + i + 1] * a) * b;
  };
  return {
    height: (x, y) => at(near, x, y),
    // Usual height within 300 m. The median, not the average: one steep hill nearby must not make level ground look low
    around: (x, y) => { const v = []; for (let b = -300; b <= 300; b += 60) for (let a = -300; a <= 300; a += 60) if (a * a + b * b <= 9e4) v.push(at(near, x + a, y + b)); return v.sort((p, q) => p - q)[v.length >> 1]; },
    slope: (x, y) => (Math.atan(Math.hypot(at(near, x + CELL, y) - at(near, x - CELL, y), at(near, x, y + CELL) - at(near, x, y - CELL)) / (2 * CELL)) * 180) / Math.PI,
    // Land (ha) draining through the cell the point is in or one right next to it
    drains: (x, y) => { const i = Math.round((x + half) / CELL), j = Math.round((half - y) / CELL); let m = 0; for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) m = Math.max(m, acc[(j + b) * n + i + a] || 0); return (m * CELL * CELL) / 1e4; },
  };
}

export async function analyse(geometry) {
  const m = measurePolygon(geometry), [lat, lon] = m.center, loc = makeLocal(lat, lon);
  if (m.area < 100) throw new Error('that field is too small');
  if (m.area > 2.5e6) throw new Error('that area is too large – draw one field (up to about 600 acres)');
  const polys = polygonsOf(geometry).map(rings => rings.map(r => r.map(c => loc.fwd(c[0], c[1]))));
  const all = polys.flatMap(r => r[0]), xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const R = Math.max(...all.map(p => Math.hypot(p[0], p[1])));
  const inside = p => polys.some(([o, ...holes]) => pointInRing(p, o) && !holes.some(h => pointInRing(p, h)));
  const edge = p => Math.min(...polys.flatMap(rs => rs.map(r => Math.min(...r.map((a, i) => distPointSeg(p, a, r[(i + 1) % r.length]))))));

  // Points all over the field, keeping up to 10 m off the boundary where the field is wide enough
  const step = clamp(Math.sqrt(m.area / 150), 5, 60), pts = [];
  for (let y = Math.min(...ys) + step / 2; y < Math.max(...ys); y += step) for (let x = Math.min(...xs) + step / 2; x < Math.max(...xs); x += step) if (inside([x, y])) pts.push({ x, y, edge: edge([x, y]) });
  if (!pts.length) pts.push({ x: 0, y: 0, edge: 0 });
  const margin = Math.min(10, Math.max(...pts.map(p => p.edge)) * 0.4), roomy = pts.filter(p => p.edge >= margin), P = roomy.length ? roomy : pts;

  const far = P.reduce((a, p) => (Math.hypot(p.x, p.y) > Math.hypot(a.x, a.y) ? p : a)), opp = P.reduce((a, p) => (Math.hypot(p.x - far.x, p.y - far.y) > Math.hypot(a.x - far.x, a.y - far.y) ? p : a));
  const probe = R > 80 ? [{ x: 0, y: 0 }, far, opp] : [{ x: 0, y: 0 }];
  const box = d => [lon - d, lat - d, lon + d, lat + d], errors = [];
  const soft = (name, pr) => pr.catch(() => { errors.push(name); return null; });
  const [ter, forms, streams, tanks] = await Promise.all([
    terrain(lat, lon, R),
    soft('landform', Promise.all(probe.map(async p => { const [lo, la] = loc.inv(p.x, p.y); return { ...p, pr: prospectFromLandform(await landformAt(la, lo)) }; }))),
    soft('streams', wfs(LYR.drainage, { bbox: box(0.008 + R / 1e5), max: 300 })),
    soft('tanks', wfs(LYR.waterbody, { bbox: box(0.008 + R / 1e5), max: 200 })),
  ]);
  const spacing = (await getSettings()).spacingM || 50;
  const bores = getWells().filter(w => !['candidate', 'recharge'].includes(w.status)).map(w => ({ w, xy: loc.fwd(w.lon, w.lat) })).filter(b => Math.hypot(...b.xy) < R + 600);

  for (const p of P) {
    const [lo, la] = loc.inv(p.x, p.y); p.lat = la; p.lon = lo;
    p.low = ter.around(p.x, p.y) - ter.height(p.x, p.y);   // metres below the land around (minus = higher)
    p.slope = ter.slope(p.x, p.y); p.ha = ter.drains(p.x, p.y);
    const f = forms?.filter(x => x.pr).reduce((a, x) => (!a || Math.hypot(x.x - p.x, x.y - p.y) < Math.hypot(a.x - p.x, a.y - p.y) ? x : a), null);
    p.form = f?.pr || null;
    p.stream = streams?.length ? Math.min(...streams.map(s => distanceToGeometry([la, lo], s.geometry))) : null;
    p.tank = tanks?.length ? Math.min(...tanks.map(s => distanceToGeometry([la, lo], s.geometry))) : null;
    const near = bores.map(b => ({ w: b.w, d: Math.hypot(b.xy[0] - p.x, b.xy[1] - p.y) })).sort((a, b) => a.d - b.d);
    p.dry = near.find(b => b.w.status === 'dry' && b.d < 100) || null;
    p.bore = near.find(b => b.w.status !== 'dry') || null;
    p.s = (p.form?.score ?? 1.5) + 0.35 * clamp(p.low, -2, 2) + 0.4 * Math.log10(1 + clamp(p.ha, 0, 300))
      + (p.stream != null ? (p.stream < WET ? -1.5 : 0.5 * Math.exp(-p.stream / 90)) : 0)
      + (p.tank != null ? (p.tank < WET ? -2 : 0.3 * Math.exp(-p.tank / 400)) : 0)
      - (p.slope > 8 ? 0.7 : p.slope > 3 ? 0.3 : 0)
      - (p.bore ? 1.1 * Math.max(0, 1 - p.bore.d / (spacing * 2.5)) : 0)
      - (p.dry ? 0.7 * (1 - p.dry.d / 100) : 0);
  }
  const sorted = [...P].sort((a, b) => b.s - a.s || b.edge - a.edge), hi = sorted[0].s, lo = sorted[sorted.length - 1].s;
  P.forEach(p => { p.rel = hi - lo > 1e-6 ? (p.s - lo) / (hi - lo) : 1; });
  // Three spots, kept apart so they are real alternatives; give way on the distance in a small field
  let spots = [];
  for (let gap = clamp(R * 0.6, 15, 120); spots.length < 3 && gap >= 5; gap *= 0.7) {
    spots = [];
    for (const p of sorted) if (spots.length < 3 && spots.every(q => Math.hypot(q.x - p.x, q.y - p.y) >= gap)) spots.push(p);
  }
  return { geometry, area: m.area, P, spots, step, loc, spread: hi - lo, errors, spacing, avgH: P.reduce((s, p) => s + p.low, 0) / P.length, R };
}

/** Why this spot: [sign, text], most telling first. */
function reasons(p, a) {
  const r = [];
  if (p.form?.why) r.push([p.form.score >= 2 ? '+' : p.form.score >= 1.4 ? '•' : '–', `Landform: ${p.form.why}`]);
  if (p.ha >= 5) r.push(['+', `Underground water from about ${p.ha < 100 ? Math.round(p.ha * 2.471) : Math.round(p.ha * 0.2471) * 10} acres of land gathers toward this spot`]);
  else r.push(['•', 'Little land drains toward this spot: mostly rain falling close by feeds it']);
  if (p.low >= 1) r.push(['+', `Low ground: about ${Math.round(p.low)} m below most of the land around it`]);
  else if (p.low <= -1) r.push(['–', `High ground: about ${Math.round(-p.low)} m above most of the land around it`]);
  if (p.stream != null && p.stream < 150) r.push([p.stream < WET ? '–' : '+', p.stream < WET ? 'At a mapped stream line – it may flood' : `Stream line ${fmtDist(p.stream)} away – streams often follow cracks in the rock`]);
  if (p.tank != null && p.tank < 500) r.push([p.tank < WET ? '–' : '+', p.tank < WET ? 'At the edge of a mapped tank or water body' : `Tank or lake ${fmtDist(p.tank)} away feeds the ground`]);
  if (p.slope > 3) r.push(['–', `Sloping ground (${p.slope.toFixed(0)}°): rain runs off`]);
  if (p.bore && p.bore.d < a.spacing * 2.5) r.push(['–', `${fmtDist(p.bore.d)} from ${p.bore.w.code}: the two bores may share the same water`]);
  else if (p.bore && p.bore.d < 600) r.push(['+', `${fmtDist(p.bore.d)} from ${p.bore.w.code}: a good gap, so the two are less likely to pull from the same water`]);
  if (p.dry) r.push(['–', `Dry bore ${p.dry.w.code} is ${fmtDist(p.dry.d)} away`]);
  return r;
}

/* ---------- Showing it ---------- */
let current = null;
function clear() {
  if (!current) return;
  const c = current; current = null;
  c.grp.remove(); c.mo.disconnect(); c.bl.close();
}

async function run(geometry, name) {
  clear();
  const b = L.geoJSON(geometry).getBounds();
  fitBounds(b, 18);
  sheet.show(`<div class="sh-head"><h2>Best spot<span class="sub">${esc(name || '')}</span></h2></div><div class="loading"><span class="spinner"></span> Comparing points across the field…</div>`, 'peek');
  let a;
  try { a = await analyse(geometry); } catch (err) {
    toast(navigator.onLine ? `Could not compare the field: ${err.message}` : 'This needs internet the first time for an area', 5000);
    return boreHome();
  }
  a.name = name || 'Field';
  showResult(a);
}

function showResult(a) {
  clear();
  const grp = L.layerGroup().addTo(map), renderer = L.canvas({ padding: 0.3 }), flat = a.spread < 0.2;
  if (!flat) for (const p of a.P) {
    const h = a.step / 2, [w, s] = a.loc.inv(p.x - h, p.y - h), [e, n] = a.loc.inv(p.x + h, p.y + h);
    L.rectangle([[s, w], [n, e]], { renderer, stroke: false, fillColor: RAMP[Math.min(4, Math.floor(p.rel * 5))], fillOpacity: 0.55, interactive: false }).addTo(grp);
  }
  L.geoJSON(a.geometry, { style: { color: '#ffd400', weight: 3, fill: false }, interactive: false }).addTo(grp);
  a.spots.forEach((p, i) => L.marker([p.lat, p.lon], { zIndexOffset: 900 - i, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="bs-pin">${i + 1}</div>` }) })
    .on('click', () => $(`[data-spot="${i}"]`, sheet.body)?.scrollIntoView({ block: 'start', behavior: 'smooth' })).addTo(grp));

  const acres = areaUnits(a.area).acres;
  const body = sheet.show(`<div class="sh-head"><h2>Best spots to drill<span class="sub">${esc(a.name)} · ${acres >= 1 ? `${n2(acres)} acres` : `${n2(acres * 100)} cents`}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="bs-sum">
      ${flat ? '<div class="pt-f warn">The public maps see <b>no real difference</b> inside this field, so the spots below are only spread out evenly. Choose by distance from other bores, rig access and a resistivity survey.</div>'
    : `<p class="pc-line">${a.spread < 0.5 ? 'The spots differ <b>only a little</b> on public maps. ' : ''}Lighter blue on the map = better for a bore.</p>
      <div class="bs-key"><span>Weaker</span>${RAMP.map(c => `<i style="background:${c}"></i>`).join('')}<span>Better</span></div>`}
      ${a.errors.length ? `<p class="small muted">Not available just now: ${a.errors.join(', ')} map. Try again later for a fuller picture.</p>` : ''}
      ${a.spots.map((p, i) => `<div class="card bs-spot" data-spot="${i}"><div class="bs-h"><span class="bs-n">${i + 1}</span><b>${i ? `Spot ${i + 1}` : 'Best spot'}</b><span class="small muted mono">${fmtLatLon(p.lat, p.lon, 6)}</span></div>
        <ul class="bs-r">${reasons(p, a).map(([s, t]) => `<li><b class="${s === '+' ? 'g' : s === '–' ? 'r' : ''}">${s}</b>${esc(t)}</li>`).join('')}</ul>
        <div class="row"><button class="btn small" data-check="${i}">${icon('site')} Full site check</button><button class="btn small" data-save="${i}">${icon('save')} Save & walk there</button></div></div>`).join('')}
      <button class="btn" style="width:100%;margin-bottom:8px" data-a="other">${icon('parcel')} Another field</button>
      <button class="btn water" style="width:100%" data-a="all">${icon('save')} Save all ${a.spots.length} as candidate sites</button>
      <p class="note warn">This compares places using coarse public maps (ground height ~30 m, landform 1:50,000) and your own records. It cannot see cracks underground. Get a resistivity survey done at these spots before drilling.</p>
    </div>`, 'half');
  const mo = new MutationObserver(() => { if (!sheet.body.querySelector('.bs-sum')) clear(); });
  mo.observe(sheet.body, { childList: true });
  const bl = backLayer(() => { clear(); boreHome(); });
  current = { grp, mo, bl };
  fitBounds(L.geoJSON(a.geometry).getBounds(), 18);

  const saveSpot = async (p, i) => {
    const rec = { id: uid(), code: nextCode('SITE'), name: `${a.name} – spot ${i + 1}`, owner: 'mine', status: 'candidate', lat: p.lat, lon: p.lon, acc: null, method: 'map',
      notes: `Best-spot check, place ${i + 1} of ${a.spots.length}:\n${reasons(p, a).map(([s, t]) => `${s} ${t}`).join('\n')}`, createdAt: Date.now(), updatedAt: Date.now() };
    await db.put('wells', rec); await reload();
    return rec;
  };
  body.querySelector('[data-a="close"]').onclick = () => { clear(); boreHome(); };
  body.querySelectorAll('[data-check]').forEach(b => { b.onclick = () => { const p = a.spots[+b.dataset.check]; clear(); runSiteCheck(p.lat, p.lon, { pos: { lat: p.lat, lon: p.lon, acc: null, method: 'map' }, onBack: () => showResult(a) }); }; });
  body.querySelectorAll('[data-save]').forEach(b => { b.onclick = async () => { const i = +b.dataset.save, rec = await saveSpot(a.spots[i], i); toast(`${rec.code} saved – tap Find it to walk there`, 4500); showWell(rec.id, { fly: true }); }; });
  body.querySelector('[data-a="other"]').onclick = otherField;
  body.querySelector('[data-a="all"]').onclick = async () => { for (let i = 0; i < a.spots.length; i++) await saveSpot(a.spots[i], i); toast(`${a.spots.length} candidate sites saved`, 4000); clear(); boreHome('half'); };
}
