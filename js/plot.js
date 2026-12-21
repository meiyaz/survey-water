// A land's own screen: everything about one plot, worked out as soon as it is selected. At once: survey number and
// size. Then: its chance of a good bore, the three best borewell points (marked on the map), how deep the water
// stands, what a bore here would cost and give, the rain it loses, the bores around it and the land record.
import { map, fitBounds } from './map.js';
import { analyse, reasons } from './bestspot.js';
import { LEVELS, levelOf } from './clues.js';
import { geoHtml, surveyPlan } from './geology.js';
import { rockAt } from './sources.js';
import { estimateAt, summaryHtml as levelsHtml, profileSvg, fmtDepth } from './groundwater.js';
import { openCompare } from './compare.js';
import { strikesOf, showYield } from './bore.js';
import { getWells, reload, nextCode, showWell, runSiteCheck, nearbyRecords, boreAnalysis, reportAt, compareSites, flowAt, pumpAt, pointFacts, STATUS } from './bore.js';
import { rainLost, openHarvest } from './harvest.js';
import { lphToInch } from './pumpcalc.js';
import { keyNumbers, gaveWater, advice, groundSvg, factHtml } from './report.js';
import { SAY, trust, openDetails, pdfFrom } from './fullreport.js';
import { costAt, getCostRates, openDrillCost } from './drillcost.js';
import { sheet, toast, esc, icon, shareOrDownload, playSeen, countUp, $, $$ } from './ui.js';
import { db, uid } from './db.js';
import { areaUnits, measurePolygon, fmtDist, n0, n2, haversine } from './geo.js';

const FT = 0.3048;
let drawn = null, scan = null, seq = 0;
export function clearPlot() { seq++; drawn?.remove(); drawn = null; endScan(); }
/** A line running round the land while its images are read. */
function startScan(geometry) {
  endScan();
  const renderer = L.svg();
  scan = L.layerGroup([L.geoJSON(geometry, { interactive: false, renderer, style: { className: 'scan-line', color: '#fff', weight: 4, fill: false } })]).addTo(map);
  scan.on('remove', () => renderer.remove());
}
function endScan() { scan?.remove(); scan = null; }

const sizeText = a => (a.acres >= 1 ? `${n2(a.acres)} acres` : `${n2(a.cents)} cents`);
const lakh = v => `₹${(v / 1e5).toFixed(1)} lakh`;
const mapsUrl = p => `https://www.google.com/maps?q=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;

/**
 * Show a land. `c`: {geometry, name, sub, acc note (`warn`), details (HTML of the land record), res (an earlier
 * result, shown again without working it out)}. `on`: {close, save, share, nav, bind(body)}.
 */
export function showPlot(c, on, state = 'half') {
  const my = ++seq, a = areaUnits(measurePolygon(c.geometry).area);
  const b = sheet.show(`<div class="sh-head"><h2>${esc(c.name)}<span class="sub">${esc(c.sub || '')}</span></h2><button class="sh-close" data-a="close" aria-label="Close">${icon('close')}</button></div>
    <div class="pl-size"><b>${sizeText(a)}</b><span>${a.acres >= 1 ? `${n2(a.cents)} cents` : `${n2(a.acres)} acres`}</span><span>${n0(a.m2)} sq. m</span></div>
    ${c.warn || ''}
    <div id="plMain"><div class="loading"><span class="spinner"></span> Reading 3 summers of satellite images, crack lines and ground height…</div></div>
    <div id="plMore"></div>
    <div class="row" style="margin-top:12px">${on.save ? `<button class="btn" data-a="save">${icon('star')} Save</button>` : ''}<button class="btn" data-a="share">${icon('share')} Share</button><button class="btn" data-a="nav">${icon('nav')} Navigate</button></div>
    ${c.details || ''}`, state);
  b.querySelector('[data-a="close"]').onclick = on.close;
  if (on.save) b.querySelector('[data-a="save"]').onclick = on.save;
  b.querySelector('[data-a="nav"]').onclick = on.nav;
  b.querySelector('[data-a="share"]').onclick = () => shareReport(c, a, on.share);
  on.bind?.(b);
  const alive = () => my === seq && $('#plMain', b);
  if (c.res) { fill(c, b, alive); return; }
  drawn?.remove(); drawn = null;
  const go = async () => {
    startScan(c.geometry);
    try { c.res = { a: await analyse(c.geometry) }; } catch (err) {
      if (!alive()) return;
      endScan();
      $('#plMain', b).innerHTML = `<p class="note warn">Could not analyse this land: ${esc(navigator.onLine ? err.message : 'this needs internet the first time for an area')}.</p><button class="btn primary" style="width:100%" data-a="again">Try again</button>`;
      $('[data-a="again"]', b).onclick = () => { $('#plMain', b).innerHTML = '<div class="loading"><span class="spinner"></span> Trying again…</div>'; go(); };
      return;
    }
    if (alive()) fill(c, b, alive);
  };
  go();
}

/* ---------- On the map ---------- */
function draw(c, b) {
  const { a } = c.res;
  drawn?.remove(); endScan();
  drawn = L.layerGroup().addTo(map);
  const renderer = L.canvas({ padding: 0.3 }), h = a.step / 2;
  for (const p of a.P) {
    if (p.score == null) continue;
    const [w, s] = a.loc.inv(p.x - h, p.y - h), [e, n] = a.loc.inv(p.x + h, p.y + h);
    L.rectangle([[s, w], [n, e]], { renderer, stroke: false, fillColor: levelOf(p.score).color, fillOpacity: 0.6, interactive: false }).addTo(drawn);
  }
  a.spots.forEach((p, i) => L.marker([p.lat, p.lon], { zIndexOffset: 900 - i, icon: L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="bs-pin drop" style="animation-delay:${i * 130}ms">${i + 1}</div>` }) })
    .on('click', e => { L.DomEvent.stopPropagation(e); const el = $(`[data-spot="${i}"]`, sheet.body); if (el) { if (sheet.state === 'peek') sheet.set('half'); el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } }).addTo(drawn));
  fitBounds(L.geoJSON(c.geometry).getBounds(), 18);
  void b;
}

