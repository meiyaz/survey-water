// Map: basemaps, overlays, my-location, measuring, crosshair picking.
import { TNGIS_WMS, BHUVAN_WMS, LYR, GWP_LEGEND } from './sources.js';
import { getSettings, saveSettings } from './db.js';
import { sheet, popover, toast, esc, $, icon, banner, backLayer } from './ui.js';
import { watch, roughFix, geoErrorText, quality } from './gps.js';
import { haversine, fmtDist, makeLocal, ringAreaXY, areaUnits, n2, n0 } from './geo.js';
import { gwLayer, gwLegendHtml } from './groundwater.js';
import { gwMapLayer, fieldLegend } from './gwmap.js';

export let map;
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';

const BASEMAPS = {
  sat: { name: 'Satellite', make: () => L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 21, crossOrigin: true, attribution: 'Imagery © Esri, Maxar, Earthstar' }) },
  hybrid: {
    name: 'Hybrid', make: () => L.layerGroup([
      L.tileLayer(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 21, crossOrigin: true, attribution: 'Imagery © Esri, Maxar, Earthstar' }),
      L.tileLayer(`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 21, crossOrigin: true }),
      L.tileLayer(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 21, crossOrigin: true }),
    ]),
  },
  streets: { name: 'Streets', make: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21, crossOrigin: true, attribution: '© OpenStreetMap contributors' }) },
  topo: { name: 'Terrain', make: () => L.tileLayer(`${ESRI}/World_Topo_Map/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 18, maxZoom: 21, crossOrigin: true, attribution: '© Esri' }) },
};

// 512px WMS tiles = 4× fewer requests. TNGIS serves map tiles and lookups from one host and the browser
// allows ~6 connections per host, so fewer tile requests keeps survey lookups from queueing behind them.
const wms = (url, layers, opts = {}) => L.tileLayer.wms(url, { layers, format: 'image/png', transparent: true, version: '1.1.1', maxZoom: 21, tileSize: 512, keepBuffer: 1, ...opts });

// Wells and well-recharge works built under the rural job scheme (MGNREGA), geotagged with photos by field
// staff and published on ISRO Bhuvan. One map layer per kind, told apart by colour (the server draws every
// point as the same pin, so each kind gets a colour filter). Bhuvan does not let other web apps read the
// point details, so only the pins are shown.
const NREGA_WMS = 'https://bhuvan-vec3.nrsc.gov.in/bhuvan/wms';
export const NREGA_KINDS = [
  { cls: 'nrega-ow', label: 'Open well built or repaired under the scheme', color: '#2563eb',
    subs: ['0949', '09092', '0901', '10025', '10024', '1005', '1403', '15069', '15068', '10006', '15020', '15156'] },
  { cls: 'nrega-bw', label: 'Recharge pit or filter beside a borewell – an existing borewell is here', color: '#ea580c',
    subs: ['09086', '02094', '15091', '0235', '0237', '02161'] },
  { cls: 'nrega-or', label: 'Recharge filter beside an open well – an existing open well is here', color: '#d946ef',
    subs: ['09085', '02095', '02096', '15092', '15093', '0936', '0224', '0238'] },
];
function nregaLayer() {
  const grp = L.layerGroup(NREGA_KINDS.map(k => wms(NREGA_WMS, 'nrega:nrega_phase2_poly', {
    minZoom: 12, tileSize: 1024, className: k.cls, CQL_FILTER: `subcategory_id in (${k.subs.map(x => `'${x}'`).join(',')})`,
    attribution: 'MGNREGA assets © MoRD / NRSC Bhuvan',
  })));
  grp.setOpacity = v => grp.eachLayer(l => l.setOpacity(v));
  return grp;
}
const nregaLegend = () => `<div class="gw-zones">${NREGA_KINDS.map(k => `<div class="gw-zone"><span class="sw" style="background:${k.color};border-radius:50% 50% 50% 0;transform:rotate(-45deg);width:14px;height:14px;flex:0 0 14px"></span><div>${k.label}</div></div>`).join('')}</div>
  <p class="note">Only works done under the rural job scheme (MGNREGA) are mapped – most private borewells and wells are not. Zoom in (street level) to see the pins. To record one you find, tap <b>Add borewell</b> and pick the spot on the map.</p>`;

