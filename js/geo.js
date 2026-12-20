// Geometry helpers. Coordinates: GeoJSON order [lon, lat] unless noted.
const D2R = Math.PI / 180;
const R_MERC = 6378137;
const R_EARTH = 6371008.8;

export function mercToLonLat(x, y) {
  return [x / R_MERC / D2R, (2 * Math.atan(Math.exp(y / R_MERC)) - Math.PI / 2) / D2R];
}
export function latLngToMerc(lat, lon) {
  return [lon * D2R * R_MERC, Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2)) * R_MERC];
}

/** Distance in metres between [lat,lon] pairs. */
export function haversine(a, b) {
  const dLat = (b[0] - a[0]) * D2R, dLon = (b[1] - a[1]) * D2R;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * D2R) * Math.cos(b[0] * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing in degrees (0 = north) from a to b, [lat,lon]. */
export function bearing(a, b) {
  const p1 = a[0] * D2R, p2 = b[0] * D2R, dl = (b[1] - a[1]) * D2R;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

export function compass(deg) {
  return ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
}

/** Local flat projection in metres around an origin (accurate to <0.1% within a few km). */
export function makeLocal(lat0, lon0) {
  const ky = D2R * R_EARTH, kx = Math.cos(lat0 * D2R) * ky;
  return {
    fwd: (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * ky],
    inv: (x, y) => [lon0 + x / kx, lat0 + y / ky],
  };
}

export function ringAreaXY(pts) {
  let s = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}
export function ringPerimeterXY(pts, closed = true) {
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}
export function centroidXY(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const m = pts.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
    return [m[0] / pts.length, m[1] / pts.length];
  }
  return [cx / (3 * a), cy / (3 * a)];
}
export function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function distPointSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  let t = L ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Polygon rings from a GeoJSON Polygon/MultiPolygon geometry: [[outer, ...holes], ...]. */
export function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  return [];
}
function stripClose(ring) {
  const n = ring.length;
  if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) return ring.slice(0, -1);
  return ring;
}

/** Area (m²) and perimeter (m) of a GeoJSON polygon geometry. */
export function measurePolygon(geom) {
  const polys = polygonsOf(geom);
  if (!polys.length) return { area: 0, perimeter: 0, center: null };
  const first = polys[0][0][0];
  const loc = makeLocal(first[1], first[0]);
  let area = 0, perimeter = 0, best = null, bestA = -1;
  for (const rings of polys) {
    rings.forEach((ring, i) => {
      const xy = stripClose(ring).map(c => loc.fwd(c[0], c[1]));
      const a = Math.abs(ringAreaXY(xy));
      area += i === 0 ? a : -a;
      perimeter += ringPerimeterXY(xy);
      if (i === 0 && a > bestA) { bestA = a; best = xy; }
    });
  }
  const c = best ? centroidXY(best) : [0, 0];
  const [lon, lat] = loc.inv(c[0], c[1]);
  return { area, perimeter, center: [lat, lon] };
}

/** Distance (m) from [lat,lon] to a GeoJSON geometry (0 if inside a polygon). */
export function distanceToGeometry(latlng, geom) {
  const loc = makeLocal(latlng[0], latlng[1]);
  const p = [0, 0];
  const lineDist = (coords, closed) => {
    const xy = coords.map(c => loc.fwd(c[0], c[1]));
    let d = Infinity;
    for (let i = 0; i < xy.length - 1; i++) d = Math.min(d, distPointSeg(p, xy[i], xy[i + 1]));
    if (closed && xy.length > 2) d = Math.min(d, distPointSeg(p, xy[xy.length - 1], xy[0]));
    return d;
  };
  switch (geom?.type) {
    case 'Point': return haversine(latlng, [geom.coordinates[1], geom.coordinates[0]]);
    case 'LineString': return lineDist(geom.coordinates, false);
    case 'MultiLineString': return Math.min(...geom.coordinates.map(l => lineDist(l, false)));
    case 'Polygon':
    case 'MultiPolygon': {
      let d = Infinity;
      for (const rings of polygonsOf(geom)) {
        const outer = rings[0].map(c => loc.fwd(c[0], c[1]));
        if (pointInRing(p, outer)) return 0;
        d = Math.min(d, lineDist(rings[0], true));
      }
      return d;
    }
    default: return Infinity;
  }
}

