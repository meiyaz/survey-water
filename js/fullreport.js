// Everything the app knows about one land, point or bore, put together once and shown two ways: the full report
// on screen and the PDF to download. Both are made from the same sections, so they cannot disagree.
// What could not be had is said, never guessed. The PDF is drawn on the phone (pdf.js); nothing is sent anywhere.
import { panel, popover, toast, esc, icon, ICONS, saveFile, shareOrDownload, playSeen, rise, $, $$ } from './ui.js';
import { analyse, fieldHere, savedHere, reasons } from './bestspot.js';
import { LEVELS, levelOf, clueTile, tileOf, clueReasons, within } from './clues.js';
import { geoChecks, runs } from './geology.js';
import { rockAt, villageAt, inTN } from './sources.js';
import { estimateAt, monthlyTypical, monthName, isHardRock } from './groundwater.js';
import { pointFacts, boreAnalysis, getWells, STATUS } from './bore.js';
import { keyNumbers, gaveWater, advice, groundSvg, factHtml, saltName, inches, lphTxt, span, ft } from './report.js';
import { crackDepths } from './cracks.js';
import { rainLost } from './harvest.js';
import { costAt, getCostRates } from './drillcost.js';
import { cropRows, rank, ac } from './cropplan.js';
import { analyse as flowMap, rowText } from './flowmap.js';
import { areaUnits, measurePolygon, polygonsOf, makeLocal, haversine, bearing, fmtDist, fmtLatLon, n0, n2 } from './geo.js';
import { translate } from './i18n.js';
import { Pdf, loadImage, PW, PH, INK, MUTED, LINE, TILE, BLUE, WATER, DRILL } from './pdf.js';
import { qr } from './qr.js';

const SOFT = /alluv|sand|gravel|clay|pebble/i, FT = 0.3048, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const SAY = ['Weak chance of a good bore', 'Lower chance than usual', 'About the usual chance', 'Better chance than usual', 'Among the best chances'];
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'], dir = d => DIRS[Math.round((((d % 360) + 360) % 360) / 45) % 8];
const mapsUrl = (la, lo) => `https://www.google.com/maps/search/?api=1&query=${la.toFixed(6)},${lo.toFixed(6)}`;
const soft = (p, ms = 15000) => within(ms, Promise.resolve(p)).catch(() => null);
const lakh = v => `₹${(v / 1e5).toFixed(1)} lakh`, inr = v => `₹${n0(Math.round(v / 100) * 100)}`;
const cap = s => s && s[0].toUpperCase() + s.slice(1);
const today = () => new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const tens = d => `${Math.max(10, Math.round(d / 10) * 10)} m`;

/** How far to trust the depths, by how close the drilled bores are: {level, mine}. */
export function trust(rep, own = []) {
  const mine = own.filter(x => x.dist <= 300 && x.strikes?.length).length, near = rep?.used.nearest;
  return { mine, level: mine ? 'High' : near != null && near <= 6 && rep.used.strikes >= 3 ? 'Medium' : 'Low' };
}

/* ---------- Putting it together ---------- */
/**
 * `d`: {lat, lon, title, geometry (the land), a (its analysis, when done), village, firstId (a bore of yours)}.
 * With a land the report is about its best point; otherwise about the point given.
 */
export async function gather(d) {
  let { a, geometry } = d; const land = !!(a || geometry);
  if (land && !a) a = await analyse(geometry);
  if (a) geometry = a.geometry;
  if (!geometry) { const f = await soft(savedHere({ lat: d.lat, lon: d.lon })) || await soft(fieldHere({ lat: d.lat, lon: d.lon })); if (f && !/around this spot/.test(f.name)) geometry = f.geometry; }
  const lat = land ? a.best.lat : d.lat, lon = land ? a.best.lon : d.lon, w = d.firstId ? getWells().find(x => x.id === d.firstId) : null, drilled = !!w && !['candidate', 'drilling', 'recharge'].includes(w.status);
  const at = { lat, lon, w: drilled && w.depthFt ? w : null, label: d.title, how: 'map' };
  const [facts, gw, t, bore, rates, crops, flow, rain, village, rk] = await Promise.all([
    pointFacts(lat, lon, d.firstId).catch(() => ({ rep: null, own: [], crack: null })), soft(estimateAt(lat, lon)), soft(clueTile(...tileOf(lat, lon)), 45000), soft(boreAnalysis(at), 30000), getCostRates(),
    soft(cropRows(at), 30000), soft(flowMap(lat, lon, d.title), 30000), geometry ? soft(rainLost(geometry, 4000), 20000) : null, d.village || (inTN(lat, lon) ? soft(villageAt(lat, lon), 6000) : null), soft(rockAt(lat, lon)),
  ]);
  const p = land ? a.best : t ? { ...t.at(lat, lon), lat, lon } : { lat, lon }, { rep, own } = facts, m = geometry ? measurePolygon(geometry) : null;
  const cracks = SOFT.test(rep?.rock || '') ? null : await soft(crackDepths(lat, lon, own, rep?.here?.depth ? Math.round(rep.here.depth / FT) : null));
  // With no drilled bore near, no depth is known: then nothing that rests on a depth is shown
  const known = !!(rep?.here?.depth || rep?.drill || rep?.sources.length), depthFt = !known ? null : Math.round((rep?.here?.depth ? rep.here.depth / FT : rep?.drill ? rep.drill / FT : bore?.p.depthFt || 600) / 10) * 10;
  return {
    ...d, facts, lat, lon, land, a, geometry, m, p, w, drilled, rep, own, t, bore: known || drilled ? bore : null, depthFt, flow, rain, village, cracks,
    gw: gw?.rock || !rk ? gw : { ...gw, rockMap: `${rk.name}; ${rk.lith}` }, crops: (known || drilled) && crops?.rows.length ? crops : null, conf: trust(rep, own),
    cost: drilled || !known ? null : costAt(depthFt, rates, { hp: bore?.p.hp, casingFt: rep?.casing ? rep.casing / FT : undefined }),
    label: land && a.spots.length > 1 ? 'point 1' : 'the marked point', lines: (land ? a.lines : t?.lines) || [], date: today(), no: `LW-${new Date().toISOString().slice(2, 16).replace(/\D/g, '')}`,
  };
}

/** Which sources answered: [ok, name, detail]. */
function sources(x) {
  const { rep, gw, p, t, a, own, rain, conf } = x, u = rep?.used, years = (a?.years || t?.years || []).join(', ');
  return [
    u?.n ? [1, 'Government test bores', `${u.n} bores, nearest ${fmtDist(u.nearest * 1000)}`] : [0, 'Government test bores', 'none within 40 km'],
    gw?.picks ? [1, 'Government water-level wells', `${gw.picks.length + (gw.deep?.picks.length || 0)} wells, to ${monthName(gw.lastM)}`] : [0, 'Government water-level wells', 'none within 15 km'],
    u?.salt ? [1, 'Water-quality samples', `${u.salt} samples near`] : [0, 'Water-quality samples', 'none near'],
    own.length ? [1, 'Your own bores', `${own.length} near, ${conf.mine} with water depths within 300 m`] : [0, 'Your own bores', 'none recorded near'],
    p.green != null ? [1, 'Satellite images, summer', years] : [0, 'Satellite images, summer', 'no answer now'],
    p.crack !== undefined ? [1, 'Crack-line map', 'ISRO, 1:50,000'] : [0, 'Crack-line map', 'no answer now'],
    p.form !== undefined ? [1, 'Landform map', '1:50,000'] : [0, 'Landform map', 'no answer now'],
    p.h != null ? [1, 'Ground height', 'SRTM, 30 m'] : [0, 'Ground height', 'no answer now'],
    rain?.rain ? [1, 'Rain records', 'last 11 years'] : [0, 'Rain records', 'no answer now'],
    [0, 'Survey on the ground', 'not done: maps cannot replace it'],
  ];
}

