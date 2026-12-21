// Choosing a land: tap, GPS, survey number search, drawn, walked or saved. Each opens its own analysis screen (plot.js).
// Also the survey record, all subdivisions of a survey number and the FMB-style sketch.
import { map, fitBounds, flyTo, nextFix } from './map.js';
import { parcelAt, villageAt, surveyParcels, villagesOfDistrict, inTN } from './sources.js';
import { DISTRICTS } from './districts.js';
import { db, uid, getSettings, saveSettings } from './db.js';
import { sheet, panel, popover, toast, esc, icon, copyText, shareOrDownload, confirmBox, $ } from './ui.js';
import { measurePolygon, areaUnits, n0, n2, fmtDist, fmtLatLon, distanceToGeometry, polygonsOf } from './geo.js';
import { setTab } from './app.js';
import { dropSiteMark } from './bore.js';
import { walkDetails } from './walk.js';
import { showPlot, clearPlot } from './plot.js';
import { drawField } from './bestspot.js';
import { clueTile, hydroTile, tileOf } from './clues.js';
import { renderSketch, areaTable, svgToPng } from './sketch.js';

const ESERVICES = 'https://eservices.tn.gov.in/eservicesnew/home.html';
let hl, surveyLayer, tapMarker;
let current = null;   // {props, geometry, village, point, acc}
let survey = null;    // {codes, sn, features, village}
let lookupSeq = 0;

export function initLand() {
  hl = L.layerGroup().addTo(map);
}

/** Survey numbers can be found only in Tamil Nadu (TNGIS land records). */
const tnView = () => { const c = map.getCenter(); return inTN(c.lat, c.lng); };

/** The start screen: how to choose a land. */
export function landHome() {
  setTab('map');
  sheet.show(`<div class="sh-head"><h2>Tap your land on the map<span class="sub">See its groundwater and the best borewell points</span></h2></div>
    <button class="btn home-find" data-a="find">${icon('target')} Find borewell points where I stand</button>
    <div class="row tiles" style="margin-top:8px"><button class="btn primary" data-a="here">${icon('gps')} Where I stand</button>${tnView() ? `<button class="btn" data-a="search">${icon('search')} Find survey no.</button>` : ''}<button class="btn" data-a="draw">${icon('edit')} Draw it</button></div>`, 'peek');
  const b = sheet.body;
  b.querySelector('[data-a="here"]').onclick = lookupHere;
  b.querySelector('[data-a="find"]').onclick = () => import('./locator.js').then(m => m.locateHere());
  b.querySelector('[data-a="search"]')?.addEventListener('click', openSearch);
  b.querySelector('[data-a="draw"]').onclick = () => drawField(openField, 'Analyse this land');
}

/** The analysis of any land: {geometry, name, props (its survey record), rec (a saved land)}. */
export function openField(f, given) {
  const { geometry, name, props, rec } = f.geometry ? f : { geometry: f };
  clearLand();
  if (rec?.walk) return showParcel({ walk: rec.walk, rec, name: rec.name, geometry, props: {} }, { fit: true });
  showParcel({ props: props || rec?.props || {}, village: rec?.village, rec, name: props ? null : name || given, geometry, point: null }, { fit: true });
}

/** Re-open whatever the land sheet was showing (parcel, survey or home). */
export function landResume() {
  if (current) showParcel(current);
  else if (survey) showSurveySheet();
  else landHome();
}

export function clearLand() {
  hl?.clearLayers(); clearPlot();
  if (surveyLayer) { map.removeLayer(surveyLayer); surveyLayer = null; }
  tapMarker = null; current = null; survey = null;
}

export function onLandMapClick(e) {
  lookup(e.latlng.lat, e.latlng.lng);
}

async function lookupHere() {
  sheet.show(`<div class="loading"><span class="spinner"></span> Getting your GPS position…</div>`, 'peek');
  try {
    const f = await nextFix();
    flyTo([f.lat, f.lon], 18);
    lookup(f.lat, f.lon, { acc: f.acc });
  } catch (err) {
    toast(err.message, 4000);
    landHome();
  }
}

