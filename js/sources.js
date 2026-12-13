// Public map services used by the app (no login, CORS-enabled where we fetch JSON).
//  - TNGIS (Tamil Nadu Geographic Information System) GeoServer: cadastral parcels, villages, thematic layers.
//    Tamil Nadu only: elsewhere the app works without land records.
//  - NRSC Bhuvan: landform and crack-line maps of every state (1:50,000); Ground Water Prospects map (image tiles).
//  - OpenStreetMap (Overpass): streams and tanks outside Tamil Nadu.
//  - Macrostrat: the world geology map, for the kind of rock where no government well says.
import { latLngToMerc, mercToLonLat, distanceToGeometry } from './geo.js';
import { DISTRICTS } from './districts.js';
import { LANDFORM, PROSPECTS, statesFor } from './states.js';

export const TNGIS_WMS = 'https://tngis.tn.gov.in/app/wms';
export const TNGIS_WFS = 'https://tngis.tn.gov.in/app/wfs';
export const BHUVAN_WMS = 'https://bhuvan-vec1.nrsc.gov.in/bhuvan/wms';
export const BHUVAN2_WMS = 'https://bhuvan-vec2.nrsc.gov.in/bhuvan/wms'; // allows reading from the page (CORS)
const OVERPASS = ['https://overpass-api.de/api/interpreter']; // often busy: the app does without it then

/** Roughly inside Tamil Nadu, where the TNGIS land records are (a district's box: also a strip of the neighbours). */
export const inTN = (lat, lon) => DISTRICTS.some(d => { const [w, s, e, n] = d.bbox; return lon >= w && lon <= e && lat >= s && lat <= n; });

export const LYR = {
  parcel: 'cadastral_analysis:fmb_ulpin',
  village: 'generic_viewer:revenue_villages',
  geomorph: 'generic_viewer:geomorphology',
  soil: 'generic_viewer:soil',
  elevation: 'generic_viewer:elevation_raster',
  slope: 'generic_viewer:tn_slope',
  drainage: 'generic_viewer:drainage',
  waterbody: 'tngis_basemap:basemap_all_water_bodies',
  // Ground water prospects (Bhuvan / Rajiv Gandhi National Drinking Water Mission), every state that has one
  gwp: Object.keys(PROSPECTS).map(k => `gw:${k}_LGEOM`).join(','),
};
export const GWP_LEGEND = `${BHUVAN_WMS}?REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT=image/png&LAYER=gw:TN_LGEOM`;

/** Default timing for one lookup: backup request after `gap` ms, up to `tries` requests, give up after `total` ms. */
export const NET = { tries: 3, gap: 6000, total: 25000 };

async function fetchJSON(url, signal) {
  const r = await fetch(url, { signal });
  if (!r.ok) {
    const e = new Error(`Map server returned ${r.status}`);
    e.retry = r.status >= 500 || r.status === 429;
    throw e;
  }
  const txt = await r.text();
  // GeoServer reports overload and internal errors as XML; worth another try.
  if (txt.trimStart().startsWith('<')) throw Object.assign(new Error('Map server error. Try again.'), { retry: true });
  return JSON.parse(txt);
}

/**
 * GET JSON from a flaky server. TNGIS sometimes leaves a request hanging for 20–40 s while an identical one
 * answers in under a second, so when an answer is slow we send a backup copy and take whichever arrives first.
 * At most two requests are in flight (the server is HTTP/1.1, and its map tiles need connections too).
 * Retry copies carry `_r=n` so the browser cannot merge them with the stuck request; the service worker
 * drops `_r` when it caches answers for offline use.
 */
