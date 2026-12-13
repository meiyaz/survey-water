// Water today: do the crops need water, or has the rain done it? Opens straight to the answer – nothing to fill in.
// Rain of the last two weeks goes into the soil (up to what the root zone holds) and the crops draw it down each
// day by crop factor × reference water use (FAO-56). What the bore gives comes from the pump analysis.
import { resultPanel, $, $$ } from './ui.js';
import { n0 } from './geo.js';
import { forecast } from './weather.js';
import { boreAnalysis } from './bore.js';

/** Crop factor when fully grown (FAO-56, table 12, mid-season). */
const CROPS = [['Banana', 1.2], ['Sugarcane', 1.25], ['Paddy', 1.2], ['Coconut', 1.0], ['Tapioca', 0.8], ['Groundnut', 1.15], ['Maize', 1.2], ['Cotton', 1.2], ['Tomato', 1.15], ['Vegetables', 1.05], ['Fodder grass', 1.0]];
const KC = 1.1, HOLDS = 40, USED = 0.8, ACRE = 4047, DRIP = 0.9, FLOOD = 0.5;
const C_RAIN = '#257de0', C_NEED = '#f47230';
const day = (d, o) => new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', o);
const mm = v => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10);
const hm = m => { m = Math.round(m); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

/** Rain water in the soil day by day (mm). `left[i]`: at the start of day i; `ok[i]`: rain alone covers day i. */
export function soilRain(days) {
  let s = 0; const left = [], ok = [];
  for (const d of days) {
    const need = KC * d.et0, got = d.rain >= 2 ? d.rain * USED : 0; // light drizzle dries off the leaves
    left.push(s); ok.push(s + got >= need);
    s = Math.min(HOLDS, Math.max(0, s + got - need));
  }
  return { left, ok };
}

function chart(days, now) {
  const a = Math.max(0, now - 7), v = days.slice(a), W = 360, H = 190, l = 30, r = 6, t = 18, b = 34;
  const max = Math.max(8, ...v.map(d => Math.max(d.rain, KC * d.et0))), step = [2, 5, 10, 20, 50, 100].find(s => max / s <= 5) || 200, top = Math.ceil(max / step) * step;
  const bw = (W - l - r) / v.length, Y = x => t + (H - t - b) * (1 - x / top), w = Math.min(10, (bw - 6) / 2);
  const bar = (x, val, c) => {
    const h = Y(0) - Y(val), q = Math.min(3, h);
    return h < 0.6 ? '' : `<path d="M${x.toFixed(1)},${Y(0)} v${-(h - q)} q0,${-q} ${q},${-q} h${w - 2 * q} q${q},0 ${q},${q} V${Y(0)} z" fill="${c}"/>`;
  };
  const grid = [];
  for (let g = 0; g <= top; g += step) grid.push(`<line x1="${l}" x2="${W - r}" y1="${Y(g)}" y2="${Y(g)}" stroke="#e5e7eb"/><text x="${l - 4}" y="${Y(g) + 3.5}" font-size="10" text-anchor="end" fill="#64748b">${g}</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Rain and crop water use by day" font-family="system-ui, sans-serif">
    <rect x="${l + bw * (now - a)}" y="${t - 4}" width="${bw}" height="${H - t - b + 4}" fill="#eef4ff"/>
    ${grid.join('')}<text x="${l - 4}" y="10" font-size="10" text-anchor="end" fill="#64748b">mm</text>
    ${v.map((d, i) => {
      const x = l + bw * i + (bw - 2 * w - 2) / 2, me = i === now - a, at = `x="${(l + bw * (i + 0.5)).toFixed(1)}" font-size="9.5" text-anchor="middle" fill="${me ? '#0f172a' : '#64748b'}" font-weight="${me ? 700 : 400}"`;
      return `<g data-d="${a + i}">${bar(x, d.rain, C_RAIN)}${bar(x + w + 2, KC * d.et0, C_NEED)}
      <text ${at} y="${H - b + 13}">${day(d.date, { weekday: 'narrow' })}</text><text ${at} y="${H - b + 25}">${+d.date.slice(8)}</text>
      <rect x="${(l + bw * i).toFixed(1)}" y="${t}" width="${bw.toFixed(1)}" height="${H - t}" fill="transparent"/></g>`;
    }).join('')}</svg>`;
}

export function openWaterToday(at) {
  return resultPanel(`Water today · ${at.label}`, async el => {
    const [fc, bore] = await Promise.all([forecast(at.lat, at.lon), boreAnalysis(at)]);
    const { days, now } = fc, soil = soilRain(days), T = days[now], need = KC * T.et0;
    // How long the rain in the soil (and the rain forecast) keeps the crops going
    let last = now; while (last < days.length && soil.ok[last]) last++;
    const span = last - now, end = last >= days.length;
    const soon = days.slice(now, now + 3).map((d, i) => ({ d, i })).find(({ d }) => d.rain * USED >= KC * d.et0 && (d.prob ?? 0) >= 60);
    const when = i => (i === 0 ? 'today' : i === 1 ? 'tomorrow' : `on ${day(days[now + i].date, { weekday: 'long' })}`);
    const verdict = fc.typical ? ['info', 'Usual figures for this month', 'No signal and no saved forecast, so this shows what crops usually need now. Open it again with signal for today’s rain.']
      : span ? ['ok', 'No watering needed today', `Rain has left about <b>${mm(soil.left[now])} mm</b> in the soil${T.rain >= 2 ? `, and about ${mm(T.rain)} mm more is expected today` : ''}. That covers the crops for ${end ? 'the whole week' : span === 1 ? 'today only' : `about <b>${span} days</b>, to ${day(days[last - 1].date, { weekday: 'long' })}`}.`]
        : soon ? ['exp', `Wait if the crop can: rain is likely ${when(soon.i)}`, `About <b>${mm(soon.d.rain)} mm</b> is forecast ${when(soon.i)} (${soon.d.prob}% chance). If it does not come, water the next day.`]
          : ['main', 'Water today', `The soil has ${soil.left[now] >= 0.5 ? `only ${mm(soil.left[now])} mm of` : 'no'} rain water left to count on, and no useful rain is forecast in the next 3 days.`];
    const lph = bore.sim.runMin ? (bore.sim.water / bore.sim.runMin) * 60 : null;
    const rows = CROPS.map(([name, kc]) => { const L = (kc * T.et0 * ACRE) / DRIP; return { name, L, min: lph ? (L / lph) * 60 : null, acres: bore.sim.water / L }; });
    el.innerHTML = `
      <div class="wt-v pt-f ${verdict[0]}"><b>${verdict[1]}</b><div>${verdict[2]}</div></div>
      <div class="grid3 pc-stats">
        <div class="stat"><b>${mm(need)} mm</b><small>crops use today</small></div>
        <div class="stat"><b>${mm(T.rain)} mm</b><small>${fc.typical ? 'usual rain a day' : `rain today${T.prob != null ? `, ${T.prob}% chance` : ''}`}</small></div>
        <div class="stat"><b>${Math.round(T.tmax)} °C</b><small>hottest today</small></div></div>
      ${fc.typical ? '' : `<div class="section-title">Rain against crop use</div>
      <div class="gw-profile" id="wtC">${chart(days, now)}
        <div class="dc-legend"><span><i style="background:${C_RAIN}"></i>Rain</span><span><i style="background:${C_NEED}"></i>Water crops use</span></div>
        <div class="small muted" id="wtR">Last 7 days, today (shaded) and the 6 days ahead. Tap a day to read it.</div></div>
      <div class="section-title">This week</div>
      <table class="dc-table"><tbody>${days.slice(now).map((d, i) => `<tr><td>${i === 0 ? 'Today' : day(d.date, { weekday: 'short', day: 'numeric', month: 'short' })}<small>${d.rain >= 0.1 ? `${mm(d.rain)} mm rain${d.prob != null ? `, ${d.prob}% chance` : ''}` : 'no rain'}</small></td><td>${soil.ok[now + i] ? '<span class="wt-ok">Rain is enough</span>' : `<b>Water</b>, ${mm(KC * d.et0)} mm`}</td></tr>`).join('')}</tbody></table>`}
      <div class="section-title">How much for one acre</div>
      <table class="pc-grid"><thead><tr><th>Full-grown crop</th><th>Litres a day<small>by drip</small></th><th>Motor time<small>for 1 acre</small></th><th>Bore covers<small>by drip</small></th></tr></thead>
        <tbody>${rows.map(r => `<tr><th>${r.name}</th><td>${n0(Math.round(r.L / 100) * 100)}</td><td>${r.min ? hm(r.min) : '–'}</td><td>${r.acres ? `${r.acres >= 10 ? Math.round(r.acres) : r.acres.toFixed(1)} ac` : '–'}</td></tr>`).join('')}</tbody></table>
      <p class="pc-line">For a day without rain. Flood or channel watering needs about <b>${(DRIP / FLOOD).toFixed(1)} times</b> as much. Young crops need less. Paddy also loses water into the ground, often as much again.</p>
      <p class="small muted">${bore.line}</p>
      <p class="small muted">${fc.typical ? (fc.place ? 'Usual values for this place (5 years).' : 'Usual values for inland South India: no figures saved for this place.') : `Forecast by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>, taken ${new Date(fc.t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.`} Crop factors: FAO-56. Showers differ from field to field, so look at your own soil too: if it is moist a finger deep, wait.</p>`;
    $$('#wtC [data-d]', el).forEach(g => g.addEventListener('click', () => {
      const d = days[+g.dataset.d];
      $('#wtR', el).innerHTML = `<b>${day(d.date, { weekday: 'long', day: 'numeric', month: 'short' })}</b>: rain ${mm(d.rain)} mm, crops use ${mm(KC * d.et0)} mm.`;
    }));
  });
}
