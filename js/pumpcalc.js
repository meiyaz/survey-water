// Motor hours & irrigation: how long a borewell can run with a given motor, how much water it gives in a day
// and how much land that waters. Everything is editable; the numbers start from the borewell record, a pump
// test, or (for a planned bore) the nearby government wells and your neighbours' records.
//
// The model, minute by minute over a day: the motor lifts water at a rate set by its power and the lift
// (P = ρ·g·Q·H / efficiency). The cracks feed the bore faster the further the level is drawn down, up to the
// bore's yield (the driller's figure, taken as the flow with the level drawn down near the bottom) – or, after
// a pump test, at the measured litres per hour for each foot of drawdown. Water stored in the bore and in the
// cracks right around it is the buffer. When the level falls to the pump, the dry-run switch stops the motor
// and restarts it after a pause; when the power goes off, the level recovers.
import { panel, esc, icon, $, $$ } from './ui.js';
import { getSettings, saveSettings } from './db.js';

const FT = 0.3048;
/** Drillers give yield in inches: the depth of water flowing over a 90° V-notch. Flow ≈ 597 L/hr × inches^2.5. */
export const inchToLph = q => 597 * Math.pow(Math.max(0, q), 2.5);
export const lphToInch = l => Math.pow(Math.max(0, l) / 597, 0.4);
const HP_CHOICES = [1.5, 2, 3, 5, 7.5, 10, 12.5, 15];
/** Peak water need (mm a day) of common Tamil Nadu crops, and how much of the water each method puts to use. */
const CROPS = { banana: ['Banana', 5.5], coconut: ['Coconut', 4.5], sugarcane: ['Sugarcane', 6], paddy: ['Paddy', 8], turmeric: ['Turmeric', 5], veg: ['Vegetables', 5], groundnut: ['Groundnut / pulses', 4.5], maize: ['Maize / millets', 4.5], fodder: ['Fodder grass', 5.5] };
const METHODS = { flood: ['Flood / channel', 0.5], sprinkler: ['Sprinkler', 0.75], drip: ['Drip', 0.9] };
const STORE = 2; // water held per foot of drawdown: the bore itself, and as much again in the cracks right around it

const n0 = v => Math.round(v).toLocaleString('en-IN');
const hm = min => { const m = Math.round(min); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };

/** Litres an hour a motor can lift from `liftFt` (pipe friction and the outlet add about 10% and 3 m). */
export function pumpLph(hp, liftFt, eff) {
  const H = Math.max(3, liftFt * FT * 1.1 + 3);
  return Math.min(40000, (hp * 746 * eff * 3600) / (9.81 * H));
}

/** One day (24 h from power-on), in 10-second steps. Depths in feet, flows in litres an hour. */
export function simulate(p) {
  const swl = p.swlFt, stop = Math.max(swl + 5, p.pumpFt - 5), sRef = Math.max(10, p.depthFt - swl);
  const r = (p.diaIn * 0.0254) / 2, perFt = Math.PI * r * r * 1000 * FT * STORE; // litres per foot of drawdown
  const inflow = s => (p.spec ? p.spec * s : p.yieldLph * Math.min(1, s / sRef));
  const powerMin = Math.min(24, Math.max(0, p.powerHrs)) * 60;
  let lvl = swl, on = false, offUntil = 0, firstStop = null, runMin = 0, trips = 0, water = 0, offLvl = null, back90 = null, settle = null;
  const series = [], tripsAt = [];
  for (let t = 0; t < 1440; t++) {
    const power = t < powerMin;
    if (!power) on = false;
    else if (!on && t >= offUntil && lvl < stop - 1) on = true; // starts, or restarts after a dry-run stop
    if (t === powerMin) offLvl = lvl;
    let q = 0;
    for (let k = 0; k < 6; k++) {
      q = on ? pumpLph(p.hp, lvl, p.eff) : 0;
      lvl = Math.max(swl, lvl + (q - inflow(lvl - swl)) / 360 / perFt);
      if (on && lvl >= stop) break;
    }
    if (on) { runMin++; water += q / 60; }
    if (on && lvl >= stop) { on = false; trips++; tripsAt.push(t); firstStop ??= t + 1; offUntil = t + 1 + p.restartMin; }
    if (power && on) settle = lvl;
    if (offLvl != null && back90 == null && lvl - swl <= 0.1 * (offLvl - swl)) back90 = t - powerMin;
    if (t % 5 === 0) series.push([t, lvl, on]);
  }
  series.push([1440, lvl, false]);
  return { firstStop, runMin, trips, tripsAt, water, series, stop, settle, back90, offLvl, kwh: (p.hp * 0.746 / 0.85) * runMin / 60, startLph: pumpLph(p.hp, swl, p.eff) };
}

