// Borewells: precise GPS marking, records, readings, photos, guide-to, new-site check.
// Borewells are located purely by coordinates (no survey-number linkage).
import { openCompare, boreGroup, boreGroups, crackAt } from './compare.js';
import { openReport, openSitesCompare } from './report.js';
import { map, fitBounds, flyTo, getLastFix, nextFix, pickOnMap, enableOverlay, isMeasuring } from './map.js';
import { siteContext, prospectFromLandform } from './sources.js';
import { estimateAt, estimateSnapshot, summaryHtml as gwSummaryHtml, profileSvg, fmtDepth as gwDepth, trendText } from './groundwater.js';
import { db, uid, getSettings } from './db.js';
import { analyse as analysePumpTest, openPumpTest } from './pumptest.js';
import { openFlowMap } from './flowmap.js';
import { openPumpCalc, quickAnalysis, analysisFor, summaryHtml as pumpSummaryHtml, inchToLph, hpFor } from './pumpcalc.js';
import { openDrillLog, readLog, stripSvg } from './drilllog.js';
import { openDrillCost } from './drillcost.js';
import { landResume, landsHtml, bindLands } from './land.js';
import { clueTile, tileOf, clueReasons, within } from './clues.js';
import { startWalk } from './walk.js';
import { setTab } from './app.js';
import { openWaterToday } from './watertoday.js';
import { openLowWater } from './lowwater.js';
import { openSizing } from './sizing.js';
import { sheet, panel, popover, toast, esc, icon, copyText, shareOrDownload, confirmBox, $, $$, vibrate, backLayer } from './ui.js';
import { captureAveraged, quality, startCompass, keepAwake, watch, geoErrorText } from './gps.js';
import { haversine, bearing, compass, fmtDist, fmtLatLon, toDMS, n0, parseCoords } from './geo.js';

export const STATUS = {
  working: { label: 'Working', color: '#1d8f4e' },
  low: { label: 'Low yield', color: '#e0a100' },
  seasonal: { label: 'Seasonal', color: '#0288d1' },
  dry: { label: 'Dry / failed', color: '#d32f2f' },
  abandoned: { label: 'Abandoned / capped', color: '#6b7280' },
  candidate: { label: 'Candidate site', color: '#8e24aa' },
  drilling: { label: 'Drilling now', color: '#f97316' },
  recharge: { label: 'Recharge pit', color: '#00897b' },
};
const OWNERS = { mine: 'Mine', neighbour: 'Neighbour', public: 'Public / Govt' };
const YIELD_UNITS = { inch: 'inch', lph: 'L/hr', lpm: 'L/min', gph: 'gal/hr' };

let wells = [];
let group, candMarker, guideLayer;
let selectedId = null;
let filter = 'all';
let settings;

export async function initBore() {
  group = L.layerGroup().addTo(map);
  settings = await getSettings();
  await reload();
  const lbl = () => map.getContainer().classList.toggle('no-labels', map.getZoom() < 16);
  map.on('zoomend', lbl); lbl();
}

export async function reload() {
  wells = (await db.all('wells')).sort((a, b) => (a.code || '').localeCompare(b.code || '', undefined, { numeric: true }));
  renderMarkers();
}
export const getWells = () => wells;

/** Take the mark of an unfinished site check off the map (another land was chosen). */
export function dropSiteMark() { if (candMarker) { map.removeLayer(candMarker); candMarker = null; renderMarkers(); } }

