#!/usr/bin/env python3
"""Build data/gw-tn.json: Tamil Nadu groundwater observation wells with monthly water levels.

Source: National Water Data Portal (https://nwdp.nwic.gov.in), datasets published by the
Tamil Nadu Surface Water & Ground Water Department (licence: Other (Non-Commercial)):
  - Ground Water Level Manual Monthly Tamil Nadu (1970 - 2026)     resource f3105f1c-6770-4846-9a86-98da1c1a29d0
  - Ground Water Level Telemetry Monthly Tamil Nadu (1992 - 2026)  resource bee526f1-e65d-4af4-8a02-a5ea198ab412
"Ground Water Level" is the depth to water below ground level, in metres.

Usage:
  python tools/build_groundwater.py            # download into ./gwraw (skips files already there), then build
  python tools/build_groundwater.py --raw DIR  # use / download CSVs in DIR

Output format (compact JSON, depths in decimetres to keep the file small):
  {
    "v": 1, "built": "YYYY-MM-DD", "m0": "YYYY-MM" (month index 0), "last": "YYYY-MM",
    "types": [...], "rocks": [...], "districts": [...],
    "s": [[code, name, village, districtIdx, lat, lon, typeIdx, wellDepthDm|null, aquifer('U'|'C'|'S'|''),
           rockIdx, source('m'|'t'), offset, [levelDm|null, ...]], ...]
  }
  levels[i] is the median reading of month (m0 + offset + i); null = no reading that month.
"""
import argparse, csv, datetime as dt, json, os, statistics, sys, urllib.parse, urllib.request
from collections import defaultdict

RESOURCES = {
    'manual_monthly.csv': ('m', 'f3105f1c-6770-4846-9a86-98da1c1a29d0'),
    'telemetry_monthly.csv': ('t', 'bee526f1-e65d-4af4-8a02-a5ea198ab412'),
}
FIELDS = ['Station Code', 'Station Name', 'District', 'Tehsil', 'Village', 'Latitude', 'Longitude', 'Well Type',
          'Well Depth', 'Aquifer Type', 'Major Aquifer', 'Data Acquisition Time', 'Ground Water Level']
START_YEAR = 2020          # ~6 years of monthly history: seven summers for the trend, small file
ACTIVE_MONTHS = 30         # drop stations with no reading in the last 30 months
MIN_READINGS = 12          # and stations with fewer than 12 monthly readings since START_YEAR
TN_BOX = (7.9, 76.0, 13.7, 80.5)  # lat/lon sanity box


def download(raw):
    os.makedirs(raw, exist_ok=True)
    for name, (_, rid) in RESOURCES.items():
        path = os.path.join(raw, name)
        if os.path.exists(path) and os.path.getsize(path) > 1000:
            continue
        q = urllib.parse.urlencode({'format': 'csv', 'fields': ','.join(FIELDS)})
        url = f'https://nwdp.nwic.gov.in/datastore/dump/{rid}?{q}'
        print('downloading', name, '…', file=sys.stderr)
        with urllib.request.urlopen(url, timeout=1800) as r, open(path + '.part', 'wb') as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.replace(path + '.part', path)


def month_of(s):
    try:
        d = dt.datetime.strptime(s.strip()[:10], '%d-%m-%Y')
    except ValueError:
        return None
    return d.year * 12 + d.month - 1


def num(s):
    try:
        v = float(s)
    except (TypeError, ValueError):
        return None
    return v


def aquifer_code(s):
    s = (s or '').lower()
    if 'semi' in s: return 'S'
    if 'unconfined' in s: return 'U'
    if 'confined' in s: return 'C'
    return ''


def clean(s):
    s = (s or '').strip()
    return '' if s in ('-', 'NA', 'N/A', 'None', 'null') else s


def build(raw, out):
    readings = defaultdict(lambda: defaultdict(list))  # code -> month -> [values]
    meta = {}
    m_start = START_YEAR * 12
    for name, (src, _) in RESOURCES.items():
        path = os.path.join(raw, name)
        with open(path, newline='', encoding='utf-8-sig') as f:
            for row in csv.DictReader(f):
                code = clean(row.get('Station Code'))
                m = month_of(row.get('Data Acquisition Time') or '')
                v = num(row.get('Ground Water Level'))
                lat, lon = num(row.get('Latitude')), num(row.get('Longitude'))
                if not code or m is None or v is None or lat is None or lon is None:
                    continue
                if not (TN_BOX[0] <= lat <= TN_BOX[2] and TN_BOX[1] <= lon <= TN_BOX[3]):
                    continue
                if v < -3 or v > 250:  # obviously bad entries
                    continue
                key = (src, code)
                if m >= m_start:
                    readings[key][m].append(max(0.0, v))  # negative = water above ground (flowing well)
                prev = meta.get(key)
                if prev is None or m >= prev['_m']:
                    meta[key] = {'_m': m, 'name': clean(row.get('Station Name')), 'village': clean(row.get('Village')),
                                 'district': clean(row.get('District')), 'lat': lat, 'lon': lon,
                                 'type': clean(row.get('Well Type')).title(), 'depth': num(row.get('Well Depth')),
                                 'aq': aquifer_code(row.get('Aquifer Type')), 'rock': clean(row.get('Major Aquifer'))}

    last = max((max(ms) for ms in readings.values() if ms), default=m_start)
    types, rocks, districts = [], [], []
    def idx(lst, v):
        if v not in lst: lst.append(v)
        return lst.index(v)

    stations = []
    for key, ms in readings.items():
        if not ms or max(ms) < last - ACTIVE_MONTHS or len(ms) < MIN_READINGS:
            continue
        md = meta[key]
        first, end = min(ms), max(ms)
        series = [round(statistics.median(ms[m]) * 10) if m in ms else None for m in range(first, end + 1)]
        depth = md['depth']
        stations.append([
            key[1], md['name'], md['village'], idx(districts, md['district']), round(md['lat'], 5), round(md['lon'], 5),
            idx(types, md['type']), round(depth * 10) if depth and 0 < depth < 1000 else None, md['aq'],
            idx(rocks, md['rock']), key[0], first - m_start, series,
        ])
    stations.sort(key=lambda s: (s[4], s[5]))
    fmt = lambda m: f'{m // 12:04d}-{m % 12 + 1:02d}'
    data = {'v': 1, 'built': dt.date.today().isoformat(), 'm0': fmt(m_start), 'last': fmt(last),
            'source': 'National Water Data Portal (NWDP) – Tamil Nadu SW&GW Department, manual + telemetry monthly',
            'types': types, 'rocks': rocks, 'districts': districts, 's': stations}
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    by_src = defaultdict(int)
    for s in stations: by_src[s[10]] += 1
    print(f'{len(stations)} stations ({dict(by_src)}), data to {fmt(last)}, {os.path.getsize(out) / 1024:.0f} KB -> {out}', file=sys.stderr)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--raw', default='gwraw', help='folder for the downloaded CSVs')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'gw-tn.json'))
    a = ap.parse_args()
    download(a.raw)
    build(a.raw, os.path.normpath(a.out))
