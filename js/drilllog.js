// Drilling-day log: recorded tap by tap while the rig drills – each rod (depth), the rock coming out, every water
// strike with the total flow after it, and the casing. Each tap is saved at once into the borewell record
// (`w.drillLog`), so a closed app or a dead battery loses nothing. While drilling it shows how fast the bit goes,
// the cost so far, and the depths where bores nearby struck water. Finishing the log fills in the borewell
// record (depth, strikes, casing, yield), which is what the pump analysis and depth profile work from.
import { panel, popover, toast, confirmBox, esc, icon, vibrate, $, $$ } from './ui.js';
import { db, uid, getSettings, saveSettings } from './db.js';
import { keepAwake } from './gps.js';
import { haversine, fmtDist, n0 } from './geo.js';
import { inchToLph } from './pumpcalc.js';
import { costAt, getCostRates, openDrillCost } from './drillcost.js';
import { getWells, reload, showWell, boreHome, getPosition, nextCode, nearbyRecords } from './bore.js';

const FT = 0.3048;
const ROCKS = { soil: ['Soil / clay', '#c99a5b'], soft: ['Soft, weathered rock', '#dcc59a'], hard: ['Hard rock', '#a3abb5'], broken: ['Cracked rock', '#7f8ea3'] };
const FLOWS = [[0, 'Trace / damp'], [0.5, '½ inch'], [1, '1 inch'], [1.5, '1½ inch'], [2, '2 inch'], [3, '3 inch or more']];
const flowName = q => FLOWS.find(([v]) => v === q)?.[1] ?? `${q} inch`;
const rid = () => Math.random().toString(36).slice(2, 9);
const hhmm = t => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const mins = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

let unit = 'ft';
const show = ft => (unit === 'm' ? `${(ft * FT).toFixed(1)} m` : `${Math.round(ft)} ft`);
const toIn = ft => (ft == null ? '' : unit === 'm' ? +(ft * FT).toFixed(1) : Math.round(ft));
const fromIn = v => (v === '' || v == null || isNaN(+v) ? null : unit === 'm' ? +v / FT : +v);

/** What a log says: depth now, rock layers, water strikes (total flow after each), casing. Depths in feet. */
export function readLog(log) {
  const ev = [...(log?.ev || [])].sort((a, b) => a.ft - b.ft || a.t - b.t);
  const depth = Math.max(0, ...ev.map(e => e.ft));
  const rocks = ev.filter(e => e.k === 'rock').map((e, i, a) => ({ ...e, to: a[i + 1]?.ft ?? depth })).filter(e => e.to > e.ft || e.ft === depth);
  const water = ev.filter(e => e.k === 'water');
  return { depth, rocks, water, casing: ev.filter(e => e.k === 'casing').pop()?.ft ?? null, flow: water.length ? Math.max(...water.map(e => e.v)) : null };
}

