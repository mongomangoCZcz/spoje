"""Builds timetable data for every supported city and the city registry.

Usage:
    python3 tools/build_cities.py <feeds_dir> <project_dir>

<feeds_dir> holds one unpacked GTFS feed per source, each in <feeds_dir>/<feed>/raw:
    pid      https://data.pid.cz/PID_GTFS.zip                                   (Praha)
    brno     https://www.arcgis.com/sharing/rest/content/items/379d2e9a7907460c8ca7fda1f3e84328/data  (IDS JMK)
    plzen    https://jizdnirady.pmdp.cz/jr/gtfs                                 (PMDP)
    olomouc  https://www.dpmo.cz/doc/dpmo-olomouc-cz.zip                        (DPMO)
    liberec  https://www.dpmlj.cz/gtfs.zip                                      (DPMLJ)
    jdf      https://motis.obehy.cz/get-feeds/cz-jdf-filtered-gtfs.zip          (CIS JŘ, ostatní města)

Writes assets/data/<city>.js (window.SURFACE_DATA) and assets/js/cities.js (window.SPOJ_CITIES).

Route geometry: feeds with shapes.txt (PID, DPMO, DPMLJ) use their shapes. For the other cities the
segments between stops are routed over OpenStreetMap (roads for buses/trolleybuses, tracks for trams,
preferring ways that belong to OSM bus/tram route relations). Put the OSM data in <feeds_dir>/osm/<city>.json,
created by tools/pbf_extract.py (regional .pbf, reliable) or tools/fetch_osm.py (Overpass). Without it the
segments fall back to straight lines.

Optional extra arguments: city ids to rebuild (others stay as they are), e.g.
    python3 tools/build_cities.py <feeds_dir> <project_dir> brno ostrava
"""
import collections
import csv
import datetime
import heapq
import json
import math
import os
import re
import sys
import time

FEEDS, PROJECT = sys.argv[1], sys.argv[2]

CITIES = [
    dict(id='praha', name='Praha', feed='pid', source='PID', metro=True),
    dict(id='brno', name='Brno', feed='brno', source='IDS JMK'),
    dict(id='ostrava', name='Ostrava', feed='jdf', source='CIS JŘ', agency='Dopravní podnik Ostrava', towns=['Ostrava']),
    dict(id='plzen', name='Plzeň', feed='plzen', source='PMDP'),
    dict(id='liberec', name='Liberec a Jablonec', feed='liberec', source='DPMLJ'),
    dict(id='olomouc', name='Olomouc', feed='olomouc', source='DPMO'),
    dict(id='ceske-budejovice', name='České Budějovice', feed='jdf', source='CIS JŘ', agency='Dopravní podnik města České Budějovice', towns=['České Budějovice']),
    dict(id='hradec-kralove', name='Hradec Králové', feed='jdf', source='CIS JŘ', agency='Dopravní podnik města Hradce Králové', towns=['Hradec Králové']),
    dict(id='usti-nad-labem', name='Ústí nad Labem', feed='jdf', source='CIS JŘ', agency='Dopravní podnik města Ústí nad Labem', towns=['Ústí nad Labem']),
    dict(id='pardubice', name='Pardubice', feed='jdf', source='CIS JŘ', agency='Dopravní podnik města Pardubic', towns=['Pardubice']),
    dict(id='karlovy-vary', name='Karlovy Vary', feed='jdf', source='CIS JŘ', agency='Dopravní podnik Karlovy Vary', towns=['Karlovy Vary']),
    dict(id='jihlava', name='Jihlava', feed='jdf', source='CIS JŘ', agency='Dopravní podnik města Jihlavy', towns=['Jihlava']),
    dict(id='most', name='Most a Litvínov', feed='jdf', source='CIS JŘ', agency='DOPRAVNÍ PODNIK měst Mostu a Litvínova', towns=['Most', 'Litvínov']),
    dict(id='opava', name='Opava', feed='jdf', source='CIS JŘ', agency='Městský dopravní podnik Opava', towns=['Opava']),
    # V CIS JŘ má MHD Mladá Boleslav licenční čísla (101…); veřejné označení (A, B, 20…) je na začátku dlouhého názvu
    dict(id='mlada-boleslav', name='Mladá Boleslav', feed='jdf', source='CIS JŘ', agency='Dopravní podnik Mladá Boleslav', towns=['Mladá Boleslav'], name_from_long=True),
]

TRAM_TYPES = {0, 900, 901, 902, 903, 904, 905, 906}
TROLLEY_TYPES = {11, 800}
BUS_TYPES = {3, 700, 701, 702, 703, 704, 705, 706, 707, 708, 709, 710, 711, 712, 713, 714, 715, 716}
MODE_CODE = {'tram': 0, 'bus': 3, 'trolley': 11}
HOLIDAYS = {'1-1', '5-1', '5-8', '7-5', '7-6', '9-28', '10-28', '11-17', '12-24', '12-25', '12-26'}
LAT0 = math.radians(50.0)
KX = 6371000 * math.cos(LAT0) * math.pi / 180
KY = 6371000 * math.pi / 180
t_start = time.time()