/* ---------- Sheet ---------- */
const meter = s => `<div class="pl-meter">${LEVELS.map((l, i) => `<i style="background:${l.color};flex:${Math.min(100, l.upTo) - (i ? LEVELS[i - 1].upTo : 0)}"></i>`).join('')}<u style="left:${Math.min(98, Math.max(2, s))}%"></u></div><div class="pl-ends"><span class="s">Weak</span><span class="s">Usual</span><span class="s">Best</span></div>`;

/** The answer in one card: how many drilled bores near gave water, this land on the map, and the numbers to drill by. */
function outlook(c, b, alive, lv) {
  const { a } = c.res, best = a.best, box = $('#plOut', b), d = { lat: best.lat, lon: best.lon, title: c.name, a, village: c.village };
  const show = (rep, own, cost) => {
    const g = gaveWater(rep), few = g?.n < 10, big = !g ? best.score : few ? g.k : g.pct, // a share of a few bores is no percentage
       tone = !g ? (lv >= 3 ? 'good' : lv === 2 ? 'mid' : 'low') : g.pct < 50 ? 'low' : g.pct < 75 ? 'mid' : g.km <= 5 ? 'good' : 'area';
    box.innerHTML = `<div class="ol-top"><span class="s">Groundwater outlook</span><span class="s">${rep ? `Confidence: ${trust(rep, own).level}` : ''}</span></div>
      <div class="ol-main"><div class="ol-n"><span translate="no">${big}</span><small>${!g ? '/100' : few ? `/${g.n}` : '%'}</small></div><div><div class="ol-pill ${tone}">${g ? 'of bores near gave water' : SAY[lv]}</div>${g ? `<div class="ol-sub"><span class="s">${few ? '' : `${g.k} of ${g.n} `}within ${g.km} km</span>. <span class="s">The area’s record, not this land’s own chance.</span></div>` : ''}</div></div>
      ${meter(best.score)}<p class="ol-sub"><b>Map score ${best.score}/100</b> · <span class="s">${SAY[lv]}</span>${a.betterThan != null ? ` · <span class="s">${a.betterThan >= 50 ? `better than ${a.betterThan}%` : `lower than ${Math.min(99, 100 - a.betterThan)}%`} of land within 1 km</span>` : ''}</p>
      <div class="facts4">${rep === undefined ? '<p class="small muted">Reading drilled bores nearby…</p>' : keyNumbers(rep, cost).map(factHtml).join('')}</div>
      ${rep === undefined ? '' : `<p class="ol-do">${advice(rep, a.spots.length > 1 ? 'point 1' : 'the marked point').map(t => `<span class="s">${t}</span>`).join(' ')}</p>`}
      <div class="row ol-b"><button class="btn primary" data-a="full">${icon('doc')} View full report</button><button class="btn sq" data-a="share2" aria-label="Share">${icon('share')}</button></div>
      <button class="btn soft" data-a="pdf">${icon('download')} Download PDF report</button>`;
    countUp($('.ol-n span', box), big);
    if (rep !== undefined) box.classList.add('seen');
    $('[data-a="full"]', box).onclick = () => openDetails(d);
    $('[data-a="pdf"]', box).onclick = e => pdfFrom(e.currentTarget, d);
    $('[data-a="share2"]', box).onclick = () => $('[data-a="share"]', b).click();
  };
  show(undefined);
  const r = c.res; r.facts ??= pointFacts(best.lat, best.lon).catch(() => ({ rep: null, own: [] }));
  Promise.all([r.facts, getCostRates()]).then(([{ rep, own }, rates]) => {
    if (!alive()) return;
    const pr = rep?.drill ? costAt(Math.round(rep.drill / FT / 10) * 10, rates, { casingFt: rep.casing ? rep.casing / FT : undefined }).total : null;
    show(rep, own, pr);
    if (rep && (rep.drill || rep.sources.length)) $('#plGround', b).innerHTML = `<div class="section-title">Below this land</div><div class="gw-profile">${groundSvg(rep)}</div>`;
    playSeen($('#plGround', b));
  });
}