/* ---------- Drawing: this bore beside the bores nearby ---------- */
export function stripSvg(log, near = [], { live = false } = {}) {
  const L = readLog(log), cols = near.slice(0, 3);
  const strikes = cols.flatMap(r => r.strikes.map(s => s.d / FT));
  const below = strikes.filter(d => d > L.depth).sort((a, b) => a - b)[0];
  const max = Math.max(100, live ? Math.max(L.depth + 60, below ? Math.min(below + 40, L.depth + 400) : 0) : L.depth * 1.04);
  const W = 360, H = 300, t = 20, b = 8, Y = d => t + ((H - t - b) * Math.min(d, max)) / max, f = v => v.toFixed(1);
  const step = unit === 'm' ? ([10, 20, 25, 50, 100].find(s => (max * FT) / s <= 7) || 200) / FT : [20, 50, 100, 200].find(s => max / s <= 7) || 500;
  const ticks = [];
  for (let d = 0; d <= max; d += step) ticks.push(`<line x1="44" x2="${W - 6}" y1="${f(Y(d))}" y2="${f(Y(d))}" stroke="#e5e7eb"/><text x="38" y="${f(Y(d) + 3.5)}" font-size="10" text-anchor="end" fill="#64748b">${toIn(d)}</text>`);
  const x = 52, w = 46;
  let lastLab = -99;
  const rock = L.rocks.map(r => {
    const y = Y(r.ft), h = Math.max(1, Y(r.to) - y), lab = h >= 13 && y - lastLab >= 12;
    if (lab) lastLab = y;
    return `<rect x="${x}" y="${f(y)}" width="${w}" height="${f(h)}" fill="${ROCKS[r.v]?.[1] || '#cbd5e1'}"/>${lab ? `<text x="${x + w + 6}" y="${f(y + Math.min(h / 2 + 3.5, 14))}" font-size="10" fill="#334155">${ROCKS[r.v]?.[0] || ''}</text>` : ''}`;
  }).join('');
  let lastW = -99;
  const water = L.water.map(e => {
    const y = Y(e.ft), ly = Math.max(y + 3.5, lastW + 12); lastW = ly;
    return `<path d="M${x - 2},${f(y)} l8,-3 8,5 9,-5 9,5 8,-4 8,2" stroke="#0369a1" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round"/><text x="${x + w + 6}" y="${f(ly)}" font-size="11" font-weight="700" fill="#0f172a" paint-order="stroke" stroke="#fff" stroke-width="3">${toIn(e.ft)} · ${flowName(e.v)}</text>`;
  }).join('');
  const cw = 42, x0 = W - 8 - cols.length * cw;
  const other = cols.map((r, i) => {
    const cx = x0 + cw * i + cw / 2, dp = r.depth / FT;
    return `<text x="${cx}" y="11" font-size="9.5" text-anchor="middle" fill="#334155">${esc(String(r.code || '').slice(0, 8))}</text>
      <rect x="${cx - 4}" y="${t}" width="8" height="${f(Y(dp) - t)}" fill="${r.dry ? '#fecaca' : '#e2e8f0'}" rx="2"/>
      ${r.strikes.map(s => s.d / FT).filter(d => d <= max).map(d => `<circle cx="${cx}" cy="${f(Y(d))}" r="5" fill="#0284c7" stroke="#fff" stroke-width="2"/><text x="${cx - 8}" y="${f(Y(d) + 3.5)}" font-size="9.5" text-anchor="end" fill="#334155" paint-order="stroke" stroke="#fff" stroke-width="3">${toIn(d)}</text>`).join('')}`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Drilling log: rock layers and water strikes by depth" font-family="system-ui, sans-serif">
    <text x="38" y="11" font-size="10" text-anchor="end" fill="#64748b">${unit}</text><text x="${x + w / 2}" y="11" font-size="10" text-anchor="middle" font-weight="700" fill="#0f172a">This bore</text>
    ${ticks.join('')}<rect x="${x}" y="${t}" width="${w}" height="${f(Y(L.depth) - t)}" fill="#f1f5f9"/>${rock}
    ${L.casing ? `<path d="M${x - 2},${t} V${f(Y(L.casing))} M${x + w + 2},${t} V${f(Y(L.casing))}" stroke="#111827" stroke-width="3"/>` : ''}
    ${water}${live ? `<path d="M${x},${f(Y(L.depth))} h${w} l-${w / 2},9 z" fill="#111827"/>` : ''}${other}</svg>`;
}

/* ---------- Choosing what to log ---------- */
/** Start a new log, or go on with one that is under way. */
export async function startDrillLog() {
  const open = getWells().filter(w => w.status === 'drilling'), cands = getWells().filter(w => w.status === 'candidate').slice(0, 5);
  if (!open.length && !cands.length) return newPoint();
  const p = popover(`<h3>Drilling-day log</h3><ul class="menu-list">
    ${open.map(w => `<li><button data-id="${w.id}">${icon('edit')}<span><b>Go on with ${esc(w.code)}</b><br><span class="small muted">Being drilled, at ${Math.round(readLog(w.drillLog).depth)} ft</span></span></button></li>`).join('')}
    ${cands.map(w => `<li><button data-id="${w.id}">${icon('site')}<span><b>Drill at ${esc(w.code)}${w.name ? ` · ${esc(w.name)}` : ''}</b><br><span class="small muted">Saved candidate site</span></span></button></li>`).join('')}
    <li><button data-id="">${icon('plus')}<span><b>Another place</b><br><span class="small muted">Mark the point by GPS or on the map</span></span></button></li></ul>`);
  $$('[data-id]', p.el).forEach(b => { b.onclick = () => { p.close(); const w = getWells().find(x => x.id === b.dataset.id); setTimeout(() => (w ? openDrillLog(w) : newPoint()), 50); }; });
}
async function newPoint() {
  const pos = await getPosition('Where is the rig drilling?');
  if (!pos) return boreHome();
  openDrillLog({ owner: 'mine', yieldUnit: 'inch', ...pos });
}

/* ---------- The log ---------- */
/** Open the log of borewell `w`; a candidate site or a new point becomes a "Drilling now" record on the first tap. */
export async function openDrillLog(w) {
  const st = await getSettings(); unit = st.depthUnit === 'm' ? 'm' : 'ft';
  const rates = await getCostRates();
  const rec = { ...w, drillLog: w.drillLog ? structuredClone(w.drillLog) : { start: null, end: null, rodFt: st.drillRodFt || (unit === 'm' ? 6 / FT : 20), ev: [] } }, log = rec.drillLog;
  const near = (await nearbyRecords(w.lat, w.lon, null)).filter(r => r.id !== w.id).slice(0, 3);
  const finished = !!log.end;
  let release = null;
  if (!finished) keepAwake().then(r => { release = r; }).catch(() => {});

  const save = async () => {
    const fresh = !rec.id;
    if (fresh) { rec.id = uid(); rec.createdAt = Date.now(); }
    if (fresh || rec.status === 'candidate') rec.code = nextCode('BW');
    if (!finished) rec.status = 'drilling';
    log.start ??= Date.now(); rec.updatedAt = Date.now();
    await db.put('wells', rec); await reload();
    const h = $('.panel-head h3', pn.el); if (h) h.textContent = `Drilling log · ${rec.code}`;
  };
  const pn = panel({
    title: `Drilling log${w.code && w.status !== 'candidate' ? ` · ${w.code}` : ''}`,
    body: '<div id="dlBody"></div>',
    foot: finished ? '<button class="btn water" data-a="close" style="flex:1">Done</button>'
      : `<button class="btn ghost" data-a="close">Pause</button><button class="btn water" data-a="finish">${icon('check')} Finish drilling</button>`,
    onClose: () => { release?.(); if (rec.id) showWell(rec.id); else boreHome(); },
  });
  const el = pn.el, body = $('#dlBody', el);
  $('[data-a="close"]', el).onclick = () => { pn.close(); if (!finished && rec.id) toast('Saved – open the bore to go on'); };
  $('[data-a="finish"]', el)?.addEventListener('click', () => finish());

  const add = async (k, ft, v) => { log.ev.push({ id: rid(), t: Date.now(), ft, k, ...(v !== undefined ? { v } : {}) }); vibrate(); render(); await save(); };

  // How fast the last rod went, against the ones before it
  const speedLine = () => {
    const d = log.ev.filter(e => e.k === 'depth').sort((a, b) => a.ft - b.ft), seg = [];
    for (let i = 1; i < d.length; i++) { const m = (d[i].t - d[i - 1].t) / 60000, f = d[i].ft - d[i - 1].ft; if (m > 0.3 && f > 0) seg.push({ f, m, r: f / m }); }
    const s = seg[seg.length - 1];
    if (!s || seg.length < 2) return '';
    const prev = seg.slice(-5, -1).map(x => x.r).sort((a, b) => a - b), mid = prev[prev.length >> 1];
    const say = s.r > mid * 1.6 ? ' – <b>faster than before</b>: softer or cracked rock, watch for water' : s.r < mid * 0.6 ? ' – slower than before: harder rock (or a break)' : '';
    return `<p class="pc-line">Last ${show(s.f)} took ${mins(s.m * 60000)}${say}.</p>`;
  };

  function render() {
    const L = readLog(log), cas = { casingFt: L.casing ?? undefined }, c = costAt(L.depth, rates, cas), next = costAt(L.depth + 100, rates, cas);
    const deeper = near.flatMap(r => r.strikes.map(s => ({ ft: s.d / FT, r }))).filter(x => x.ft > L.depth).sort((a, b) => a.ft - b.ft);
    const cur = L.rocks[L.rocks.length - 1]?.v, lastFlow = L.water[L.water.length - 1];
    const list = [...log.ev].sort((a, b) => b.ft - a.ft || b.t - a.t).filter(e => e.k !== 'depth');
    const what = e => ({ rock: () => `${ROCKS[e.v]?.[0] || 'Rock'} from here`, water: () => `<b>Water</b> – ${flowName(e.v)} in all`, casing: () => 'Casing down to here', note: () => esc(e.v) }[e.k]?.() || '');
    body.innerHTML = `
      ${finished ? `<p class="small muted" style="margin-top:4px">Drilled ${new Date(log.start).toLocaleDateString('en-IN')}, ${hhmm(log.start)} to ${hhmm(log.end)}.</p>` : `
      <div class="dl-depth"><div><b>${show(L.depth)}</b><small>drilled so far${log.start ? ` · started ${hhmm(log.start)}` : ''}</small></div>
        <button class="btn small ghost" data-a="set">${icon('edit')} Set depth</button></div>
      <button class="btn water dl-rod" data-a="rod">${icon('plus')} One more rod (${show(log.rodFt)})</button>
      <div class="dl-rods small muted">Rod length: ${(unit === 'm' ? [3, 4.5, 6].map(m => m / FT) : [10, 15, 20]).map(r => `<button class="seg ${Math.abs(r - log.rodFt) < 0.4 ? 'on' : ''}" data-rodlen="${r}">${unit === 'm' ? (r * FT).toFixed(1) : r}</button>`).join('')} ${unit}</div>
      ${speedLine()}
      <button class="btn dl-water" data-a="water">${icon('drop')} Water struck here</button>
      <div class="field"><span>Rock coming out now</span><div class="dl-rocks">${Object.entries(ROCKS).map(([k, [lab, col]]) => `<button data-rock="${k}" class="${k === cur ? 'on' : ''}"><i style="background:${col}"></i>${lab}</button>`).join('')}</div></div>
      <div class="row"><button class="btn small" data-a="casing">Casing set</button><button class="btn small" data-a="note">${icon('edit')} Note</button><button class="btn small ghost" data-a="undo" ${log.ev.length ? '' : 'disabled'}>Undo last</button></div>
      <div class="grid3 pc-stats" style="margin-top:10px">
        <div class="stat"><b>${lastFlow ? `${lastFlow.v || 'trace'}${lastFlow.v ? ' in' : ''}` : 'none'}</b><small>water so far${lastFlow?.v ? `, about ${n0(inchToLph(lastFlow.v))} L/hr` : ''}</small></div>
        <div class="stat"><b>₹${n0(L.depth ? c.dig : 0)}</b><small>cost so far</small></div>
        <div class="stat"><b>+₹${n0(next.dig - c.dig)}</b><small>next 100 ft</small></div></div>
      <p class="pc-line">${deeper.length ? `Next depth where a bore nearby struck water: <b>${show(deeper[0].ft)}</b> (${esc(deeper[0].r.code)}, ${fmtDist(deeper[0].r.dist)} away)${deeper.length > 1 ? `, then ${deeper.slice(1, 4).map(x => show(x.ft)).join(', ')}` : ''}.`
        : near.some(r => r.strikes.length) ? 'You are now below every water strike recorded in the bores nearby.' : 'No bores with water strikes are recorded within 5 km. Add your neighbours’ bores to see here how deep they struck water.'}</p>
      <button class="btn small ghost" data-a="cost">${icon('chart')} Cost of going deeper</button>`}
      <div class="gw-profile" style="margin-top:8px">${stripSvg(log, near, { live: !finished })}</div>
      ${near.length ? '<div class="small muted">Right: your recorded bores nearby – blue dots are where they struck water.</div>' : ''}
      ${list.length ? `<div class="section-title">Entries</div><ul class="list">${list.map(e => `<li><div class="grow"><div class="t">${show(e.ft)}</div><div class="s">${what(e)} · ${hhmm(e.t)}</div></div><div class="r"><button class="btn small danger" data-del="${e.id}" aria-label="Delete entry">${icon('trash')}</button></div></li>`).join('')}</ul>` : ''}`;
    bind(L);
  }

  function bind(L) {
    const on = (a, fn) => $(`[data-a="${a}"]`, body)?.addEventListener('click', fn);
    on('rod', () => add('depth', L.depth + log.rodFt));
    on('set', () => askNumber(`Depth drilled so far (${unit})`, toIn(L.depth), async v => {
      // A smaller depth corrects a mistake: what was entered below it goes, after asking
      const lost = log.ev.filter(e => e.ft > v && e.k !== 'depth').length;
      if (lost && !(await confirmBox(`${lost} entr${lost > 1 ? 'ies' : 'y'} below ${show(v)} will be removed. Change the depth?`, { ok: 'Change', danger: true }))) return;
      log.ev = log.ev.filter(e => e.ft <= v);
      add('depth', v);
    }));
    on('undo', async () => { if (!log.ev.length) return; log.ev.sort((a, b) => a.t - b.t).pop(); render(); await save(); });
    on('casing', () => askNumber(`Casing goes down to (${unit})`, toIn(L.casing ?? L.depth), v => add('casing', Math.min(v, L.depth || v))));
    on('note', () => askText('Note at this depth', t => add('note', L.depth, t)));
    on('cost', () => openDrillCost({ depthFt: Math.max(100, Math.ceil((L.depth + 1) / 100) * 100), casingFt: L.casing }));
    on('water', () => {
      const p = popover(`<h3>Water at ${show(L.depth)}</h3><p class="small muted" style="margin-top:0">Total flow from the bore now, as the driller measures it (over the V-notch plate).</p>
        <div class="dl-flows">${FLOWS.map(([v, lab]) => `<button class="btn" data-q="${v}">${lab}</button>`).join('')}</div>
        <label class="field" style="margin-top:8px"><span>If it came a little above this depth, where? (${unit})</span><input id="wFt" type="number" inputmode="decimal" value="${toIn(L.depth)}"></label>`);
      $$('[data-q]', p.el).forEach(b => { b.onclick = () => { const v = fromIn($('#wFt', p.el).value); p.close(); add('water', v != null && v > 0 && v <= L.depth + 1 ? v : L.depth, +b.dataset.q); }; });
    });
    $$('[data-rock]', body).forEach(b => { b.onclick = () => add('rock', log.ev.some(e => e.k === 'rock') ? L.depth : 0, b.dataset.rock); });
    $$('[data-rodlen]', body).forEach(b => { b.onclick = () => { log.rodFt = +b.dataset.rodlen; saveSettings({ drillRodFt: log.rodFt }); render(); if (rec.id) save(); }; });
    $$('[data-del]', body).forEach(b => { b.onclick = async () => { if (await confirmBox('Delete this entry?', { ok: 'Delete', danger: true })) { log.ev = log.ev.filter(e => e.id !== b.dataset.del); render(); await apply(); } }; });
  }

  /** After changing a finished log, keep the record's strikes and casing in step with it. */
  async function apply() {
    if (finished) { const L = readLog(log); rec.strikes = L.water.map(e => ({ ft: e.ft, q: e.v })); rec.firstWaterFt = rec.strikes[0]?.ft ?? null; }
    await save();
  }

  function askNumber(label, val, cb) {
    const p = popover(`<label class="field"><span>${label}</span><input id="aV" type="number" inputmode="decimal" value="${val}"></label><div class="row"><button class="btn ghost" data-a="c">Cancel</button><button class="btn water" data-a="ok">OK</button></div>`);
    const inp = $('#aV', p.el); setTimeout(() => inp.select(), 80);
    $('[data-a="c"]', p.el).onclick = () => p.close();
    $('[data-a="ok"]', p.el).onclick = () => { const v = fromIn(inp.value); if (v == null || v <= 0 || v > 3000) return toast('Enter a depth'); p.close(); cb(v); };
  }
  function askText(label, cb) {
    const p = popover(`<label class="field"><span>${label}</span><textarea id="aT" placeholder="e.g. white dust, loud knocking, rig stopped"></textarea></label><div class="row"><button class="btn ghost" data-a="c">Cancel</button><button class="btn water" data-a="ok">Save</button></div>`);
    setTimeout(() => $('#aT', p.el).focus(), 80);
    $('[data-a="c"]', p.el).onclick = () => p.close();
    $('[data-a="ok"]', p.el).onclick = () => { const v = $('#aT', p.el).value.trim(); p.close(); if (v) cb(v); };
  }

  function finish() {
    const L = readLog(log);
    if (!L.depth) return toast('Add the depth drilled first');
    const c = costAt(L.depth, rates, { casingFt: L.casing ?? undefined });
    let res = L.flow == null || L.flow === 0 ? 'dry' : L.flow < 1 ? 'low' : 'working';
    const p = popover(`<h3>Finish drilling at ${show(L.depth)}?</h3>
      <div class="field"><span>Result</span><div class="seg" id="fnR">${[['working', 'Good water'], ['low', 'Low yield'], ['dry', 'Dry']].map(([k, l]) => `<button type="button" data-v="${k}" class="${k === res ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="grid2"><label class="field"><span>Total depth (${unit})</span><input id="fnD" type="number" inputmode="decimal" value="${toIn(L.depth)}"></label>
        <label class="field"><span>Final flow (inch)</span><input id="fnQ" type="number" inputmode="decimal" value="${L.flow ?? ''}"></label></div>
      <div class="grid2"><label class="field"><span>Casing (${unit})</span><input id="fnC" type="number" inputmode="decimal" value="${toIn(L.casing)}"></label>
        <label class="field"><span>Drilling cost (₹)</span><input id="fnR2" type="number" inputmode="numeric" value="${Math.round(c.dig)}"></label></div>
      <p class="small muted" style="margin-top:0">The cost comes from your rates – change it to what you paid.</p>
      <div class="row"><button class="btn ghost" data-a="c">Not yet</button><button class="btn water" data-a="ok">${icon('check')} Save bore</button></div>`);
    $$('#fnR button', p.el).forEach(b => { b.onclick = () => { res = b.dataset.v; $$('#fnR button', p.el).forEach(x => x.classList.toggle('on', x === b)); }; });
    $('[data-a="c"]', p.el).onclick = () => p.close();
    $('[data-a="ok"]', p.el).onclick = async () => {
      const q = parseFloat($('#fnQ', p.el).value), cost = parseFloat($('#fnR2', p.el).value);
      const strikes = L.water.map(e => ({ ft: e.ft, q: e.v }));
      await save();
      log.end = Date.now();
      Object.assign(rec, {
        status: res, depthFt: fromIn($('#fnD', p.el).value) || L.depth, strikes, firstWaterFt: strikes[0]?.ft ?? null, casingFt: fromIn($('#fnC', p.el).value),
        yield: q > 0 ? q : null, yieldUnit: 'inch', costRs: cost > 0 ? cost : null, diaIn: rec.diaIn || '6.5',
        drilledOn: new Date(log.start - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), updatedAt: Date.now(),
      });
      await db.put('wells', rec); await reload();
      p.close(); pn.close();
      toast(res === 'dry' ? `${rec.code} saved` : `${rec.code} saved. Measure the water level after a day's rest and add it as a reading.`, 5500);
    };
  }
  render();
}
