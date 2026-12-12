// Drilling cost: what a borewell costs at each depth, with the user's own driller and dealer rates. Rigs charge
// by the foot with a rate that steps up every 100 ft below the first 300 ft, so each extra 100 ft costs more
// than the last. The starting rates are rough and every one can be changed; they are remembered on this phone
// and the drilling-day log uses the same ones for its running cost.
import { panel, esc, icon, $, $$ } from './ui.js';
import { getSettings, saveSettings } from './db.js';
import { hpFor } from './pumpcalc.js';

const FIRST = 300; // the first slab, ft; then one slab per 100 ft
const DEF = { base: 105, step: 15, slabs: {}, casingFt: 60, casingRate: 450, otherDrill: 5000, pipeRate: 110, otherPump: 12000, motor: {} };
const inr = v => `₹${Math.round(v).toLocaleString('en-IN')}`;
const lakh = v => (v >= 99500 ? `₹${(v / 1e5).toFixed(2)} L` : `₹${Math.round(v / 1000)}k`);
/** Motor + pump, when the user has not given a price: a rough figure that grows with the HP. */
const motorGuess = hp => Math.round((8000 + 6500 * hp) / 1000) * 1000;

export async function getCostRates() {
  return { ...DEF, ...((await getSettings()).drillCost || {}) };
}
const slabTo = i => FIRST + i * 100;
const slabRate = (r, i) => r.slabs?.[i] ?? r.base + r.step * i;

/** Cost (₹) of a bore `ft` deep: {drill, casing, other, motor, pipe, dig (all but the pump set), pump, total, hp}. */
export function costAt(ft, r, { hp, casingFt } = {}) {
  let drill = 0;
  for (let i = 0, from = 0; from < ft; i++) { const to = Math.min(ft, slabTo(i)); drill += (to - from) * slabRate(r, i); from = to; }
  const h = hp || hpFor(ft), casing = Math.min(ft, casingFt ?? r.casingFt) * r.casingRate, dig = drill + casing + r.otherDrill;
  const motor = r.motor?.[h] ?? motorGuess(h), pipe = Math.max(0, ft - 40) * r.pipeRate, pump = motor + pipe + r.otherPump;
  return { drill, casing, other: r.otherDrill, dig, motor, pipe, otherPump: r.otherPump, pump, total: dig + pump, hp: h };
}

/* ---------- Chart: cost by depth, stacked ---------- */
const PARTS = [['drill', 'Drilling', '#257de0'], ['casing', 'Casing & rig charges', '#f47230'], ['pump', 'Motor, pipe & cable', '#00b894']];
const partsOf = c => ({ drill: c.drill, casing: c.casing + c.other, pump: c.pump });