export const OVERLAYS = {
  gwmap: { name: 'Groundwater map', desc: 'Chance of a good bore, field by field; zoomed out, water depth', on: true, opacity: 0.6,
    legendHtml: fieldLegend, make: () => gwMapLayer() },
  gwlevels: { name: 'Govt water-level wells', desc: 'Depth to water in observation wells, TN SW&GW Dept', on: true, opacity: 1,
    legendHtml: gwLegendHtml, make: () => gwLayer() },
  cadastral: { name: 'Survey boundaries', desc: 'Tamil Nadu only (TNGIS); zoom in to see', on: true, opacity: 1,
    make: () => wms(TNGIS_WMS, LYR.parcel, { minZoom: 14, crossOrigin: true, attribution: 'Cadastral © TNGIS' }) },
  villages: { name: 'Village boundaries', desc: 'Tamil Nadu only (TNGIS)', opacity: 0.8,
    make: () => wms(TNGIS_WMS, LYR.village, { minZoom: 10, crossOrigin: true, attribution: 'TNGIS' }) },
  gwp: { name: 'ISRO groundwater prospects', desc: 'Bhuvan – probable depth & yield', opacity: 0.4, legend: GWP_LEGEND,
    make: () => wms(BHUVAN_WMS, LYR.gwp, { attribution: 'Ground water prospects © NRSC/ISRO Bhuvan' }) },
  geomorph: { name: 'Hydro-geomorphology', desc: 'Tamil Nadu only (TNGIS)', opacity: 0.5,
    legend: `${TNGIS_WMS}?REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT=image/png&LAYER=${LYR.geomorph}`,
    make: () => wms(TNGIS_WMS, LYR.geomorph, { crossOrigin: true, attribution: 'TNGIS' }) },
  drainage: { name: 'Streams / drainage', desc: 'Tamil Nadu only (TNGIS)', opacity: 0.9,
    make: () => wms(TNGIS_WMS, LYR.drainage, { minZoom: 11, crossOrigin: true, attribution: 'TNGIS' }) },
  nrega: { name: 'Govt-scheme wells (MGNREGA)', desc: 'Open wells and borewell / well recharge works, Bhuvan · zoom in', opacity: 1,
    legendHtml: nregaLegend, make: () => nregaLayer() },
  water: { name: 'Tanks & water bodies', desc: 'Tamil Nadu only (TNGIS / WRD)', opacity: 0.8,
    make: () => wms(TNGIS_WMS, LYR.waterbody, { minZoom: 10, crossOrigin: true, attribution: 'TNGIS' }) },
};

let baseLayer, baseKey, overlayLayers = {};

export async function initMap() {
  const s = await getSettings();
  const last = s.view || { center: [22.5, 79.5], zoom: 5 }; // India
  map = L.map('map', { zoomControl: false, attributionControl: true, maxZoom: 21, minZoom: 4, tapTolerance: 20, worldCopyJump: true })
    .setView(last.center, last.zoom);
  map.attributionControl.setPrefix(false);
  setBasemap(s.basemap || 'sat', false);
  map.on('moveend', () => {
    const c = map.getCenter();
    saveSettings({ view: { center: [c.lat, c.lng], zoom: map.getZoom() } });
  });
  map.createPane('highlight').style.zIndex = 450;
  map.createPane('wells').style.zIndex = 620;
  return map;
}

export function setBasemap(key, persist = true) {
  if (!BASEMAPS[key]) key = 'sat';
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = BASEMAPS[key].make().addTo(map);
  baseLayer.bringToBack?.();
  baseKey = key;
  if (persist) saveSettings({ basemap: key });
}

async function overlayPrefs() {
  const s = await getSettings();
  return s.overlays || {};
}
async function isOn(id) {
  const p = await overlayPrefs();
  const k = `on:${id}`;
  return k in p ? p[k] : !!OVERLAYS[id].on;
}
export async function setOverlay(id, on) {
  const p = { ...(await overlayPrefs()), [`on:${id}`]: on };
  await saveSettings({ overlays: p });
  applyOverlay(id, on);
}
async function opacityOf(id) {
  const p = await overlayPrefs();
  return p[`op:${id}`] ?? OVERLAYS[id].opacity;
}
function applyOverlay(id, on, opacity) {
  const def = OVERLAYS[id];
  if (on) {
    if (!overlayLayers[id]) overlayLayers[id] = def.make();
    if (opacity != null) overlayLayers[id].setOpacity(opacity);
    if (!map.hasLayer(overlayLayers[id])) overlayLayers[id].addTo(map);
  } else if (overlayLayers[id] && map.hasLayer(overlayLayers[id])) {
    map.removeLayer(overlayLayers[id]);
  }
}