/* ---------- Charts ---------- */
function levelChart(p, sim) {
  const W = 360, H = 258, l = 44, r = 12, t = 22, b = 34;
  const dTop = Math.max(0, p.swlFt - Math.max(20, (p.depthFt - p.swlFt) * 0.08)), dBot = p.depthFt;
  const X = m => l + ((W - l - r) * m) / 1440, Y = d => t + ((H - t - b) * (d - dTop)) / Math.max(dBot - dTop, 1);
  const f1 = v => v.toFixed(1);
  const span = dBot - dTop, step = [10, 20, 25, 50, 100, 200, 250].find(s => span / s <= 6) || 500;
  const grid = [];
  for (let v = Math.ceil(dTop / step) * step; v <= dBot; v += step) grid.push(`<line x1="${l}" x2="${W - r}" y1="${f1(Y(v))}" y2="${f1(Y(v))}" stroke="#e5e7eb"/><text x="${l - 5}" y="${f1(Y(v) + 3.5)}" font-size="10" text-anchor="end" fill="#64748b">${v}</text>`);
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24].map(hh => `<text x="${f1(X(hh * 60))}" y="${H - b + 14}" font-size="10" text-anchor="middle" fill="#64748b">${hh}h</text>`).join('');
  const pw = Math.min(24, p.powerHrs) * 60;
  const segs = [];
  for (let i = 1; i < sim.series.length; i++) {
    const [ta, la, on] = sim.series[i - 1], [tb, lb] = sim.series[i];
    segs.push(`<line x1="${f1(X(ta))}" y1="${f1(Y(la))}" x2="${f1(X(tb))}" y2="${f1(Y(lb))}" stroke="${on ? '#ea580c' : '#16a34a'}" stroke-width="2.4" stroke-linecap="round"/>`);
  }
  const cracks = (p.strikes || []).filter(s => s.ft > dTop && s.ft < dBot).map(s => `<line x1="${l}" x2="${W - r}" y1="${f1(Y(s.ft))}" y2="${f1(Y(s.ft))}" stroke="#0ea5e9" stroke-dasharray="5 3"/><text x="${W - r - 2}" y="${f1(Y(s.ft) - 3)}" font-size="9" text-anchor="end" fill="#0369a1">crack ${Math.round(s.ft)}</text>`).join('');
  const trips = sim.tripsAt.map(m => `<path d="M${f1(X(m))},${f1(Y(sim.stop) + 3)} l-4,7 h8 z" fill="#dc2626"/>`).join('');
  return `<svg class="pc-chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water level in the bore through the day" font-family="system-ui, sans-serif">
    <rect x="${l}" y="${t}" width="${f1(X(pw) - l)}" height="${H - t - b}" fill="#fef9c3"/>
    <text x="${l + 4}" y="${t + 11}" font-size="9.5" fill="#a16207" font-weight="600">power on ${p.powerHrs} h</text>
    ${grid.join('')}${cracks}
    <line x1="${l}" x2="${W - r}" y1="${f1(Y(p.swlFt))}" y2="${f1(Y(p.swlFt))}" stroke="#1d4ed8" stroke-width="1.2"/>
    <text x="${W - r - 2}" y="${f1(Y(p.swlFt) - 3)}" font-size="9.5" text-anchor="end" fill="#1d4ed8" font-weight="600">at rest ${Math.round(p.swlFt)}</text>
    <line x1="${l}" x2="${W - r}" y1="${f1(Y(p.pumpFt))}" y2="${f1(Y(p.pumpFt))}" stroke="#334155" stroke-width="2"/>
    <text x="${l + 4}" y="${f1(Y(p.pumpFt) + 12)}" font-size="9.5" fill="#334155" font-weight="700">pump ${Math.round(p.pumpFt)} ft</text>
    ${segs.join('')}${trips}
    <text x="${l - 5}" y="${t - 10}" font-size="10" text-anchor="end" fill="#64748b">ft</text>${hours}
  </svg>`;
}

