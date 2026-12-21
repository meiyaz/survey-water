// Save rain water: how much rain runs off a field, and the recharge pit and farm pond that suit it. Nothing to fill in.
// Runoff: ICAR's dependable share of the rain, 5–10% on red and loamy soils and 10–15% on clay (Indian Farming 72(11),
// November 2022), times the usual rain here. Pond: room for half a year's runoff (it fills about twice) plus ICAR's 20%
// spare, sides sloping 1.5 to 1. Recharge filter around a bore: the ICAR designs from Parbhani and Bengaluru.
import { map, flyTo } from './map.js';
import { resultPanel, esc, icon, $ } from './ui.js';
import { areaUnits, measurePolygon, haversine, n0, n2 } from './geo.js';
import { rainYear, USUAL } from './weather.js';
import { soilAt } from './sources.js';
import { within } from './clues.js';
import { boreAnalysis, placeNow, inUse, getWells } from './bore.js';
import { fieldHere, pickField, analyse } from './bestspot.js';

const ACRE = 4046.86, SLOPE = 1.5, WATERING = 50; // mm in one life-saving watering (ICAR)
const kL = v => (v >= 1e5 ? `${(v / 1e5).toFixed(v >= 1e6 ? 0 : 1)} lakh litres` : `${n0(Math.round(v / 1000) * 1000)} litres`);

/** Share of the rain that runs off, from the soil map's words: {slow, lo, hi}. Slow = black-type clay or badly drained ground; a red gravelly clay lets water in. */
export function runoffShare(text) {
  const main = (text || '').toLowerCase().split('associated')[0], wet = /poorly|imperfectly/.test(main);
  const slow = wet || /cracking/.test(main) || (/clay/.test(main) && !/loamy|gravelly/.test(main) && /moderately well drained/.test(main));
  return slow ? { slow, lo: 0.1, hi: 0.15 } : { slow, lo: 0.05, hi: 0.1 };
}
/** Volume (m³) of a square pond with this top side, depth and 1.5:1 sides. */
export const pondVolume = (top, depth) => { const b = Math.max(0, top - 2 * SLOPE * depth); return (depth / 3) * (top * top + b * b + top * b); };
/** The square pond for a volume (m³): {top, bottom, depth, vol}. Deep is better (less dries off), but the sides need room. */
export function pondFor(vol, maxTop) {
  const depth = vol >= 400 ? 3 : vol >= 120 ? 2.5 : vol >= 50 ? 2 : 1.5;
  let top = 2 * SLOPE * depth + 1;
  while (pondVolume(top, depth) < vol && top + 0.5 <= maxTop) top += 0.5;
  return { top, bottom: top - 2 * SLOPE * depth, depth, vol: pondVolume(top, depth) };
}