function costChart(rows, sel) {
  const W = 360, H = 216, l = 46, r = 8, t = 26, b = 26, max = Math.max(...rows.map(x => x.c.total));
  const step = [25000, 50000, 100000, 200000, 500000].find(s => max / s <= 5) || 1000000, top = Math.ceil(max / step) * step;
  const Y = v => H - b - ((H - t - b) * v) / top, band = (W - l - r) / rows.length, bw = Math.min(24, band * 0.6);
  const f = v => v.toFixed(1);
  const grid = [];
  for (let v = 0; v <= top; v += step) grid.push(`<line x1="${l}" x2="${W - r}" y1="${f(Y(v))}" y2="${f(Y(v))}" stroke="#e5e7eb"/><text x="${l - 6}" y="${f(Y(v) + 3.5)}" font-size="10" text-anchor="end" fill="#64748b">${v ? (v >= 1e5 ? `${+(v / 1e5).toFixed(1)} L` : `${v / 1000}k`) : '0'}</text>`);
  const cols = rows.map(({ ft, c }, i) => {
    const x = l + band * i + (band - bw) / 2, p = partsOf(c), on = ft === sel;
    let y0 = 0;
    const seg = PARTS.map(([k, , col], j) => {
      const a = Y(y0), y1 = y0 + p[k], z = Y(y1) + (j < PARTS.length - 1 ? 2 : 0); y0 = y1;
      const h = Math.max(0.5, a - z), rr = j === PARTS.length - 1 ? Math.min(4, h) : 0;
      return `<path d="M${f(x)},${f(a)} V${f(z + rr)} q0,${-rr} ${rr},${-rr} H${f(x + bw - rr)} q${rr},0 ${rr},${rr} V${f(a)} z" fill="${col}"/>`;
    }).join('');
    return `<g data-ft="${ft}" style="cursor:pointer"><rect x="${f(l + band * i)}" y="${t - 18}" width="${f(band)}" height="${H - t + 18}" fill="${on ? '#eff6ff' : 'transparent'}" rx="6"/>${seg}
      <text x="${f(x + bw / 2)}" y="${f(Y(c.total) - 5)}" font-size="10" text-anchor="middle" fill="#0f172a" font-weight="${on ? 800 : 500}">${(c.total / 1e5).toFixed(1)}</text>
      <text x="${f(x + bw / 2)}" y="${H - b + 15}" font-size="10.5" text-anchor="middle" fill="#334155" font-weight="${on ? 800 : 500}">${ft}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Cost of the borewell at each depth" font-family="system-ui, sans-serif">
    ${grid.join('')}${cols}<text x="${l - 6}" y="11" font-size="10" text-anchor="end" fill="#64748b">₹</text></svg>
    <div class="dc-legend">${PARTS.map(([, lab, col]) => `<span><i style="background:${col}"></i>${lab}</span>`).join('')}</div>
    <div class="small muted">Total in lakh ₹ above each column; depth in feet below. Tap a column to pick that depth.</div>`;
}

/* ---------- Panel ---------- */
/** `d`: {depthFt, casingFt, title, note}. `onUse(cost)` adds a button that hands back the drilling cost (₹). */
export async function openDrillCost(d = {}) {
  const r = await getCostRates();
  if (d.casingFt) r.casingFt = Math.round(d.casingFt);
  let ft = Math.round((d.depthFt || 600) / 10) * 10, hp = d.hp || null;
  const num = (id, label, val, extra = '') => `<label class="field"><span>${label}</span><input id="${id}" type="number" inputmode="decimal" value="${val}" ${extra}></label>`;
  const pn = panel({
    title: `Drilling cost${d.title ? ` · ${d.title}` : ''}`,
    body: `
      <p class="small" style="margin-top:4px">The starting rates are rough. Put in <b>your driller's and dealer's rates</b> once; the app remembers them.${d.note ? ` <span class="muted">${esc(d.note)}</span>` : ''}</p>
      <div class="pc-key">
        ${num('dcFt', 'Depth (ft)', ft)}
        <div class="pc-chips" id="dcDepths">${[300, 400, 500, 600, 800, 1000].map(x => `<button class="seg" data-v="${x}">${x}</button>`).join('')}</div>
        <div class="grid2">${num('dcBase', `First ${FIRST} ft (₹/ft)`, r.base)}${num('dcStep', 'Then + per 100 ft (₹/ft)', r.step)}</div>
      </div>
      <details class="note pc-more"><summary>All rates – casing, rig, motor, pipe</summary>
        <div class="grid2" style="margin-top:8px">${num('dcCas', 'Casing length (ft)', r.casingFt)}${num('dcCasR', 'Casing (₹/ft)', r.casingRate)}</div>
        ${num('dcOth', 'Rig transport, flushing, food (₹)', r.otherDrill)}
        <div class="grid2"><label class="field"><span>Motor (HP)</span><select id="dcHp"></select></label>${num('dcMot', 'Motor + pump (₹)', '')}</div>
        <div class="grid2">${num('dcPipe', 'Pipe + cable (₹/ft)', r.pipeRate)}${num('dcOthP', 'Starter, labour (₹)', r.otherPump)}</div>
        <div class="section-title">Rate for each depth</div>
        <p class="small muted" style="margin-top:0">If your driller quoted each step, type it here.</p>
        <div id="dcSlabs"></div>
        <button class="btn small ghost" data-a="reset">Back to the starting rates</button>
      </details>
      <div id="dcOut"></div>`,
    foot: `<button class="btn water" data-a="close" style="flex:1">Done</button>`,
  });
  const el = pn.el;
  $('[data-a="close"]', el).onclick = () => pn.close();
  $('#dcHp', el).innerHTML = [3, 5, 7.5, 10, 12.5, 15, 20].map(h => `<option>${h}</option>`).join('');

  const slabsHtml = () => { $('#dcSlabs', el).innerHTML = `<div class="dc-slabs">${Array.from({ length: 13 }, (_, i) => `<label><span>${i ? slabTo(i - 1) : 0}–${slabTo(i)} ft</span><input type="number" inputmode="decimal" data-slab="${i}" value="${slabRate(r, i)}"></label>`).join('')}</div>`; };
  const syncPump = () => { const h = hp || hpFor(ft); $('#dcHp', el).value = h; $('#dcMot', el).value = r.motor?.[h] ?? motorGuess(h); };

  const render = () => {
    const c = costAt(ft, r, { hp }), next = costAt(ft + 100, r, { hp });
    $$('#dcDepths .seg', el).forEach(x => x.classList.toggle('on', +x.dataset.v === ft));
    const marks = [...new Set([300, 400, 500, 600, 800, 1000, ft])].sort((a, b) => a - b).filter(x => x >= 100);
    const rows = marks.map(x => ({ ft: x, c: costAt(x, r, { hp: x === ft ? hp : null }) }));
    // How much deeper the price of starting a new bore would take you
    let extra = 0; while (costAt(ft + extra + 10, r).dig - c.dig < c.dig && extra < 1500) extra += 10;
    const line = (lab, v, sub = '') => `<tr><td>${lab}${sub ? `<small>${sub}</small>` : ''}</td><td>${inr(v)}</td></tr>`;
    $('#dcOut', el).innerHTML = `
      <div class="section-title">${ft} ft borewell</div>
      <div class="grid3 pc-stats">
        <div class="stat"><b>${lakh(c.total)}</b><small>total, ready to pump</small></div>
        <div class="stat"><b>${lakh(c.dig)}</b><small>drilling part – lost if the bore is dry</small></div>
        <div class="stat"><b>+${lakh(next.dig - c.dig)}</b><small>to drill the next 100 ft</small></div>
      </div>
      <div class="gw-profile" id="dcChart">${costChart(rows, ft)}</div>
      <table class="dc-table"><tbody>
        ${line('Drilling', c.drill, `${ft} ft, average ₹${Math.round(c.drill / ft)}/ft`)}
        ${line('Casing', c.casing, `${Math.min(ft, r.casingFt)} ft × ₹${r.casingRate}`)}
        ${line('Rig transport, flushing, food', c.other)}
        ${line(`Motor + pump, ${c.hp} HP`, c.motor, r.motor?.[c.hp] == null ? 'rough guess – enter your dealer’s price' : '')}
        ${line('Pipe + cable', c.pipe, `${Math.max(0, ft - 40)} ft × ₹${r.pipeRate}`)}
        ${line('Starter, fittings, labour', c.otherPump)}
        <tr class="tot"><td>Total</td><td>${inr(c.total)}</td></tr></tbody></table>
      <div class="section-title">Go deeper, or drill somewhere else?</div>
      <p class="pc-line">If there is no water at ${ft} ft, a new ${ft} ft bore costs another <b>${inr(c.dig)}</b>. The same money takes this bore about <b>${extra} ft deeper</b>, to ${ft + extra} ft${ft + extra > 1200 ? ' (check how deep the rig can go)' : ''}.</p>
      <p class="small muted">Going deeper is cheaper, but deep rock has fewer cracks: compare with the depths where bores near you struck water.</p>
      ${d.onUse ? `<button class="btn" style="width:100%" data-a="use">${icon('check')} Save ${inr(c.dig)} as this bore's drilling cost</button>` : ''}`;
    $('[data-a="use"]', el)?.addEventListener('click', () => { pn.close(); d.onUse(Math.round(c.dig)); });
    $$('#dcChart [data-ft]', el).forEach(g => g.addEventListener('click', () => setFt(+g.dataset.ft)));
    const { base, step, slabs, casingFt, casingRate, otherDrill, pipeRate, otherPump, motor } = r;
    saveSettings({ drillCost: { base, step, slabs, casingFt, casingRate, otherDrill, pipeRate, otherPump, motor } });
  };
  const setFt = v => { ft = v; $('#dcFt', el).value = v; syncPump(); render(); };

  $$('#dcDepths .seg', el).forEach(x => { x.onclick = () => setFt(+x.dataset.v); });
  el.addEventListener('input', e => {
    const id = e.target.id, v = parseFloat(e.target.value), ok = Number.isFinite(v) && v >= 0;
    if (id === 'dcHp') { hp = v; syncPump(); return render(); }
    if (!ok) return;
    if (id === 'dcFt') { if (v < 20 || v > 2000) return; ft = Math.round(v); syncPump(); }
    else if (id === 'dcBase' || id === 'dcStep') { r[id === 'dcBase' ? 'base' : 'step'] = v; r.slabs = {}; slabsHtml(); }
    else if (id === 'dcCas') r.casingFt = v;
    else if (id === 'dcCasR') r.casingRate = v;
    else if (id === 'dcOth') r.otherDrill = v;
    else if (id === 'dcPipe') r.pipeRate = v;
    else if (id === 'dcOthP') r.otherPump = v;
    else if (id === 'dcMot') r.motor = { ...r.motor, [hp || hpFor(ft)]: v };
    else if (e.target.dataset.slab != null) r.slabs = { ...r.slabs, [e.target.dataset.slab]: v };
    else return;
    render();
  });
  $('[data-a="reset"]', el).onclick = () => {
    Object.assign(r, structuredClone(DEF));
    for (const [id, v] of [['dcBase', r.base], ['dcStep', r.step], ['dcCas', r.casingFt], ['dcCasR', r.casingRate], ['dcOth', r.otherDrill], ['dcPipe', r.pipeRate], ['dcOthP', r.otherPump]]) $(`#${id}`, el).value = v;
    slabsHtml(); syncPump(); render();
  };
  slabsHtml(); syncPump(); render();
}
