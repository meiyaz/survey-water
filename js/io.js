// Export (GeoJSON / KML / CSV), full backup and restore. Everything is generated on the device.
import { db, uid } from './db.js';
import { panel, toast, icon, shareOrDownload, confirmBox, $ } from './ui.js';
import { STATUS, reload } from './bore.js';

const stamp = () => new Date().toISOString().slice(0, 10);
// Water strikes as text, e.g. "180 ft (0.5 in); 420 ft (1 in)"
const strikesStr = w => (w.strikes || []).map(x => `${Math.round(x.ft)} ft${x.q != null ? ` (${x.q} in)` : ''}`).join('; ');
const xml = s => String(s ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const FIELDS = ['code', 'name', 'status', 'owner', 'lat', 'lon', 'acc', 'method', 'drilledOn', 'depthFt', 'casingFt', 'firstWaterFt', 'strikes', 'diaIn', 'swlFt', 'yield', 'yieldUnit', 'tds', 'taste', 'motorHp', 'pumpFt', 'costRs', 'contractor', 'notes'];

function geojson(wells) {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: wells.map(w => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [+w.lon.toFixed(7), +w.lat.toFixed(7)] },
      properties: Object.fromEntries(FIELDS.filter(k => !['lat', 'lon'].includes(k)).map(k => [k, w[k] ?? null])),
    })),
  }, null, 1);
}

function kml(wells) {
  const styles = Object.entries(STATUS).map(([k, s]) => {
    const c = s.color.slice(1); // KML colour is aabbggrr
    return `<Style id="${k}"><IconStyle><color>ff${c.slice(4, 6)}${c.slice(2, 4)}${c.slice(0, 2)}</color><scale>1.1</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>`;
  }).join('');
  const pm = wells.map(w => `<Placemark><name>${xml(w.code)}${w.name ? ` ${xml(w.name)}` : ''}</name><styleUrl>#${w.status}</styleUrl>
<description>${xml([STATUS[w.status]?.label, w.depthFt ? `Depth ${Math.round(w.depthFt)} ft` : '', w.strikes?.length ? `Water struck at ${strikesStr(w)}` : '', w.yield ? `Yield ${w.yield} ${w.yieldUnit}` : '', w.acc ? `GPS ±${w.acc} m` : '', w.notes].filter(Boolean).join(' | '))}</description>
<Point><coordinates>${w.lon.toFixed(7)},${w.lat.toFixed(7)},0</coordinates></Point></Placemark>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Borewells ${stamp()}</name>${styles}\n${pm}</Document></kml>`;
}

function csv(wells) {
  const q = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [FIELDS.join(','), ...wells.map(w => FIELDS.map(k => q(k === 'lat' || k === 'lon' ? w[k]?.toFixed(7) : k === 'strikes' ? strikesStr(w) : w[k])).join(','))].join('\n');
}

const blobToDataURL = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
const dataURLToBlob = async u => (await fetch(u)).blob();

async function backup(withPhotos) {
  const out = { app: 'landwell', version: 1, exportedAt: new Date().toISOString() };
  for (const s of ['wells', 'readings', 'parcels']) out[s] = await db.all(s);
  if (withPhotos) out.photos = await Promise.all((await db.all('photos')).map(async p => ({ ...p, blob: await blobToDataURL(p.blob) })));
  return JSON.stringify(out);
}

async function restore(text) {
  const j = JSON.parse(text);
  let added = 0;
  if (j.app === 'landwell') {
    const existing = new Set((await db.all('wells')).map(w => w.id));
    for (const w of j.wells || []) { if (!existing.has(w.id)) added++; await db.put('wells', w); }
    for (const r of j.readings || []) await db.put('readings', r);
    for (const p of j.parcels || []) await db.put('parcels', p);
    for (const p of j.photos || []) await db.put('photos', { ...p, blob: await dataURLToBlob(p.blob) });
  } else if (j.type === 'FeatureCollection') {
    for (const f of j.features || []) {
      if (f.geometry?.type !== 'Point') continue;
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties || {};
      await db.put('wells', { ...p, id: uid(), code: p.code || p.name || `IMP-${++added}`, status: STATUS[p.status] ? p.status : 'working', lat, lon, method: p.method || 'import', createdAt: Date.now(), updatedAt: Date.now() });
      added++;
    }
  } else throw new Error('Not a LandWell backup or GeoJSON file');
  await reload();
  return added;
}

export async function openExport() {
  const wells = await db.all('wells');
  const nPhotos = (await db.all('photos')).length;
  const pn = panel({
    title: 'Export & backup',
    body: `<p class="hint">${wells.length} borewell/site record(s), ${nPhotos} photo(s). Data lives only on this phone – take a backup now and then.</p>
      <div class="section-title">Share borewell map</div>
      <ul class="menu-list">
        <li><button data-x="kml">${icon('pin')}<span><b>KML</b> – opens in Google Earth / My Maps</span></button></li>
        <li><button data-x="geojson">${icon('doc')}<span><b>GeoJSON</b> – for QGIS and GIS tools</span></button></li>
        <li><button data-x="csv">${icon('list')}<span><b>CSV</b> – for Excel / Sheets</span></button></li>
      </ul>
      <div class="section-title">Full backup</div>
      <ul class="menu-list">
        <li><button data-x="backup">${icon('download')}<span><b>Backup file</b> – borewells, readings, saved lands</span></button></li>
        <li><button data-x="backupP">${icon('camera')}<span><b>Backup with photos</b> – larger file</span></button></li>
        <li><button data-x="restore">${icon('upload')}<span><b>Restore / import</b> – backup file or GeoJSON points</span></button></li>
      </ul>
      <input type="file" id="restoreFile" accept=".json,.geojson,application/json,application/geo+json" hidden>`,
  });
  const send = (text, name, type) => shareOrDownload({ title: name, file: new File([text], name, { type }) });
  pn.body.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => {
    const x = b.dataset.x;
    if (x !== 'restore' && x !== 'backup' && x !== 'backupP' && !wells.length) return toast('No borewells to export yet');
    if (x === 'kml') send(kml(wells), `borewells_${stamp()}.kml`, 'application/vnd.google-earth.kml+xml');
    if (x === 'geojson') send(geojson(wells), `borewells_${stamp()}.geojson`, 'application/geo+json');
    if (x === 'csv') send(csv(wells), `borewells_${stamp()}.csv`, 'text/csv');
    if (x === 'backup' || x === 'backupP') send(await backup(x === 'backupP'), `landwell_backup_${stamp()}.json`, 'application/json');
    if (x === 'restore') $('#restoreFile', pn.el).click();
  });
  $('#restoreFile', pn.el).onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!(await confirmBox(`Import "${f.name}"? Records with the same ID will be replaced; others are added.`, { ok: 'Import' }))) return;
    try { const n = await restore(await f.text()); toast(`Imported (${n} new record${n === 1 ? '' : 's'})`); pn.close(); }
    catch (err) { toast(`Import failed: ${err.message}`, 4500); }
  };
}