def log(*a):
    print(f'[{time.time() - t_start:6.1f}s]', *a, file=sys.stderr)


def rd(feed, name):
    path = f'{FEEDS}/{feed}/raw/{name}'
    if not os.path.exists(path):
        return []
    return csv.DictReader(open(path, encoding='utf-8-sig'))


def secs(s):
    if not s:
        return None
    h, m, x = s.strip().split(':')
    return int(h) * 3600 + int(m) * 60 + int(x)


def mode_of(route):
    t = int(route['route_type'])
    if t in TRAM_TYPES:
        return 'tram'
    if t in TROLLEY_TYPES:
        return 'trolley'
    if t in BUS_TYPES:
        return 'bus'
    return None


BRNO_BUS = re.compile(r'^(N?\d{1,2}|E\d{2})$')


def route_city(feed, route, agencies):
    """Which city (id) a route belongs to, or None."""
    mode = mode_of(route)
    if not mode:
        return None
    if feed == 'pid':
        if route.get('is_substitute_transport') == '1' or route['route_type'] == '7':
            return None
        if mode == 'bus' and route.get('is_regional') != '0':
            return None
        return 'praha'
    if feed == 'brno':
        if mode == 'bus' and not BRNO_BUS.match(route['route_short_name'].strip()):
            return None
        return 'brno'
    if feed in ('plzen', 'olomouc', 'liberec'):
        return feed
    if feed == 'jdf':
        if mode == 'bus' and route['route_type'] != '704':  # jen městské (MHD) autobusy, ne regionální
            return None
        name = agencies.get(route.get('agency_id', ''), '').lower()
        for c in CITIES:
            if c['feed'] == 'jdf' and name.startswith(c['agency'].lower()):
                return c['id']
    return None


# --- názvy zastávek (CIS JŘ: "Obec,Část obce,Místo") ---

def clean_name(raw, towns):
    raw = raw.replace('[?]', '').strip()
    parts = [p.strip() for p in raw.split(',')]
    if not towns or len(parts) == 1:
        name = raw.strip()
    else:
        town, rest = parts[0], [p for p in parts[1:] if p]
        if town in towns:
            name = rest[-1] if rest else town
        else:
            name = f'{town}, {rest[-1]}' if rest else town
    if any(ch.isalpha() for ch in name) and name == name.upper():
        # "HLAVNÍ NÁDRAŽÍ" → "Hlavní Nádraží", zkratky bez samohlásek ("HD", "CTP") nechat
        name = ' '.join(w if len(w) > 1 and not any(v in w.lower() for v in VOWELS) else w[:1] + w[1:].lower() for w in name.split(' '))
    elif towns:
        def fix(w):
            letters = ''.join(ch for ch in w if ch.isalpha())
            has_vowel = any(v in w.lower() for v in VOWELS)
            if len(letters) > 1 and w[0].isupper() and not has_vowel:
                return w.upper()                      # "Ctp" → "CTP"
            if len(letters) >= 3 and letters == letters.upper() and has_vowel:
                return w[:1] + w[1:].lower()          # "KUKLENY" → "Kukleny"
            return w
        name = ' '.join(fix(w) for w in name.split(' '))
    if towns:
        for pat, full in ABBREV:
            name = re.sub(pat, lambda m: full[:1].upper() + full[1:] if m.group(0)[:1].isupper() else full, name, flags=re.I)
        name = re.sub(r'\s+', ' ', name).strip()
    return name[:1].upper() + name[1:]


VOWELS = 'aeiouyáéěíóúůý'
# běžné zkratky v názvech zastávek CIS JŘ
ABBREV = [
    (r'\baut\.\s?st\.?', 'autobusové stanoviště'),
    (r'\bhl\.\s?nádr\.?', 'hlavní nádraží'),
    (r'\bžel\.\s?st\.?', 'železniční stanice'),
    (r'\bnám\.\s?', 'náměstí '),
]


def district_of(raw, towns):
    parts = [p.strip() for p in raw.split(',') if p.strip()]
    if towns and len(parts) >= 3 and parts[0] in towns:
        return parts[1]
    return parts[0] if parts else ''


# --- kalendář ---