/** Your drilled bores in or within 300 m of the land: the only data that tells points this close apart. */
const mineNear = a => getWells().filter(w => w.depthFt && !['candidate', 'recharge', 'drilling'].includes(w.status) && haversine([a.best.lat, a.best.lon], [w.lat, w.lon]) <= 300);
function mineHtml(a) {
  const m = mineNear(a);
  if (!m.length) return '<p class="pc-line small">No bore of yours recorded here. Add your bores with the depths where water came in: they tell more than any map.</p>';
  const main = w => { const s = strikesOf(w); return s.length ? s.map(x => `${Math.round(x.ft)}`).join(', ') + ' ft' : 'water depth not added'; };
  return `<div class="section-title">Your bores here</div><ul class="list" id="plMine">${m.map(w => `<li data-id="${esc(w.id)}"><span class="swatch" style="background:${(STATUS[w.status] || STATUS.working).color}"></span><div class="grow"><div class="t">${esc(w.code)} · ${Math.round(w.depthFt)} ft</div><div class="s">Water at ${main(w)} · ${showYield(w)}</div></div></li>`).join('')}</ul>
    ${m.length >= 2 ? `<button class="btn primary" style="width:100%" data-a="cmp">${icon('chart')} Compare: which way the crack runs</button>` : ''}`;
}

