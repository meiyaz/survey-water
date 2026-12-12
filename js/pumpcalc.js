// Pump analysis, worked out from the water level and the motor's HP – no readings needed. It shows which
// cracks keep feeding the bore and which the motor pulls dry (season by season), how long the motor runs, the
// water a day, the land that waters and which motor size suits the bore. The other numbers (depth, pump
// depth, yield) come from the borewell record, a pump test, or for a planned bore from nearby records. The result
// shows first; every number can still be changed in a closed section at the end.
//
// The model, minute by minute over a day: the motor lifts water at a rate set by its power and the lift
// (P = ρ·g·Q·H / efficiency). The cracks feed the bore faster the further the level is drawn down: in
// proportion, reaching the driller's yield when drawn down from the bore's recorded water level to the bottom –
// or, after a pump test, at the measured litres per hour for each foot. So a deeper water level leaves less
// room to draw down and gives less water, and cracks above the water level give nothing (their share of the
// yield, where the driller noted the flow at each strike, is taken off). Water stored in the bore and in the
// cracks right around it is the buffer. When the level falls to the pump, the dry-run switch stops the motor
// and restarts it after a pause; when the power goes off, the level recovers. A crack the level falls below is
// "pulled dry": its water then falls in from above, and pumping harder gets no more out of it.
import { panel, esc, icon, $, $$ } from './ui.js';
import { getSettings, saveSettings } from './db.js';
import { strikeShares } from './pumptest.js';
import { flowText } from './groundwater.js';

const FT = 0.3048;
/** Drillers give yield in inches: the depth of water flowing over a 90° V-notch. Flow ≈ 597 L/hr × inches^2.5. */
export const inchToLph = q => 597 * Math.pow(Math.max(0, q), 2.5);
export const lphToInch = l => Math.pow(Math.max(0, l) / 597, 0.4);
/** A usual motor size for a bore this deep. */
export const hpFor = ft => (ft <= 300 ? 3 : ft <= 500 ? 5 : ft <= 750 ? 7.5 : ft <= 1000 ? 10 : 12.5);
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

/** The part of the bore's yield (0–1) from cracks below this water level; 1 when the driller's flows are not known. */
function wetShare(strikes, swlFt) {
  const sh = strikeShares({ strikes });
  if (!sh.length || sh.some(s => s.share == null)) return 1;
  return Math.min(1, sh.reduce((a, s) => a + (s.ft > swlFt ? s.share : 0), 0));
}

/**
 * One day (24 h from power-on), in 10-second steps. Depths in feet, flows in litres an hour. Also tracks the
 * lowest level while the power is on and when the level first falls below each crack (`exposed`, minutes).
 */
