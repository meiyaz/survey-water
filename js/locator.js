// Borewell point locator. Scan mode (Tools): scores your land all over (bestspot.js analyse: summer green and the map,
// streams and tanks, spacing from your bores, dry and salty bores of yours nearby), lets the radar sweep reveal the
// scores as a colour map, and walks you to the three best new points: beeps quicken as you close in, a chime and a buzz
// when you are on it, then Mark this point takes a few GPS readings and saves the spot as a site.
// Find-it mode (a saved site or bore): the same radar walks you to that point.
// The phone does not sense water: the points come from the maps and your bores, for the surveyor to test.
import { panel, esc, icon, $, $$, toast, vibrate } from './ui.js';
import { watch, startCompass, keepAwake, captureAveraged, quality, geoErrorText } from './gps.js';
import { haversine, bearing, polygonsOf } from './geo.js';
import { db, uid } from './db.js';
import { levelOf } from './clues.js';

const STEPS = [5, 10, 15, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const NEW = '#d97a10', INK = '#0f1b2d'; // new points to drill; words on the radar
const DIR = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirWord = deg => DIR[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const mFmt = m => (m < 10 ? `${m.toFixed(1)} m` : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const SWEEP = 2400; // ms a turn

/* ---------- Sounds, made on the phone (no files) ---------- */
let ac = null;
const soundOn = () => localStorage.getItem('lw-sound') !== 'off';
function audio() {
  try {
    if (!ac) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; ac = new C(); }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  } catch { return null; }
}
function tone(f, at, dur, vol = 0.15, type = 'sine', f2 = null) {
  const a = soundOn() && audio(); if (!a) return;
  const t = a.currentTime + at, o = a.createOscillator(), gn = a.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  gn.gain.setValueAtTime(0.0001, t); gn.gain.exponentialRampToValueAtTime(vol, t + 0.012); gn.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(gn).connect(a.destination); o.start(t); o.stop(t + dur + 0.05);
}
const SFX = {
  beep: f => tone(f, 0, 0.08, 0.13),
  ping: () => { tone(1480, 0, 0.9, 0.1, 'sine', 1250); tone(2960, 0, 0.25, 0.03); },  // sonar ping: a new point found
  chime: () => [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * 0.11, 0.55, 0.16, 'triangle')),  // on the point
  mark: () => { tone(523, 0, 0.16, 0.14, 'square'); tone(784, 0.14, 0.4, 0.14, 'square'); },  // saved
};

/**
 * Opens the locator. `scan`: find new points on your land. `target` {id, label, lat, lon, acc, kind}: walk to it.
 */
export async function openLocator({ target = null, scan = false } = {}) {
  audio(); // sound can only start from the tap that opened this
  const B = await import('./bore.js');
  let found = [], an = null, field = null, scanState = scan ? 'wait' : 'off', scanDone = 0;
  const items = () => [...found, ...B.getWells().filter(w => w.status !== 'recharge')
    .map(w => ({ id: w.id, label: w.code, lat: w.lat, lon: w.lon, acc: w.acc ?? null, kind: w.status }))];
  let cur = target ? { ...target } : null;
  const colorOf = k => (k === 'new' ? NEW : (B.STATUS[k] || B.STATUS.working).color);

  const pn = panel({ title: scan ? 'Borewell point locator' : 'Find it', onClose: () => end(), body: `<div class="loc">
      <div class="loc-card"><div class="loc-stage"><canvas id="lcCv" aria-hidden="true"></canvas><button class="loc-snd" data-a="snd" aria-label="Sound"></button></div>
        <div class="loc-read"><div class="loc-dist" id="lcDist">–</div><div><div class="loc-hint" id="lcHint">&nbsp;</div><div class="loc-gps" id="lcGps">&nbsp;</div></div></div></div>
      <div class="loc-list" id="lcList"></div>
      <div class="loc-card loc-top"><div class="loc-name" id="lcName">Waiting for GPS…</div><div class="loc-kind" id="lcKind"></div><div class="loc-why" id="lcWhy"></div></div>
      <div class="loc-pin" id="lcPin" hidden></div>
      <div class="loc-acts">${scan ? `<button class="btn" data-a="rescan">${icon('target')} Scan again</button>` : ''}<button class="btn primary" data-a="pin" hidden>${icon('gps')} Hold still to pin</button></div>
      ${scan ? '<p class="loc-note">The phone does not sense water: points come from satellite summer green, maps and your bores. Have your surveyor test the best one.</p>' : ''}
    </div>` });
  const el = pn.body, cv = $('#lcCv', el), g = cv.getContext('2d');
  window.__keepGps = true;
  const release = await keepAwake();
  const snd = $('[data-a="snd"]', el), sndShow = () => { snd.innerHTML = icon(soundOn() ? 'sound' : 'mute'); snd.title = soundOn() ? 'Sound on' : 'Sound off'; };
  sndShow();
  snd.onclick = () => { localStorage.setItem('lw-sound', soundOn() ? 'off' : 'on'); sndShow(); if (soundOn()) SFX.beep(880); };

  // ---- position, smoothed over the last 3 s; heading, smoothed
  const fixes = [];
  let me = null, acc = null, gpsHead = null, head = null, lastCompass = 0;
  const stopWatch = watch(f => {
    fixes.push(f);
    while (fixes.length > 1 && f.t - fixes[0].t > 3000) fixes.shift();
    let sw = 0, la = 0, lo = 0;
    for (const x of fixes) { const w = 1 / Math.max(1, x.acc) ** 2; sw += w; la += x.lat * w; lo += x.lon * w; }
    me = { lat: la / sw, lon: lo / sw }; acc = f.acc;
    gpsHead = f.speed > 0.8 && f.heading != null ? f.heading : gpsHead;
    if (scanState === 'wait') runScan();
    if (!cur && !scan) { const near = nearest(); if (near) select(near); }
    refresh(true);
  }, e => { $('#lcName', el).textContent = geoErrorText(e); });
  const stopCompass = await startCompass(h => {
    head = head == null ? h : (head + angDiff(h, head) * 0.25 + 360) % 360;
    lastCompass = performance.now();
  });
  const heading = () => (performance.now() - lastCompass < 2500 ? head : gpsHead);
  const dist = it => (me ? haversine([me.lat, me.lon], [it.lat, it.lon]) : null);
  const nearest = () => {
    const all = items(), sites = all.filter(x => x.kind === 'candidate');
    return (sites.length ? sites : all).map(x => ({ x, d: dist(x) })).sort((a, b) => a.d - b.d)[0]?.x || null;
  };

  // ---- scan the land for new points
  async function runScan() {
    scanState = 'busy'; found = []; an = null; cur = null; scanDone = 0;
    $('#lcName', el).textContent = 'Scanning your land…'; $('#lcKind', el).textContent = ''; $('#lcWhy', el).textContent = '';
    try {
      const S = await import('./bestspot.js');
      field = await S.fieldHere({ lat: me.lat, lon: me.lon, how: 'gps' });
      an = await S.analyse(field.geometry);
      // when the sweep will pass each cell, so the colour map appears under the beam
      const now = performance.now(), a0 = (sweepA * 180) / Math.PI, h0 = heading() ?? 0;
      const passAt = (la, lo) => now + ((((bearing([me.lat, me.lon], [la, lo]) - h0 - 90 - a0) % 360) + 360) % 360) / 360 * SWEEP;
      for (const p of an.P) p.rev = still() ? now : passAt(p.lat, p.lon);
      found = an.spots.map((p, i) => ({ id: `new${i}`, label: `P${i + 1}`, lat: p.lat, lon: p.lon, acc: null, kind: 'new', score: Math.round(Math.max(0, Math.min(100, p.s))), why: S.reasons(p, an).slice(0, 2).map(r => r[1]), rev: still() ? now : passAt(p.lat, p.lon), pinged: false }));
      scanState = 'done'; scanDone = now;
      if (!found.length) { $('#lcName', el).textContent = 'No point found here'; return; }
      select(found[0]);
      lastList = 0; list();
    } catch (err) {
      scanState = 'off';
      $('#lcName', el).textContent = 'Could not scan here'; $('#lcKind', el).textContent = err.message;
    }
  }
  $('[data-a="rescan"]', el)?.addEventListener('click', () => { if (me) runScan(); else scanState = 'wait'; });

  function select(it) {
    cur = it; arrived = false;
    $('#lcName', el).textContent = it.kind === 'new' ? `New point ${it.label.slice(1)}` : it.label;
    $('#lcKind', el).innerHTML = it.kind === 'new' ? `<span class="s">${it.score}/100</span>${field ? ` · <span class="s">${esc(field.name)}</span>` : ''}` : it.kind === 'crack' ? 'Mapped to about 50 m: have it surveyed' : esc((B.STATUS[it.kind] || {}).label || '');
    $('#lcWhy', el).innerHTML = it.kind === 'new' ? it.why.map(t => `<span class="s">${esc(t)}</span>`).join('') : '';
    $('#lcPin', el).hidden = true;
    refresh(true);
  }

  // ---- reading under the radar
  let arrived = false, arrivedAt = 0, lastDom = 0, pinning = null, pinProg = 0, lastBeep = 0;
  function refresh(force) {
    const now = performance.now();
    if (!force && now - lastDom < 250) return;
    lastDom = now;
    if (!me || !cur) { if (!me) $('#lcHint', el).textContent = 'Waiting for GPS…'; list(); return; }
    const d = dist(cur), br = bearing([me.lat, me.lon], [cur.lat, cur.lon]), h = heading();
    const reach = Math.max(2.5, acc * 0.8 + (cur.acc || 0));
    if (!arrived && d <= reach) { arrived = true; arrivedAt = now; vibrate([80, 60, 80, 60, 160]); SFX.chime(); }
    if (arrived && d > reach + 4) arrived = false;
    el.querySelector('.loc').classList.toggle('here', arrived);
    $('#lcDist', el).textContent = mFmt(d);
    let hint;
    if (arrived) hint = 'You are on the point';
    else if (h == null) hint = `Go ${dirWord(br)} (${Math.round(br)}°)`;
    else { const rel = angDiff(br, h); hint = Math.abs(rel) < 15 ? 'Straight ahead' : Math.abs(rel) > 150 ? 'Turn around' : rel > 0 ? `Turn right ${Math.round(rel)}°` : `Turn left ${Math.round(-rel)}°`; }
    $('#lcHint', el).textContent = hint;
    const gps = `<span class="s">GPS ±${Math.round(acc)} m</span> · <span class="s">${quality(acc).label}</span>${h == null ? ' · <span class="s">No compass: north is up</span>' : ''}`;
    if ($('#lcGps', el).dataset.v !== gps) { $('#lcGps', el).dataset.v = gps; $('#lcGps', el).innerHTML = gps; }
    const pin = $('[data-a="pin"]', el), isNew = cur.kind === 'new';
    pin.hidden = cur.kind === 'crack' || !(isNew ? d < 15 : d < 25) || !!pinning; // a crack line is mapped to 50 m: no peg to place
    const lbl = isNew ? 'Mark this point' : 'Hold still to pin';
    if (pin.dataset.l !== lbl) { pin.dataset.l = lbl; pin.innerHTML = `${icon('gps')} ${lbl}`; }
    list();
  }
  let lastList = 0;
  function list() {
    const now = performance.now();
    if (now - lastList < 2000 && $('#lcList', el).childElementCount) return;
    lastList = now;
    const mine = items().filter(x => x.kind !== 'new').map(x => ({ x, d: dist(x) })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0)).slice(0, 8);
    const all = [...found.map(x => ({ x, d: dist(x) })), ...mine];
    $('#lcList', el).innerHTML = all.map(({ x, d }) => `<button class="loc-chip${cur && x.id === cur.id ? ' on' : ''}${x.kind === 'new' ? ' new' : ''}" data-t="${esc(x.id)}"><span class="dot" style="background:${colorOf(x.kind)}"></span><b>${esc(x.label)}</b>${x.kind === 'new' ? `<small>${x.score}/100</small>` : ''}<small>${d != null ? mFmt(d) : ''}</small></button>`).join('');
    $$('[data-t]', el).forEach(b => { b.onclick = () => { const it = items().find(x => x.id === b.dataset.t); if (it) { select(it); lastList = 0; list(); } }; });
  }

  // ---- hold still: say where the peg goes; for a new point, save it as a site
  $('[data-a="pin"]', el).onclick = () => {
    const box = $('#lcPin', el), it = cur;
    box.hidden = false; box.innerHTML = '<p>Hold the phone still at chest height…</p><button class="btn small" data-a="pstop">Stop</button>';
    pinning = captureAveraged({ maxAcc: 25, onUpdate: s => { pinProg = Math.min(1, s.elapsed / s.seconds); } });
    $('[data-a="pstop"]', box).onclick = () => pinning?.stop(true);
    refresh(true);
    pinning.done.then(async r => {
      if (it.kind === 'new') {
        const rec = { id: uid(), code: B.nextCode('SITE'), name: `New point ${it.label.slice(1)}, ${it.score}/100`, owner: 'mine', status: 'candidate', lat: r.lat, lon: r.lon, acc: r.acc, method: 'gps', n: r.n, rms: r.rms, samples: r.samples,
          notes: `Found by the point locator, ${it.score} out of 100:\n${it.why.join('\n')}`, createdAt: Date.now(), updatedAt: Date.now() };
        await db.put('wells', rec); await B.reload();
        SFX.mark(); vibrate([40, 40, 120]);
        found = found.filter(x => x.id !== it.id);
        box.innerHTML = `<p class="loc-peg"><b>Saved as ${esc(rec.code)}.</b></p><p class="small">Where you stand, GPS ±${r.acc.toFixed(1)} m. Drive a peg here.</p>`;
        const next = found[0];
        if (next) setTimeout(() => { if (alive && cur === it) select(next); }, 2500);
        else cur = { id: rec.id, label: rec.code, lat: rec.lat, lon: rec.lon, acc: rec.acc, kind: 'candidate' };
        lastList = 0;
        return;
      }
      const off = haversine([r.lat, r.lon], [it.lat, it.lon]), br = bearing([r.lat, r.lon], [it.lat, it.lon]);
      const right = off <= Math.max(1, r.acc * 0.5);
      if (right) { vibrate([60, 40, 60]); SFX.mark(); }
      box.innerHTML = `<p class="loc-peg"><b>${right ? 'Peg right where you stand.' : `Peg ${mFmt(off)} ${dirWord(br)} of where you stand.`}</b></p>
        <p class="small">GPS ±${r.acc.toFixed(1)} m, from ${r.n} readings.</p>`;
    }, err => { if (err.message !== 'cancelled') box.innerHTML = `<p class="note warn">${esc(err.message)}</p>`; })
      .finally(() => { pinning = null; pinProg = 0; refresh(true); });
  };

  // ---- the radar
  let range = 50, raf = 0, alive = true, sweepA = 0, lastT = performance.now();
  const t0 = lastT;
  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const S = cv.clientWidth, dpr = Math.min(2, devicePixelRatio || 1);
    if (!S) return;
    if (cv.width !== Math.round(S * dpr)) { cv.width = Math.round(S * dpr); cv.height = Math.round(S * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = S / 2, cy = S / 2, R = S / 2 - 6, t = now - t0, calm = still();
    const d = me && cur ? dist(cur) : null, hd = heading(), hasH = hd != null, h = hd ?? 0;
    const wantFor = scanState === 'busy' || (scan && !cur) ? (an?.R ? an.R * 1.3 : 100) : (d ?? 40) * 1.25;
    const want = STEPS.find(s => s >= Math.max(wantFor, (acc ?? 5) * 1.6, 5)) || 5000;
    range += (want - range) * (calm ? 1 : 0.06);
    const k = R / range;
    g.clearRect(0, 0, S, S);
    const bg = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    bg.addColorStop(0, '#ffffff'); bg.addColorStop(1, arrived ? '#c4ecd6' : '#dbe5fd');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
    g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 7); g.clip();
    // where a place falls on the radar: straight ahead is up
    const kx = me ? 111320 * Math.cos((me.lat * Math.PI) / 180) : 0, hr = (hasH ? h : 0) * (Math.PI / 180), ch = Math.cos(hr), sh = Math.sin(hr);
    const xy = (la, lo) => { const e = (lo - me.lon) * kx, n = (la - me.lat) * 110574; return [cx + (e * ch - n * sh) * k, cy - (e * sh + n * ch) * k]; };
    // the colour map of the scan, appearing under the beam
    if (me && an) {
      const rr = Math.max(2, an.step * k * 0.62);
      for (const p of an.P) {
        if (p.s == null || now < p.rev) continue;
        const [x, y] = xy(p.lat, p.lon); if (x < -rr || y < -rr || x > S + rr || y > S + rr) continue;
        g.globalAlpha = Math.min(1, (now - p.rev) / 500) * 0.75; g.fillStyle = levelOf(Math.max(0, p.s)).color;
        g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill();
      }
      g.globalAlpha = 1;
      // the field's boundary
      g.strokeStyle = '#1f4fe0'; g.lineWidth = 1.8; g.setLineDash([6, 4]);
      for (const rings of polygonsOf(an.geometry)) for (const ring of rings) { g.beginPath(); ring.forEach((c, i) => { const [x, y] = xy(c[1], c[0]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }); g.stroke(); }
      g.setLineDash([]);
    }
    // rings and their distances
    g.strokeStyle = 'rgba(31,79,224,.18)'; g.lineWidth = 1; g.fillStyle = '#5b6675'; g.font = '11px system-ui, sans-serif'; g.textAlign = 'left';
    for (let i = 1; i <= 4; i++) { g.beginPath(); g.arc(cx, cy, (R * i) / 4, 0, 7); g.stroke(); if (i < 4) g.fillText(mFmt((range * i) / 4), cx + 4, cy - (R * i) / 4 + 13); }
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    const nA = -hr;
    g.fillStyle = '#c62828'; g.font = 'bold 13px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('N', cx + (R - 14) * Math.sin(nA), cy - (R - 14) * Math.cos(nA) + 5);
    // the sweep: faster while scanning
    const spin = scanState === 'busy' ? 2.2 : 1;
    sweepA = (sweepA + (Math.min(100, now - lastT) * spin * Math.PI * 2) / SWEEP) % (Math.PI * 2); lastT = now;
    const a = calm ? -Math.PI / 2 : sweepA;
    if (!calm) {
      if (g.createConicGradient) {
        const cg = g.createConicGradient(a - 1.3, cx, cy), col = arrived ? '18,128,92' : '31,79,224';
        cg.addColorStop(0, `rgba(${col},0)`); cg.addColorStop(1.3 / (2 * Math.PI), `rgba(${col},${scanState === 'busy' ? 0.45 : 0.3})`); cg.addColorStop(1.3 / (2 * Math.PI) + 0.001, `rgba(${col},0)`);
        g.fillStyle = cg; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, 0, 7); g.fill();
      }
      g.strokeStyle = arrived ? 'rgba(18,128,92,.7)' : 'rgba(31,79,224,.6)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); g.stroke();
    }
    if (me) {
      g.fillStyle = 'rgba(31,79,224,.1)'; g.strokeStyle = 'rgba(31,79,224,.3)';
      g.beginPath(); g.arc(cx, cy, Math.min(R, (acc || 0) * k), 0, 7); g.fill(); g.stroke();
      // your sites and bores light up as the sweep passes
      for (const it of items()) {
        if (it.kind === 'new' || (cur && it.id === cur.id)) continue;
        const [x, y] = xy(it.lat, it.lon); if (Math.hypot(x - cx, y - cy) > R - 4) continue;
        const since = (((a - Math.atan2(y - cy, x - cx)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const glow = calm ? 0.9 : Math.max(0.5, 1 - since / (2 * Math.PI * 0.8));
        g.globalAlpha = glow; g.fillStyle = colorOf(it.kind); g.strokeStyle = '#fff'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); g.stroke();
        g.font = '10px system-ui, sans-serif'; g.textAlign = 'left'; g.fillStyle = INK; g.fillText(it.label, x + 7, y + 3.5);
        g.globalAlpha = 1;
      }
      // new points pop up with a ping when the beam first finds them
      for (const it of found) {
        if (now < it.rev) continue;
        if (cur && it.id === cur.id) continue;
        const [x, y] = xy(it.lat, it.lon), pop = Math.min(1, (now - it.rev) / 350), r0 = 7 * (pop < 1 ? 1 + 0.6 * Math.sin(pop * Math.PI) : 1);
        g.fillStyle = NEW; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r0 + 1, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#fff'; g.font = 'bold 9px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(it.label.slice(1), x, y + 3);
      }
      // the target
      if (cur && (cur.kind !== 'new' || now >= cur.rev)) {
        const [x0, y0] = xy(cur.lat, cur.lon), dd = Math.hypot(x0 - cx, y0 - cy), out = dd > R - 6, f = out ? (R - 6) / dd : 1;
        const x = cx + (x0 - cx) * f, y = cy + (y0 - cy) * f, pulse = calm ? 0.5 : (Math.sin(t / 260) + 1) / 2;
        g.setLineDash([6, 6]); g.lineDashOffset = calm ? 0 : -t / 40; g.strokeStyle = 'rgba(217,122,16,.75)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.setLineDash([]);
        g.strokeStyle = `rgba(217,122,16,${0.35 + 0.5 * pulse})`; g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, 10 + 7 * pulse, 0, 7); g.stroke();
        if (cur.acc) { g.fillStyle = 'rgba(217,122,16,.12)'; g.beginPath(); g.arc(x, y, Math.max(3, cur.acc * k), 0, 7); g.fill(); }
        g.fillStyle = NEW; g.strokeStyle = '#fff'; g.lineWidth = 2.5;
        g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.stroke();
        if (cur.kind === 'new') { g.fillStyle = '#fff'; g.font = 'bold 9px system-ui, sans-serif'; g.textAlign = 'center'; g.fillText(cur.label.slice(1), x, y + 3); }
        if (out) { const ang = Math.atan2(y - cy, x - cx); g.save(); g.translate(x, y); g.rotate(ang); g.fillStyle = NEW; g.beginPath(); g.moveTo(12, 0); g.lineTo(2, -7); g.lineTo(2, 7); g.fill(); g.restore(); }
      }
    }
    g.restore();
    // you, in the middle
    const hp = calm ? 0.5 : (Math.sin(t / 400) + 1) / 2;
    g.fillStyle = `rgba(31,79,224,${0.1 + 0.12 * hp})`; g.beginPath(); g.arc(cx, cy, 14 + 4 * hp, 0, 7); g.fill();
    g.fillStyle = arrived ? '#12805c' : '#1f4fe0'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
    if (hasH) { g.moveTo(cx, cy - 11); g.lineTo(cx + 8, cy + 8); g.lineTo(cx, cy + 4); g.lineTo(cx - 8, cy + 8); g.closePath(); } else g.arc(cx, cy, 7, 0, 7);
    g.stroke(); g.fill();
    if (arrived && !calm) {
      for (let i = 0; i < 3; i++) {
        const q = (((now - arrivedAt) / 1600 + i / 3) % 1);
        g.strokeStyle = `rgba(18,128,92,${0.7 * (1 - q)})`; g.lineWidth = 3 * (1 - q) + 1;
        g.beginPath(); g.arc(cx, cy, 16 + q * (R - 16), 0, 7); g.stroke();
      }
    }
    if (pinning) {
      g.strokeStyle = 'rgba(15,27,45,.12)'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, 26, 0, 7); g.stroke();
      g.strokeStyle = '#12805c'; g.lineCap = 'round'; g.beginPath(); g.arc(cx, cy, 26, -Math.PI / 2, -Math.PI / 2 + pinProg * Math.PI * 2); g.stroke(); g.lineCap = 'butt';
    }
    refresh(false);
  }
  raf = requestAnimationFrame(frame);
  // closer and closer: quicker, higher beeps, like a parking sensor (on a timer, so they keep time when drawing stalls)
  const beeper = setInterval(() => {
    for (const it of found) if (!it.pinged && performance.now() >= it.rev) { it.pinged = true; SFX.ping(); vibrate(25); } // the beam found it
    if (!me || !cur || arrived || pinning || (cur.kind === 'new' && performance.now() < cur.rev)) return;
    const d = dist(cur), now = performance.now();
    if (d < 60 && now - lastBeep > Math.max(130, Math.min(1500, d * 25))) { lastBeep = now; SFX.beep(700 + (60 - d) * 9); }
  }, 60);
  if (cur) select(cur);

  function end() {
    if (!alive) return; alive = false;
    cancelAnimationFrame(raf); clearInterval(beeper); stopWatch(); stopCompass(); release(); pinning?.stop(false); window.__keepGps = false;
  }
  return pn;
}

/** Tools: scan your land for new borewell points. */
export const locateHere = () => openLocator({ scan: true });
