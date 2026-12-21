// Where to drill in a field: scores points all over it and picks the three most promising. The score of each point is
// the one the groundwater map shows (clues.js: summer green, crack lines, lie of the land, landform), less points for
// standing in a stream or tank, or close to another bore. plot.js shows the result. It narrows down where to survey;
// it cannot see a crack. Also here: finding or choosing the field a tool works on.
import { map, drawArea } from './map.js';
import { cluesFor, hydroTile, tileOf, levelOf, clueReasons, within } from './clues.js';
import { parcelAt, inTN } from './sources.js';
import { popover, toast, esc, icon, $$ } from './ui.js';
import { db, getSettings } from './db.js';
import { haversine, fmtDist, makeLocal, pointInRing, distPointSeg, polygonsOf, measurePolygon, areaUnits, distanceToGeometry, n2 } from './geo.js';
import { sfNo, landHome } from './land.js';
import { getWells } from './bore.js';

const WET = 20; // m: closer than this to a mapped stream or tank counts as in it (the lines are only good to tens of metres)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- Choosing the field ---------- */
const savedLands = async () => (await db.all('parcels')).filter(r => polygonsOf(r.geometry).length).sort((a, b) => b.savedAt - a.savedAt);
/** The field a place is in, {geometry, name}: a saved land, else the survey parcel, else 100 m × 100 m around it. */
export async function fieldHere(at) {
  const own = await savedHere(at);
  if (own) return own;
  const f = await Promise.race([parcelAt(at.lat, at.lon).catch(() => null), new Promise(r => { setTimeout(r, 7000, null); })]);
  const area = f && polygonsOf(f.geometry).length ? measurePolygon(f.geometry).area : 0;
  if (area > 200 && area < 4e5) return { geometry: f.geometry, name: `S.F. ${sfNo(f.properties)}`, props: f.properties };
  const loc = makeLocal(at.lat, at.lon), ring = [[-50, -50], [50, -50], [50, 50], [-50, 50], [-50, -50]].map(([x, y]) => loc.inv(x, y));
  return { geometry: { type: 'Polygon', coordinates: [ring] }, name: 'The land around this spot' };
}
/** The saved land at a spot, or close to it. */
export async function savedHere(at) {
  const P = [at.lat, at.lon], far = at.how !== 'map';
  const holds = g => polygonsOf(g).some(([o, ...h]) => pointInRing([at.lon, at.lat], o) && !h.some(x => pointInRing([at.lon, at.lat], x)));
  const own = (await savedLands()).map(r => ({ r, d: holds(r.geometry) ? 0 : distanceToGeometry(P, r.geometry) })).sort((a, b) => a.d - b.d)[0];
  if (own && (own.d < 100 || (far && map.getZoom() < 14))) return { geometry: own.r.geometry, name: landName(own.r), rec: own.r };
  return null;
}
/** Draw a field on the map: `use(geometry, name)`. */
export function drawField(use, done = 'Use this field') {
  if (map.getZoom() < 16) toast('Zoom in to your field, then tap its corners', 4000);
  drawArea({
    title: 'Draw the field', hint: 'Tap the corners of the field', done, onCancel: () => landHome(),
    onDone: pts => { const ring = pts.map(q => [q.lng, q.lat]); ring.push(ring[0]); use({ type: 'Polygon', coordinates: [ring] }, 'Drawn field'); },
  });
}
/** Let the user take another field: `use(geometry, name)`. `leave` runs as soon as a choice is made. */
export async function pickField(use, { done = 'Use this field', leave } = {}) {
  const lands = (await savedLands()).slice(0, 6);
  const p = popover(`<h3>Another field</h3><ul class="menu-list">
    ${lands.map(r => `<li><button data-id="${r.id}">${icon('parcel')}<span><b>${esc(landName(r))}</b><br><span class="small muted">${n2(areaUnits(measurePolygon(r.geometry).area).acres)} acres · saved land</span></span></button></li>`).join('')}
    <li><button data-id="">${icon('edit')}<span><b>Draw the field on the map</b><br><span class="small muted">Tap its corners on the satellite image</span></span></button></li></ul>
    ${lands.length ? '' : '<p class="small muted">Tip: tap your land on the map and Save it; then it shows up here with its exact boundary.</p>'}`);
  $$('[data-id]', p.el).forEach(b => {
    b.onclick = () => {
      p.close(); leave?.();
      const r = lands.find(x => x.id === b.dataset.id);
      setTimeout(() => {
        if (r) return use(r.geometry, landName(r));
        drawField(use, done);
      }, 60);
    };
  });
}
export const landName = r => r.name || `S.F. ${sfNo(r.props)}`;