function hpChart(rows, chosen, best) {
  const W = 360, rowH = 26, l = 52, r = 8, H = rows.length * rowH + 8;
  const max = Math.max(...rows.map(x => x.water), 1);
  return `<svg class="pc-chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water per day for each motor size" font-family="system-ui, sans-serif">
    ${rows.map((x, i) => {
      const y = 4 + i * rowH, w = Math.max(2, ((W - l - r) * x.water) / max), me = x.hp === chosen, bst = x.hp === best;
      return `<text x="${l - 6}" y="${y + 16}" font-size="11.5" text-anchor="end" fill="#0f172a" font-weight="${me ? 800 : 500}">${x.hp} HP</text>
        <rect x="${l}" y="${y + 3}" width="${w.toFixed(1)}" height="${rowH - 8}" rx="4" fill="${me ? '#0369a1' : bst ? '#16a34a' : '#93c5fd'}"/>
        <text x="${l + 6}" y="${y + 16}" font-size="10.5" fill="${me || bst ? '#fff' : '#0f172a'}" font-weight="600">${n0(x.water / 1000)}k L${x.firstStop ? ` · stops after ${hm(x.firstStop)}` : ' · runs non-stop'}${bst ? ' · best' : ''}</text>`;
    }).join('')}
  </svg>`;
}

/* ---------- Panel ---------- */
/**
 * Open the calculator. `d` holds the starting values (feet, litres an hour): depthFt, swlFt, swlChoices
 * [{label, ft}], pumpFt, hp, yieldLph, diaIn, strikes [{ft}], spec (L/hr per ft of drawdown, from a pump test),
 * note (where the numbers came from).
 */
