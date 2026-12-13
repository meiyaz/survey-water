// Weather for the water tools: rain, crop water use (ET0) and temperature from Open-Meteo, the last 11 years of
// rain from its archive, and usual sunshine by month from NASA POWER. Positions are rounded to 2 decimals (about
// 1 km) before they are sent. Answers are kept on the phone; with no signal and nothing kept, usual values for
// inland Tamil Nadu are used instead (`typical: true`), so a tool can always give an answer.
import { db } from './db.js';

const H = 3600e3;
/** Usual month values, inland Tamil Nadu (Open-Meteo archive 2016–2025 at 11.25, 78.25; sunshine NASA POWER), January first. */
export const USUAL = {
  rain: [46, 12, 21, 39, 111, 104, 100, 118, 134, 200, 201, 104], // mm a month
  et0: [4.1, 5.3, 6.1, 6.3, 5.3, 5.0, 4.7, 4.7, 4.7, 4.0, 3.5, 3.5], // mm a day
  tmax: [31, 34, 37, 38, 37, 35, 34, 34, 34, 32, 31, 30],
  sun: [5.2, 6.1, 6.4, 6.5, 6.1, 5.6, 5.3, 5.4, 5.5, 4.8, 4.3, 4.3], // kWh/m² a day
};
const iso = t => new Date(t + 5.5 * H).toISOString().slice(0, 10); // the date in India
const r2 = v => (Math.round(v * 100) / 100).toFixed(2);

/** Fetch through a copy kept on the phone: used as is while younger than `maxAge`, and at any age when there is no signal. */
async function kept(name, lat, lon, maxAge, url, shape) {
  const key = `wx:${name}:${r2(lat)},${r2(lon)}`, old = await db.get('kv', key).catch(() => null);
  if (old && Date.now() - old.t < maxAge) return old;
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rec = { t: Date.now(), v: shape(await r.json()) };
    db.put('kv', rec, key).catch(() => {});
    return rec;
  } catch { return old || null; } finally { clearTimeout(timer); }
}

/** 14 past days, today and 6 more: {days: [{date, rain, prob, et0, tmax}], now (index of today), t, typical}. */
export async function forecast(lat, lon) {
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${r2(lat)}&longitude=${r2(lon)}&daily=precipitation_sum,precipitation_probability_max,et0_fao_evapotranspiration,temperature_2m_max&past_days=14&forecast_days=7&timezone=Asia%2FKolkata`;
  const today = iso(Date.now());
  const k = await kept('fc', lat, lon, H, url, ({ daily: d }) => d.time.map((date, i) => ({
    date, rain: d.precipitation_sum[i] ?? 0, prob: d.precipitation_probability_max?.[i] ?? null, et0: d.et0_fao_evapotranspiration[i], tmax: d.temperature_2m_max[i],
  })).filter(x => x.et0 != null));
  const now = k ? k.v.findIndex(x => x.date === today) : -1;
  if (now >= 7 && k.v.length - now >= 3) return { days: k.v, now, t: k.t, typical: false };
  return {
    typical: true, t: null, now: 14, days: Array.from({ length: 21 }, (_, i) => {
      const date = iso(Date.now() + (i - 14) * 24 * H), m = +date.slice(5, 7) - 1;
      return { date, rain: USUAL.rain[m] / 30.4, prob: null, et0: USUAL.et0[m], tmax: USUAL.tmax[m] };
    }),
  };
}

/** Rain of the last 12 months against the 10 years before: {last, usual (mm)}; null when it cannot be had. */
export async function rainYear(lat, lon) {
  const end = Date.now() - 6 * 24 * H, N = 11 * 365; // the archive runs a few days behind
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${r2(lat)}&longitude=${r2(lon)}&start_date=${iso(end - (N - 1) * 24 * H)}&end_date=${iso(end)}&daily=precipitation_sum&timezone=Asia%2FKolkata`;
  const k = await kept('ry', lat, lon, 72 * H, url, ({ daily: d }) => {
    const v = d.precipitation_sum, sum = (a, b) => v.slice(a, b).reduce((s, x) => s + (x || 0), 0), n = v.length - 365;
    if (n < 3 * 365) throw new Error('too few years');
    return { last: sum(n), usual: sum(0, n) / (n / 365) };
  });
  return k && k.v.usual > 50 ? k.v : null;
}

/** Usual sunshine in each month, kWh/m² a day. */
export async function sunshine(lat, lon) {
  const url = `https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=ALLSKY_SFC_SW_DWN&community=AG&longitude=${r2(lon)}&latitude=${r2(lat)}&format=JSON`;
  const k = await kept('sun', lat, lon, 400 * 24 * H, url, j => {
    const p = j.properties.parameter.ALLSKY_SFC_SW_DWN, v = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'].map(m => p[m] / 3.6);
    if (v.some(x => !(x > 1 && x < 10))) throw new Error('bad data');
    return v;
  });
  return k?.v || USUAL.sun;
}
