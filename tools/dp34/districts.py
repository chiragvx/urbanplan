"""The city's districts for the far view: the DP's own division outlines (layer 11), joined under the names people use (everyday.py).
usage: districts.py -> data/raw/dp34/districts.json  (needs fetch.py 10 11)"""
import json, os, re, sys, collections
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
import measure as M
from everyday import NAME, PIECE, SPLIT, AREA, AREA_IN
RAW = [((a['VILLAGE_NAME'] or '').strip().upper(), g) for a, g in M.polys(os.path.join(D, 'ags', '11.json'))]
bad = {v for v, _ in RAW} - set(NAME)
if bad: raise SystemExit('no everyday name for %s' % bad)
OWN = {}                                        # the pieces named by a point in them
for lat, lon, n in PIECE:
    p = shapely.Point((lon - 72.88) * 105204.42, (19.08 - lat) * 110540); i = min(range(len(RAW)), key=lambda i: (RAW[i][1].distance(p), RAW[i][1].area))
    if i in OWN or RAW[i][1].distance(p) > 15: raise SystemExit(f'no piece of its own at {lat}, {lon} ({n})')
    OWN[i] = n
G = collections.defaultdict(list); loose = []; pieces = []
for i, (v, g) in enumerate(RAW): n = OWN[i] if i in OWN else NAME[v]; pieces.append((v, n, g)); (G[n] if n else loose).append(g)
G = {k: shapely.union_all(v) for k, v in G.items()}
def join(p):                                    # to the district it shares most border with
    b = p.buffer(4); k = max(G, key=lambda n: G[n].intersection(b).area)
    if G[k].intersection(b).area > 0: G[k] = shapely.union_all([G[k], p]); return True
left = sum(not join(p) for p in loose)
for n, south, cut in SPLIT:
    c = [((lon - 72.88) * 105204.42, (19.08 - lat) * 110540) for lat, lon in cut]; c = [(c[0][0] - 3000, c[0][1])] + c + [(c[-1][0] + 3000, c[-1][1])]
    S = shapely.Polygon(c + [(c[-1][0], 1e5), (c[0][0], 1e5)]); G[south] = shapely.union_all([G[n].intersection(S), G.get(south, shapely.Point())]); G[n] = G[n].difference(S)
names = sorted(G); shp = [G[n].buffer(3).buffer(-3) for n in names]
for i in range(len(shp)):                       # no overlaps, no hairline gaps
    for j in range(i): shp[i] = shapely.difference(shp[i], shp[j]) if shp[i].intersects(shp[j]) else shp[i]
out = []; tot = 0
for n, g in zip(names, shp):
    P = sorted((p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type == 'Polygon' and p.area > 2e4), key=lambda p: -p.area)
    if not P: continue
    c = shapely.maximum_inscribed_circle(P[0], 20); r = c.length; at = c.coords[0]
    S = [shapely.simplify(p, 9) for p in P]; tot += sum(p.area for p in P)
    out.append(dict(name=n, km2=round(sum(p.area for p in P) / 1e6, 2), x=round(at[0]), z=round(at[1]), r=round(r), rings=[np.round(np.asarray(p.exterior.coords)[:-1]).astype(int).ravel().tolist() for p in S]))
# colours: neighbours never share one
B = [shapely.union_all([shapely.Polygon(np.reshape(r, (-1, 2))) for r in d['rings']]).buffer(60) for d in out]; T = shapely.STRtree(B)
nb = [set(T.query(b, predicate='intersects')) - {i} for i, b in enumerate(B)]; col = {}
for i in sorted(range(len(out)), key=lambda i: -len(nb[i])):
    used = collections.Counter(col.values()); free = [c for c in range(7) if c not in {col.get(j) for j in nb[i]}]; col[i] = min(free or range(7), key=lambda c: used[c])
for i, d in enumerate(out): d['color'] = col[i]
# areas: the city's divisions inside a large district; scraps go to the area they touch most
SMALL = 1.5e5; by = collections.defaultdict(lambda: collections.defaultdict(list)); SH = dict(zip(names, shp))
for v, n, g in pieces:
    if n: by[n][AREA_IN.get((n, v)) or AREA.get(v) or v.title()].append(g)
rnd = lambda p: np.round(np.asarray(shapely.simplify(p, 7).exterior.coords)[:-1]).astype(int).ravel().tolist()
polys = lambda g: [p for p in shapely.get_parts(shapely.make_valid(g)) if p.geom_type == 'Polygon']
na = 0
for d in out:
    if d['km2'] < 4 or len(by[d['name']]) < 2: continue
    A = {}; rest = SH[d['name']]; scraps = []
    for k, gs in sorted(by[d['name']].items(), key=lambda kv: -sum(g.area for g in kv[1])):
        g = shapely.union_all(gs).buffer(2).intersection(rest); rest = rest.difference(g); big = [p for p in polys(g) if p.area >= SMALL]; scraps += [p for p in polys(g) if p.area < SMALL]
        if big: A[k] = shapely.union_all(big)
    if len(A) < 2: continue
    for p in sorted(scraps + [p for p in polys(rest) if p.area > 50], key=lambda p: -p.area):
        b = p.buffer(6); k = max(A, key=lambda k: A[k].intersection(b).area)
        if A[k].intersection(b).area > 0: A[k] = shapely.union_all([A[k], p.buffer(1)]).intersection(SH[d['name']])
    d['areas'] = []
    for k, g in A.items():
        P = sorted((p for p in polys(g) if p.area > 2e4), key=lambda p: -p.area); c = shapely.maximum_inscribed_circle(P[0], 20)
        d['areas'].append(dict(name=k, x=round(c.coords[0][0]), z=round(c.coords[0][1]), r=round(c.length), rings=[rnd(p) for p in P])); na += 1