/** The details: [{icon, tint, title, rows: [[name, value, small print, share]], src}]. Rows with nothing to say are left out; a `share` (0–1) is drawn as a bar. */
export function sections(x) {
  const { rep, gw, p, a, m, bore, cost, crops, rain, w, conf } = x, out = [], g = gaveWater(rep), h = rep?.here, c = p.crack, score = p.score;
  const add = (ic, tint, title, rows, src = '') => { rows = rows.filter(r => r && r[1] != null && r[1] !== ''); if (rows.length) out.push({ icon: ic, tint, title, rows, src }); };
  const both = v => (v == null ? null : `${ft(v)} (${Math.round(v)} m)`), miss = v => (v == null ? 'no answer: middle value used' : '');
  add('drop', 'blue', 'Result', [
    g && ['Bores near that gave water', g.n < 10 ? `${g.k} of ${g.n}` : `${g.pct}%`, `${g.n < 10 ? '' : `${g.k} of ${g.n} `}within ${g.km} km`],
    score != null && ['Score on the map', `${score} of 100`, SAY[LEVELS.indexOf(levelOf(score))]],
    a?.betterThan != null && (a.betterThan >= 50 ? ['Better than', `${a.betterThan}% of land`, 'within 1 km'] : ['Lower than', `${Math.min(99, 100 - a.betterThan)}% of land`, 'within 1 km']),
    ['Confidence in the depths', conf.level, conf.level === 'High' ? 'your own bores are close by' : conf.level === 'Medium' ? 'test bores are a few km away' : 'no drilled bore is close'],
    !x.drilled && ['Advice', 'Survey the ground before drilling'],
  ]);
  add('well', 'earth', 'Depth and yield', [
    h?.z.length && ['Water in your bore', `${h.z.map(v => Math.round(v / FT)).join(', ')} ft`, 'your record'],
    h?.depth && ['Drilled to', both(h.depth), 'your record'],
    ...(rep?.sources || []).map((s, i) => [`Water ${i + 1}`, `${Math.round(s.lo / FT)}–${ft(s.hi)}`, s.own.length ? 'your bores struck it too' : s.of ? `struck in ${s.seen} of ${s.of} bores near` : '']),
    rep?.drill && [h?.depth ? 'Bores near suggest' : 'Drill to', both(rep.drill)],
    rep?.casing && ['Casing', both(rep.casing), `rock from ${ft(rep.hard)}`],
    rep?.lph && ['Likely yield', `${span(inches, rep.lph.lo, rep.lph.hi)} inch`, `${span(lphTxt, rep.lph.lo, rep.lph.hi)} L/h, ${rep.lph.n} bores`],
    rep?.dry && ['Dry or nearly dry', `${rep.dry.k} of ${rep.dry.n} bores`],
    x.facts.crack && ['Your shared crack', both(x.facts.crack.d)],
  ], 'Government test bores and your records');
  if (x.cracks) add('layers', 'blue', 'Cracks by depth', [
    ...x.cracks.bands.map(b => [`${b.lo}–${b.hi} ft`, `${Math.round(b.p * 100)}%`, `${b.k} of ${b.n} bores met water`, b.p]),
    ...x.cracks.deeper.slice(0, 1).map(q => [`Below ${q.ft} ft`, `${q.k} of ${q.n}`, 'deeper bores found water', q.k / q.n]),
  ], `Bores within ${x.cracks.km} km with water depths on record, mixed with the usual share in Indian hard rock`);
  const lay = gw?.picks ? gw.deep || gw : null;
  add('chart', 'blue', 'Water level', lay || h?.swl ? [
    h?.swl && ['In your bore', both(h.swl), 'your record'], ...(lay ? [
    ['After rains', both(lay.high), 'highest in a usual year'], ['Summer', both(lay.low), 'lowest in a usual year'], ['Driest', both(Math.max(lay.deep5, lay.low)), 'lowest in 5 years'],
    gw.layered && ['Open wells', `${Math.round(gw.high / FT)}–${ft(gw.low)}`, 'after rains to summer'],
    gw.trend != null && ['Year on year', Math.abs(gw.trend) < 0.15 ? 'Steady' : `${gw.trend > 0 ? 'Falling' : 'Rising'} ${Math.abs(gw.trend / FT).toFixed(1)} ft a year`],
    ] : []),
  ] : [], lay ? `Government wells, nearest ${fmtDist(gw.nearest)}, to ${monthName(gw.lastM)}` : '');
  add('drop', 'green', 'Salt and drinking', rep ? [
    rep.salt && ['Salt', rep.split ? 'Sweet or salty' : saltName(rep.ec)[1], rep.split ? 'your bores near differ' : `EC ${Math.round(rep.ec)} µS/cm`],
    rep.fl != null && ['Fluoride', `${rep.fl.toFixed(1)} mg/L`, 'limit 1.5'], rep.no3 != null && ['Nitrate', `${Math.round(rep.no3)} mg/L`, 'limit 45'],
    rep.drink && ['Fit to drink', rep.drink],
  ] : [], 'Government water-quality samples nearby');
  const mid = m && haversine(m.center, [x.lat, x.lon]);
  add('target', 'orange', x.drilled ? 'Bore' : 'Drill point', [
    ['Coordinates', fmtLatLon(x.lat, x.lon)],
    mid > 3 && ['From the middle of the land', `${Math.round(mid)} m ${dir(bearing(m.center, [x.lat, x.lon]))}`],
    p.edge > 0 && ['From the boundary', `${Math.round(p.edge)} m`],
    c !== undefined && ['Nearest crack line', c && c.d < 2000 ? tens(c.d) : 'None mapped near', c && c.d < 2000 ? `runs ${runs(c.dir)}` : ''],
    p.cross?.d < 1000 && ['Crack crossing', tens(p.cross.d)],
    p.dyke?.d < 500 && ['Dyke', tens(p.dyke.d), 'a wall of hard rock'],
    p.bore && ['Nearest bore of yours', fmtDist(p.bore.d), p.bore.w.code],
  ], 'ISRO crack map, good to about 50 m');
  const rock = rep?.rock || gw?.rock || gw?.rockMap;
  add('layers', 'earth', 'Geology', [
    rock && ['Rock', cap(rock.split(';')[0]), rep?.rock ? 'nearest test bores' : gw?.rock ? 'government wells near' : 'world geology map, coarse'],
    rep?.hard != null && ['Hard rock from', both(rep.hard)],
    p.form?.chain && ['Landform', cap(p.form.chain.split(' › ').pop())], rain?.soil && ['Soil', cap(rain.soil.split(/ on | of |;/)[0])],
    rock && ['Where water sits', /alluv|sand/i.test(rock) ? 'Between sand grains' : isHardRock(rock) || /charnock|gneiss|granit|schist|basalt/i.test(rock) ? 'In cracks and the soft top layer' : ''],
  ]);
  add('site', 'green', 'Land', [
    m && ['Size', `${n2(areaUnits(m.area).acres)} acres`, `${n2(areaUnits(m.area).cents)} cents`],
    p.h != null && ['Ground height', `${Math.round(p.h)} m`, 'above sea level'],
    p.slope != null && ['Slope', `${p.slope.toFixed(1)}°`],
    p.low != null && ['Against land around', Math.abs(p.low) < 0.5 ? 'Level' : `${Math.abs(p.low).toFixed(1)} m ${p.low > 0 ? 'lower' : 'higher'}`],
    p.ha != null && ['Land draining to it', `${n0(p.ha * 2.471)} acre${Math.round(p.ha * 2.471) === 1 ? '' : 's'}`],
    p.stream != null && p.stream < 2000 && ['Nearest stream on the surface', fmtDist(p.stream)], p.tank != null && p.tank < 5000 && ['Nearest tank or lake', fmtDist(p.tank)],
  ], 'SRTM ground height');
  add('leaf', 'green', 'Summer green', p.green != null ? [
    ['How green it stays', p.green >= 0.42 ? 'Green' : p.green >= 0.28 ? 'Partly green' : 'Dry', `NDVI ${p.green.toFixed(2)}`],
    a?.greenerThan != null && ['Greener than', `${a.greenerThan}% of land`, 'within 1 km'],
    ['Summers used', (a?.years || x.t?.years || []).join(', ')],
  ] : [], 'Sentinel-2, March to May');
  add('rain', 'blue', 'Rain', rain ? [
    ['Usual year', `${n0(rain.mm)} mm`], rain.rain && ['Last 12 months', `${n0(rain.rain.last)} mm`, `${Math.round((100 * rain.rain.last) / rain.rain.usual)}% of usual`],
    ['Runs off this land', rain.text, rain.soil ? 'a usual year' : 'a usual year, loamy soil assumed'], ['Best way to save it', rain.slow ? 'Farm pond' : 'Recharge pit beside the bore'],
  ] : [], rain?.rain ? 'Open-Meteo, last 11 years' : 'Usual figures for inland South India');
  const wd = bore && Math.round(bore.sim.water / 1000);
  add('bolt', 'grey', 'Motor and water', bore ? [
    ['Motor', `${bore.p.hp} HP`, w?.motorHp ? 'your record' : 'usual for this depth'],
    ['Water a day', bore.none ? 'None: water is below the pump' : wd ? `${n0(wd * 1000)} L` : 'Under 1,000 L', `${bore.p.powerHrs} h of power, summer level`],
  ] : [], 'Pump analysis');
  add('chart', 'orange', 'Cost', cost ? [
    ['Total', lakh(cost.total)], ...[['Drilling', cost.drill, `${x.depthFt} ft`], ['Casing and rig charges', cost.casing + cost.other], ['Motor and pump', cost.motor + cost.otherPump, `${cost.hp} HP`], ['Pipe and cable', cost.pipe]].map(([k, v, n]) => [k, inr(v), n, v / cost.total]),
  ] : [], 'Rates in Drilling cost, which you can change');
  add('leaf', 'green', 'Crops it can water', crops ? crops.rows.filter(r => rank(r) < 2 && r.best.acres).slice(0, 6).map((r, _, l) => [r.c[0], ac(r.best.acres), r.c[1] ? `sow in ${MON[crops.ms[r.best.s].m]}` : 'all year', r.best.acres / Math.max(...l.map(q => q.best.acres))]) : [], 'Crop planner: each crop grown alone, by drip, paddy flooded');
  const pt = p.parts;
  add('list', 'blue', 'How the map score was made', pt ? [
    ['Green in summer', `${Math.round(pt.green)} of 40`, miss(p.green), pt.green / 40], ['Crack lines', `${Math.round(pt.crack)} of 18`, p.crack === undefined ? miss() : '', pt.crack / 18],
    ['Lie of the land', `${Math.round(pt.land)} of 22`, miss(p.h), pt.land / 22], ['Landform', `${Math.round(pt.form)} of 20`, p.form === undefined ? miss() : '', pt.form / 20],
  ] : []);
  add('info', 'blue', 'Why this confidence', [
    ['Your bores with water depths', String(conf.mine), 'within 300 m'], ['Test bores with water depths', String(rep?.used.strikes ?? 0), 'within 15 km'],
    rep?.used.nearest != null && ['Nearest test bore', fmtDist(rep.used.nearest * 1000)], ['Survey on the ground', 'Not done'],
  ]);
  return out;
}

