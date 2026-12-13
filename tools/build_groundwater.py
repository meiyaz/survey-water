#!/usr/bin/env python3
"""Build data/gw/: government groundwater observation wells across India, with monthly water levels,
cut into 1-degree squares so the app fetches only the squares it needs.

Source: National Water Data Portal (https://nwdp.nwic.gov.in). "Water level" is the depth to water below
ground, in metres.
  - Central Ground Water Board, manual quarterly, every state (2021 onwards)
  - State ground water departments, manual monthly: Tamil Nadu (also telemetry), Karnataka, Kerala,
    Andhra Pradesh, Telangana, Maharashtra, Madhya Pradesh, Rajasthan, West Bengal
Licences differ by dataset (Open / Non-Commercial): see each dataset's page on NWDP.

Usage:
  python tools/build_groundwater.py            # download into ./gwraw (skips files already there), then build
  python tools/build_groundwater.py --raw DIR  # use / download CSVs in DIR

Output: data/gw/index.json  {"v": 2, "built", "last", "cells": {"11_78": stations, ...}}
        data/gw/<lat>_<lon>.json, one per square, each in the format below (depths in decimetres):
  {
    "v": 2, "m0": "YYYY-MM" (month index 0), "last": "YYYY-MM",
    "types": [...], "rocks": [...], "districts": [...],
    "s": [[code, name, village, districtIdx, lat, lon, typeIdx, wellDepthDm|null, aquifer('U'|'C'|'S'|''),
           rockIdx, source('m' monthly | 't' telemetry | 'q' quarterly), offset, [levelDm|null, ...]], ...]
  }
  levels[i] is the median reading of month (m0 + offset + i); null = no reading that month.
"""
import argparse, csv, datetime as dt, json, math, os, re, statistics, sys, urllib.parse, urllib.request
from collections import defaultdict

csv.field_size_limit(1 << 24)
NWDP = 'https://nwdp.nwic.gov.in'
# State monthly sets: resource id -> source code
STATE = {
    'f3105f1c-6770-4846-9a86-98da1c1a29d0': 'm',  # Tamil Nadu manual monthly
    'bee526f1-e65d-4af4-8a02-a5ea198ab412': 't',  # Tamil Nadu telemetry monthly
    'ac075bf0-3894-4387-89c7-ae242f2cb060': 'm',  # Karnataka 2021-2025
    '4e393536-9a75-4ae8-a246-64a2530e16a9': 'm',  # Karnataka 2026-2030 (same wells as 2021-2025)
    '085ff394-b78d-4502-895e-9c0c5e0b0842': 'm',  # Kerala
    '7df4b96d-3af5-4b16-b714-74ff6426ff5f': 'm',  # Andhra Pradesh
    'b5706a43-1319-44b4-9739-afd9115e1312': 'm',  # Telangana
    'bb185a88-c7c3-483f-b06e-784ce5322ff8': 'm',  # Maharashtra
    '189b09f1-b9c5-408a-a447-a3b6a90592d0': 'm',  # Madhya Pradesh
    '95139a81-1835-4c43-82b1-d36e9d16b0e4': 'm',  # Rajasthan
    'c0ab7ed7-dbe2-48dd-997a-3bcc3d597a63': 'm',  # West Bengal
}
SAME = {'4e393536-9a75-4ae8-a246-64a2530e16a9': 'ac075bf0-3894-4387-89c7-ae242f2cb060'}  # files that continue another
CGWB_PACKAGE = 'gwl-manual-quarterly-central-ground-water-board-department'
START_YEAR = 2020          # ~6 years of history: enough summers for the trend, small files
ACTIVE_MONTHS = {'m': 60, 't': 30, 'q': 72}  # drop stations with no recent reading (CGWB publishes ~2 years late)
MIN_READINGS = {'m': 6, 't': 12, 'q': 6}  # some state sets are read only before and after the monsoon
INDIA = (6.0, 68.0, 37.5, 97.5)  # lat/lon sanity box