function drawPoint(lat, lon, acc) {
  if (tapMarker) hl.removeLayer(tapMarker);
  tapMarker = L.layerGroup([
    ...(acc ? [L.circle([lat, lon], { radius: acc, color: '#1a73e8', weight: 1, fillOpacity: 0.08, interactive: false })] : []),
    L.circleMarker([lat, lon], { radius: 6, color: '#fff', weight: 2.5, fillColor: '#e11d48', fillOpacity: 1, interactive: false, pane: 'highlight' }),
  ]).addTo(hl);
}

export async function lookup(lat, lon, { acc } = {}) {
  const seq = ++lookupSeq, stale = () => seq !== lookupSeq || !sheet.body.querySelector('#slowBox'); // something else was opened meanwhile
  dropSiteMark();
  drawPoint(lat, lon, acc);
  if (!inTN(lat, lon)) { around(lat, lon); return; } // land records only in Tamil Nadu: elsewhere, the land around the spot (or draw it)
  sheet.show(`<div class="loading"><span class="spinner"></span> Finding the land here…</div><div id="slowBox"></div>`, 'peek');
  for (const get of [clueTile, hydroTile]) get(...tileOf(lat, lon)).catch(() => {}); // start reading the satellite images while the survey server answers
  setTimeout(() => {
    const box = seq === lookupSeq && sheet.body.querySelector('#slowBox');
    if (!box) return;
    box.innerHTML = `<p class="small muted" style="margin:0 0 8px">The government survey server is slow just now.</p><button class="btn" style="width:100%">${icon('site')} Analyse this spot without waiting</button>`;
    box.querySelector('button').onclick = () => { lookupSeq++; around(lat, lon); };
  }, 5000);
  try {
    const vil = villageAt(lat, lon).catch(() => null), parcel = await parcelAt(lat, lon);
    const village = await Promise.race([vil, new Promise(r => { setTimeout(r, 1500, null); })]);
    if (stale()) return;
    if (!parcel) {
      sheet.show(`<div class="sh-head"><h2>No survey parcel here<span class="sub">${village ? `${esc(village.village)} · ${esc(village.taluk)} · ${esc(village.district)}` : fmtLatLon(lat, lon, 5)}</span></h2>
        <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
        <p class="hint">TNGIS has no digitised parcel at this spot. Roads, rivers and some town-survey (urban) areas are not covered. Try tapping a little inside a field.</p>
        <button class="btn primary" style="width:100%" data-a="around">${icon('site')} Analyse the land around this spot</button>`, 'half');
      sheet.body.querySelector('[data-a="close"]').onclick = () => { clearLand(); landHome(); };
      sheet.body.querySelector('[data-a="around"]').onclick = () => around(lat, lon);
      return;
    }
    if (survey && !survey.features.some(f => f.properties.kide === parcel.properties.kide && f.properties.village_code === parcel.properties.village_code)) {
      if (surveyLayer) { map.removeLayer(surveyLayer); surveyLayer = null; } survey = null;
    }
    const c = { props: parcel.properties, geometry: parcel.geometry, village, point: [lat, lon], acc };
    showParcel(c);
    if (!village) vil.then(v => { // the name came late: write it in where it is missing
      if (!v || current !== c) return;
      c.village = v; c.sub = placeLine(c.props, v);
      const el = sheet.body.querySelector('#plMain') && sheet.body.querySelector('.sh-head .sub');
      if (el) el.textContent = c.sub;
    });
  } catch (err) {
    if (stale()) return;
    sheet.show(`<div class="sh-head"><h2>Lookup failed<span class="sub">${esc(err.message)}</span></h2></div>
      <div class="row"><button class="btn primary" data-a="retry">Try again</button><button class="btn" data-a="around">${icon('site')} Analyse this spot</button></div>`, 'peek');
    sheet.body.querySelector('[data-a="around"]').onclick = () => around(lat, lon);
    sheet.body.querySelector('[data-a="retry"]').onclick = () => lookup(lat, lon, { acc });
  }
}

/** The analysis of 100 m × 100 m around a spot, where no survey boundary can be had. */
function around(lat, lon) {
  const d = 50 / 110600, e = 50 / (111320 * Math.cos(lat * Math.PI / 180));
  openField({ name: 'Land around this spot', geometry: { type: 'Polygon', coordinates: [[[lon - e, lat - d], [lon + e, lat - d], [lon + e, lat + d], [lon - e, lat + d], [lon - e, lat - d]]] } });
}

