"""The city's districts for the far view: the DP's own division outlines (layer 11), joined under the names people use (everyday.py).
usage: districts.py -> data/raw/dp34/districts.json  (needs fetch.py 10 11)"""
import json, os, re, sys, collections
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
import measure as M
from everyday import NAME, PIECE, SPLIT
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
json.dump(dict(source='MCGM Development Plan 2034, village / division boundaries', districts=out), open(os.path.join(D, 'districts.json'), 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
W = shapely.union_all([g for _, g in M.polys(os.path.join(D, 'ags', '10.json'))]); U = shapely.union_all(shp)
gap = [p for p in shapely.get_parts(W.difference(U)) if p.area > 5e5]
if '-v' in sys.argv: print('\n'.join(f'{v} -> {n} {g.area / 1e6:.2f}' for v, n, g in pieces if NAME[v] != n))
print(len(out), 'districts', round(tot / 1e6), 'km2; unnamed pieces', len(loose), 'not placed', left, '; clashing colours', sum(col[i] == col[j] for i in col for j in nb[i]) // 2, '; bytes', os.path.getsize(os.path.join(D, 'districts.json')))
print('ward land with no district:', [(round(p.area / 1e6, 1), [round(v) for v in p.representative_point().coords[0]]) for p in gap]); print([(d['name'], d['km2']) for d in out])