def pick_dates(feed):
    cal = list(rd(feed, 'calendar.txt'))
    cds = list(rd(feed, 'calendar_dates.txt'))
    starts = [c['start_date'] for c in cal] + [c['date'] for c in cds]
    ends = [c['end_date'] for c in cal] + [c['date'] for c in cds]
    lo = max(datetime.date.today(), datetime.datetime.strptime(min(starts), '%Y%m%d').date())
    hi = datetime.datetime.strptime(max(ends), '%Y%m%d').date()
    out, d = {}, lo
    while d <= hi and len(out) < 3:
        key = {1: 'wd', 2: 'wd', 3: 'wd', 5: 'sa', 6: 'su'}.get(d.weekday())
        if key and key not in out and f'{d.month}-{d.day}' not in HOLIDAYS:
            out[key] = d.strftime('%Y%m%d')
        d += datetime.timedelta(days=1)
    return out, cal, cds


def active_services(cal, cds, date):
    d = datetime.datetime.strptime(date, '%Y%m%d').date()
    wd = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'][d.weekday()]
    s = {c['service_id'] for c in cal if c['start_date'] <= date <= c['end_date'] and c[wd] == '1'}
    for c in cds:
        if c['date'] == date:
            if c['exception_type'] == '1':
                s.add(c['service_id'])
            elif c['exception_type'] == '2':
                s.discard(c['service_id'])
    return s


# --- geometrie ---

def xy(lon, lat):
    return lon * KX, lat * KY


def dp(pts, eps):
    if len(pts) < 3:
        return pts
    (ax, ay), (bx, by) = xy(*pts[0]), xy(*pts[-1])
    dx, dy = bx - ax, by - ay
    L = math.hypot(dx, dy) or 1e-9
    idx, dmax = 0, 0.0
    for i in range(1, len(pts) - 1):
        px, py = xy(*pts[i])
        d = abs(dy * px - dx * py + bx * ay - by * ax) / L
        if d > dmax:
            idx, dmax = i, d
    if dmax > eps:
        return dp(pts[:idx + 1], eps)[:-1] + dp(pts[idx:], eps)
    return [pts[0], pts[-1]]


class Shape:
    def __init__(self, pts):
        self.pts = pts  # [(lon, lat)]
        self.cum = [0.0]
        for i in range(1, len(pts)):
            (ax, ay), (bx, by) = xy(*pts[i - 1]), xy(*pts[i])
            self.cum.append(self.cum[-1] + math.hypot(bx - ax, by - ay))

    def project_seq(self, coords):
        """Monotonic projection of stops onto the shape → distances (m)."""
        out, start = [], 0
        for lon, lat in coords:
            px, py = xy(lon, lat)
            cands = []
            for i in range(start, len(self.pts) - 1):
                (ax, ay), (bx, by) = xy(*self.pts[i]), xy(*self.pts[i + 1])
                dx, dy = bx - ax, by - ay
                L2 = dx * dx + dy * dy
                t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
                d = math.hypot(ax + t * dx - px, ay + t * dy - py)
                cands.append((d, i, t))
            if not cands:
                out.append(self.cum[-1])
                continue
            best = min(c[0] for c in cands)
            d, i, t = next(c for c in cands if c[0] <= best + 15)
            out.append(self.cum[i] + t * (self.cum[i + 1] - self.cum[i]))
            start = i
        return out

    def slice(self, d0, d1):
        def at(d):
            for i in range(len(self.cum) - 1):
                if self.cum[i] <= d <= self.cum[i + 1]:
                    seg = self.cum[i + 1] - self.cum[i]
                    f = 0 if seg == 0 else (d - self.cum[i]) / seg
                    (ax, ay), (bx, by) = self.pts[i], self.pts[i + 1]
                    return (ax + (bx - ax) * f, ay + (by - ay) * f)
            return self.pts[0] if d < 0 else self.pts[-1]
        out = [at(d0)]
        out += [p for p, c in zip(self.pts, self.cum) if d0 < c < d1]
        out.append(at(d1))
        return out


# --- trasování po síti OpenStreetMap (pro feedy bez shapes.txt) ---

ROAD_COST = {
    'motorway': 1.0, 'motorway_link': 1.0, 'trunk': 1.0, 'trunk_link': 1.0, 'primary': 1.0, 'primary_link': 1.0,
    'secondary': 1.0, 'secondary_link': 1.0, 'tertiary': 1.05, 'tertiary_link': 1.05, 'unclassified': 1.15,
    'residential': 1.3, 'living_street': 2.0, 'service': 1.6, 'road': 1.5, 'busway': 0.9, 'bus_guideway': 0.9,
    'pedestrian': 1.3,
}
YES = {'yes', 'designated', 'permissive', '1', 'true'}