function getJSON(url, opts = {}) {
  const { tries, gap, total } = { ...NET, ...opts };
  return new Promise((resolve, reject) => {
    const ctls = [];
    let done = false, started = 0, failed = 0, lastErr = null, next;
    const finish = (ok, v) => {
      if (done) return;
      done = true; clearTimeout(next); clearTimeout(deadline);
      ctls.forEach(c => c.abort());
      ok ? resolve(v) : reject(v);
    };
    const giveUp = () => {
      if (!lastErr || lastErr.name === 'AbortError') return finish(false, new Error('Map server is slow to respond. Try again.'));
      if (lastErr instanceof TypeError) return finish(false, new Error('Could not reach the map server.'));
      finish(false, lastErr);
    };
    const deadline = setTimeout(giveUp, total);
    const launch = () => {
      if (done || started >= tries) return;
      const n = started++;
      if (n) window.dispatchEvent(new CustomEvent('lw:net-retry', { detail: { attempt: n + 1, url } }));
      if (n >= 2) ctls[n - 2].abort(); // keep at most two in flight
      const ctl = new AbortController();
      ctls.push(ctl);
      fetchJSON(n ? `${url}&_r=${n}` : url, ctl.signal).then(v => finish(true, v), e => {
        if (done) return;
        failed++;
        const allFailed = started >= tries && failed >= started;
        if (e.name === 'AbortError') { if (allFailed) giveUp(); return; } // superseded by a newer copy
        lastErr = e;
        if (e instanceof TypeError && !navigator.onLine) return finish(false, new Error('You are offline.'));
        if (e.retry === false) return finish(false, e); // e.g. 400 bad request: another copy won't help
        if (started < tries) { clearTimeout(next); next = setTimeout(launch, 700); }
        else if (allFailed) giveUp();
      });
      if (started < tries) { clearTimeout(next); next = setTimeout(launch, gap); }
    };
    launch();
  });
}

const DEPTH = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
/** Reproject a GeoJSON geometry from EPSG:3857 to lon/lat. */
export function fromMerc(g) {
  if (!g) return null;
  const f = c => mercToLonLat(c[0], c[1]);
  const walk = (c, d) => (d === 0 ? f(c) : c.map(x => walk(x, d - 1)));
  return { type: g.type, coordinates: walk(g.coordinates, DEPTH[g.type]) };
}

/** WMS GetFeatureInfo at a point. Returns features with lon/lat geometry – or, with `props`, only those properties. */
export async function featureInfo(layer, lat, lon, { half = 30, count = 1, props } = {}) {
  const [x, y] = latLngToMerc(lat, lon);
  const p = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', LAYERS: layer, QUERY_LAYERS: layer, STYLES: '',
    FORMAT: 'image/png', INFO_FORMAT: 'application/json', I: '50', J: '50', WIDTH: '101', HEIGHT: '101',
    CRS: 'EPSG:3857', BBOX: `${x - half},${y - half},${x + half},${y + half}`, FEATURE_COUNT: String(count),
  });
  if (props) p.set('propertyName', props.join(','));
  const j = await getJSON(`${TNGIS_WMS}?${p}`);
  return (j.features || []).map(f => ({ ...f, geometry: fromMerc(f.geometry) }));
}

/** WFS GetFeature. bbox = [minLon, minLat, maxLon, maxLat]. */
export async function wfs(typeName, { cql, bbox, props, max = 500, geomName = 'the_geom', srs = 'EPSG:3857', net } = {}) {
  const p = new URLSearchParams({ service: 'WFS', version: '1.0.0', request: 'GetFeature', typeName, outputFormat: 'application/json', srsName: srs, maxFeatures: String(max) });
  if (props) p.set('propertyName', props.join(','));
  if (cql) {
    p.set('CQL_FILTER', bbox ? `${cql} AND BBOX(${geomName},${bbox.join(',')})` : cql);
  } else if (bbox) {
    p.set('BBOX', `${bbox.join(',')},EPSG:4326`);
  }
  const j = await getJSON(`${TNGIS_WFS}?${p}`, { gap: 8000, total: 30000, ...net });
  return (j.features || []).map(f => ({ ...f, geometry: srs === 'EPSG:3857' ? fromMerc(f.geometry) : f.geometry }));
}

const clean = s => (s || '').toString().replace(/\.+$/, '').trim();
const safeCode = s => String(s).replace(/[^0-9A-Za-z/\-]/g, '');

/* ---------- Land records ---------- */

