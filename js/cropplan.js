// Crop planner: which crops this bore can water, how many acres, and the best month to sow. Nothing to fill in.
// Water each month: the low-water outlook (the pump analysis run at the level expected in each of the next 12 months).
// What a crop takes each day: crop factor (FAO-56 tables 11 and 12: stage lengths, Kc at start, middle and end) ×
// usual crop water use (ET0) of the month here, less the usual rain the soil keeps (FAO effective rain), by drip
// (paddy by flooding, with water lost into the ground). Acres: the bore's water in each month of the season over what
// one acre takes then; the tightest month sets the answer. Salt: the bore's own TDS or taste, else the water report's
// estimate, against FAO-29 salt tolerance (soil salt taken as 1.5 × water salt, the FAO rule for usual leaching).
import { resultPanel, esc, $$ } from './ui.js';
import { outlook } from './lowwater.js';
import { usualMonths } from './weather.js';

const ACRE = 4047, DRIP = 0.9, FLOOD = 0.8, PERC = 4, PREP = 150; // paddy: mm a day lost into the ground; mm to puddle the field
const M = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// name, days in each stage [start, growing, middle, end] (none: all year), Kc [start, middle, end], salt [ECe where yield starts to fall (dS/m), % lost per dS/m] or a class only
const CROPS = [
  ['Groundnut', [25, 35, 45, 25], [0.4, 1.15, 0.6], [3.2, 29]],
  ['Paddy', [30, 30, 60, 30], [1.05, 1.2, 0.75], [3.0, 12]],
  ['Maize', [20, 35, 40, 30], [0.3, 1.2, 0.35], [1.7, 12]],
  ['Cotton', [30, 50, 60, 55], [0.35, 1.18, 0.6], [7.7, 5.2]],
  ['Tomato', [30, 40, 40, 25], [0.6, 1.15, 0.8], [2.5, 9.9]],
  ['Chilli', [30, 35, 40, 20], [0.6, 1.05, 0.9], [1.5, 14]],
  ['Onion', [15, 25, 70, 40], [0.7, 1.05, 0.75], [1.2, 16]],
  ['Brinjal', [30, 40, 40, 20], [0.6, 1.05, 0.9], [1.1, 6.9]],
  ['Tapioca', [20, 40, 90, 60], [0.3, 0.8, 0.3], 'MS'],
  ['Sugarcane', [30, 50, 180, 60], [0.4, 1.25, 0.75], [1.7, 5.9]], // ratoon, tropics
  ['Banana', null, [1.2], 'S'], // its peak all year: plants of every age stand in one field
  ['Coconut', null, null, 'MT'], // widely spaced: water goes to the palm, not the whole acre (PALM below)
  ['Fodder grass', null, [1.0], [6.9, 6.4]], // Bermuda hay, average of cuttings
];
// Coconut by drip, TNAU schedule: litres a palm a day (March–September, October–February), 70 palms an acre
const PALM = m => 70 * (m >= 2 && m <= 8 ? 80 : 50);
// Where a class-only crop stands (FAO-29 figure A1.1): the soil salt up to which it gives its full yield
const CLASS = { S: 1.3, MS: 3, MT: 6, T: 10 };
const TASTE_EC = { Sweet: 500, 'Slightly salty': 1200, Salty: 2400 };

/** Rain the soil keeps from a month's rain (FAO, Brouwer & Heibloem 1986), mm. */
const effRain = P => Math.max(0, P > 75 ? 0.8 * P - 25 : 0.6 * P - 10);
/** The crop factor on day t of a crop with stages L and factors K. */
function kcAt(t, L, K) {
  if (!L) return K[0];
  const [a, b, c] = [L[0], L[0] + L[1], L[0] + L[1] + L[2]];
  return t < a ? K[0] : t < b ? K[0] + ((K[1] - K[0]) * (t - a)) / L[1] : t < c ? K[1] : K[1] + ((K[2] - K[1]) * (t - c)) / L[3];
}
const daysIn = m => [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];