/** Why this point: [[sign, head, text]]. */
const whyList = ({ p, a, gw }) => [...geoChecks(p, gw).map(c => [c.sign, c.head, c.text]), ...(a ? reasons(p, a) : clueReasons(p)).filter(([, t]) => !/crack line|Landform|dyke|ground: about/i.test(t)).map(([s, t]) => [s, t, ''])];
/** The water levels through the year: [[name, colour, [depth in feet or null, × 12]]]. */
const yearLevels = gw => (!gw?.picks ? [] : [[gw.layered ? 'Open wells' : 'Government wells', WATER, monthlyTypical(gw, gw.lastM)], gw.deep && ['Government borewells', '#7c3aed', monthlyTypical(gw.deep, gw.lastM)]])
  .filter(s => s && s[2].filter(v => v != null).length > 3).map(([n, c, v]) => [n, c, v.map(d => (d == null ? null : d / FT))]);

/* ---------- On screen ---------- */
const NOTE = 'Maps and nearby bores show where water is likely. Survey the ground before you drill.';
/** The two report buttons, right under the name of a land; they stay in view while it is scrolled. */
export const reportBar = `<div class="rp-bar"><button class="btn primary" data-a="full" disabled>${icon('doc')} View full report</button><button class="btn soft" data-a="pdf" disabled>${icon('download')} PDF</button></div>`;
export function bindReport(root, d) {
  const full = $('.rp-bar [data-a="full"]', root), pdf = $('.rp-bar [data-a="pdf"]', root); if (!full) return;
  full.disabled = pdf.disabled = false; full.onclick = () => openDetails(d); pdf.onclick = () => pdfFrom(pdf, d);
}

// Which part of the report each section belongs to
const PARTS = [['Ground', ['Depth and yield', 'Cracks by depth', 'Geology']], ['Water', ['Water level', 'Salt and drinking', 'Rain']], ['Use and cost', ['Motor and water', 'Crops it can water', 'Cost']], ['Land', ['Drill point', 'Bore', 'Land', 'Summer green']], ['Proof', ['How the map score was made', 'Why this confidence']]];
const barRow = ([k, v, n, f], tint) => `<div class="rp-b"><div class="rp-bt"><span class="s">${k}${n ? `<small class="s">${esc(n)}</small>` : ''}</span><b>${esc(v)}</b></div>${f != null ? `<div class="rp-bl ${tint}"><i style="width:${Math.max(2, Math.min(100, f * 100)).toFixed(0)}%"></i></div>` : ''}</div>`;
const tiles = rows => { let left = 1; return rows.map((r, i) => { // a tile that would stand alone in its row takes the whole row
  const long = q => !q || String(q[1]).length > 17, wide = long(r) || (left && long(rows[i + 1])); left = wide || !left ? 1 : 0; return tile(r, wide); }).join(''); };
const tile = ([k, v, n], wide) => `<div class="fact${wide ? ' wide' : ''}"><small>${k}</small><b>${esc(v)}</b>${n ? `<small>${esc(n)}</small>` : ''}</div>`;
const sectionHtml = s => `<section class="fd"><h3><span class="tint ${s.tint}">${icon(s.icon)}</span><span class="s">${s.title}</span></h3>${s.extra || ''}
  ${s.rows.some(r => r[3] != null) ? s.rows.map(r => barRow(r, s.tint)).join('') : `<div class="facts4 rp-f">${tiles(s.rows)}</div>`}${s.src ? `<p class="fd-src">Source: ${esc(s.src)}</p>` : ''}</section>`;

/** Depth to water month by month, hanging down from the ground: the longest bar is the driest month. */
function yearSvg(gw) {
  const s = yearLevels(gw).pop(); if (!s) return '';
  const v = s[2], known = v.filter(d => d != null), max = Math.max(...known), min = Math.min(...known), W = 320, H = 132, X = i => 6 + i * 26, h = d => Math.max(2, (84 * d) / Math.max(1, max));
  return `<div class="rp-year"><small class="s">When water stands high and low in the year</small><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Water depth by month">
    <line x1="0" x2="${W}" y1="18" y2="18" stroke="#8a4b1f" stroke-width="2"/>${v.map((d, i) => `<text x="${X(i) + 10}" y="12" font-size="9.5" text-anchor="middle" fill="#5b6675">${MON[i]}</text>${d == null ? '' : `<rect class="y-b" style="--i:${i}" x="${X(i)}" y="19" width="20" height="${h(d).toFixed(1)}" rx="3" fill="${d === max ? '#d97a10' : d === min ? '#1f4fe0' : '#a9bdf6'}"/>${d === max || d === min ? `<text x="${Math.min(W - 24, Math.max(24, X(i) + 10))}" y="${(h(d) + 32).toFixed(1)}" font-size="11" font-weight="700" text-anchor="middle" fill="${d === max ? '#a85a06' : '#1f4fe0'}">${d === max ? 'Lowest' : 'Highest'}</text>` : ''}`}`).join('')}</svg></div>`; // no feet here: the wells are averaged another way than for the figures beside it
}
const ring = (f, color, big, small, label) => `<div class="rp-r"><div class="rp-c" style="--f:${(f * 100).toFixed(0)};--c:${color}"><b translate="no">${big}<small>${small}</small></b></div><span class="s">${label}</span></div>`;