def resources():
    """[(source, resource id)]: the state sets, and the CGWB quarterly sets from 2021 on."""
    p = json.load(urllib.request.urlopen(f'{NWDP}/api/3/action/package_show?id={CGWB_PACKAGE}', timeout=120))['result']
    cgwb = [r['id'] for r in p['resources'] if re.search(r'20(2[1-9]|3\d)', r.get('name', '')) and '1991' not in r.get('name', '')]
    return list(STATE.items()) + [(rid, 'q') for rid in cgwb]


def download(raw):
    os.makedirs(raw, exist_ok=True)
    jobs = [(rid, src) for rid, src in resources()]
    for rid, src in jobs:
        path = os.path.join(raw, f'{src}_{rid}.csv')
        if os.path.exists(path) and os.path.getsize(path) > 200:
            continue
        print('downloading', rid, '…', file=sys.stderr)
        with urllib.request.urlopen(f'{NWDP}/datastore/dump/{rid}?format=csv', timeout=1800) as r, open(path + '.part', 'wb') as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.replace(path + '.part', path)
    return jobs


def month_of(s):
    m = re.match(r'\s*(\d{1,2})[-/](\d{1,2})[-/](\d{4})', s or '')
    if m:
        y, mo = int(m.group(3)), int(m.group(2))
    else:
        m = re.match(r'\s*(\d{4})-(\d{2})-(\d{2})', s or '')
        if not m:
            return None
        y, mo = int(m.group(1)), int(m.group(2))
    return y * 12 + mo - 1 if 1 <= mo <= 12 else None


def num(s):
    try:
        v = float(s)
    except (TypeError, ValueError):
        return None
    return v if math.isfinite(v) else None


def aquifer_code(s):
    s = (s or '').lower()
    if 'semi' in s: return 'S'
    if 'unconfined' in s: return 'U'
    if 'confined' in s: return 'C'
    return ''


def clean(s):
    s = re.sub(r'\s+', ' ', (s or '')).strip()
    return '' if s in ('-', 'NA', 'N/A', 'None', 'null', '0') else s


def well_type(s):
    s = (s or '').lower()
    if 'dug' in s: return 'Dug Well'
    if 'piezo' in s or 'peizo' in s or s == 'pz': return 'Piezometer'
    if 'tube' in s: return 'Tube Well'
    if 'bore' in s: return 'Bore Well'
    if 'hand' in s: return 'Handpump'
    return ''


# Columns differ between datasets: each field is found by the first header that matches
COLS = {
    'code': [r'^station code$', r'^well (no|id)$'],
    'name': [r'^station name$', r'^site name', r'^station$', r'^well location$', r'^village'],
    'village': [r'^village', r'^gp name$', r'^hamlet$'],
    'district': [r'^district( name)?( \(as per lgd\))?$'],
    'lat': [r'^latitude'],
    'lon': [r'^lo[ng]?[gn]?itude'],
    'type': [r'well type', r'type of well'],
    'depth': [r'^well depth', r'^depth of well', r'^depth_bgl'],
    'aq': [r'^aquifer (type|tapped)'],
    'rock': [r'^major aquifer$', r'^hyd_formation$'],
    'date': [r'^data acquisition time$', r'^monitoring date$', r'^date of monitoring$', r'^date$'],
    'level': [r'^ground ?water level', r'^water level', r'^groundwater level'],
}


def columns(header):
    norm = [re.sub(r'\s+', ' ', h).strip().lower() for h in header]
    out = {}
    for field, pats in COLS.items():
        for p in pats:
            hit = next((i for i, h in enumerate(norm) if re.search(p, h)), None)
            if hit is not None:
                out[field] = hit
                break
    return out