/** Douglas–Peucker simplification on XY points (open polyline). */
export function simplifyDP(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = distPointSeg(pts[i], pts[s], pts[e]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Simplify a closed ring (XY, not repeated last point). */
export function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring.slice();
  // split at the vertex farthest from the first one so both halves are well-formed
  let far = 0, fd = 0;
  ring.forEach((p, i) => { const d = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]); if (d > fd) { fd = d; far = i; } });
  const a = simplifyDP(ring.slice(0, far + 1), tol);
  const b = simplifyDP(ring.slice(far).concat([ring[0]]), tol);
  return a.concat(b.slice(1, -1));
}

/* ---------- Units & formatting ---------- */
export const SQM = { sqft: 0.09290304, cent: 40.468564224, acre: 4046.8564224, are: 100, ha: 10000 };

export function areaUnits(m2) {
  const ha = Math.floor(m2 / 10000);
  const ares = (m2 - ha * 10000) / 100;
  return {
    m2, sqft: m2 / SQM.sqft, cents: m2 / SQM.cent, acres: m2 / SQM.acre, hectares: m2 / 10000,
    haAre: `${ha}.${ares.toFixed(2).padStart(5, '0')}`,
  };
}
export const n0 = v => Math.round(v).toLocaleString('en-IN');
export const n1 = v => (Math.round(v * 10) / 10).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const n2 = v => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function fmtDist(m) {
  if (!isFinite(m)) return '–';
  if (m < 1) return `${m.toFixed(2)} m`;
  if (m < 100) return `${m.toFixed(1)} m`;
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;
}
export function fmtLatLon(lat, lon, d = 6) { return `${lat.toFixed(d)}, ${lon.toFixed(d)}`; }
export function toDMS(lat, lon) {
  const f = (v, pos, neg) => {
    const h = v >= 0 ? pos : neg; v = Math.abs(v);
    const d = Math.floor(v), mF = (v - d) * 60, m = Math.floor(mF), s = (mF - m) * 60;
    return `${d}°${String(m).padStart(2, '0')}′${s.toFixed(2).padStart(5, '0')}″${h}`;
  };
  return `${f(lat, 'N', 'S')} ${f(lon, 'E', 'W')}`;
}

/** Parse "11.05, 77.09", "Latitude : 11.05 Longitude : 77.09", "11.05 N 77.09 E", DMS, or a Google Maps URL. Returns [lat, lon] or null. */
export function parseCoords(str) {
  if (!str) return null;
  const s = str.trim();
  let m = s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || s.match(/[?&](?:q|ll|query|destination)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/i);
  if (m) return valid(+m[1], +m[2]);
  m = s.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
  if (m) return valid(+m[1], +m[2]);
  // As a GPS app or a survey report writes it: "Latitude : 11.3597 Longitude : 78.2101" (any order, on one line or two)
  const la = s.match(/(?<![a-z])lat(?:itude)?(?![a-z])\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?/i), lo = s.match(/(?<![a-z])(?:lon|lng|long|longitude)(?![a-z])\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?/i);
  if (la && lo) return valid(+la[1] * (/s/i.test(la[2] || '') ? -1 : 1), +lo[1] * (/w/i.test(lo[2] || '') ? -1 : 1));
  // Decimal degrees with N/E letters: "11.3597° N, 78.2101° E"
  m = s.match(/^\s*(\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])\s*,?\s*(\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])\s*$/i);
  if (m) return valid(+m[1] * (/s/i.test(m[2]) ? -1 : 1), +m[3] * (/w/i.test(m[4]) ? -1 : 1));
  const dms = [...s.matchAll(/(\d{1,3})\s*[°d]\s*(\d{1,2})?\s*['′m]?\s*(\d{1,2}(?:\.\d+)?)?\s*["″s]?\s*([NSEW])/gi)];
  if (dms.length === 2) {
    const v = x => { let r = +x[1] + (+x[2] || 0) / 60 + (+x[3] || 0) / 3600; if (/[SW]/i.test(x[4])) r = -r; return r; };
    const a = dms.find(x => /[NS]/i.test(x[4])), b = dms.find(x => /[EW]/i.test(x[4]));
    if (a && b) return valid(v(a), v(b));
  }
  return null;
  function valid(lat, lon) { return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null; }
}