function reportHtml(x, hero) {
  const { rep, p, m, conf, village: v } = x, g = gaveWater(rep), sc = p.score, all = sections(x), why = whyList(x), tips = advice(rep, x.label), few = g?.n < 10;
  const place = [v?.village, v?.taluk, v?.district].filter(Boolean).join(', '), size = m ? `${n2(areaUnits(m.area).acres)} acres` : '';
  const lv = sc != null ? LEVELS.indexOf(levelOf(sc)) : null, lead = x.drilled && x.depthFt ? `Bore of ${x.depthFt} ft` : lv != null ? SAY[lv] : x.depthFt ? `Drill to ${x.depthFt} ft` : 'Depth is not known here';
  const ground = rep && (rep.drill || rep.sources.length || rep.here?.depth) ? `<div class="gw-profile">${groundSvg(rep)}</div>` : '';
  $('.rp-name p', hero).innerHTML = `${place ? `<span class="s" translate="no">${esc(place)}</span>` : ''}${size ? ` <span class="s">${size}</span>` : ''}`;
  return `<section class="fd rp-ans"><div class="rp-lead${!x.drilled && lv != null ? ` l${lv}` : ''}">${lead}</div>
      <p class="rp-do">${tips.filter(t => !/^This bore is/.test(t)).map(t => `<span class="s">${t}</span>`).join(' ')}</p>
      <div class="facts4">${keyNumbers(rep, x.cost?.total).filter(k => (!x.drilled || k[0] !== 'Cost') && k[1] !== '–').map(factHtml).join('')}</div>
      <div class="rp-rings">${g ? ring(g.k / g.n, '#1f4fe0', few ? g.k : g.pct, few ? `/${g.n}` : '%', `bores near gave water, within ${g.km} km`) : ''}
        ${sc != null ? ring(sc / 100, levelOf(sc).color === '#eceff2' ? '#8593a5' : levelOf(sc).color, sc, '/100', 'map score of this point') : ''}
        ${ring({ Low: 0.33, Medium: 0.66, High: 1 }[conf.level], { Low: '#c2410c', Medium: '#d97a10', High: '#12805c' }[conf.level], icon({ Low: 'minus', Medium: 'info', High: 'check' }[conf.level]), '', `Confidence: ${conf.level}`)}</div>
      ${g ? '<p class="rp-small">The area’s record, not this land’s own chance.</p>' : ''}</section>
    <nav class="rp-tabs">${PARTS.map(([n], i) => `<button data-p="${i}" class="${i ? '' : 'on'}">${n}</button>`).join('')}</nav>
    ${PARTS.map(([n, names], i) => {
    const list = all.filter(s => names.includes(s.title)).sort((a, b) => names.indexOf(a.title) - names.indexOf(b.title));
    for (const s of list) if (s.title === 'Water level') s.extra = yearSvg(x.gw);
    return `<div class="rp-part" data-part="${i}"><h3 class="fd-h">${n}</h3>${i ? '' : ground}${n === 'Proof' && why.length ? `<section class="fd"><h3><span class="tint blue">${icon('check')}</span><span class="s">Why we think so</span></h3><ul class="rp-why">${why.map(([s, h, t]) => `<li><i class="${s === '+' ? 'up' : s === '–' ? 'down' : ''}">${s === '•' ? '·' : s}</i><div><b>${h}</b>${t ? `<small>${t}</small>` : ''}</div></li>`).join('')}</ul></section>` : ''}
      ${list.map(sectionHtml).join('')}${n === 'Proof' ? `<section class="fd"><h3><span class="tint grey">${icon('list')}</span><span class="s">Sources</span></h3>${sources(x).map(([ok, k, t]) => `<div class="fd-r"><span class="fd-i ${ok ? 'ok' : ''}">${icon(ok ? 'check' : 'minus')}</span><div class="fd-k">${k}<small>${esc(t)}</small></div></div>`).join('')}</section>` : ''}</div>`;
  }).join('')}
    <p class="fd-end">${NOTE}</p>`;
}

/** The land from above, with the point to drill. Not for moving about: the big map does that. */
function miniMap(box) {
  const map = window.L.map(box, { zoomControl: false, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false, zoomSnap: 0.25, fadeAnimation: false, zoomAnimation: false });
  window.L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 18, maxZoom: 20, crossOrigin: true, attribution: 'Imagery © Esri, Maxar' }).addTo(map);
  map.attributionControl.setPrefix(false).setPosition('topright');
  let shape = null;
  /** `x`: what is known by now; called again when the points are there. */
  const show = x => {
    if (x.geometry && !shape) { shape = window.L.geoJSON(x.geometry, { interactive: false, style: { color: '#fff', weight: 2.5, fillColor: '#5a82f0', fillOpacity: 0.2 } }).addTo(map); map.fitBounds(shape.getBounds(), { paddingTopLeft: [34, 34], paddingBottomRight: [34, 118], maxZoom: 18.5 }); } else if (!shape && x.lat != null) map.setView([x.lat, x.lon], 17);
    if (x.lat == null || !x.p) return;
    (x.a?.spots || []).slice(1).forEach((q, i) => pin(q.lat, q.lon, i + 2, 'bs-pin sm drop'));
    pin(x.lat, x.lon, x.land && x.a.spots.length > 1 ? 1 : '', 'bs-pin drop');
  };
  const pin = (la, lo, html, cls) => window.L.marker([la, lo], { interactive: false, icon: window.L.divIcon({ className: '', iconSize: [0, 0], html: `<div class="${cls}">${html}</div>` }) }).addTo(map);
  return { show, remove: () => map.remove() };
}

/** The full report of a land, point or bore, on screen. */
export function openDetails(d) {
  let mini = null;
  const pn = panel({ title: 'Full report', body: `<div class="rp-hero"><div class="rp-map"></div><div class="rp-name"><h2>${esc(d.title)}</h2><p>&nbsp;</p></div></div><div class="rp-rest"><section class="fd rp-ans"><div class="loading"><span class="spinner"></span> Putting everything together…</div></section></div>`, foot: `<button class="btn primary" data-a="pdf" disabled>${icon('download')} Download PDF report</button>`, onClose: () => { mini?.remove(); mini = null; } });
  const rest = $('.rp-rest', pn.body); pn.body.classList.add('rp');
  mini = miniMap($('.rp-map', pn.body)); mini.show({ geometry: d.geometry || d.a?.geometry, lat: d.lat, lon: d.lon });
  gather(d).then(x => {
    if (!mini) return; // closed meanwhile
    rest.innerHTML = reportHtml(x, $('.rp-hero', pn.body)); rise(rest.children);
    mini.show(x); playSeen(pn.body);
    const tabs = $$('.rp-tabs button', pn.body), parts = $$('.rp-part', pn.body), bar = $('.rp-tabs', pn.body); let going = 0;
    const lit = i => { if (!tabs[i].classList.contains('on')) bar.scrollLeft = tabs[i].offsetLeft - 60; tabs.forEach((t, j) => t.classList.toggle('on', i === j)); };
    tabs.forEach((t, i) => { t.onclick = () => { going = Date.now() + 250; lit(i); pn.body.scrollTop = parts[i].offsetTop - bar.offsetHeight - 4; rise(parts[i].children); }; });
    pn.body.onscroll = () => { if (Date.now() < going) return; const y = pn.body.scrollTop + bar.offsetHeight + 60; lit(Math.max(0, parts.reduce((k, q, i) => (q.offsetTop <= y ? i : k), 0))); };
    const b = $('[data-a="pdf"]', pn.el); b.disabled = false; b.onclick = () => pdfFrom(b, d, x);
  }).catch(err => { console.error(err); rest.innerHTML = `<section class="fd rp-ans"><p class="note warn">Could not work this out just now: ${esc(err.message)}</p></section>`; });
  return pn;
}

/** Makes the PDF with the button showing that it is working, then offers to save or share it. */
export async function pdfFrom(btn, d, x) {
  const was = [...btn.childNodes]; btn.disabled = true; btn.innerHTML = `<span class="spinner"></span> ${btn.closest('.rp-bar') ? 'PDF' : 'Making the PDF…'}`;
  try {
    const file = await makePdf(x || await gather(d)), p = popover(`<h3>Your report is ready</h3><p class="small muted">PDF · ${(file.size / 1048576).toFixed(1)} MB</p>
      <div class="row"><button class="btn" data-a="share">${icon('share')} Share</button><button class="btn primary" data-a="save">${icon('download')} Download</button></div>`);
    $('[data-a="save"]', p.el).onclick = () => { saveFile(file); p.close(); toast('Saved in your downloads'); };
    $('[data-a="share"]', p.el).onclick = () => { shareOrDownload({ title: d.title, text: d.title, file }); p.close(); };
  } catch (err) { console.error(err); toast(`Could not make the PDF: ${err.message}`, 5000); } finally { btn.disabled = false; btn.replaceChildren(...was); }
}

/* ---------- The PDF ---------- */
const NAVY = '#12307f', L = 36, R = PW - 36, W = R - L, TOP = 74, END = PH - 58;
/** Text in the app's language; bold marks from the screens are taken off. */
const tr = s => { let i = 0; const open = []; return translate(String(s).replace(/<(\/?)b>/g, (_, c) => { if (c) return `</b:${open.pop()}>`; open.push(i); return `<b:${i++}>`; })).replace(/<[^>]+>/g, ''); };

