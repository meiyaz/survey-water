#!/usr/bin/env python3
"""Build data/bh/: government test borewells (where they struck water, how much, how salty) and groundwater
quality stations across India, cut into 1-degree squares like data/gw/.

Sources:
  - CGWB exploratory wells ("Aquifer Litholog"), India-WRIS:
    https://arc.indiawris.gov.in/server/rest/services/SubInfoSysLCC/AquiferLitholog/MapServer
    layer 1 = well, table 3 = zones where water was struck, table 4 = zones tapped (cased and slotted)
  - Groundwater quality, National Water Data Portal (https://nwdp.nwic.gov.in): CGWB chemical parameters for
    every state, and the state sets of Tamil Nadu, Kerala, West Bengal and Chhattisgarh.

Usage:
  python tools/build_logs.py            # download into ./bhraw (skips files already there), then build
  python tools/build_logs.py --raw DIR

Output: data/bh/index.json  {"v": 1, "built", "cells": {"11_78": [bores, quality stations], ...}}
        data/bh/<lat>_<lon>.json  {"v": 1,
          "b": [[lat, lon, place, yearDrilled, drilledM, hardRockM, rock, yieldLps, ec, chloride, fluoride,
                 [water depths m], kind ('e' struck | 't' tapped)], ...],
          "q": [[lat, lon, ec, chloride, fluoride, nitrateNO3, year, samples], ...]}
  ec in µS/cm, the others in mg/L; null where not measured.
"""
import argparse, csv, datetime as dt, io, json, math, os, re, statistics, sys, time, urllib.parse, urllib.request
from collections import defaultdict

csv.field_size_limit(1 << 24)
NWDP = 'https://nwdp.nwic.gov.in'
WRIS = 'https://arc.indiawris.gov.in/server/rest/services/SubInfoSysLCC/AquiferLitholog/MapServer'
CGWB_WQ = 'ground-water-quality-manual-chemical-parameters-cgwb-f-gfg'
STATE_WQ = ['graund-water-qualiy-manual-half-yearly-tamil-nadu', 'ground-water-quality-manual-kerala-2000-2024',
            'ground-water-quality-manual-west-bengal', 'ground-water-quality-chhattisgarh-manual-monthly']
INDIA = (6.0, 68.0, 37.5, 97.5)
WQ_FROM = 2012        # quality samples older than this are left out
HARD = re.compile(r'granit|gneiss|basalt|trap|charnock|schist|khondal|quartzit|phyllit|crystal|dolerit|migmat|amphibol', re.I)


def get(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'landwell-builder'}), timeout=300) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - retry on any network trouble
            print('  retry', i + 1, e, file=sys.stderr)
            time.sleep(3 + 6 * i)
    raise SystemExit('failed: ' + url)


def wris_layer(raw, layer, name, geom=False):
    path = os.path.join(raw, f'wris_{name}.json')
    if os.path.exists(path):
        return json.load(open(path, encoding='utf-8'))
    rows, off = [], 0
    while True:
        q = {'where': '1=1', 'outFields': '*', 'f': 'json', 'resultOffset': off, 'resultRecordCount': 2000, 'orderByFields': 'objectid'}
        if geom:
            q.update(outSR=4326, returnGeometry='true')
        fs = json.loads(get(f'{WRIS}/{layer}/query?' + urllib.parse.urlencode(q))).get('features', [])
        rows += [dict(f['attributes'], **({'_x': f['geometry']['x'], '_y': f['geometry']['y']} if geom and f.get('geometry') else {})) for f in fs]
        print(f'  {name}: {len(rows)}', file=sys.stderr)
        if len(fs) < 2000:
            break
        off += len(fs)
    json.dump(rows, open(path, 'w', encoding='utf-8'))
    return rows


def wq_files(raw):
    out = []
    for pkg in [CGWB_WQ] + STATE_WQ:
        p = json.loads(get(f'{NWDP}/api/3/action/package_show?id={pkg}'))['result']
        for r in p['resources']:
            if not r.get('datastore_active'):
                continue
            path = os.path.join(raw, f'wq_{r["id"]}.csv')
            if not (os.path.exists(path) and os.path.getsize(path) > 100):
                print('  downloading', r['name'][:70], file=sys.stderr)
                data = get(f'{NWDP}/datastore/dump/{r["id"]}?format=csv')
                open(path, 'wb').write(data)
            out.append(path)
    return out


def num(v):
    try:
        x = float(str(v).strip())
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def year_of(s):
    m = re.search(r'(19|20)\d\d', s or '')
    return int(m.group(0)) if m else None


def in_india(lat, lon):
    return lat is not None and lon is not None and INDIA[0] <= lat <= INDIA[2] and INDIA[1] <= lon <= INDIA[3]


def clean(s):
    s = re.sub(r'\s+', ' ', str(s or '')).strip()
    return '' if s.lower() in ('na', 'n/a', '-', 'none', 'null', 'nil') else s