export function simulate(p) {
  const swl = p.swlFt, stop = Math.max(swl + 5, p.pumpFt - 5), sRef = Math.max(10, p.depthFt - (p.refSwl ?? swl));
  const wet = wetShare(p.strikes, swl), specWet = p.spec ? Math.min(1, wet / (wetShare(p.strikes, p.specSwl ?? swl) || 1)) : 1;
  const r = (p.diaIn * 0.0254) / 2, perFt = Math.PI * r * r * 1000 * FT * STORE; // litres per foot of drawdown
  const inflow = s => (p.spec ? p.spec * specWet * s : p.yieldLph * wet * Math.min(1, s / sRef));
  const powerMin = Math.min(24, Math.max(0, p.powerHrs)) * 60;
  const cracks = (p.strikes || []).map(s => s.ft), exposed = cracks.map(() => null);
  let lvl = swl, on = false, offUntil = 0, firstStop = null, runMin = 0, trips = 0, water = 0, offLvl = null, back90 = null, settle = null, lowest = swl;
  const series = [], tripsAt = [];
  for (let t = 0; t < 1440; t++) {
    const power = t < powerMin;
    if (!power) on = false;
    else if (!on && t >= offUntil && lvl < stop - 1) on = true; // starts, or restarts after a dry-run stop
    if (t === powerMin) offLvl = lvl;
    for (let k = 0; k < 6; k++) {
      const q = on ? pumpLph(p.hp, lvl, p.eff) : 0;
      if (on) { runMin += 1 / 6; water += q / 360; } // a motor that stops within the minute counts only the seconds it ran
      lvl = Math.max(swl, lvl + (q - inflow(lvl - swl)) / 360 / perFt);
      if (on && lvl >= stop) break;
    }
    if (power) {
      lowest = Math.max(lowest, lvl);
      cracks.forEach((ft, i) => { if (exposed[i] == null && ft > swl && lvl >= ft) exposed[i] = t + 1; });
    }
    if (on && lvl >= stop) { on = false; trips++; tripsAt.push(t); firstStop ??= t + 1; offUntil = t + 1 + p.restartMin; }
    if (power && on) settle = lvl;
    if (offLvl != null && back90 == null && lvl - swl <= 0.1 * (offLvl - swl)) back90 = t - powerMin;
    if (t % 5 === 0) series.push([t, lvl, on]);
  }
  series.push([1440, lvl, false]);
  return { firstStop, runMin, trips, tripsAt, water, series, stop, settle, back90, offLvl, lowest, exposed, maxIn: inflow(stop - swl), kwh: (p.hp * 0.746 / 0.85) * runMin / 60, startLph: pumpLph(p.hp, swl, p.eff) };
}

/** Each crack's state with this water level and motor: 'dry' (above the water), 'exp' (pulled dry while pumping) or 'feed'. */
function crackStates(p, sim) {
  const shares = strikeShares({ strikes: p.strikes });
  const list = shares.map(s => {
    const i = p.strikes.findIndex(x => x.ft === s.ft);
    const state = s.ft <= p.swlFt ? 'dry' : sim.exposed[i] != null ? 'exp' : 'feed';
    return { ...s, state, at: sim.exposed[i] };
  });
  // The main crack: the one that added most water when drilled (else the deepest) of those below the water level
  const main = list.filter(c => c.state !== 'dry').sort((a, b) => (b.add ?? -1) - (a.add ?? -1) || b.ft - a.ft)[0] || null;
  return { list, main };
}
/** The biggest usual motor, smaller than this one, that keeps the crack at `ft` under water all day. */
function hpKeeping(p, ft) {
  const i = p.strikes.findIndex(x => x.ft === ft);
  return HP_CHOICES.filter(h => h < p.hp).reverse().find(hp => simulate({ ...p, hp }).exposed[i] == null) ?? null;
}
const STATE_COLOR = { feed: '#0369a1', exp: '#ea580c', dry: '#94a3b8' };

