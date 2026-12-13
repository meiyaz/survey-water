// Measure land by walking its boundary: stand at each corner and mark it (a few seconds of GPS are averaged), and for
// a curved side let the app trace the path. Gives the area, every side and how far off the area may be, next to the
// survey record. An unfinished walk is kept on the phone, so a call or a closed app does not lose it.
import { map, fitBounds, flyTo, getLastFix, onFix, nextFix, isMeasuring, toggleMeasure } from './map.js';
import { parcelAt, villageAt } from './sources.js';
import { db, uid } from './db.js';
import { sheet, popover, toast, esc, icon, banner, vibrate, backLayer, shareOrDownload, confirmBox, $ } from './ui.js';
import { captureAveraged, quality, keepAwake } from './gps.js';
import { haversine, makeLocal, ringAreaXY, areaUnits, simplifyDP, measurePolygon, fmtDist, n0, n2 } from './geo.js';
import { sfNo, landHome, openField } from './land.js';

const CORNER_S = 8, DRAFT = 'walkDraft';
let live = null;   // the walk going on
let shown = null;  // the finished land drawn on the map
export const isWalking = () => !!live;
const dropDraft = () => db.del('kv', DRAFT).catch(() => {});
const home = landHome;
const areaText = a => (a.acres >= 1 ? `${n2(a.acres)} acres` : `${n2(a.cents)} cents`);

/** Area in m² of points [{lat, lon}] going round. */
export function areaOf(pts) {
  if (pts.length < 3) return 0;
  const loc = makeLocal(pts[0].lat, pts[0].lon);
  return Math.abs(ringAreaXY(pts.map(p => loc.fwd(p.lon, p.lat))));
}
/** How far off the area may be (m²), from the GPS error at each corner: moving a corner shifts the area by half the distance between its two neighbours. */
export function areaError(pts) {
  const n = pts.length;
  return 0.5 * Math.sqrt(pts.reduce((s, p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    return s + (0.7 * (p.acc || 5) * haversine([a.lat, a.lon], [b.lat, b.lon])) ** 2;
  }, 0));
}
/** True when two sides that are not neighbours cross, so the corners were marked out of order. */
export function crosses(pts) {
  const loc = makeLocal(pts[0].lat, pts[0].lon), P = pts.map(p => loc.fwd(p.lon, p.lat)), n = P.length;
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = P[i], b = P[(i + 1) % n], c = P[j], d = P[(j + 1) % n];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}
/** Thin out traced stretches; marked corners always stay. */
export function tidy(pts) {
  const out = [], loc = makeLocal(pts[0].lat, pts[0].lon);
  let run = [];
  const flush = next => {
    if (!run.length) return;
    const chain = [...(out.length ? [out[out.length - 1]] : []), ...run, ...(next ? [next] : [])];
    const keep = new Set(simplifyDP(chain.map(p => loc.fwd(p.lon, p.lat)), 1.5).map(q => q.join()));
    out.push(...run.filter(p => keep.has(loc.fwd(p.lon, p.lat).join())));
    run = [];
  };
  for (const p of pts) if (p.k === 'line') run.push(p); else { flush(p); out.push(p); }
  flush(null);
  return out;
}

