// Water report for one point: the depths where water is likely to come in (Water 1, 2, 3), how deep to drill,
// casing, yield, salt and rock. Built from what was actually drilled: CGWB test borewells across India (where each
// struck water, its yield and salt; India-WRIS), groundwater quality stations (NWDP), and your own bores nearby,
// with the crack your bores share (compare.js) counted most.
// Data: data/bh/, one file per 1-degree square, built by tools/build_logs.py.
import { panel, esc, icon, $, $$, toast, shareOrDownload } from './ui.js';
import { haversine, fmtDist } from './geo.js';
import { estimateAt, profileInto } from './groundwater.js';
import { svgToPng } from './sketch.js';

const DIR = 'data/bh/', FT = 0.3048;
const R_KM = 40, MAX_B = 14;       // test bores used: the nearest 14 within 40 km
const STRIKE_KM = 15;              // their water depths only from within 15 km: farther off they say little
const OWN_M = 1000;                // your bores within 1 km
const TOL = 10;                    // a strike within ±10 m counts as "struck here too"
let indexP = null;
const cells = new Map();

function bhIndex() {
  indexP ||= fetch(`${DIR}index.json`).then(r => { if (!r.ok) throw new Error('Could not load test-bore data'); return r.json(); })
    .catch(e => { indexP = null; throw new Error(navigator.onLine ? e.message : 'Test-bore data needs internet the first time'); });
  return indexP;
}
function cell(k) {
  if (!cells.has(k)) {
    const p = bhIndex().then(ix => fetch(`${DIR}${k}.json?b=${ix.built}`)).then(r => { if (!r.ok) throw new Error('Could not load test-bore data'); return r.json(); });
    cells.set(k, p); p.catch(() => cells.delete(k));
  }
  return cells.get(k);
}
/** Test bores and quality stations within r km of a point, nearest first, each with .km. */
export async function logsNear(lat, lon, r = R_KM) {
  const ix = await bhIndex(), dy = r / 110.6, dx = r / (111.32 * Math.cos((lat * Math.PI) / 180)), keys = [];
  for (let y = Math.floor(lat - dy); y <= Math.floor(lat + dy); y++) for (let x = Math.floor(lon - dx); x <= Math.floor(lon + dx); x++) if (ix.cells[`${y}_${x}`]) keys.push(`${y}_${x}`);
  const parts = await Promise.all(keys.map(cell));
  const km = (a, b) => haversine([lat, lon], [a, b]) / 1000;
  const b = parts.flatMap(p => p.b).map(([la, lo, place, year, drill, hard, rock, lps, ec, cl, f, z, kind]) => ({ lat: la, lon: lo, place, year, drill, hard, rock, lps, ec, cl, f, z, kind, km: km(la, lo) }))
    .filter(x => x.km <= r).sort((a, c) => a.km - c.km);
  const q = parts.flatMap(p => p.q).map(([la, lo, ec, cl, f, no3, year, n]) => ({ lat: la, lon: lo, ec, cl, f, no3, year, n, km: km(la, lo) }))
    .filter(x => x.km <= r).sort((a, c) => a.km - c.km);
  return { b, q };
}

const wMed = (v, p = 0.5) => { // weighted quantile of [[value, weight]]
  const a = v.filter(([x, w]) => x != null && Number.isFinite(x) && w > 0).sort((x, y) => x[0] - y[0]);
  if (!a.length) return null;
  const tot = a.reduce((s, [, w]) => s + w, 0);
  let acc = 0;
  for (const [x, w] of a) { acc += w; if (acc >= p * tot) return x; }
  return a[a.length - 1][0];
};
const nearW = km => 1 / (1 + (km / 2) ** 2);   // a test bore 2 km away counts half as much as one here
// Salt of your own bores: TDS (ppm) is about 0.65 × EC (µS/cm); a taste alone gives a typical EC for its class
const TASTE_EC = { Sweet: 500, 'Slightly salty': 1200, Salty: 2400 };
const ownEc = r => (r.tds ? r.tds / 0.65 : TASTE_EC[r.taste] ?? null);
const saltOf = ec => (ec < 750 ? ['good', 'Sweet'] : ec < 1500 ? ['ok', 'Fair'] : ec < 3000 ? ['warn', 'Salty'] : ['bad', 'Very salty']);
const ownW = m => 6 / (1 + (m / 150) ** 2);     // your bore 150 m away counts 3 test bores next to the point

/**
 * The report: {sources:[{d, lo, hi, seen, of, own}], drill, casing, lph:{lo, mid, hi, n}, dry:{k, n}, ec, salt, drink,
 * rock, hard, summer, bores (for the drawing), used:{n, nearest, own, crack}} or null when nothing was drilled near.
 * `own`: your bore records near the point (bore.js nearbyRecords, metres); `crack`: compare.js crackAt.
 */
