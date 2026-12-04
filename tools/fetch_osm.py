"""Downloads OSM roads and tram tracks for every city that has no route shapes in its GTFS.

Usage:
    python3 tools/fetch_osm.py <feeds_dir> <project_dir> [city ...]

Reads city bounds from <project_dir>/assets/data/<city>.js and stores
<feeds_dir>/osm/<city>.json (Overpass JSON). Data © OpenStreetMap contributors, ODbL.
"""
import json
import os
import sys
import time
import urllib.parse
import urllib.request

FEEDS, PROJECT = sys.argv[1], sys.argv[2]
ONLY = [a for a in sys.argv[3:] if not a.startswith('--')]
CITIES = ['brno', 'ostrava', 'plzen', 'ceske-budejovice', 'hradec-kralove', 'usti-nad-labem', 'pardubice',
          'karlovy-vary', 'jihlava', 'most', 'opava', 'mlada-boleslav']
ENDPOINTS = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter',
             'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']
MAIN_ROADS = ('motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|'
              'unclassified|busway|bus_guideway')


def network_bbox(city):
    """Bounding box of all stops of the city (+ margin)."""
    s = open(f'{PROJECT}/assets/data/{city}.js', encoding='utf-8').read()
    d = json.loads(s[s.index('=') + 1:].strip().rstrip(';'))
    xs = [p[1] / 1e5 for p in d['plats']]
    ys = [p[2] / 1e5 for p in d['plats']]
    m = 0.012
    return min(ys) - m, min(xs) - m, max(ys) + m, max(xs) + m


def fetch(query):
    data = urllib.parse.urlencode({'data': query}).encode()
    for attempt in range(8):
        url = ENDPOINTS[attempt % len(ENDPOINTS)]
        try:
            req = urllib.request.Request(url, data=data, headers={'User-Agent': 'spoj-mhd-builder/1.0'})
            with urllib.request.urlopen(req, timeout=240) as r:
                body = r.read()
            j = json.loads(body)
            if 'remark' in j and not j.get('elements'):
                raise RuntimeError(j['remark'])
            return j
        except Exception as e:  # noqa: BLE001 – retry on any network/server error
            wait = 10 * (attempt + 1)
            print(f'  {url}: {e!s:.120} – retry in {wait}s', file=sys.stderr)
            time.sleep(wait)
    raise SystemExit('Overpass unavailable')


def main():
    os.makedirs(f'{FEEDS}/osm', exist_ok=True)
    for city in ONLY or CITIES:
        out = f'{FEEDS}/osm/{city}.json'
        if os.path.exists(out) and os.path.getsize(out) > 1000 and '--force' not in sys.argv:
            print(city, 'cached', file=sys.stderr)
            continue
        s, w, n, e = network_bbox(city)
        bb = f'{s:.5f},{w:.5f},{n:.5f},{e:.5f}'
        # cesty linek MHD z OSM (route relace) + hlavní silnice + tramvajové koleje – malý a přesný výběr
        q = f'''[out:json][timeout:300];
rel["route"~"^(bus|trolleybus|tram)$"]({bb})->.r;
.r out body;
(
  way(r.r);
  way["highway"~"^({MAIN_ROADS})$"]({bb});
  way["railway"~"^(tram|light_rail)$"]({bb});
);
out body geom qt;'''
        t0 = time.time()
        j = fetch(q)
        with open(out, 'w', encoding='utf-8') as f:
            json.dump(j, f, separators=(',', ':'))
        print(f'{city}: {len(j["elements"])} elements, {os.path.getsize(out) / 1e6:.1f} MB, {time.time() - t0:.0f}s', file=sys.stderr)
        time.sleep(3)


main()
