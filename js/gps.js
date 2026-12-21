// GPS helpers: live location, precise averaged capture, compass heading, screen wake lock.
import { makeLocal } from './geo.js';

const GEO_OPTS = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };

export function geoErrorText(err) {
  if (!('geolocation' in navigator)) return 'This device/browser has no GPS access.';
  if (!window.isSecureContext) return 'Location needs the app to be opened over https.';
  switch (err?.code) {
    case 1: return 'Location permission denied. Allow location for this app in browser/site settings.';
    case 2: return 'Location unavailable. Turn on GPS / Location and step into open sky.';
    case 3: return 'GPS is taking too long. Move to open sky and try again.';
    default: return err?.message || 'Could not get location.';
  }
}

/** Live watch. cb({lat, lon, acc, alt, heading, speed, t}) */
export function watch(cb, onErr) {
  if (!('geolocation' in navigator)) { onErr?.({ code: 0 }); return () => {}; }
  const id = navigator.geolocation.watchPosition(
    p => cb(toFix(p)),
    e => onErr?.(e),
    GEO_OPTS,
  );
  return () => navigator.geolocation.clearWatch(id);
}
const toFix = p => ({
  lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy,
  alt: p.coords.altitude, altAcc: p.coords.altitudeAccuracy, heading: p.coords.heading, speed: p.coords.speed, t: p.timestamp,
});

export function quality(acc) {
  if (acc == null) return { label: '–', cls: 'q-poor' };
  if (acc <= 3) return { label: 'Excellent', cls: 'q-ex' };
  if (acc <= 6) return { label: 'Good', cls: 'q-good' };
  if (acc <= 12) return { label: 'Fair', cls: 'q-fair' };
  return { label: 'Poor', cls: 'q-poor' };
}

const median = a => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/**
 * Average many GPS fixes into one precise point.
 *  - drops the first fixes while the receiver settles
 *  - ignores fixes worse than maxAcc
 *  - rejects outliers (> 2.5 × median spread) and weights by 1/accuracy²
 * onUpdate(state) is called on every fix. Returns {stop(useNow), done: Promise<result>}.
 */
export function captureAveraged({ seconds = 45, maxAcc = 30, warmup = 2, onUpdate } = {}) {
  const fixes = [];
  let seen = 0, stopped = false, resolveFn, rejectFn, timer, unwatch;
  const t0 = performance.now();
  const done = new Promise((res, rej) => { resolveFn = res; rejectFn = rej; });

  const compute = () => {
    if (!fixes.length) return null;
    const loc = makeLocal(fixes[0].lat, fixes[0].lon);
    const pts = fixes.map(f => ({ ...f, xy: loc.fwd(f.lon, f.lat) }));
    const mx = median(pts.map(p => p.xy[0])), my = median(pts.map(p => p.xy[1]));
    const dists = pts.map(p => Math.hypot(p.xy[0] - mx, p.xy[1] - my));
    const md = median(dists);
    const lim = Math.max(2.5 * md, 1.5);
    const inl = pts.filter((p, i) => pts.length < 5 || dists[i] <= lim);
    let sw = 0, sx = 0, sy = 0;
    for (const p of inl) { const w = 1 / Math.max(1, p.acc) ** 2; sw += w; sx += p.xy[0] * w; sy += p.xy[1] * w; }
    const cx = sx / sw, cy = sy / sw;
    const rms = Math.sqrt(inl.reduce((s, p) => s + (p.xy[0] - cx) ** 2 + (p.xy[1] - cy) ** 2, 0) / inl.length);
    const medAcc = median(inl.map(p => p.acc));
    // Conservative estimate: phone errors are correlated over time, so averaging does not shrink them by √n.
    const est = Math.max(rms, medAcc / 2, 1);
    const [lon, lat] = loc.inv(cx, cy);
    const alts = inl.map(p => p.alt).filter(a => a != null);
    return {
      lat, lon, acc: est, rms, medAcc, bestAcc: Math.min(...inl.map(p => p.acc)),
      n: inl.length, rejected: pts.length - inl.length, alt: alts.length ? median(alts) : null,
      samples: inl.map(p => [+p.lat.toFixed(7), +p.lon.toFixed(7), Math.round(p.acc * 10) / 10]),
    };
  };

  const state = (last) => {
    const elapsed = (performance.now() - t0) / 1000;
    return { elapsed, seconds, last, result: compute(), count: fixes.length, seen };
  };

  const finish = () => {
    if (stopped) return; stopped = true;
    clearInterval(timer); unwatch?.();
    const r = compute();
    if (r) resolveFn(r); else rejectFn(new Error('No usable GPS fix. Move to open sky and try again.'));
  };

  unwatch = watch(f => {
    if (stopped) return;
    seen++;
    if (seen > warmup && f.acc <= maxAcc) fixes.push(f);
    onUpdate?.(state(f));
  }, e => {
    if (e.code === 3 && fixes.length) return; // timeout between fixes – keep waiting
    if (!stopped) { stopped = true; clearInterval(timer); unwatch?.(); rejectFn(new Error(geoErrorText(e))); }
  });

  timer = setInterval(() => {
    const s = state(null);
    onUpdate?.(s);
    if (s.elapsed >= seconds && fixes.length) finish();
    if (s.elapsed >= seconds + 30 && !fixes.length) { stopped = true; clearInterval(timer); unwatch?.(); rejectFn(new Error('No GPS fix with acceptable accuracy. Move to open sky and try again.')); }
  }, 1000);

  return {
    done,
    stop(useNow = true) {
      if (useNow && fixes.length) finish();
      else if (!stopped) { stopped = true; clearInterval(timer); unwatch?.(); rejectFn(new Error('cancelled')); }
    },
  };
}

/* ---------- Compass ---------- */
export async function startCompass(cb) {
  let handler;
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission(); // some browsers answer "denied" yet still send headings: listen anyway
    }
  } catch { /* listen anyway */ }
  const absolute = 'ondeviceorientationabsolute' in window;
  handler = e => {
    let h = null;
    if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;
    else if (e.absolute || absolute) { if (e.alpha != null) h = (360 - e.alpha) % 360; }
    if (h != null) {
      const so = (screen.orientation && screen.orientation.angle) || 0;
      cb((h + so + 360) % 360);
    }
  };
  const evt = absolute ? 'deviceorientationabsolute' : 'deviceorientation';
  window.addEventListener(evt, handler, true);
  return () => window.removeEventListener(evt, handler, true);
}

/* ---------- Wake lock ---------- */
export async function keepAwake() {
  try {
    const lock = await navigator.wakeLock?.request('screen');
    return () => lock?.release().catch(() => {});
  } catch { return () => {}; }
}