export async function reportAt(lat, lon, { own = [], crack = null } = {}) {
  const { b: all, q } = await logsNear(lat, lon);
  const tb = all.filter(x => x.drill || x.z.length || x.lps != null).slice(0, MAX_B).map(x => ({ ...x, w: nearW(x.km) }));
  const mine = own.filter(r => r.dist <= OWN_M && (r.depth || r.strikes?.length)).map(r => ({ code: r.code, m: r.dist, w: ownW(r.dist), depth: r.depth || Math.max(...r.strikes.map(s => s.d)), z: (r.strikes || []).map(s => s.d), lph: r.lph, dry: r.dry }));
  const ownY = own.filter(r => r.dist <= OWN_M && (r.lph != null || r.dry || ['working', 'seasonal'].includes(r.status))).map(r => ({ w: ownW(r.dist), lph: r.lph ?? null, dry: r.dry }));
  // Your bore at this very spot (within 15 m): what it struck is measured, not estimated
  const here = own.filter(r => r.dist <= 15).sort((a, b) => a.dist - b.dist)[0] || null;

  // Where water comes in: a smooth count of the strikes of every bore, by depth, each bore weighted by distance
  const maxD = Math.min(450, Math.max(180, ...tb.map(x => x.drill || 0), ...mine.map(x => x.depth)));
  const N = Math.ceil(maxD), dens = new Float64Array(N + 1);
  const add = (d, w, bw) => { for (let i = Math.max(0, Math.floor(d - 3 * bw)); i <= Math.min(N, Math.ceil(d + 3 * bw)); i++) dens[i] += w * Math.exp(-0.5 * ((i - d) / bw) ** 2); };
  const tz = tb.filter(x => x.km <= STRIKE_KM);
  for (const x of tz) for (const d of x.z) add(d, x.w / Math.sqrt(x.z.length), 6);
  for (const x of mine) for (const d of x.z) add(d, x.w / Math.sqrt(x.z.length), 4);
  if (crack) add(crack.d, 8, 4);
  const struckNear = (x, d) => x.z.some(s => Math.abs(s - d) <= TOL);
  const peaks = [];
  for (let i = 3; i < N; i++) if (dens[i] > 0 && dens[i] >= dens[i - 1] && dens[i] > dens[i + 1]) peaks.push(i);
  peaks.sort((a, c) => dens[c] - dens[a]);
  const picked = [];
  for (const p of peaks) {
    if (picked.length === 3) break;
    if (picked.some(x => Math.abs(x - p) < 15)) continue;
    const reach = tz.filter(x => (x.drill || 0) >= p - TOL), seen = reach.filter(x => struckNear(x, p));
    const ownSeen = mine.filter(x => struckNear(x, p)), byCrack = crack && Math.abs(crack.d - p) <= TOL;
    if (seen.length + ownSeen.length + (byCrack ? 1 : 0) < (mine.length || crack ? 1 : 2)) continue; // one far-off bore is not enough
    picked.push(p);
  }
  const sources = picked.sort((a, c) => a - c).map(p => {
    let lo = p, hi = p;
    while (lo > 0 && dens[lo - 1] >= dens[p] * 0.6) lo--;
    while (hi < N && dens[hi + 1] >= dens[p] * 0.6) hi++;
    const reach = tz.filter(x => (x.drill || 0) >= p - TOL);
    return { d: p, lo, hi, seen: reach.filter(x => struckNear(x, p)).length, of: reach.length,
      own: mine.filter(x => struckNear(x, p)).map(x => x.code).concat(crack && Math.abs(crack.d - p) <= TOL ? ['crack'] : []) };
  });

  // How deep to drill: past the deepest water, but not far past where bores here were drilled
  const deepest = sources.length ? sources[sources.length - 1].d : null;
  const usual = wMed([...tb.map(x => [x.drill, x.w]), ...mine.map(x => [x.depth, x.w])]);
  const drill = deepest ? Math.max(deepest + Math.max(10, deepest * 0.08), Math.min(usual || 0, deepest + 30)) : usual;

  // Hard rock from (casing goes a little into it)
  const hard = wMed(tb.map(x => [x.hard, x.w]));
  const casing = hard != null ? Math.ceil((hard + 3) / FT / 10) * 10 * FT : null;

  // Yield: test bores (litres a second) and your bores (litres an hour)
  const ys = [...tb.filter(x => x.lps != null).map(x => [x.lps * 3600, x.w]), ...ownY.filter(x => x.lph != null).map(x => [x.lph, x.w])];
  const lph = ys.length ? { lo: wMed(ys, 0.25), mid: wMed(ys), hi: wMed(ys, 0.75), n: ys.length } : null;
  const dryList = [...tb.filter(x => x.lps != null).map(x => x.lps < 0.15), ...ownY.map(x => x.dry || (x.lph != null && x.lph < 500))];
  const dry = dryList.length ? { k: dryList.filter(Boolean).length, n: dryList.length } : null;

  // Salt: the nearest quality stations within 25 km and the test bores' own samples
  const qs = [...q.filter(x => x.km <= 25).slice(0, 8).map(x => ({ ...x, w: nearW(x.km) })), ...tb.filter(x => x.ec).map(x => ({ ec: x.ec, f: x.f, cl: x.cl, w: x.w * 0.7 }))];
  // Your bores' salt counts far more than stations kilometres away; your bore right here is the answer
  const ownS = own.filter(r => r.dist <= OWN_M && ownEc(r) != null).map(r => ({ code: r.code, dist: r.dist, ec: ownEc(r), taste: !r.tds }));
  const ec = here && ownEc(here) != null ? ownEc(here) : wMed([...qs.map(x => [x.ec, x.w]), ...ownS.map(x => [x.ec, 2 * ownW(x.dist)])]);
  // Your bores close by that differ in salt draw on different water zones: salt between them can go either way
  const close = ownS.filter(x => x.dist <= 300), split = !(here && ownEc(here) != null) && close.length >= 2 && new Set(close.map(x => saltOf(x.ec)[1])).size > 1 ? close : null;
  const fl = wMed(qs.filter(x => x.f != null).map(x => [x.f, x.w])), no3 = wMed(qs.filter(x => x.no3 != null).map(x => [x.no3, x.w]));
  const salt = ec == null ? null : saltOf(ec);
  const drink = ec == null ? null : fl > 1.5 ? 'No – fluoride high' : no3 > 45 ? 'No – nitrate high' : ec > 3000 ? 'No – too salty' : ec > 780 ? 'Only if no better water' : 'Yes';

  // Rock: the commonest among the nearest five that name one
  const rocks = {};
  tb.filter(x => x.rock).slice(0, 5).forEach(x => { const k = x.rock.replace(/\s+/g, ' '); rocks[k] = (rocks[k] || 0) + x.w; });
  const rock = Object.entries(rocks).sort((a, c) => c[1] - a[1])[0]?.[0] || null;
  if (!tb.length && !mine.length && !ownY.length && ec == null) return null;

  let summer = null;
  try { const e = await estimateAt(lat, lon); summer = e ? (e.deep?.low ?? e.low) : null; } catch { /* offline */ }

  return {
    sources, drill, casing, hard, lph, dry, ec, salt, drink, fl, no3, rock, summer, dens: Array.from(dens), maxD: N, split,
    here: here && { code: here.code, depth: here.depth, z: (here.strikes || []).map(s => s.d).sort((a, b) => a - b), lph: here.lph, dry: here.dry, ec: ownEc(here), taste: here.tds ? null : here.taste, tds: here.tds },
    bores: [...mine.map(x => ({ own: true, code: x.code, dist: x.m, depth: x.depth, z: x.z, lph: x.lph })),
      ...tb.slice(0, 8).map(x => ({ code: x.place, dist: x.km * 1000, depth: x.drill, hard: x.hard, z: x.z, lph: x.lps != null ? x.lps * 3600 : null }))],
    used: { n: tb.length, nearest: tb[0]?.km ?? null, own: new Set([...mine.map(x => x.code), ...ownS.map(x => x.code)]).size, crack, strikes: tz.length },
  };
}