function placeLine(p, v) {
  const vil = v?.village ? `${v.village} (${p.village_code})` : `Village ${p.village_code}`;
  return [vil, v?.taluk ? `${v.taluk} Tk` : '', v?.district ? `${v.district} Dt` : ''].filter(Boolean).join(' · ');
}
export const sfNo = p => (p.sub_division ? `${p.survey_number}/${p.sub_division}` : p.survey_number) || p.kide;

let hlPoly;
function showParcel(c, { fit = false } = {}) {
  setTab('map');
  if (current && current !== c) clearPlot();
  current = c;
  const p = c.props, official = !!p.survey_number, m = measurePolygon(c.geometry), a = areaUnits(m.area);
  if (hlPoly) hl.removeLayer(hlPoly);
  hlPoly = L.geoJSON(c.geometry, { pane: 'highlight', interactive: false, style: { color: '#ffd400', weight: 4, fill: false } }).addTo(hl);

  // Is the GPS point within its error of a boundary?
  let warn = '';
  if (c.acc && c.point) {
    const outer = polygonsOf(c.geometry).map(r => r[0]);
    const dEdge = Math.min(...outer.map(r => distanceToGeometry(c.point, { type: 'LineString', coordinates: r })));
    if (dEdge < c.acc) warn = `<p class="note warn">You are ${fmtDist(dEdge)} from the boundary and GPS accuracy is ±${Math.round(c.acc)} m – the neighbouring parcel could be the right one. Check on the map.</p>`;
  }
  const pt = c.point || m.center, name = c.name || c.rec?.name || (official ? `S.F. No. ${sfNo(p)}` : 'This land');
  const sub = official ? `${c.rec?.name ? `S.F. ${sfNo(p)} · ` : ''}${placeLine(p, c.village)}` : c.walk ? 'Measured by walking' : c.name === 'Land around this spot' ? '100 m × 100 m, without a survey boundary' : 'Drawn on the map';
  Object.assign(c, {
    name, sub, warn, again: () => showParcel(c),
    details: (c.walk ? walkDetails(c.walk.pts) : '') + (official ? `<div class="section-title">Land record</div>
    <div class="row"><button class="btn" data-a="survey">${icon('parcel')} All of S.F. ${esc(p.survey_number)}</button><button class="btn" data-a="sketch">${icon('sketch')} FMB sketch</button></div>
    <dl class="kv card">
      <dt>Survey no.</dt><dd>${esc(p.survey_number)}</dd>
      <dt>Subdivision</dt><dd>${esc(p.sub_division || '–')}</dd>
      <dt>Extent</dt><dd>${a.haAre} Ha.Are · ${n0(a.sqft)} sq.ft</dd>
      <dt>Perimeter</dt><dd>${fmtDist(m.perimeter)}</dd>
      <dt>ULPIN</dt><dd class="mono">${esc(p.ulpin || '–')}</dd>
      <dt>District / Taluk / Village code</dt><dd>${esc(p.district_code)} / ${esc(p.taluk_code)} / ${esc(p.village_code)}</dd>
      <dt>LGD village code</dt><dd>${esc(p.lgd_village_code || '–')}</dd>
      <dt>${c.point ? 'Tapped point' : 'Centre'}</dt><dd><a href="#" data-a="copy">${fmtLatLon(pt[0], pt[1])}</a></dd>
    </dl>
    <a class="btn" style="width:100%" href="${ESERVICES}" target="_blank" rel="noopener">${icon('doc')} Patta / Chitta / FMB – TN e-Services</a>
    <p class="note">Boundary and area come from TNGIS digitised cadastral maps and can differ from the legal FMB/patta extent. Use the official records for any legal or sale purpose.</p>` : '')
    + '<p class="note warn">Maps cannot see cracks underground. Get a resistivity survey before drilling.</p>',
  });
  const url = `https://www.google.com/maps?q=${pt[0].toFixed(6)},${pt[1].toFixed(6)}`;
  showPlot(c, {
    close: () => { clearLand(); landHome(); },
    save: c.rec ? null : saveParcel,
    share: () => ({ title: name, text: `${name}${official ? `, ${placeLine(p, c.village)}` : ''}\nArea ≈ ${n0(a.m2)} sq.m (${n2(a.cents)} cents, ${a.haAre} Ha.Are)${p.ulpin ? `\nULPIN: ${p.ulpin}` : ''}`, url }),
    nav: () => window.open(`https://www.google.com/maps/dir/?api=1&destination=${pt[0].toFixed(6)},${pt[1].toFixed(6)}`, '_blank'),
    bind: b => {
      b.querySelector('[data-a="survey"]')?.addEventListener('click', loadWholeSurvey);
      b.querySelector('[data-a="sketch"]')?.addEventListener('click', () => openSketch());
      b.querySelector('[data-a="copy"]')?.addEventListener('click', e => { e.preventDefault(); copyText(fmtLatLon(pt[0], pt[1])); });
    },
  });
  if (fit && !c.res) fitBounds(hlPoly.getBounds(), 19);
}

