import json, math, sys
routes = json.load(open(sys.argv[1]))
stations_raw = json.load(open(sys.argv[2]))
out_path = sys.argv[3]

ORDER = {
 'A': ["Nemocnice Motol","Petřiny","Nádraží Veleslavín","Bořislavka","Dejvická","Hradčanská","Malostranská","Staroměstská","Můstek","Muzeum","Náměstí Míru","Jiřího z Poděbrad","Flora","Želivského","Strašnická","Skalka","Depo Hostivař"],
 'B': ["Zličín","Stodůlky","Luka","Lužiny","Hůrka","Nové Butovice","Jinonice","Radlická","Smíchovské nádraží","Anděl","Karlovo náměstí","Národní třída","Můstek","Náměstí Republiky","Florenc","Křižíkova","Invalidovna","Palmovka","Českomoravská","Vysočanská","Kolbenova","Hloubětín","Rajská zahrada","Černý Most"],
 'C': ["Letňany","Prosek","Střížkov","Ládví","Kobylisy","Nádraží Holešovice","Vltavská","Florenc","Hlavní nádraží","Muzeum","I. P. Pavlova","Vyšehrad","Pražského povstání","Pankrác","Budějovická","Kačerov","Roztyly","Chodov","Opatov","Háje"],
}
REL = {'A': 58899, 'B': 7772995, 'C': 58898}
COLOR = {'green':'A','yellow':'B','red':'C'}

pos = {}  # (line,name) -> (lat,lon)
for e in stations_raw['elements']:
    t = e['tags']; ln = COLOR.get(t.get('colour'))
    if ln: pos[(ln, t['name'])] = (e['lat'], e['lon'])
pos[('A','Flora')] = (50.07806, 14.46224)

R = 6371000.0
lat0 = math.radians(50.08)
def xy(lat, lon):
    return (math.radians(lon)*R*math.cos(lat0), math.radians(lat)*R)
def ll(x, y):
    return (math.degrees(y/R), math.degrees(x/(R*math.cos(lat0))))

def chain(rel):
    ways = [m['geometry'] for m in rel['members'] if m['type']=='way' and m['role']=='' and 'geometry' in m]
    ways = [[(p['lat'],p['lon']) for p in w] for w in ways]
    line = list(ways[0])
    # orient first way relative to second
    if len(ways) > 1:
        w2 = ways[1]
        def d(a,b): return (a[0]-b[0])**2+(a[1]-b[1])**2
        if min(d(line[0],w2[0]),d(line[0],w2[-1])) < min(d(line[-1],w2[0]),d(line[-1],w2[-1])):
            line.reverse()
    for w in ways[1:]:
        end = line[-1]
        def d(a,b): return (a[0]-b[0])**2+(a[1]-b[1])**2
        if d(end, w[-1]) < d(end, w[0]): w = list(reversed(w))
        if d(end, w[0]) > 1e-8: pass
        line.extend(w[1:] if d(end,w[0])<1e-10 else w)
    return line

def project(pts, p):
    best = (1e18, 0, 0)
    cum = 0.0
    for i in range(len(pts)-1):
        ax, ay = pts[i]; bx, by = pts[i+1]
        dx, dy = bx-ax, by-ay; L2 = dx*dx+dy*dy
        seg = math.sqrt(L2)
        t = 0 if L2 == 0 else max(0, min(1, ((p[0]-ax)*dx+(p[1]-ay)*dy)/L2))
        qx, qy = ax+t*dx, ay+t*dy
        dd = (qx-p[0])**2+(qy-p[1])**2
        if dd < best[0]: best = (dd, cum + t*seg, math.sqrt(dd))
        cum += seg
    return best[1], best[2]

def cut(pts, d0, d1):
    out = []; cum = 0.0
    def interp(i, d):
        ax, ay = pts[i]; bx, by = pts[i+1]
        seg = math.hypot(bx-ax, by-ay)
        t = 0 if seg == 0 else (d-cumv[i])/seg
        return (ax+t*(bx-ax), ay+t*(by-ay))
    cumv = [0.0]
    for i in range(len(pts)-1): cumv.append(cumv[-1]+math.hypot(pts[i+1][0]-pts[i][0], pts[i+1][1]-pts[i][1]))
    for i in range(len(pts)-1):
        if cumv[i+1] < d0 or cumv[i] > d1: continue
        if not out: out.append(interp(i, max(d0, cumv[i])))
        if cumv[i+1] <= d1: out.append(pts[i+1])
        else: out.append(interp(i, d1)); break
    return out

def dp(pts, eps):
    if len(pts) < 3: return pts
    a, b = pts[0], pts[-1]
    dx, dy = b[0]-a[0], b[1]-a[1]; L = math.hypot(dx, dy) or 1e-9
    idx, dmax = 0, 0
    for i in range(1, len(pts)-1):
        d = abs(dy*pts[i][0]-dx*pts[i][1]+b[0]*a[1]-b[1]*a[0])/L
        if d > dmax: idx, dmax = i, d
    if dmax > eps:
        return dp(pts[:idx+1], eps)[:-1] + dp(pts[idx:], eps)
    return [a, b]

rels = {e['id']: e for e in routes['elements']}
lines_out = {}; stations_out = {}
for ln, names in ORDER.items():
    geo = [xy(*p) for p in chain(rels[REL[ln]])]
    # make sure direction matches station order
    s0, _ = project(geo, xy(*pos[(ln, names[0])])); s1, _ = project(geo, xy(*pos[(ln, names[-1])]))
    if s0 > s1: geo.reverse()
    dists = []
    for n in names:
        d, off = project(geo, xy(*pos[(ln, n)]))
        dists.append(d)
        if off > 120: print('WARN far', ln, n, round(off), file=sys.stderr)
    # enforce monotonic
    for i in range(1, len(dists)):
        if dists[i] <= dists[i-1]: print('WARN order', ln, names[i], file=sys.stderr)
    pad = 60
    seg = cut(geo, dists[0]-pad, dists[-1]+pad)
    seg = dp(seg, 4.0)
    base = dists[0]-pad if dists[0]-pad > 0 else 0
    sd = [round(d-base, 1) for d in dists]
    coords = [[round(ll(x,y)[1],6), round(ll(x,y)[0],6)] for x,y in seg]
    lines_out[ln] = {'stations': names, 'coords': coords, 'dist': sd}
    for n in names:
        st = stations_out.setdefault(n, {'name': n, 'lines': [], 'pos': {}})
        st['lines'].append(ln)
        st['pos'][ln] = [round(pos[(ln,n)][1],6), round(pos[(ln,n)][0],6)]
    print(ln, len(coords), 'pts', round(sd[-1]), 'm', file=sys.stderr)

data = {'lines': lines_out, 'stations': stations_out}
with open(out_path, 'w') as f:
    f.write('/* Generated from OpenStreetMap data (c) OpenStreetMap contributors, ODbL. */\n')
    f.write('window.METRO_DATA = ' + json.dumps(data, ensure_ascii=False, separators=(',',':')) + ';\n')