export async function parcelAt(lat, lon) {
  if (!inTN(lat, lon)) return null;
  const [f] = await featureInfo(LYR.parcel, lat, lon, { half: 15 });
  return f || null;
}

export async function villageAt(lat, lon) {
  if (!inTN(lat, lon)) return null;
  const [f] = await featureInfo(LYR.village, lat, lon, { half: 15 });
  if (!f) return null;
  const p = f.properties;
  return {
    village: clean(p.village_name || p.vill_name), taluk: clean(p.taluk_name), district: clean(p.district_name || p.dist_name),
    villageCode: p.correcte_1, talukCode: p.ed_tlkcode, districtCode: p.ed_distr_1,
  };
}

/** All subdivisions of one survey number. codes: {district_code, taluk_code, village_code}. */
export async function surveyParcels(codes, surveyNo, bbox) {
  const cql = `district_code=${parseInt(codes.district_code, 10)} AND taluk_code=${parseInt(codes.taluk_code, 10)} AND village_code='${safeCode(codes.village_code)}' AND survey_number='${safeCode(surveyNo)}'`;
  return wfs(LYR.parcel, { cql, bbox, max: 400 });
}

/** Villages of a district: [{name, taluk, code, talukCode, bbox}] */
export async function villagesOfDistrict(districtCode) {
  const pad = String(districtCode).padStart(2, '0');
  const feats = await wfs(LYR.village, {
    cql: `ed_distr_1='${pad}'`, props: ['village_name', 'taluk_name', 'correcte_1', 'ed_tlkcode'], srs: 'EPSG:4326', max: 3000,
    net: { gap: 12000, total: 45000 }, // a big list: give a slow mobile connection time before sending a copy
  });
  return feats.map(f => ({
    name: clean(f.properties.village_name), taluk: clean(f.properties.taluk_name),
    code: f.properties.correcte_1, talukCode: f.properties.ed_tlkcode, bbox: f.bbox || null,
  })).filter(v => v.name && v.code).sort((a, b) => a.name.localeCompare(b.name));
}

/* ---------- Site context for borewell planning ---------- */

function nearest(feats, lat, lon, nameFn) {
  let best = null;
  for (const f of feats) {
    const d = distanceToGeometry([lat, lon], f.geometry);
    if (!best || d < best.dist) best = { dist: d, name: nameFn(f.properties), feature: f };
  }
  return best;
}

/** Landform at a point. Names only: one landform's outline can be 17 MB. Tamil Nadu's map also says how deep
 *  the rock is weathered; elsewhere the national map (Bhuvan, 1:50,000) gives the landform only. */
export async function landformAt(lat, lon) {
  if (inTN(lat, lon)) {
    const f = await featureInfo(LYR.geomorph, lat, lon, { props: ['descr_l1', 'descr_l2', 'descr_l3', 'descr_l4', 'descr_l5'] }).then(([x]) => x?.properties).catch(() => null);
    if (f) return f;
  }
  return bhuvanLandform(lat, lon);
}
/** The Bhuvan landform map's description at a point, as {descr_l1: origin, descr_l2: landform}, or null. */
async function bhuvanLandform(lat, lon) {
  for (const k of statesFor(LANDFORM, lon, lat)) { // near a border two states' boxes overlap
    const l = `geomorphology:${k}_GM50K_0506`, d = 0.0005;
    const p = new URLSearchParams({ SERVICE: 'WMS', VERSION: '1.1.1', REQUEST: 'GetFeatureInfo', LAYERS: l, QUERY_LAYERS: l, STYLES: '', SRS: 'EPSG:4326',
      BBOX: [lon - d, lat - d, lon + d, lat + d].map(v => v.toFixed(5)).join(','), WIDTH: '3', HEIGHT: '3', X: '1', Y: '1', FEATURE_COUNT: '1', INFO_FORMAT: 'application/json', propertyName: 'Des' });
    const des = (await getJSON(`${BHUVAN2_WMS}?${p}`)).features?.[0]?.properties?.Des;
    if (des) { const [origin, ...rest] = des.split('-'); return { descr_l1: origin.trim(), descr_l2: rest.join(' – ').trim() }; }
  }
  return null;
}

