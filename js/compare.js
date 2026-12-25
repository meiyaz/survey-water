// Your own bores side by side. Public maps cannot tell points 50 m apart from each other; what the bores struck
// underground can. With three or more bores that struck the same crack, its direction and tilt follow from the
// depths (a geologist's "three-point" method): the plane through the three strike points. The map then shows the
// depth at which a new bore would meet that crack.
import { sheet, esc, icon, $$ } from './ui.js';
import { map } from './map.js';
import { getWells, showWell, placesHome, strikesOf, showYield } from './bore.js';
import { haversine, makeLocal } from './geo.js';
import { demSampler, saltApart } from './flowmap.js';

const FT = 0.3048, NEAR = 300;
const drilled = w => w.depthFt && !['candidate', 'recharge', 'drilling'].includes(w.status);
const ft = m => `${Math.round(m / FT)} ft`;
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const dirName = az => DIRS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

/** Drilled bores within 300 m of w, w first. */
export function boreGroup(w) {
  return getWells().filter(x => drilled(x) && haversine([w.lat, w.lon], [x.lat, x.lon]) <= NEAR)
    .sort((a, b) => haversine([w.lat, w.lon], [a.lat, a.lon]) - haversine([w.lat, w.lon], [b.lat, b.lon]));
}
/** Groups of two or more drilled bores close together. */
export function boreGroups() {
  const used = new Set(), out = [];
  for (const w of getWells().filter(drilled)) {
    if (used.has(w.id)) continue;
    const g = boreGroup(w).filter(x => !used.has(x.id));
    if (g.length >= 2) { g.forEach(x => used.add(x.id)); out.push(g); }
  }
  return out;
}

/** The strike most likely to be the main water: the most water, else the deepest. */
const mainStrike = w => { const s = strikesOf(w); return s.length ? s.reduce((a, b) => ((b.q ?? -1) > (a.q ?? -1) || ((b.q ?? -1) === (a.q ?? -1) && b.ft > a.ft) ? b : a)) : null; };

/** The plane through the chosen strike points: {a, b, c} with height z = a·x + b·y + c (metres), or null. */
function plane(pts) {
  const n = pts.length; if (n < 3) return null;
  let sx = 0, sy = 0, sz = 0; for (const p of pts) { sx += p.x; sy += p.y; sz += p.z; }
  const mx = sx / n, my = sy / n, mz = sz / n;
  let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0;
  for (const p of pts) { const X = p.x - mx, Y = p.y - my, Z = p.z - mz; xx += X * X; xy += X * Y; yy += Y * Y; xz += X * Z; yz += Y * Z; }
  const det = xx * yy - xy * xy, span = Math.max(xx, yy);
  if (det < 0.02 * span * span) return null; // the bores stand nearly in a line
  const a = (xz * yy - yz * xy) / det, b = (yz * xx - xz * xy) / det;
  return { a, b, c: mz - a * mx - b * my, mx, my, mz };
}

/**
 * Where the crack shared by your bores near a point would be met under it: {d (m below ground), codes, dip} or null.
 * Needs 3+ drilled bores within 300 m that recorded where water came in, lying on one plane (within 6 m).
 */
export async function crackAt(lat, lon) {
  const g = getWells().filter(w => drilled(w) && mainStrike(w) && haversine([lat, lon], [w.lat, w.lon]) <= NEAR);
  if (g.length < 3 || g.some(a => g.some(b => saltApart(a, b)))) return null; // sweet beside salty: not one crack
  const loc = makeLocal(lat, lon);
  let el = null;
  try { const d = 0.004; el = await demSampler(lat - d, lon - d, lat + d, lon + d, 14); } catch { /* level ground */ }
  const h = (la, lo) => (el ? el(la, lo) : 0);
  const pts = g.map(w => { const [x, y] = loc.fwd(w.lon, w.lat); return { x, y, z: h(w.lat, w.lon) - mainStrike(w).ft * FT }; });
  const P = plane(pts);
  if (!P) return null;
  const dip = (Math.atan(Math.hypot(P.a, P.b)) * 180) / Math.PI;
  if (dip > 70 || Math.max(...pts.map(p => Math.abs(p.z - (P.a * p.x + P.b * p.y + P.c)))) > 6) return null;
  const d = h(lat, lon) - P.c; // the point is the origin of the local frame
  return d > 0 ? { d, codes: g.map(w => w.code), dip } : null;
}