/* ---------- Whole survey number ---------- */
function bboxAround(geom, d = 0.015) {
  const m = measurePolygon(geom);
  const [lat, lon] = m.center;
  return [lon - d, lat - d, lon + d, lat + d].map(v => +v.toFixed(5));
}

async function loadWholeSurvey() {
  if (!current) return;
  const p = current.props;
  await loadSurvey({ district_code: p.district_code, taluk_code: p.taluk_code, village_code: p.village_code }, p.survey_number,
    bboxAround(current.geometry), { village: current.village, selectKide: p.kide });
}

export async function loadSurvey(codes, sn, bbox, { village, selectKide, selectSub } = {}) {
  sheet.show(`<div class="loading"><span class="spinner"></span> Loading all subdivisions of S.F. ${esc(sn)}…</div>`, 'peek');
  let feats;
  try {
    feats = await surveyParcels(codes, sn, bbox);
  } catch (err) {
    sheet.show(`<div class="sh-head"><h2>Could not load survey<span class="sub">${esc(err.message)}</span></h2></div>
      <div class="row"><button class="btn primary" data-a="retry">Try again</button><button class="btn" data-a="back">Back</button></div>`, 'peek');
    sheet.body.querySelector('[data-a="retry"]').onclick = () => loadSurvey(codes, sn, bbox, { village, selectKide, selectSub });
    sheet.body.querySelector('[data-a="back"]').onclick = () => (current ? showParcel(current) : landHome());
    return;
  }
  if (!feats.length) {
    sheet.show(`<div class="sh-head"><h2>S.F. ${esc(sn)} not found<span class="sub">No digitised parcels with this survey number in the selected village.</span></h2></div>
      <div class="row"><button class="btn primary" data-a="search">Search again</button><button class="btn" data-a="home">Close</button></div>`, 'peek');
    sheet.body.querySelector('[data-a="search"]').onclick = openSearch;
    sheet.body.querySelector('[data-a="home"]').onclick = landHome;
    return;
  }
  let hit = null;
  if (selectSub) {
    hit = feats.find(f => (f.properties.sub_division || '').toLowerCase() === selectSub.toLowerCase());
    if (hit) selectKide = hit.properties.kide;
    else toast(`Subdivision ${selectSub} not found – showing all of S.F. ${sn}`, 3500);
  }
  survey = { codes, sn, features: feats, village };
  if (hit) {
    drawSurvey(selectKide, false);
    showParcel({ props: hit.properties, geometry: hit.geometry, village, point: null }, { fit: true });
  } else {
    showSurveySheet(selectKide);
    drawSurvey(selectKide);
  }
}

function drawSurvey(selectKide, fit = true) {
  if (surveyLayer) map.removeLayer(surveyLayer);
  surveyLayer = L.geoJSON({ type: 'FeatureCollection', features: survey.features }, {
    style: f => ({ color: f.properties.kide === selectKide ? '#ffd400' : '#ffffff', weight: f.properties.kide === selectKide ? 3 : 2, fillColor: '#22c55e', fillOpacity: 0.12 }),
    onEachFeature: (f, layer) => {
      layer.bindTooltip(esc(f.properties.sub_division || f.properties.kide), { permanent: true, direction: 'center', className: 'sub-label' });
      layer.on('click', e => {
        L.DomEvent.stopPropagation(e);
        if (hl && tapMarker) { hl.removeLayer(tapMarker); tapMarker = null; }
        showParcel({ props: f.properties, geometry: f.geometry, village: survey.village, point: null });
      });
    },
  }).addTo(map);
  if (fit) fitBounds(surveyLayer.getBounds(), 19);
}