/** One crop sown at the start of month `s` (0 = this month, `ms[i]` the outlook): acres it can carry and its tightest month. */
function plan(crop, s, ms, u) {
  const [, L, K] = crop, paddy = crop[0] === 'Paddy', len = L ? L.reduce((a, b) => a + b, 0) : 365;
  const need = new Map(); // month index ahead → [litres an acre, days]
  for (let t = 0, d = 0, i = s; t < len; t++) {
    const m = ms[i % 12].m, mm = K && kcAt(t, L, K) * u.et0[m] - effRain(u.rain[m]) / 30.4 + (paddy ? PERC + (t < 15 ? PREP / 15 : 0) : 0);
    const L1 = K ? (Math.max(0, mm) * ACRE) / (paddy ? FLOOD : DRIP) : PALM(m), o = need.get(i % 12) || [0, 0];
    need.set(i % 12, [o[0] + L1, o[1] + 1]);
    if (++d >= daysIn(m)) { d = 0; i++; }
  }
  let acres = Infinity, tight = null, total = 0;
  for (const [i, [sum, n]] of need) {
    total += sum;
    const a = sum / n > 0 ? ms[i].water / (sum / n) : Infinity;
    if (a < acres) { acres = a; tight = i; }
  }
  return { s, acres: acres === Infinity ? null : acres, tight, total, len };
}

/** Salt: [fit (ok, some, bad), % yield lost or null]. ec in µS/cm. */
function saltFit(crop, ec) {
  if (ec == null) return null;
  const ece = (ec / 1000) * 1.5, t = crop[3];
  if (Array.isArray(t)) { const loss = Math.max(0, Math.min(100, t[1] * (ece - t[0]))); return [loss < 10 ? 'ok' : loss < 25 ? 'some' : 'bad', Math.round(loss)]; }
  const lim = CLASS[t];
  return [ece <= lim ? 'ok' : ece <= lim * 1.6 ? 'some' : 'bad', null];
}

async function saltHere(at) {
  const w = at.w;
  if (w?.tds) return { ec: w.tds / 0.65, from: `${esc(w.code)}'s TDS ${Math.round(w.tds)}` };
  if (w?.taste && TASTE_EC[w.taste]) return { ec: TASTE_EC[w.taste], from: `${esc(w.code)} tastes ${esc(w.taste.toLowerCase())}` };
  try {
    const [{ reportAt }, { ownFacts }] = await Promise.all([import('./report.js'), import('./bore.js')]);
    const r = await reportAt(at.lat, at.lon, { own: await ownFacts(at.lat, at.lon, w?.id) });
    if (r?.split) return null; // your bores close by differ: no honest guess
    return r?.ec != null ? { ec: r.ec, from: 'estimated from bores nearby: test the water to be sure', guess: true } : null;
  } catch { return null; }
}

export const ac = a => (a == null ? '–' : a >= 10 ? `${Math.round(a)} ac` : a >= 1 ? `${a.toFixed(1)} ac` : `${Math.round(a * 100)} cents`);
const lakh = l => `${(l / 1e5).toFixed(l < 1e6 ? 1 : 0)} lakh L`;
const SALT = { ok: ['g', 'Salt OK'], some: ['a', 'Some loss'], bad: ['r', 'Too salty'] };

/** Every crop worked out for a bore or a planned one, the best first: {o, u, salt, ms, rows, rank}; no rows when there is no water. */
export async function cropRows(at) {
  const [o, u, salt] = await Promise.all([outlook(at), usualMonths(at.lat, at.lon), saltHere(at)]), ms = o.months;
  const rows = Math.max(...ms.map(x => x.water)) ? CROPS.map(c => {
    const now = plan(c, 0, ms, u), all = c[1] ? Array.from({ length: 12 }, (_, s) => plan(c, s, ms, u)) : [now];
    const best = all.reduce((a, x) => ((x.acres ?? 0) > (a.acres ?? 0) + 0.005 ? x : a));
    return { c, now, best, fit: saltFit(c, salt?.ec) };
  }) : [];
  rows.sort((a, b) => rank(a) - rank(b) || (b.best.acres ?? 0) - (a.best.acres ?? 0));
  return { o, u, salt, ms, rows };
}
export const rank = r => (r.fit?.[0] === 'bad' ? 2 : r.fit?.[0] === 'some' ? 1 : 0);

