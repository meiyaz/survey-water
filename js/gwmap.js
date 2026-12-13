// The groundwater map. Zoomed in, every field is coloured by its chance of a good bore (clues.js), with the crack
// lines in the rock. Zoomed out, it shows how deep water stands in summer, from government wells, with the readings
// written on it. A small key under the search box says which of the two is showing.
import { map, setOverlay } from './map.js';
import { clueTile, tileOf, LEVELS, levelOf } from './clues.js';
import { summerLevels, levelColor, SCALE, fmtDepth } from './groundwater.js';
import { popover, icon, $ } from './ui.js';

export const FIELD_ZOOM = 14;
const MAX_TILES = 9;

export function gwMapLayer() {
  const grp = L.layerGroup([], { attribution: 'Sentinel-2 © ESA / Microsoft Planetary Computer · Crack lines © NRSC Bhuvan' });
  const shown = new Map(); // square → its picture and lines
  let op = 0.6, surface = null, labels = null, seq = 0, busy = 0;

  const paint = t => {
    const N = 220, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'), im = g.createImageData(N, N), { s, w, n, e } = t.b, rgb = LEVELS.map(l => [1, 3, 5].map(i => parseInt(l.color.slice(i, i + 2), 16)));
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const sc = t.at(n - ((j + 0.5) / N) * (n - s), w + ((i + 0.5) / N) * (e - w)).score, k = (j * N + i) * 4;
      if (sc == null) continue; // open water stays clear
      const col = rgb[LEVELS.indexOf(levelOf(sc))]; im.data[k] = col[0]; im.data[k + 1] = col[1]; im.data[k + 2] = col[2]; im.data[k + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const pic = L.imageOverlay(c.toDataURL(), [[s, w], [n, e]], { opacity: op, interactive: false, className: 'gw-pic' });
    const lines = t.lines.map(l => L.polyline(l.line.map(q => [q[1], q[0]]), { color: l.kind === 'dyke' ? '#111827' : '#e11d8f', weight: l.kind === 'stream crack' ? 2 : 3, dashArray: l.kind === 'dyke' ? null : '7 6', opacity: 0.9, interactive: false }));
    const cross = t.crosses.map(([lo, la]) => L.circleMarker([la, lo], { radius: 6, color: '#e11d8f', weight: 2, fillColor: '#fff', fillOpacity: 0.9, interactive: false }));
    return L.layerGroup([pic, ...lines, ...cross]);
  };

  async function fields(my) {
    const b = map.getBounds(), c = map.getCenter(), [x0, y0] = tileOf(b.getSouth(), b.getWest()), [x1, y1] = tileOf(b.getNorth(), b.getEast()), [cx, cy] = tileOf(c.lat, c.lng);
    let want = [];
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) want.push([x, y, Math.hypot(x - cx, y - cy)]);
    want = want.sort((p, q) => p[2] - q[2]).slice(0, MAX_TILES);
    const keys = new Set(want.map(w => `${w[0]},${w[1]}`));
    // Gone from view, or a clue was missing a minute ago: take it off and ask again
    for (const [k, l] of shown) if (!keys.has(k) || (l.lacks && Date.now() - l.lacks > 60000)) { grp.removeLayer(l); shown.delete(k); }
    const todo = want.filter(w => !shown.has(`${w[0]},${w[1]}`));
    if (!todo.length) return key('fields');
    key('fields', 'busy'); busy++;
    let failed = 0, next = 0;
    const run = async () => { // two squares at a time, the middle of the screen first
      while (next < todo.length && my === seq) {
        const [x, y] = todo[next++], k = `${x},${y}`;
        try { const t = await clueTile(x, y); if (my === seq && map.hasLayer(grp) && !shown.has(k)) { const l = paint(t); if (t.missing.length) l.lacks = Date.now(); shown.set(k, l); grp.addLayer(l); } } catch { failed++; }
      }
    };
    await Promise.all([run(), run()]);
    busy--;
    if (my === seq) key('fields', failed === todo.length ? (navigator.onLine ? 'fail' : 'offline') : '');
  }

  async function levels(my) {
    key('depth');
    let lv;
    const bb = map.getBounds();
    try { lv = await summerLevels(bb.getSouth(), bb.getWest(), bb.getNorth(), bb.getEast()); } catch (err) { return key('depth', /zoom/i.test(err.message) ? 'zoom' : 'offline'); }
    if (my !== seq || !map.hasLayer(grp)) return;
    const size = map.getSize(), STEP = 9, W = Math.ceil(size.x / STEP), H = Math.ceil(size.y / STEP), c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const p = map.containerPointToLatLng([(i + 0.5) * STEP, (j + 0.5) * STEP]), v = lv.at(p.lat, p.lng); if (v != null) { g.fillStyle = levelColor(v); g.fillRect(i, j, 1, 1); } }
    if (surface) grp.removeLayer(surface);
    surface = L.imageOverlay(c.toDataURL(), L.latLngBounds(map.containerPointToLatLng([0, H * STEP]), map.containerPointToLatLng([W * STEP, 0])), { opacity: op, interactive: false }).addTo(grp);
    if (labels) grp.removeLayer(labels);
    const b = map.getBounds(), here = map.getZoom() >= 11 ? lv.stations.filter(s => b.contains([s.lat, s.lon])) : [], used = [];
    labels = L.layerGroup(here.filter(s => { const p = map.latLngToContainerPoint([s.lat, s.lon]); if (used.some(q => Math.abs(q.x - p.x) < 54 && Math.abs(q.y - p.y) < 22)) return false; used.push(p); return true; })
      .map(s => L.marker([s.lat, s.lon], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="gw-num">${fmtDepth(s.low)}</div>` }) }))).addTo(grp);
  }

  const draw = () => {
    const my = ++seq, near = map.getZoom() >= FIELD_ZOOM;
    if (near) { for (const l of [surface, labels]) if (l) grp.removeLayer(l); surface = labels = null; fields(my); }
    else { for (const l of shown.values()) grp.removeLayer(l); shown.clear(); levels(my); }
  };
  grp.on('add', () => { map.on('moveend', draw); draw(); });
  grp.on('remove', () => { map.off('moveend', draw); seq++; shown.forEach(l => grp.removeLayer(l)); shown.clear(); surface = labels = null; key(null); });
  grp.setOpacity = v => { op = v; surface?.setOpacity(v); shown.forEach(l => l.eachLayer(x => x instanceof L.ImageOverlay && x.setOpacity(v))); return grp; };
  return grp;
}

/* ---------- The key on the map ---------- */
const NOTE = { busy: 'Reading satellite images…', fail: 'Not available now. Move the map to try again.', offline: 'Needs internet the first time', zoom: 'Zoom in to see water depth' };
function key(what, state = '') {
  const el = $('#gwKey');
  if (!what) { el.hidden = true; return; }
  el.hidden = false;
  const depth = what === 'depth', cols = depth ? SCALE.map(s => s[1]) : LEVELS.map(l => l.color);
  el.innerHTML = `<b>${depth ? 'Water depth in summer' : 'Chance of a good bore'}</b><span class="gk"><em>${depth ? 'Near' : 'Low'}</em>${cols.map(c => `<i style="background:${c}"></i>`).join('')}<em>${depth ? 'Deep' : 'High'}</em></span>${state ? `<small>${state === 'busy' ? '<span class="spinner"></span> ' : ''}${NOTE[state]}</small>` : depth ? '<small>Zoom in to see field by field</small>' : ''}`;
  el.onclick = openKey;
}

export const fieldLegend = () => `<div class="gw-zones">${LEVELS.map(l => `<div class="gw-zone"><span class="sw" style="background:${l.color}"></span><div>${l.name}</div></div>`).join('')}
    <div class="gw-zone"><span class="sw" style="height:0;border-top:3px dashed #e11d8f;background:none"></span><div>Crack line in the rock: bores near one often give more water</div></div>
    <div class="gw-zone"><span class="sw" style="height:3px;background:#111827"></span><div>Dyke: a wall of hard rock that holds water back</div></div>
    <div class="gw-zone"><span class="sw" style="width:12px;height:12px;border-radius:50%;border:2px solid #e11d8f;background:#fff"></span><div>Two crack lines cross: geologists look here first</div></div></div>`;

function openKey() {
  let lo = 0;
  const rows = SCALE.map(([t, c]) => { const a = fmtDepth(lo), z = fmtDepth(t); const lab = t === Infinity ? `deeper than ${a}` : lo === 0 ? `up to ${z}` : `${a} to ${z}`; lo = t; return `<div class="gw-key"><span style="background:${c}"></span>${lab}</div>`; }).join('');
  const p = popover(`<h3>Groundwater map</h3>
    <div class="section-title">Zoomed in: chance of a good bore</div>${fieldLegend()}
    <p class="small">Compared with typical farm land. It joins four things: how green each field stays in summer (satellite, 10 m), crack lines in the rock, how the ground lies, and how deeply the rock is weathered.</p>
    <p class="small muted">Checked against 289 government open wells: around the greenest third, water stood at about ${fmtDepth(6)} in summer, against ${fmtDepth(8.6)} around the driest third. That is a real but modest link, so read this as a better or poorer chance, not a promise.</p>
    <div class="section-title">Zoomed out: water depth in summer</div><div class="gw-scale">${rows}</div>
    <p class="small muted">From about 5,000 government wells. Fields next to each other share nearly the same water depth. What changes from field to field is how much a bore gives.</p>
    <button class="btn" style="width:100%" data-a="off">${icon('close')} Hide this map</button>`);
  $('[data-a="off"]', p.el).onclick = () => { p.close(); setOverlay('gwmap', false); };
}