# locales: the map's own neighbourhood names (points), and the old villages the city has outlined
clean = lambda n: re.sub(r'\s+', ' ', n).strip().replace('VIllage', 'Village').replace('Kondivata', 'Kondivita').replace('Chambai', 'Chimbai').replace('Bandarpakhadi', 'Bandar Pakhadi').replace('Kolekalyan', 'Kole Kalyan'); key = lambda n: re.sub(r'[^a-z0-9]', '', re.sub(r' (village|gaon)$', ' gaothan', n.lower()))
L = []; taken = {key(d['name']) for d in out} | {key(a['name']) for d in out for a in d.get('areas', [])} | {key(re.sub(' (East|West)$', '', d['name'])) for d in out}
def put(n, x, z, rank, rings=None):
    q = shapely.Point(x, z)
    if key(n) in taken or any(key(n) == key(l[0]) and np.hypot(l[1] - x, l[2] - z) < 900 for l in L): return
    if any(g.contains(q) for g in shp): L.append([n, round(x), round(z), rank] + ([rings] if rings else []))
OUTL = []; old = []                             # 21: the old villages' names as points; 1211 and 1210: their outlines
for f in json.load(open(os.path.join(D, 'ags', '21.json'), encoding='utf-8'))['features']:
    g = f.get('geometry') or {}; n = clean((f['attributes']['NAME_COMBINE'] or '').title())
    if 'x' in g and n: old.append((n, shapely.Point((g['x'] - 72.88) * 105204.42, (19.08 - g['y']) * 110540)))
for f, k in (('1210.json', 'NAME'), ('1211.json', 'GONTHAN_NAME')):
    for a, g in M.polys(os.path.join(D, 'ags', f)):
        kind = 'Koliwada' if f == '1210.json' else 'Gaothan'; near = min(((q.distance(g), n) for n, q in old if n.endswith(kind)), default=(1e9, ''))
        n = near[1] if near[0] < 60 else clean((a[k] or '').title()); n = re.sub(r'-[A-Z]\b', '', n); P = [p for p in polys(g) if p.area > 1500]
        if n and P and not any(g.intersection(o).area > 200 for o in OUTL): OUTL.append(g); c = shapely.maximum_inscribed_circle(max(P, key=lambda p: p.area), 5).coords[0]; put(n, *c, 1, [rnd(p) for p in P])
for n, q in old: put(n, q.x, q.y, 1)
drawn = sum(len(l) > 4 for l in L)
SKIP = re.compile(r"\b(chs|co-?op|society|hostel|academic area|recreational area|residential area|apartments?|building|tower)\b", re.I)
for e in json.load(open('data/raw/cities/mumbai/names.json', encoding='utf-8'))['elements']:
    t = e['tags']; p = t.get('place'); n = clean(t.get('name:en') or t.get('name') or ''); a = e.get('center') or e
    if p not in ('suburb', 'quarter', 'neighbourhood', 'locality', 'village', 'hamlet') or not n.isascii() or not n or SKIP.search(n): continue
    put(n, (a['lon'] - 72.88) * 105204.42, (19.08 - a['lat']) * 110540, 0 if p in ('suburb', 'quarter') else 1 if p != 'locality' else 2)
L.sort(key=lambda l: l[3])
print('areas', na, 'in', sum('areas' in d for d in out), 'districts; locales', len(L), 'of them outlined', drawn)
if '-v' in sys.argv: [print(' ', d['name'], [(a['name'], round(sum(shapely.Polygon(np.reshape(r, (-1, 2))).area for r in a['rings']) / 1e6, 2)) for a in d['areas']]) for d in out if 'areas' in d]
json.dump(dict(source='MCGM Development Plan 2034, village / division boundaries', districts=out, locales=L), open(os.path.join(D, 'districts.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
W = shapely.union_all([g for _, g in M.polys(os.path.join(D, 'ags', '10.json'))]); U = shapely.union_all(shp)
gap = [p for p in shapely.get_parts(W.difference(U)) if p.area > 5e5]
if '-v' in sys.argv: print('\n'.join(f'{v} -> {n} {g.area / 1e6:.2f}' for v, n, g in pieces if NAME[v] != n))
print(len(out), 'districts', round(tot / 1e6), 'km2; unnamed pieces', len(loose), 'not placed', left, '; clashing colours', sum(col[i] == col[j] for i in col for j in nb[i]) // 2, '; bytes', os.path.getsize(os.path.join(D, 'districts.json')))
print('ward land with no district:', [(round(p.area / 1e6, 1), [round(v) for v in p.representative_point().coords[0]]) for p in gap]); print([(d['name'], d['km2']) for d in out])