/** The pond from above and cut through, drawn to scale. */
function pondSvg(p) {
  const W = 360, H = 128, k = 250 / p.top, x0 = 30, y0 = 34, d = p.depth * k, s = SLOPE * p.depth * k, w = p.top * k, h = Math.min(d, 66), f = v => v.toFixed(1);
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="The pond cut through the middle" font-family="system-ui, sans-serif">
    <path d="M0,${y0} H${x0} L${f(x0 + s)},${f(y0 + h)} H${f(x0 + w - s)} L${f(x0 + w)},${y0} H${W} V${H} H0 Z" fill="#e7d3b1"/>
    <path d="M${f(x0 + s * 0.12)},${f(y0 + h * 0.12)} L${f(x0 + s)},${f(y0 + h)} H${f(x0 + w - s)} L${f(x0 + w - s * 0.12)},${f(y0 + h * 0.12)} Z" fill="#84b9f3"/>
    <path d="M${x0},${y0 - 8} H${f(x0 + w)} M${x0},${y0 - 12} v8 M${f(x0 + w)},${y0 - 12} v8" stroke="#0f172a" fill="none"/><text x="${f(x0 + w / 2)}" y="${y0 - 14}" font-size="12" font-weight="700" text-anchor="middle" fill="#0f172a">${p.top} m</text>
    <path d="M${f(x0 + w + 14)},${y0} v${f(h)}" stroke="#0f172a"/><text x="${f(x0 + w + 20)}" y="${f(y0 + h / 2 + 4)}" font-size="12" font-weight="700" fill="#0f172a">${p.depth} m</text>
    <text x="${f(x0 + w / 2)}" y="${f(y0 + h + 17)}" font-size="12" text-anchor="middle" fill="#0f172a">${p.bottom} m</text></svg>`;
}

/** ICAR's filter pit around the bore casing, layer by layer from the bottom. */
const PITS = {
  small: { size: '1.5 m across, 2.5 m deep', src: 'Parbhani', h: 2.5, layers: [['Big stones', 0.9, '#94a3b8'], ['40 mm metal', 0.5, '#b6c0cc'], ['Gravel', 0.5, '#d6c7a8'], ['Sand', 0.6, '#f0d9a0']] },
  large: { size: '3 m × 3 m, 2.9 m deep', src: 'Bengaluru', h: 2.9, layers: [['Big stones', 1.2, '#94a3b8'], ['40 mm gravel', 0.4, '#b6c0cc'], ['20 mm gravel', 0.4, '#d6c7a8'], ['Charcoal', 0.1, '#475569'], ['Sand', 0.7, '#f0d9a0']] },
};
function pitSvg(p) {
  const W = 360, H = 190, x0 = 60, w = 150, y0 = 18, k = 158 / p.h;
  let y = y0 + 158;
  const rows = p.layers.map(([name, d, c]) => {
    const h = d * k; y -= h;
    return `<rect x="${x0}" y="${y.toFixed(1)}" width="${w}" height="${h.toFixed(1)}" fill="${c}" stroke="#fff"/><text x="${x0 + w + 12}" y="${(y + h / 2 + 4).toFixed(1)}" font-size="12" fill="#0f172a">${name}</text><text x="${W - 6}" y="${(y + h / 2 + 4).toFixed(1)}" font-size="12" text-anchor="end" fill="#0f172a">${d} m</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Filter layers of the recharge pit" font-family="system-ui, sans-serif">
    <path d="M0,${y0} H${x0} V${y0 + 158} H${x0 + w} V${y0} H${x0 + w + 8}" fill="none" stroke="#a16207" stroke-width="2"/>${rows}
    <rect x="${x0 + w / 2 - 7}" y="4" width="14" height="${H - 4}" fill="#cbd5e1" stroke="#475569"/>
    ${[0, 1, 2, 3, 4].map(i => `<circle cx="${x0 + w / 2}" cy="${y0 + 152 - i * 7}" r="1.8" fill="#0f172a"/>`).join('')}
    <text x="4" y="${y0 + 12}" font-size="11" fill="#475569">Bore</text><text x="4" y="${y0 + 25}" font-size="11" fill="#475569">casing</text></svg>`;
}

/** How much rain a field loses in a usual year: {mm, share, mid, lo, hi (litres), text, slow}. */
/** `wait`: how long the soil map may take; without it a loamy soil is assumed. */
export async function rainLost(geometry, wait = 25000) {
  const m = measurePolygon(geometry), [lat, lon] = m.center, [rain, soil] = await Promise.all([rainYear(lat, lon), within(wait, soilAt(lat, lon)).catch(() => null)]);
  const mm = rain?.usual || USUAL.rain.reduce((s, v) => s + v, 0), share = runoffShare(soil), L = f => m.area * mm * f, mid = L((share.lo + share.hi) / 2);
  return { m, lat, lon, rain, soil, mm, share, slow: share.slow, mid, lo: L(share.lo), hi: L(share.hi), text: kL(mid) };
}

/** The bore in use that this field's water would feed: the nearest within 1 km, else null (a usual bore here is used). */
const nearest = (lat, lon) => getWells().filter(inUse).map(w => ({ w, d: haversine([lat, lon], [w.lat, w.lon]) })).filter(x => x.d < 1000).sort((a, b) => a.d - b.d)[0]?.w || null;

export async function openHarvest(given, name) {
  const at = given ? null : await placeNow();
  const pn = resultPanel('Save rain water', async el => {
    const field = given ? { geometry: given, name } : await fieldHere(at), [cy, cx] = measurePolygon(field.geometry).center;
    const [{ m, lat, lon, rain, soil, mm, share, mid, lo, hi }, bore] = await Promise.all([rainLost(field.geometry), boreAnalysis({ lat: cy, lon: cx, w: nearest(cy, cx) }).catch(() => null)]), a = areaUnits(m.area);
    // Pond: half the runoff and 20% spare, taking at most a tenth of the land
    const maxTop = Math.sqrt(m.area * 0.1), pond = pondFor((mid / 1000 / 2) * 1.2, maxTop), fits = pond.top <= maxTop + 0.5, fill = pond.vol * 1000 / 1.2;
    const pit = m.area > 2.5 * ACRE ? PITS.large : PITS.small, perDay = bore?.sim.water || 0, size = a.acres >= 1 ? `${n2(a.acres)} acres` : `${n2(a.cents)} cents`;
    const days = perDay > 500 ? Math.round(mid / perDay) : 0, acresOnce = fill / 1000 / (WATERING / 1000 * ACRE);
    el.innerHTML = `
      <p class="small muted" style="margin:4px 0 8px">${esc(field.name)}, ${size}</p>
      <div class="wt-v pt-f main"><b>${kL(mid)} of rain water runs off in a usual year</b><div>Between ${kL(lo)} and ${kL(hi)}, from ${n0(mm)} mm of rain.${days ? ` That is as much as ${nearest(lat, lon) ? 'your' : 'a usual'} motor pumps in about <b>${days} days</b>.` : ''}</div></div>
      <div class="pt-f ok">${share.slow ? '<b>A farm pond suits this soil best.</b> Water drains slowly here, so a pond loses less and may need no lining.' : '<b>A recharge pit suits this soil best.</b> Water soaks in here, so a pond would need a plastic lining.'}</div>
      <div class="section-title">Recharge pit at your bore</div>
      <p class="pc-line">Dig around the casing: <b>${pit.size}</b>. Lead field water to it through a small settling tank, so mud does not block the bore. If you have an old or dry bore on this land, use that one first.</p>
      <div class="gw-profile">${pitSvg(pit)}</div>
      <ul class="hv-list"><li>Make small holes in the casing only inside the bottom half metre of the pit, and wrap that part with nylon mesh.</li><li>Settling tank before the pit: about 1.5 m × 1 m, 1 m deep.</li><li>Wash or change the top sand layer before each monsoon.</li><li>Keep out water from cattle sheds, drains and freshly sprayed fields. It would go straight into your drinking water.</li></ul>
      <div class="section-title">Farm pond</div>
      ${fits ? `<p class="pc-line"><b>${pond.top} m × ${pond.top} m at the top, ${pond.depth} m deep</b>. It holds about ${kL(pond.vol * 1000)} and takes ${((pond.top * pond.top / m.area) * 100).toFixed(0)}% of this land.</p>
      <div class="gw-profile">${pondSvg(pond)}</div>
      <p class="pc-line">One filling gives one life-saving watering (${WATERING} mm) to about <b>${acresOnce >= 1 ? `${acresOnce.toFixed(1)} acres` : `${Math.round(acresOnce * 100)} cents`}</b>.${share.slow ? '' : ' Without a lining, more than half can be lost to soaking and drying.'}</p>
      <p class="small muted">Slope the sides 1.5 m out for every 1 m down so they do not fall in. Make a stone-lined inlet and an overflow. Put a fence round it: children and cattle can drown.</p>`
    : '<p class="pc-line">This land is too small for a useful pond. Use the recharge pit, or share a pond with the next field.</p>'}
      <div class="section-title">Where to put it</div>
      <div id="hvWhere"><p class="small muted">Finding the low side of the land…</p></div>
      <button class="btn" style="width:100%;margin-top:8px" data-a="other">${icon('parcel')} Another field</button>
      <p class="small muted" style="margin-top:10px">Soil on the map: ${esc(soil || 'not available, so a loamy soil is assumed')}</p>
      <p class="small muted">${rain ? 'Rain: last 10 years here, <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.' : 'Rain: usual for inland South India, as the local record is not available now.'} Runoff shares, pond allowance and filter layers: ICAR, <a href="https://epubs.icar.org.in/index.php/IndFarm/article/view/131369" target="_blank" rel="noopener">Indian Farming, November 2022</a>. These are the low, dependable shares; a wet year gives more. How deep each layer is in the 1.5 m pit is our own split. The pond is sized to fill about twice a year. <a href="https://agritech.tnau.ac.in/agriculture/agri_majorareas_dryland_enggmeasures_farm_ponds.html" target="_blank" rel="noopener">TNAU</a> suggests a smaller start: 8 m × 8 m, 1.5 m deep, for every 1 to 2 hectares. Bunded or ploughed fields lose less rain, so expect less water from them.</p>
      <p class="note warn">A guide for planning. Ask your Agricultural Engineering Department office before digging: they check the site and can tell you about subsidies.</p>`;
    $('[data-a="other"]', el).onclick = () => pickField(openHarvest, { done: 'Work it out', leave: () => pn.close() });
    const box = $('#hvWhere', el);
    analyse(field.geometry).then(r => {
      const low = r.P.reduce((s, p) => (p.h < s.h ? p : s)), top = r.P.reduce((s, p) => (p.h > s.h ? p : s)), fall = top.h - low.h || 0;
      if (!box.isConnected) return;
      box.innerHTML = fall < 0.7 ? '<p class="pc-line">The map shows this land as almost level. Put it where rain water already collects or leaves the field.</p>'
        : `<p class="pc-line">Water collects on the low side, about <b>${fall.toFixed(1)} m</b> lower than the highest part.</p><button class="btn" style="width:100%" data-a="show">${icon('pin')} Show the low side on the map</button>`;
      const b = $('[data-a="show"]', box);
      if (b) b.onclick = () => {
        pn.close(); flyTo([low.lat, low.lon], 18);
        const mk = L.layerGroup([L.geoJSON(field.geometry, { style: { color: '#ffd400', weight: 3, fill: false }, interactive: false }), L.circleMarker([low.lat, low.lon], { radius: 9, color: '#fff', weight: 3, fillColor: '#257de0', fillOpacity: 1 }).bindTooltip('Low side: pond or pit here', { permanent: true, direction: 'top', offset: [0, -8] })]).addTo(map);
        setTimeout(() => mk.remove(), 60000);
      };
    }).catch(() => { if (box.isConnected) box.innerHTML = '<p class="pc-line">Put it on the low side of the land, where rain water already collects or leaves the field.</p>'; });
  });
  return pn;
}
