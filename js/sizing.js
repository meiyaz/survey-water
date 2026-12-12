// Pipe, cable and solar for a bore, worked out from its depth, water level and motor with nothing to fill in.
// Pipe: friction by Hazen–Williams (plastic, C = 140). Cable: voltage drop in copper at working temperature (IEC 60228
// resistances + 20%), kept within 3%. Solar: the least water a panel watt must give at each lift for AC pumps in the
// MNRE specification, scaled from its 7.15 kWh/m² day to the sunshine here, and never more than the bore itself
// can give in the sunny hours.
import { resultPanel } from './ui.js';
import { n0 } from './geo.js';
import { sunshine } from './weather.js';
import { boreAnalysis } from './bore.js';
import { simulate } from './pumpcalc.js';

const FT = 0.3048, MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const PIPES = [['1¼ inch', 35], ['1½ inch', 41], ['2 inch', 53], ['2½ inch', 66], ['3 inch', 78], ['4 inch', 102]]; // usual inside width, mm
const CABLES = [[1.5, 12.1, 14], [2.5, 7.41, 20], [4, 4.61, 27], [6, 3.08, 35], [10, 1.83, 48], [16, 1.15, 64], [25, 0.727, 84], [35, 0.524, 104]]; // mm², ohm/km at 20 °C, amps
const SUN = [[10, 99], [20, 49], [30, 35], [50, 21], [70, 14], [100, 9], [120, 8.5], [150, 6.7], [200, 5], [250, 4]]; // lift m, L a day per panel watt
const WATTS = 540; // a usual panel now

/** Metres of head lost to friction in 100 m of pipe. */
export const friction = (lph, mm) => (10.67 * 100 * Math.pow(lph / 3.6e6, 1.852)) / (Math.pow(140, 1.852) * Math.pow(mm / 1000, 4.87));
const speed = (lph, mm) => lph / 3.6e6 / (Math.PI * (mm / 2000) ** 2);
/** Full-load amps: three-phase 415 V from 3 HP, single-phase 230 V below. */
export const amps = hp => (hp < 3 ? (hp * 746) / (230 * 0.8 * 0.6) : (hp * 746) / (Math.sqrt(3) * 415 * 0.8 * 0.7));
/** Voltage drop (%) over `m` metres of copper cable. */
export const dropPct = (hp, ohmKm, m) => ((hp < 3 ? 2 / 230 : Math.sqrt(3) / 415) * amps(hp) * (m / 1000) * ohmKm * 1.2 * 0.8 * 100);
/** Litres a day for each panel watt at this lift, on a 7.15 kWh/m² day. Between the table's steps litres × lift changes evenly. */
export function perWatt(H) {
  if (H <= 10) return SUN[0][1];
  const i = SUN.findIndex(([h]) => h >= H);
  if (i < 0) return (4 * 250) / H;
  const [a, x] = SUN[i - 1], [b, y] = SUN[i], k = (H - a) / (b - a);
  return (a * x + (b * y - a * x) * k) / H;
}
const panelW = hp => (hp === 5 ? 4800 : hp * 900); // the specification's panel size for each motor
const kL = v => (v < 1 ? '0 L' : `${v < 9950 ? (v / 1000).toFixed(1) : n0(v / 1000)}k L`), kW = w => `${(w / 1000).toFixed(1)} kW`;