export async function showOverlays() {
  for (const id of Object.keys(OVERLAYS)) applyOverlay(id, await isOn(id), await opacityOf(id));
}

export async function showLayersPanel() {
  const rows = [];
  for (const [id, o] of Object.entries(OVERLAYS)) {
    const on = await isOn(id);
    const op = await opacityOf(id);
    rows.push(`<div class="layer-opt">
      <div class="grow"><b>${esc(o.name)}</b><small>${esc(o.desc)}${o.legend || o.legendHtml ? ` · <a href="#" data-legend="${id}">legend</a>` : ''}</small></div>
      <input type="range" min="0.15" max="1" step="0.05" value="${op}" data-op="${id}" aria-label="${esc(o.name)} opacity">
      <label class="switch"><input type="checkbox" data-ov="${id}" ${on ? 'checked' : ''}><span></span></label>
    </div>`);
  }
  const p = popover(`<h3>Map</h3>
    <div class="basemaps">${Object.entries(BASEMAPS).map(([k, b]) => `<button data-bm="${k}" class="${k === baseKey ? 'on' : ''}">${esc(b.name)}</button>`).join('')}</div>
    <div class="section-title">Overlays</div>
    ${rows.join('')}
    <div id="legendBox"></div>`);
  p.el.querySelectorAll('[data-bm]').forEach(b => b.onclick = () => {
    setBasemap(b.dataset.bm);
    p.el.querySelectorAll('[data-bm]').forEach(x => x.classList.toggle('on', x === b));
  });
  p.el.querySelectorAll('[data-ov]').forEach(c => c.onchange = () => setOverlay(c.dataset.ov, c.checked));
  p.el.querySelectorAll('[data-op]').forEach(r => r.oninput = async () => {
    const id = r.dataset.op, v = +r.value;
    overlayLayers[id]?.setOpacity(v);
    const prefs = { ...(await overlayPrefs()), [`op:${id}`]: v };
    saveSettings({ overlays: prefs });
  });
  p.el.querySelectorAll('[data-legend]').forEach(a => a.onclick = e => {
    e.preventDefault();
    const o = OVERLAYS[a.dataset.legend];
    $('#legendBox', p.el).innerHTML = `<div class="section-title">${esc(o.name)} legend</div>${o.legendHtml ? o.legendHtml() : `<img class="legend-img" src="${o.legend}" alt="Legend" loading="lazy">`}
      ${a.dataset.legend === 'gwp' ? '<p class="note">Colour = probable yield, hatch direction = probable well depth (&lt;30 m, 30–80 m, &gt;80 m). Mapped at 1:50,000 scale – use as a guide for the area, not for exact points.</p>' : ''}`;
    const chk = p.el.querySelector(`[data-ov="${a.dataset.legend}"]`);
    if (chk && !chk.checked) { chk.checked = true; setOverlay(a.dataset.legend, true); }
  });
}

/** Turn an overlay on, optionally showing its legend. */
export async function enableOverlay(id, showLegend = false) {
  const o = OVERLAYS[id];
  if (!o) return;
  await setOverlay(id, true);
  if (showLegend && (o.legend || o.legendHtml)) {
    popover(`<h3>${esc(o.name)}</h3><p class="small muted" style="margin:0">${esc(o.desc)} · layer turned on</p>
      ${o.legendHtml ? o.legendHtml() : `<img class="legend-img" src="${o.legend}" alt="Legend">`}
      ${id === 'gwp' ? '<p class="note">Colour = probable yield, hatch direction = probable well depth (&lt;30 m, 30–80 m, &gt;80 m). Mapped at 1:50,000 scale, so read it for the area around your point, not the exact spot. Change opacity from the Layers button.</p>' : ''}`);
  } else toast(`${o.name} on`);
}

/* ---------- Fit helpers (keep things visible above the sheet) ---------- */
export function padding() {
  return { paddingTopLeft: [24, $('#gwKey').hidden ? 80 : 150], paddingBottomRight: [24, sheet.visible() + 24] };
}
export function fitBounds(bounds, maxZoom = 19) {
  map.fitBounds(bounds, { ...padding(), maxZoom });
}
export function flyTo(latlng, zoom = 18) {
  const targetZoom = Math.max(map.getZoom(), zoom);
  const offsetY = (sheet.visible() - 70) / 2;
  const pt = map.project(latlng, targetZoom).add([0, offsetY]);
  map.setView(map.unproject(pt, targetZoom), targetZoom);
}