/* ---------- Showing it ---------- */
const ftm = m => `${Math.round(m / FT)} ft`;
const both = m => `${Math.round(m / FT)} ft <span class="muted">(${Math.round(m)} m)</span>`;
const lphTxt = v => (v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${Math.round(v / 50) * 50}`);

/** Depth drawing: water chance down the left, the bores used side by side on the right, deepest first rows match. */
export function reportSvg(r, { title = '' } = {}) {
  const W = 360, top = title ? 74 : 30, H = top + 430, bot = 26, ph = H - top - bot;
  const dmax = Math.max(r.maxD, ...(r.bores.map(b => b.depth || 0))) * 1.02;
  const Y = d => top + (Math.min(d, dmax) / dmax) * ph, f1 = v => v.toFixed(1);
  const cw = 88, cx = 40, peak = Math.max(1e-9, ...r.dens);
  // Chance curve
  let path = `M${cx},${top}`;
  r.dens.forEach((v, i) => { if (i % 2 === 0) path += ` L${f1(cx + (v / peak) * cw)},${f1(Y(i))}`; });
  path += ` L${cx},${f1(Y(r.maxD))} Z`;
  const bands = r.sources.map((s, i) => `<rect x="${cx}" y="${f1(Y(s.lo))}" width="${cw}" height="${f1(Math.max(3, Y(s.hi) - Y(s.lo)))}" fill="#0369a1" fill-opacity=".18"/>
    <line x1="${cx}" x2="${cx + cw}" y1="${f1(Y(s.d))}" y2="${f1(Y(s.d))}" stroke="#0369a1" stroke-width="1.6"/>
    <circle cx="${cx + cw - 9}" cy="${f1(Y(s.d))}" r="8" fill="#0369a1"/><text x="${cx + cw - 9}" y="${f1(Y(s.d) + 4)}" font-size="10.5" font-weight="700" fill="#fff" text-anchor="middle">${i + 1}</text>
    <text x="${cx + 4}" y="${f1(Y(s.d) - 4)}" font-size="10" font-weight="700" fill="#0c4a6e">${ftm(s.d)}</text>`).join('');
  // Depth axis
  const step = [50, 100, 200].find(s => dmax / FT / s <= 9) || 200, ticks = [];
  for (let v = 0; v * FT <= dmax; v += step) ticks.push(`<line x1="${cx - 4}" x2="${W - 4}" y1="${f1(Y(v * FT))}" y2="${f1(Y(v * FT))}" stroke="#0f172a" stroke-opacity=".08"/><text x="${cx - 6}" y="${f1(Y(v * FT) + 3.5)}" font-size="9.5" text-anchor="end" fill="#64748b">${v}</text>`);
  const drill = r.drill ? `<line x1="${cx}" x2="${W - 4}" y1="${f1(Y(r.drill))}" y2="${f1(Y(r.drill))}" stroke="#b91c1c" stroke-width="1.4" stroke-dasharray="5 3"/><text x="${cx + 4}" y="${f1(Y(r.drill) + 12)}" font-size="9.5" font-weight="700" fill="#b91c1c">Drill to ${ftm(r.drill)}</text>` : '';
  const summer = r.summer ? `<line x1="${cx}" x2="${cx + cw}" y1="${f1(Y(r.summer))}" y2="${f1(Y(r.summer))}" stroke="#c2410c" stroke-width="1.2"/><text x="${cx + 4}" y="${f1(Y(r.summer) - 3)}" font-size="9" fill="#c2410c">summer level</text>` : '';
  // Bores side by side
  const bs = r.bores.slice(0, 8), x0 = cx + cw + 22, gap = Math.min(28, (W - 8 - x0) / Math.max(1, bs.length));
  const cols = bs.map((b, i) => {
    const x = x0 + i * gap + gap / 2, yb = Y(b.depth || 0), c = b.own ? '#15803d' : '#475569';
    const hard = b.hard ? `<rect x="${f1(x - 4)}" y="${top}" width="8" height="${f1(Y(b.hard) - top)}" fill="#d6b98a"/>` : '';
    const strikes = b.z.filter(d => d <= dmax).map(d => `<rect x="${f1(x - 7)}" y="${f1(Y(d) - 2)}" width="14" height="4" rx="1.5" fill="#0284c7"/>`).join('');
    const dist = b.dist >= 1000 ? `${(b.dist / 1000).toFixed(b.dist < 9500 ? 1 : 0)}k` : `${Math.round(b.dist)}m`;
    return `${b.depth ? `<rect x="${f1(x - 4)}" y="${top}" width="8" height="${f1(yb - top)}" fill="#e5e7eb" stroke="${c}" stroke-width="1"/>` : ''}${hard}${strikes}
      <text x="${f1(x)}" y="${top - 6}" font-size="8.5" text-anchor="middle" fill="${c}" font-weight="600">${b.own ? esc(b.code).slice(0, 5) : dist}</text>
      ${b.lph != null ? `<text x="${f1(x)}" y="${H - bot + 12}" font-size="8.5" text-anchor="middle" fill="${b.lph < 500 ? '#b91c1c' : '#0c4a6e'}">${b.lph < 500 ? 'dry' : lphTxt(b.lph)}</text>` : ''}`;
  }).join('');
  const head = title ? `<text x="8" y="20" font-size="14" font-weight="700" fill="#0f172a">${esc(title)}</text>
    <text x="8" y="38" font-size="11" fill="#0f172a">${r.sources.map((s, i) => `Water ${i + 1}: ${ftm(s.d)}`).join(' · ') || 'No clear water depth'}</text>
    <text x="8" y="54" font-size="11" fill="#0f172a">${[r.drill && `Drill ${ftm(r.drill)}`, r.lph && `${lphTxt(r.lph.mid)} L/h`, r.salt && `${r.salt[1]} (EC ${Math.round(r.ec)})`, r.casing && `Casing ${ftm(r.casing)}`].filter(Boolean).join(' · ')}</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" role="img" aria-label="Water depths: ${esc(r.sources.map(s => ftm(s.d)).join(', '))}">
    <rect width="${W}" height="${H}" fill="#fff"/>${head}
    <text x="${cx - 6}" y="${top - 6}" font-size="9.5" text-anchor="end" fill="#64748b">ft</text>
    <text x="${cx + cw / 2}" y="${top - 6}" font-size="9.5" text-anchor="middle" fill="#0c4a6e" font-weight="700">Water chance</text>
    ${ticks.join('')}<path d="${path}" fill="#bae6fd" stroke="#0284c7" stroke-width="1"/>${bands}${summer}
    <line x1="${x0 - 8}" x2="${x0 - 8}" y1="${top - 14}" y2="${H - bot}" stroke="#cbd5e1"/>
    ${cols}${drill}
    <text x="${x0}" y="${H - 4}" font-size="8.5" fill="#64748b">Bores used: top = distance, bottom = L/h, blue = water</text>
  </svg>`;
}

function tableHtml(r) {
  const row = (k, v, s = '') => `<tr><th>${k}</th><td>${v}</td><td class="muted">${s}</td></tr>`;
  const srcs = r.sources.map((s, i) => row(`Water ${i + 1}`, both(s.d),
    [s.own.length && (s.own.includes('crack') ? 'your crack' : s.own.join(', ')), s.of && `${s.seen} of ${s.of} bores`].filter(Boolean).join(' · '))).join('');
  const h = r.here, mine = h && [h.z.length && row('Your bore', `water at ${h.z.map(ftm).join(', ')}`, 'your record'), h.depth && row('Drilled to', both(h.depth), 'your record'),
    (h.lph != null || h.dry) && row('It gives', h.dry ? 'Dry' : `${Math.round(h.lph).toLocaleString('en-IN')} L/h`, 'your record'),
    h.ec != null && row('Its water', `<span class="tag ${saltOf(h.ec)[0]}">${h.taste ? esc(h.taste) : saltOf(h.ec)[1]}</span>`, h.tds ? `TDS ${h.tds} ppm` : 'your record')].filter(Boolean).join('');
  return `<table class="gw-table rep"><tbody>
    ${mine ? `${mine}<tr class="grp"><th colspan="3">Estimate for this spot</th></tr>` : ''}
    ${srcs || row('Water', `<span class="muted">${r.used.strikes ? 'no clear depth' : `no test bore within ${STRIKE_KM} km`}</span>`)}
    ${r.drill ? row('Drill to', `<b>${both(r.drill)}</b>`) : ''}
    ${r.casing ? row('Casing', both(r.casing), r.hard != null ? `rock from ${ftm(r.hard)}` : '') : ''}
    ${r.lph ? row('Water', `<b>${Math.round(r.lph.mid).toLocaleString('en-IN')} L/h</b>`, `${lphTxt(r.lph.lo)}–${lphTxt(r.lph.hi)} · ${r.lph.n} bores`) : ''}
    ${r.dry ? row('Dry bores', `${r.dry.k} of ${r.dry.n}`, r.dry.k / r.dry.n > 0.3 ? 'risky spot' : '') : ''}
    ${r.salt ? row('Salt', r.split ? '<span class="tag warn">Sweet or salty</span>' : `<span class="tag ${r.salt[0]}">${r.salt[1]}</span>`, r.split ? 'your bores near differ' : `EC ${Math.round(r.ec)} µS/cm`) : ''}
    ${r.drink ? row('Drinking', r.drink) : ''}
    ${r.summer ? row('Summer level', both(r.summer)) : ''}
    ${r.rock ? row('Rock', esc(r.rock)) : ''}
  </tbody></table>`;
}

/**
 * Opens the report for a point: where water comes in (drilled bores), then where it stands (wells nearby).
 * `own`/`crack`: see reportAt. `profile`: options for the levels part (groundwater.js profileInto).
 * `onCompare`: shows a button that compares this point with sites nearby.
 */
export async function openReport(lat, lon, { title = 'Water report', own = [], crack = null, profile = {}, onCompare } = {}) {
  const pn = panel({ title, body: '<div class="loading"><span class="spinner"></span> Reading drilled bores nearby…</div>',
    foot: `${onCompare ? `<button class="btn" data-a="cmp">${icon('chart')} Compare sites</button>` : ''}<button class="btn water" data-a="share" disabled>${icon('share')} Share</button>` });
  if (onCompare) $('[data-a="cmp"]', pn.el).onclick = () => onCompare(pn);
  let r;
  try { r = await reportAt(lat, lon, { own, crack }); } catch (err) { r = { err }; }
  const u = r?.used;
  pn.body.innerHTML = `${r?.err ? `<p class="note warn">${esc(r.err.message)}</p>` : !r
    ? `<p class="note">No government test bore or water sample within ${R_KM} km. Add your own bores nearby (with the depths where water came in) for a report.</p>`
    : `${tableHtml(r)}
    <div class="gw-profile">${reportSvg(r)}</div>
    ${r.split ? `<p class="note">Your bores close by differ in salt: they draw on different water zones, so salt between them can go either way.${r.split.map(x => ` <span class="s">${esc(x.code)} – ${saltOf(x.ec)[1]}</span>`).join('')}</p>` : ''}
    <p class="small muted">${u.n ? `From ${u.n} govt test bore${u.n > 1 ? 's' : ''} (nearest ${fmtDist(u.nearest * 1000)}).` : 'No govt test bore near.'}${u.own ? ` Also ${u.own} of your bores.` : ''}${u.crack ? ` Your bores share a crack at ${ftm(u.crack.d)}.` : ''} Water depths are where bores here struck water: each can be ±10 m off at your spot. Record where water comes in to sharpen it.</p>`}
    <div class="section-title">Where water stands</div><div class="rep-levels"></div>`;
  profileInto($('.rep-levels', pn.body), lat, lon, { ...profile, bores: own.filter(x => x.depth), fold: true, close: () => pn.close() });
  if (!r || r.err) return;
  const sh = $('[data-a="share"]', pn.el);
  sh.disabled = false;
  sh.onclick = async () => {
    try {
      const svg = reportSvg(r, { title }), file = await svgToPng(svg, 'water-report.png', 1080, Math.round(1080 * (74 + 430) / 360));
      shareOrDownload({ title, text: `${title}: ${r.sources.map((s, i) => `water ${i + 1} at ${ftm(s.d)}`).join(', ')}${r.drill ? `; drill to ${ftm(r.drill)}` : ''}${r.lph ? `; ~${Math.round(r.lph.mid)} L/h` : ''}`, file });
    } catch { toast('Could not make the image'); }
  };
}

/* ---------- Sites side by side ---------- */
/**
 * Compares sites: `sites` = [{label, lat, lon, own, crack, clue}] (clue: the groundwater-map point, or a promise of it).
 * Rows where one site is clearly better are marked. Government test bores are kilometres apart, so for sites close
 * together their rows come out the same; then the map score, crack lines and your own bores tell the sites apart.
 */
export async function openSitesCompare(sites, { title = 'Compare sites', onOpen, onBore } = {}) {
  const pn = panel({ title, body: '<div class="loading"><span class="spinner"></span> Working out each site…</div>' });
  const rs = await Promise.all(sites.map(async s => {
    const [r, clue] = await Promise.all([reportAt(s.lat, s.lon, { own: s.own, crack: s.crack }).catch(() => null), Promise.resolve(s.clue).catch(() => null)]);
    const near = (s.own || []).filter(x => x.dist > 3).sort((a, b) => a.dist - b.dist)[0] || null; // the nearest other bore of yours
    return { s, r, clue, near };
  }));
  const n = rs.length;
  // better: 'hi' or 'lo'; gap: the least difference that means something (smaller ones are not marked)
  // f gives a number, or {v, rec: from your record, txt: how to show it}
  const val = (f, fmt, better, gap = 0) => {
    const o = rs.map(x => { try { const r = f(x); return r == null ? null : typeof r === 'object' ? r : { v: r }; } catch { return null; } });
    const v = o.map(x => x?.v ?? null), anyRec = o.some(x => x?.rec);
    const nums = v.filter(x => x != null), hi = Math.max(...nums), lo = Math.min(...nums);
    const best = better && nums.length >= 2 && hi - lo > gap ? (better === 'hi' ? hi : lo) : null;
    const good = x => best != null && Math.abs(x - best) <= gap / 2;
    // One cell for all when they match, or differ by less than means anything (then shown as a range)
    const one = !anyRec && nums.length === n && (new Set(nums.map(x => fmt(x))).size === 1 || (gap > 0 && hi - lo <= gap));
    const span = fmt(lo) === fmt(hi) ? fmt(lo) : `<span class="s">${fmt(lo)}</span> – <span class="s">${fmt(hi)}</span>`;
    const cell = x => (x == null ? '<td class="muted">–</td>' : `<td class="${[good(x.v) && 'best', x.rec && 'rec'].filter(Boolean).join(' ')}">${x.txt ?? fmt(x.v)}${x.rec ? ' <span class="ico">✓</span>' : ''}</td>`);
    return { cells: one ? [`<td class="same" colspan="${n}">${span}</td>`] : o.map(cell), same: one, any: nums.length > 0, rec: anyRec, txt: span };
  };
  // Your bores at and around each site: what they did is the one thing here measured at the spot
  const BST = { working: 'Working', low: 'Low yield', seasonal: 'Seasonal', dry: 'Dry', abandoned: 'Abandoned' };
  const tasteOf = r => (r.tds ? `TDS ${Math.round(r.tds)}` : r.taste ? esc(r.taste) : '');
  const boreTxt = (r, d) => [BST[r.status] ? `<span class="s">${BST[r.status]}</span>` : '', tasteOf(r) && `<span class="s">${tasteOf(r)}</span>`, d ? `<span class="s">${Math.round(r.dist)} m</span>` : ''].filter(Boolean).join(' · ');
  const boreRow = (pick, near) => {
    const t = rs.map(x => { const r = pick(x); return r ? boreTxt(r, near) : null; });
    if (!t.some(Boolean)) return null;
    return { any: true, cells: t.map(s => (s ? `<td class="rec">${s}</td>` : '<td class="muted">–</td>')) };
  };
  const ownOf = x => (x.s.own || []).filter(r => BST[r.status]);
  const atSite = boreRow(x => ownOf(x).find(r => r.dist <= 15), false);
  const around = boreRow(x => ownOf(x).filter(r => r.dist > 15 && r.dist <= 100).sort((a, b) => a.dist - b.dist)[0], true);
  const acres = ha => { const a = ha * 2.471; return `${a < 250 ? Math.round(a) : Math.round(a / 10) * 10} acres`; };
  // What the ground itself says at each spot: these change over tens of metres. Tested on 3,195 government test bores in hard
  // rock (pairs of bores within 6 km): ground height, lowness, land draining in and crack-line distance did not tell
  // which bore struck water shallower, gave more or ran dry. So they are shown, but not marked better.
  const spot = [
    ['Map score', val(x => x.clue?.score, v => `${v}/100`, 'hi', 2)],
    ['Summer green', val(x => x.clue?.green, v => (v >= 0.42 ? 'Green' : v >= 0.28 ? 'Part green' : 'Dry') + ` ${Math.round(v * 100)}`, 'hi', 0.03)],
    ['Ground height', val(x => x.clue?.h, v => `${Math.round(v)} m`, null, 1)],
    ['Lower than around', val(x => x.clue?.low, v => `${v >= 0 ? '' : '−'}${Math.abs(v).toFixed(1)} m`, null, 0.5)],
    ['Land draining in', val(x => (x.clue?.ha != null ? Math.log10(1 + x.clue.ha) : null), v => acres(10 ** v - 1), null, 0.3)],
    ['Slope', val(x => (rs.some(y => y.clue?.slope > 3) ? x.clue?.slope : null), v => `${Math.round(v)}°`, null, 2)],
    ['Crack line', val(x => (x.clue?.crack && x.clue.crack.d < 1000 ? x.clue.crack.d : null), v => `${Math.round(v / 10) * 10} m`, null, 40)],
    ['Crack crossing', val(x => (x.clue?.cross && x.clue.cross.d < 1000 ? x.clue.cross.d : null), v => `${Math.round(v / 10) * 10} m`, null, 40)],
    ['Your crack', val(x => x.s.crack?.d, ftm)],
    ['Bore here', atSite],
    ['Bore nearby', around || val(x => x.near?.dist, v => `${Math.round(v)} m`)],
  ].filter(([, v]) => v?.any);
  // From government bores kilometres away: for sites close together these come out the same
  // A site that is one of your bores shows what it struck, gave and tastes like (✓); the rest from govt bores
  const hz = (x, k) => (x.r?.here?.z.length ? (x.r.here.z[k] != null ? { v: x.r.here.z[k], rec: true } : null) : x.r?.sources[k]?.d);
  const area = [
    ['Water 1', val(x => hz(x, 0), ftm)],
    ['Water 2', val(x => hz(x, 1), ftm)],
    ['Water 3', val(x => hz(x, 2), ftm)],
    ['Drill to', val(x => (x.r?.here?.depth ? { v: x.r.here.depth, rec: true } : x.r?.drill), ftm)],
    ['Water', val(x => (x.r?.here?.dry ? { v: 0, rec: true, txt: 'Dry' } : x.r?.here?.lph != null ? { v: x.r.here.lph, rec: true } : x.r?.lph?.mid), v => `${lphTxt(v)} L/h`, 'hi', 500)],
    ['Dry bores', val(x => (x.r?.dry ? x.r.dry.k / x.r.dry.n : null), v => `${Math.round(v * 100)}%`, 'lo', 0.1)],
    ['Salt', val(x => {
      if (x.r?.here?.ec != null) return { v: x.r.here.ec, rec: true, txt: x.r.here.taste ? esc(x.r.here.taste) : `${saltOf(x.r.here.ec)[1]} ${Math.round(x.r.here.ec)}` };
      if (x.r?.split) return { v: x.r.ec, txt: 'Sweet or salty' };
      // only a bore of yours some way off says: water zones change over tens of metres, so it is a guess
      const nb = (x.s.own || []).filter(r => r.dist > 15 && r.dist <= 300 && (r.tds || r.taste)).sort((a, b) => a.dist - b.dist)[0];
      return nb && x.r?.ec != null ? { v: x.r.ec, txt: `<span class="s">${saltOf(x.r.ec)[1]}?</span> <span class="s">${esc(nb.code)} ${Math.round(nb.dist)} m</span>` } : x.r?.ec;
    }, v => `${saltOf(v)[1]} ${Math.round(v)}`, 'lo', 150)],
    ['Summer level', val(x => x.r?.summer, ftm, 'lo', 3)],
  ].filter(([, v]) => v.any);
  const allSame = area.length && area.every(([, v]) => v.same), anyRec = area.some(([, v]) => v.rec);
  // Your bores at or within 100 m of the sites with nothing recorded yet that would tell the sites apart
  const bareM = new Map();
  for (const x of rs) for (const r of ownOf(x)) if (r.dist <= 100 && !r.depth && !r.strikes?.length && !r.tds && !r.taste) bareM.set(r.id, r.code || r.name);
  const bare = [...bareM];
  const ranked = rs.map((x, i) => ({ i, sc: x.clue?.score ?? null })).filter(x => x.sc != null).sort((a, b) => b.sc - a.sc);
  // The sites within 3 points of the best, and why they lead: the part of the map score where they are most ahead of the rest
  const WHY = { green: 'greener in summer', crack: 'nearer a crack line', land: 'lower ground, more land drains to it', form: 'rock weathered deeper' };
  let verdict = '';
  if (ranked.length >= 2) {
    const topI = ranked.filter(x => x.sc >= ranked[0].sc - 3).map(x => x.i), rest = ranked.filter(x => !topI.includes(x.i)).map(x => x.i);
    const mean = (ids, k) => ids.reduce((s, i) => s + (rs[i].clue.parts?.[k] ?? 0), 0) / ids.length;
    const part = Object.keys(WHY).map(k => [k, mean(topI, k) - mean(rest, k)]).sort((p, q) => q[1] - p[1])[0];
    verdict = !rest.length ? '<p class="pc-line">The map scores are within 3 points: too close to choose by the map alone.</p>'
      : `<p class="pc-line">Best on the map: <b>${esc(topI.map(i => rs[i].s.label).join(', '))}</b> (${WHY[part[0]]}).</p>`;
  }
  const rowsHtml = list => list.map(([k, v]) => `<tr><th>${k}</th>${v.cells.join('')}</tr>`).join('');
  pn.body.innerHTML = `<div class="cmp-wrap"><table class="gw-table cmp-rep"><thead><tr><th></th>${rs.map((x, i) => `<th><button class="linkish" data-open="${i}">${esc(x.s.label)}</button></th>`).join('')}</tr></thead>
    <tbody>${rowsHtml(spot)}
    ${area.length && !allSame ? `<tr class="grp"><th colspan="${n + 1}">${anyRec ? '✓ = your bore\'s record. The rest from govt bores.' : 'From govt bores, km away'}</th></tr>${rowsHtml(area)}` : ''}</tbody></table></div>
    ${verdict}
    ${allSame ? `<div class="cmp-area"><p><b>Depth, water and salt: no answer per site yet.</b> Govt bores are km away, so they give one figure for the whole area:</p>
      <p class="cmp-area-v">${area.map(([k, v]) => `<span><span class="s">${k}</span> <b>${v.txt}</b></span>`).join('')}</p>
      <p>That cannot tell sites 100 m apart. Only what was struck at or next to each site can.</p></div>` : `<div class="gw-profile">${compareSvg(rs)}</div>`}
    ${bare.length ? `<div class="note"><p>Not recorded yet: depth, where water came in, taste or TDS. Fill one in and that site shows its own here.</p>
      <div class="row">${bare.map(([id, c]) => `<button class="btn small" data-bore="${esc(id)}">${icon('edit')} ${esc(c)}</button>`).join('')}</div></div>` : ''}
    <p class="small muted">Green = better. Tap a site's name for its full report.</p>`;
  $$('[data-open]', pn.body).forEach(b => { b.onclick = () => onOpen?.(rs[+b.dataset.open].s, pn); });
  $$('[data-bore]', pn.body).forEach(b => { b.onclick = () => onBore?.(b.dataset.bore, pn); });
}