function showSurveySheet(selectKide) {
  const { svg, rows, total } = renderSketch(survey.features.map(f => ({ kide: f.properties.kide, sub: f.properties.sub_division, geometry: f.geometry })), { selected: selectKide });
  void svg;
  const t = areaUnits(total);
  const p0 = survey.features[0].properties;
  sheet.show(`<div class="sh-head"><h2>S.F. No. ${esc(survey.sn)}<span class="sub">${esc(placeLine(p0, survey.village))}</span></h2>
      <button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="grid3" style="margin-top:8px">
      <div class="stat"><b>${rows.length}</b><small>subdivisions</small></div>
      <div class="stat"><b>${n2(t.acres)}</b><small>acres total</small></div>
      <div class="stat"><b>${t.haAre}</b><small>Ha.Are</small></div>
    </div>
    <div class="row" style="margin-top:10px"><button class="btn primary" data-a="sketch">${icon('sketch')} FMB sketch</button><button class="btn" data-a="fit">${icon('target')} Zoom to survey</button></div>
    <div class="section-title">Subdivisions · tap to open</div>
    <ul class="list">${rows.map(r => `<li data-kide="${esc(r.kide)}"><span class="swatch" style="background:${r.kide === selectKide ? '#ffd400' : '#22c55e'}"></span>
      <div class="grow"><div class="t">${esc(survey.sn)}/${esc(r.sub || '–')}</div><div class="s">${n0(r.m2)} sq.m · ${r.haAre} Ha.Are</div></div><div class="r">${n2(r.cents)} cents<br>${n2(r.acres)} ac</div></li>`).join('')}</ul>`, 'half');
  const b = sheet.body;
  b.querySelector('[data-a="close"]').onclick = () => { clearLand(); landHome(); };
  b.querySelector('[data-a="sketch"]').onclick = () => openSketch(selectKide);
  b.querySelector('[data-a="fit"]').onclick = () => fitBounds(surveyLayer.getBounds(), 19);
  b.querySelectorAll('[data-kide]').forEach(li => li.onclick = () => {
    const f = survey.features.find(x => x.properties.kide === li.dataset.kide);
    if (f) showParcel({ props: f.properties, geometry: f.geometry, village: survey.village, point: null }, { fit: true });
  });
}