/* ---------- My location ---------- */
let meMarker, meCircle, stopWatch, follow = false, lastFix = null;
const fixListeners = new Set(), failListeners = new Set();
export const getLastFix = () => lastFix;
export function onFix(fn) { fixListeners.add(fn); return () => fixListeners.delete(fn); }

export function startLocating({ center = true } = {}) {
  const btn = $('#locateBtn');
  if (stopWatch) {
    // second press: toggle follow mode / recentre
    follow = !follow;
    btn.classList.toggle('following', follow);
    if (lastFix) flyTo([lastFix.lat, lastFix.lon], Math.max(map.getZoom(), 17));
    return;
  }
  btn.classList.add('active', 'finding');
  let first = center, exact = false;
  const place = f => {
    const ll = [f.lat, f.lon];
    if (!meMarker) {
      meCircle = L.circle(ll, { radius: f.acc, color: '#1a73e8', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
      meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [0, 0] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    } else { meMarker.setLatLng(ll); meCircle.setLatLng(ll).setRadius(f.acc); }
    return ll;
  };
  // Go to the rough position at once; only the GPS itself counts as a fix for the tools
  roughFix(f => { if (stopWatch && !exact) { const ll = place(f); if (first) flyTo(ll, f.acc > 300 ? 14 : 17); } });
  stopWatch = watch(f => {
    lastFix = f;
    const ll = place(f);
    if (!exact) { exact = true; btn.classList.remove('finding'); }
    if (first) { first = false; flyTo(ll, 18); toast(`Location ±${Math.round(f.acc)} m (${quality(f.acc).label})`); }
    else if (follow) map.panTo(ll, { animate: true });
    fixListeners.forEach(fn => fn(f));
  }, e => { toast(geoErrorText(e), 4500); stopLocating(); failListeners.forEach(fn => fn(e)); });
}
export function stopLocating() {
  stopWatch?.(); stopWatch = null; follow = false;
  $('#locateBtn').classList.remove('active', 'following', 'finding');
  if (meMarker) { map.removeLayer(meMarker); map.removeLayer(meCircle); meMarker = meCircle = null; }
}
/** Where the phone is (starts locating if needed): the first fix good to 20 m, or the best one 3 s after the first. */
export function nextFix(timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (lastFix && Date.now() - lastFix.t < 10000 && lastFix.acc <= 20) return resolve(lastFix);
    let best = null, soon;
    const end = err => {
      off(); failListeners.delete(fail); clearTimeout(t); clearTimeout(soon);
      if (best) resolve(best); else reject(err);
    };
    const fail = e => end(new Error(geoErrorText(e)));
    const off = onFix(f => { if (!best || f.acc < best.acc) best = f; if (best.acc <= 20) end(); else soon ??= setTimeout(end, 3000); });
    failListeners.add(fail);
    const t = setTimeout(() => end(new Error('GPS is taking too long. Move to open sky and try again.')), timeoutMs);
    if (!stopWatch) startLocating({ center: false });
  });
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden && stopWatch && !window.__keepGps) stopLocating();
});

/* ---------- Crosshair picking ---------- */
export function crosshairLatLng() {
  const el = $('#crosshair');
  const r = el.getBoundingClientRect();
  return map.containerPointToLatLng([r.left, r.top]);
}
export function positionCrosshair() {
  const el = $('#crosshair');
  const top = 70;
  const sheetTop = window.innerHeight - sheet.visible();
  el.style.top = `${Math.round((top + sheetTop) / 2)}px`;
}
/**
 * Let the user pan the map under a fixed crosshair, then confirm.
 * renderSheet(update) must return HTML containing [data-pick="ok"] and [data-pick="cancel"].
 */
export function pickOnMap({ title, html, onMove }) {
  return new Promise(resolve => {
    const el = $('#crosshair');
    el.hidden = false;
    banner(title);
    const body = sheet.show(html, 'peek');
    positionCrosshair();
    const move = () => onMove?.(crosshairLatLng(), body);
    map.on('move', move);
    move();
    let done = false;
    const bl = backLayer(() => finish(null));
    function finish(val) {
      if (done) return; done = true;
      el.hidden = true; banner(null); map.off('move', move); bl.close();
      resolve(val);
    }
    body.querySelector('[data-pick="ok"]').onclick = () => finish(crosshairLatLng());
    body.querySelector('[data-pick="cancel"]').onclick = () => finish(null);
  });
}

