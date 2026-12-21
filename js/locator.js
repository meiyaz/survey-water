// Borewell point locator: walk to a site or bore metre by metre. A radar that turns with you shows your sites and
// bores around you; it zooms in as you close in, and when you stand on the point (within what the GPS can tell) it
// says so and buzzes. "Hold still to pin" then averages the GPS for 20 s and says where to drive the peg.
// The target can be any saved site or bore, or the best map points within 150 m of where you stand.
import { panel, esc, icon, $, $$, toast, vibrate } from './ui.js';
import { watch, startCompass, keepAwake, captureAveraged, quality, geoErrorText } from './gps.js';
import { haversine, bearing } from './geo.js';
import { db, uid } from './db.js';
import { cluesFor } from './clues.js';

const STEPS = [5, 10, 15, 25, 50, 100, 250, 500, 1000, 2500, 5000];
const KIND = { candidate: '#c084fc', working: '#4ade80', low: '#facc15', seasonal: '#38bdf8', dry: '#f87171', abandoned: '#9ca3af', drilling: '#fb923c', map: '#60a5fa' };
const DIR = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const dirWord = deg => DIR[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const mFmt = m => (m < 10 ? `${m.toFixed(1)} m` : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`);
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Opens the locator. `target`: {id, label, lat, lon, acc, kind}; without one it picks your nearest site. */
export async function openLocator({ target = null } = {}) {
  const B = await import('./bore.js');
  let mapPts = [];
  const items = () => [...B.getWells().filter(w => w.status !== 'recharge')
    .map(w => ({ id: w.id, label: w.code, lat: w.lat, lon: w.lon, acc: w.acc ?? null, kind: w.status })), ...mapPts];
  let cur = target ? { ...target } : null;

  const pn = panel({ title: 'Point locator', onClose: () => end(), body: `<div class="loc">
      <div class="loc-top"><div class="loc-name" id="lcName">Waiting for GPS…</div><div class="loc-kind" id="lcKind"></div></div>
      <div class="loc-stage"><canvas id="lcCv" aria-hidden="true"></canvas></div>
      <div class="loc-read"><div class="loc-dist" id="lcDist">–</div><div class="loc-hint" id="lcHint">&nbsp;</div><div class="loc-gps" id="lcGps">&nbsp;</div></div>
      <div class="loc-pin" id="lcPin" hidden></div>
      <div class="loc-list" id="lcList"></div>
      <div class="loc-acts"><button class="btn" data-a="best">${icon('target')} Best map points near me</button><button class="btn water" data-a="pin" hidden>${icon('gps')} Hold still to pin</button></div>
    </div>` });
  pn.el.classList.add('panel-dark');
  const el = pn.body, cv = $('#lcCv', el), g = cv.getContext('2d');
  window.__keepGps = true;
  const release = await keepAwake();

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
    if (!cur) { const near = nearest(); if (near) select(near); }
    refresh(true);
  }, e => { $('#lcName', el).textContent = geoErrorText(e); });
  const stopCompass = await startCompass(h => {
    head = head == null ? h : (head + angDiff(h, head) * 0.25 + 360) % 360;
    lastCompass = performance.now();
  });
  const heading = () => (performance.now() - lastCompass < 2500 ? head : gpsHead);

  const dist = it => (me ? haversine([me.lat, me.lon], [it.lat, it.lon]) : null);
  const nearest = () => {
    const all = items().filter(x => x.kind !== 'map'), sites = all.filter(x => x.kind === 'candidate');
    return (sites.length ? sites : all).map(x => ({ x, d: dist(x) })).sort((a, b) => a.d - b.d)[0]?.x || null;
  };
  function select(it) {
    cur = it; arrived = false; pinRes = null;
    $('#lcName', el).textContent = it.label;
    $('#lcKind', el).textContent = it.kind === 'map' ? `Map point · ${it.score}/100` : (B.STATUS[it.kind] || {}).label || '';
    $('#lcPin', el).hidden = true;
    refresh(true);
  }

  // ---- reading under the radar
  let arrived = false, arrivedAt = 0, lastDom = 0, pinning = null, pinProg = 0, pinRes = null;
  function refresh(force) {
    const now = performance.now();
    if (!force && now - lastDom < 250) return;
    lastDom = now;
    if (!me || !cur) { if (!me) $('#lcHint', el).textContent = 'Waiting for GPS…'; list(); return; }
    const d = dist(cur), br = bearing([me.lat, me.lon], [cur.lat, cur.lon]), h = heading();
    const reach = Math.max(2.5, acc * 0.8 + (cur.acc || 0));
    if (!arrived && d <= reach) { arrived = true; arrivedAt = now; vibrate([80, 60, 80, 60, 160]); }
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
    $('[data-a="pin"]', el).hidden = !(d < 25) || !!pinning;
    list();
  }
  let lastList = 0;
  function list() {
    const now = performance.now();
    if (now - lastList < 2000 && $('#lcList', el).childElementCount) return;
    lastList = now;
    const all = items().map(x => ({ x, d: dist(x) })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0)).slice(0, 10);
    $('#lcList', el).innerHTML = all.map(({ x, d }) => `<button class="loc-chip${cur && x.id === cur.id ? ' on' : ''}" data-t="${esc(x.id)}"><span class="dot" style="background:${KIND[x.kind] || '#e5e7eb'}"></span><b>${esc(x.label)}</b><small>${d != null ? mFmt(d) : ''}</small></button>`).join('');
    $$('[data-t]', el).forEach(b => { b.onclick = () => { const it = items().find(x => x.id === b.dataset.t); if (it) { select(it); lastList = 0; list(); } }; });
  }

  // ---- best map points within 150 m
  $('[data-a="best"]', el).onclick = async ev => {
    if (!me) { toast('Waiting for GPS…'); return; }
    const btn = ev.currentTarget; btn.disabled = true;
    try {
      const R = 150, dy = R / 110574, dx = R / (111320 * Math.cos((me.lat * Math.PI) / 180));
      const c = await cluesFor(me.lat - dy, me.lon - dx, me.lat + dy, me.lon + dx), pts = [];
      for (let y = -R; y <= R; y += 15) for (let x = -R; x <= R; x += 15) {
        if (Math.hypot(x, y) > R) continue;
        const la = me.lat + y / 110574, lo = me.lon + x / (111320 * Math.cos((me.lat * Math.PI) / 180)), o = c.at(la, lo);
        if (o?.score != null) pts.push({ lat: la, lon: lo, score: o.score });
      }
      pts.sort((a, b) => b.score - a.score);
      const top = [];
      for (const p of pts) { if (top.length === 3) break; if (top.every(q => haversine([q.lat, q.lon], [p.lat, p.lon]) >= 40)) top.push(p); }
      mapPts = top.map((p, i) => ({ id: `map${i}`, label: `Map ${i + 1}`, lat: p.lat, lon: p.lon, acc: null, kind: 'map', score: p.score }));
      if (!mapPts.length) { toast('No map score here'); return; }
      toast(`Best map points within 150 m: ${mapPts.map(p => `${p.score}/100`).join(', ')}`, 4500);
      lastList = 0; select(mapPts[0]);
    } catch (err) { toast(`Could not read the map: ${err.message}`, 4500); } finally { btn.disabled = false; }
  };

  // ---- hold still to pin: where exactly to drive the peg
  $('[data-a="pin"]', el).onclick = () => {
    const box = $('#lcPin', el);
    box.hidden = false; box.innerHTML = '<p>Hold the phone still at chest height…</p><button class="btn small" data-a="pstop">Stop</button>';
    pinning = captureAveraged({ seconds: 20, maxAcc: 25, onUpdate: s => { pinProg = Math.min(1, s.elapsed / s.seconds); } });
    $('[data-a="pstop"]', box).onclick = () => pinning?.stop(true);
    refresh(true);
    pinning.done.then(r => {
      const off = haversine([r.lat, r.lon], [cur.lat, cur.lon]), br = bearing([r.lat, r.lon], [cur.lat, cur.lon]);
      pinRes = r;
      const right = off <= Math.max(1, r.acc * 0.5);
      if (right) vibrate([60, 40, 60]);
      box.innerHTML = `<p class="loc-peg"><b>${right ? 'Peg right where you stand.' : `Peg ${mFmt(off)} ${dirWord(br)} of where you stand.`}</b></p>
        <p class="small">GPS ±${r.acc.toFixed(1)} m, from ${r.n} readings.</p>
        ${cur.kind === 'map' ? `<button class="btn small water" data-a="psave">${icon('site')} Save this point as a site</button>` : ''}`;
      $('[data-a="psave"]', box)?.addEventListener('click', async () => {
        const rec = { id: uid(), code: B.nextCode('SITE'), name: `Map point, ${cur.score}/100`, owner: 'mine', status: 'candidate', lat: cur.lat, lon: cur.lon, acc: null, method: 'map', createdAt: Date.now(), updatedAt: Date.now() };
        await db.put('wells', rec); await B.reload();
        mapPts = mapPts.filter(p => p.id !== cur.id);
        toast(`${rec.code} saved`); select({ id: rec.id, label: rec.code, lat: rec.lat, lon: rec.lon, acc: null, kind: 'candidate' }); lastList = 0;
      });
    }, err => { if (err.message !== 'cancelled') box.innerHTML = `<p class="note warn">${esc(err.message)}</p>`; })
      .finally(() => { pinning = null; pinProg = 0; refresh(true); });
  };

  // ---- the radar
  let range = 50, raf = 0, alive = true;
  const t0 = performance.now();
  function frame(now) {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    if (document.hidden) return;
    const S = cv.clientWidth, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(S * dpr)) { cv.width = Math.round(S * dpr); cv.height = Math.round(S * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = S / 2, cy = S / 2, R = S / 2 - 6, t = now - t0, calm = still();
    const d = me && cur ? dist(cur) : null, h = heading() ?? 0, hasH = heading() != null;
    const want = STEPS.find(s => s >= Math.max((d ?? 40) * 1.25, (acc ?? 5) * 1.6, 5)) || 5000;
    range += (want - range) * (calm ? 1 : 0.06);
    const k = R / range;
    g.clearRect(0, 0, S, S);
    // ground
    const bg = g.createRadialGradient(cx, cy, 0, cx, cy, R);
    bg.addColorStop(0, arrived ? '#064e3b' : '#0b3550'); bg.addColorStop(1, arrived ? '#022c22' : '#04182a');
    g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.fill();
    // rings and their distances
    g.strokeStyle = 'rgba(125,211,252,.22)'; g.lineWidth = 1; g.fillStyle = 'rgba(186,230,253,.7)'; g.font = '11px system-ui, sans-serif'; g.textAlign = 'left';
    for (let i = 1; i <= 4; i++) { g.beginPath(); g.arc(cx, cy, (R * i) / 4, 0, 7); g.stroke(); if (i < 4) g.fillText(mFmt((range * i) / 4), cx + 4, cy - (R * i) / 4 + 13); }
    g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
    // north
    const nA = (-h * Math.PI) / 180;
    g.fillStyle = '#fca5a5'; g.font = 'bold 13px system-ui, sans-serif'; g.textAlign = 'center';
    g.fillText('N', cx + (R - 14) * Math.sin(nA), cy - (R - 14) * Math.cos(nA) + 5);
    // the sweep
    const a = calm ? -Math.PI / 2 : ((t / 2400) * Math.PI * 2) % (Math.PI * 2);
    if (!calm) {
      if (g.createConicGradient) {
        const cg = g.createConicGradient(a - 1.3, cx, cy);
        cg.addColorStop(0, 'rgba(34,211,238,0)'); cg.addColorStop(1.3 / (2 * Math.PI), arrived ? 'rgba(74,222,128,.38)' : 'rgba(34,211,238,.32)'); cg.addColorStop(1.3 / (2 * Math.PI) + 0.001, 'rgba(34,211,238,0)');
        g.fillStyle = cg; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, 0, 7); g.fill();
      }
      g.strokeStyle = arrived ? 'rgba(134,239,172,.8)' : 'rgba(103,232,249,.75)'; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); g.stroke();
    }
    // where a point falls on the radar
    const spot = it => {
      const dd = dist(it), b = (bearing([me.lat, me.lon], [it.lat, it.lon]) - (hasH ? h : 0)) * (Math.PI / 180), rr = Math.min(dd * k, R - 4);
      return { x: cx + rr * Math.sin(b), y: cy - rr * Math.cos(b), out: dd * k > R - 4, dd };
    };
    if (me) {
      // GPS uncertainty around you
      g.fillStyle = 'rgba(56,189,248,.13)'; g.strokeStyle = 'rgba(56,189,248,.35)';
      g.beginPath(); g.arc(cx, cy, Math.min(R, (acc || 0) * k), 0, 7); g.fill(); g.stroke();
      // blips light up as the sweep passes them
      for (const it of items()) {
        if (cur && it.id === cur.id) continue;
        const p = spot(it); if (p.out) continue;
        const since = (((a - Math.atan2(p.y - cy, p.x - cx)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const glow = calm ? 0.8 : Math.max(0.25, 1 - since / (2 * Math.PI * 0.8));
        g.globalAlpha = glow; g.fillStyle = KIND[it.kind] || '#e5e7eb';
        g.shadowColor = g.fillStyle; g.shadowBlur = 10 * glow;
        g.beginPath(); g.arc(p.x, p.y, 4.5, 0, 7); g.fill(); g.shadowBlur = 0;
        g.font = '10px system-ui, sans-serif'; g.textAlign = 'left'; g.fillStyle = 'rgba(226,232,240,.85)'; g.fillText(it.label, p.x + 7, p.y + 3.5);
        g.globalAlpha = 1;
      }
      // the target: a path to it that flows toward it, and a pulsing ring
      if (cur) {
        const p = spot(cur), pulse = calm ? 0.5 : (Math.sin(t / 260) + 1) / 2;
        g.setLineDash([6, 6]); g.lineDashOffset = calm ? 0 : -t / 40; g.strokeStyle = 'rgba(251,191,36,.7)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(cx, cy); g.lineTo(p.x, p.y); g.stroke(); g.setLineDash([]);
        g.strokeStyle = `rgba(251,191,36,${0.35 + 0.5 * pulse})`; g.lineWidth = 2;
        g.beginPath(); g.arc(p.x, p.y, 9 + 7 * pulse, 0, 7); g.stroke();
        if (cur.acc) { g.fillStyle = 'rgba(251,191,36,.12)'; g.beginPath(); g.arc(p.x, p.y, Math.max(3, cur.acc * k), 0, 7); g.fill(); }
        g.fillStyle = '#fbbf24'; g.shadowColor = '#fbbf24'; g.shadowBlur = 14;
        g.beginPath(); g.arc(p.x, p.y, 6, 0, 7); g.fill(); g.shadowBlur = 0;
        if (p.out) { const ang = Math.atan2(p.y - cy, p.x - cx); g.save(); g.translate(p.x, p.y); g.rotate(ang); g.fillStyle = '#fbbf24'; g.beginPath(); g.moveTo(10, 0); g.lineTo(-4, -7); g.lineTo(-4, 7); g.fill(); g.restore(); }
      }
    }
    // you, in the middle
    const hp = calm ? 0.5 : (Math.sin(t / 400) + 1) / 2;
    g.fillStyle = `rgba(255,255,255,${0.1 + 0.12 * hp})`; g.beginPath(); g.arc(cx, cy, 14 + 4 * hp, 0, 7); g.fill();
    g.save(); g.translate(cx, cy); if (!hasH) g.rotate(0);
    g.fillStyle = '#fff'; g.beginPath();
    if (hasH) { g.moveTo(0, -11); g.lineTo(8, 8); g.lineTo(0, 4); g.lineTo(-8, 8); g.closePath(); } else g.arc(0, 0, 6, 0, 7);
    g.fill(); g.restore();
    // on the point: rings of green going out
    if (arrived && !calm) {
      for (let i = 0; i < 3; i++) {
        const q = (((now - arrivedAt) / 1600 + i / 3) % 1);
        g.strokeStyle = `rgba(74,222,128,${0.7 * (1 - q)})`; g.lineWidth = 3 * (1 - q) + 1;
        g.beginPath(); g.arc(cx, cy, 16 + q * (R - 16), 0, 7); g.stroke();
      }
    }
    // pinning: a ring that fills over 20 s
    if (pinning) {
      g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 5; g.beginPath(); g.arc(cx, cy, 26, 0, 7); g.stroke();
      g.strokeStyle = '#fbbf24'; g.lineCap = 'round'; g.beginPath(); g.arc(cx, cy, 26, -Math.PI / 2, -Math.PI / 2 + pinProg * Math.PI * 2); g.stroke(); g.lineCap = 'butt';
    }
    refresh(false);
  }
  raf = requestAnimationFrame(frame);
  if (cur) select(cur);

  function end() {
    if (!alive) return; alive = false;
    cancelAnimationFrame(raf); stopWatch(); stopCompass(); release(); pinning?.stop(false); window.__keepGps = false;
  }
  return pn;
}

/** Tools: the locator, aimed at your nearest site. */
export const locateHere = () => openLocator();
