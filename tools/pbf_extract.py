"""Extracts roads, tram tracks and PT route relations for cities from regional OSM .pbf files.

Pure Python (no osmium needed). Writes the same JSON shape as an Overpass `out body geom` answer,
so tools/build_cities.py can use it directly.

Usage:
    python3 tools/pbf_extract.py <region.osm.pbf> <feeds_dir> <project_dir> <city> [<city> ...]

Regional extracts: https://download.openstreetmap.fr/extracts/europe/czech_republic/
Data © OpenStreetMap contributors, ODbL.
"""
import json
import struct
import sys
import time
import zlib

PBF, FEEDS, PROJECT = sys.argv[1], sys.argv[2], sys.argv[3]
CITIES = sys.argv[4:]
HIGHWAYS = {
    'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
    'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street', 'service', 'road', 'busway',
    'bus_guideway', 'pedestrian',
}
KEEP_TAGS = {'highway', 'railway', 'oneway', 'junction', 'access', 'bus', 'psv', 'trolley_bus', 'service',
             'oneway:bus', 'oneway:psv', 'busway', 'usage', 'railway:preserved', 'route', 'name'}
t0 = time.time()


def log(*a):
    print(f'[{time.time() - t0:6.1f}s]', *a, file=sys.stderr)


# --- minimální čtení protobufu ---

def varint(buf, i):
    shift = result = 0
    while True:
        b = buf[i]
        i += 1
        result |= (b & 0x7F) << shift
        if b < 0x80:
            return result, i
        shift += 7


def fields(buf):
    i, n = 0, len(buf)
    while i < n:
        key, i = varint(buf, i)
        fno, wt = key >> 3, key & 7
        if wt == 0:
            v, i = varint(buf, i)
        elif wt == 2:
            ln, i = varint(buf, i)
            v = buf[i:i + ln]
            i += ln
        elif wt == 1:
            v = buf[i:i + 8]
            i += 8
        elif wt == 5:
            v = buf[i:i + 4]
            i += 4
        else:
            raise ValueError(f'wire type {wt}')
        yield fno, v


def packed(buf):
    out, i, n = [], 0, len(buf)
    while i < n:
        shift = result = 0
        while True:
            b = buf[i]
            i += 1
            result |= (b & 0x7F) << shift
            if b < 0x80:
                break
            shift += 7
        out.append(result)
    return out


def zz(v):
    return (v >> 1) ^ -(v & 1)


def delta_zz(buf):
    acc, out = 0, []
    for v in packed(buf):
        acc += (v >> 1) ^ -(v & 1)
        out.append(acc)
    return out


def blocks(path):
    with open(path, 'rb') as f:
        while True:
            hdr = f.read(4)
            if len(hdr) < 4:
                return
            hlen = struct.unpack('>I', hdr)[0]
            btype, dsize = None, 0
            for fno, v in fields(f.read(hlen)):
                if fno == 1:
                    btype = bytes(v).decode()
                elif fno == 3:
                    dsize = v
            blob = f.read(dsize)
            if btype != 'OSMData':
                continue
            raw = None
            for fno, v in fields(blob):
                if fno == 1:
                    raw = bytes(v)
                elif fno == 3:
                    raw = zlib.decompress(v)
            if raw is not None:
                yield memoryview(raw)


def parse_block(buf):
    strings, groups, gran, lat_off, lon_off = [], [], 100, 0, 0
    for fno, v in fields(buf):
        if fno == 1:
            strings = [bytes(s).decode('utf-8', 'replace') for f2, s in fields(v) if f2 == 1]
        elif fno == 2:
            groups.append(v)
        elif fno == 17:
            gran = v
        elif fno == 19:
            lat_off = v
        elif fno == 20:
            lon_off = v
    return strings, groups, gran, lat_off, lon_off


def city_bbox(city):
    s = open(f'{PROJECT}/assets/data/{city}.js', encoding='utf-8').read()
    d = json.loads(s[s.index('=') + 1:].strip().rstrip(';'))
    xs = [p[1] / 1e5 for p in d['plats']]
    ys = [p[2] / 1e5 for p in d['plats']]
    m = 0.012
    return min(ys) - m, min(xs) - m, max(ys) + m, max(xs) + m