/* ---------- Measure tool ---------- */
let measuring = null;
export function toggleMeasure(restoreSheet, draw = null) {
  if (measuring) { measuring.stop(); return; }
  const pts = [];
  const group = L.layerGroup().addTo(map);
  const btn = $('#measureBtn');
  btn.classList.add('active');
  banner(draw?.hint || 'Tap points on the map to measure');
  const render = () => {
    group.clearLayers();
    pts.forEach(p => L.circleMarker(p, { radius: 6, color: '#fff', weight: 2, fillColor: '#111827', fillOpacity: 1 }).addTo(group));
    if (pts.length > 1) {
      L.polyline(pts, { color: '#ffd400', weight: 3 }).addTo(group);
      for (let i = 1; i < pts.length; i++) {
        const d = haversine([pts[i - 1].lat, pts[i - 1].lng], [pts[i].lat, pts[i].lng]);
        const mid = L.latLng((pts[i - 1].lat + pts[i].lat) / 2, (pts[i - 1].lng + pts[i].lng) / 2);
        L.tooltip({ permanent: true, direction: 'center', className: 'measure-label' }).setLatLng(mid).setContent(fmtDist(d)).addTo(group);
      }
    }
    if (pts.length > 2) L.polygon(pts, { color: '#ffd400', weight: 0, fillOpacity: 0.18, interactive: false }).addTo(group);
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += haversine([pts[i - 1].lat, pts[i - 1].lng], [pts[i].lat, pts[i].lng]);
    let areaHtml = '', areaLine = '';
    if (pts.length > 2) {
      const loc = makeLocal(pts[0].lat, pts[0].lng);
      const a = areaUnits(Math.abs(ringAreaXY(pts.map(p => loc.fwd(p.lng, p.lat)))));
      areaLine = ` · ${a.acres >= 1 ? `${n2(a.acres)} acres` : `${n2(a.cents)} cents`}`;
      areaHtml = `<div class="grid3" style="margin-top:8px"><div class="stat"><b>${n0(a.m2)}</b><small>sq. m</small></div><div class="stat"><b>${n2(a.cents)}</b><small>cents</small></div><div class="stat"><b>${n2(a.acres)}</b><small>acres</small></div></div>
        <div class="small muted" style="margin-top:6px">${n0(a.sqft)} sq.ft · ${a.haAre} Ha.Are · closing side ${fmtDist(haversine([pts[pts.length - 1].lat, pts[pts.length - 1].lng], [pts[0].lat, pts[0].lng]))}</div>`;
    }
    sheet.show(`<div class="sh-head"><h2>${draw ? esc(draw.title) : 'Measure'}<span class="sub">${draw ? (pts.length ? `${pts.length} corner${pts.length > 1 ? 's' : ''}${areaLine || ' – tap at least 3'}` : 'Tap each corner, going round the field') : pts.length ? `${pts.length} point${pts.length > 1 ? 's' : ''}` : 'Tap the map to add points'}</span></h2>
        <button class="sh-close" data-m="done" aria-label="Close">${icon('close')}</button></div>
      ${draw ? '' : `<div class="big-num">${fmtDist(total)}</div>${areaHtml}`}
      <div class="row" style="margin-top:10px"><button class="btn" data-m="undo" ${pts.length ? '' : 'disabled'}>Undo</button><button class="btn" data-m="clear" ${pts.length ? '' : 'disabled'}>Clear</button><button class="btn primary" data-m="${draw ? 'use' : 'done'}" ${draw && pts.length < 3 ? 'disabled' : ''}>${draw ? esc(draw.done) : 'Done'}</button></div>`, pts.length > 2 && !draw ? 'half' : 'peek');
    sheet.body.querySelectorAll('[data-m]').forEach(b => b.onclick = () => {
      if (b.dataset.m === 'undo') { pts.pop(); render(); }
      else if (b.dataset.m === 'clear') { pts.length = 0; render(); }
      else if (b.dataset.m === 'use') { const out = pts.slice(); restoreSheet = null; measuring.stop(); draw.onDone(out); }
      else measuring.stop();
    });
  };
  const click = e => { pts.push(e.latlng); render(); };
  map.on('click', click);
  const bl = backLayer(() => measuring?.stop(true));
  measuring = {
    active: true,
    stop(fromBack) {
      map.off('click', click); map.removeLayer(group); btn.classList.remove('active'); banner(null);
      measuring = null; if (!fromBack) bl.close();
      restoreSheet?.();
    },
  };
  render();
}
export const isMeasuring = () => !!measuring;
/** Let the user tap the corners of an area. {title, hint, done (button text), onDone(points), onCancel}. */
export function drawArea(o) {
  if (measuring) measuring.stop();
  toggleMeasure(o.onCancel, o);
}