/** The soil map's description of the soil here, or null (Tamil Nadu only). */
export const soilAt = (lat, lon) => (inTN(lat, lon) ? featureInfo(LYR.soil, lat, lon, { props: ['descriptio'] }).then(([f]) => f?.properties?.descriptio || null) : Promise.resolve(null));

/** The kind of rock from the world geology map (coarse: tens of km), {name, lith}, or null. */
export async function rockAt(lat, lon) {
  const j = await getJSON(`https://macrostrat.org/api/v2/geologic_units/map?lat=${lat.toFixed(2)}&lng=${lon.toFixed(2)}&scale=tiny`, { tries: 2, total: 15000 });
  const d = j.success?.data?.[0];
  return d ? { name: d.name, lith: d.lith } : null;
}

/** Streams and tanks in a box [w, s, e, n] from OpenStreetMap: {streams, tanks} of {type, coordinates, name}. */
export async function osmWater([w, s, e, n]) {
  const bb = `${s.toFixed(4)},${w.toFixed(4)},${n.toFixed(4)},${e.toFixed(4)}`;
  const q = `[out:json][timeout:25];(way["waterway"~"^(river|stream|canal|drain|ditch|brook)$"](${bb});way["natural"="water"](${bb});way["landuse"="reservoir"](${bb}););out geom(${bb});`; // big lakes drawn as relations are left out: slow to fetch
  let j = null;
  for (const url of OVERPASS) { // a busy server answers with an error page: try the next
    j = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(10000) })
      .then(r => (r.ok ? r.text() : '')).then(t => (t.trimStart().startsWith('{') ? JSON.parse(t) : null)).catch(() => null);
    if (j?.elements) break;
  }
  if (!j?.elements) throw new Error('The stream map server did not answer');
  const streams = [], tanks = [], line = g => g.map(p => [+p.lon.toFixed(5), +p.lat.toFixed(5)]);
  for (const el of j.elements) {
    const name = el.tags?.name || '';
    if (el.type === 'way' && el.geometry?.length > 1) (el.tags?.waterway ? streams : tanks).push(el.tags?.waterway ? { type: 'LineString', coordinates: line(el.geometry), name } : { type: 'Polygon', coordinates: [line(el.geometry)], name });
  }
  return { streams, tanks };
}

export async function siteContext(lat, lon) {
  const box = (d) => [lon - d, lat - d, lon + d, lat + d], tn = inTN(lat, lon);
  const osm = tn ? null : osmWater(box(0.025)).then(o => ({ streams: o.streams.map(g => ({ geometry: g, properties: { name: g.name } })), tanks: o.tanks.map(g => ({ geometry: g, properties: { name: g.name } })) }));
  const ground = groundAt(lat, lon);
  const tasks = {
    geomorph: landformAt(lat, lon),
    soil: soilAt(lat, lon).then(descriptio => (descriptio ? { descriptio } : null)),
    elevation: ground.then(g => g.elevation),
    slope: ground.then(g => g.slope),
    drainage: tn ? wfs(LYR.drainage, { bbox: box(0.012), max: 300 }).then(fs => nearest(fs, lat, lon, p => p.feature_na || p.discr || 'Stream'))
      : osm.then(o => nearest(o.streams, lat, lon, p => p.name || 'Stream')),
    water: tn ? wfs(LYR.waterbody, { bbox: box(0.025), max: 200 }).then(fs => nearest(fs, lat, lon, p => clean(p.water_body_name) || 'Water body'))
      : osm.then(o => nearest(o.tanks, lat, lon, p => p.name || 'Water body')),
  };
  const keys = Object.keys(tasks);
  const res = await Promise.allSettled(Object.values(tasks));
  const out = { errors: [] };
  res.forEach((r, i) => {
    if (r.status === 'fulfilled') out[keys[i]] = r.value;
    else { out[keys[i]] = undefined; out.errors.push(keys[i]); }
  });
  if (out.elevation != null && (out.elevation < -100 || out.elevation > 9000)) out.elevation = null;
  if (out.slope != null && (out.slope < 0 || out.slope > 90)) out.slope = null;
  return out;
}

