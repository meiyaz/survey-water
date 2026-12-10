// Public map services used by the app (no login, CORS-enabled where we fetch JSON).
//  - TNGIS (Tamil Nadu Geographic Information System) GeoServer: cadastral parcels, villages, thematic layers.
//  - NRSC Bhuvan: Ground Water Prospects map (displayed as image tiles + official legend).
import { latLngToMerc, mercToLonLat, distanceToGeometry } from './geo.js';

export const TNGIS_WMS = 'https://tngis.tn.gov.in/app/wms';
export const TNGIS_WFS = 'https://tngis.tn.gov.in/app/wfs';
export const BHUVAN_WMS = 'https://bhuvan-vec1.nrsc.gov.in/bhuvan/wms';

export const LYR = {
  parcel: 'cadastral_analysis:fmb_ulpin',
  village: 'generic_viewer:revenue_villages',
  geomorph: 'generic_viewer:geomorphology',
  soil: 'generic_viewer:soil',
  elevation: 'generic_viewer:elevation_raster',
  slope: 'generic_viewer:tn_slope',
  drainage: 'generic_viewer:drainage',
  waterbody: 'tngis_basemap:basemap_all_water_bodies',
  // Ground water prospects (Bhuvan / Rajiv Gandhi National Drinking Water Mission), TN + neighbours
  gwp: 'gw:TN_LGEOM,gw:PY_LGEOM,gw:KL_LGEOM,gw:KA_LGEOM,gw:AP_LGEOM',
};
export const GWP_LEGEND = `${BHUVAN_WMS}?REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT=image/png&LAYER=gw:TN_LGEOM`;

async function getJSON(url, ms = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`Server returned ${r.status}`);
    const txt = await r.text();
    if (txt.trimStart().startsWith('<')) throw new Error('Map server error');
    return JSON.parse(txt);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Map server is slow to respond. Try again.');
    if (e instanceof TypeError) throw new Error(navigator.onLine ? 'Could not reach the map server.' : 'You are offline.');
    throw e;
  } finally { clearTimeout(t); }
}

const DEPTH = { Point: 0, MultiPoint: 1, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
/** Reproject a GeoJSON geometry from EPSG:3857 to lon/lat. */
export function fromMerc(g) {
  if (!g) return null;
  const f = c => mercToLonLat(c[0], c[1]);
  const walk = (c, d) => (d === 0 ? f(c) : c.map(x => walk(x, d - 1)));
  return { type: g.type, coordinates: walk(g.coordinates, DEPTH[g.type]) };
}

/** WMS GetFeatureInfo at a point. Returns features with lon/lat geometry. */
export async function featureInfo(layer, lat, lon, { half = 30, count = 1 } = {}) {
  const [x, y] = latLngToMerc(lat, lon);
  const p = new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', LAYERS: layer, QUERY_LAYERS: layer, STYLES: '',
    FORMAT: 'image/png', INFO_FORMAT: 'application/json', I: '50', J: '50', WIDTH: '101', HEIGHT: '101',
    CRS: 'EPSG:3857', BBOX: `${x - half},${y - half},${x + half},${y + half}`, FEATURE_COUNT: String(count),
  });
  const j = await getJSON(`${TNGIS_WMS}?${p}`);
  return (j.features || []).map(f => ({ ...f, geometry: fromMerc(f.geometry) }));
}

/** WFS GetFeature. bbox = [minLon, minLat, maxLon, maxLat]. */
export async function wfs(typeName, { cql, bbox, props, max = 500, geomName = 'the_geom', srs = 'EPSG:3857', ms } = {}) {
  const p = new URLSearchParams({ service: 'WFS', version: '1.0.0', request: 'GetFeature', typeName, outputFormat: 'application/json', srsName: srs, maxFeatures: String(max) });
  if (props) p.set('propertyName', props.join(','));
  if (cql) {
    p.set('CQL_FILTER', bbox ? `${cql} AND BBOX(${geomName},${bbox.join(',')})` : cql);
  } else if (bbox) {
    p.set('BBOX', `${bbox.join(',')},EPSG:4326`);
  }
  const j = await getJSON(`${TNGIS_WFS}?${p}`, ms);
  return (j.features || []).map(f => ({ ...f, geometry: srs === 'EPSG:3857' ? fromMerc(f.geometry) : f.geometry }));
}