function fill(c, b, alive) {
  const { a } = c.res, lv = LEVELS.indexOf(a.level), best = a.best, flat = a.spread < 6;
  draw(c, b);
  $('#plMain', b).innerHTML = a.wetField ? '<p class="note warn">This land is under water in the satellite images, so there are no borewell points to suggest.</p>' : `
    <div class="card ol" id="plOut"></div><div id="plGround"></div>
    ${a.missing.length ? `<p class="small muted">Missing now: ${a.missing.join(', ')}. Open again later.</p>` : ''}
    ${mineHtml(a)}
    <div class="section-title">Best points by map</div>
    ${flat ? '<p class="pc-line"><b>Nearly equal.</b> Maps cannot tell points this close apart: go by your bores and a survey.</p>' : ''}
    ${a.spots.map((p, i) => `<div class="pl-spot" data-spot="${i}"><span class="bs-n">${i + 1}</span><div class="grow"><b>${p.score ?? '–'} out of 100</b>
      <ul class="bs-r">${reasons(p, a).slice(0, 4).map(([s, t]) => `<li><b class="${s === '+' ? 'g' : s === '–' ? 'r' : ''}">${s}</b><span>${esc(t)}</span></li>`).join('')}</ul>
      <div class="row"><button class="btn small" data-walk="${i}">${icon('nav')} Save and walk there</button><button class="btn small" data-check="${i}">${icon('site')} Full check</button></div></div></div>`).join('')}
    ${a.spots.length >= 2 ? `<button class="btn" style="width:100%" data-a="cmpspots">${icon('chart')} Compare the ${a.spots.length} points</button>` : ''}`;
  if (!a.wetField) outlook(c, b, alive, lv);
  const rec = async i => {
    const p = a.spots[i], r = { id: uid(), code: nextCode('SITE'), name: `${c.name}, point ${i + 1}`, owner: 'mine', status: 'candidate', lat: p.lat, lon: p.lon, acc: null, method: 'map',
      notes: `Borewell point ${i + 1} of ${a.spots.length}, ${p.score} out of 100:\n${reasons(p, a).map(([s, t]) => `${s} ${t}`).join('\n')}`, createdAt: Date.now(), updatedAt: Date.now() };
    await db.put('wells', r); await reload();
    return r;
  };
  $('[data-a="cmp"]', b)?.addEventListener('click', () => openCompare(mineNear(a), { back: c.again }));
  $('[data-a="cmpspots"]', b)?.addEventListener('click', () => compareSites(a.spots.map((p, i) => ({ lat: p.lat, lon: p.lon, label: `Point ${i + 1}`, id: null })), `Compare points · ${c.name}`));
  $$('[data-id]', $('#plMine', b) || document.createElement('div')).forEach(li => { li.onclick = () => showWell(li.dataset.id, { fly: true }); });
  $$('[data-walk]', b).forEach(x => { x.onclick = async () => { const r = await rec(+x.dataset.walk); toast(`${r.code} saved. Tap Find it to walk there`, 4500); showWell(r.id, { fly: true }); }; });
  $$('[data-check]', b).forEach(x => { x.onclick = () => { const p = a.spots[+x.dataset.check]; runSiteCheck(p.lat, p.lon, { pos: { lat: p.lat, lon: p.lon, acc: null, method: 'map' }, onBack: c.again }); }; });
  more(c, b, alive);
}