export async function startWalk() {
  if (live) return;
  if (isMeasuring()) toggleMeasure();
  clearShown();
  const old = await db.get('kv', DRAFT).catch(() => null), pts = old && Date.now() - old.t < 864e5 ? old.pts : [];
  const group = L.layerGroup().addTo(map);
  let tracing = false, cap = null, finished = false;
  window.__keepGps = true;
  const release = await keepAwake();
  const store = () => db.put('kv', { t: Date.now(), pts }, DRAFT).catch(() => {});

  const body = sheet.show(`<div class="sh-head"><h2>Walk the boundary<span class="sub" id="wkSub"></span></h2><button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="wk-gps"><span id="wkAcc" class="q-fair">Waiting for GPS…</span><b id="wkArea"></b></div>
    <button class="btn primary wk-main" data-a="mark">${icon('pin')}<span id="wkMark">Mark this corner</span></button>
    <div class="row" style="margin-top:8px"><button class="btn" data-a="undo">Undo</button><button class="btn" data-a="trace"><span id="wkTrace">Trace a curved side</span></button><button class="btn" data-a="done">${icon('check')} Finish</button></div>
    <p class="small muted" style="margin:8px 0 0" id="wkHint"></p>
    <button class="btn small ghost" data-a="new" style="margin-top:6px" hidden>Start over</button>`, 'half');
  banner('Walk round your land');
  const btn = a => $(`[data-a="${a}"]`, body);

  const draw = () => {
    group.clearLayers();
    const ll = pts.map(p => [p.lat, p.lon]);
    if (ll.length > 2) L.polygon(ll, { color: '#ffd400', weight: 1, dashArray: '4 5', fillOpacity: 0.15, interactive: false }).addTo(group);
    if (ll.length > 1) L.polyline(ll, { color: '#ffd400', weight: 4, interactive: false }).addTo(group);
    let n = 0;
    pts.forEach(p => { if (p.k !== 'line') L.marker([p.lat, p.lon], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="bs-pin">${++n}</div>` }) }).addTo(group); });
    const len = ll.slice(1).reduce((s, q, i) => s + haversine(ll[i], q), 0);
    $('#wkSub', body).textContent = !n && !pts.length ? 'Go to the first corner of your land' : `${n} corner${n === 1 ? '' : 's'} marked, ${fmtDist(len)} walked`;
    $('#wkArea', body).textContent = pts.length > 2 ? `about ${areaText(areaUnits(areaOf(pts)))}` : '';
    $('#wkHint', body).textContent = tracing ? 'Walk slowly along the side. Stop tracing when you reach the next straight side.'
      : pts.length < 3 ? 'Stand at a corner, hold the phone still and tap the button. Then walk to the next corner, always going the same way round.' : 'No need to come back to the first corner. Tap Finish after the last one.';
    $('#wkTrace', body).textContent = tracing ? 'Stop tracing' : 'Trace a curved side';
    btn('trace').classList.toggle('water', tracing);
    btn('new').hidden = !pts.length;
    btn('undo').disabled = !pts.length || !!cap; btn('done').disabled = pts.length < 3 || !!cap; btn('trace').disabled = !!cap; btn('mark').disabled = !!cap;
  };
  // Keep the walker in the part of the map above the sheet
  let seenAt = null;
  const follow = f => {
    const p = map.latLngToContainerPoint([f.lat, f.lon]), w = map.getSize().x, h = window.innerHeight - sheet.visible();
    if (p.x > 40 && p.x < w - 40 && p.y > 110 && p.y < h - 30) return;
    if (seenAt && haversine(seenAt, [f.lat, f.lon]) < 4) return; // standing still: leave the map where the user moved it
    seenAt = [f.lat, f.lon]; flyTo(seenAt, map.getZoom());
  };
  const gps = f => {
    if (!first) follow(f);
    const q = quality(f.acc), el = $('#wkAcc', body);
    el.textContent = `GPS ±${Math.round(f.acc)} m, ${q.label}`; el.className = q.cls;
    if (!tracing || f.acc > 15) return;
    const last = pts[pts.length - 1];
    if (!last || haversine([last.lat, last.lon], [f.lat, f.lon]) >= Math.max(4, f.acc * 0.6)) { pts.push({ lat: f.lat, lon: f.lon, acc: f.acc, k: 'line' }); store(); draw(); }
  };
  let first = true;
  const off = onFix(gps);
  const offFly = onFix(f => { if (first) { first = false; flyTo([f.lat, f.lon], 19); } });

  // Anything else shown in the sheet (a search result, the other mode) ends the walk; the corners are kept
  const mo = new MutationObserver(() => { if (!$('#wkSub', sheet.body)) stop(); });
  mo.observe(sheet.body, { childList: true });
  const bl = backLayer(() => { stop(true); home(); });
  function stop(fromBack) {
    if (!live) return;
    live = null; cap?.stop(false); off(); offFly(); mo.disconnect(); release(); window.__keepGps = false; banner(null); group.remove();
    if (!fromBack) bl.close();
    if (pts.length && !finished) toast('Your corners are kept. Open Walk my land to go on.', 4000);
  }
  live = { stop };

  btn('close').onclick = () => { stop(); home(); };
  btn('undo').onclick = () => { pts.pop(); store(); draw(); };
  btn('new').onclick = async () => { if (await confirmBox('Remove all the corners and start again?', { ok: 'Start over', danger: true })) { pts.length = 0; store(); draw(); } };
  btn('trace').onclick = () => { tracing = !tracing; draw(); };
  btn('mark').onclick = async () => {
    tracing = false;
    cap = captureAveraged({ seconds: CORNER_S, maxAcc: 25, warmup: 1, onUpdate: st => { $('#wkMark', body).textContent = `Stand still… ${Math.max(0, Math.ceil(CORNER_S - st.elapsed))} s`; } });
    draw();
    try {
      const r = await cap.done, last = pts[pts.length - 1];
      if (last && last.k !== 'line' && haversine([last.lat, last.lon], [r.lat, r.lon]) < 1.5) toast('This is the same corner. Walk to the next one first.', 3500);
      else { pts.push({ lat: r.lat, lon: r.lon, acc: +r.acc.toFixed(1), k: 'corner' }); vibrate([30, 40, 30]); store(); }
    } catch (e) { if (e.message !== 'cancelled') toast(e.message, 4500); }
    cap = null;
    if (live) { $('#wkMark', body).textContent = 'Mark this corner'; draw(); }
  };
  btn('done').onclick = () => {
    const clean = tidy(pts);
    if (clean.length < 3 || areaOf(clean) < 4) return toast('These corners are too close together to make an area', 4000);
    finished = true; stop(); // the corners stay in the draft until the land is saved or closed, so a stray tap loses nothing
    showWalked({ pts: clean });
  };
  draw();
  if (pts.length) { toast('Going on from where you stopped', 3500); fitBounds(L.latLngBounds(pts.map(p => [p.lat, p.lon])), 19); first = false; }
  const f = getLastFix(); if (f) gps(f);
  nextFix(20000).catch(e => { if (live) toast(e.message, 4500); });
}

function clearShown() { if (!shown) return; const s = shown; shown = null; s.grp.remove(); s.mo.disconnect(); s.bl.close(); }

const geometryOf = pts => ({ type: 'Polygon', coordinates: [[...pts, pts[0]].map(p => [+p.lon.toFixed(7), +p.lat.toFixed(7)])] });

const sidesOf = pts => pts.map((p, i) => { const q = pts[(i + 1) % pts.length]; return { p, q, d: haversine([p.lat, p.lon], [q.lat, q.lon]) }; });
/** The sides of a walked land as a table, with how far off its area may be. */
export function walkDetails(pts) {
  const sides = sidesOf(pts), m = areaUnits(areaOf(pts)), err = areaUnits(areaError(pts));
  return `<div class="section-title">Sides</div>
    <table class="dc-table"><tbody>${sides.map((s, i) => `<tr><td>Corner ${i + 1} to ${(i + 1) % pts.length + 1}</td><td>${s.d.toFixed(1)} m, ${Math.round(s.d / 0.3048)} ft</td></tr>`).join('')}<tr class="tot"><td>All round</td><td>${fmtDist(sides.reduce((a, s) => a + s.d, 0))}</td></tr></tbody></table>
    <p class="small muted">${n0(m.sqft)} sq.ft, ${m.haAre} Ha.Are. The area could be off by about ${err.cents < 10 ? err.cents.toFixed(1) : Math.round(err.cents)} cents either way.</p>`;
}

/** The measured land: `rec` = {pts} just walked, or a saved record ({id, name, walk: {pts}}). */
export function showWalked(rec) {
  clearShown();
  const pts = rec.pts || rec.walk.pts, geometry = geometryOf(pts), m = areaUnits(areaOf(pts)), err = areaUnits(areaError(pts)), saved = !!rec.id, name = rec.name || 'Walked land';
  const sides = sidesOf(pts);
  const grp = L.layerGroup().addTo(map);
  const poly = L.polygon(pts.map(p => [p.lat, p.lon]), { color: '#ffd400', weight: 4, fillOpacity: 0.18, interactive: false }).addTo(grp);
  sides.filter(s => s.d >= 5).forEach(s => L.tooltip({ permanent: true, direction: 'center', className: 'measure-label' }).setLatLng([(s.p.lat + s.q.lat) / 2, (s.p.lon + s.q.lon) / 2]).setContent(fmtDist(s.d)).addTo(grp));
  const body = sheet.show(`<div class="sh-head"><h2>${esc(name)}<span class="sub">Measured by walking, ${pts.length} corners</span></h2><button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="grid3" style="margin-top:8px" id="wkRes">
      <div class="stat"><b>${n2(m.cents)}</b><small>cents</small></div><div class="stat"><b>${n2(m.acres)}</b><small>acres</small></div><div class="stat"><b>${n0(m.m2)}</b><small>sq. m</small></div></div>
    <p class="pc-line">Could be off by about <b>${err.cents < 10 ? err.cents.toFixed(1) : Math.round(err.cents)} cents</b> either way, from the GPS accuracy at each corner.</p>
    ${crosses(pts) ? '<p class="note warn">Two sides cross each other, so the area is not right. Mark the corners in order, going one way round.</p>' : ''}
    <div id="wkSurvey"><p class="small muted">Looking up the survey record…</p></div>
    <div class="row" style="margin-top:10px"><button class="btn primary" data-a="save" ${saved ? 'hidden' : ''}>${icon('star')} Save</button><button class="btn" data-a="share">${icon('share')} Share</button><button class="btn" data-a="again">${icon('gps')} Walk again</button></div>
    <div class="row" style="margin-top:8px"><button class="btn water" data-a="best">${icon('site')} Analyse this land</button></div>
    ${walkDetails(pts)}
    <p class="note warn">Good for planning, fencing and drip pipes. Not a legal survey: for a sale, a loan or a boundary dispute, ask the taluk surveyor.</p>`, 'half');
  if (pts.length <= 12) pts.forEach((p, i) => L.marker([p.lat, p.lon], { interactive: false, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="bs-pin sm">${i + 1}</div>` }) }).addTo(grp));
  fitBounds(poly.getBounds(), 19);
  const mo = new MutationObserver(() => { if (!$('#wkRes', sheet.body)) clearShown(); });
  mo.observe(sheet.body, { childList: true });
  const bl = backLayer(() => { clearShown(); home(); });
  shown = { grp, mo, bl };

  const on = (a, fn) => { $(`[data-a="${a}"]`, body).onclick = fn; };
  on('close', async () => {
    if (!saved && !(await confirmBox('Close without saving this land?', { ok: 'Close', danger: true }))) return;
    if (!saved) dropDraft();
    clearShown(); home();
  });
  on('again', () => { if (!saved) dropDraft(); clearShown(); startWalk(); });
  on('best', () => { clearShown(); openField({ geometry, name, rec: saved ? rec : { name, walk: { pts }, props: {} } }); });
  on('share', () => shareOrDownload({ title: name, text: `${name}: ${n2(m.cents)} cents (${n2(m.acres)} acres, ${n0(m.m2)} sq.m), measured by walking with GPS\nSides: ${sides.map(s => `${s.d.toFixed(1)} m`).join(', ')}`, url: `https://www.google.com/maps?q=${pts[0].lat.toFixed(6)},${pts[0].lon.toFixed(6)}` }));
  on('save', () => {
    const pop = popover(`<h3>Save this land</h3><label class="field"><span>Name</span><input id="wName" value="Walked land ${new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}"></label>
      <div class="row"><button class="btn ghost" data-a="c">Cancel</button><button class="btn primary" data-a="s">Save</button></div>`);
    $('[data-a="c"]', pop.el).onclick = () => pop.close();
    $('[data-a="s"]', pop.el).onclick = async () => {
      const r = { id: uid(), name: $('#wName', pop.el).value.trim() || 'Walked land', props: {}, village: null, geometry, walk: { pts }, savedAt: Date.now() };
      await db.put('parcels', r); dropDraft(); pop.close(); toast('Saved to My places');
      setTimeout(() => openField({ geometry, name: r.name, rec: r }), 60);
    };
  });

  // The survey parcel at the middle of the land, to compare
  const [la, lo] = measurePolygon(geometry).center;
  Promise.all([parcelAt(la, lo), villageAt(la, lo).catch(() => null)]).then(([f, v]) => {
    const box = $('#wkSurvey', body); if (!box) return;
    if (!f) { box.innerHTML = '<p class="small muted">No survey record on the map here to compare with.</p>'; return; }
    const s = areaUnits(measurePolygon(f.geometry).area), d = m.cents - s.cents, near = Math.abs(d) <= Math.max(2 * err.cents, 0.05 * s.cents);
    box.innerHTML = `<div class="pt-f ${near ? 'ok' : 'info'}">Survey map: <b>S.F. ${esc(sfNo(f.properties))}</b>${v?.village ? `, ${esc(v.village)}` : ''}, ${areaText(s)}.<br>${near ? 'That agrees with your walk.' : `Your walk is ${areaText(areaUnits(Math.abs(d) * 40.468564224))} ${d > 0 ? 'more' : 'less'}. You may have walked more than one subdivision, or only part of one.`}</div>`;
  }).catch(() => { const box = $('#wkSurvey', body); if (box) box.innerHTML = '<p class="small muted">The survey record needs internet.</p>'; });
}