function renderMarkers() {
  group.clearLayers();
  for (const w of wells) {
    const st = STATUS[w.status] || STATUS.working;
    const m = L.marker([w.lat, w.lon], {
      pane: 'wells',
      icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="well-pin ${w.id === selectedId ? 'sel' : ''}"><div class="d ${w.status === 'candidate' ? 'cand' : ''}" style="background:${st.color}"></div><div class="lbl">${esc(w.code || '')}</div></div>` }),
      zIndexOffset: w.id === selectedId ? 1000 : 0,
    });
    m.on('click', e => {
      if (isMeasuring() || !$('#crosshair').hidden) { map.fire('click', { latlng: e.latlng }); return; }
      L.DomEvent.stopPropagation(e); showWell(w.id);
    });
    m.addTo(group);
  }
}

/* ---------- Units ---------- */
const FT = 0.3048;
const dU = () => settings.depthUnit === 'm' ? 'm' : 'ft';
const showDepth = ft => ft == null || ft === '' ? '–' : settings.depthUnit === 'm' ? `${(ft * FT).toFixed(1)} m` : `${Math.round(ft)} ft`;
const toInput = ft => ft == null || ft === '' ? '' : settings.depthUnit === 'm' ? +(ft * FT).toFixed(1) : +(+ft).toFixed(1);
const fromInput = v => v === '' || v == null || isNaN(+v) ? null : settings.depthUnit === 'm' ? +v / FT : +v;
export const showYield = w => w.yield ? `${w.yield} ${YIELD_UNITS[w.yieldUnit] || ''}` : '–';
// How much water came in at a strike, the way drillers say it: inches of flow from the bore
const STRIKE_Q = [['', 'Total flow?'], ['0', 'Wet / trace'], ['0.5', '½ inch'], ['1', '1 inch'], ['1.5', '1½ inch'], ['2', '2 inch'], ['3', '3 inch or more']];
const Q_SHORT = { 0: 'trace', 0.5: '½ in', 1: '1 in', 1.5: '1½ in', 2: '2 in', 3: '3+ in' };
const strikeRow = s => `<div class="strike"><input type="number" inputmode="decimal" placeholder="Depth" aria-label="Depth where water was struck (${dU()})" value="${s ? toInput(s.ft) : ''}">
  <select aria-label="How much water">${STRIKE_Q.map(([v, l]) => `<option value="${v}" ${s && s.q != null && String(s.q) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
  <button type="button" class="btn small ghost" data-a="rmstrike" aria-label="Remove this depth">${icon('close')}</button></div>`;
const strikesText = w => strikesOf(w).map(s => `${showDepth(s.ft)}${s.q != null ? ` (${Q_SHORT[s.q] ?? `${s.q} in`})` : ''}`).join(', ') || '–';

/* ---------- Home / list ---------- */
/** Back from a borewell screen: to the selected land, or the start screen. With a state: the My places list. */
export const boreHome = state => (state ? placesHome(state) : (selectedId = null, renderMarkers(), landResume()));

/** My places: saved lands and recorded borewells in one list. */
export async function placesHome(state = 'half') {
  settings = await getSettings();
  selectedId = null; renderMarkers();
  const counts = {};
  wells.forEach(w => { counts[w.status] = (counts[w.status] || 0) + 1; });
  const drilled = wells.filter(w => w.status !== 'candidate').length;
  const fix = getLastFix();
  const list = wells.filter(w => filter === 'all' || w.status === filter)
    .map(w => ({ w, d: fix ? haversine([fix.lat, fix.lon], [w.lat, w.lon]) : null }))
    .sort((a, b) => (a.d != null && b.d != null ? a.d - b.d : 0));
  const chips = [['all', `All ${wells.length}`], ...Object.entries(STATUS).filter(([k]) => counts[k]).map(([k, s]) => [k, `${s.label} ${counts[k]}`])];
  setTab('places');
  const lands = await landsHtml();
  sheet.show(`<div class="sh-head"><h2>My places<span class="sub">Kept on this phone, and open without internet</span></h2>
      <button class="sh-close" data-a="shut" aria-label="Close">${icon('close')}</button></div>
    <div class="row tiles" style="margin-top:8px"><button class="btn water" data-a="add">${icon('plus')} Add borewell</button><button class="btn" data-a="walk">${icon('gps')} Measure land by walking</button></div>
    <div class="section-title">My lands</div>${lands}
    ${boreGroups().map(g => `<button class="btn" style="width:100%;margin-top:8px" data-grp="${g.map(w => w.id).join(',')}">${icon('chart')} Compare ${g.map(w => esc(w.code)).join(', ')}</button>`).join('')}
    <div class="section-title">Borewells</div>
    ${wells.length ? `<p class="small muted" style="margin:0">${drilled} recorded · ${counts.working || 0} working${counts.candidate ? ` · ${counts.candidate} candidate site${counts.candidate > 1 ? 's' : ''}` : ''}</p>` : ''}
    ${wells.length ? `<div class="chips" style="margin-top:12px">${chips.map(([k, l]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${esc(l)}</button>`).join('')}</div>
    <ul class="list">${list.map(({ w, d }) => `<li data-id="${w.id}"><span class="swatch" style="background:${(STATUS[w.status] || STATUS.working).color}"></span>
      <div class="grow"><div class="t">${esc(w.code)}${w.name ? ` · ${esc(w.name)}` : ''}</div>
      <div class="s">${w.status === 'drilling' ? `Drilling now · ${showDepth(readLog(w.drillLog).depth)}` : w.status === 'candidate' ? `Site check: ${esc(w.site?.rating?.level || 'not run')}` : `${esc((STATUS[w.status] || {}).label || '')} · ${showDepth(w.depthFt)} deep · ${showYield(w)}`}</div></div>
      <div class="r">${d != null ? fmtDist(d) : ''}<br>${w.acc ? `±${w.acc < 10 ? w.acc.toFixed(1) : Math.round(w.acc)} m` : ''}</div></li>`).join('') || '<li class="empty">None in this filter</li>'}</ul>
    <div class="row"><button class="btn ghost" data-a="fit">${icon('target')} Show all on map</button></div>`
    : `<p class="note">Tip: stand next to each existing borewell and tap <b>Add borewell</b>. The app averages many GPS readings for a precise point, so you can find a buried or capped bore again later.</p>`}`, state);
  const b = sheet.body;
  b.querySelector('[data-a="add"]').onclick = addWell;
  b.querySelector('[data-a="walk"]').onclick = startWalk;
  b.querySelector('[data-a="shut"]').onclick = () => landResume();
  bindLands(b);
  b.querySelector('[data-a="fit"]')?.addEventListener('click', fitAll);
  b.querySelectorAll('[data-grp]').forEach(x => { x.onclick = () => { const ids = x.dataset.grp.split(','); openCompare(wells.filter(w => ids.includes(w.id))); }; });
  b.querySelectorAll('[data-f]').forEach(c => c.onclick = () => { filter = c.dataset.f; boreHome('half'); });
  b.querySelectorAll('li[data-id]').forEach(li => li.onclick = () => showWell(li.dataset.id, { fly: true }));
}

export function fitAll() {
  if (!wells.length) return;
  if (wells.length === 1) return flyTo([wells[0].lat, wells[0].lon], 18);
  fitBounds(L.latLngBounds(wells.map(w => [w.lat, w.lon])), 18);
}

/* ---------- Marking a position ---------- */
function choosePlacement(title) {
  return new Promise(resolve => {
    let chosen = false;
    const p = popover(`<h3>${esc(title)}</h3>
      <ul class="menu-list">
        <li><button data-m="gps">${icon('gps')}<span><b>I am at the spot – use precise GPS</b><br><span class="small muted">Averages ${settings.gpsSeconds} s of readings. Best accuracy.</span></span></button></li>
        <li><button data-m="map">${icon('target')}<span><b>Pick on the map</b><br><span class="small muted">Place a crosshair on the satellite image.</span></span></button></li>
        <li><button data-m="type">${icon('edit')}<span><b>Type lat, lon</b><br><span class="small muted">From a GPS app or a survey report.</span></span></button></li>
      </ul>`, { onClose: () => { if (!chosen) resolve(null); } });
    p.el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { chosen = true; p.close(); resolve(b.dataset.m); });
  });
}

async function captureGps(title) {
  settings = await getSettings();
  window.__keepGps = true;
  const release = await keepAwake();
  const layer = L.layerGroup().addTo(map);
  let avg, ring, flown = false;
  const body = sheet.show(`<div class="sh-head"><h2>${esc(title)}<span class="sub">Stand right next to the spot, hold the phone steady at waist height, open sky above.</span></h2></div>
    <div class="gps-meter"><div class="acc" id="gAcc">–</div><div class="q q-poor" id="gQ">Waiting for GPS…</div></div>
    <div class="progress"><span id="gBar"></span></div>
    <div class="grid3"><div class="stat"><b id="gN">0</b><small>readings used</small></div><div class="stat"><b id="gBest">–</b><small>best (±m)</small></div><div class="stat"><b id="gT">0 s</b><small>of ${settings.gpsSeconds} s</small></div></div>
    <p class="small muted" id="gCoord" style="text-align:center;margin:10px 0 0">&nbsp;</p>
    <div class="row" style="margin-top:12px"><button class="btn ghost" data-a="cancel">Cancel</button><button class="btn water" data-a="use" disabled>${icon('check')} Use this point</button></div>`, 'half');
  const cap = captureAveraged({
    seconds: settings.gpsSeconds,
    onUpdate: st => {
      const r = st.result;
      $('#gT', body).textContent = `${Math.floor(st.elapsed)} s`;
      $('#gBar', body).style.width = `${Math.min(100, (st.elapsed / st.seconds) * 100)}%`;
      if (st.last) L.marker([st.last.lat, st.last.lon], { icon: L.divIcon({ className: '', html: '<div class="sample-dot"></div>', iconSize: [0, 0] }), interactive: false }).addTo(layer);
      if (!r) { if (st.last) $('#gQ', body).textContent = `Settling… ±${Math.round(st.last.acc)} m`; return; }
      const q = quality(r.acc);
      $('#gAcc', body).textContent = `±${r.acc < 10 ? r.acc.toFixed(1) : Math.round(r.acc)} m`;
      const gq = $('#gQ', body); gq.textContent = q.label; gq.className = `q ${q.cls}`;
      $('#gN', body).textContent = r.n;
      $('#gBest', body).textContent = r.bestAcc.toFixed(1);
      $('#gCoord', body).textContent = fmtLatLon(r.lat, r.lon, 7);
      $('[data-a="use"]', body).disabled = r.n < 3;
      if (!avg) {
        ring = L.circle([r.lat, r.lon], { radius: r.acc, color: '#0369a1', weight: 2, fillOpacity: 0.1, interactive: false }).addTo(layer);
        avg = L.circleMarker([r.lat, r.lon], { radius: 7, color: '#fff', weight: 3, fillColor: '#0369a1', fillOpacity: 1, interactive: false }).addTo(layer);
      } else { avg.setLatLng([r.lat, r.lon]); ring.setLatLng([r.lat, r.lon]).setRadius(r.acc); }
      if (!flown) { flown = true; flyTo([r.lat, r.lon], 19); }
    },
  });
  const bl = backLayer(() => cap.stop(false));
  $('[data-a="cancel"]', body).onclick = () => cap.stop(false);
  $('[data-a="use"]', body).onclick = () => cap.stop(true);
  try {
    const r = await cap.done;
    vibrate([30, 40, 30]);
    return { lat: r.lat, lon: r.lon, acc: +r.acc.toFixed(2), method: 'gps-avg', n: r.n, rms: +r.rms.toFixed(2), alt: r.alt != null ? Math.round(r.alt) : null, samples: r.samples };
  } catch (e) {
    if (e.message !== 'cancelled') toast(e.message, 4500);
    return null;
  } finally {
    release(); window.__keepGps = false; map.removeLayer(layer); bl.close();
  }
}

async function pickPosition(title) {
  const ll = await pickOnMap({
    title,
    html: `<div class="sh-head"><h2>Pick on map<span class="sub" id="pkC">Move the map</span></h2></div>
      <div class="row" style="margin-top:8px"><button class="btn ghost" data-pick="cancel">Cancel</button><button class="btn water" data-pick="ok">${icon('check')} Place here</button></div>`,
    onMove: (p, body) => { const el = $('#pkC', body); if (el) el.textContent = fmtLatLon(p.lat, p.lng, 6); },
  });
  return ll ? { lat: ll.lat, lon: ll.lng, acc: null, method: 'map' } : null;
}

/** Latitude and longitude typed or pasted in: {lat, lon, acc: null, method: 'typed'}, or null. */
function typePosition(title) {
  return new Promise(resolve => {
    let done = false;
    const p = popover(`<h3>${esc(title)}</h3>${llFields()}
      <div class="row"><button class="btn ghost" data-a="no">Cancel</button><button class="btn water" data-a="ok">${icon('check')} Use this</button></div>`, { onClose: () => { if (!done) resolve(null); } });
    const ll = bindLatLon(p.el);
    ll.la.focus();
    $('[data-a="no"]', p.el).onclick = () => p.close();
    $('[data-a="ok"]', p.el).onclick = () => {
      const v = ll.read();
      if (!v) { ll.say(BAD_LL, true); return; }
      done = true; p.close(); resolve({ lat: v[0], lon: v[1], acc: null, method: 'typed' });
    };
  });
}
const BAD_LL = 'Latitude −90 to 90, longitude −180 to 180, in degrees like 11.35974.';
const LL_HINT = 'Paste “11.35974, 78.21012” into either box to fill both, or paste or type one.';
/** The two boxes, a Paste button and a line for messages. */
const llFields = (lat = null, lon = null) => `<div class="ll-box"><div class="grid2">
    ${field('Latitude', `<input class="ll-lat mono" inputmode="decimal" autocomplete="off" placeholder="11.35974" value="${lat != null ? +lat.toFixed(7) : ''}">`)}
    ${field('Longitude', `<input class="ll-lon mono" inputmode="decimal" autocomplete="off" placeholder="78.21012" value="${lon != null ? +lon.toFixed(7) : ''}">`)}</div>
  <div class="ll-row"><button type="button" class="btn small" data-a="llpaste">${icon('doc')} Paste</button><p class="ll-msg small muted">${LL_HINT}</p></div></div>`;
/** Points in pasted text: one per line ("lat, lon"), or one written over several lines ("Latitude : …"). */
function pointsIn(text) {
  const lines = String(text || '').split(/[\r\n;]+/).map(t => parseCoords(t)).filter(Boolean);
  if (lines.length) return lines;
  const one = parseCoords(String(text || '').replace(/\s+/g, ' '));
  return one ? [one] : [];
}
const NUM = /^\s*[-−]?\d{1,3}(?:[.,]\d+)?\s*°?\s*$/;
/**
 * Wires the boxes inside `root`: a pasted pair fills both, a pasted single number replaces only the box it goes
 * into, and a pair typed into one box is split when you leave it. Returns {la, lo, read(), say(text, bad)}.
 */
function bindLatLon(root, onSet = () => {}) {
  const la = $('.ll-lat', root), lo = $('.ll-lon', root), msg = $('.ll-msg', root);
  const say = (t, bad = false) => { msg.textContent = t; msg.classList.toggle('bad', bad); };
  const num = t => String(+t.trim().replace('−', '-').replace(',', '.').replace('°', ''));
  const take = (text, box) => {
    const pts = pointsIn(text);
    if (pts.length) {
      [la.value, lo.value] = pts[0].map(v => String(+v.toFixed(7)));
      say(pts.length > 1 ? `${pts.length} points pasted: used the first (${la.value}, ${lo.value}).` : 'Latitude and longitude filled.');
      onSet(); return true;
    }
    if (box && NUM.test(text)) {
      box.value = num(text);
      const v = +box.value, lim = box === la ? 90 : 180;
      say(Math.abs(v) > lim ? BAD_LL : box === la ? 'Latitude set.' : 'Longitude set.', Math.abs(v) > lim);
      onSet(); return true;
    }
    return false;
  };
  for (const box of [la, lo]) {
    box.addEventListener('paste', e => {
      const text = e.clipboardData?.getData('text/plain') || '';
      if (take(text, box)) e.preventDefault();
      else say('Could not read that. Paste like 11.35974, 78.21012', true);
    });
    box.addEventListener('change', () => { if (/[\s,;]\s*[-−]?\d/.test(box.value.trim()) && take(box.value, null)) return; onSet(); });
  }
  let last = la;
  la.addEventListener('focus', () => { last = la; }); lo.addEventListener('focus', () => { last = lo; });
  $('[data-a="llpaste"]', root).onclick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!take(text, last)) say('Could not read that. Paste like 11.35974, 78.21012', true);
    } catch { say('Long-press a box and tap Paste.', true); }
  };
  const read = () => {
    const a = parseFloat(la.value.replace('−', '-').replace(',', '.')), b = parseFloat(lo.value.replace('−', '-').replace(',', '.'));
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a || b) ? [a, b] : null;
  };
  return { la, lo, read, say };
}

export async function getPosition(title) {
  const how = await choosePlacement(title);
  if (!how) return null;
  if (how === 'type') { const p = await typePosition(title); if (p) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 17)); return p; }
  if (how === 'map' && map.getZoom() < 17) {
    const f = getLastFix();
    if (f) map.setView([f.lat, f.lon], 18);
    else toast('Zoom in close on the satellite image for accuracy', 3500);
  }
  return how === 'gps' ? captureGps(title) : pickPosition('Put the crosshair exactly on the spot');
}

/* ---------- Water depth (government observation wells) ---------- */
/** Depths where water was struck (feet), shallowest first. Older records only have "water first found". */
export const strikesOf = w => (w.strikes?.length ? w.strikes : w.firstWaterFt ? [{ ft: w.firstWaterFt, q: null }] : []);

/**
 * Your drilled borewells within 5 km (`firstId` first, then nearest), in metres, for the depth profile: water
 * strikes, the latest measured water level and the range of your readings, and the lowest level while pumping
 * and main feeding crack – from the latest pump test, else calculated when the motor and yield are recorded.
 */
export async function nearbyRecords(lat, lon, firstId) {
  const list = wells.filter(w => w.depthFt && !['candidate', 'recharge'].includes(w.status))
    .map(w => ({ w, d: haversine([lat, lon], [w.lat, w.lon]) }))
    .filter(x => x.d <= 5000 || x.w.id === firstId)
    .sort((a, b) => (a.w.id === firstId ? -1 : b.w.id === firstId ? 1 : a.d - b.d));
  const reads = {};
  for (const r of await db.all('readings')) if (r.swlFt != null) (reads[r.wellId] ||= []).push(r);
  return Promise.all(list.map(async ({ w, d }) => {
    const rs = (reads[w.id] || []).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const last = rs[rs.length - 1], vals = rs.map(r => r.swlFt);
    const tests = (w.tests || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const an = tests.length ? analysePumpTest(tests[tests.length - 1], w) : null;
    const swlFt = last?.swlFt ?? w.swlFt ?? null, yl = yieldLphOf(w);
    const calc = !an?.ok && w.status !== 'dry' && w.motorHp && yl && swlFt != null
      ? await quickAnalysis({ depthFt: w.depthFt, swlFt, refSwl: w.swlFt ?? swlFt, pumpFt: w.pumpFt, hp: w.motorHp, yieldLph: yl, diaIn: +w.diaIn || null, strikes: strikesOf(w) }) : null;
    return {
      id: w.id, code: w.code, name: w.name, dist: d, depth: w.depthFt * FT, swl: swlFt != null ? swlFt * FT : null, swlDate: last?.date || null,
      swlMin: vals.length ? Math.min(...vals) * FT : null, swlMax: vals.length ? Math.max(...vals) * FT : null, nRead: vals.length,
      pumpLow: an?.ok ? an.maxLvl * FT : calc ? calc.sim.lowest * FT : null, testDate: an?.ok ? tests[tests.length - 1].date : null,
      mainD: an?.ok ? (an.main ? an.main.ft * FT : null) : calc?.main?.add != null ? calc.main.ft * FT : null, calcHp: calc ? w.motorHp : null,
      strikes: strikesOf(w).map(x => ({ d: x.ft * FT, q: x.q ?? null })), dry: w.status === 'dry', color: (STATUS[w.status] || STATUS.working).color,
      lph: w.status === 'dry' ? 0 : yieldLphOf(w), lat: w.lat, lon: w.lon, tds: w.tds ?? null, taste: w.taste || null, status: w.status,
    };
  }));
}
/**
 * nearbyRecords, plus your bores within 1 km that have no drilled depth entered but say something else: where water
 * came in, the yield, dry, or how salty (TDS, taste). For the water report and Compare; those have depth: null.
 */
export async function ownFacts(lat, lon, firstId) {
  const recs = await nearbyRecords(lat, lon, firstId), have = new Set(recs.map(r => r.id));
  const extra = wells.filter(w => !have.has(w.id) && !['candidate', 'recharge', 'drilling'].includes(w.status))
    .map(w => ({ w, d: haversine([lat, lon], [w.lat, w.lon]) })).filter(x => x.d <= 1000 || x.w.id === firstId)
    .map(({ w, d }) => ({ id: w.id, code: w.code, name: w.name, dist: d, depth: null, strikes: strikesOf(w).map(x => ({ d: x.ft * FT, q: x.q ?? null })),
      dry: w.status === 'dry', lph: w.status === 'dry' ? 0 : yieldLphOf(w), lat: w.lat, lon: w.lon, tds: w.tds ?? null, taste: w.taste || null, status: w.status }));
  return [...recs, ...extra].sort((a, b) => (a.id === firstId ? -1 : b.id === firstId ? 1 : a.dist - b.dist));
}
const profileOpts = async (lat, lon, firstId, title) => ({
  title, bores: await nearbyRecords(lat, lon, firstId), onRecord: id => showWell(id, { fly: true }), onAdd: addWell,
  onFlow: () => openFlowMap(lat, lon, { title, onClose: () => (firstId ? showWell(firstId) : boreHome()) }),
});

/* ---------- Pump analysis (from water level and motor HP) ---------- */
const median = a => { const b = a.filter(x => x != null && Number.isFinite(x)).sort((x, y) => x - y); return b.length ? (b.length % 2 ? b[b.length >> 1] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : null; };
/** A record's yield in litres an hour: its own figure, else the total flow after the last water strike. */
function yieldLphOf(w) {
  const y = +w.yield;
  if (y > 0) return { inch: inchToLph(y), lph: y, lpm: y * 60, gph: y * 4.546 }[w.yieldUnit || 'inch'] ?? null;
  const q = Math.max(-1, ...strikesOf(w).map(s => s.q ?? -1));
  return q > 0 ? inchToLph(q) : null;
}

/** Starting values of the pump analysis for a borewell record, a candidate site, or a planned bore at a point. */
async function pumpInputs(w, lat, lon) {
  const e = await estimateAt(lat, lon).catch(() => null), lay = e?.deep || e;
  const choices = lay ? [['After rains', lay.high], ['Summer', lay.low], ['Driest', lay.deep5]].filter(([, m]) => m != null).map(([label, m]) => ({ label, ft: m / FT })) : [];
  const summer = choices.find(c => c.label === 'Summer')?.ft;
  const drilled = w && w.depthFt && !['candidate', 'recharge'].includes(w.status);
  if (drilled) {
    const reads = (await db.byIndex('readings', 'wellId', w.id)).filter(r => r.swlFt != null).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const lastR = reads[reads.length - 1], measured = lastR?.swlFt ?? w.swlFt ?? null, day = lastR ? lastR.date : w.drilledOn;
    if (measured != null) choices.unshift({ label: 'Measured', ft: measured });
    const tests = (w.tests || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const an = tests.length ? analysePumpTest(tests[tests.length - 1], w) : null;
    const guess = [!w.motorHp && 'motor HP', !yieldLphOf(w) && 'yield', !w.pumpFt && 'pump depth', measured == null && 'water level'].filter(Boolean);
    return {
      title: w.code, guess, measured: measured != null ? { ft: measured, month: day ? +day.slice(5, 7) - 1 : null, date: day || null } : null, depthFt: w.depthFt, swlFt: measured ?? summer ?? null, refSwl: w.swlFt ?? measured ?? summer ?? null, swlChoices: choices,
      pumpFt: w.pumpFt, hp: w.motorHp || hpFor(w.pumpFt || w.depthFt), hpGuess: !w.motorHp, swlGuess: measured == null, yieldLph: yieldLphOf(w), diaIn: +w.diaIn || null,
      strikes: strikesOf(w), spec: an?.ok && an.spec ? an.spec : null, specSwl: an?.ok ? an.swl : null,
      note: guess.length ? `Not in this bore's record, so usual values are used: ${guess.join(', ')}. Add them with Edit for a closer answer.` : '',
    };
  }
  // A planned bore: depth and yield from your records within 5 km, the water level from government wells
  const others = wells.filter(x => x.depthFt && !['candidate', 'recharge'].includes(x.status) && haversine([lat, lon], [x.lat, x.lon]) <= 5000);
  const depth = Math.round((median(others.map(x => x.depthFt)) || (w?.site?.gw?.deep?.reach ? Math.max(600, w.site.gw.deep.reach / FT * 1.5) : 600)) / 10) * 10;
  const yl = median(others.map(yieldLphOf));
  // Cracks: those of the nearest recorded bore that has them
  const near = others.filter(x => x.status !== 'dry' && strikesOf(x).length).map(x => ({ x, d: haversine([lat, lon], [x.lat, x.lon]) })).sort((a, b) => a.d - b.d)[0];
  return {
    title: w?.code || 'planned bore', depthFt: depth, swlFt: summer ?? null, swlChoices: choices, pumpFt: depth - 40, hp: w?.motorHp || hpFor(depth), yieldLph: yl || inchToLph(1), diaIn: 6.5,
    strikes: near ? strikesOf(near.x) : [], fromNear: near ? `your record ${near.x.code}, ${fmtDist(near.d)} away` : '',
    note: others.length ? `For a usual bore here: depth and yield from ${others.length} recorded bore${others.length > 1 ? 's' : ''} within 5 km, water level from government wells nearby.`
      : 'For a usual bore here: water level from government wells nearby; depth and yield are typical guesses. Record bores near you for a closer answer.',
  };
}
const openPump = async (w, lat, lon, onManual) => { const d = await pumpInputs(w, lat, lon); openPumpCalc(d.title, { ...d, onManual }); };

/* ---------- Where a tool works: found, never asked ---------- */
export const inUse = w => ['working', 'low', 'seasonal'].includes(w.status);
/** The middle of the part of the map not covered by the sheet. */
function seenCentre() {
  const s = map.getSize(), y = (70 + Math.max(120, window.innerHeight - sheet.visible())) / 2, c = map.containerPointToLatLng([s.x / 2, Math.min(y, s.y)]);
  return { lat: c.lat, lon: c.lng };
}
/**
 * The place a tool is for: {lat, lon, w, label, how}. `bore`: which records count (a motor tool takes any such bore on
 * screen, else the nearest one when the map is zoomed out). `near`: only a bore this close (pixels) to the middle
 * of the map counts, for tools about a spot. Then the middle of the map when zoomed in, GPS, and last the middle again.
 */
export async function placeNow({ bore = () => false, near = null } = {}) {
  const asBore = w => ({ lat: w.lat, lon: w.lon, w, label: w.code, how: 'bore' });
  const open = wells.find(w => w.id === selectedId);
  if (open && bore(open)) return asBore(open);
  const c = seenCentre(), close = map.getZoom() >= 14, px = w => map.latLngToContainerPoint([w.lat, w.lon]).distanceTo(map.latLngToContainerPoint([c.lat, c.lon]));
  const from = p => wells.filter(bore).sort((a, b) => haversine([p.lat, p.lon], [a.lat, a.lon]) - haversine([p.lat, p.lon], [b.lat, b.lon]))[0];
  const me = f => ({ lat: f.lat, lon: f.lon, acc: f.acc, w: null, label: 'where you are', how: 'gps' });
  const mid = how => ({ ...c, w: null, label: how === 'rough' ? 'middle of the map' : 'this spot', how });
  let fix = getLastFix();
  if (close) {
    const w = from(c);
    if (w && (near != null ? px(w) <= near : map.getBounds().contains([w.lat, w.lon]))) return asBore(w);
    return fix && haversine([fix.lat, fix.lon], [c.lat, c.lon]) < 60 ? me(fix) : mid('map');
  }
  if (near == null && from(c)) return asBore(from(fix || c));
  if (!fix) { toast('Finding where you are…', 4000); fix = await nextFix(6000).catch(() => null); }
  if (fix) return me(fix);
  const w = wells.filter(x => x.status !== 'recharge').sort((a, b) => haversine([c.lat, c.lon], [a.lat, a.lon]) - haversine([c.lat, c.lon], [b.lat, b.lon]))[0];
  if (w) return bore(w) ? asBore(w) : { lat: w.lat, lon: w.lon, w: null, label: 'this spot', how: 'map' };
  toast('Showing the middle of the map. Zoom in to your land for your own result.', 5000);
  return mid('rough');
}
/** The pump analysis for a place, always with an answer, and a line saying which bore and numbers it stands on. */
export async function boreAnalysis(at) {
  const d = await pumpInputs(at.w || {}, at.lat, at.lon), a = await analysisFor(d), { p } = a, own = !!d.guess;
  const nums = `${Math.round(p.depthFt)} ft deep, pump at ${Math.round(p.pumpFt)} ft, ${p.hp} HP, water at ${Math.round(p.swlFt)} ft, ${p.powerHrs} h of power a day`;
  const line = (at.how === 'rough' ? '<b>Your position was not found, so this is only for the middle of the map.</b> Zoom in to your land, or turn on location, and open this again. ' : '') + (own ? `Worked out for <b>${esc(at.w.code)}</b>: ${nums}.${d.guess.length ? ` Not in its record, so usual values are used for: ${d.guess.join(', ')}.` : ''}`
    : `${at.w ? `The depth of <b>${esc(at.w.code)}</b> is not recorded` : '<b>No bore is recorded here</b>'}, so this is for a usual bore in this area: ${nums}.`)
    + (a.none ? ' <b>The water stands at or below the pump.</b>' : '')
    + (at.how === 'bore' ? ' For another bore, tap it on the map and use the buttons there.' : at.how && at.how !== 'rough' ? ' For another place, move the map there and open this again.' : '');
  return { ...a, d: { ...d, swlFt: p.swlFt, refSwl: p.refSwl }, line };
}

const SPOT = { bore: w => w.status !== 'recharge', near: 80 }, MOTOR = { bore: inUse };
export async function flowFrom() {
  const at = await placeNow(SPOT);
  openFlowMap(at.lat, at.lon, { title: at.w ? at.label : at.how === 'gps' ? 'Where you are' : 'This spot', onClose: () => (at.w ? showWell(at.w.id) : boreHome()) });
}
/** The same tools for a point already chosen (the land screen). */
/**
 * The water report for a point: where water comes in and where it stands, with your bores nearby and the crack
 * they share. Its Compare button sets it beside your sites and bores within 1 km.
 */
export async function reportAt(lat, lon, title = 'Water report', firstId = null) {
  const [profile, crack, own] = await Promise.all([profileOpts(lat, lon, firstId, title), crackAt(lat, lon).catch(() => null), ownFacts(lat, lon, firstId)]);
  openReport(lat, lon, { title, own, crack, profile, onCompare: pn => compareNear(lat, lon, firstId, () => pn.close()) });
}
export async function reportHere() { const at = await placeNow(SPOT); reportAt(at.lat, at.lon, `Water report · ${at.w ? at.label : at.how === 'gps' ? 'here' : 'this spot'}`, at.w?.id); }

/* ---------- Sites side by side ---------- */
/** Your candidate sites and bores within 1 km of a point, nearest first. */
const sitesNear = (lat, lon, r = 1000) => wells.filter(w => w.status !== 'recharge').map(w => ({ w, d: haversine([lat, lon], [w.lat, w.lon]) }))
  .filter(x => x.d <= r).sort((a, b) => a.d - b.d).map(x => x.w);
/** Compares points [{lat, lon, label, id}]: each gets its own report, your bores near it, and the map score. */
export async function compareSites(points, title = 'Compare sites') {
  const list = await Promise.all(points.map(async p => ({
    ...p, own: await ownFacts(p.lat, p.lon, p.id), crack: await crackAt(p.lat, p.lon).catch(() => null),
    clue: within(15000, clueTile(...tileOf(p.lat, p.lon))).then(t => t.at(p.lat, p.lon)).catch(() => null),
  })));
  openSitesCompare(list, { title, onOpen: s => reportAt(s.lat, s.lon, `Water report · ${s.label}`, s.id) });
}
/** This point beside your sites and bores within 1 km (up to 5 in all). Nothing is asked. */
async function compareNear(lat, lon, firstId, closeFirst = () => {}) {
  const here = firstId ? wells.find(w => w.id === firstId) : null;
  const others = sitesNear(lat, lon).filter(w => w.id !== firstId && haversine([lat, lon], [w.lat, w.lon]) > 3).slice(0, here ? 4 : 4);
  if (!others.length) { toast('No other site or bore of yours within 1 km. Save sites (Check one site → Save) to compare them.', 5000); return; }
  closeFirst();
  compareSites([here ? { lat: here.lat, lon: here.lon, label: here.code, id: here.id } : { lat, lon, label: 'This spot', id: null },
    ...others.map(w => ({ lat: w.lat, lon: w.lon, label: w.code, id: w.id }))]);
}
/** Tools: the sites on screen, or around the middle of the map / where you are. */
export async function compareHere() {
  const at = await placeNow(SPOT);
  const onScreen = wells.filter(w => w.status !== 'recharge' && map.getBounds().contains([w.lat, w.lon]));
  const pick = (onScreen.length >= 2 && onScreen.length <= 5 ? onScreen : sitesNear(at.lat, at.lon)).slice(0, 5);
  if (pick.length < 2) { toast('Save at least two sites or bores within 1 km (Check one site → Save) to compare them.', 5000); return; }
  compareSites(pick.map(w => ({ lat: w.lat, lon: w.lon, label: w.code, id: w.id })));
}
export const flowAt = (lat, lon, title, onClose) => openFlowMap(lat, lon, { title, onClose });
export const pumpAt = (lat, lon) => openPump({}, lat, lon);
export async function pumpFrom() { const at = await placeNow(MOTOR); openPump(at.w || {}, at.lat, at.lon); }
export const waterTodayFrom = async () => openWaterToday(await placeNow(MOTOR));
export const lowWaterFrom = async () => openLowWater(await placeNow(MOTOR));
export const sizingFrom = async () => openSizing(await placeNow(MOTOR));
/** Usual bore depth around a point: the median of records within 5 km, else 600 ft. */
export const typicalDepth = (lat, lon) => median(wells.filter(x => x.depthFt && !['candidate', 'recharge'].includes(x.status) && haversine([lat, lon], [x.lat, x.lon]) <= 5000).map(x => x.depthFt)) || null;
export function costHere() {
  const fix = getLastFix(), c = map.getCenter(), d = typicalDepth(fix?.lat ?? c.lat, fix?.lon ?? c.lng);
  openDrillCost({ depthFt: d || 600, note: d ? `Depth starts from your recorded bores nearby (${Math.round(d)} ft).` : '' });
}

/* ---------- Add / edit ---------- */
export function nextCode(prefix = 'BW') {
  const nums = wells.map(w => +(String(w.code || '').match(new RegExp(`^${prefix}-(\\d+)$`))?.[1] || 0));
  return `${prefix}-${String(Math.max(0, ...nums) + 1).padStart(2, '0')}`;
}

async function addWell() {
  settings = await getSettings();
  const pos = await getPosition('Mark borewell');
  if (!pos) return boreHome();
  openForm({ status: 'working', owner: 'mine', yieldUnit: 'inch', ...pos });
}

function field(label, inner) { return `<label class="field"><span>${label}</span>${inner}</label>`; }

function openForm(w) {
  const isNew = !w.id;
  if (isNew) w.code = w.code || nextCode(w.status === 'candidate' ? 'SITE' : 'BW');
  const status = w.status || 'working';
  const pn = panel({
    title: isNew ? (status === 'candidate' ? 'Save candidate site' : 'New borewell') : `Edit ${w.code}`,
    body: `
      <div class="section-title" style="margin-top:6px">Status</div>
      <div class="status-grid">${Object.entries(STATUS).map(([k, s]) => `<button type="button" data-st="${k}" class="${k === status ? 'on' : ''}"><span class="dot" style="background:${s.color}"></span>${s.label}</button>`).join('')}</div>
      <div class="grid2">${field('ID', `<input id="fCode" value="${esc(w.code)}" autocapitalize="characters">`)}${field('Name / landmark', `<input id="fName" value="${esc(w.name || '')}" placeholder="e.g. near coconut shed">`)}</div>
      <div class="field"><span>Owner</span><div class="seg" id="fOwner">${Object.entries(OWNERS).map(([k, l]) => `<button type="button" data-v="${k}" class="${(w.owner || 'mine') === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div id="drillFields">
        <div class="section-title">Drilling</div>
        <div class="grid2">${field('Drilled on', `<input id="fDate" type="date" value="${esc(w.drilledOn || '')}">`)}${field(`Total depth (${dU()})`, `<input id="fDepth" type="number" inputmode="decimal" value="${toInput(w.depthFt)}">`)}</div>
        <div class="grid2">${field(`Casing depth (${dU()})`, `<input id="fCasing" type="number" inputmode="decimal" value="${toInput(w.casingFt)}">`)}${field('Diameter (inch)', `<select id="fDia">${['', '4.5', '5', '6', '6.5', '7', '8', '10', '12'].map(v => `<option ${String(w.diaIn || '') === v ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}</div>
        <div class="field"><span>Water struck at (${dU()}) – each depth, with the total flow after it (as the driller says)</span>
          <div id="fStrikes">${(strikesOf(w).length ? strikesOf(w) : [null]).map(strikeRow).join('')}</div>
          <button type="button" class="btn small" data-a="addstrike">${icon('plus')} Add another depth</button></div>
        <div class="grid2">${field('Drilling cost (₹)', `<input id="fCost" type="number" inputmode="numeric" value="${esc(w.costRs ?? '')}">`)}${field('Driller / rig', `<input id="fRig" value="${esc(w.contractor || '')}">`)}</div>
        <div class="section-title">Water</div>
        <div class="grid2">${field(`Water level from ground (${dU()})`, `<input id="fSwl" type="number" inputmode="decimal" value="${toInput(w.swlFt)}">`)}
          <label class="field"><span>Yield</span><div class="inline"><input id="fYield" type="number" inputmode="decimal" value="${esc(w.yield ?? '')}"><select id="fYU" class="unit">${Object.entries(YIELD_UNITS).map(([k, l]) => `<option value="${k}" ${(w.yieldUnit || 'inch') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label></div>
        <div class="grid2">${field('TDS (ppm)', `<input id="fTds" type="number" inputmode="numeric" value="${esc(w.tds ?? '')}">`)}${field('Taste', `<select id="fTaste">${['', 'Sweet', 'Slightly salty', 'Salty', 'Hard', 'Iron / colour', 'Other'].map(v => `<option ${w.taste === v ? 'selected' : ''}>${v}</option>`).join('')}</select>`)}</div>
        <div class="section-title">Pump</div>
        <div class="grid2">${field('Motor (HP)', `<input id="fHp" type="number" inputmode="decimal" value="${esc(w.motorHp ?? '')}">`)}${field(`Pump set at (${dU()})`, `<input id="fPump" type="number" inputmode="decimal" value="${toInput(w.pumpFt)}">`)}</div>
      </div>
      ${field('Notes', `<textarea id="fNotes" placeholder="Rock type, fractures, failures, repairs…">${esc(w.notes || '')}</textarea>`)}
      <div class="section-title">Location</div>
      <div class="card" id="fLL">${llFields(w.lat, w.lon)}
        <dl class="kv"><dt>Accuracy</dt><dd id="fAcc">${accText(w)}</dd></dl>
        <div class="row" style="margin-top:10px"><button type="button" class="btn small" data-a="regps">${icon('gps')} Re-capture GPS</button><button type="button" class="btn small" data-a="remap">${icon('target')} Adjust on map</button></div></div>`,
    foot: `<button class="btn ghost" data-a="cancel">Cancel</button><button class="btn water" data-a="save">${icon('check')} Save</button>`,
  });
  const el = pn.el;
  let st = status;
  const toggleDrill = () => { $('#drillFields', el).hidden = st === 'candidate'; };
  toggleDrill();
  $$('[data-st]', el).forEach(b => b.onclick = () => { st = b.dataset.st; $$('[data-st]', el).forEach(x => x.classList.toggle('on', x === b)); toggleDrill(); });
  let owner = w.owner || 'mine';
  $$('#fOwner button', el).forEach(b => b.onclick = () => { owner = b.dataset.v; $$('#fOwner button', el).forEach(x => x.classList.toggle('on', x === b)); });
  const pos = { lat: w.lat, lon: w.lon, acc: w.acc, method: w.method, n: w.n, rms: w.rms, alt: w.alt, samples: w.samples };
  // Typed in by hand: kept as typed, and no longer counted as a GPS fix
  const fll = bindLatLon($('#fLL', el), () => {
    const ll = fll.read();
    if (!ll || (Math.abs(ll[0] - pos.lat) < 1e-7 && Math.abs(ll[1] - pos.lon) < 1e-7)) return;
    Object.assign(pos, { lat: ll[0], lon: ll[1], acc: null, method: 'typed', n: null, rms: null, samples: null });
    $('#fAcc', el).textContent = accText(pos);
  });
  const updPos = p => { Object.assign(pos, p); fll.la.value = String(+pos.lat.toFixed(7)); fll.lo.value = String(+pos.lon.toFixed(7)); fll.say(LL_HINT); $('#fAcc', el).textContent = accText(pos); };
  // Re-positioning temporarily hides the form panel
  $('[data-a="regps"]', el).onclick = async () => { el.hidden = true; const p = await captureGps('Re-capture position'); el.hidden = false; if (p) updPos(p); };
  $('[data-a="remap"]', el).onclick = async () => {
    el.hidden = true; map.setView([pos.lat, pos.lon], Math.max(map.getZoom(), 19));
    const p = await pickPosition('Put the crosshair exactly on the spot'); el.hidden = false; if (p) updPos(p);
  };
  $('[data-a="addstrike"]', el).onclick = () => { $('#fStrikes', el).insertAdjacentHTML('beforeend', strikeRow(null)); $('#fStrikes .strike:last-child input', el).focus(); };
  $('#fStrikes', el).onclick = ev => {
    const row = ev.target.closest('[data-a="rmstrike"]')?.closest('.strike');
    if (!row) return;
    if ($$('#fStrikes .strike', el).length > 1) row.remove();
    else { row.querySelector('input').value = ''; row.querySelector('select').value = ''; }
  };
  $('[data-a="cancel"]', el).onclick = () => pn.close();
  $('[data-a="save"]', el).onclick = async () => {
    const ll = fll.read();
    if (!ll) { toast('Check latitude and longitude: degrees like 11.35974, 78.21012', 4000); fll.say(BAD_LL, true); fll.la.focus(); return; }
    if (Math.abs(ll[0] - pos.lat) > 1e-7 || Math.abs(ll[1] - pos.lon) > 1e-7) Object.assign(pos, { lat: ll[0], lon: ll[1], acc: null, method: 'typed', n: null, rms: null, samples: null });
    const num = id => { const v = $(id, el).value; return v === '' ? null : +v; };
    const strikes = $$('#fStrikes .strike', el)
      .map(r => ({ ft: fromInput(r.querySelector('input').value), q: r.querySelector('select').value === '' ? null : +r.querySelector('select').value }))
      .filter(x => x.ft > 0).sort((a, b) => a.ft - b.ft);
    const rec = {
      ...w, ...pos,
      id: w.id || uid(), code: $('#fCode', el).value.trim() || nextCode(), name: $('#fName', el).value.trim(), status: st, owner,
      drilledOn: $('#fDate', el).value || null, depthFt: fromInput($('#fDepth', el).value), casingFt: fromInput($('#fCasing', el).value),
      strikes, firstWaterFt: strikes[0]?.ft ?? null, diaIn: $('#fDia', el).value || null, costRs: num('#fCost'), contractor: $('#fRig', el).value.trim(),
      swlFt: fromInput($('#fSwl', el).value), yield: num('#fYield'), yieldUnit: $('#fYU', el).value, tds: num('#fTds'), taste: $('#fTaste', el).value || null,
      motorHp: num('#fHp'), pumpFt: fromInput($('#fPump', el).value), notes: $('#fNotes', el).value.trim(),
      createdAt: w.createdAt || Date.now(), updatedAt: Date.now(),
    };
    await db.put('wells', rec);
    await reload();
    pn.close();
    toast(isNew ? `${rec.code} saved` : 'Saved');
    showWell(rec.id, { fly: true });
  };
}

function accText(w) {
  if (w.method === 'map') return 'Placed on map';
  if (w.method === 'typed') return 'Typed in';
  if (w.acc == null) return '–';
  const q = quality(w.acc);
  return `±${w.acc < 10 ? w.acc.toFixed(1) : Math.round(w.acc)} m · ${q.label}${w.n ? ` · ${w.n} readings` : ''}`;
}

/* ---------- Detail ---------- */
function pumpTestsHtml(w) {
  const tests = (w.tests || []).slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  if (!tests.length) return '';
  return `<div class="small muted" style="margin-top:8px">Measured pump tests</div><ul class="list">${tests.map(t => {
    const an = analysePumpTest(t, w);
    return `<li data-test="${esc(t.id)}"><div class="grow"><div class="t">${esc(t.date || '')}${an.ok && an.main ? ` · main crack ${showDepth(an.main.ft)}` : ''}</div>
      <div class="s">${an.ok ? `At rest ${showDepth(an.swl)} → ${showDepth(an.maxLvl)} while pumping${an.breaks.length ? ` · ${an.breaks.length} crack${an.breaks.length > 1 ? 's' : ''} seen` : ''}` : 'Incomplete – tap to continue'}</div></div></li>`;
  }).join('')}</ul>`;
}


export async function showWell(id, { fly = false } = {}) {
  settings = await getSettings();
  const w = wells.find(x => x.id === id);
  if (!w) return boreHome();
  selectedId = id; renderMarkers();
  if (candMarker) { map.removeLayer(candMarker); candMarker = null; }
  const st = STATUS[w.status] || STATUS.working;
  const readings = (await db.byIndex('readings', 'wellId', id)).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const photos = await db.byIndex('photos', 'wellId', id);
  const fix = getLastFix();
  const dist = fix ? haversine([fix.lat, fix.lon], [w.lat, w.lon]) : null;
  const cand = w.status === 'candidate';
  const lastR = readings[readings.length - 1];

  sheet.show(`<div class="sh-head"><h2>${esc(w.code)}${w.name ? ` · ${esc(w.name)}` : ''}<span class="sub"><span class="pill"><span class="dot" style="background:${st.color}"></span>${st.label}</span> ${OWNERS[w.owner] ? `· ${OWNERS[w.owner]}` : ''}${dist != null ? ` · ${fmtDist(dist)} away` : ''}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="row" style="margin-top:8px">
      <button class="btn water" data-a="guide">${icon('nav')} Find it</button>
      <button class="btn" data-a="nav">${icon('pin')} Google Maps</button>
      <button class="btn" data-a="edit">${icon('edit')} Edit</button>
    </div>
    ${w.status === 'drilling' ? `<button class="btn water" style="width:100%;margin-top:10px" data-a="dlog">${icon('edit')} Go on with the drilling log (${showDepth(readLog(w.drillLog).depth)})</button>` : ''}
    ${cand ? siteSummaryHtml(w.site) : `<div class="grid3" style="margin-top:10px">
      <div class="stat"><b>${showDepth(w.depthFt)}</b><small>depth</small></div>
      <div class="stat"><b>${showDepth(lastR?.swlFt ?? w.swlFt)}</b><small>water level</small></div>
      <div class="stat"><b>${showYield(lastR?.yield ? lastR : w)}</b><small>yield</small></div></div>`}
    ${cand ? '' : `<div class="section-title">Readings</div>
      ${readings.length > 1 ? sparkline(readings) : ''}
      ${readings.length ? `<ul class="list">${readings.slice(-4).reverse().map(r => `<li data-r="${r.id}"><div class="grow"><div class="t">${esc(r.date)}</div><div class="s">${r.swlFt != null ? `Water level ${showDepth(r.swlFt)}` : ''}${r.yield ? ` · ${showYield(r)}` : ''}${r.tds ? ` · TDS ${r.tds}` : ''}${r.note ? ` · ${esc(r.note)}` : ''}</div></div><div class="r"><button class="btn small danger" data-rdel="${r.id}" aria-label="Delete reading">${icon('trash')}</button></div></li>`).join('')}</ul>` : '<p class="hint">Log water level / yield every few months to see the trend.</p>'}
      <button class="btn" style="width:100%" data-a="reading">${icon('chart')} Add reading</button>
      <div class="section-title">Pump analysis</div>
      <div id="pumpSum"><p class="hint">Calculating…</p></div>
      <button class="btn water" style="width:100%" data-a="pcalc">${icon('chart')} Full pump analysis</button>
      ${inUse(w) ? `<div class="row" style="margin-top:8px"><button class="btn" data-a="today">${icon('rain')} Water today</button><button class="btn" data-a="low">${icon('drop')} Low-water warning</button></div>
      <button class="btn" style="width:100%;margin-top:8px" data-a="size">${icon('bolt')} Pipe, cable & solar</button>` : ''}
      ${pumpTestsHtml(w)}`}
    ${cand ? `<div class="section-title">Drilling</div>
      <div class="row"><button class="btn" data-a="cost">${icon('chart')} Drilling cost</button><button class="btn" data-a="dlog">${icon('edit')} Start drilling log</button></div>`
    : w.drillLog?.end ? `<div class="section-title">Drilling log</div><div class="gw-profile">${stripSvg(w.drillLog)}</div><button class="btn" style="width:100%" data-a="dlog">${icon('list')} Open the drilling log</button>` : ''}
    <div class="section-title">${cand ? 'Water flow & pump' : 'Underground water flow'}</div>
    <div class="row"><button class="btn" data-a="flow">${icon('nav')} Water flow map</button>${cand ? `<button class="btn" data-a="pcalc">${icon('chart')} Pump analysis</button>` : ''}</div>
    ${!cand && boreGroup(w).length >= 2 ? `<button class="btn" style="width:100%;margin-top:8px" data-a="cmp">${icon('chart')} Compare with ${boreGroup(w).length - 1} bore${boreGroup(w).length > 2 ? 's' : ''} nearby</button>` : ''}
    <div class="section-title">Photos</div>
    <div class="photos">${photos.map(p => `<img data-ph="${p.id}" alt="Photo" src="${URL.createObjectURL(p.blob)}">`).join('')}<label class="add">${icon('camera')}<input type="file" accept="image/*" capture="environment" hidden data-a="photo"></label></div>
    <dl class="kv card">
      <dt>Lat, Lon</dt><dd class="mono"><a href="#" data-a="copy">${fmtLatLon(w.lat, w.lon, 7)}</a></dd>
      <dt>DMS</dt><dd>${toDMS(w.lat, w.lon)}</dd>
      <dt>Accuracy</dt><dd>${accText(w)}</dd>
      ${w.alt != null ? `<dt>GPS altitude</dt><dd>${w.alt} m</dd>` : ''}
      ${cand ? '' : `<dt>Drilled on</dt><dd>${esc(w.drilledOn || '–')}</dd>
      <dt>Casing</dt><dd>${showDepth(w.casingFt)}</dd>
      <dt>Water struck at</dt><dd>${strikesText(w)}</dd>
      <dt>Diameter</dt><dd>${w.diaIn ? `${esc(w.diaIn)}″` : '–'}</dd>
      <dt>Motor</dt><dd>${w.motorHp ? `${w.motorHp} HP` : '–'}${w.pumpFt ? ` at ${showDepth(w.pumpFt)}` : ''}</dd>
      <dt>Water quality</dt><dd>${[w.tds ? `TDS ${w.tds} ppm` : '', w.taste || ''].filter(Boolean).join(' · ') || '–'}</dd>
      <dt>Cost</dt><dd>${w.costRs ? `₹${n0(w.costRs)}` : '–'}</dd>
      <dt>Driller</dt><dd>${esc(w.contractor || '–')}</dd>`}
      <dt>Recorded</dt><dd>${new Date(w.createdAt).toLocaleDateString('en-IN')}</dd>
    </dl>
    ${w.notes ? `<div class="note" style="white-space:pre-wrap">${esc(w.notes)}</div>` : ''}
    <div class="row">
      ${cand ? `<button class="btn" data-a="recheck">${icon('site')} Re-check site</button>` : ''}
      <button class="btn water" data-a="report">${icon('doc')} Water report</button>
      <button class="btn" data-a="share">${icon('share')} Share</button>
      <button class="btn danger" data-a="del">${icon('trash')} Delete</button>
    </div>`, 'half');
  if (fly) flyTo([w.lat, w.lon], 18);

  const b = sheet.body;
  b.querySelector('[data-a="close"]').onclick = () => boreHome();
  b.querySelector('[data-a="guide"]').onclick = () => startGuide(w);
  b.querySelector('[data-a="nav"]').onclick = () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${w.lat.toFixed(7)},${w.lon.toFixed(7)}`, '_blank');
  b.querySelector('[data-a="edit"]').onclick = () => openForm({ ...w });
  b.querySelector('[data-a="copy"]').onclick = e => { e.preventDefault(); copyText(fmtLatLon(w.lat, w.lon, 7)); };
  b.querySelector('[data-a="reading"]')?.addEventListener('click', () => addReading(w));
  b.querySelector('[data-a="recheck"]')?.addEventListener('click', () => runSiteCheck(w.lat, w.lon, { acc: w.acc, existing: w }));
  b.querySelector('[data-a="report"]').onclick = () => reportAt(w.lat, w.lon, `Water report · ${w.code}`, w.id);
  b.querySelector('[data-a="flow"]').onclick = () => openFlowMap(w.lat, w.lon, { title: `${w.code}${w.name ? ` · ${w.name}` : ''}`, onClose: () => showWell(w.id) });
  b.querySelector('[data-a="cmp"]')?.addEventListener('click', () => openCompare(boreGroup(w), { back: () => showWell(w.id) }));
  b.querySelectorAll('[data-a="dlog"]').forEach(x => { x.onclick = () => openDrillLog(w); });
  b.querySelector('[data-a="cost"]')?.addEventListener('click', () => { const d = typicalDepth(w.lat, w.lon); openDrillCost({ depthFt: d || 600, title: w.code, note: d ? `Depth starts from your recorded bores nearby (${Math.round(d)} ft).` : '' }); });
  const afterTest = async w2 => { await reload(); showWell(w2.id); };
  b.querySelector('[data-a="pcalc"]').onclick = () => openPump(w, w.lat, w.lon, cand ? null : () => openPumpTest(w, { onSaved: afterTest }));
  const here = { lat: w.lat, lon: w.lon, w, label: w.code };
  b.querySelector('[data-a="today"]')?.addEventListener('click', () => openWaterToday(here));
  b.querySelector('[data-a="low"]')?.addEventListener('click', () => openLowWater(here));
  b.querySelector('[data-a="size"]')?.addEventListener('click', () => openSizing(here));
  const sumBox = b.querySelector('#pumpSum');
  if (sumBox) (w.status === 'recharge' ? Promise.resolve('<p class="hint">This is a recharge bore.</p>')
    : w.status === 'drilling' ? Promise.resolve('<p class="hint">Ready once the drilling log is finished.</p>')
    : !w.depthFt ? Promise.resolve('<p class="hint">Add the bore depth (Edit) to calculate how long the motor runs and which crack gives the water.</p>')
      : pumpInputs(w, w.lat, w.lon).then(pumpSummaryHtml)).then(h => { if (sumBox.isConnected) sumBox.innerHTML = h; })
    .catch(() => { if (sumBox.isConnected) sumBox.innerHTML = '<p class="hint">Could not calculate this now.</p>'; });
  b.querySelectorAll('[data-test]').forEach(li => li.onclick = () => openPumpTest(w, { test: w.tests.find(t => t.id === li.dataset.test), onSaved: afterTest }));
  b.querySelectorAll('[data-rdel]').forEach(x => x.onclick = async e => {
    e.stopPropagation();
    if (await confirmBox('Delete this reading?', { ok: 'Delete', danger: true })) { await db.del('readings', x.dataset.rdel); showWell(id); }
  });
  b.querySelector('[data-a="photo"]').onchange = async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const blob = await shrinkImage(file);
    await db.put('photos', { id: uid(), wellId: id, blob, t: Date.now() });
    showWell(id);
  };
  b.querySelectorAll('[data-ph]').forEach(img => img.onclick = () => viewPhoto(img.src, img.dataset.ph, id));
  b.querySelector('[data-a="share"]').onclick = () => shareOrDownload({
    title: `${w.code} ${w.name || ''}`.trim(),
    text: `${w.code}${w.name ? ` – ${w.name}` : ''} (${st.label})${w.depthFt ? `\nDepth ${showDepth(w.depthFt)}` : ''}${w.yield ? `, yield ${showYield(w)}` : ''}\n${fmtLatLon(w.lat, w.lon, 7)} (${accText(w)})`,
    url: `https://www.google.com/maps?q=${w.lat.toFixed(7)},${w.lon.toFixed(7)}`,
  });
  b.querySelector('[data-a="del"]').onclick = async () => {
    if (!(await confirmBox(`Delete ${w.code} with its readings and photos? This cannot be undone.`, { ok: 'Delete', danger: true }))) return;
    await db.del('wells', id);
    await db.delWhere('readings', 'wellId', id);
    await db.delWhere('photos', 'wellId', id);
    await reload();
    toast('Deleted');
    boreHome();
  };
}

function sparkline(rs) {
  const pts = rs.filter(r => r.swlFt != null && r.date);
  if (pts.length < 2) return '';
  const t = pts.map(r => new Date(r.date).getTime()), v = pts.map(r => r.swlFt);
  const t0 = Math.min(...t), t1 = Math.max(...t), v0 = Math.min(...v), v1 = Math.max(...v);
  const X = x => 8 + ((x - t0) / Math.max(1, t1 - t0)) * 284, Y = y => 10 + ((y - v0) / Math.max(1e-6, v1 - v0)) * 50; // deeper = lower
  const d = pts.map((r, i) => `${i ? 'L' : 'M'}${X(t[i]).toFixed(1)},${Y(v[i]).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label="Water level trend">
    <path d="${d}" fill="none" stroke="#0369a1" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    ${pts.map((r, i) => `<circle cx="${X(t[i]).toFixed(1)}" cy="${Y(v[i]).toFixed(1)}" r="3" fill="#0369a1"/>`).join('')}</svg>
    <div class="small muted" style="display:flex;justify-content:space-between"><span>Water level: shallowest ${showDepth(v0)}</span><span>deepest ${showDepth(v1)}</span></div>`;
}

function addReading(w) {
  const today = new Date().toISOString().slice(0, 10);
  const p = popover(`<h3>Reading · ${esc(w.code)}</h3>
    <div class="grid2">${field('Date', `<input id="rDate" type="date" value="${today}">`)}${field(`Water level (${dU()})`, `<input id="rSwl" type="number" inputmode="decimal">`)}</div>
    <label class="field"><span>Yield</span><div class="inline"><input id="rY" type="number" inputmode="decimal"><select id="rYU" class="unit">${Object.entries(YIELD_UNITS).map(([k, l]) => `<option value="${k}" ${(w.yieldUnit || 'inch') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></label>
    <div class="grid2">${field('TDS (ppm)', '<input id="rTds" type="number" inputmode="numeric">')}${field('Note', '<input id="rNote" placeholder="e.g. after rain">')}</div>
    <div class="row"><button class="btn ghost" data-a="c">Cancel</button><button class="btn water" data-a="s">Save</button></div>`);
  p.el.querySelector('[data-a="c"]').onclick = () => p.close();
  p.el.querySelector('[data-a="s"]').onclick = async () => {
    const v = id => $(id, p.el).value;
    await db.put('readings', {
      id: uid(), wellId: w.id, date: v('#rDate') || today, swlFt: fromInput(v('#rSwl')), yield: v('#rY') === '' ? null : +v('#rY'), yieldUnit: v('#rYU'),
      tds: v('#rTds') === '' ? null : +v('#rTds'), note: v('#rNote').trim(),
    });
    p.close();
    showWell(w.id);
  };
}

async function shrinkImage(file, max = 1400) {
  try {
    const bmp = await createImageBitmap(file);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(r, 'image/jpeg', 0.78));
  } catch { return file; }
}

function viewPhoto(src, pid, wellId) {
  const pn = panel({ title: 'Photo', body: `<img src="${src}" alt="Borewell photo" style="width:100%;border-radius:12px">`, foot: `<button class="btn danger" data-a="del">${icon('trash')} Delete photo</button>` });
  pn.foot.querySelector('[data-a="del"]').onclick = async () => {
    if (!(await confirmBox('Delete this photo?', { ok: 'Delete', danger: true }))) return;
    await db.del('photos', pid); pn.close(); showWell(wellId);
  };
}

/* ---------- Guide to a borewell ---------- */
let guideStop = null;
function stopGuide() { guideStop?.(); guideStop = null; }

async function startGuide(w) {
  stopGuide();
  window.__keepGps = true;
  const release = await keepAwake();
  guideLayer = L.layerGroup().addTo(map);
  const target = [w.lat, w.lon];
  let heading = null, lastFix = null, arrived = false, fitted = false;
  const body = sheet.show(`<div class="sh-head"><h2>Finding ${esc(w.code)}<span class="sub" id="gdSub">Waiting for GPS…</span></h2>
      <button class="sh-close" data-a="stop" aria-label="Stop">${icon('close')}</button></div>
    <div class="guide"><svg class="arrow" id="gdArrow" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#e0f0fa"/><path d="M50 10 L72 70 L50 58 L28 70 Z" fill="#0369a1"/></svg>
      <div class="dist" id="gdDist">–</div><div class="muted" id="gdDir">&nbsp;</div></div>
    <p class="note" id="gdNote">Hold the phone flat. The arrow uses the compass; if it seems off, wave the phone in a figure-8 to calibrate.</p>
    <button class="btn" style="width:100%" data-a="stop">Stop</button>`, 'half');
  const update = () => {
    if (!lastFix) return;
    const me = [lastFix.lat, lastFix.lon];
    const d = haversine(me, target), br = bearing(me, target);
    const h = heading ?? (lastFix.speed > 0.8 && lastFix.heading != null ? lastFix.heading : null);
    $('#gdArrow', body).style.transform = `rotate(${h != null ? br - h : br}deg)`;
    $('#gdDist', body).textContent = fmtDist(d);
    $('#gdDir', body).textContent = `${Math.round(br)}° ${compass(br)}${h == null ? ' · arrow shows direction from North (no compass)' : ''}`;
    $('#gdSub', body).textContent = `Your GPS ±${Math.round(lastFix.acc)} m · point ${accText(w)}`;
    const near = d <= Math.max(3, lastFix.acc * 0.8 + (w.acc || 0));
    if (near && !arrived) { arrived = true; vibrate([60, 60, 60]); $('#gdNote', body).innerHTML = '<b>You are at the spot</b> (within GPS accuracy). Look around within a couple of metres.'; }
    if (!near && d > 8) arrived = false;
    guideLayer.clearLayers();
    L.polyline([me, target], { color: '#0369a1', weight: 3, dashArray: '6 6', interactive: false }).addTo(guideLayer);
    if (!fitted) { fitted = true; fitBounds(L.latLngBounds([me, target]), 19); }
  };
  const stopWatch = watch(f => { lastFix = f; update(); }, e => toast(geoErrorText(e), 4500));
  const stopCompass = await startCompass(h => { heading = h; update(); });
  const bl = backLayer(() => end(true));
  function end(fromBack) {
    stopWatch(); stopCompass(); release(); window.__keepGps = false;
    if (guideLayer) { map.removeLayer(guideLayer); guideLayer = null; }
    guideStop = null;
    if (!fromBack) bl.close();
  }
  guideStop = () => end(false);
  body.querySelectorAll('[data-a="stop"]').forEach(x => x.onclick = () => { end(false); showWell(w.id); });
}

/* ---------- New site check ---------- */
export async function checkSite() {
  const at = await placeNow();
  runSiteCheck(at.lat, at.lon, { acc: at.acc, pos: { lat: at.lat, lon: at.lon, acc: at.acc ?? null, method: at.how === 'gps' ? 'gps' : 'map' } });
}

function localStats(lat, lon, excludeId) {
  const drilled = wells.filter(w => w.id !== excludeId && !['candidate', 'recharge', 'drilling'].includes(w.status))
    .map(w => ({ w, d: haversine([lat, lon], [w.lat, w.lon]) })).sort((a, b) => a.d - b.d);
  const near = drilled.filter(x => x.d <= 500);
  const ok = near.filter(x => ['working', 'seasonal'].includes(x.w.status)).length;
  const low = near.filter(x => x.w.status === 'low').length;
  const dry = near.filter(x => x.w.status === 'dry').length;
  const judged = ok + low + dry;
  const avg = arr => (arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null);
  return {
    nearest: drilled[0] || null, n: near.length, ok, low, dry, judged,
    rate: judged ? (ok + 0.5 * low) / judged : null,
    avgDepthOk: avg(near.filter(x => ['working', 'seasonal', 'low'].includes(x.w.status) && x.w.depthFt).map(x => x.w.depthFt)),
    avgSwl: avg(near.filter(x => x.w.swlFt != null).map(x => x.w.swlFt)),
  };
}

function rate(ctx, loc, gw, recs = [], clue = null) {
  const pr = prospectFromLandform(ctx.geomorph), scored = clue?.score != null;
  // With the field clues at hand the rating starts from the score the groundwater map shows here, so the two agree;
  // that score already counts landform, slope and streams. Only recorded bores then move it: how high water stands
  // says little about how much a bore gives.
  let score = scored ? 0.696 + 0.0348 * clue.score : pr?.score ?? 1.5;
  const reasons = scored ? [['•', `Groundwater map: ${clue.score} out of 100 here`], ...clueReasons(clue)] : [];
  if (pr?.why) reasons.push([pr.score >= 2 ? '+' : pr.score >= 1.4 ? '•' : '–', `Landform: ${pr.why}`]);
  if (ctx.slope != null) {
    if (ctx.slope > 8) { if (!scored) score -= 0.7; reasons.push(['–', `Steep slope (${ctx.slope.toFixed(1)}°) – water runs off, low recharge`]); }
    else if (ctx.slope > 3) { if (!scored) score -= 0.3; reasons.push(['•', `Moderate slope (${ctx.slope.toFixed(1)}°)`]); }
    else reasons.push(['+', `Gentle slope (${ctx.slope.toFixed(1)}°) – good for recharge`]);
  }
  if (ctx.drainage && ctx.drainage.dist < 100) { if (!scored) score += 0.3; reasons.push(['+', `Stream line ${fmtDist(ctx.drainage.dist)} away – streams often follow rock fractures`]); }
  if (ctx.water && ctx.water.dist < 500) { if (!scored) score += 0.3; reasons.push(['+', `${ctx.water.name} ${fmtDist(ctx.water.dist)} away – recharge source`]); }
  if (gw) {
    const rough = gw.conf === 'Low' ? ' (wells far away – rough guide)' : '';
    const kind = gw.layered ? 'Open wells' : 'Govt wells';
    if (gw.low <= 8) { if (!scored) score += 0.2; reasons.push(['+', `${kind} nearby: water stays within ${gwDepth(gw.low)} even in summer${rough}`]); }
    else if (gw.low >= 25) { if (!scored) score -= 0.3; reasons.push(['–', `${kind} nearby: water drops to ${gwDepth(gw.low)} in summer${rough}`]); }
    else reasons.push(['•', `${kind} nearby: water at ${gwDepth(gw.high)} after rains, ${gwDepth(gw.low)} in summer${rough}`]);
    if (gw.deep) reasons.push(['•', `Govt borewells nearby (to ${gwDepth(gw.deep.reach)}): water stands at ${gwDepth(gw.deep.high)} after rains, ${gwDepth(gw.deep.low)} in summer`]);
    if (gw.trend != null && gw.trend > 0.3) { if (!scored) score -= 0.2; reasons.push(['–', `Water table ${trendText(gw.trend)}`]); }
    else if (gw.trend != null && gw.trend < -0.3) { if (!scored) score += 0.1; reasons.push(['+', `Water table ${trendText(gw.trend)}`]); }
  }
  if (loc.judged >= 3) {
    score += (loc.rate - 0.5) * 1.6;
    reasons.push([loc.rate >= 0.6 ? '+' : loc.rate >= 0.4 ? '•' : '–', `${loc.ok} of ${loc.judged} recorded wells within 500 m are working${loc.low ? ` (+${loc.low} low yield)` : ''}`]);
  } else if (loc.judged) {
    reasons.push(['•', `Only ${loc.judged} recorded well(s) within 500 m – add neighbours' wells for a better local picture`]);
  }
  const st = recs.filter(r => r.dist <= 3000).flatMap(r => r.strikes.map(x => x.d));
  if (st.length) {
    const lo = Math.min(...st), hi = Math.max(...st);
    reasons.push(['•', `Recorded bores within 3 km struck water at ${gwDepth(lo) === gwDepth(hi) ? gwDepth(lo) : `${gwDepth(lo)} – ${gwDepth(hi)}`}`]);
  }
  if (loc.nearest && loc.nearest.d < settings.spacingM) reasons.push(['–', `Only ${fmtDist(loc.nearest.d)} from ${loc.nearest.w.code} – may interfere (your limit: ${settings.spacingM} m)`]);
  score = Math.max(0, Math.min(3.5, score));
  const level = !pr && ctx.slope == null && !gw && !scored ? 'Unknown' : score >= 2.4 ? 'Favourable' : score >= 1.6 ? 'Fair' : 'Unfavourable';
  return { score: +score.toFixed(2), level, reasons, prospect: pr };
}

const LEVEL_COLOR = { Favourable: '#1d8f4e', Fair: '#e0a100', Unfavourable: '#d32f2f', Unknown: '#6b7280' };

function siteSummaryHtml(site) {
  if (!site) return '<p class="hint">No site check saved. Tap <b>Re-check site</b>.</p>';
  return `<div class="card" style="margin-top:10px"><div style="display:flex;align-items:center;gap:10px"><span class="pill" style="background:${LEVEL_COLOR[site.rating?.level] || '#6b7280'};color:#fff">${esc(site.rating?.level || '–')}</span>
    <span class="small muted">checked ${new Date(site.checkedAt).toLocaleDateString('en-IN')}</span></div>
    <ul style="margin:8px 0 0;padding-left:18px;font-size:14px;line-height:1.45">${(site.rating?.reasons || []).map(r => `<li>${esc(r[1])}</li>`).join('')}</ul></div>`;
}

export async function runSiteCheck(lat, lon, { acc, pos, existing, onBack } = {}) {
  settings = await getSettings();
  selectedId = existing?.id || null; renderMarkers();
  if (candMarker) map.removeLayer(candMarker);
  candMarker = L.marker([lat, lon], { pane: 'wells', icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="well-pin sel"><div class="d cand" style="background:${STATUS.candidate.color}"></div></div>` }) }).addTo(map);
  const circle = L.circle([lat, lon], { radius: settings.spacingM, color: '#8e24aa', weight: 1.5, dashArray: '5 5', fillOpacity: 0.05, interactive: false }).addTo(group);
  flyTo([lat, lon], 17);
  sheet.show(`<div class="loading"><span class="spinner"></span> Checking landform, slope, streams, tanks and nearby water levels…</div>`, 'peek');
  const [ctx, gw, clue] = await Promise.all([siteContext(lat, lon), estimateAt(lat, lon).catch(() => null), clueTile(...tileOf(lat, lon)).then(t => t.at(lat, lon)).catch(() => null)]), loc = localStats(lat, lon, existing?.id);
  const bores = await nearbyRecords(lat, lon);
  const r = rate(ctx, loc, gw, bores, clue);
  const site = {
    gw: estimateSnapshot(gw),
    checkedAt: Date.now(), rating: r, landform: r.prospect?.chain || null, prospect: r.prospect?.level || null,
    soil: ctx.soil?.descriptio || null, elevation: ctx.elevation, slope: ctx.slope,
    drainage: ctx.drainage ? { dist: Math.round(ctx.drainage.dist), name: ctx.drainage.name } : null,
    water: ctx.water ? { dist: Math.round(ctx.water.dist), name: ctx.water.name } : null,
    local: { n: loc.n, ok: loc.ok, low: loc.low, dry: loc.dry, nearest: loc.nearest ? { code: loc.nearest.w.code, dist: Math.round(loc.nearest.d) } : null },
  };
  const col = LEVEL_COLOR[r.level];
  sheet.show(`<div class="sh-head"><h2>Site check<span class="sub">${fmtLatLon(lat, lon, 6)}${acc ? ` · ±${Math.round(acc)} m` : ''}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="card" style="border-left:6px solid ${col}"><div class="small muted">Indicative rating</div><div class="big-num" style="color:${col}">${r.level}</div>
      <ul style="margin:6px 0 0;padding-left:0;list-style:none;font-size:14.5px;line-height:1.5">${r.reasons.map(([s, t]) => `<li><b style="color:${s === '+' ? '#1d8f4e' : s === '–' ? '#d32f2f' : '#a15c00'};display:inline-block;width:16px">${s}</b>${esc(t)}</li>`).join('')}</ul></div>
    <button class="btn water" style="width:100%;margin-bottom:8px" data-a="report">${icon('doc')} Water report: depths, drill, yield, salt</button>
    <div class="row"><button class="btn" data-a="save">${icon('save')} ${existing ? 'Update site' : 'Save as candidate'}</button><button class="btn" data-a="gwp">${icon('layers')} ISRO prospects map</button></div>
    ${existing || onBack ? '' : `<button class="btn" style="width:100%;margin-top:8px" data-a="exact">${icon('gps')} Check the exact spot where I stand</button><p class="small muted" style="margin:6px 0 0">This is for the purple mark on the map. For another place, move the map there and tap Check site again.</p>`}
    <div class="section-title">Water depth here</div>
    ${gw ? `${gwSummaryHtml(gw)}<div class="gw-profile">${profileSvg(gw, bores)}</div>
      <button class="btn" style="width:100%" data-a="depth">${icon('drop')} Full report & wells used</button>`
    : '<p class="hint">No government water-level well with recent readings within 15 km.</p>'}
    <div class="row" style="margin-top:8px"><button class="btn" data-a="flow">${icon('nav')} Water flow map</button><button class="btn" data-a="pcalc">${icon('chart')} Pump analysis</button></div>
    <dl class="kv card">
      <dt>Landform</dt><dd>${esc(r.prospect?.chain || (ctx.errors.includes('geomorph') ? 'unavailable' : 'not mapped'))}</dd>
      <dt>Prospect (landform)</dt><dd>${esc(r.prospect?.level || '–')}</dd>
      <dt>Soil</dt><dd>${esc(ctx.soil?.descriptio || '–')}</dd>
      <dt>Elevation</dt><dd>${ctx.elevation != null ? `${Math.round(ctx.elevation)} m` : '–'}</dd>
      <dt>Slope</dt><dd>${ctx.slope != null ? `${ctx.slope.toFixed(1)}°` : '–'}</dd>
      <dt>Nearest stream</dt><dd>${ctx.drainage ? `${fmtDist(ctx.drainage.dist)} · ${esc(ctx.drainage.name)}` : ctx.errors.includes('drainage') ? 'unavailable' : 'none within ~1.3 km'}</dd>
      <dt>Nearest tank / lake</dt><dd>${ctx.water ? `${fmtDist(ctx.water.dist)} · ${esc(ctx.water.name)}` : ctx.errors.includes('water') ? 'unavailable' : 'none within ~2.5 km'}</dd>
      <dt>Nearest recorded well</dt><dd>${loc.nearest ? `${fmtDist(loc.nearest.d)} · ${esc(loc.nearest.w.code)} (${(STATUS[loc.nearest.w.status] || {}).label})` : 'none recorded'}</dd>
      <dt>Wells within 500 m</dt><dd>${loc.n ? `${loc.ok} working · ${loc.low} low · ${loc.dry} dry` : '–'}</dd>
      ${loc.avgDepthOk ? `<dt>Avg depth of yielding wells</dt><dd>${showDepth(loc.avgDepthOk)}</dd>` : ''}
      ${loc.avgSwl ? `<dt>Avg water level nearby</dt><dd>${showDepth(loc.avgSwl)}</dd>` : ''}
    </dl>
    <p class="note warn">A guide, not a guarantee. Open the <b>Water report</b> and survey the exact spot before drilling.</p>`, 'half');
  const b = sheet.body;
  const cleanup = () => { group.removeLayer(circle); if (candMarker) { map.removeLayer(candMarker); candMarker = null; } };
  b.querySelector('[data-a="close"]').onclick = () => { cleanup(); onBack ? onBack() : existing ? showWell(existing.id) : boreHome(); };
  b.querySelector('[data-a="gwp"]').onclick = () => enableOverlay('gwp', true);
  b.querySelector('[data-a="report"]').onclick = () => reportAt(lat, lon, 'Water report · this site', existing?.id);
  b.querySelector('[data-a="exact"]')?.addEventListener('click', async () => { cleanup(); const p = await captureGps('Check this spot'); if (p) runSiteCheck(p.lat, p.lon, { acc: p.acc, pos: p }); else boreHome(); });
  b.querySelector('[data-a="depth"]')?.addEventListener('click', () => reportAt(lat, lon, 'Water report · this site', existing?.id));
  b.querySelector('[data-a="flow"]').onclick = () => { cleanup(); openFlowMap(lat, lon, { title: 'This site', onClose: () => runSiteCheck(lat, lon, { acc, pos, existing, onBack }) }); };
  b.querySelector('[data-a="pcalc"]').onclick = () => openPump(existing || { site }, lat, lon);
  b.querySelector('[data-a="save"]').onclick = async () => {
    cleanup();
    if (existing) {
      await db.put('wells', { ...existing, site, updatedAt: Date.now() });
      await reload(); showWell(existing.id);
    } else {
      openForm({ status: 'candidate', owner: 'mine', lat, lon, acc: pos?.acc ?? acc ?? null, method: pos?.method, n: pos?.n, rms: pos?.rms, alt: pos?.alt, samples: pos?.samples, site });
    }
  };
}