const clean = s => (s || '').toString().replace(/\.+$/, '').trim();
const safeCode = s => String(s).replace(/[^0-9A-Za-z/\-]/g, '');

/* ---------- Land records ---------- */

export async function parcelAt(lat, lon) {
  const [f] = await featureInfo(LYR.parcel, lat, lon, { half: 15 });
  return f || null;
}

export async function villageAt(lat, lon) {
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
    cql: `ed_distr_1='${pad}'`, props: ['village_name', 'taluk_name', 'correcte_1', 'ed_tlkcode'], srs: 'EPSG:4326', max: 3000, ms: 30000,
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

export async function siteContext(lat, lon) {
  const box = (d) => [lon - d, lat - d, lon + d, lat + d];
  const tasks = {
    geomorph: featureInfo(LYR.geomorph, lat, lon).then(([f]) => f?.properties || null),
    soil: featureInfo(LYR.soil, lat, lon).then(([f]) => f?.properties || null),
    elevation: featureInfo(LYR.elevation, lat, lon).then(([f]) => f?.properties?.GRAY_INDEX ?? null),
    slope: featureInfo(LYR.slope, lat, lon).then(([f]) => f?.properties?.GRAY_INDEX ?? null),
    drainage: wfs(LYR.drainage, { bbox: box(0.012), max: 300 }).then(fs =>
      nearest(fs, lat, lon, p => p.feature_na || p.discr || 'Stream')),
    water: wfs(LYR.waterbody, { bbox: box(0.025), max: 200 }).then(fs =>
      nearest(fs, lat, lon, p => clean(p.water_body_name) || 'Water body')),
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

/** Indicative groundwater prospect from NRSC hydro-geomorphology descriptors. */
export function prospectFromLandform(g) {
  if (!g) return null;
  const parts = [g.descr_l1, g.descr_l2, g.descr_l3, g.descr_l4, g.descr_l5].filter(Boolean);
  const s = parts.join(' | ').toLowerCase();
  const has = (...w) => w.some(x => s.includes(x));
  let level, score, why;
  if (has('water body', 'reservoir', 'river', 'tank', 'lake', 'pond')) { level = 'Water body'; score = null; why = 'The point falls on a mapped water body.'; }
  else if (has('coastal', 'beach', 'tidal', 'swamp', 'mud flat', 'salt', 'lagoon', 'creek')) { level = 'Moderate'; score = 1.8; why = 'Coastal landform: water usually available but salinity risk.'; }
  else if (has('valley fill', 'valley', 'flood plain', 'floodplain', 'channel', 'palaeo', 'alluvial', 'deltaic', 'buried pediment', 'pediplain - deep', 'deep')) { level = 'Good'; score = 3; why = 'Valley / alluvial / deeply weathered zone – favourable for groundwater.'; }
  else if (has('weathered pediplain', 'pediplain') && has('moderate')) { level = 'Moderate'; score = 2; why = 'Moderately weathered pediplain.'; }
  else if (has('pediplain') && has('shallow')) { level = 'Moderate–Poor'; score = 1.4; why = 'Shallow weathering – limited storage.'; }
  else if (has('pediplain', 'plateau weathered', 'upland')) { level = 'Moderate'; score = 1.8; why = 'Plain / pediplain landform.'; }
  else if (has('pediment', 'inselberg')) { level = 'Poor–Moderate'; score = 1; why = 'Pediment – thin soil over rock; depends on fractures.'; }
  else if (has('hill', 'ridge', 'escarpment', 'dyke', 'residual', 'denudational', 'structural', 'plateau', 'mesa', 'butte')) { level = 'Poor'; score = 0.5; why = 'Hill / ridge – runoff zone; prospects mostly in valleys.'; }
  else if (has('mining', 'quarry', 'urban', 'habitation', 'built')) { level = 'Varies'; score = 1.2; why = 'Disturbed / built-up area.'; }
  else { level = 'Unclassified'; score = 1.5; why = ''; }
  return { level, score, why, chain: parts.join(' › ') };
}
