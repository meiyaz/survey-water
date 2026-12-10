// Pump test: find which crack (depth) feeds water into a borewell.
// While the pump runs, the water level inside the bore falls. Normally it falls fast at first and then ever more
// slowly. When it drops below a crack that was feeding the bore, that crack's water now falls in from above
// instead of pushing up from below, the bore gets less, and the level speeds up again. Readings every few
// minutes show those speed-ups, and comparing the lowest pumping level with the depths where water was struck
// while drilling shows which cracks stay under water (they keep feeding), which get exposed while pumping
// (they fail first in summer) and which have dried up. Tests are stored in the borewell record (`w.tests`).
import { panel, esc, icon, $, $$, toast, confirmBox } from './ui.js';
import { db, uid, getSettings } from './db.js';
import { flowText } from './groundwater.js';

const FT = 0.3048;
/** When to read the level, in minutes since the pump started (or stopped): often at first, then less. */
const SCHEDULE = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 90, 105, 120, 150, 180, 240];
let unit = 'ft';
const show = ft => (ft == null ? '–' : unit === 'm' ? `${(ft * FT).toFixed(1)} m` : `${Math.round(ft)} ft`);
const bareU = ft => (unit === 'm' ? (ft * FT).toFixed(1) : String(Math.round(ft)));
const toIn = ft => (ft == null ? '' : unit === 'm' ? +(ft * FT).toFixed(2) : +(+ft).toFixed(1));
const fromIn = v => (v === '' || v == null || isNaN(+v) ? null : unit === 'm' ? +v / FT : +v);
const fmtMin = m => { const r = Math.round(m); return r < 60 ? `${r} min` : `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}`; };
const clock = ms => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`; };
const rid = () => Math.random().toString(36).slice(2, 9);
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Depths where water was struck (feet), shallowest first, with how much each crack added. Drillers give the
 * total flow after each strike ("at 650 ft, 2 inch"), so a crack's own share is the increase over the one
 * above. If the figures go down instead, they are taken as each crack's own flow.
 */
export function strikeShares(w) {
  const st = (w.strikes?.length ? w.strikes : w.firstWaterFt ? [{ ft: w.firstWaterFt, q: null }] : []).slice().sort((a, b) => a.ft - b.ft);
  const known = st.filter(s => s.q != null).map(s => s.q);
  const cumulative = known.every((q, i) => !i || q >= known[i - 1]);
  let prev = 0;
  const out = st.map(s => {
    if (s.q == null) return { ...s, add: null };
    const add = cumulative ? Math.max(0, s.q - prev) : s.q;
    if (cumulative) prev = s.q;
    return { ...s, add };
  });
  const total = cumulative ? (known[known.length - 1] || 0) : known.reduce((a, b) => a + b, 0);
  out.forEach(s => { s.share = total > 0 && s.add != null ? s.add / total : null; });
  return out;
}

/** Read a test (levels in feet, minutes) against the borewell's drilling record. */
export function analyse(test, w) {
  const swl = test.swlFt;
  const rows = (test.rows || []).filter(r => r.ft != null && r.min != null && r.min >= 0);
  const pump = rows.filter(r => r.ph !== 'rec').sort((a, b) => a.min - b.min);
  const rec = rows.filter(r => r.ph === 'rec').sort((a, b) => a.min - b.min);
  if (swl == null) return { ok: false, why: 'Enter the water level before the pump was started.' };
  if (pump.filter(p => p.min > 0).length < 3) return { ok: false, why: `Add at least 3 readings while pumping (${pump.length} so far).` };
  const pts = [{ min: 0, ft: swl }, ...pump.filter(p => p.min > 0)];
  const maxLvl = Math.max(...pts.map(p => p.ft));
  const seg = [];
  for (let i = 1; i < pts.length; i++) {
    const dt = pts[i].min - pts[i - 1].min;
    if (dt > 0) seg.push({ a: pts[i - 1], b: pts[i], r: (pts[i].ft - pts[i - 1].ft) / dt });
  }
  // A clear, lasting speed-up of the fall: the level has just passed below a crack that was feeding the bore.
  // The crack lies between the two readings. Small wobbles from reading errors are ignored.
  const breaks = [];
  for (let i = 1; i < seg.length; i++) {
    const prev = seg[i - 1].r, before = i >= 2 ? (seg[i - 1].r + seg[i - 2].r) / 2 : prev, r = seg[i].r, next = seg[i + 1]?.r;
    if (r > 0.15 && r >= 1.4 * Math.max(prev, before, 0.05) && r - prev >= 0.2 && (next == null || next > prev)) {
      if (!breaks.some(b => Math.abs(b.from - seg[i].a.ft) < 10)) breaks.push({ from: seg[i].a.ft, to: seg[i].b.ft, min: seg[i].a.min, before: prev, after: r });
    }
  }
  const lastP = pts[pts.length - 1];
  const n = pts.length, ref = pts[n - 3];
  // Steady: over the last 3 readings (at least 10 min) the level moved less than 1 ft or 1% of the drawdown
  const stable = n >= 4 && lastP.min - ref.min >= 10 && Math.abs(lastP.ft - ref.ft) <= Math.max(1, 0.01 * (lastP.ft - swl));
  const reachedPump = !!w.pumpFt && maxLvl >= w.pumpFt - 5;

  let recov = null;
  const recPts = rec.length ? [{ min: 0, ft: lastP.ft }, ...rec.filter(p => p.min > 0)] : [];
  if (rec.length) {
    const span = lastP.ft - swl, frac = p => (span > 0 ? (lastP.ft - p.ft) / span : 0);
    const last = rec[rec.length - 1];
    recov = { pct: Math.round(Math.min(1, Math.max(0, frac(last))) * 100), min: last.min, t50: rec.find(p => frac(p) >= 0.5)?.min ?? null, t90: rec.find(p => frac(p) >= 0.9)?.min ?? null };
  }

  const tol = 15; // ft either side of the two readings around a speed-up
  const nearBreak = s => breaks.find(b => s.ft >= b.from - tol && s.ft <= b.to + tol) || null;
  const cls = strikeShares(w).map(s => ({ ...s, where: s.ft < swl - 2 ? 'above' : s.ft <= maxLvl + 2 ? 'exposed' : 'below', brk: nearBreak(s) }));
  const unknown = breaks.filter(b => !cls.some(c => c.brk === b));
  const below = cls.filter(c => c.where === 'below');
  const main = below.length ? [...below].sort((a, b) => (b.add ?? -1) - (a.add ?? -1) || b.ft - a.ft)[0] : null;
  const flow = test.litres > 0 && test.secs > 0 ? (test.litres / test.secs) * 3600 : null;
  const dd = (stable ? lastP.ft : maxLvl) - swl;
  return { ok: true, swl, maxLvl, pts, recPts, breaks, unknown, cls, main, stable, reachedPump, recov, flow, spec: flow && dd > 0 ? flow / dd : null, last: lastP };
}

/* ---------- Results ---------- */
function findingsHtml(an, w) {
  if (!an.ok) return `<p class="note">${an.why}</p>`;
  const f = [];
  const x = b => (b.after / Math.max(b.before, 0.01)).toFixed(1);
  if (an.main) {
    f.push(['main', `Water comes mainly from the crack at <b>${show(an.main.ft)}</b>. It stays under water while pumping, so it keeps feeding${an.main.share != null ? `. When drilled it added ${flowText(an.main.add)} (${Math.round(an.main.share * 100)}% of the flow)` : ''}.`]);
  } else if (an.cls.length) {
    f.push(['warn', `No recorded crack stays under water while pumping: the level fell to <b>${show(an.maxLvl)}</b>, below all of them. Water is falling in from the cracks above (you may hear it), so the bore gives less than the pump takes.`]);
  }
  for (const c of an.cls) {
    if (c === an.main) continue;
    const amt = c.q != null ? ` (${flowText(c.q)} when drilled)` : '';
    if (c.where === 'above') f.push(['dry', `Crack at ${show(c.ft)}${amt} is above the water level (${show(an.swl)}): it has dried up, or only trickles in.`]);
    else if (c.where === 'exposed') f.push(['exp', `Crack at <b>${show(c.ft)}</b>${amt} feeds the bore until pumping lowers the level past it${c.brk ? `. Your readings show this: after ${fmtMin(c.brk.min)} the level began falling ${x(c.brk)}× faster` : ''}. Then its water falls in from above. In summer it will be the first to fail.`]);
    else f.push(['ok', `Crack at ${show(c.ft)}${amt} also stays under water while pumping and keeps feeding.`]);
  }
  for (const b of an.unknown) f.push(['new', `Your readings show a crack between <b>${show(b.from)}</b> and <b>${show(b.to)}</b>: after ${fmtMin(b.min)} the level began falling ${x(b)}× faster. It is not in the drilling record – add it with Edit.`]);
  if (!an.cls.length) f.push(['info', 'Add the depths where water was struck when this bore was drilled (Edit → Water struck at). Then the test can tell which crack feeds it.']);
  if (an.reachedPump) f.push(['warn', `The level reached the pump (set at ${show(w.pumpFt)}): the pump takes more than the cracks give.`]);
  else if (an.stable) f.push(['ok', `The level held steady at ${show(an.last.ft)}: at this pumping rate the cracks give as much as the pump takes.`]);
  else f.push(['info', `The level was still falling at the last reading (${show(an.last.ft)} after ${fmtMin(an.last.min)}). Pump until it holds steady to see the full picture.`]);
  if (!an.reachedPump && w.pumpFt && w.pumpFt - an.maxLvl < 20) f.push(['warn', `The pump (at ${show(w.pumpFt)}) is only ${show(w.pumpFt - an.maxLvl)} below the lowest level while pumping. In summer it may run dry.`]);
  if (an.recov) f.push(['info', `After the pump stopped, the level came back ${an.recov.pct}% in ${fmtMin(an.recov.min)}${an.recov.t90 != null && an.recov.t90 < an.recov.min ? ` (90% by ${fmtMin(an.recov.t90)})` : an.recov.t90 == null && an.recov.t50 != null && an.recov.t50 < an.recov.min ? ` (half by ${fmtMin(an.recov.t50)})` : ''}. Faster recovery means stronger cracks.`]);
  if (an.flow) {
    const per = unit === 'm' ? an.spec / FT : an.spec;
    f.push(['info', `Pump output about ${Math.round(an.flow).toLocaleString('en-IN')} L/hr${an.spec ? `, or ${per.toFixed(per < 10 ? 1 : 0)} L/hr for each ${unit === 'm' ? 'metre' : 'foot'} the level fell` : ''}. Repeat the test in summer and next year: if this number drops, the cracks are giving less.`]);
  }
  return f.map(([k, t]) => `<div class="pt-f ${k}">${t}</div>`).join('');
}

/** Water level against time, on the same depth scale as the bore and its cracks. */
function chartSvg(an, w) {
  const W = 360, H = 330, top = 16, bot = 38, axX = 40, colX = 46, colW = 14, x0 = 72, x1 = 350;
  const hasRec = an.recPts.length > 1, xm = hasRec ? 236 : x1;
  const cracks = an.cls.map(c => c.ft);
  const lo0 = Math.min(an.swl, ...cracks), hi0 = Math.max(an.maxLvl, ...cracks, w.pumpFt || 0);
  const pad = Math.max((hi0 - lo0) * 0.08, 8);
  const dlo = Math.max(0, lo0 - pad), dhi = w.depthFt ? Math.min(hi0 + pad, Math.max(w.depthFt, hi0)) : hi0 + pad;
  const Y = ft => top + (H - top - bot) * (ft - dlo) / Math.max(dhi - dlo, 1);
  const tP = Math.max(an.last.min, 1), tR = hasRec ? Math.max(an.recPts[an.recPts.length - 1].min, 1) : 1;
  const XP = m => x0 + (xm - 8 - x0) * m / tP, XR = m => xm + 8 + (x1 - xm - 8) * m / tR;
  const f1 = v => v.toFixed(1);
  // depth grid in the user's unit
  const toU = ft => (unit === 'm' ? ft * FT : ft), fromU = v => (unit === 'm' ? v / FT : v);
  const span = toU(dhi) - toU(dlo);
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200].find(s => span / s <= 7) || 500;
  const grid = [];
  for (let v = Math.ceil(toU(dlo) / step) * step; v <= toU(dhi) + 1e-6; v += step) {
    const y = f1(Y(fromU(v)));
    grid.push(`<line x1="${axX}" x2="${x1}" y1="${y}" y2="${y}" stroke="#e5e7eb"/><text x="${axX - 4}" y="${+y + 3.5}" font-size="10" text-anchor="end" fill="#64748b">${+v.toFixed(1)}</text>`);
  }
  const yb = Y(Math.min(dhi, w.depthFt || dhi));
  const bore = `<rect x="${colX}" y="${top}" width="${colW}" height="${f1(yb - top)}" fill="#e5e7eb" stroke="#475569"/>
    <rect x="${colX + 1}" y="${f1(Y(an.swl))}" width="${colW - 2}" height="${f1(Math.max(0, yb - Y(an.swl)))}" fill="#bfdbfe"/>`;
  const crk = an.cls.filter(c => c.ft >= dlo && c.ft <= dhi).map(c => {
    const y = f1(Y(c.ft)), main = c === an.main, col = c.where === 'below' ? '#0369a1' : c.where === 'exposed' ? '#ea580c' : '#94a3b8';
    return `<line x1="${colX}" x2="${x1}" y1="${y}" y2="${y}" stroke="${col}" stroke-width="${main ? 2 : 1.2}" stroke-dasharray="${main ? '' : '6 3'}"/>
      <circle cx="${colX + colW / 2}" cy="${y}" r="${f1(3.5 + Math.min(c.q ?? 0.5, 3) * 1.2)}" fill="#0ea5e9" stroke="${main ? '#0f172a' : '#fff'}" stroke-width="${main ? 2.2 : 1}"/>
      <text x="${x1}" y="${+y - 3}" font-size="9.5" text-anchor="end" fill="${col}" font-weight="${main ? 800 : 600}">${main ? 'MAIN · ' : ''}crack ${bareU(c.ft)}${c.q != null ? ` · ${flowText(c.q)}` : ''}</text>`;
  }).join('');
  const line = (pts, X, col) => `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${f1(X(p.min))},${f1(Y(p.ft))}`).join(' ')}" fill="none" stroke="${col}" stroke-width="2.4" stroke-linejoin="round"/>` +
    pts.map(p => `<circle cx="${f1(X(p.min))}" cy="${f1(Y(p.ft))}" r="2.6" fill="${col}"/>`).join('');
  const brk = an.breaks.map(b => `<circle cx="${f1(XP(b.min))}" cy="${f1(Y(b.from))}" r="7" fill="none" stroke="#dc2626" stroke-width="2"/>`).join('');
  const pumpMark = w.pumpFt && w.pumpFt >= dlo && w.pumpFt <= dhi ? `<rect x="${colX - 2}" y="${f1(Y(w.pumpFt) - 4)}" width="${colW + 4}" height="8" rx="2" fill="#334155"/><text x="${colX + colW + 4}" y="${f1(Y(w.pumpFt) + 3.5)}" font-size="9" fill="#334155" font-weight="700">pump</text>` : '';
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Water level during the pump test" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">
    <rect width="${W}" height="${H}" fill="#fff"/>
    <text x="${axX - 4}" y="${top - 5}" font-size="10" text-anchor="end" fill="#64748b">${unit}</text>
    ${grid.join('')}${bore}${crk}
    <line x1="${colX}" x2="${x1}" y1="${f1(Y(an.swl))}" y2="${f1(Y(an.swl))}" stroke="#1d4ed8" stroke-width="1.3"/>
    <text x="${x0}" y="${f1(Y(an.swl) - 4)}" font-size="9.5" fill="#1d4ed8" font-weight="700">level at rest ${bareU(an.swl)}</text>
    ${hasRec ? `<line x1="${xm}" x2="${xm}" y1="${top}" y2="${H - bot}" stroke="#94a3b8" stroke-dasharray="4 3"/><text x="${xm + 4}" y="${H - bot - 4}" font-size="9" fill="#64748b">pump off</text>` : ''}
    ${line(an.pts, XP, '#ea580c')}${hasRec ? line(an.recPts, XR, '#16a34a') : ''}${brk}${pumpMark}
    <text x="${x0}" y="${H - 22}" font-size="10" fill="#64748b">0</text><text x="${xm - 8}" y="${H - 22}" font-size="10" text-anchor="end" fill="#64748b">${Math.round(tP)}</text>
    <text x="${(x0 + xm) / 2}" y="${H - 8}" font-size="10.5" text-anchor="middle" fill="#ea580c" font-weight="700">minutes pumping</text>
    ${hasRec ? `<text x="${x1}" y="${H - 22}" font-size="10" text-anchor="end" fill="#64748b">${Math.round(tR)}</text><text x="${(xm + x1) / 2}" y="${H - 8}" font-size="10.5" text-anchor="middle" fill="#16a34a" font-weight="700">after stop</text>` : ''}
  </svg>`;
}

/* ---------- Test panel ---------- */
/**
 * Record or view a pump test for borewell `w`. A new test is kept as a draft (kv store) after every change,
 * so closing the app mid-test loses nothing. `onSaved(updatedWell)` runs after saving or deleting.
 */
export async function openPumpTest(w, { test: existing, onSaved } = {}) {
  unit = (await getSettings()).depthUnit === 'm' ? 'm' : 'ft';
  const key = `pumptest:${w.id}`;
  const draft = existing ? null : await db.get('kv', key);
  const t = existing ? structuredClone(existing) : draft || { id: uid(), date: today(), swlFt: null, rows: [], litres: null, secs: null };
  t.rows.forEach(r => { r.k ||= rid(); });
  let timer = null;
  const pn = panel({
    title: `Pump test · ${w.code}`,
    onClose: () => clearInterval(timer),
    body: `
      <p class="small" style="margin-top:4px">Find which crack (depth) feeds this bore. While the pump runs, note the water level inside the bore every few minutes. Each time it drops past a crack that was feeding the bore, it starts falling faster.</p>
      <details class="note"><summary><b>What you need</b></summary>
        <ul style="margin:6px 0 0;padding-left:18px">
          <li>A <b>water-level sounder</b> (a measuring tape with a probe that beeps at the water; borewell and pump shops sell or lend them), lowered through the gap beside the pump pipe.</li>
          <li>Pump <b>off for at least 6 hours</b> before you start (overnight is best), so the level is back at rest.</li>
          <li>Optional: a bucket or drum and a watch, to measure the pump's flow.</li>
          <li>Keep the pump running until the level holds steady, then keep reading for a while after you stop it.</li>
        </ul></details>
      <div class="grid2">
        <label class="field"><span>1. Level at rest, before starting (${unit})</span><input id="ptSwl" type="number" inputmode="decimal" value="${toIn(t.swlFt)}"></label>
        <label class="field"><span>Date</span><input id="ptDate" type="date" value="${esc(t.date || today())}"></label>
      </div>
      <div class="pt-clock"><div class="pt-time" id="ptTime">0:00</div><div class="small muted" id="ptPhase"></div></div>
      <div class="row"><button class="btn water" data-a="start">${icon('nav')} 2. Start pump</button><button class="btn" data-a="stop">${icon('check')} 3. Pump stopped</button></div>
      <div class="pt-add"><input id="ptLvl" type="number" inputmode="decimal" placeholder="Water level now (${unit})" aria-label="Water level now"><button class="btn water" data-a="add">${icon('plus')} Add</button></div>
      <div class="small muted" id="ptNext"></div>
      <table class="pt-rows"><thead><tr><th>Minute</th><th>Level (${unit})</th><th>When</th><th></th></tr></thead><tbody id="ptRows"></tbody></table>
      <button class="btn small" data-a="addrow" style="margin-top:6px">${icon('plus')} Add a row by hand</button>
      <label class="field"><span>Flow (optional): bucket filled</span><div class="inline"><input id="ptL" type="number" inputmode="decimal" placeholder="litres" value="${t.litres ?? ''}"><input id="ptS" type="number" inputmode="decimal" placeholder="seconds" value="${t.secs ?? ''}"></div></label>
      <div id="ptResult"></div>
      ${existing ? `<button class="btn danger" style="width:100%;margin-top:10px" data-a="del">${icon('trash')} Delete this test</button>` : draft ? `<button class="btn ghost" style="width:100%;margin-top:10px" data-a="discard">Discard this unsaved test</button>` : ''}`,
    foot: `<button class="btn ghost" data-a="close">Close</button><button class="btn water" data-a="save">${icon('save')} Save test</button>`,
  });
  const el = pn.el;
  if (draft) toast('Unsaved pump test restored');
  const saveDraft = () => { if (!existing) db.put('kv', t, key); };
  const phaseNow = () => (t.stoppedAt ? 'rec' : 'pump');

  const renderRows = () => {
    const rows = [...t.rows].sort((a, b) => (a.ph === b.ph ? a.min - b.min : a.ph === 'rec' ? 1 : -1));
    $('#ptRows', el).innerHTML = rows.map(r => `<tr data-k="${r.k}"><td><input class="min" type="number" inputmode="decimal" value="${r.min ?? ''}" aria-label="Minute"></td>
      <td><input class="lvl" type="number" inputmode="decimal" value="${toIn(r.ft)}" aria-label="Level"></td>
      <td><select class="ph" aria-label="Pump on or off"><option value="pump" ${r.ph !== 'rec' ? 'selected' : ''}>Pumping</option><option value="rec" ${r.ph === 'rec' ? 'selected' : ''}>After stop</option></select></td>
      <td><button class="btn small ghost" data-rm="${r.k}" aria-label="Remove">${icon('close')}</button></td></tr>`).join('') ||
      '<tr><td colspan="4" class="small muted">No readings yet.</td></tr>';
  };
  const renderResult = () => {
    const an = analyse(t, w);
    $('#ptResult', el).innerHTML = `<div class="section-title">What the test shows</div>${an.ok ? `<div class="gw-profile">${chartSvg(an, w)}</div>
      <div class="small muted" style="margin:-4px 0 6px"><span style="color:#ea580c">━</span> level while pumping · <span style="color:#16a34a">━</span> after stop · <span style="color:#dc2626">◯</span> level started falling faster (a crack) · dashed lines = cracks from the drilling record</div>` : ''}${findingsHtml(an, w)}`;
  };
  const tick = () => {
    const live = t.startedAt && !t.stoppedAt;
    $('#ptTime', el).textContent = t.stoppedAt ? clock(Date.now() - t.stoppedAt) : t.startedAt ? clock(Date.now() - t.startedAt) : '0:00';
    $('#ptPhase', el).textContent = live ? 'Pumping' : t.stoppedAt ? 'Pump off – recovery' : 'Pump not started (or add rows by hand)';
    $('[data-a="start"]', el).hidden = !!t.startedAt;
    $('[data-a="stop"]', el).hidden = !live;
    const ph = phaseNow(), since = t.stoppedAt || t.startedAt;
    const done = t.rows.filter(r => r.ph === ph).map(r => r.min);
    const lastMin = done.length ? Math.max(...done) : 0;
    const next = SCHEDULE.find(m => m > lastMin + 0.4);
    $('#ptNext', el).textContent = !since || !next ? '' : `Next reading at ${next} min${(Date.now() - since) / 60000 < next ? ` (in ${clock(next * 60000 - (Date.now() - since))})` : ' – now'}`;
  };
  const changed = rows => { saveDraft(); if (rows) renderRows(); renderResult(); tick(); };

  $('#ptSwl', el).oninput = e => { t.swlFt = fromIn(e.target.value); changed(); };
  $('#ptDate', el).oninput = e => { t.date = e.target.value; changed(); };
  $('#ptL', el).oninput = e => { t.litres = +e.target.value || null; changed(); };
  $('#ptS', el).oninput = e => { t.secs = +e.target.value || null; changed(); };
  $('[data-a="start"]', el).onclick = () => {
    if (t.swlFt == null) { toast('First enter the level at rest'); $('#ptSwl', el).focus(); return; }
    t.startedAt = Date.now(); t.stoppedAt = null; changed();
    $('#ptLvl', el).focus();
  };
  $('[data-a="stop"]', el).onclick = () => { t.stoppedAt = Date.now(); changed(); };
  const add = () => {
    const v = fromIn($('#ptLvl', el).value);
    if (v == null) { toast('Enter the water level'); return; }
    const ph = phaseNow(), since = t.stoppedAt || t.startedAt;
    const prev = t.rows.filter(r => r.ph === ph).map(r => r.min);
    const min = since ? (Date.now() - since) / 60000 : (prev.length ? Math.max(...prev) : 0) + 5; // by hand: fix the minute in the table
    t.rows.push({ k: rid(), ph, min: +min.toFixed(1), ft: v });
    $('#ptLvl', el).value = '';
    changed(true);
  };
  $('[data-a="add"]', el).onclick = add;
  $('#ptLvl', el).onkeydown = e => { if (e.key === 'Enter') add(); };
  $('[data-a="addrow"]', el).onclick = () => {
    const ph = phaseNow(), prev = t.rows.filter(r => r.ph === ph).map(r => r.min);
    t.rows.push({ k: rid(), ph, min: (prev.length ? Math.max(...prev) : 0) + 5, ft: null });
    changed(true);
  };
  $('#ptRows', el).oninput = e => {
    const r = t.rows.find(x => x.k === e.target.closest('tr')?.dataset.k);
    if (!r) return;
    if (e.target.classList.contains('min')) r.min = e.target.value === '' ? null : +e.target.value;
    if (e.target.classList.contains('lvl')) r.ft = fromIn(e.target.value);
    if (e.target.classList.contains('ph')) r.ph = e.target.value;
    changed();
  };
  $('#ptRows', el).onclick = e => {
    const k = e.target.closest('[data-rm]')?.dataset.rm;
    if (k) { t.rows = t.rows.filter(r => r.k !== k); changed(true); }
  };
  $('[data-a="close"]', el).onclick = () => pn.close();
  $('[data-a="discard"]', el)?.addEventListener('click', async () => {
    if (!(await confirmBox('Discard this unsaved pump test?', { ok: 'Discard', danger: true }))) return;
    await db.del('kv', key); pn.close();
  });
  $('[data-a="del"]', el)?.addEventListener('click', async () => {
    if (!(await confirmBox(`Delete the pump test of ${t.date}?`, { ok: 'Delete', danger: true }))) return;
    const w2 = { ...w, tests: (w.tests || []).filter(x => x.id !== t.id), updatedAt: Date.now() };
    await db.put('wells', w2); pn.close(); toast('Pump test deleted'); onSaved?.(w2);
  });
  $('[data-a="save"]', el).onclick = async () => {
    if (t.swlFt == null || !t.rows.some(r => r.ft != null)) { toast('Enter the level at rest and at least one reading'); return; }
    const clean = { ...t, rows: t.rows.filter(r => r.ft != null && r.min != null).map(({ k, ...r }) => r) };
    const w2 = { ...w, tests: [...(w.tests || []).filter(x => x.id !== t.id), clean], updatedAt: Date.now() };
    await db.put('wells', w2);
    if (!existing) await db.del('kv', key);
    pn.close(); toast('Pump test saved'); onSaved?.(w2);
  };
  renderRows(); renderResult(); tick();
  timer = setInterval(tick, 1000);
}