/** Ground height (m) and slope (degrees) at a point, from the world elevation tiles used by the flow map. */
async function groundAt(lat, lon) {
  const { demSampler } = await import('./flowmap.js');
  const d = 0.0006, el = await demSampler(lat - d, lon - d, lat + d, lon + d, 14), mLat = 110574, mLon = 111320 * Math.cos((lat * Math.PI) / 180), h = 30;
  const z = el(lat, lon), dx = (el(lat, lon + h / mLon) - el(lat, lon - h / mLon)) / (2 * h), dy = (el(lat + h / mLat, lon) - el(lat - h / mLat, lon)) / (2 * h);
  return { elevation: Number.isFinite(z) ? z : null, slope: Number.isFinite(dx + dy) ? (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI : null };
}

/** Indicative groundwater prospect from NRSC hydro-geomorphology descriptors. */
export function prospectFromLandform(g) {
  if (!g) return null;
  const parts = [g.descr_l1, g.descr_l2, g.descr_l3, g.descr_l4, g.descr_l5].filter(Boolean);
  const s = parts.join(' | ').toLowerCase();
  const has = (...w) => w.some(x => s.includes(x));
  let level, score, why;
  if (has('water body', 'water bodies', 'reservoir', 'river', 'tank', 'lake', 'pond')) { level = 'Water body'; score = null; why = 'The point falls on a mapped water body.'; }
  else if (has('coastal', 'beach', 'tidal', 'swamp', 'mud flat', 'salt', 'lagoon', 'creek')) { level = 'Moderate'; score = 1.8; why = 'Coastal landform: water usually available but salinity risk.'; }
  else if (has('valley fill', 'valley', 'flood plain', 'floodplain', 'channel', 'palaeo', 'alluvial', 'deltaic', 'buried pediment', 'pediplain - deep', 'deep')) { level = 'Good'; score = 3; why = 'Valley / alluvial / deeply weathered zone – favourable for groundwater.'; }
  else if (has('weathered pediplain', 'pediplain') && has('moderate')) { level = 'Moderate'; score = 2; why = 'Moderately weathered pediplain.'; }
  else if (has('pediplain') && has('shallow')) { level = 'Moderate–Poor'; score = 1.4; why = 'Shallow weathering – limited storage.'; }
  else if (has('pediplain', 'plateau weathered', 'upland')) { level = 'Moderate'; score = 1.8; why = 'Plain / pediplain landform.'; }
  else if (has('plateau') && has('highly dissected')) { level = 'Poor'; score = 0.6; why = 'Cut up by valleys – rain runs off.'; }
  else if (has('plateau') && has('moderately dissected')) { level = 'Poor–Moderate'; score = 1.1; why = 'Plateau partly cut by valleys.'; }
  else if (has('plateau') && (has('slightly dissected', 'undissected', 'low dissected') || !has('hill'))) { level = 'Moderate'; score = 1.5; why = 'Flat plateau top.'; }
  else if (has('plain') && !has('hill')) { level = 'Moderate'; score = 1.8; why = 'Plain.'; }
  else if (has('pediment', 'inselberg')) { level = 'Poor–Moderate'; score = 1; why = 'Pediment – thin soil over rock; depends on fractures.'; }
  else if (has('hill', 'ridge', 'escarpment', 'dyke', 'residual', 'denudational', 'structural', 'plateau', 'mesa', 'butte')) { level = 'Poor'; score = 0.5; why = 'Hill / ridge – runoff zone; prospects mostly in valleys.'; }
  else if (has('mining', 'quarry', 'urban', 'habitation', 'built')) { level = 'Varies'; score = 1.2; why = 'Disturbed / built-up area.'; }
  else { level = 'Unclassified'; score = 1.5; why = ''; }
  return { level, score, why, chain: parts.join(' › ') };
}