/* ---------- Sketch ---------- */
async function openSketch(selectKide = current?.props.kide) {
  if (!survey && current) {
    const p = current.props;
    try {
      toast('Loading all subdivisions…');
      const feats = await surveyParcels({ district_code: p.district_code, taluk_code: p.taluk_code, village_code: p.village_code }, p.survey_number, bboxAround(current.geometry));
      survey = { codes: p, sn: p.survey_number, features: feats.length ? feats : [{ properties: p, geometry: current.geometry }], village: current.village };
      drawSurvey(selectKide);
    } catch (err) { toast(err.message, 4000); return; }
  }
  if (!survey) return;
  const p0 = survey.features[0].properties;
  const meta = { title: `S.F. No. ${survey.sn}`, subtitle: placeLine(p0, survey.village) };
  const { svg, rows, total } = renderSketch(survey.features.map(f => ({ kide: f.properties.kide, sub: f.properties.sub_division, geometry: f.geometry })), { selected: selectKide, meta });
  const pn = panel({
    title: `FMB sketch · S.F. ${survey.sn}`,
    body: `<div class="sketch-wrap" title="Tap to zoom">${svg}</div><p class="small muted" style="margin:6px 0 0;text-align:center">Tap the sketch to zoom in / out</p>${areaTable(rows, total, selectKide)}
      <p class="note">Drawn from TNGIS digitised parcel boundaries. Side lengths (red, metres) are measured on the digitised outline and may differ from the field book. This is not an official FMB – download the official FMB from TN e-Services for legal use.</p>
      <a class="btn" style="width:100%" href="${ESERVICES}" target="_blank" rel="noopener">${icon('doc')} Official FMB – TN e-Services</a>`,
    foot: `<button class="btn" data-a="png">${icon('download')} Save image</button><button class="btn primary" data-a="share">${icon('share')} Share</button>`,
  });
  const wrap = pn.body.querySelector('.sketch-wrap');
  wrap.onclick = e => {
    const zoomed = wrap.classList.toggle('zoomed');
    if (zoomed) { // keep the tapped spot in view
      const r = wrap.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      requestAnimationFrame(() => { wrap.scrollLeft = fx * wrap.scrollWidth - r.width / 2; wrap.scrollTop = fy * wrap.scrollHeight - r.height / 2; });
    }
  };
  const fname = `FMB_${(survey.village?.village || 'village').replace(/\W+/g, '_')}_SF${survey.sn}.png`;
  const make = () => svgToPng(svg, fname);
  pn.foot.querySelector('[data-a="png"]').onclick = async () => {
    const file = await make();
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  pn.foot.querySelector('[data-a="share"]').onclick = async () => shareOrDownload({ title: meta.title, text: `${meta.title}, ${meta.subtitle}`, file: await make() });
}

/* ---------- Search by survey number ---------- */
async function openSearch() {
  const s = await getSettings();
  const last = s.lastSearch || {};
  const pn = panel({
    title: 'Find survey number',
    body: `<label class="field"><span>District</span><select id="sDist"><option value="">Select district</option>
        ${DISTRICTS.map(d => `<option value="${d.code}" ${+last.d === d.code ? 'selected' : ''}>${esc(d.name)} · ${esc(d.ta)}</option>`).join('')}</select></label>
      <label class="field"><span>Taluk</span><select id="sTaluk" disabled><option>Select district first</option></select></label>
      <label class="field"><span>Village</span><select id="sVill" disabled><option>Select taluk first</option></select></label>
      <div class="grid2">
        <label class="field"><span>Survey no.</span><input id="sSn" inputmode="numeric" placeholder="e.g. 594" value=""></label>
        <label class="field"><span>Subdivision (optional)</span><input id="sSub" placeholder="e.g. 3E" autocapitalize="characters"></label>
      </div>
      <p id="sMsg" class="hint"></p>`,
    foot: `<button class="btn primary" id="sGo" disabled>${icon('search')} Show on map</button>`,
  });
  const dSel = $('#sDist', pn.el), tSel = $('#sTaluk', pn.el), vSel = $('#sVill', pn.el), msg = $('#sMsg', pn.el), go = $('#sGo', pn.el);
  const snIn = $('#sSn', pn.el), subIn = $('#sSub', pn.el);
  let villages = [];
  const validate = () => { go.disabled = !(vSel.value && snIn.value.trim()); };

  async function loadDistrict(code, keep) {
    tSel.disabled = vSel.disabled = true;
    tSel.innerHTML = '<option>Loading villages…</option>'; vSel.innerHTML = '<option>…</option>';
    msg.innerHTML = '<span class="spinner"></span> Loading villages from TNGIS…';
    try {
      const key = `villages:${code}`;
      const cached = await db.get('kv', key);
      if (cached && Date.now() - cached.t < 30 * 86400e3) villages = cached.v;
      else { villages = await villagesOfDistrict(code); await db.put('kv', { t: Date.now(), v: villages }, key); }
      const taluks = [...new Map(villages.map(v => [v.talukCode, v.taluk])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
      tSel.innerHTML = `<option value="">Select taluk</option>${taluks.map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join('')}`;
      tSel.disabled = false; msg.textContent = '';
      if (keep && last.t) { tSel.value = last.t; fillVillages(keep); }
      else vSel.innerHTML = '<option>Select taluk first</option>';
    } catch (err) { msg.textContent = err.message; tSel.innerHTML = '<option>Failed – pick district again</option>'; }
  }
  function fillVillages(keep) {
    const list = villages.filter(v => v.talukCode === tSel.value);
    vSel.innerHTML = `<option value="">Select village (${list.length})</option>${list.map(v => `<option value="${esc(v.code)}">${esc(v.name)} (${esc(v.code)})</option>`).join('')}`;
    vSel.disabled = !list.length;
    if (keep && last.v) vSel.value = last.v;
    validate();
  }
  dSel.onchange = () => dSel.value && loadDistrict(dSel.value, false);
  tSel.onchange = () => fillVillages(false);
  vSel.onchange = validate;
  snIn.oninput = () => {
    const m = snIn.value.match(/^\s*(\d+)\s*[/-]\s*([0-9A-Za-z]+)\s*$/);
    if (m) { snIn.value = m[1]; subIn.value = m[2].toUpperCase(); }
    validate();
  };
  if (last.d) loadDistrict(last.d, true);

  go.onclick = async () => {
    const v = villages.find(x => x.code === vSel.value && x.talukCode === tSel.value);
    if (!v) return;
    const sn = snIn.value.trim();
    const sub = subIn.value.trim();
    saveSettings({ lastSearch: { d: dSel.value, t: tSel.value, v: vSel.value } });
    const b = v.bbox ? fixBbox(v.bbox) : null;
    const pad = 0.004;
    const bbox = b ? [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad].map(x => +x.toFixed(5)) : null;
    pn.close();
    clearLand();
    const dist = DISTRICTS.find(d => String(d.code) === String(dSel.value));
    await loadSurvey({ district_code: dSel.value, taluk_code: v.talukCode, village_code: v.code }, sn, bbox,
      { village: { village: v.name, taluk: v.taluk, district: dist?.name }, selectSub: sub || null });
  };
}
// WFS bbox may come as [minLat,minLon,...] or [minLon,minLat,...]; India: lon (68–98) > lat (6–37)
function fixBbox(b) {
  return b[0] < b[1] ? [b[1], b[0], b[3], b[2]] : b;
}

/* ---------- Saved lands ---------- */
async function saveParcel() {
  if (!current) return;
  const p = current.props;
  const pop = popover(`<h3>Save ${esc(current.name)}</h3>
    <label class="field"><span>Name (optional)</span><input id="pName" placeholder="e.g. Coconut farm, east plot"></label>
    <div class="row"><button class="btn ghost" data-a="c">Cancel</button><button class="btn primary" data-a="s">Save</button></div>`);
  const inp = $('#pName', pop.el);
  setTimeout(() => inp.focus(), 100);
  pop.el.querySelector('[data-a="c"]').onclick = () => pop.close();
  pop.el.querySelector('[data-a="s"]').onclick = async () => {
    await db.put('parcels', {
      id: uid(), name: inp.value.trim() || (p.survey_number ? '' : current.name), kide: p.kide, props: p, geometry: current.geometry, village: current.village, savedAt: Date.now(),
    });
    pop.close();
    toast('Saved to My places');
  };
}

let savedRows = [];
/** The saved lands as a list, for My places. */
export async function landsHtml() {
  savedRows = (await db.all('parcels')).sort((a, b) => b.savedAt - a.savedAt);
  return savedRows.length ? `<ul class="list">${savedRows.map(r => {
    const a = areaUnits(measurePolygon(r.geometry).area), no = r.props?.survey_number;
    return `<li data-land="${r.id}"><span class="swatch" style="background:#ffd400"></span><div class="grow"><div class="t">${esc(r.name || (no ? `S.F. ${sfNo(r.props)}` : 'Saved land'))}</div>
      <div class="s">${r.walk ? 'Measured by walking' : no ? `S.F. ${esc(sfNo(r.props))} · ${esc(placeLine(r.props, r.village))}` : 'Drawn on the map'}</div></div><div class="r">${a.acres >= 1 ? `${n2(a.acres)} acres` : `${n2(a.cents)} cents`}<br><button class="btn small danger" data-del="${r.id}" aria-label="Delete">${icon('trash')}</button></div></li>`;
  }).join('')}</ul>` : '<p class="pc-line">None saved yet. Tap your land on the map, then tap <b>Save</b>.</p>';
}
export function bindLands(b) {
  b.querySelectorAll('[data-del]').forEach(btn => { btn.onclick = async e => {
    e.stopPropagation();
    if (await confirmBox('Remove this saved land?', { ok: 'Remove', danger: true })) { await db.del('parcels', btn.dataset.del); btn.closest('li').remove(); }
  }; });
  b.querySelectorAll('[data-land]').forEach(li => { li.onclick = () => { const r = savedRows.find(x => x.id === li.dataset.land); openField({ geometry: r.geometry, name: r.name, rec: r }); }; });
}