/** One column per site: water depths 1–3 as bands, drill depth, and your crack. */
function compareSvg(rs) {
  const W = 360, top = 30, H = 330, ph = H - top - 22;
  const dmax = Math.max(60, ...rs.map(x => (x.r?.drill || 0) * 1.05), ...rs.map(x => (x.s.crack?.d || 0) * 1.1));
  const Y = d => top + (d / dmax) * ph, f1 = v => v.toFixed(1), cx = 36, cw = (W - cx - 6) / rs.length;
  const step = [50, 100, 200].find(s => dmax / FT / s <= 8) || 200, ticks = [];
  for (let v = 0; v * FT <= dmax; v += step) ticks.push(`<line x1="${cx}" x2="${W - 4}" y1="${f1(Y(v * FT))}" y2="${f1(Y(v * FT))}" stroke="#0f172a" stroke-opacity=".08"/><text x="${cx - 5}" y="${f1(Y(v * FT) + 3.5)}" font-size="9.5" text-anchor="end" fill="#64748b">${v}</text>`);
  const cols = rs.map((x, i) => {
    const m = cx + i * cw + cw / 2, wd = Math.min(46, cw * 0.6), r = x.r;
    const bands = (r?.sources || []).map((s, j) => `<rect x="${f1(m - wd / 2)}" y="${f1(Y(s.lo))}" width="${f1(wd)}" height="${f1(Math.max(4, Y(s.hi) - Y(s.lo)))}" rx="2" fill="#0284c7" fill-opacity=".75"/>
      <text x="${f1(m)}" y="${f1((Y(s.lo) + Y(s.hi)) / 2 + 3.5)}" font-size="9.5" font-weight="700" fill="#fff" text-anchor="middle">${j + 1}</text>`).join('');
    const drill = r?.drill ? `<line x1="${f1(m - wd / 2 - 4)}" x2="${f1(m + wd / 2 + 4)}" y1="${f1(Y(r.drill))}" y2="${f1(Y(r.drill))}" stroke="#b91c1c" stroke-width="2"/>` : '';
    const own = (r?.here?.z || []).map(d => `<rect x="${f1(m - wd / 2 - 5)}" y="${f1(Y(d) - 2.5)}" width="${f1(wd + 10)}" height="5" rx="2" fill="#0c4a6e"/>`).join('');
    const crack = x.s.crack ? `<path d="M${f1(m - wd / 2 - 6)},${f1(Y(x.s.crack.d))} l6,-3 l6,6 l6,-6 l6,6 l6,-6 l6,6 l6,-3" stroke="#15803d" stroke-width="2" fill="none"/>` : '';
    return `<rect x="${f1(m - wd / 2)}" y="${top}" width="${f1(wd)}" height="${f1(Y(r?.drill || dmax) - top)}" fill="#f1f5f9" stroke="#cbd5e1"/>${bands}${own}${drill}${crack}
      <text x="${f1(m)}" y="${top - 8}" font-size="10" font-weight="700" text-anchor="middle" fill="#0f172a">${esc(x.s.label).slice(0, 10)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" role="img" aria-label="Water depths at each site">
    <rect width="${W}" height="${H}" fill="#fff"/><text x="${cx - 5}" y="${top - 8}" font-size="9.5" text-anchor="end" fill="#64748b">ft</text>
    ${ticks.join('')}${cols}
    <text x="${cx}" y="${H - 6}" font-size="9" fill="#64748b">Blue = water 1–3 · dark = your bore struck · red = drill to · green = your crack</text>
  </svg>`;
}