/* ---------- Charts ---------- */
function levelChart(p, sim, cs) {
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
  const cracks = cs.list.filter(c => c.ft > dTop && c.ft < dBot).map(c => {
    const col = STATE_COLOR[c.state], main = c === cs.main;
    return `<line x1="${l}" x2="${W - r}" y1="${f1(Y(c.ft))}" y2="${f1(Y(c.ft))}" stroke="${col}" stroke-width="${main ? 2 : 1.2}" stroke-dasharray="${main ? '' : '5 3'}"/>`;
  }).join('');
  const labels = cs.list.filter(c => c.ft > dTop && c.ft < dBot).map(c => {
    const col = STATE_COLOR[c.state], main = c === cs.main;
    return `<text x="${W - r - 2}" y="${f1(Y(c.ft) - 3)}" font-size="9.5" text-anchor="end" fill="${col}" font-weight="${main ? 800 : 600}" paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">${main ? 'MAIN · ' : ''}crack ${Math.round(c.ft)}${c.q != null ? ` · ${flowText(c.q)}` : ''}</text>`;
  }).join('');
  const trips = sim.tripsAt.map(m => `<path d="M${f1(X(m))},${f1(Y(sim.stop) + 3)} l-4,7 h8 z" fill="#dc2626"/>`).join('');
  return `<svg class="pc-chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water level in the bore through the day" font-family="system-ui, sans-serif">
    <rect x="${l}" y="${t}" width="${f1(X(pw) - l)}" height="${H - t - b}" fill="#fef9c3"/>
    <text x="${l + 2}" y="${t - 6}" font-size="9.5" fill="#a16207" font-weight="600">power on ${p.powerHrs} h</text>
    ${grid.join('')}${cracks}
    <line x1="${l}" x2="${W - r}" y1="${f1(Y(p.swlFt))}" y2="${f1(Y(p.swlFt))}" stroke="#1d4ed8" stroke-width="1.2"/>
    <text x="${l + 4}" y="${f1(Y(p.swlFt) - 3)}" font-size="9.5" fill="#1d4ed8" font-weight="600">at rest ${Math.round(p.swlFt)}</text>
    <line x1="${l}" x2="${W - r}" y1="${f1(Y(p.pumpFt))}" y2="${f1(Y(p.pumpFt))}" stroke="#334155" stroke-width="2"/>
    <text x="${W - r - 2}" y="${f1(Math.min(Y(p.pumpFt) + 11, H - b + 3))}" font-size="9.5" text-anchor="end" fill="#334155" font-weight="700" paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">pump ${Math.round(p.pumpFt)} ft</text>
    ${segs.join('')}${trips}${labels}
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

/** What happens to each crack at this level and HP, and the same through the seasons. */
function cracksHtml(p, sim, cs, seasons, fromNear) {
  if (!cs.list.length) return `<p class="hint">Add the depths where water was struck when this bore was drilled (Edit → Water struck at). Then this shows which crack gives the water.</p>`;
  const amt = c => (c.q != null ? ` (${flowText(c.q)} when drilled)` : '');
  const f = [];
  const m = cs.main, at = m && `<b>${Math.round(m.ft)} ft</b>${amt(m)}`;
  if (!m) f.push(['warn', `The water level (${Math.round(p.swlFt)} ft) is below every recorded crack. At this level the bore gets little or no water – the motor would only empty what stands in it.`]);
  else {
    const lead = m.add != null ? `Most water comes from the crack at ${at}.` : `The deepest crack, at ${at}, is the one to count on.`;
    if (m.state === 'feed') f.push(['main', `${lead} With a ${p.hp} HP motor it stays under water all day, so it keeps feeding the bore.`]);
    else {
      const ok = hpKeeping(p, m.ft);
      f.push(['main', `${lead} But a ${p.hp} HP motor pulls the level below it after <b>${hm(m.at)}</b>: the motor takes more than the cracks give.${ok ? ` A motor of <b>${ok} HP</b> or less keeps it under water all day.` : ''}`]);
    }
    if (m.add == null) f.push(['info', 'Add how much water each crack gave when drilled (Edit) to see which one gives the most.']);
  }
  const firstOut = cs.list.find(c => c.state === 'exp' && c !== cs.main);
  for (const c of cs.list) {
    if (c === cs.main) continue;
    if (c.state === 'feed') f.push(['ok', `Crack at ${Math.round(c.ft)} ft${amt(c)} also stays under water and keeps feeding.`]);
    else if (c.state === 'exp') f.push(['exp', `Crack at <b>${Math.round(c.ft)} ft</b>${amt(c)} is under water at rest, but this motor pulls the level below it after <b>${hm(c.at)}</b>.${c === firstOut ? ' From then its water only falls in from above, and pumping harder gets no more from it. It is the first to fail when levels drop.' : ''}`]);
    else f.push(['dry', `Crack at ${Math.round(c.ft)} ft${amt(c)} is above the water level (${Math.round(p.swlFt)} ft) – dry at this level.`]);
  }
  // Season by season: the same motor at each water level
  let grid = '';
  if (seasons.length > 1) {
    const cell = (c, s) => {
      const i = p.strikes.findIndex(x => x.ft === c.ft);
      if (c.ft <= s.swl) return '<td class="pc-dry">above water</td>';
      if (s.sim.exposed[i] != null) return `<td class="pc-exp">${hm(s.sim.exposed[i])}</td>`;
      return '<td class="pc-feed">all day</td>';
    };
    grid = `<div class="pc-gridwrap"><table class="pc-grid"><thead><tr><th>${p.hp} HP</th>${seasons.map(s => `<th>${esc(s.label)}<small>${Math.round(s.swl)} ft</small></th>`).join('')}</tr></thead>
      <tbody>${cs.list.map(c => `<tr><th>Crack ${Math.round(c.ft)}${c.q != null ? `<small>${flowText(c.q)}</small>` : ''}</th>${seasons.map(s => cell(c, s)).join('')}</tr>`).join('')}
      <tr><th>Runs non-stop</th>${seasons.map(s => `<td>${s.sim.firstStop ? hm(s.sim.firstStop) : `all ${p.powerHrs} h`}</td>`).join('')}</tr>
      <tr><th>Water a day</th>${seasons.map(s => `<td>${n0(s.sim.water / 1000)}k L</td>`).join('')}</tr></tbody></table></div>
      <p class="small muted" style="margin-top:4px">${seasons.some(s => s.label === 'Measured') ? 'Measured is your own reading. ' : ''}After rains, Summer and Driest are the levels in government wells nearby.</p>`;
  }
  return `${fromNear ? `<p class="small muted">Crack depths taken from ${esc(fromNear)} – a new bore will meet cracks at other depths.</p>` : ''}
    ${f.map(([k, t]) => `<div class="pt-f ${k}">${t}</div>`).join('')}
    ${grid ? `<div class="section-title" style="margin-top:12px">Through the seasons</div><p class="small muted" style="margin:0 0 4px">How long each crack stays under water while pumping – a crack the level falls below gives less.</p>${grid}` : ''}`;
}

/* ---------- Starting values and the one-glance result ---------- */
const sortStrikes = d => (d.strikes || []).filter(s => s.ft > 0).sort((a, b) => a.ft - b.ft);
function startValues(d, saved) {
  const depthFt = d.depthFt || 600;
  return {
    depthFt, swlFt: d.swlFt ?? 150, pumpFt: d.pumpFt || Math.max(50, depthFt - 40), hp: d.hp || 5, yieldLph: d.yieldLph || inchToLph(1),
    diaIn: d.diaIn || 6.5, powerHrs: 12, eff: 40, restartMin: 30, ...(saved || {}),
  };
}

/**
 * The same, but always with an answer: with no water level known it takes 150 ft, and when the water stands at or
 * below the pump it returns a day with no water (`none`).
 */
export async function analysisFor(d) {
  const a = await quickAnalysis({ ...d, swlFt: d.swlFt ?? 150 });
  if (a) return a;
  const v = startValues(d, (await getSettings()).pumpCalc), strikes = sortStrikes(d).filter(s => s.ft <= v.depthFt);
  const p = { ...v, eff: v.eff / 100, refSwl: d.refSwl ?? v.swlFt, spec: d.spec || null, specSwl: d.specSwl, strikes };
  return { p, none: true, main: null, list: strikes.map(s => ({ ...s, state: s.ft <= p.swlFt ? 'dry' : 'feed' })), sim: { water: 0, runMin: 0, firstStop: null, settle: null, lowest: p.swlFt, startLph: pumpLph(p.hp, p.swlFt, p.eff) } };
}

/** The analysis for a bore's starting values without opening the panel: {p, sim, main, list}, or null if it cannot run. */
export async function quickAnalysis(d) {
  if (d.swlFt == null) return null;
  const v = startValues(d, (await getSettings()).pumpCalc);
  if (v.pumpFt <= v.swlFt + 5) return null;
  const p = { ...v, eff: v.eff / 100, refSwl: d.refSwl ?? v.swlFt, spec: d.spec || null, specSwl: d.specSwl, strikes: sortStrikes(d).filter(s => s.ft <= v.depthFt) };
  const sim = simulate(p);
  return { p, sim, ...crackStates(p, sim) };
}

/** The result in a few lines, for the borewell's own screen. */
export async function summaryHtml(d) {
  const a = await quickAnalysis(d);
  if (!a) return `<p class="hint">${d.swlFt == null ? 'Add a water-level reading to see how long the motor can run and which crack gives the water.' : 'The pump depth is above the water level – check it with Edit.'}</p>`;
  const { p, sim, main, list } = a, pulled = list.filter(c => c.state === 'exp'), dry = list.filter(c => c.state === 'dry');
  const at = cs => cs.map(c => Math.round(c.ft)).join(', ');
  return `<div class="grid3 pc-stats">
      <div class="stat"><b>${sim.firstStop ? hm(sim.firstStop) : `All ${p.powerHrs} h`}</b><small>${sim.firstStop ? 'motor runs before a dry-run stop' : 'motor runs non-stop'}</small></div>
      <div class="stat"><b>${n0(sim.water / 1000)}k L</b><small>water a day</small></div>
      <div class="stat"><b>${main ? `${Math.round(main.ft)} ft` : list.length ? 'none' : '–'}</b><small>${!main ? (list.length ? 'crack under water' : 'main crack') : main.add == null ? 'deepest crack' : 'main crack – most water'}</small></div></div>
    <p class="small muted" style="margin:6px 0">Calculated for <b>${p.hp} HP</b>${d.hpGuess ? ' (a guess – add yours with Edit)' : ''} with water at <b>${Math.round(p.swlFt)} ft</b>${d.swlGuess ? ' (summer level in govt wells nearby)' : ''}${d.spec ? ', using your measured pump test' : d.yieldLph ? '' : ' and a guessed yield of 1 inch'}.${pulled.length ? ` The motor pulls the level below the crack${pulled.length > 1 ? 's' : ''} at ${at(pulled)} ft.` : ''}${dry.length ? ` Above the water, so dry: ${at(dry)} ft.` : ''}${list.length ? '' : ' Add the depths where water was struck (Edit) to see which crack feeds it.'}</p>`;
}

/* ---------- Panel ---------- */
/**
 * Open the pump analysis. `d` holds the starting values (feet, litres an hour): depthFt, swlFt, swlChoices
 * [{label, ft}], refSwl (water level the yield goes with), pumpFt, hp, yieldLph, diaIn, strikes [{ft, q}],
 * fromNear (whose crack depths these are, if not this bore's), spec (L/hr per ft of drawdown, from a pump test),
 * specSwl (rest level of that test), note, onManual (open the sounder pump test).
 */
export async function openPumpCalc(title, d) {
  const v = startValues(d, (await getSettings()).pumpCalc);
  const num = (id, label, val) => `<label class="field"><span>${label}</span><input id="${id}" type="number" inputmode="decimal" value="${val}"></label>`;
  const chips = (name, list, cur) => `<div class="pc-chips" data-chips="${name}">${list.map(([val, lab]) => `<button class="seg ${String(val) === String(cur) ? 'on' : ''}" data-v="${val}">${lab}</button>`).join('')}</div>`;
  const pn = panel({
    title: `Pump analysis${title ? ` · ${title}` : ''}`,
    body: `
      <p class="small" style="margin-top:4px">Worked out for <b id="pcFor"></b>: how much the motor lifts, against what the cracks give.${d.note ? ` <span class="muted">${esc(d.note)}</span>` : ''}</p>
      <div id="pcOut"></div>
      <div id="pcRest">
        <div class="section-title">Which cracks give the water</div>
        <div id="pcCracks"></div>
        <div class="section-title">Land it waters</div>
        <div id="pcIrr"></div>
        <div class="section-title">Which motor size</div>
        <div id="pcHpOut"></div>
      </div>
      <details class="note pc-more"><summary><b>Try another HP, water level or bore detail</b> (optional) · <span id="pcAuto"></span></summary>
      <div class="pc-key">
        <label class="field"><span>Water level at rest (ft)</span><input id="pcSwl" type="number" inputmode="decimal" value="${Math.round(v.swlFt)}"></label>
        ${d.swlChoices?.length ? chips('swl', d.swlChoices.map(c => [Math.round(c.ft), `${c.label} ${Math.round(c.ft)}`]), Math.round(v.swlFt)) : ''}
        <label class="field"><span>Motor (HP)</span><input id="pcHp" type="number" inputmode="decimal" value="${v.hp}"></label>
        ${chips('hp', HP_CHOICES.map(h => [h, `${h}`]), v.hp)}
      </div>
        <div class="grid2" style="margin-top:8px">${num('pcDepth', 'Bore depth (ft)', v.depthFt)}${num('pcPump', 'Pump set at (ft)', v.pumpFt)}</div>
        <label class="field"><span>Bore yield – what the cracks give (as the driller measured it)</span><div class="inline"><input id="pcYield" type="number" inputmode="decimal" value="${+lphToInch(v.yieldLph).toFixed(2)}"><select id="pcYU" class="unit"><option value="inch">inch</option><option value="lph">L/hr</option></select></div></label>
        ${d.spec ? `<label class="check"><input type="checkbox" id="pcSpec" checked> Use my measured pump test (${d.spec.toFixed(1)} L/hr for each foot the level falls)</label>` : ''}
        <div class="grid2">${num('pcPower', 'Power hours a day', v.powerHrs)}<label class="field"><span>Bore diameter (inch)</span><select id="pcDia">${[4.5, 5, 6, 6.5, 7, 8, 10].map(x => `<option ${x === +v.diaIn ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
        <div class="grid2">${num('pcEff', 'Pump efficiency (%)', v.eff)}${num('pcRestart', 'Dry-run restart after (min)', v.restartMin)}</div>
        <p class="small muted">Efficiency: how much of the motor's power ends up lifting water – about 35–45% for a farm submersible; lower when old or worn.</p>
        ${d.onManual ? `<button class="btn ghost" style="width:100%" data-a="manual">${icon('chart')} Check with real readings</button>` : ''}
      </details>
      <p class="small muted">A calculated guide, not a measurement. Assumes: yield in inches measured over a V-notch (1 inch ≈ 600 L/hr, 2 inch ≈ 3,400 L/hr); the cracks give the full yield only when the level is drawn down near the bottom, and less when the water level is deeper; the bore and the cracks right around it hold twice the bore's own volume; the dry-run switch stops the motor when water reaches the pump.</p>`,
    foot: '<button class="btn water" data-a="close" style="flex:1">Done</button>',
  });
  const el = pn.el;
  $('[data-a="close"]', el).onclick = () => pn.close();
  $('[data-a="manual"]', el)?.addEventListener('click', () => { pn.close(); d.onManual(); });

  const read = () => {
    const g = id => { const x = parseFloat($(id, el).value); return Number.isFinite(x) ? x : null; };
    const unitV = $('#pcYU', el).value, y = g('#pcYield') ?? 0;
    return {
      depthFt: Math.max(20, g('#pcDepth') ?? v.depthFt), pumpFt: g('#pcPump') ?? v.pumpFt, swlFt: Math.max(0, g('#pcSwl') ?? v.swlFt),
      yieldLph: unitV === 'inch' ? inchToLph(y) : y, hp: Math.max(0.5, g('#pcHp') ?? v.hp), powerHrs: Math.min(24, Math.max(0, g('#pcPower') ?? 12)),
      diaIn: +$('#pcDia', el).value, eff: Math.min(0.8, Math.max(0.1, (g('#pcEff') ?? 40) / 100)), restartMin: Math.max(1, g('#pcRestart') ?? 30),
      refSwl: d.refSwl ?? v.swlFt, spec: $('#pcSpec', el)?.checked ? d.spec : null, specSwl: d.specSwl,
      strikes: sortStrikes(d).filter(s => s.ft <= Math.max(20, g('#pcDepth') ?? v.depthFt)),
    };
  };

  const render = () => {
    const p = read();
    const yIn = lphToInch(p.yieldLph);
    $('#pcAuto', el).textContent = `${Math.round(p.depthFt)} ft deep, pump at ${Math.round(p.pumpFt)} ft, yield ${p.spec ? 'from pump test' : `${yIn.toFixed(yIn < 1 ? 2 : 1)} inch`}, ${p.powerHrs} h power`;
    $('#pcFor', el).textContent = `${p.hp} HP with water at ${Math.round(p.swlFt)} ft`;
    const bad = p.pumpFt <= p.swlFt + 5 ? `Water stands at ${Math.round(p.swlFt)} ft and the pump is at ${Math.round(p.pumpFt)} ft, so the motor gets no water. ${p.depthFt > p.swlFt + 45 ? `Lowering the pump toward ${Math.round(p.depthFt - 40)} ft would reach it.` : 'The bore is too shallow for this water level.'}` : p.pumpFt > p.depthFt ? 'The pump cannot be set deeper than the bore.' : '';
    $('#pcRest', el).hidden = !!bad;
    if (bad) { $('#pcOut', el).innerHTML = `<div class="pt-f warn">${bad}</div>`; return; }
    const sim = simulate(p), cs = crackStates(p, sim);
    const runs = sim.firstStop ? `<b>${hm(sim.firstStop)}</b><small>non-stop, then a dry-run stop</small>` : `<b>All ${p.powerHrs} h</b><small>runs non-stop</small>`;
    const lines = [];
    lines.push(`From ${Math.round(p.swlFt)} ft the ${p.hp} HP motor lifts about <b>${n0(sim.startLph)} L/hr</b>; at this water level the cracks give up to about <b>${n0(sim.maxIn)} L/hr</b>.`);
    if (sim.firstStop) lines.push(`The motor takes more than the cracks give, so after <b>${hm(sim.firstStop)}</b> the water falls to the pump and the dry-run switch stops it. Over ${p.powerHrs} h of power it runs <b>${hm(sim.runMin)}</b> in all and stops ${sim.trips} time${sim.trips > 1 ? 's' : ''}.`);
    else {
      const lv = sim.settle ?? sim.lowest;
      lines.push(`As the water falls, the motor lifts less and the cracks give more. They match at about <b>${Math.round(lv)} ft</b> (${Math.round(p.pumpFt - lv)} ft above the pump), giving about <b>${n0(pumpLph(p.hp, lv, p.eff))} L/hr</b>, so the motor can run through all ${p.powerHrs} h of power.`);
    }
    if (sim.back90 != null) lines.push(`After the power goes off, the water comes back to within 10% of the rest level in about ${hm(sim.back90)}.`);
    else if (sim.offLvl != null && sim.offLvl > p.swlFt + 2) lines.push('After the power goes off, the water does not fully come back before the next day – the bore is being over-used.');
    lines.push(`Power used: about ${n0(sim.kwh)} kWh a day.`);
    $('#pcOut', el).innerHTML = `
      <div class="section-title">Result</div>
      <div class="grid3 pc-stats">
        <div class="stat">${runs}</div>
        <div class="stat"><b>${n0(sim.water / 1000)}k L</b><small>water a day</small></div>
        <div class="stat"><b>${Math.round(sim.lowest)} ft</b><small>lowest level while pumping</small></div>
      </div>
      <div class="gw-profile">${levelChart(p, sim, cs)}</div>
      <div class="small muted" style="margin:-4px 0 6px"><span style="color:#ea580c">━</span> level while the motor runs · <span style="color:#16a34a">━</span> motor off · <span style="color:#dc2626">▲</span> dry-run stop · cracks: <span style="color:#0369a1">feeding</span>, <span style="color:#ea580c">pulled dry</span>, <span style="color:#94a3b8">above the water</span></div>
      ${lines.map(t => `<p class="pc-line">${t}</p>`).join('')}`;
    // Cracks, now and through the seasons (the same motor at each water level on offer)
    const seasons = (d.swlChoices || []).filter(c => c.ft + 5 < p.pumpFt).map(c => ({ label: c.label, swl: c.ft, sim: simulate({ ...p, swlFt: c.ft }) }));
    $('#pcCracks', el).innerHTML = cracksHtml(p, sim, cs, seasons, d.fromNear);
    // Irrigation
    const land = (need, e) => { const a = (sim.water * e) / (need * 4047); return a >= 10 ? `${Math.round(a)} ac` : a >= 1 ? `${a.toFixed(1)} ac` : `${Math.round(a * 100)} cents`; };
    $('#pcIrr', el).innerHTML = `<p class="pc-line">What ${n0(sim.water / 1000)}k L a day can water every day in the hottest weeks:</p>
      <div class="pc-gridwrap"><table class="pc-grid"><thead><tr><th>Crop</th>${Object.values(METHODS).map(([lab]) => `<th>${esc(lab)}</th>`).join('')}</tr></thead>
      <tbody>${Object.values(CROPS).map(([lab, need]) => `<tr><th>${esc(lab)}</th>${Object.values(METHODS).map(([, e]) => `<td>${land(need, e)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="small muted" style="margin-top:4px">Flood puts about half of the water to use, sprinklers 75% and drip 90%. In cooler months the same water covers more land.</p>`;
    // Motor sizes
    const list = [...new Set([...HP_CHOICES, p.hp])].sort((x, y) => x - y);
    const rows = list.map(hp => { const s = simulate({ ...p, hp }); return { hp, water: s.water, firstStop: s.firstStop }; });
    // Best: the motor that gives most without ever running dry, if that is at least 80% of what any motor gets; else the smallest that gets nearly all
    const maxW = Math.max(...rows.map(x => x.water)), steady = rows.filter(x => !x.firstStop && x.water >= 0.8 * maxW).sort((x, y) => y.water - x.water || x.hp - y.hp)[0];
    const bestRow = steady || rows.find(x => x.water >= 0.95 * maxW), bestHp = bestRow.hp, mine = rows.find(x => x.hp === p.hp), kL = x => `<b>${n0(x.water / 1000)}k L</b>`;
    $('#pcHpOut', el).innerHTML = `<div class="gw-profile">${hpChart(rows, p.hp, bestHp)}</div>
      <p class="pc-line">${bestHp === p.hp ? `<b>${p.hp} HP is a good match</b> for this bore.` : bestHp < p.hp ? `<b>${bestHp} HP</b> suits this bore better: ${kL(bestRow)} a day against ${kL(mine)} with ${p.hp} HP${bestRow.firstStop ? '' : ', without running dry'}. The bore, not the motor, is the limit – a bigger motor only empties it faster and stops more often, which wears the motor.` : `A bigger motor (<b>${bestHp} HP</b>) would get more: ${kL(bestRow)} a day against ${kL(mine)}.`}</p>`;
    saveSettings({ pumpCalc: { powerHrs: p.powerHrs, eff: Math.round(p.eff * 100), restartMin: p.restartMin } });
  };

  el.addEventListener('input', e => { if (e.target.closest('input,select')) render(); });
  $$('[data-chips]', el).forEach(box => box.addEventListener('click', e => {
    const b = e.target.closest('[data-v]');
    if (!b) return;
    $$('.seg', box).forEach(x => x.classList.toggle('on', x === b));
    $(box.dataset.chips === 'hp' ? '#pcHp' : '#pcSwl', el).value = b.dataset.v;
    render();
  }));
  const syncChips = (name, id) => $(id, el).addEventListener('input', () => $$(`[data-chips="${name}"] .seg`, el).forEach(x => x.classList.toggle('on', x.dataset.v === $(id, el).value)));
  syncChips('hp', '#pcHp'); syncChips('swl', '#pcSwl');
  $('#pcYU', el).addEventListener('change', e => {
    const inp = $('#pcYield', el), x = parseFloat(inp.value) || 0;
    inp.value = e.target.value === 'lph' ? Math.round(inchToLph(x)) : +lphToInch(x).toFixed(2);
    render();
  });
  render();
}