/** Satellite picture of a box [s, w, n, e], put on the page: gives (lat, lon) → [x, y]. */
async function satellite(pdf, box, x, y, w, h, { r = 8, dark = 0, by: note = [x + 5, y + h - 15] } = {}) {
  const [s, we, n, e] = box, X = lo => (lo + 180) / 360, Y = la => { const v = Math.sin((la * Math.PI) / 180); return 0.5 - Math.log((1 + v) / (1 - v)) / (4 * Math.PI); };
  const u = Math.min(w / (X(e) - X(we)), h / (Y(s) - Y(n))), cx = (X(we) + X(e)) / 2, cy = (Y(s) + Y(n)) / 2, at = (la, lo) => [x + w / 2 + (X(lo) - cx) * u, y + h / 2 + (Y(la) - cy) * u];
  const z = Math.min(18, Math.max(3, Math.round(Math.log2(u / 256) + 1))), k = 2 ** z, side = u / k, jobs = [];
  for (let i = Math.floor((cx - w / 2 / u) * k); i <= Math.floor((cx + w / 2 / u) * k); i++) for (let j = Math.floor((cy - h / 2 / u) * k); j <= Math.floor((cy + h / 2 / u) * k); j++) jobs.push(loadImage(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${j}/${i}`).then(im => [im, i, j]));
  const tiles = (await Promise.all(jobs)).filter(t => t[0]);
  pdf.rect(x, y, w, h, { fill: '#aeb8c2', r });
  pdf.inside(x, y, w, h, r, () => {
    for (const [im, i, j] of tiles) pdf.c.drawImage(im, x + w / 2 + (i / k - cx) * u, y + h / 2 + (j / k - cy) * u, side + 0.3, side + 0.3);
    if (dark) { pdf.c.fillStyle = `rgba(6,32,47,${dark})`; pdf.c.fillRect(x, y, w, h); }
  });
  const by = tiles.length ? 'Imagery © Esri, Maxar, Earthstar Geographics' : 'Satellite picture not available now';
  const bw = pdf.width(by, 6) + 8, bx = note[0] < 0 ? -note[0] - bw : note[0]; pdf.rect(bx, note[1], bw, 10.5, { fill: 'rgba(255,255,255,.8)', r: 2 }); pdf.text(by, bx + 4, note[1] + 0.8, { size: 6, color: '#333' });
  return at;
}
function tag(pdf, s, x, y, left) {
  const w = pdf.width(s, 8.5, 600) + 12, x0 = left ? x - w - 14 : x + 14; pdf.rect(x0, y - 9, w, 18, { fill: 'rgba(12,20,34,.82)', r: 6 }); pdf.text(s, x0 + 6, y - 6, { size: 8.5, w: 600, color: '#fff', raw: true });
}
const outline = (pdf, at, geometry, o) => polygonsOf(geometry).forEach(([ring]) => pdf.line(ring.map(([lo, la]) => at(la, lo)), { close: true, ...o }));
/** Name on the left, value on the right; gives the y below. */
function pair(pdf, [k, v, n], x, y, w, dry) {
  const kw = w * 0.46, vw = w * 0.52, a = pdf.text(k, x, y, { size: 8.2, color: MUTED, max: kw, dry }), b = pdf.text(v, x + w, y, { size: 8.4, w: 600, max: vw, align: 'right', dry });
  return Math.max(a, n ? pdf.text(n, x + w, b - 1, { size: 7, color: MUTED, max: vw, align: 'right', dry }) : b) + 2.2;
}
const tick = (pdf, ok, x, y) => { pdf.dot(x, y, 4.2, ok ? '#12805c' : '#b86e0a'); pdf.line(ok ? [[x - 2, y], [x - 0.5, y + 1.6], [x + 2.1, y - 1.5]] : [[x - 2, y], [x + 2, y]], { color: '#fff', lw: 1.1, cap: 'round' }); };

const TINT = { blue: ['#e6ebfd', '#1f4fe0'], earth: ['#f4ebe1', '#8a4b1f'], green: ['#e0f3ea', '#0f7a53'], orange: ['#fdeedb', '#b45f06'], grey: ['#e9edf2', '#475569'] }, glyphs = new Map();

export async function makePdf(x) {
  const pdf = new Pdf({ tr, shrink: document.documentElement.lang === 'ta' ? 0.9 : 1 }), logo = await loadImage('icons/icon.svg');
  const brand = () => {
    if (logo) pdf.c.drawImage(logo, L, 12, 24, 24);
    pdf.text('LandWell', L + 31, 14.5, { size: 13, w: 700, color: '#fff', raw: true });
    pdf.text('Groundwater survey report', R, 11, { size: 9.6, w: 700, color: '#fff', align: 'right' }); pdf.text(`#${x.no} · ${x.date}`, R, 24.5, { size: 7.2, color: 'rgba(255,255,255,.78)', align: 'right', raw: true });
  };
  const head = () => { pdf.page(); pdf.rect(0, 0, PW, 48, { fill: NAVY }); brand(); };
  const title = (s, y, size = y === TOP ? 17 : 12.5) => pdf.text(s, L, y, { size, w: 700 }) + 3;
  glyphs.clear(); await Promise.all(sections(x).map(async q => glyphs.set(q.title, await loadImage(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96" fill="none" stroke="${TINT[q.tint][1]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[q.icon]}</svg>`))));
  await cover(pdf, x, brand); await below(pdf, x, head, title); details(pdf, x, head, title); survey(pdf, x, head, title);
  if (x.flow) await streams(pdf, x, head, title);
  bores(pdf, x, head, title);
  pdf.pages.forEach((pg, i) => {
    pdf.on(pg); const y = END + 12;
    pdf.line([[L, y], [R, y]]);
    pdf.text('An estimate of where water is likely. The ground can differ.', L, y + 5, { size: 7.8, w: 600, color: '#2b3a4e' }); pdf.text(`Page ${i + 1} of ${pdf.pages.length}`, R, y + 5, { size: 7.8, w: 700, align: 'right' });
    pdf.text('Made on this phone by LandWell from public data and your own records.', L, y + 17, { size: 7, color: MUTED }); pdf.text(`#${x.no} · ${x.date}`, R, y + 17, { size: 7, color: MUTED, align: 'right', raw: true });
  });
  return pdf.file(`LandWell-${(x.title || 'report').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '')}-${new Date().toISOString().slice(0, 10)}.pdf`, `LandWell · ${x.title}`);
}

/* Page 1: the land, the answer and the point */
async function cover(pdf, x, brand) {
  pdf.page(); const { a, geometry, m, rep, p, cost } = x, spots = x.land ? a.spots : [{ lat: x.lat, lon: x.lon, score: p.score }], name = x.drilled ? 'Bore' : 'Drill point', c = pdf.c;
  const loc = makeLocal(...(m ? m.center : [x.lat, x.lon])), xy = geometry ? polygonsOf(geometry).flatMap(r => r[0]).map(c => loc.fwd(...c)) : [[0, 0]], half = Math.max(90, ...xy.map(q => Math.hypot(...q))) * 1.95;
  const [w0, s0] = loc.inv(-half, -half), [e0, n1] = loc.inv(half, half), mh = 418, at = await satellite(pdf, [s0, w0, n1, e0], 0, 0, PW, mh, { r: 0, by: [-(PW - 6), 52] });
  const shade = (y0, y1, a0, a1) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(9,22,62,${a0})`); g.addColorStop(1, `rgba(9,22,62,${a1})`); c.fillStyle = g; c.fillRect(0, y0, PW, y1 - y0); };
  pdf.inside(0, 0, PW, mh, 0, () => {
    shade(0, 90, 0.85, 0); shade(mh - 175, mh, 0, 0.94);
    if (geometry) outline(pdf, at, geometry, { color: '#fff', lw: 2, fill: 'rgba(90,130,240,.22)' });
    for (const b of getWells().filter(b => b.id !== x.firstId && !['candidate', 'recharge'].includes(b.status))) {
      const [bx, by] = at(b.lat, b.lon); if (bx < 10 || bx > PW - 30 || by < 66 || by > mh - 110) continue;
      pdf.dot(bx, by, 4, (STATUS[b.status] || STATUS.working).color, '#fff'); pdf.text(b.code, bx + 6, by - 5, { size: 7, w: 700, color: '#fff', raw: true });
    }
    spots.slice(1).forEach((q, i) => { const c = at(q.lat, q.lon); pdf.dot(...c, 7, '#fff', '#0c1422', 1); pdf.text(String(i + 2), c[0], c[1] - 5.8, { size: 8, w: 700, align: 'center', raw: true }); });
    const c = at(x.lat, x.lon); pdf.dot(...c, 12, 'rgba(255,255,255,.18)', '#fff', 0.9); pdf.dot(...c, 5.6, DRILL, '#fff', 2);
    tag(pdf, x.depthFt ? `${tr(name)} · ${tr(`${x.depthFt} ft`)}` : tr(name), c[0], c[1], c[0] > PW / 2);
  });
  brand();
  const v = x.village, place = [v?.village, v?.taluk, v?.district].filter(Boolean).join(', ');
  let y = pdf.text(x.title, L, mh - 88, { size: 25, w: 800, color: '#fff', max: W, fit: true, raw: true });
  pdf.text([place, fmtLatLon(...(m ? m.center : [x.lat, x.lon])), m && tr(`${n2(areaUnits(m.area).acres)} acres`)].filter(Boolean).join(' · '), L, y - 2, { size: 9, color: 'rgba(255,255,255,.88)', raw: true, max: W, fit: true });
  // The answer, on a card over the picture
  const cy = mh - 32, ch = 146, pad = 16; c.save(); c.shadowColor = 'rgba(15,27,45,.22)'; c.shadowBlur = 40; c.shadowOffsetY = 10; pdf.rect(L, cy, W, ch, { fill: '#fff', r: 12 }); c.restore();
  const g = gaveWater(rep), sc = p.score, ix = L + pad, iw = W - pad * 2, gx = ix + iw * 0.5, gw = iw * 0.5; y = cy + 13;
  pdf.text(g ? 'Bores near that gave water' : 'Score on the map', ix, y, { size: 8, color: MUTED });
  const big = g ? (g.n < 10 ? `${g.k}/${g.n}` : `${g.pct}%`) : sc != null ? `${sc}` : '–', bw = pdf.width(big, 28, 800); pdf.text(big, ix, y + 8, { size: 28, w: 800, raw: true });
  const t = g ? `${g.n < 10 ? '' : `${g.k} of ${g.n} `}within ${g.km} km` : sc != null ? 'out of 100' : 'not known', pill = pdf.width(t, 8.2, 600) + 22, col = !g ? ['#e7edfb', '#1e3a8a'] : g.pct < 50 ? ['#fde3df', '#a32718'] : g.pct < 75 ? ['#fdeed0', '#8a5200'] : g.km <= 5 ? ['#dcf3e6', '#0f6b42'] : ['#e7edfb', '#1e3a8a'];
  pdf.rect(ix + bw + 9, y + 20, pill, 17, { fill: col[0], r: 5 }); pdf.dot(ix + bw + 17, y + 28.5, 2, col[1]); pdf.text(t, ix + bw + 23, y + 22.6, { size: 8.2, w: 600, color: col[1] });
  if (g) pdf.text('The area’s record, not this land’s own chance.', ix, y + 43, { size: 7.2, color: MUTED, max: iw * 0.46, fit: true });
  if (sc != null) {
    pdf.text(`${tr('Map score')} ${sc}/100 · ${tr(SAY[LEVELS.indexOf(levelOf(sc))])}`, gx, y, { size: 8, color: MUTED, max: gw, fit: true, raw: true });
    let bx = gx; LEVELS.forEach((l, i) => { const ww = (gw * (Math.min(100, l.upTo) - (i ? LEVELS[i - 1].upTo : 0))) / 100; pdf.rect(bx, y + 21, ww - 1, 8, { fill: l.color, stroke: '#9aa5b3', lw: 0.3 }); bx += ww; });
    pdf.rect(gx + (gw * Math.min(98, Math.max(2, sc))) / 100 - 2, y + 17, 4, 16, { fill: INK, stroke: '#fff', lw: 1.2, r: 2 });
    pdf.text('Weak', gx, y + 35, { size: 7.2, color: MUTED }); pdf.text('Usual', gx + gw * 0.435, y + 35, { size: 7.2, color: MUTED, align: 'center' }); pdf.text('Best', gx + gw, y + 35, { size: 7.2, color: MUTED, align: 'right' });
  }
  y = cy + 78; pdf.line([[ix, y - 7], [ix + iw, y - 7]]);
  const keys = keyNumbers(rep, cost?.total).filter(k => !x.drilled || k[0] !== 'Cost'), tw = iw / keys.length;
  keys.forEach(([k, val, n], i) => {
    const tx = ix + i * tw + (i ? 10 : 0), mw = tw - (i ? 16 : 8); if (i) pdf.line([[tx - 10, y], [tx - 10, y + 50]]);
    pdf.text(k, tx, y, { size: 7.6, color: MUTED, max: mw, fit: true }); pdf.text(val, tx, y + 11, { size: 13.5, w: 800, color: NAVY, max: mw, fit: true }); if (n) pdf.text(n, tx, y + 32, { size: 7.2, color: MUTED, max: mw, fit: true });
  });
  y = cy + ch + 20;
  const y0 = y; y = pdf.text(x.drilled ? 'This bore' : 'Recommended', L + 14, y, { size: 13, w: 700 }) + 1;
  y = pdf.text(advice(rep, x.label).map(tr).join(' '), L + 14, y, { size: 9.4, color: '#2b3a4e', max: W - 14, raw: true, lh: 1.5 }) + 2; pdf.rect(L, y0 + 1, 3.5, y - y0 - 2, { fill: BLUE, r: 1.7 }); y += 14;
  // The point: numbers to type, a link to tap, a code to scan from paper
  const url = mapsUrl(x.lat, x.lon), bh = Math.min(112, END - y - 4), q = qr(url), qs = (bh - 20) / q.length, qx = R - 10 - qs * q.length;
  pdf.rect(L, y, W, bh, { fill: '#f4f6fd', r: 10 });
  let ty = pdf.text(name, L + 14, y + 11, { size: 7.8, color: MUTED }); ty = pdf.text(fmtLatLon(x.lat, x.lon), L + 14, ty, { size: 15, w: 800, raw: true });
  ty = pdf.text('Open in Google Maps', L + 14, ty + 1, { size: 9, w: 600, color: BLUE, link: url }) + 3;
  spots.slice(1).forEach((o, i) => { if (ty < y + bh - 13) ty = pdf.text(`${tr(`Point ${i + 2}`)}: ${fmtLatLon(o.lat, o.lon)} · ${o.score ?? '–'}/100`, L + 14, ty, { size: 7.8, color: MUTED, raw: true, link: mapsUrl(o.lat, o.lon) }); });
  pdf.rect(qx - 5, y + 5, qs * q.length + 10, qs * q.length + 10, { fill: '#fff', r: 6 });
  q.forEach((row, i) => row.forEach((on, j) => { if (on) pdf.rect(qx + j * qs, y + 10 + i * qs, qs + 0.12, qs + 0.12, { fill: '#000' }); })); pdf.link(qx, y + 10, qs * q.length, qs * q.length, url);
  pdf.text('Scan to walk there', qx - 16, y + bh / 2 - 7, { size: 8.6, w: 600, align: 'right' });
}

/* Page 2: the ground below, the reasons and the sources */
async function below(pdf, x, head, title) {
  head(); const { rep } = x, rx = L + W * 0.52, rw = R - rx; let y = title(x.drilled ? 'Below this bore' : 'Below this point', TOP);
  if (rep && (rep.drill || rep.sources.length || rep.here)) {
    const H = 540, sh = 660, im = await loadImage(groundSvg(rep, { tr, H: sh, W: 335 })); pdf.rect(L, y + 2, W * 0.49, H + 10, { stroke: LINE, r: 10 }); if (im) pdf.c.drawImage(im, L - 2, y + 8, (H * 335) / sh, H);
  } else pdf.text('No drilled bore is on record near here, so depth cannot be told.', L, y, { size: 8.8, color: MUTED, max: W * 0.45 });
  const all = whyList(x);
  y = TOP + 3; if (all.length) y = pdf.text('Why we think so', rx, y, { size: 12.5, w: 700 }) + 4;
  for (const [s, h, t] of all.slice(0, 9)) {
    if (y > 440) break;
    const c = s === '+' ? ['#dbe8fb', BLUE] : s === '–' ? ['#fbe4d3', '#a5460f'] : ['#e8ecf1', MUTED]; pdf.dot(rx + 5.5, y + 6, 5.5, c[0]); pdf.text(s === '•' ? '·' : s, rx + 5.5, y + 0.2, { size: 8.5, w: 700, color: c[1], align: 'center', raw: true });
    y = pdf.text(h, rx + 16, y, { size: 8.8, w: 600, max: rw - 16 }); if (t) y = pdf.text(t, rx + 16, y, { size: 8, color: MUTED, max: rw - 16 }); y += 5;
  }
  y = pdf.text('Sources', rx, all.length ? y + 6 : y, { size: 12.5, w: 700 }) + 3;
  for (const [ok, n, t] of sources(x)) {
    tick(pdf, ok, rx + 5, y + 6); y = pdf.text(n, rx + 16, y, { size: 8.4, max: rw - 16 }); y = pdf.text(t, rx + 16, y - 1.5, { size: 7.2, color: MUTED, max: rw - 16 }) + 1.5;
    pdf.line([[rx, y], [R, y]], { lw: 0.6 }); y += 2;
  }
  const by = END - 48; pdf.rect(L, by, W, 42, { fill: TILE, r: 6 }); pdf.text(NOTE, L + 12, by + 7, { size: 8.8, w: 600, max: W - 24, fit: true });
  pdf.text('The layers are drawn to explain. Depths come from bores drilled near, and can be 10 m off or more here.', L + 12, by + 22, { size: 7.8, color: MUTED, max: W - 24, fit: true });
}

/* Page 3 on: every section as a card, in two columns */
function details(pdf, x, head, title) {
  const GAP = 14, cw = (W - GAP) / 2, P = 11; let col = 0, top = 0, y = 0, gap = 0;
  const start = first => { head(); top = first ? pdf.text('Everything the app read or worked out here, with its source.', L, title('Full details', TOP) - 2, { size: 8.6, color: MUTED }) + 9 : TOP; y = top; col = gap = 0; };
  const inner = (s, cx, y0, dry) => {
    const ix = cx + P, iw = cw - P * 2, [bg, fg] = TINT[s.tint]; let v = y0 + P;
    if (!dry) { pdf.rect(ix, v, 19, 19, { fill: bg, r: 5.5 }); const im = glyphs.get(s.title); if (im) pdf.c.drawImage(im, ix + 4, v + 4, 11, 11); }
    pdf.text(s.title, ix + 26, v + 1.6, { size: 10.8, w: 700, dry, max: iw - 26, fit: true }); v += 25;
    for (const [k, val, n, f] of s.rows) {
      if (f == null) { v = pair(pdf, [k, val, n], ix, v, iw, dry); continue; }
      const a = pdf.text(n ? `${tr(k)} · ${tr(n)}` : tr(k), ix, v, { size: 8.2, color: MUTED, max: iw * 0.7, raw: true, dry }); pdf.text(val, ix + iw, v, { size: 8.4, w: 600, align: 'right', dry });
      if (!dry) { pdf.rect(ix, a + 1.5, iw, 4, { fill: '#e9edf4', r: 2 }); pdf.rect(ix, a + 1.5, Math.max(4, iw * Math.min(1, f)), 4, { fill: fg, r: 2 }); } v = a + 9;
    }
    if (s.src) v = pdf.text(`Source: ${s.src}`, ix, v + 1, { size: 6.8, color: '#7b8694', max: iw, dry });
    return v + P - 2;
  };
  start(true);
  const list = sections(x).map(s => ({ s, h: inner(s, 0, 0, true) + 9 })); let left = list.reduce((t, i) => t + i.h, 0), half = Infinity;
  const fits = () => { half = left <= (END - top) * 1.8 ? left / 2 : Infinity; }; // the last page: two columns of about the same length
  fits();
  for (const { s, h } of list) {
    if (col && y + h - 9 > END && gap && gap + h - 9 <= END) { // the first column still has room for it
      pdf.rect(L, gap, cw, h - 9, { fill: '#fff', stroke: LINE, r: 9 }); inner(s, L, gap); gap += h; left -= h; continue;
    }
    if (y > top && (y + h - 9 > END || (!col && y - top + h / 2 > half))) { if (col) { start(false); fits(); } else { col = 1; gap = y; y = top; } }
    const cx = L + col * (cw + GAP); pdf.rect(cx, y, cw, h - 9, { fill: '#fff', stroke: LINE, r: 9 }); inner(s, cx, y); y += h; left -= h;
  }
}

/* The survey on the ground: which way to lay the lines */
function survey(pdf, x, head, title) {
  if (x.drilled) return;
  head(); const { p, geometry, lines } = x, c = p.crack && p.crack.d < 300 ? p.crack : null, b1 = c ? Math.round((c.dir + 90) % 180) : 0, b2 = b1 + 90, ARM = 100, loc = makeLocal(x.lat, x.lon);
  let y = title('Survey lines', TOP);
  y = pdf.text(c ? 'Run the main line across the crack, through the drill point' : 'No crack is mapped close by: run a plain cross through the drill point', L, y, { size: 10.5, w: 600, max: W });
  y = pdf.text('A resistivity survey before drilling is the best check there is. These lines suit any instrument.', L, y + 1, { size: 8.4, color: MUTED, max: W }) + 8;
  const S = 262, cx = L + S / 2, cy = y + S / 2, k = S / 2 / 150, P = ([X, Y]) => [cx + X * k, cy - Y * k], on = (deg, r) => [Math.sin((deg * Math.PI) / 180) * r, Math.cos((deg * Math.PI) / 180) * r];
  pdf.rect(L, y, S, S, { fill: TILE, r: 8 });
  pdf.inside(L, y, S, S, 8, () => {
    if (geometry) outline(pdf, (la, lo) => P(loc.fwd(lo, la)), geometry, { color: '#aab6d6', lw: 1, fill: '#dfe6fb' });
    for (const [q, r] of [[0, 180], [90, 270]]) pdf.line([P(on(q, 134)), P(on(r, 134))], { color: '#64748b', lw: 0.6, dash: [2.5, 2.5] });
    for (const l of lines) pdf.line(l.line.map(q => P(loc.fwd(...q))), { color: l.w ? '#8a4b1f' : '#334155', lw: 1.6, dash: [6, 3] });
  });
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([n, d]) => { const q = P(on(d, 142)); pdf.text(n, q[0], q[1] - 6, { size: 8, w: 700, align: 'center', color: '#334155', raw: true }); });
  const ends = [];
  [[b1, BLUE, 'A', 'B', 3], [b2, '#0f8a6a', 'C', 'D', 2.2]].forEach(([b, colr, f, t, lw]) => {
    pdf.line([P(on(b + 180, ARM)), P(on(b, ARM))], { color: colr, lw });
    for (let m = -ARM; m <= ARM; m += 10) { const q = on(b, m), n = on(b + 90, 3.6); pdf.line([P([q[0] - n[0], q[1] - n[1]]), P([q[0] + n[0], q[1] + n[1]])], { color: colr, lw: 1 }); }
    [[f, b + 180], [t, b]].forEach(([n, d]) => { const q = P(on(d, ARM + 13)); pdf.dot(...q, 7, '#fff', colr, 1.1); pdf.text(n, q[0], q[1] - 6.6, { size: 9, w: 700, align: 'center', color: colr, raw: true }); const [lo, la] = loc.inv(...on(d, ARM)); ends.push([n, la, lo]); });
  });
  pdf.dot(cx, cy, 5.5, DRILL, '#fff', 2);
  pdf.line([[L + 14, y + S - 14], [L + 14 + 50 * k, y + S - 14]], { color: INK, lw: 1.6 }); pdf.text('50 m', L + 14 + 25 * k, y + S - 27, { size: 7.5, align: 'center' });
  const tx = L + S + 18, tw = R - tx; let v = y + 2;
  [[0, 'Line 1, the main line', BLUE, b1], [2, 'Line 2, the cross line', '#0f8a6a', b2]].forEach(([i, n, colr, b]) => {
    v = pdf.text(`${tr(n)} · ${ends[i][0]} – ${ends[i + 1][0]}`, tx, v, { size: 9.4, w: 700, color: colr, raw: true });
    v = pdf.text(`Stand at ${ends[i][0]}, turn until the phone compass reads ${b % 360}°, then walk straight to ${ends[i + 1][0]}.`, tx, v + 1, { size: 8.6, w: 600, max: tw });
    v = pdf.text('200 m long, 21 pegs, one every 10 m. The drill point is peg 11.', tx, v + 1, { size: 8.2, color: MUTED, max: tw }) + 2;
    for (const e of [ends[i], ends[i + 1]]) v = pdf.text(`${e[0]}   ${fmtLatLon(e[1], e[2])}`, tx, v, { size: 8.6, raw: true, link: mapsUrl(e[1], e[2]) });
    v += 12;
  });
  if (c) pdf.text(`The crack line runs ${runs(c.dir)}, about ${tens(c.d)} from the point. It is mapped only to about 50 m.`, tx, v, { size: 8, color: '#8a4b1f', max: tw });
  y += S + 14; y = pdf.text('If a line leaves your land, ask your neighbour first or make it shorter.', L, y, { size: 8.2, color: MUTED, max: W }) + 12;
  y = title('Steps for your surveyor', y);
  ['Mark the drill point with a peg.', 'Lay Line 1 from A to B with a compass and tape, and put in the pegs.', 'Take a reading at every peg.', 'Do the same along Line 2, from C to D.', 'Drill where both lines read lowest: broken, wet rock reads low. Salty water also reads low, so ask about it.', 'If the lowest reading is away from the marked point, trust the survey, not this map.']
    .forEach((s, i) => { pdf.text(String(i + 1), L + 2, y, { size: 9, w: 700, color: MUTED, raw: true }); y = pdf.text(s, L + 18, y, { size: 9, max: W - 18 }) + 3; });
}

/* The underground streams, and which one feeds each bore */
async function streams(pdf, x, head, title) {
  head(); const f = x.flow; let y = title('Underground water flow', TOP);
  y = pdf.text(f.hollow ? 'Underground water <b>gathers</b> here from all around, as under a tank bed.' : f.flowDeg == null || f.perKm < 1 ? 'The water table is almost <b>flat</b> here, so water moves very slowly.' : `Underground water here moves toward the <b>${dir(f.flowDeg)}</b>.`, L, y, { size: 9.4, max: W }) + 7;
  const mh = Math.min(470, Math.max(330, END - y - 60 - 44 * f.list.length)), ext = Math.min(1500, Math.max(500, ...f.list.map(b => b.d + 250))), [s, w] = f.toLL([-ext, -ext]), [n, e] = f.toLL([ext, ext]), at = await satellite(pdf, [s, w, n, e], L, y, W, mh, { dark: 0.5 }), Q = line => line.map(q => at(...f.toLL(q)));
  const arrows = (line, col, gap) => {
    const pts = Q(line); let run = gap / 2;
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]); run += d;
      if (run < gap || d < 0.2) continue;
      run = 0; const [u, v] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
      pdf.line([[b[0] + u * 5, b[1] + v * 5], [b[0] - u * 3 - v * 4, b[1] - v * 3 + u * 4], [b[0] - u * 3 + v * 4, b[1] - v * 3 - u * 4]], { close: true, fill: col, color: '#04161f', lw: 0.7 });
    }
  };
  pdf.inside(L, y, W, mh, 8, () => {
    for (const c of f.cracks) pdf.line(Q(c), { color: 'rgba(255,255,255,.8)', lw: 1.1, dash: [5, 4] });
    for (const r of f.rest) { pdf.line(Q(r.line), { color: 'rgba(155,216,255,.75)', lw: r.ha > 300 ? 2.2 : r.ha > 60 ? 1.7 : 1.1 }); arrows(r.line, '#9bd8ff', 90); }
    for (const g of f.groups) {
      pdf.line(Q(g.on), { color: g.color, lw: 2 }); pdf.line(Q(g.line), { color: '#04161f', lw: 6 }); pdf.line(Q(g.line), { color: g.color, lw: 4 });
      for (const b of g.bores) if (b.near.d > 12) pdf.line(Q([b.near.q, [b.x, b.y]]), { color: g.color, lw: 2.4 });
      arrows(g.line, g.color, 70);
    }
    for (const b of f.list) { const c = at(...f.toLL([b.x, b.y])); pdf.dot(...c, 5, b.w ? (STATUS[b.w.status] || STATUS.working).color : DRILL, '#fff', 1.8); pdf.text(b.spot ? 'Drill point' : b.code, c[0] + 9, c[1] - 6, { size: 8, w: 700, color: '#fff', raw: !b.spot }); }
  });
  y += mh + 8;
  for (const b of f.list) {
    if (y > END - 62) break;
    const g = b.group, r = rowText(b, f); pdf.dot(L + 8, y + 8, 7.5, g ? g.color : '#dbe3e8', '#04161f', 0.8); pdf.text(g ? g.name : b.dry ? '×' : '·', L + 8, y + 1.6, { size: 9, w: 800, align: 'center', raw: true });
    y = pdf.text(b.spot ? 'Drill point' : b.code, L + 24, y, { size: 9.2, w: 700, raw: !b.spot }); y = pdf.text([r.main, ...r.notes].map(t => `${tr(t)}.`).join(' '), L + 24, y, { size: 8.2, color: MUTED, max: W - 24, raw: true }) + 6;
  }
  pdf.text('Coloured: streams that feed a bore. Pale blue: other streams. Dashed: mapped cracks. Worked out from land shape, well levels and records, good to about 100 m.', L, Math.max(y + 2, END - 30), { size: 7.6, color: MUTED, max: W });
}

/* The bores behind the depths, and the water level through the year */
function bores(pdf, x, head, title) {
  const { rep, gw } = x; if (!rep?.bores.length && !gw?.picks) return;
  head(); let y = TOP;
  if (rep?.bores.length) {
    y = title('Bores these depths come from', y); [[0, 'Bore'], [0.36, 'Away'], [0.48, 'Drilled'], [0.61, 'Water came in at'], [1, 'Gave']].forEach(([f, n]) => pdf.text(n, L + f * W, y, { size: 7.6, color: MUTED, align: f === 1 ? 'right' : 'left' }));
    y += 14; pdf.line([[L, y], [R, y]]); y += 3;
    for (const b of rep.bores.slice(0, 14)) {
      pdf.text(b.own ? b.code : `${b.code || '–'}${b.year ? ` (${b.year})` : ''}`, L, y, { size: 8.6, w: b.own ? 700 : 400, color: b.own ? '#0f6b42' : INK, max: W * 0.34, fit: true, raw: true });
      pdf.text(fmtDist(b.dist), L + 0.36 * W, y, { size: 8.4 }); pdf.text(b.depth ? ft(b.depth) : '–', L + 0.48 * W, y, { size: 8.4, w: 600 });
      pdf.text(b.z.length ? `${b.z.map(z => Math.round(z / FT)).join(', ')} ft` : '–', L + 0.61 * W, y, { size: 8.4, color: WATER, w: 600, max: W * 0.25, fit: true }); pdf.text(b.lph == null ? '–' : b.lph < 500 ? 'Dry' : `${lphTxt(b.lph)} L/h`, R, y, { size: 8.4, align: 'right' });
      y += 15; pdf.line([[L, y - 1], [R, y - 1]], { lw: 0.5 }); y += 2;
    }
    y = pdf.text('Green: your bores. The rest are government test bores (CGWB), with the year drilled.', L, y + 2, { size: 7.4, color: MUTED, max: W }) + 16;
  }
  if (!gw?.picks) return;
  const series = yearLevels(gw);
  if (!series.length) return;
  y = title('Water level through the year', y);
  const all = series.flatMap(s => s[2]).filter(v => v != null), max = Math.max(...all), min = Math.min(...all), st = [1, 2, 5, 10, 20, 50, 100, 200].find(s => (max - min) / s <= 5) || 500, lo = Math.max(0, Math.floor(min / st) * st), hi = Math.ceil((max + 0.01) / st) * st, x0 = L + 30, xw = W - 34;
  let kx = L; for (const [n, c] of series) { pdf.dot(kx + 4, y + 6, 3, c); pdf.text(n, kx + 11, y, { size: 8 }); kx += pdf.width(n, 8) + 28; }
  y += 18; const h = Math.min(190, END - y - 40), Y = v => y + (h * (v - lo)) / (hi - lo), X = i => x0 + (xw * (i + 0.5)) / 12;
  for (let v = lo; v <= hi; v += st) { pdf.line([[x0, Y(v)], [R, Y(v)]], { lw: 0.6 }); pdf.text(`${v} ft`, x0 - 5, Y(v) - 5.5, { size: 7.6, color: MUTED, align: 'right' }); }
  MON.forEach((n, i) => pdf.text(n, X(i), y + h + 4, { size: 7.6, color: MUTED, align: 'center' }));
  for (const [, c, v] of series) {
    let part = []; const flush = () => { if (part.length > 1) pdf.line(part, { color: c, lw: 1.8 }); part.forEach(q => pdf.dot(...q, 2.4, c, '#fff', 0.8)); part = []; };
    v.forEach((d, i) => (d == null ? flush() : part.push([X(i), Y(d)]))); flush();
  }
  pdf.text('Depth below ground, typical of the last 3 years. Lower on the chart means deeper water.', L, y + h + 18, { size: 7.4, color: MUTED, max: W });
}