export function openCropPlan(at) {
  return resultPanel(`Crop planner · ${at.label}`, async el => {
    const { o, u, salt, ms, rows } = await cropRows(at);
    if (!rows.length) {
      el.innerHTML = `<div class="wt-v pt-f warn"><b>No water to plan with</b><div>The pump analysis finds no water from this bore in any month.</div></div><p class="small muted">${o.bore.line}</p>`;
      return;
    }
    const good = rows.filter(r => rank(r) === 0 && r.best.acres), top = good.filter(r => r.c[1]).slice(0, 3), soon = good.filter(r => r.c[1] && r.now.acres).sort((a, b) => b.now.acres - a.now.acres).slice(0, 3);
    const line = (list, k) => list.map(r => `<b class="s">${esc(r.c[0])}</b> <span class="s">${ac(r[k].acres)}</span>${k === 'best' && r.best.s ? ` <span class="s">${M[ms[r.best.s].m].slice(0, 3)}</span>` : ''}`).join(' · ');
    const v = good.length
      ? ['ok', 'What this bore can water', `${soon.length ? `<span class="s">Sown this month:</span> ${line(soon, 'now')}<br>` : ''}${top.length ? `<span class="s">In the best sowing month:</span> ${line(top, 'best')}` : ''}`]
      : ['warn', 'The water is too salty for most crops', 'Grow the salt-hardy ones below, or blend it with sweeter water.'];
    const dry = ms.reduce((a, x) => (x.water < a.water ? x : a));
    el.innerHTML = `
      <div class="wt-v pt-f ${v[0]}"><b>${v[1]}</b><div>${v[2]}</div></div>
      <div class="grid3 pc-stats">
        <div class="stat"><b>${(Math.max(...ms.map(x => x.water)) / 1000).toFixed(1)}k L</b><small>a day, best month</small></div>
        <div class="stat"><b>${(dry.water / 1000).toFixed(1)}k L</b><small><span class="s">a day, weakest month</span> <span class="s">${M[dry.m].slice(0, 3)}</span></small></div>
        <div class="stat"><b>${salt ? Math.round(salt.ec) : '–'}</b><small>salt (EC µS/cm)</small></div></div>
      <div class="section-title">Every crop</div>
      <table class="pc-grid cp-t"><thead><tr><th>Crop</th><th>Best month</th><th>Sow now</th>${salt ? '<th>Salt</th>' : ''}</tr></thead>
        <tbody>${rows.map((r, i) => `<tr data-r="${i}"${rank(r) === 2 ? ' class="cp-bad"' : ''}><th>${esc(r.c[0])}</th><td><b>${ac(r.best.acres)}</b><small>${r.c[1] ? M[ms[r.best.s].m].slice(0, 3) : 'Any'}</small></td><td>${r.c[1] ? ac(r.now.acres) : '–'}</td>${salt ? `<td><span class="cp-s ${SALT[r.fit[0]][0]}"><span class="s">${SALT[r.fit[0]][1]}</span>${r.fit[1] ? ` <small>−${r.fit[1]}%</small>` : ''}</span></td>` : ''}</tr>
          <tr class="cp-more" data-m="${i}" hidden><td colspan="${salt ? 4 : 3}">${more(r, ms)}</td></tr>`).join('')}</tbody></table>
      <p class="small muted">Tap a crop for its tightest month and the water it takes.</p>
      <p class="pc-line"><span class="s">Acres are for drip; paddy is flooded.</span> <span class="s">Flooding other crops takes about 1.8 times the water: count on about half the acres.</span></p>
      <p class="small muted">${o.bore.line}</p>
      <p class="small muted"><span class="s">Bore water by month: this bore's low-water outlook.</span> <span class="s">${salt ? `Salt: ${salt.from}.` : 'Salt not known: add TDS or taste to the bore.'}</span> <span class="s">Crop water ${u.place ? 'with 5-year weather here' : 'with usual inland South India weather'}.</span> <span class="s">Sources:</span> <a href="https://www.fao.org/4/X0490E/X0490E00.htm" target="_blank" rel="noopener">FAO-56</a> · <a href="https://www.fao.org/4/Y4263E/y4263e0e.htm" target="_blank" rel="noopener">FAO-29</a> · <a href="https://agritech.tnau.ac.in/horticulture/horti_pcrops_coconut_watermgnt.html" target="_blank" rel="noopener">TNAU</a> · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>. <span class="s">Banana, coconut and tapioca salt limits are by class only.</span></p>`;
    $$('[data-r]', el).forEach(tr => { tr.onclick = () => { const m = $$(`[data-m="${tr.dataset.r}"]`, el)[0]; m.hidden = !m.hidden; }; });
  });
}

function more(r, ms) {
  const b = r.best, parts = [];
  if (b.tight != null) parts.push(`<span class="s">Tightest month:</span> <span class="s">${M[ms[b.tight].m]}</span>`);
  parts.push(`<span class="s">${lakh(b.total)} an acre over ${b.len === 365 ? 'a year' : `${b.len} days`}</span>`);
  if (r.fit?.[0] === 'bad') parts.push('<span class="s">Salt would cut the yield badly</span>');
  return parts.join(' · ');
}