/* ---------- The analysis ---------- */
export async function analyse(geometry) {
  const m = measurePolygon(geometry), [lat, lon] = m.center, loc = makeLocal(lat, lon);
  if (m.area < 100) throw new Error('this land is too small');
  if (m.area > 2.5e6) throw new Error('this area is too large. Choose one field, up to about 600 acres');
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

  const lons = all.map(p => loc.inv(p[0], p[1]));
  const [clues, water] = await Promise.all([
    cluesFor(Math.min(...lons.map(c => c[1])), Math.min(...lons.map(c => c[0])), Math.max(...lons.map(c => c[1])), Math.max(...lons.map(c => c[0]))),
    within(4000, hydroTile(...tileOf(lat, lon))).catch(() => null), // a slow server must not hold up the answer
  ]);
  const streams = water?.streams, tanks = water?.tanks, missing = [...clues.missing, ...(water || !inTN(lat, lon) ? [] : ['streams and tanks'])] /* outside Tamil Nadu streams come from OpenStreetMap when its server answers: a refinement only */, spacing = (await getSettings()).spacingM || 50;
  const bores = getWells().filter(w => !['candidate', 'recharge'].includes(w.status)).map(w => ({ w, xy: loc.fwd(w.lon, w.lat) })).filter(b => Math.hypot(...b.xy) < R + 600);

  for (const p of P) {
    const [lo, la] = loc.inv(p.x, p.y); Object.assign(p, clues.at(la, lo), { lat: la, lon: lo });
    p.stream = streams?.length ? Math.min(...streams.map(s => distanceToGeometry([la, lo], s))) : null;
    p.tank = tanks?.length ? Math.min(...tanks.map(s => distanceToGeometry([la, lo], s))) : null;
    const near = bores.map(b => ({ w: b.w, d: Math.hypot(b.xy[0] - p.x, b.xy[1] - p.y) })).sort((a, b) => a.d - b.d);
    p.dry = near.find(b => b.w.status === 'dry' && b.d < 100) || null;
    p.bore = near.find(b => b.w.status !== 'dry') || null;
    // A salty bore of yours close by: the water zone under it may reach here
    p.salty = near.find(b => b.d < 100 && (b.w.tds > 1000 || b.w.taste === 'Salty')) || null;
    p.s = (p.score ?? 0) - (p.stream != null && p.stream < WET ? 30 : 0) - (p.tank != null ? (p.tank < WET ? 40 : -4 * Math.exp(-p.tank / 400)) : 0)
      - (p.bore ? 22 * Math.max(0, 1 - p.bore.d / (spacing * 2.5)) : 0) - (p.dry ? 14 * (1 - p.dry.d / 100) : 0) - (p.salty ? 10 * (1 - p.salty.d / 100) : 0);
  }
  const sorted = [...P].sort((a, b) => b.s - a.s || b.edge - a.edge), hi = sorted[0].s, lo = sorted[sorted.length - 1].s;
  // Three spots, kept apart so they are real alternatives; give way on the distance in a small field
  let spots = [];
  for (let gap = clamp(R * 0.6, 15, 120); spots.length < 3 && gap >= 5; gap *= 0.7) {
    spots = [];
    for (const p of sorted) if (spots.length < 3 && spots.every(q => Math.hypot(q.x - p.x, q.y - p.y) >= gap)) spots.push(p);
  }
  const land = P.filter(p => p.score != null), avg = land.length ? land.reduce((s, p) => s + p.score, 0) / land.length : null;
  // The same score for the land within 1 km, to say how this field stands among its neighbours
  const others = [];
  for (let y = -1000; y <= 1000; y += 50) for (let x = -1000; x <= 1000; x += 50) if (x * x + y * y <= 1e6 && !inside([x, y])) { const [a, b] = loc.inv(x, y), o = clues.tiles.some(t => b >= t.b.s && b < t.b.n && a >= t.b.w && a < t.b.e) ? clues.at(b, a) : null; if (o?.score != null && !(o.slope > 8)) others.push(o); }
  const rank = (get, v) => (others.length < 100 || v == null ? null : Math.round((others.filter(o => get(o) < v).length / others.length) * 100));
  const green = land.some(p => p.ndvi != null) ? land.reduce((s, p) => s + (p.ndvi || 0), 0) / land.length : null, mid = clues.at(lat, lon);
  return { geometry, area: m.area, center: m.center, P, spots, step, loc, R, spread: hi - lo, missing, spacing, years: clues.years, avg, best: spots[0], mid,
    level: levelOf(spots[0].score ?? 0), wetField: !land.length, green, betterThan: rank(o => o.score, avg), greenerThan: rank(o => o.ndvi, green), lines: clues.tiles.flatMap(t => t.lines) };
}

/** Why this spot: [sign, text], most telling first. */
export function reasons(p, a) {
  const r = clueReasons(p);
  if (p.ha >= 5) r.push(['+', `Underground water from about ${p.ha < 100 ? Math.round(p.ha * 2.471) : Math.round(p.ha * 0.2471) * 10} acres of land gathers toward this spot`]);
  if (p.form?.why) r.push([p.form.score >= 2 ? '+' : p.form.score >= 1.4 ? '•' : '–', `Landform: ${p.form.why}`]);
  if (p.low >= 1) r.push(['+', `Low ground: about ${Math.round(p.low)} m below most of the land around it`]);
  else if (p.low <= -1) r.push(['–', `High ground: about ${Math.round(-p.low)} m above most of the land around it`]);
  if (p.stream != null && p.stream < 150) r.push([p.stream < WET ? '–' : '+', p.stream < WET ? 'At a mapped stream line – it may flood' : `Stream line ${fmtDist(p.stream)} away – streams often follow cracks in the rock`]);
  if (p.tank != null && p.tank < 500) r.push([p.tank < WET ? '–' : '+', p.tank < WET ? 'At the edge of a mapped tank or water body' : `Tank or lake ${fmtDist(p.tank)} away feeds the ground`]);
  if (p.slope > 4) r.push(['–', `Sloping ground (${p.slope.toFixed(0)}°): rain runs off`]);
  if (p.bore && p.bore.d < a.spacing * 2.5) r.push(['–', `${fmtDist(p.bore.d)} from ${p.bore.w.code}: the two bores may share the same water`]);
  else if (p.bore && p.bore.d < 600) r.push(['+', `${fmtDist(p.bore.d)} from ${p.bore.w.code}: a good gap, so the two are less likely to pull from the same water`]);
  if (p.dry) r.push(['–', `Dry bore ${p.dry.w.code} is ${fmtDist(p.dry.d)} away`]);
  if (p.salty) r.push(['–', `Salty bore ${p.salty.w.code} is ${fmtDist(p.salty.d)} away`]);
  return r;
}