export async function openPumpCalc(title, d) {
  const st = await getSettings();
  const pc = { powerHrs: 12, eff: 40, restartMin: 30, crop: 'banana', method: 'drip', ...(st.pumpCalc || {}) };
  const yIn = d.yieldLph ? lphToInch(d.yieldLph) : 1;
  const v = {
    depthFt: d.depthFt || 600, swlFt: d.swlFt ?? 150, pumpFt: d.pumpFt || Math.max(50, (d.depthFt || 600) - 40), hp: d.hp || 5,
    yieldVal: d.yieldLph ? +yIn.toFixed(2) : 1, yieldUnit: 'inch', diaIn: d.diaIn || 6.5, useSpec: !!d.spec, ...pc,
  };
  const num = (id, label, val, extra = '') => `<label class="field"><span>${label}</span><input id="${id}" type="number" inputmode="decimal" value="${val}" ${extra}></label>`;
  const chips = (name, list, cur) => `<div class="pc-chips" data-chips="${name}">${list.map(([val, lab]) => `<button class="seg ${String(val) === String(cur) ? 'on' : ''}" data-v="${val}">${lab}</button>`).join('')}</div>`;
  const pn = panel({
    title: `Motor hours & irrigation${title ? ` · ${title}` : ''}`,
    body: `
      <p class="small" style="margin-top:4px">How long this borewell can run with a given motor, how much water it gives in a day, and how much land that waters. Change any number – the results update as you type.${d.note ? ` <span class="muted">${esc(d.note)}</span>` : ''}</p>
      <div class="grid2">
        ${num('pcDepth', 'Bore depth (ft)', v.depthFt)}
        ${num('pcPump', 'Pump set at (ft)', v.pumpFt)}
      </div>
      ${num('pcSwl', 'Water level at rest (ft)', Math.round(v.swlFt))}
      ${d.swlChoices?.length ? chips('swl', d.swlChoices.map(c => [Math.round(c.ft), `${c.label} ${Math.round(c.ft)}`]), Math.round(v.swlFt)) : ''}
      <label class="field"><span>Bore yield – what the cracks give (as the driller measured it)</span><div class="inline"><input id="pcYield" type="number" inputmode="decimal" value="${v.yieldVal}"><select id="pcYU" class="unit"><option value="inch">inch</option><option value="lph">L/hr</option></select></div></label>
      ${d.spec ? `<label class="check"><input type="checkbox" id="pcSpec" ${v.useSpec ? 'checked' : ''}> Use my pump test instead (${d.spec.toFixed(1)} L/hr for each foot the level falls)</label>` : ''}
      <div class="grid2">
        ${num('pcHp', 'Motor (HP)', v.hp)}
        ${num('pcPower', 'Power hours a day', v.powerHrs)}
      </div>
      ${chips('hp', HP_CHOICES.map(h => [h, `${h}`]), v.hp)}
      <label class="field"><span>Bore diameter (inch)</span><select id="pcDia">${[4.5, 5, 6, 6.5, 7, 8, 10].map(x => `<option ${x === +v.diaIn ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <details class="note"><summary>More settings</summary>
        <div class="grid2" style="margin-top:6px">${num('pcEff', 'Pump efficiency (%)', v.eff)}${num('pcRestart', 'Dry-run restart after (min)', v.restartMin)}</div>
        <p class="small muted">Efficiency: how much of the motor's power ends up lifting water – about 35–45% for a farm submersible; lower when old or worn.</p>
      </details>
      <div id="pcOut"></div>
      <div class="section-title">Irrigation</div>
      <div class="grid2">
        <label class="field"><span>Crop</span><select id="pcCrop">${Object.entries(CROPS).map(([k, [lab]]) => `<option value="${k}" ${k === v.crop ? 'selected' : ''}>${lab}</option>`).join('')}</select></label>
        <label class="field"><span>Watering</span><select id="pcMethod">${Object.entries(METHODS).map(([k, [lab]]) => `<option value="${k}" ${k === v.method ? 'selected' : ''}>${lab}</option>`).join('')}</select></label>
      </div>
      <div id="pcIrr"></div>
      <div class="section-title">Which motor size</div>
      <div id="pcHpOut"></div>
      <p class="small muted">Rough guide, not a guarantee. Assumes: yield in inches measured over a V-notch (1 inch ≈ 600 L/hr, 2 inch ≈ 3,400 L/hr); the cracks give the full yield only when the level is drawn down near the bottom; the bore and the cracks right around it hold twice the bore's own volume; the dry-run switch stops the motor when water reaches the pump. A pump test gives much better numbers – and water levels fall in summer, so check with the summer level too.</p>`,
    foot: '<button class="btn water" data-a="close" style="flex:1">Done</button>',
  });
  const el = pn.el;
  $('[data-a="close"]', el).onclick = () => pn.close();

  const read = () => {
    const g = id => { const x = parseFloat($(id, el).value); return Number.isFinite(x) ? x : null; };
    const unitV = $('#pcYU', el).value, y = g('#pcYield') ?? 0;
    return {
      depthFt: Math.max(20, g('#pcDepth') ?? v.depthFt), pumpFt: g('#pcPump') ?? v.pumpFt, swlFt: Math.max(0, g('#pcSwl') ?? v.swlFt),
      yieldLph: unitV === 'inch' ? inchToLph(y) : y, hp: Math.max(0.5, g('#pcHp') ?? v.hp), powerHrs: Math.min(24, Math.max(0, g('#pcPower') ?? 12)),
      diaIn: +$('#pcDia', el).value, eff: Math.min(0.8, Math.max(0.1, (g('#pcEff') ?? 40) / 100)), restartMin: Math.max(1, g('#pcRestart') ?? 30),
      spec: $('#pcSpec', el)?.checked ? d.spec : null, strikes: d.strikes || [], crop: $('#pcCrop', el).value, method: $('#pcMethod', el).value,
    };
  };

  const render = () => {
    const p = read();
    const bad = p.pumpFt <= p.swlFt + 5 ? 'The pump must be set below the water level at rest.' : p.pumpFt > p.depthFt ? 'The pump cannot be set deeper than the bore.' : '';
    if (bad) { $('#pcOut', el).innerHTML = `<div class="pt-f warn">${bad}</div>`; $('#pcIrr', el).innerHTML = ''; $('#pcHpOut', el).innerHTML = ''; return; }
    const sim = simulate(p);
    const runs = sim.firstStop ? `<b>${hm(sim.firstStop)}</b><small>non-stop, then a dry-run stop</small>` : `<b>All ${p.powerHrs} h</b><small>runs non-stop</small>`;
    const lines = [];
    lines.push(`At the start the ${p.hp} HP motor lifts about <b>${n0(sim.startLph)} L/hr</b> from ${Math.round(p.swlFt)} ft${p.spec ? '' : `; the bore gives up to about <b>${n0(p.yieldLph)} L/hr</b>`}.`);
    if (sim.firstStop) lines.push(`The motor takes more than the cracks give, so after <b>${hm(sim.firstStop)}</b> the water falls to the pump and the dry-run switch stops it. Over ${p.powerHrs} h of power it runs <b>${hm(sim.runMin)}</b> in all and stops ${sim.trips} time${sim.trips > 1 ? 's' : ''}.`);
    else lines.push(`The cracks keep up with this motor: it can run through all ${p.powerHrs} h of power${sim.settle ? `, with the water settling at about ${Math.round(sim.settle)} ft (${Math.round(p.pumpFt - sim.settle)} ft above the pump)` : ''}.`);
    if (sim.back90 != null) lines.push(`After the power goes off, the water comes back to within 10% of the rest level in about ${hm(sim.back90)}.`);
    else if (sim.offLvl != null && sim.offLvl > p.swlFt + 2) lines.push('After the power goes off, the water does not fully come back before the next day – the bore is being over-used.');
    lines.push(`Power used: about ${n0(sim.kwh)} kWh a day.`);
    $('#pcOut', el).innerHTML = `
      <div class="section-title">Result</div>
      <div class="grid3 pc-stats">
        <div class="stat">${runs}</div>
        <div class="stat"><b>${n0(sim.water / 1000)}k L</b><small>water a day</small></div>
        <div class="stat"><b>${hm(sim.runMin)}</b><small>motor runs a day</small></div>
      </div>
      <div class="gw-profile">${levelChart(p, sim)}</div>
      <div class="small muted" style="margin:-4px 0 6px"><span style="color:#ea580c">━</span> water level while the motor runs · <span style="color:#16a34a">━</span> motor off (recovering) · <span style="color:#dc2626">▲</span> dry-run stop · yellow = power on</div>
      ${lines.map(t => `<p class="pc-line">${t}</p>`).join('')}`;
    // Irrigation
    const [cropName, need] = CROPS[p.crop], [methName, eff] = METHODS[p.method];
    const acres = (sim.water * eff) / (need * 4047), cents = acres * 100;
    $('#pcIrr', el).innerHTML = `<div class="pc-irr"><b>${acres >= 1 ? `${acres.toFixed(1)} acres` : `${Math.round(cents)} cents`}</b> of ${esc(cropName.toLowerCase())} with ${esc(methName.toLowerCase())}, every day in the hottest weeks</div>
      <div class="small muted">${esc(cropName)} needs about ${need} mm of water a day at its peak; ${esc(methName.toLowerCase())} puts about ${Math.round(eff * 100)}% of the water to use. 1 mm on 1 acre = 4,047 L. In cooler months the same water covers more land.</div>
      <div class="pc-bars">${Object.entries(METHODS).map(([k, [lab, e]]) => { const a = (sim.water * e) / (need * 4047); return `<div class="pc-bar"><span>${esc(lab)}</span><i style="width:${Math.min(100, (a / ((sim.water * 0.9) / (need * 4047) || 1)) * 100).toFixed(0)}%" class="${k === p.method ? 'on' : ''}"></i><b>${a >= 1 ? `${a.toFixed(1)} ac` : `${Math.round(a * 100)} cents`}</b></div>`; }).join('')}</div>`;
    // Motor sizes
    const list = [...new Set([...HP_CHOICES, p.hp])].sort((x, y) => x - y);
    const rows = list.map(hp => { const s = simulate({ ...p, hp }); return { hp, water: s.water, firstStop: s.firstStop }; });
    const maxW = Math.max(...rows.map(x => x.water)), best = rows.find(x => x.water >= 0.95 * maxW)?.hp;
    $('#pcHpOut', el).innerHTML = `<div class="gw-profile">${hpChart(rows, p.hp, best)}</div>
      <p class="pc-line">${best === p.hp ? `<b>${p.hp} HP is a good match</b> for this bore.` : best < p.hp ? `A <b>${best} HP</b> motor gives about as much water in a day as ${p.hp} HP here – the bore, not the motor, is the limit. A bigger motor only empties the bore faster and stops more often.` : `A bigger motor (<b>${best} HP</b>) would get more water out of this bore in a day.`}</p>`;
    saveSettings({ pumpCalc: { powerHrs: p.powerHrs, eff: Math.round(p.eff * 100), restartMin: p.restartMin, crop: p.crop, method: p.method } });
  };

  el.addEventListener('input', e => { if (e.target.closest('input,select')) render(); });
  $$('[data-chips]', el).forEach(box => box.addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    $$('.seg', box).forEach(x => x.classList.toggle('on', x === b));
    const target = box.dataset.chips === 'hp' ? '#pcHp' : '#pcSwl';
    $(target, el).value = b.dataset.v;
    render();
  }));
  $('#pcHp', el).addEventListener('input', () => $$('[data-chips="hp"] .seg', el).forEach(x => x.classList.toggle('on', x.dataset.v === $('#pcHp', el).value)));
  $('#pcYU', el).addEventListener('change', e => {
    const inp = $('#pcYield', el), x = parseFloat(inp.value) || 0;
    inp.value = e.target.value === 'lph' ? Math.round(inchToLph(x)) : +lphToInch(x).toFixed(2);
    render();
  });
  render();
}
