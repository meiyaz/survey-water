// FMB-style sketch of a survey number drawn from TNGIS digitised parcel geometry.
import { makeLocal, polygonsOf, ringAreaXY, centroidXY, simplifyRing, pointInRing, areaUnits, n0, n2 } from './geo.js';
import { esc } from './ui.js';

const W = 1000, H = 1000, M = 90;

function strip(ring) {
  const n = ring.length;
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, -1) : ring;
}

/** Point well inside a polygon for the label (centroid, or nearest grid point inside). */
function labelPoint(ring) {
  const c = centroidXY(ring);
  if (pointInRing(c, ring)) return c;
  const xs = ring.map(p => p[0]), ys = ring.map(p => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best = c, bd = Infinity;
  for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
    const p = [x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * j / 12];
    if (pointInRing(p, ring)) { const d = Math.hypot(p[0] - c[0], p[1] - c[1]); if (d < bd) { bd = d; best = p; } }
  }
  return best;
}

function niceScale(maxLen) {
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  return steps.find(s => s >= maxLen / 4) || 1000;
}

/**
 * parcels: [{kide, sub, geometry}] (lon/lat GeoJSON). selected: kide to highlight.
 * meta: {title, subtitle}
 * Returns {svg, rows, total}
 */
export function renderSketch(parcels, { selected, meta = {} } = {}) {
  const all = parcels.flatMap(p => polygonsOf(p.geometry).map(r => r[0]));
  if (!all.length) return { svg: '', rows: [], total: 0 };
  const lons = all.flat().map(c => c[0]), lats = all.flat().map(c => c[1]);
  const loc = makeLocal((Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2);

  // Project to metres
  const shapes = parcels.map(p => {
    const rings = polygonsOf(p.geometry).map(poly => strip(poly[0]).map(c => loc.fwd(c[0], c[1])));
    const area = polygonsOf(p.geometry).reduce((s, poly) => s + poly.reduce((a, r, i) => {
      const v = Math.abs(ringAreaXY(strip(r).map(c => loc.fwd(c[0], c[1])))); return a + (i ? -v : v);
    }, 0), 0);
    return { ...p, rings, area };
  });
  const xy = shapes.flatMap(s => s.rings.flat());
  const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const spanX = Math.max(1, maxX - minX), spanY = Math.max(1, maxY - minY);
  const span = Math.max(spanX, spanY);
  const scale = (W - 2 * M) / span;
  const offX = M + ((W - 2 * M) - spanX * scale) / 2, offY = M + 30 + ((H - 2 * M - 30) - spanY * scale) / 2;
  const P = ([x, y]) => [offX + (x - minX) * scale, offY + (maxY - y) * scale];
  const f = v => v.toFixed(1);

  let polys = '', labels = '', dims = '';
  const seen = new Set();
  const minLabel = Math.max(1.5, span * 0.035);
  for (const s of shapes) {
    const sel = s.kide === selected;
    for (const ring of s.rings) {
      const pts = ring.map(P);
      polys += `<polygon points="${pts.map(p => `${f(p[0])},${f(p[1])}`).join(' ')}" fill="${sel ? '#fff3b0' : '#ffffff'}" stroke="#1f2937" stroke-width="${sel ? 3.2 : 1.8}" stroke-linejoin="round"/>`;
      // Edge dimensions on a simplified outline
      const simp = simplifyRing(ring, Math.max(0.25, span * 0.004));
      for (let i = 0; i < simp.length; i++) {
        const a = simp[i], b = simp[(i + 1) % simp.length];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < minLabel) continue;
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const key = `${Math.round(mid[0] * 2)},${Math.round(mid[1] * 2)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const pa = P(a), pb = P(b);
        let ang = Math.atan2(pb[1] - pa[1], pb[0] - pa[0]) * 180 / Math.PI;
        if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
        // offset label towards the inside of the parcel
        const nx = -(pb[1] - pa[1]), ny = pb[0] - pa[0], nl = Math.hypot(nx, ny) || 1;
        const pm = P(mid);
        const testIn = pointInRing([mid[0] + (-(b[1] - a[1]) / len) * 0.5, mid[1] + ((b[0] - a[0]) / len) * 0.5], ring);
        const sgn = testIn ? 1 : -1;
        const lx = pm[0] - sgn * (nx / nl) * 11, ly = pm[1] - sgn * (ny / nl) * 11;
        dims += `<text x="${f(lx)}" y="${f(ly)}" transform="rotate(${f(ang)} ${f(lx)} ${f(ly)})" class="dim">${len.toFixed(1)}</text>`;
      }
    }
    const big = s.rings.reduce((b, r) => (Math.abs(ringAreaXY(r)) > Math.abs(ringAreaXY(b)) ? r : b), s.rings[0]);
    if (big) {
      const lp = P(labelPoint(big));
      labels += `<text x="${f(lp[0])}" y="${f(lp[1])}" class="sub${sel ? ' sel' : ''}">${esc(s.sub || s.kide)}</text>`;
    }
  }

  // Scale bar & north arrow
  const sb = niceScale(span), sbPx = sb * scale;
  const scaleBar = `<g transform="translate(${M},${H - 74})"><rect x="0" y="0" width="${f(sbPx)}" height="8" fill="#111"/><rect x="${f(sbPx / 2)}" y="0" width="${f(sbPx / 2)}" height="8" fill="#fff" stroke="#111" stroke-width="1.5"/>
    <text x="0" y="28" class="cap">0</text><text x="${f(sbPx)}" y="28" class="cap" text-anchor="middle">${sb} m</text></g>`;
  const north = `<g transform="translate(${W - 60},${M + 10})"><path d="M0,-34 L14,14 L0,4 L-14,14 Z" fill="#111"/><text x="0" y="36" class="cap" text-anchor="middle" font-weight="700">N</text></g>`;
  const title = `<text x="${W / 2}" y="44" class="title">${esc(meta.title || '')}</text><text x="${W / 2}" y="76" class="cap" text-anchor="middle">${esc(meta.subtitle || '')}</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Roboto, Arial, sans-serif">
    <style>.dim{font-size:17px;fill:#b91c1c;text-anchor:middle;dominant-baseline:middle;font-weight:600}.sub{font-size:24px;font-weight:800;fill:#111;text-anchor:middle;dominant-baseline:middle}.sub.sel{fill:#7a4b00}.cap{font-size:18px;fill:#333}.title{font-size:30px;font-weight:800;text-anchor:middle;fill:#111}</style>
    <rect width="100%" height="100%" fill="#fff"/>${title}${polys}${dims}${labels}${north}${scaleBar}
    <text x="${W / 2}" y="${H - 14}" class="cap" text-anchor="middle" font-size="15">Lengths in metres · drawn from TNGIS digitised data · not an official FMB</text>
  </svg>`;

  const rows = shapes.map(s => ({ kide: s.kide, sub: s.sub, ...areaUnits(s.area) }))
    .sort((a, b) => (a.sub || '').localeCompare(b.sub || '', undefined, { numeric: true }));
  const total = shapes.reduce((t, s) => t + s.area, 0);
  return { svg, rows, total };
}

export function areaTable(rows, total, selected) {
  const t = areaUnits(total);
  return `<table class="area"><thead><tr><th>Sub-div.</th><th>Sq. m</th><th>Cents</th><th>Acres</th><th>Ha.Are</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="${r.kide === selected ? 'sel' : ''}"><td>${esc(r.sub || r.kide)}</td><td>${n0(r.m2)}</td><td>${n2(r.cents)}</td><td>${n2(r.acres)}</td><td>${r.haAre}</td></tr>`).join('')}
    </tbody><tfoot><tr><td>Total</td><td>${n0(t.m2)}</td><td>${n2(t.cents)}</td><td>${n2(t.acres)}</td><td>${t.haAre}</td></tr></tfoot></table>`;
}

/** Render an SVG string to a PNG File. */
export async function svgToPng(svg, name, size = 2000, height = size) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = size; c.height = height;
    c.getContext('2d').drawImage(img, 0, 0, size, height);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    return new File([blob], name, { type: 'image/png' });
  } finally { URL.revokeObjectURL(url); }
}