class OsmGraph:
    """Směrovatelný graf (silnice pro autobusy/trolejbusy, nebo tramvajové koleje)."""

    CELL = 120.0

    def __init__(self, ways, kind, preferred=frozenset()):
        self.kind = kind
        self.preferred = preferred   # cesty, které jsou v OSM součástí linek MHD
        self.xy = {}
        self.edges = []   # (u, v, fwd, bwd, factor, length)
        self.adj = collections.defaultdict(list)
        self.adj_any = collections.defaultdict(list)
        self.grid = collections.defaultdict(list)
        for w in ways:
            ids, geom = w.get('nodes') or [], w.get('geometry') or []
            if len(ids) < 2 or len(ids) != len(geom):
                continue
            rule = self._rule(w.get('tags', {}), w.get('id') in self.preferred)
            if not rule:
                continue
            fwd, bwd, factor = rule
            for nid, g in zip(ids, geom):
                if g:
                    self.xy[nid] = xy(g['lon'], g['lat'])
            for a, b in zip(ids, ids[1:]):
                if a not in self.xy or b not in self.xy or a == b:
                    continue
                (ax, ay), (bx, by) = self.xy[a], self.xy[b]
                L = math.hypot(bx - ax, by - ay)
                ei = len(self.edges)
                self.edges.append((a, b, fwd, bwd, factor, L))
                if fwd:
                    self.adj[a].append((b, L * factor, ei))
                if bwd:
                    self.adj[b].append((a, L * factor, ei))
                # záloha bez ohledu na jednosměrky (protisměrné pruhy BUS nebývají v OSM vždy zakreslené)
                self.adj_any[a].append((b, L * factor * (1 if fwd else 1.4), ei))
                self.adj_any[b].append((a, L * factor * (1 if bwd else 1.4), ei))
                for cell in self._cells(ax, ay, bx, by):
                    self.grid[cell].append(ei)
        # souvislé komponenty – zastávky přichytávat jen k síti, ne k odtrženým kouskům cest
        self.comp, sizes = {}, []
        for start in self.adj_any:
            if start in self.comp:
                continue
            cid_, stack, n = len(sizes), [start], 0
            self.comp[start] = cid_
            while stack:
                x = stack.pop()
                n += 1
                for y, _, _ in self.adj_any[x]:
                    if y not in self.comp:
                        self.comp[y] = cid_
                        stack.append(y)
            sizes.append(n)
        self.comp_size = sizes

    def _rule(self, t, pref=False):
        if self.kind == 'tram':
            if t.get('railway') not in ('tram', 'light_rail'):
                return None
            if pref:
                return True, True, 0.85
            if t.get('railway:preserved') == 'yes' or t.get('usage') == 'tourism':
                return None
            yard = t.get('service') in ('yard', 'siding', 'spur')
            return True, True, 1.6 if yard else 1.0
        hw = t.get('highway')
        if not hw or t.get('railway') in ('tram', 'light_rail') and not hw:
            return None
        if hw not in ROAD_COST and not pref:
            return None
        bus_ok = pref or t.get('bus') in YES or t.get('psv') in YES or t.get('trolley_bus') in YES
        if hw == 'pedestrian' and not bus_ok:
            return None
        if hw == 'service' and t.get('service') in ('parking_aisle', 'driveway', 'drive-through', 'emergency_access') and not bus_ok:
            return None
        factor = ROAD_COST.get(hw, 1.2)
        if pref:
            factor = min(factor, 1.0) * 0.8
        elif bus_ok and hw in ('service', 'pedestrian', 'road'):
            factor = 0.95
        elif t.get('access') in ('no', 'private'):
            factor *= 3.0   # např. areál továrny – jen když jinudy cesta nevede
        ow = t.get('oneway', '')
        oneway = ow in ('yes', '1', 'true') or t.get('junction') in ('roundabout', 'circular')
        if t.get('oneway:bus') == 'no' or t.get('oneway:psv') == 'no' or t.get('busway') == 'opposite_lane':
            oneway = False
        if ow == '-1':
            return False, True, factor
        return True, not oneway, factor

    def _cells(self, ax, ay, bx, by):
        c = self.CELL
        for i in range(int(min(ax, bx) // c), int(max(ax, bx) // c) + 1):
            for j in range(int(min(ay, by) // c), int(max(ay, by) // c) + 1):
                yield i, j

    def snap(self, lon, lat, radius):
        return self._snap(lon, lat, radius, 60) or self._snap(lon, lat, radius, 0)

    def _snap(self, lon, lat, radius, min_comp):
        px, py = xy(lon, lat)
        c = self.CELL
        best = None
        r = int(radius // c) + 1
        ci, cj = int(px // c), int(py // c)
        seen = set()
        for i in range(ci - r, ci + r + 1):
            for j in range(cj - r, cj + r + 1):
                for ei in self.grid.get((i, j), ()):
                    if ei in seen:
                        continue
                    seen.add(ei)
                    u, v, _, _, _, L = self.edges[ei]
                    if self.comp_size[self.comp[u]] < min_comp:
                        continue
                    (ax, ay), (bx, by) = self.xy[u], self.xy[v]
                    dx, dy = bx - ax, by - ay
                    L2 = dx * dx + dy * dy
                    t = 0 if L2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / L2))
                    d = math.hypot(ax + t * dx - px, ay + t * dy - py)
                    if d <= radius and (best is None or d < best[2]):
                        best = (ei, t, d)
        return best

    def _pt(self, ei, t):
        u, v = self.edges[ei][0], self.edges[ei][1]
        (ax, ay), (bx, by) = self.xy[u], self.xy[v]
        return ax + (bx - ax) * t, ay + (by - ay) * t

    def route(self, a, b):
        """Trasa mezi dvěma zastávkami (lon, lat) → [(lon, lat)], nebo None."""
        res = self._route(a, b, True)
        if res is None and self.why == 'noroute':
            res = self._route(a, b, False)
        return res

    def _route(self, a, b, directed):
        radius = 45 if self.kind == 'tram' else 70
        sa = self.snap(*a, radius) or self.snap(*a, radius * 2.2)
        sb = self.snap(*b, radius) or self.snap(*b, radius * 2.2)
        if not sa or not sb:
            self.why = 'snap'
            return None
        (ea, ta, _), (eb, tb, _) = sa, sb
        A, B = self._pt(ea, ta), self._pt(eb, tb)
        direct = math.hypot(B[0] - A[0], B[1] - A[1])
        ua, va, fa, ba, xa, La = self.edges[ea]
        ub, vb, fb, bb, xb, Lb = self.edges[eb]
        if not directed:
            fa = ba = fb = bb = True
        adj = self.adj if directed else self.adj_any
        if ea == eb and ((tb >= ta and fa) or (tb <= ta and ba)):
            path_xy = [A, B]
        else:
            # A*: start z promítnutého bodu na hraně ea, cíl na hraně eb
            dist, prev, heap = {}, {}, []
            target = {}
            if fb:
                target[ub] = tb * Lb * xb
            if bb:
                target[vb] = (1 - tb) * Lb * xb
            if not target:
                return None
            bx_, by_ = B
            h = lambda n: math.hypot(self.xy[n][0] - bx_, self.xy[n][1] - by_) * 0.9
            if ba:
                dist[ua] = ta * La * xa
                heapq.heappush(heap, (dist[ua] + h(ua), dist[ua], ua))
                prev[ua] = None
            if fa:
                d0 = (1 - ta) * La * xa
                if d0 < dist.get(va, 1e18):
                    dist[va] = d0
                    prev[va] = None
                    heapq.heappush(heap, (d0 + h(va), d0, va))
            best_total, best_end = 1e18, None
            limit = max(direct * 4 + 800, 1500)
            while heap:
                f, g, n = heapq.heappop(heap)
                if g > dist.get(n, 1e18) or f >= best_total or g > limit * 1.6:
                    continue
                if n in target and g + target[n] < best_total:
                    best_total, best_end = g + target[n], n
                for m, w, _ in adj[n]:
                    ng = g + w
                    if ng < dist.get(m, 1e18):
                        dist[m] = ng
                        prev[m] = n
                        heapq.heappush(heap, (ng + h(m), ng, m))
            if best_end is None:
                self.why = 'noroute'
                return None
            nodes = []
            n = best_end
            while n is not None:
                nodes.append(n)
                n = prev[n]
            nodes.reverse()
            path_xy = [A] + [self.xy[n] for n in nodes] + [B]
        length = sum(math.hypot(q[0] - p[0], q[1] - p[1]) for p, q in zip(path_xy, path_xy[1:]))
        if length > max(direct * 3.0, direct + 1500):
            self.why = f'detour {length:.0f}/{direct:.0f}m'
            return None  # nesmyslná objížďka – raději přímka
        return [(x / KX, y / KY) for x, y in path_xy]


_osm_cache = {}


def load_osm_graphs(cid):
    path = f'{FEEDS}/osm/{cid}.json'
    if not os.path.exists(path):
        return None
    if cid not in _osm_cache:
        els = json.load(open(path, encoding='utf-8'))['elements']
        ways = [e for e in els if e.get('type') == 'way']
        pref = {'road': set(), 'tram': set()}
        for r in els:
            if r.get('type') == 'relation':
                kind = 'tram' if r.get('tags', {}).get('route') == 'tram' else 'road'
                pref[kind].update(m['ref'] for m in r.get('members', []) if m.get('type') == 'way')
        _osm_cache[cid] = {'road': OsmGraph(ways, 'road', frozenset(pref['road'])), 'tram': OsmGraph(ways, 'tram', frozenset(pref['tram']))}
        g = _osm_cache[cid]
        log(f'  {cid}: OSM graph roads {len(g["road"].edges)} edges, tram {len(g["tram"].edges)} edges')
    return _osm_cache[cid]


# --- zpracování jednoho feedu (může obsahovat víc měst) ---

def process_feed(feed, cities):
    log('feed', feed, [c['id'] for c in cities])
    agencies = {a['agency_id']: a['agency_name'] for a in rd(feed, 'agency.txt')}
    routes = {}
    for r in rd(feed, 'routes.txt'):
        cid = route_city(feed, r, agencies)
        if cid and any(c['id'] == cid for c in cities):
            routes[r['route_id']] = (cid, r)
    dates, cal, cds = pick_dates(feed)
    act = {k: active_services(cal, cds, v) for k, v in dates.items()}
    log('  dates', dates, 'routes', len(routes))
    trips = {}
    for t in rd(feed, 'trips.txt'):
        if t['route_id'] not in routes:
            continue
        dts = [k for k in dates if t['service_id'] in act[k]]
        if dts:
            trips[t['trip_id']] = (t, dts)
    st = collections.defaultdict(list)
    for r in rd(feed, 'stop_times.txt'):
        if r['trip_id'] in trips:
            st[r['trip_id']].append((int(r['stop_sequence']), r['stop_id'], secs(r['arrival_time']), secs(r['departure_time'])))
    log('  trips', len(trips), 'with times', len(st))
    stops = {s['stop_id']: s for s in rd(feed, 'stops.txt')}
    need_shapes = {t.get('shape_id') for t, _ in trips.values() if t.get('shape_id')}
    shape_pts = collections.defaultdict(list)
    if need_shapes:
        for r in rd(feed, 'shapes.txt'):
            if r['shape_id'] in need_shapes:
                shape_pts[r['shape_id']].append((int(r['shape_pt_sequence']), float(r['shape_pt_lon']), float(r['shape_pt_lat'])))
    shapes = {k: Shape([(x, y) for _, x, y in sorted(v)]) for k, v in shape_pts.items() if len(v) > 1}
    log('  shapes', len(shapes))
    out = {}
    for c in cities:
        out[c['id']] = build_city(c, feed, dates, routes, trips, st, stops, shapes)
    return out


def interpolate(rows):
    """Fill missing times linearly (non-timepoint stops)."""
    times = [r[3] if r[3] is not None else r[2] for r in rows]
    known = [i for i, v in enumerate(times) if v is not None]
    if not known:
        return None
    for i in range(len(times)):
        if times[i] is None:
            a = max([k for k in known if k < i], default=None)
            b = min([k for k in known if k > i], default=None)
            if a is None:
                times[i] = times[b]
            elif b is None:
                times[i] = times[a]
            else:
                times[i] = round(times[a] + (times[b] - times[a]) * (i - a) / (b - a))
    return times


def route_names(c, route):
    """(veřejné označení linky, popis trasy)."""
    short, long = route['route_short_name'].strip(), route.get('route_long_name', '').strip()
    if c.get('name_from_long') and long:
        token, _, rest = long.partition(' ')
        if token and len(token) <= 4:
            return token, rest.strip()
    return short, long


def build_city(c, feed, dates, routes, trips, st, stops, shapes):
    towns = c.get('towns')
    cid = c['id']
    my_trips = {tid: v for tid, v in trips.items() if routes[v[0]['route_id']][0] == cid and tid in st}

    # názvy zastávek a seskupení nástupišť do zastávek (podle názvu, s rozdělením vzdálených)
    used = sorted({sid for tid in my_trips for _, sid, _, _ in st[tid]})
    by_name = collections.defaultdict(list)
    for sid in used:
        s = stops[sid]
        by_name[clean_name(s['stop_name'], towns)].append(sid)
    node_of, nodes = {}, []
    for name, sids in sorted(by_name.items()):
        clusters = []
        for sid in sids:
            lon, lat = float(stops[sid]['stop_lon']), float(stops[sid]['stop_lat'])
            for cl in clusters:
                if any(math.hypot((lon - x) * KX, (lat - y) * KY) < 700 for _, x, y in cl):
                    cl.append((sid, lon, lat))
                    break
            else:
                clusters.append([(sid, lon, lat)])
        for k, cl in enumerate(clusters):
            label = name
            if len(clusters) > 1:
                dist = district_of(stops[cl[0][0]]['stop_name'], towns)
                label = f'{name} ({dist})' if dist and dist != name else f'{name} ({k + 1})'
            ni = len(nodes)
            nodes.append([label, cl])
            for sid, _, _ in cl:
                node_of[sid] = ni

    # vzory spojů
    pat_index, pats, pat_rep, pat_heads = {}, [], {}, collections.defaultdict(collections.Counter)
    tim_index, tims = {}, []
    trip_starts = {k: collections.defaultdict(list) for k in dates}
    route_trip_starts = collections.defaultdict(list)
    for tid, (t, dts) in my_trips.items():
        rows = sorted(st[tid])
        times = interpolate(rows)
        if times is None or len(rows) < 2:
            continue
        plats = tuple(r[1] for r in rows)
        key = (t['route_id'], t.get('direction_id') or '0', plats)
        if key not in pat_index:
            pat_index[key] = len(pats)
            pats.append(key)
            pat_rep[pat_index[key]] = t.get('shape_id')
        pi = pat_index[key]
        head = clean_name(t.get('trip_headsign') or '', towns) if (t.get('trip_headsign') or '').strip() else nodes[node_of[plats[-1]]][0]
        pat_heads[pi][head] += 1
        start = times[0]
        offs = tuple(v - start for v in times)
        tk = (pi, offs)
        if tk not in tim_index:
            tim_index[tk] = len(tims)
            tims.append(tk)
        for d in dts:
            trip_starts[d][tim_index[tk]].append(start)
        route_trip_starts[t['route_id']].append(start)

    # úseky mezi zastávkami (geometrie): tvar z GTFS, jinak trasa po síti OSM, jinak přímka
    graphs = load_osm_graphs(cid)
    routed = collections.Counter()
    seg_index, segs, pat_segs = {}, [], []
    for pi, (rid, dr, plats) in enumerate(pats):
        coords = [(float(stops[p]['stop_lon']), float(stops[p]['stop_lat'])) for p in plats]
        shape = shapes.get(pat_rep[pi])
        dists = shape.project_seq(coords) if shape else None
        graph = graphs.get('tram' if mode_of(routes[rid][1]) == 'tram' else 'road') if graphs else None
        sl = []
        for k in range(len(plats) - 1):
            key = (plats[k], plats[k + 1])
            if key not in seg_index:
                pts = None
                if dists and dists[k + 1] > dists[k]:
                    pts = shape.slice(dists[k], dists[k + 1])
                    routed['shape'] += 1
                elif graph:
                    pts = graph.route(coords[k], coords[k + 1])
                    routed['osm' if pts else 'straight'] += 1
                    if not pts and os.environ.get('SPOJ_DEBUG'):
                        log(f'    straight: {stops[plats[k]]["stop_name"]} → {stops[plats[k + 1]]["stop_name"]} ({graph.why})')
                else:
                    routed['straight'] += 1
                if not pts:
                    pts = [coords[k], coords[k + 1]]
                seg_index[key] = len(segs)
                segs.append(dp(pts, 3.0))
            sl.append(seg_index[key])
        pat_segs.append(sl)
    if graphs:
        log(f'  {cid}: segment geometry {dict(routed)}')

    # výstup
    rid_list = sorted({rid for rid, _, _ in pats}, key=lambda r: (
        {'tram': 0, 'trolley': 1, 'bus': 2}[mode_of(routes[r][1])],
        int(''.join(ch for ch in route_names(c, routes[r][1])[0] if ch.isdigit()) or 0),
        route_names(c, routes[r][1])[0]))
    r_idx = {r: i for i, r in enumerate(rid_list)}

    def is_night(rid):
        r = routes[rid][1]
        if 'is_night' in r and r['is_night'] != '':
            return int(r['is_night'] == '1')
        starts = route_trip_starts[rid]
        if not starts:
            return 0
        night = sum(1 for s in starts if s % 86400 >= 23 * 3600 or s % 86400 < 4 * 3600 + 1800)
        return int(night / len(starts) >= 0.75)

    used_plats = sorted({p for _, _, pl in pats for p in pl}, key=lambda p: (node_of[p], p))
    p_idx = {p: i for i, p in enumerate(used_plats)}
    node_modes = collections.defaultdict(int)
    bit = {'tram': 1, 'bus': 2, 'trolley': 4}
    for rid, _, pl in pats:
        for p in pl:
            node_modes[node_of[p]] |= bit[mode_of(routes[rid][1])]
    keep_nodes = sorted({node_of[p] for p in used_plats})
    n_idx = {n: i for i, n in enumerate(keep_nodes)}

    allvals = [o for _, offs in tims for o in offs] + [s for d in trip_starts.values() for l in d.values() for s in l]
    unit = 10 if all(v % 10 == 0 for v in allvals) else (5 if all(v % 5 == 0 for v in allvals) else 1)

    def enc_line(pts):
        res, px, py = [], 0, 0
        for x, y in pts:
            ix, iy = round(x * 1e5), round(y * 1e5)
            res += [ix - px, iy - py]
            px, py = ix, iy
        return res

    def delta(vals):
        res, prev = [], 0
        for v in vals:
            res.append(v - prev)
            prev = v
        return res

    node_list = []
    for n in keep_nodes:
        name, cl = nodes[n]
        node_list.append([name, round(sum(x for _, x, _ in cl) / len(cl) * 1e5), round(sum(y for _, _, y in cl) / len(cl) * 1e5), node_modes[n]])

    # mapa: hranice sítě (bez extrémních výběžků)
    xs = sorted(n[1] / 1e5 for n in node_list)
    ys = sorted(n[2] / 1e5 for n in node_list)
    q = lambda arr, f: arr[min(len(arr) - 1, max(0, int(len(arr) * f)))]
    bounds = [[q(xs, 0.02), q(ys, 0.02)], [q(xs, 0.98), q(ys, 0.98)]]

    # nejvytíženější zastávky (rychlá volba)
    weight = collections.defaultdict(lambda: collections.Counter())
    for ti, starts in trip_starts.get('wd', trip_starts[next(iter(trip_starts))]).items():
        pi, _ = tims[ti]
        rid = pats[pi][0]
        m = mode_of(routes[rid][1])
        key = 'tram' if m == 'tram' else 'bus'
        for p in pats[pi][2][:-1]:
            weight[key][n_idx[node_of[p]]] += len(starts)
    popular = {k: [node_list[i][0] for i, _ in v.most_common(8)] for k, v in weight.items()}

    data = {
        'feed': dates, 'unit': unit,
        'routes': [[*route_names(c, routes[r][1])[:1], MODE_CODE[mode_of(routes[r][1])], is_night(r), route_names(c, routes[r][1])[1]] for r in rid_list],
        'nodes': node_list,
        'plats': [[n_idx[node_of[p]], round(float(stops[p]['stop_lon']) * 1e5), round(float(stops[p]['stop_lat']) * 1e5), stops[p].get('platform_code') or ''] for p in used_plats],
        'segs': [enc_line(s) for s in segs],
        'pats': [[r_idx[rid], int(dr) if str(dr).isdigit() else 0, pat_heads[pi].most_common(1)[0][0], [p_idx[p] for p in pl], pat_segs[pi]] for pi, (rid, dr, pl) in enumerate(pats)],
        'tims': [[pi, delta([o // unit for o in offs])] for pi, offs in tims],
        'trips': {d: [[ti, delta(sorted(s // unit for s in starts))] for ti, starts in sorted(v.items())] for d, v in trip_starts.items()},
        'city': {'id': cid, 'name': c['name'], 'bounds': bounds, 'popular': popular, 'source': c['source'], 'shapes': bool(shapes) or bool(graphs),
                 'geometry': 'gtfs' if shapes else 'osm' if graphs else 'straight'},
    }
    stats = collections.Counter(mode_of(routes[r][1]) for r in rid_list)
    meta = {
        'id': cid, 'name': c['name'], 'file': f'assets/data/{cid}.js', 'metro': bool(c.get('metro')),
        'source': c['source'], 'routes': {m: stats.get(m, 0) for m in ('tram', 'trolley', 'bus')}, 'stops': len(node_list),
        'center': [round((bounds[0][0] + bounds[1][0]) / 2, 5), round((bounds[0][1] + bounds[1][1]) / 2, 5)],
    }
    js = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    os.makedirs(f'{PROJECT}/assets/data', exist_ok=True)
    with open(f'{PROJECT}/assets/data/{cid}.js', 'w', encoding='utf-8') as f:
        f.write(f'/* Spoj – jízdní řády MHD: {c["name"]} (zdroj: {c["source"]}, otevřená data GTFS). */\n')
        f.write('window.SURFACE_DATA = ' + js + ';\n')
    log(f'  {cid}: routes {dict(stats)} stops {len(node_list)} plats {len(used_plats)} segs {len(segs)} bytes {len(js)}')
    return meta


def main():
    only = set(sys.argv[3:])  # volitelně jen vybraná města; ostatní zůstanou v registru beze změny
    metas = {}
    reg_path = f'{PROJECT}/assets/js/cities.js'
    if only and os.path.exists(reg_path):
        s = open(reg_path, encoding='utf-8').read()
        metas.update(json.loads(s[s.index('=') + 1:].strip().rstrip(';'))['byId'])
    todo = [c for c in CITIES if not only or c['id'] in only]
    for feed in dict.fromkeys(c['feed'] for c in todo):
        if not os.path.isdir(f'{FEEDS}/{feed}/raw'):
            log('missing feed', feed, '– skipping')
            continue
        metas.update(process_feed(feed, [c for c in todo if c['feed'] == feed]))
    order = [c['id'] for c in CITIES if c['id'] in metas]
    reg = {'list': [metas[i] for i in order], 'byId': {i: metas[i] for i in order}}
    with open(f'{PROJECT}/assets/js/cities.js', 'w', encoding='utf-8') as f:
        f.write('/* Spoj – seznam měst (generováno nástrojem tools/build_cities.py). */\n')
        f.write('window.SPOJ_CITIES = ' + json.dumps(reg, ensure_ascii=False, indent=1) + ';\n')
    log('done', order)


main()