/** The slower parts, each in its own place so one slow server does not hold up the rest. */
async function more(c, b, alive) {
  const { a } = c.res, at = a.best, box = $('#plMore', b);
  box.innerHTML = `<div class="section-title">What a geologist would look at</div><div id="plGeo"><p class="small muted">Reading the rock…</p></div>
    <div class="section-title">How deep the water is</div><div id="plDeep"><p class="small muted">Reading government wells nearby…</p></div>
    <div class="section-title">A bore here: depth, cost and water</div><div id="plBore"><p class="small muted">Working it out…</p></div>
    <div class="section-title">Rain water this land loses</div><div id="plRain"><p class="small muted">Reading 10 years of rain…</p></div>
    <div class="section-title">Borewells around</div><div id="plNear"></div>`;
  const put = (id, html) => { const el = alive() && $(id, b); if (el) el.innerHTML = html; return el; };
  const r = c.res;

  r.gw ??= estimateAt(at.lat, at.lon).catch(() => null);
  r.recs ??= nearbyRecords(at.lat, at.lon);
  r.rock ??= rockAt(at.lat, at.lon).catch(() => null); // the world geology map, where no government well says
  Promise.all([r.gw, r.rock]).then(([gw, rk]) => {
    const g = gw?.rock || !rk ? gw : { ...gw, rockMap: `${rk.name}; ${rk.lith}` };
    const show = i => { const el = put('#plGeo', geoHtml(a.spots, i, g, esc)); if (el) $$('[data-geo]', el).forEach(x => { x.onclick = () => show(+x.dataset.geo); }); };
    show(0);
  });
  Promise.all([r.gw, r.recs, r.facts]).then(([gw, recs, f]) => {
    const pic = !(f?.rep && (f.rep.drill || f.rep.sources.length)); // one drawing of the ground is enough
    const el = put('#plDeep', gw ? `${levelsHtml(gw)}
      ${pic ? `<div class="gw-profile">${profileSvg(gw, recs)}</div>` : ''}<div class="row"><button class="btn water" data-a="report">${icon('doc')} Bore guide</button><button class="btn" data-a="flow">${icon('nav')} Water flow map</button></div>`
      : `<p class="hint">No government water-level well with recent readings within 15 km.</p><button class="btn" style="width:100%" data-a="flow">${icon('nav')} Water flow map</button>`);
    if (!el) return;
    $('[data-a="report"]', el)?.addEventListener('click', () => reportAt(at.lat, at.lon, `Bore guide · ${c.name}`));
    $('[data-a="flow"]', el).onclick = () => flowAt(at.lat, at.lon, c.name, c.again);
    const near = recs.filter(x => x.dist <= 5000).slice(0, 5), mine = getWells();
    const n = put('#plNear', near.length ? `<ul class="list">${near.map(x => `<li data-id="${esc(x.id)}"><span class="swatch" style="background:${x.color}"></span><div class="grow"><div class="t">${esc(x.code)}${x.name ? ` · ${esc(x.name)}` : ''}</div><div class="s">${(STATUS[mine.find(w => w.id === x.id)?.status] || STATUS.working).label} · ${fmtDepth(x.depth)} deep</div></div><div class="r">${fmtDist(x.dist)}</div></li>`).join('')}</ul>`
      : '<p class="pc-line">None recorded within 5 km.</p>');
    $$('[data-id]', n || document.createElement('div')).forEach(li => { li.onclick = () => showWell(li.dataset.id, { fly: true }); });
  });

  r.bore ??= Promise.all([boreAnalysis({ lat: at.lat, lon: at.lon, w: null }), getCostRates(), r.facts]).catch(() => null);
  r.bore.then(v => {
    if (!v) return put('#plBore', '<p class="hint">Not available just now.</p>');
    const [d, rates, f] = v, p = d.p, cost = costAt(p.depthFt, rates, { hp: p.hp, casingFt: f?.rep?.casing ? f.rep.casing / FT : undefined }), el = put('#plBore', `<div class="grid3"><div class="stat"><b>${fmtDepth(p.depthFt * FT)}</b><small>depth</small></div><div class="stat"><b>${lakh(cost.total)}</b><small>with ${p.hp} HP motor</small></div><div class="stat"><b>${n0(d.sim.water / 1000)}k L</b><small>water a day, at ${(Math.round(lphToInch(p.yieldLph) * 2) / 2) || '½'} inch flow</small></div></div>
      <p class="small muted">${esc(d.d.note || '')} Drilling ${lakh(cost.dig)}, motor and pipe ${lakh(cost.pump)}, at rough rates you can change.</p>
      <div class="row"><button class="btn" data-a="pump">${icon('chart')} Pump analysis</button><button class="btn" data-a="cost">${icon('edit')} Cost and rates</button></div>`);
    if (!el) return;
    $('[data-a="pump"]', el).onclick = () => pumpAt(at.lat, at.lon);
    $('[data-a="cost"]', el).onclick = () => openDrillCost({ depthFt: p.depthFt, hp: p.hp });
  });

  r.rain ??= rainLost(c.geometry).catch(() => null);
  r.rain.then(x => {
    const el = put('#plRain', x ? `<p class="pc-line">About <b>${x.text}</b> runs off in a usual year. ${x.slow ? 'A farm pond suits this soil best.' : 'A recharge pit beside the bore suits this soil best.'}</p><button class="btn" style="width:100%" data-a="rain">${icon('rain')} Pit and pond sizes</button>` : '<p class="hint">Not available just now.</p>');
    const btn = el && $('[data-a="rain"]', el); if (btn) btn.onclick = () => openHarvest(c.geometry, c.name);
  });
}

/** One message to send to a driller or surveyor: the land, its score and the three points with map links. */
async function shareReport(c, a, plain) {
  const r = c.res?.a;
  if (!r || r.wetField) return shareOrDownload(plain());
  const gw = await c.res.gw, t = plain(), lay = gw?.deep || gw;
  shareOrDownload({ title: t.title, text: `${t.text}\n\nBorewell points (score out of 100, from satellite, crack-line, landform and ground-height maps):\n${r.spots.map((p, i) => `${i + 1}. ${p.score} – ${mapsUrl(p)}`).join('\n')}${lay ? `\n\nWater stands at about ${fmtDepth(lay.high)} after rains and ${fmtDepth(lay.low)} in summer (govt wells nearby).` : ''}\n\n${surveyPlan(a.best).split('<b>').join('').split('</b>').join('')}` });
}