def build(raw, jobs, outdir):
    readings = defaultdict(lambda: defaultdict(list))  # key -> month -> [values]
    meta = {}
    m_start = START_YEAR * 12
    for rid, src in jobs:
        path = os.path.join(raw, f'{src}_{rid}.csv')
        n0 = len(readings)
        with open(path, newline='', encoding='utf-8-sig', errors='replace') as f:
            rows = csv.reader(f)
            c = columns(next(rows))
            missing = {'lat', 'lon', 'date', 'level'} - set(c)
            if missing:
                print('skipping', rid, 'no', missing, file=sys.stderr)
                continue
            g = lambda row, k: row[c[k]] if k in c and c[k] < len(row) else ''
            for row in rows:
                m = month_of(g(row, 'date'))
                v, lat, lon = num(g(row, 'level')), num(g(row, 'lat')), num(g(row, 'lon'))
                if m is None or v is None or lat is None or lon is None:
                    continue
                if not (INDIA[0] <= lat <= INDIA[2] and INDIA[1] <= lon <= INDIA[3]) or v < -3 or v > 250:
                    continue
                code = clean(g(row, 'code')) or f'{lat:.4f},{lon:.4f}'
                key = (src, SAME.get(rid, rid)[:4] if src != 'q' else 'cgwb', code)
                if m >= m_start:
                    readings[key][m].append(max(0.0, v))  # negative = water above ground (flowing well)
                prev = meta.get(key)
                if prev is None or m >= prev['_m']:
                    meta[key] = {'_m': m, 'name': clean(g(row, 'name')), 'village': clean(g(row, 'village')),
                                 'district': clean(g(row, 'district')).title(), 'lat': lat, 'lon': lon,
                                 'type': well_type(g(row, 'type')), 'depth': num(g(row, 'depth')),
                                 'aq': aquifer_code(g(row, 'aq')), 'rock': clean(g(row, 'rock'))}
        print(f'{rid[:8]} {src}: {len(readings) - n0} wells', file=sys.stderr)

    last = max((max(ms) for ms in readings.values() if ms), default=m_start)
    cells = defaultdict(list)
    for key, ms in readings.items():
        src = key[0]
        if not ms or max(ms) < last - ACTIVE_MONTHS[src] or len(ms) < MIN_READINGS[src]:
            continue
        md = meta[key]
        cells[(math.floor(md['lat']), math.floor(md['lon']))].append((key, ms, md))

    fmt = lambda m: f'{m // 12:04d}-{m % 12 + 1:02d}'
    os.makedirs(outdir, exist_ok=True)
    for name in os.listdir(outdir):
        if name.endswith('.json'):
            os.remove(os.path.join(outdir, name))
    index, by_src, total = {}, defaultdict(int), 0
    for (cy, cx), items in sorted(cells.items()):
        types, rocks, districts, stations = [], [], [], []
        def idx(lst, v):
            if v not in lst: lst.append(v)
            return lst.index(v)
        for key, ms, md in items:
            first, end = min(ms), max(ms)
            series = [round(statistics.median(ms[m]) * 10) if m in ms else None for m in range(first, end + 1)]
            depth = md['depth']
            stations.append([
                key[2], md['name'], md['village'], idx(districts, md['district']), round(md['lat'], 5), round(md['lon'], 5),
                idx(types, md['type']), round(depth * 10) if depth and 0 < depth < 1000 else None, md['aq'],
                idx(rocks, md['rock']), key[0], first - m_start, series,
            ])
            by_src[key[0]] += 1
        stations.sort(key=lambda s: (s[4], s[5]))
        data = {'v': 2, 'm0': fmt(m_start), 'last': fmt(last), 'types': types, 'rocks': rocks, 'districts': districts, 's': stations}
        with open(os.path.join(outdir, f'{cy}_{cx}.json'), 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
        index[f'{cy}_{cx}'] = len(stations)
        total += len(stations)
    with open(os.path.join(outdir, 'index.json'), 'w', encoding='utf-8') as f:
        json.dump({'v': 2, 'built': dt.date.today().isoformat(), 'last': fmt(last), 'cells': index}, f, separators=(',', ':'))
    size = sum(os.path.getsize(os.path.join(outdir, n)) for n in os.listdir(outdir))
    print(f'{total} wells ({dict(by_src)}) in {len(index)} squares, data to {fmt(last)}, {size / 1e6:.1f} MB -> {outdir}', file=sys.stderr)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--raw', default='gwraw', help='folder for the downloaded CSVs')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'gw'))
    a = ap.parse_args()
    jobs = download(a.raw)
    build(a.raw, jobs, os.path.normpath(a.out))