export function openSizing(at) {
  return resultPanel(`Pipe, cable & solar · ${at.label}`, async el => {
    let [bore, sun] = await Promise.all([boreAnalysis(at), sunshine(at.lat, at.lon)]), lower = '';
    // A pump recorded above the water: size for one set near the bottom, where it would have to go
    if (bore.none && bore.p.depthFt - 40 > bore.p.swlFt + 10) {
      lower = ` <b>The recorded pump depth (${Math.round(bore.p.pumpFt)} ft) is above the water, so this is for a pump lowered to ${Math.round(bore.p.depthFt - 40)} ft.</b>`;
      bore = await boreAnalysis({ ...at, w: { ...at.w, pumpFt: bore.p.depthFt - 40 } });
    }
    const { p, sim } = bore;
    const lph = sim.runMin ? (sim.water / sim.runMin) * 60 : sim.startLph, lvl = sim.settle ?? sim.lowest, pipeM = p.pumpFt * FT, cableM = pipeM + 20;
    const lift = lph && lph < 39000 ? (p.hp * 746 * p.eff * 3600) / (9.81 * lph) : lvl * FT * 1.1 + 3; // m: the average while the motor runs
    // Pipe: the smallest that loses no more than 6 m in 100 m and keeps the water under 2 m a second
    const pipes = PIPES.map(([name, mm]) => ({ name, per: friction(lph, mm), loss: (friction(lph, mm) * pipeM) / 100, v: speed(lph, mm) }));
    const pipe = pipes.find(x => x.per <= 6 && x.v <= 2) || pipes[pipes.length - 1], pi = pipes.indexOf(pipe), bar = Math.ceil((pipeM * 1.2) / 10);
    // Cable: the thinnest that carries the current and loses no more than 3%
    const A = amps(p.hp), cables = CABLES.map(([mm, r, max]) => ({ mm, drop: dropPct(p.hp, r, cableM), ok: A <= max }));
    const cable = cables.find(c => c.ok && c.drop <= 3) || cables[cables.length - 1], ci = cables.indexOf(cable);
    const row = (on, cells) => `<tr${on ? ' class="sz-on"' : ''}>${cells.map((c, i) => (i ? `<td>${c}</td>` : `<th>${c}</th>`)).join('')}</tr>`;
    const around = (list, i) => list.slice(Math.max(0, i - 2), i + 2), m1 = v => (v < 10 ? v.toFixed(1) : Math.round(v));
    // Solar
    const perW = perWatt(lift), yr = sun.reduce((a, b) => a + b, 0) / 12, lo = Math.min(...sun), hi = Math.max(...sun);
    const solar = hp => {
      const W = panelW(hp), most = simulate({ ...p, hp, powerHrs: 8 }).water, get = s => Math.min(most, perW * W * (s / 7.15));
      return { hp, W, yr: get(yr), lo: get(lo), capped: perW * W * (yr / 7.15) > most };
    };
    const sols = [...new Set([3, 5, 7.5, 10, p.hp])].sort((a, b) => a - b).map(solar), top = Math.max(...sols.map(s => s.yr)), pick = sols.find(s => s.yr >= 0.8 * top);
    const thin = pi ? pipes[pi - 1] : null;
    el.innerHTML = `
      <div class="grid3 pc-stats" style="margin-top:6px">
        <div class="stat"><b>${pipe.name}</b><small>pipe in the bore</small></div>
        <div class="stat"><b>${cable.mm} sq mm</b><small>copper cable</small></div>
        <div class="stat"><b>${kW(pick.W)}</b><small>solar panels, ${pick.hp} HP pump</small></div></div>
      <p class="small muted" style="margin:6px 0">${bore.line}${lower}</p>
      <div class="section-title">Pipe</div>
      <p class="pc-line">The motor lifts about <b>${n0(lph)} L/hr</b> through ${Math.round(p.pumpFt)} ft of pipe. A <b>${pipe.name}</b> pipe costs ${m1(pipe.loss)} m of extra lift in friction.${thin ? ` A ${thin.name} one costs ${m1(thin.loss)} m, so the motor works harder for less water.` : ''}</p>
      <table class="pc-grid"><thead><tr><th>Pipe</th><th>Extra lift</th><th>Extra power</th><th>Water speed</th></tr></thead><tbody>${around(pipes, pi).map(x => row(x === pipe, [x.name, `${m1(x.loss)} m`, `${Math.round((x.loss / lift) * 100)}%`, `${x.v.toFixed(1)} m/s`])).join('')}</tbody></table>
      <p class="pc-line">Ask for pipe rated <b>${bar} kg/cm²</b> or more. Going on to a far field, the same pipe costs another ${m1(pipe.per)} m of lift for every 100 m.</p>
      <div class="section-title">Cable</div>
      <p class="pc-line">A ${p.hp} HP motor draws about <b>${A.toFixed(0)} A</b> on ${p.hp < 3 ? 'single' : 'three'} phase. Over ${Math.round(cableM / FT)} ft (with 65 ft to the starter), <b>${cable.mm} sq mm copper</b> loses ${cable.drop.toFixed(1)}% of the voltage.${cable.drop > 3 ? ' That is above the usual 3% limit: ask the motor maker.' : ''}</p>
      <table class="pc-grid"><thead><tr><th>Copper cable</th><th>Voltage lost</th><th>Result</th></tr></thead><tbody>${around(cables, ci).map(c => row(c === cable, [`${c.mm} sq mm`, `${c.drop.toFixed(1)}%`, !c.ok ? 'too thin for the current' : c.drop <= 3 ? (c === cable ? 'fits' : 'better, costs more') : c === cable ? 'ask the maker' : c.drop <= 5 ? 'a little thin: motor runs warmer' : 'too thin, harms the motor'])).join('')}</tbody></table>
      <p class="small muted">Aluminium must be about two sizes thicker. If your line voltage is often low, go one size thicker. A star-delta starter uses two cables: follow the motor plate.</p>
      <div class="section-title">Solar pump</div>
      <p class="pc-line">A <b>${pick.hp} HP</b> solar pump with <b>${kW(pick.W)}</b> of panels (about ${Math.ceil(pick.W / WATTS)} of ${WATTS} W) ${pick.hp === p.hp ? 'suits this bore' : pick.hp < p.hp ? 'is enough for this bore' : 'gets the most from this bore'}. It should give about <b>${kL(pick.yr)}</b> on an average day and ${kL(pick.lo)} in ${MON[sun.indexOf(lo)]}, the dullest month. On ${p.powerHrs} h of mains power the ${p.hp} HP motor gets ${kL(sim.water)} a day.</p>
      <table class="pc-grid"><thead><tr><th>Pump</th><th>Panels</th><th>Average day</th><th>Dullest month</th></tr></thead><tbody>${sols.map(s => row(s === pick, [`${s.hp} HP`, kW(s.W), `${kL(s.yr)}${s.capped ? ' *' : ''}`, kL(s.lo)])).join('')}</tbody></table>
      ${sols.some(s => s.capped) ? '<p class="small muted">* The bore is the limit here, not the sun: more panels get no more water.</p>' : ''}
      <p class="small muted">Sunshine here: ${yr.toFixed(1)} kWh/m² a day over the year, ${hi.toFixed(1)} in ${MON[sun.indexOf(hi)]} (NASA POWER). Water for each panel watt is from the <a href="https://www.seci.co.in/Upload/Tender/SECI000093-4049247-Annexure-A(Technical-Specifications).pdf" target="_blank" rel="noopener">government solar pump specification</a>, for panels turned to the sun three times a day. Fixed panels give less.</p>
      <p class="note warn">A guide for asking prices. The pump maker's chart for your exact model decides the final sizes, and an electrician should do the wiring.</p>`;
  });
}