def main():
    boxes = {c: city_bbox(c) for c in CITIES}
    S = min(b[0] for b in boxes.values())
    W = min(b[1] for b in boxes.values())
    N = max(b[2] for b in boxes.values())
    E = max(b[3] for b in boxes.values())

    # 1. průchod: uzly v okolí měst
    coords = {}
    for buf in blocks(PBF):
        strings, groups, gran, lat_off, lon_off = parse_block(buf)
        for g in groups:
            for fno, v in fields(g):
                if fno != 2:
                    continue
                ids = lats = lons = None
                for f2, v2 in fields(v):
                    if f2 == 1:
                        ids = delta_zz(v2)
                    elif f2 == 8:
                        lats = delta_zz(v2)
                    elif f2 == 9:
                        lons = delta_zz(v2)
                if not ids:
                    continue
                for nid, la, lo in zip(ids, lats, lons):
                    lat = (lat_off + gran * la) * 1e-9
                    lon = (lon_off + gran * lo) * 1e-9
                    if S <= lat <= N and W <= lon <= E:
                        coords[nid] = (lat, lon)
    log('nodes in area', len(coords))

    # 2. průchod: cesty (silnice, koleje) a relace linek MHD
    ways, rels = [], []
    for buf in blocks(PBF):
        strings, groups, *_ = parse_block(buf)
        for g in groups:
            for fno, v in fields(g):
                if fno == 3:
                    wid, keys, vals, refs = 0, [], [], []
                    for f2, v2 in fields(v):
                        if f2 == 1:
                            wid = v2
                        elif f2 == 2:
                            keys = packed(v2)
                        elif f2 == 3:
                            vals = packed(v2)
                        elif f2 == 8:
                            refs = delta_zz(v2)
                    tags = {strings[k]: strings[x] for k, x in zip(keys, vals)}
                    if tags.get('highway') not in HIGHWAYS and tags.get('railway') not in ('tram', 'light_rail'):
                        continue
                    if not any(r in coords for r in refs):
                        continue
                    ways.append((wid, {k: x for k, x in tags.items() if k in KEEP_TAGS}, refs))
                elif fno == 4:
                    rid, keys, vals, mems, types = 0, [], [], [], []
                    for f2, v2 in fields(v):
                        if f2 == 1:
                            rid = v2
                        elif f2 == 2:
                            keys = packed(v2)
                        elif f2 == 3:
                            vals = packed(v2)
                        elif f2 == 9:
                            mems = delta_zz(v2)
                        elif f2 == 10:
                            types = packed(v2)
                    tags = {strings[k]: strings[x] for k, x in zip(keys, vals)}
                    if tags.get('route') in ('bus', 'trolleybus', 'tram'):
                        rels.append((rid, tags.get('route'), [m for m, t in zip(mems, types) if t == 1]))
    log('ways', len(ways), 'route relations', len(rels))

    for city, (s, w, n, e) in boxes.items():
        inside = lambda nid: nid in coords and s <= coords[nid][0] <= n and w <= coords[nid][1] <= e
        els, way_ids = [], set()
        for wid, tags, refs in ways:
            if not any(inside(r) for r in refs):
                continue
            ids = [r for r in refs if r in coords]
            if len(ids) < 2:
                continue
            way_ids.add(wid)
            els.append({'type': 'way', 'id': wid, 'nodes': ids, 'tags': tags,
                        'geometry': [{'lat': coords[r][0], 'lon': coords[r][1]} for r in ids]})
        for rid, route, mems in rels:
            mm = [m for m in mems if m in way_ids]
            if mm:
                els.append({'type': 'relation', 'id': rid, 'tags': {'route': route},
                            'members': [{'type': 'way', 'ref': m} for m in mm]})
        out = f'{FEEDS}/osm/{city}.json'
        with open(out, 'w', encoding='utf-8') as f:
            json.dump({'elements': els}, f, separators=(',', ':'))
        log(city, 'ways', len(way_ids), 'relations', sum(1 for x in els if x['type'] == 'relation'))


main()