let layer = null;
export function clearCompare() { layer?.remove(); layer = null; }

/** The comparison sheet for a group of bores. */
export async function openCompare(group, { back } = {}) {
  clearCompare();
  const pick = new Map(group.map(w => [w.id, mainStrike(w)?.ft ?? null]));
  const lat0 = group.reduce((s, w) => s + w.lat, 0) / group.length, lon0 = group.reduce((s, w) => s + w.lon, 0) / group.length, loc = makeLocal(lat0, lon0);
  // Ground height at each bore, so a crack struck at the same depth under higher ground is not taken as level
  let ground = null;
  try { const d = 0.004, el = await demSampler(lat0 - d, lon0 - d, lat0 + d, lon0 + d, 14); ground = w => el(w.lat, w.lon); } catch { /* flat ground assumed */ }

  const render = () => {
    clearCompare();
    const rows = group.map(w => {
      const s = strikesOf(w), yl = showYield(w);
      return `<tr><td><b>${esc(w.code)}</b></td><td>${w.depthFt ? `${Math.round(w.depthFt)} ft` : '–'}</td>
        <td>${s.length ? `<select data-w="${w.id}">${s.map(x => `<option value="${x.ft}" ${x.ft === pick.get(w.id) ? 'selected' : ''}>${Math.round(x.ft)} ft${x.q != null ? ` · ${x.q} in` : ''}</option>`).join('')}</select>` : '<span class="muted">none</span>'}</td>
        <td>${yl}</td><td>${w.swlFt != null ? `${Math.round(w.swlFt)} ft` : '–'}</td></tr>`;
    }).join('');
    const pts = group.filter(w => pick.get(w.id) != null).map(w => {
      const [x, y] = loc.fwd(w.lon, w.lat), g = ground ? ground(w) : 0;
      return { w, x, y, g, z: g - pick.get(w.id) * FT };
    });
    const missing = group.filter(w => pick.get(w.id) == null).map(w => w.code);
    const out = [];
    const P = plane(pts);
    if (pts.length < 3) out.push(['•', `Add the depth where water came in for ${missing.join(', ') || 'a third bore'} (Edit). With 3 bores the app finds which way the crack runs.`]);
    else if (!P) out.push(['–', 'The bores stand almost in a line: the crack direction cannot be found. A bore off that line would settle it.']);
    else {
      const grad = Math.hypot(P.a, P.b), dip = (Math.atan(grad) * 180) / Math.PI, down = (Math.atan2(-P.a, -P.b) * 180) / Math.PI;
      const g0 = ground ? pts.reduce((s, p) => s + p.g, 0) / pts.length : 0;
      const depthAt = (x, y) => g0 - (P.a * x + P.b * y + P.c);
      const fit = Math.max(...pts.map(p => Math.abs(p.z - (P.a * p.x + P.b * p.y + P.c))));
      if (dip < 3) out.push(['+', `Same crack, lying flat at about ${ft(depthAt(0, 0))} under all ${pts.length}. A new bore close by should meet it at that depth.`]);
      else if (dip > 70) out.push(['–', `Too steep to be one crack (${Math.round(dip)}°). These are likely different cracks: choose other depths above.`]);
      else {
        const r = 30, dx = Math.sin((down * Math.PI) / 180), dy = Math.cos((down * Math.PI) / 180);
        out.push(['+', `Crack dips ${Math.round(dip)}° toward ${dirName(down)}, running ${dirName(down + 90)}–${dirName(down - 90)}.`]);
        out.push(['•', `30 m ${dirName(down)} of the middle: met at ~${ft(depthAt(r * dx, r * dy))}. 30 m ${dirName(down + 180)}: ~${ft(depthAt(-r * dx, -r * dy))}. Along ${dirName(down + 90)}–${dirName(down - 90)}: ~${ft(depthAt(0, 0))}.`]);
        drawPlane(P, depthAt, loc, down);
      }
      if (pts.length > 3 && fit > 6) out.push(['–', `The ${pts.length} depths do not lie on one plane (off by up to ${ft(fit)}): there is more than one crack.`]);
      if (!ground) out.push(['•', 'Ground taken as level (no height data offline).']);
    }
    // What differs between the bores themselves
    const lv = group.filter(w => w.swlFt != null);
    if (lv.length >= 2) {
      const hi = lv.reduce((a, b) => (a.swlFt < b.swlFt ? a : b)), lo = lv.reduce((a, b) => (a.swlFt > b.swlFt ? a : b));
      if (lo.swlFt - hi.swlFt >= 20) out.push(['•', `Water stands ${Math.round(lo.swlFt - hi.swlFt)} ft lower in ${lo.code} than in ${hi.code}: different cracks, or ${lo.code} is pumped harder.`]);
    }
    out.push(['•', `Do they share water? Run one motor for an hour and measure the level in the others before and after. A drop means one crack feeds both.`]);

    const b = sheet.show(`<div class="sh-head"><h2>Compare ${group.length} bores<span class="sub">${group.map(w => esc(w.code)).join(', ')} · within ${Math.round(Math.max(...group.map(w => haversine([group[0].lat, group[0].lon], [w.lat, w.lon]))))} m</span></h2>
        <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
      <table class="cmp"><thead><tr><th></th><th>Depth</th><th>Main water</th><th>Yield</th><th>Level</th></tr></thead><tbody>${rows}</tbody></table>
      <ul class="geo-list">${out.map(([s, t]) => `<li><span class="geo-s ${s === '+' ? 'good' : s === '–' ? 'bad' : ''}">${s}</span><div><p style="color:inherit;margin:0">${esc(t)}</p></div></li>`).join('')}</ul>
      <div class="row">${group.map(w => `<button class="btn" data-id="${w.id}">${esc(w.code)}</button>`).join('')}</div>`, 'half');
    $$('select[data-w]', b).forEach(s => { s.onchange = () => { pick.set(s.dataset.w, +s.value); render(); }; });
    $$('[data-id]', b).forEach(x => { x.onclick = () => { clearCompare(); showWell(x.dataset.id); }; });
    b.querySelector('[data-a="close"]').onclick = () => { clearCompare(); (back || (() => placesHome()))(); };
    // Anything else shown in the sheet takes the drawing off the map
    const mo = new MutationObserver(() => { if (!sheet.body.querySelector('table.cmp')) { clearCompare(); mo.disconnect(); } });
    mo.observe(sheet.body, { childList: true });
  };
  render();
  const pad = 0.0008;
  map.fitBounds([[Math.min(...group.map(w => w.lat)) - pad, Math.min(...group.map(w => w.lon)) - pad], [Math.max(...group.map(w => w.lat)) + pad, Math.max(...group.map(w => w.lon)) + pad]], { paddingBottomRight: [0, window.innerHeight * 0.45] });
}

