// Low-water warning: what the bore will give in each of the next 12 months, worked out with nothing to fill in.
// The level each month is the usual one in government wells nearby, moved to fit the bore's own latest reading if it
// has one, and lowered toward the driest level of the last 5 years when the past 12 months brought less rain than
// usual. The pump analysis is then run at each level.
import { resultPanel, $, $$ } from './ui.js';
import { n0 } from './geo.js';
import { rainYear } from './weather.js';
import { boreAnalysis } from './bore.js';
import { estimateAt, monthlyTypical } from './groundwater.js';
import { quickAnalysis } from './pumpcalc.js';

const FT = 0.3048;
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const kL = v => (v < 1 ? '0 L' : `${v < 9950 ? (v / 1000).toFixed(1) : n0(v / 1000)}k L`);
const hm = m => { m = Math.round(m); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const BANANA = (5.5 * 4047) / 0.9; // litres an acre of banana takes a day by drip in the hottest weeks

/** Fill gaps in 12 monthly values from the months around them (the year wraps); null with too few. */
export function fillYear(v) {
  if (v.filter(x => x != null).length < 4) return null;
  return v.map((x, i) => {
    if (x != null) return x;
    let a = 1, b = 1;
    while (v[(i + 12 - a) % 12] == null) a++;
    while (v[(i + b) % 12] == null) b++;
    const p = v[(i + 12 - a) % 12], q = v[(i + b) % 12];
    return p + ((q - p) * a) / (a + b);
  });
}

/** The water level and pump analysis for this month and the next 11. */
export async function outlook(at) {
  const [bore, e, rain] = await Promise.all([boreAnalysis(at), estimateAt(at.lat, at.lon).catch(() => null), rainYear(at.lat, at.lon)]);
  const lay = e?.deep || e, typ = lay && fillYear(monthlyTypical(lay, e.lastM)), d = bore.d, nowM = new Date().getMonth();
  // How far this bore stands from the wells nearby, going by its own latest reading
  const own = d.measured, shift = own && typ ? own.ft - (own.month != null ? typ[own.month] : typ.reduce((a, b) => a + b, 0) / 12) / FT : 0;
  const ratio = rain ? rain.last / rain.usual : null, short = ratio == null ? 0 : Math.min(1, Math.max(0, (0.95 - ratio) / 0.35));
  // A reading from the last 6 months already shows what this year's rain did, so nothing more is taken off then
  const recent = own?.date && Date.now() - new Date(own.date) < 183 * 864e5, drier = lay ? Math.max(0, (lay.deep5 - lay.low) / FT) : 0;
  const extra = recent ? 0 : drier * short, months = [];
  for (let i = 0; i < 12; i++) {
    const m = (nowM + i) % 12, ft = Math.max(3, (typ ? typ[m] / FT + shift : d.swlFt) + extra), a = await quickAnalysis({ ...d, swlFt: ft });
    months.push({ m, ft, water: a?.sim.water || 0, stop: a?.sim.firstStop || null, hrs: a?.p.powerHrs, dry: a ? a.list.filter(c => c.state === 'dry') : (d.strikes || []).filter(s => s.ft <= ft), main: a?.main || null });
  }
  // And if levels fell as far as in the driest of the last 5 years
  const badFt = Math.max(...months.map(x => x.ft)) - extra + drier, bad = drier ? await quickAnalysis({ ...d, swlFt: badFt }) : null;
  return { bore, e, rain, ratio, extra, typ, own, recent, months, bad: drier ? { ft: badFt, water: bad?.sim.water || 0 } : null };
}

function chart(ms, worst) {
  const W = 360, H = 180, l = 34, r = 6, t = 22, b = 22, max = Math.max(...ms.map(x => x.water), 1000) / 1000;
  const step = [1, 2, 5, 10, 20, 50, 100, 200].find(s => max / s <= 4) || 500, top = Math.ceil(max / step) * step, bw = (W - l - r) / 12, w = Math.min(22, bw - 4), Y = v => t + (H - t - b) * (1 - v / top);
  const grid = [];
  for (let g = 0; g <= top; g += step) grid.push(`<line x1="${l}" x2="${W - r}" y1="${Y(g)}" y2="${Y(g)}" stroke="#e5e7eb"/><text x="${l - 4}" y="${Y(g) + 3.5}" font-size="10" text-anchor="end" fill="#64748b">${g}</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water a day in each of the next 12 months" font-family="system-ui, sans-serif">
    ${grid.join('')}<text x="2" y="10" font-size="10" fill="#64748b">thousand litres a day</text>
    ${ms.map((x, i) => {
      const X = l + bw * i + (bw - w) / 2, v = x.water / 1000, h = Y(0) - Y(v), q = Math.min(4, h), low = x === worst;
      return `<g data-i="${i}"><path d="M${X.toFixed(1)},${Y(0)} v${-(h - q)} q0,${-q} ${q},${-q} h${w - 2 * q} q${q},0 ${q},${q} V${Y(0)} z" fill="${low ? '#0e3d7e' : '#84b9f3'}"/>
      ${low || i === 0 ? `<text x="${(X + w / 2).toFixed(1)}" y="${(Y(v) - 4).toFixed(1)}" font-size="10.5" font-weight="700" text-anchor="middle" fill="#0f172a">${!v ? 0 : v < 9.95 ? v.toFixed(1) : Math.round(v)}</text>` : ''}
      <text x="${(X + w / 2).toFixed(1)}" y="${H - 7}" font-size="10" text-anchor="middle" fill="${low ? '#0f172a' : '#64748b'}" font-weight="${low ? 700 : 400}">${LONG[x.m].slice(0, 3)}</text>
      <rect x="${(l + bw * i).toFixed(1)}" y="${t}" width="${bw.toFixed(1)}" height="${H - t}" fill="transparent"/></g>`;
    }).join('')}</svg>`;
}

export function openLowWater(at) {
  return resultPanel(`Low-water warning · ${at.label}`, async el => {
    const o = await outlook(at), ms = o.months, now = ms[0], p = o.bore.p;
    const worst = ms.reduce((a, x) => (x.water < a.water - 1 ? x : a)), best = Math.max(...ms.map(x => x.water)), deep = ms.reduce((a, x) => (x.ft > a.ft ? x : a));
    const keep = best ? worst.water / best : 0, flat = !best || keep > 0.97, name = x => (x === now ? 'this month' : LONG[x.m]), low = kL(worst.water);
    const newDry = worst.dry.filter(c => !now.dry.some(y => y.ft === c.ft)), against = worst === now ? `${kL(best)} in the best month` : `${kL(now.water)} now`;
    const inM = x => (x === now ? 'this month' : `in ${LONG[x.m]}`);
    // The next crack to stand above the water if the level falls further than expected
    const next = (o.bore.d.strikes || []).filter(c => c.ft > deep.ft && c.ft < p.depthFt).sort((a, b) => a.ft - b.ft)[0], gap = next ? next.ft - deep.ft : null;
    const v = !best ? ['warn', 'The pump stands above the water', `Water is expected at about ${Math.round(now.ft)} ft and the pump is at ${Math.round(p.pumpFt)} ft, so the motor gets nothing. ${p.depthFt - 40 > deep.ft + 20 ? `The bore is ${Math.round(p.depthFt)} ft deep: lowering the pump would reach water.` : 'The bore is too shallow for this water level.'}`]
      : !worst.water ? ['warn', `The bore may run dry ${inM(worst)}`, `The water level is expected to fall to about ${Math.round(worst.ft)} ft, at or below the pump. Plan other water for that time.`]
      : keep < 0.5 ? ['warn', `Big drop: weakest ${inM(worst)}`, `The bore should give about <b>${low}</b> a day then, against ${against}.`]
        : keep < 0.8 ? ['exp', `Less water ${inM(worst)}`, `Expect about <b>${low}</b> a day then, against ${against}.`]
          : gap != null && gap < 15 ? ['exp', `Watch the level ${inM(deep)}`, `Expected to fall to ${Math.round(deep.ft)} ft, only <b>${Math.round(gap)} ft</b> above the crack at ${Math.round(next.ft)} ft. If it falls below that, the crack stops feeding.`]
          : ['ok', 'No big drop expected', `The bore should give about <b>${low}</b> a day even in its weakest month${flat ? '' : ` (${name(worst)})`}.`];
    const acres = x => { const a = x / BANANA; return a >= 1 ? `${a.toFixed(1)} acres` : `${Math.round(a * 100)} cents`; };
    const f = [];
    if (o.rain) {
      f.push(o.ratio < 0.95 ? ['exp', `The past 12 months brought <b>${n0(o.rain.last)} mm</b> of rain, ${Math.round((1 - o.ratio) * 100)}% less than the usual ${n0(o.rain.usual)} mm.${o.extra >= 1 ? ` So levels are set about ${Math.round(o.extra)} ft deeper than usual.` : o.recent ? ' Your own recent water-level reading already shows the effect.' : ''}`]
        : ['ok', `Rain over the past 12 months was ${o.ratio > 1.05 ? 'above' : 'close to'} the usual: ${n0(o.rain.last)} mm against ${n0(o.rain.usual)} mm.`]);
    } else f.push(['info', 'Rain figures are not available just now, so a usual year is assumed.']);
    if (newDry.length) f.push(['exp', `By ${name(worst)} the crack${newDry.length > 1 ? 's' : ''} at <b>${newDry.map(c => Math.round(c.ft)).join(', ')} ft</b> will stand above the water and stop feeding.${now.main && newDry.some(c => c.ft === now.main.ft) ? (newDry.length > 1 ? ' That includes the main crack.' : ' It is the main crack.') : ''}`]);
    if (best && next && gap >= 15) f.push(['ok', `The next crack to fail is at <b>${Math.round(next.ft)} ft</b>, ${Math.round(gap)} ft below the deepest level expected.`]);
    if (best && o.bad && o.bad.ft > deep.ft + 1) f.push([o.bad.water < 0.8 * worst.water ? 'exp' : 'info', `If the level fell as far as in the driest of the last 5 years, to about ${Math.round(o.bad.ft)} ft, the bore would give about <b>${kL(o.bad.water)}</b> a day.`]);
    if (worst.stop && worst.water) f.push([flat ? 'info' : 'exp', `${flat ? 'The' : `${worst === now ? 'This month' : `In ${LONG[worst.m]}`} the`} ${p.hp} HP motor should reach a dry-run stop after about <b>${hm(worst.stop)}</b>. Keep the dry-run switch working, and water in short turns.`]);
    if (o.e?.trend > 0.15) f.push(['exp', `Water levels nearby are falling by about ${(o.e.trend / FT).toFixed(1)} ft a year.`]);
    if (worst.water) f.push(['info', `Safe area for a crop that must last ${flat ? 'the whole year' : `through ${name(worst)}`}: about <b>${acres(worst.water)}</b> of banana by drip.`]);
    el.innerHTML = `
      <div class="wt-v pt-f ${v[0]}"><b>${v[1]}</b><div>${v[2]}</div></div>
      <div class="grid3 pc-stats">
        <div class="stat"><b>${Math.round(now.ft)} ft</b><small>water level expected this month</small></div>
        <div class="stat"><b>${Math.round(deep.ft)} ft</b><small>deepest, in ${LONG[deep.m]}</small></div>
        <div class="stat"><b>${Math.round(p.pumpFt)} ft</b><small>pump set at</small></div></div>
      <div class="section-title">Water a day, next 12 months</div>
      <div class="gw-profile" id="lwC">${chart(ms, flat ? null : worst)}<div class="small muted" id="lwR">${flat ? '' : 'Dark: the weakest month. '}Tap a month to read it.</div></div>
      <div class="section-title">What to know</div>
      ${f.map(([k, t]) => `<div class="pt-f ${k}">${t}</div>`).join('')}
      <div class="section-title">Month by month</div>
      <table class="pc-grid"><thead><tr><th>Month</th><th>Water level</th><th>Motor runs<small>before a stop</small></th><th>Water a day</th></tr></thead>
        <tbody>${ms.map(x => `<tr${x === worst && !flat ? ' class="sz-on"' : ''}><th>${LONG[x.m]}</th><td>${Math.round(x.ft)} ft</td><td>${!x.water ? 'dry' : x.stop ? hm(x.stop) : `all ${x.hrs} h`}</td><td>${kL(x.water)}</td></tr>`).join('')}</tbody></table>
      <p class="small muted" style="margin-top:8px">${o.bore.line}</p>
      <p class="small muted">${o.typ ? `Levels: the usual for each month in government wells nearby over the last 3 years${o.own ? `, moved to fit this bore's own reading of ${Math.round(o.own.ft)} ft` : ''}.` : 'No government well nearby, so one level is used for the whole year.'} An estimate, not a promise: in summer the cracks themselves can bring less water than when the bore was drilled, and bores nearby pumping harder can take the level lower. Rain: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>.</p>`;
    $$('#lwC [data-i]', el).forEach(g => g.addEventListener('click', () => {
      const x = ms[+g.dataset.i];
      $('#lwR', el).innerHTML = `<b>${LONG[x.m]}</b>: level ${Math.round(x.ft)} ft, about ${kL(x.water)} a day.`;
    }));
  });
}