def bores(raw):
    wells = wris_layer(raw, 1, 'wells', geom=True)
    zones, tapped = defaultdict(list), defaultdict(list)
    for z in wris_layer(raw, 3, 'zones'):
        if num(z.get('start_zone')) is not None:
            zones[z['llcode']].append(num(z['start_zone']))
    for z in wris_layer(raw, 4, 'tapped'):
        a, b = num(z.get('start_zone')), num(z.get('end_zone'))
        if a is not None:
            tapped[z['llcode']].append((a, b if b is not None else a))
    out, seen = [], set()
    for w in wells:
        lat, lon = num(w.get('_y')), num(w.get('_x'))
        if not in_india(lat, lon):
            continue
        drill, rock = num(w.get('depth_drill')), clean(w.get('maj_lithology'))
        z, kind = sorted(set(round(d, 1) for d in zones.get(w['llcode'], []) if d > 0)), 'e'
        if not z and HARD.search(rock):
            # In hard rock the slotted/open zones are the water-bearing cracks; a very long open run says
            # nothing about where in it the water came in, so only its top is kept.
            z, kind = sorted(set(round(a, 1) for a, b in tapped.get(w['llcode'], []) if a > 0)), 't'
        if drill:
            z = [d for d in z if d <= drill + 1]
        key = (round(lat, 4), round(lon, 4), drill)
        if key in seen:
            continue
        seen.add(key)
        hr = num(w.get('depth_bedrock'))
        lps = num(w.get('discharge'))
        ec = num(w.get('elect_cond'))
        out.append([round(lat, 5), round(lon, 5), clean(w.get('location')).title()[:40], year_of(str(w.get('year_drill') or '')),
                    round(drill, 1) if drill else None, round(hr, 1) if hr is not None and 0 <= hr < 400 else None, rock[:40],
                    round(lps, 3) if lps is not None and 0 <= lps < 200 else None,
                    round(ec) if ec and 20 <= ec <= 60000 else None, num(w.get('chloride')), num(w.get('fluoride')),
                    z, kind if z else ''])
    return out


# Quality columns: the first header that matches each pattern
QCOLS = {
    'code': [r'^station code$', r'^station$', r'^station name$', r'^well no', r'^site'],
    'lat': [r'^latitude'], 'lon': [r'^lo[ng]+itude'],
    'date': [r'date|time'],
    'ec': [r'^electric(al)? conductivity', r'^ec\b', r'conductivity'],
    'cl': [r'^chloride'],
    'f': [r'^fluoride'],
    'no3': [r'^nitrate \(no3\)$', r'^nitrate( as no3)?( \(mg/l\))?$', r'^no3$'],
    'no3n': [r'nitrate.?n', r'no3-n'],
}


def quality(files):
    st = defaultdict(list)  # station -> [(year, ec, cl, f, no3)]
    pos = {}
    for path in files:
        with open(path, encoding='utf-8-sig', errors='replace', newline='') as fh:
            rd = csv.reader(fh)
            head = [re.sub(r'\s+', ' ', h).strip().lower() for h in next(rd, [])]
            col = {}
            for k, pats in QCOLS.items():
                for p in pats:
                    i = next((i for i, h in enumerate(head) if re.search(p, h)), None)
                    if i is not None:
                        col[k] = i
                        break
            if 'lat' not in col or 'ec' not in col:
                print('  skip (no columns)', os.path.basename(path), file=sys.stderr)
                continue
            for row in rd:
                g = lambda k: row[col[k]] if k in col and col[k] < len(row) else None
                lat, lon, y = num(g('lat')), num(g('lon')), year_of(g('date'))
                if not in_india(lat, lon) or not y or y < WQ_FROM:
                    continue
                ec = num(g('ec'))
                if ec is None or not 20 <= ec <= 60000:
                    continue
                no3 = num(g('no3'))
                if no3 is None and num(g('no3n')) is not None:
                    no3 = num(g('no3n')) * 4.427
                key = (os.path.basename(path)[:8], clean(g('code')) or f'{lat:.4f},{lon:.4f}')
                pos[key] = (lat, lon)
                st[key].append((y, ec, num(g('cl')), num(g('f')), no3))
    out = []
    for key, ss in st.items():
        ss.sort(key=lambda s: s[0])
        last = ss[-4:]  # the latest few samples
        med = lambda i: (lambda v: round(statistics.median(v), 2) if v else None)([s[i] for s in last if s[i] is not None and s[i] >= 0])
        lat, lon = pos[key]
        out.append([round(lat, 5), round(lon, 5), round(med(1)), med(2), med(3), med(4), last[-1][0], len(ss)])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--raw', default='bhraw')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'data', 'bh'))
    a = ap.parse_args()
    os.makedirs(a.raw, exist_ok=True)
    print('test borewells…', file=sys.stderr)
    b = bores(a.raw)
    print('quality…', file=sys.stderr)
    q = quality(wq_files(a.raw))
    cells = defaultdict(lambda: {'b': [], 'q': []})
    for r in b:
        cells[f'{math.floor(r[0])}_{math.floor(r[1])}']['b'].append(r)
    for r in q:
        cells[f'{math.floor(r[0])}_{math.floor(r[1])}']['q'].append(r)
    os.makedirs(a.out, exist_ok=True)
    for name in os.listdir(a.out):
        if name.endswith('.json'):
            os.remove(os.path.join(a.out, name))
    for k, c in cells.items():
        json.dump({'v': 1, **c}, open(os.path.join(a.out, f'{k}.json'), 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
    idx = {'v': 1, 'built': dt.date.today().isoformat(), 'cells': {k: [len(c['b']), len(c['q'])] for k, c in sorted(cells.items())}}
    json.dump(idx, open(os.path.join(a.out, 'index.json'), 'w', encoding='utf-8'), separators=(',', ':'))
    print(f'{len(b)} bores ({sum(1 for r in b if r[11])} with water depths), {len(q)} quality stations, {len(cells)} squares', file=sys.stderr)


if __name__ == '__main__':
    main()