/** Lines of equal depth to the crack, every 50 ft, over 150 m around the bores, and an arrow down its tilt. */
function drawPlane(P, depthAt, loc, down) {
  const R = 150, step = 50 * FT, items = [];
  const d0 = depthAt(0, 0), dx = Math.sin((down * Math.PI) / 180), dy = Math.cos((down * Math.PI) / 180);
  const grad = Math.hypot(P.a, P.b); // metres of depth per metre along the tilt
  for (let k = -12; k <= 12; k++) {
    const D = Math.round((d0 + k * step) / step) * step, t = (D - d0) / grad; // how far along the tilt that depth lies
    if (Math.abs(t) > R || D <= 0) continue;
    const cx = t * dx, cy = t * dy, ex = -dy * R, ey = dx * R;
    const a = loc.inv(cx - ex, cy - ey), b = loc.inv(cx + ex, cy + ey), m = loc.inv(cx + ex * 0.55, cy + ey * 0.55);
    items.push(L.polyline([[a[1], a[0]], [b[1], b[0]]], { color: '#0369a1', weight: 2, dashArray: '6 5', opacity: 0.9, interactive: false }));
    items.push(L.marker([m[1], m[0]], { interactive: false, icon: L.divIcon({ className: 'gw-num', html: `${Math.round(D / FT)} ft`, iconSize: null }) }));
  }
  const s = loc.inv(0, 0), e = loc.inv(dx * 60, dy * 60);
  items.push(L.polyline([[s[1], s[0]], [e[1], e[0]]], { color: '#0f172a', weight: 3, interactive: false }));
  items.push(L.circleMarker([e[1], e[0]], { radius: 4, color: '#0f172a', fillOpacity: 1, interactive: false }));
  layer = L.layerGroup(items).addTo(map);
}
