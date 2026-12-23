"""Today's road widths, measured across the city's own existing-road outlines along each OSM road; and a self-test on proposed roads, whose width the city states.
usage: measure.py <existing.json,...> <proposed.json> [out.json]"""
import json, math, sys, os
import numpy as np, shapely
from shapely import STRtree
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
KX, KZ = 105204.42, 110540
def polys(path):
    out = []
    for f in json.load(open(path, encoding='utf-8'))['features']:
        R = [np.array(r, float) for r in (f.get('geometry') or {}).get('rings', []) if len(r) > 3]
        if not R: continue
        g = None
        for r in sorted((shapely.make_valid(shapely.Polygon(np.c_[(r[:, 0] - 72.88) * KX, (19.08 - r[:, 1]) * KZ])) for r in R), key=lambda p: -p.area): g = r if g is None else shapely.symmetric_difference(g, r)   # rings inside rings are holes
        out.append((f['attributes'], g))
    return out
def pieces(gs): return np.array([p for g in gs for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.area > 1])
class Edge:
    def __init__(s, P):
        s.P = P; s.area = STRtree(P); L = [np.asarray(r.coords) for p in P for r in (p.exterior, *p.interiors)]; s.seg = np.vstack([np.hstack([c[:-1], c[1:]]) for c in L]); s.tree = STRtree(shapely.linestrings(s.seg.reshape(-1, 2, 2)))
    def inside(s, q): r = np.zeros(len(q), bool); r[s.area.query(shapely.points(q), predicate='intersects')[0]] = True; return r
    def reach(s, q, n, far=60.):                     # distance from each q along n to the nearest outline
        i, j = s.tree.query(shapely.linestrings(np.stack([q, q + n * far], 1)), predicate='intersects'); a, b = s.seg[j, :2], s.seg[j, 2:]; e = b - a; w = a - q[i]; den = n[i, 0] * e[:, 1] - n[i, 1] * e[:, 0]
        t = np.where(np.abs(den) > 1e-9, (w[:, 0] * e[:, 1] - w[:, 1] * e[:, 0]) / np.where(np.abs(den) > 1e-9, den, 1), np.inf); r = np.full(len(q), np.inf); np.minimum.at(r, i, np.where(t >= 0, t, np.inf)); return r
def selftest(prop):
    ok = [(float(a['WIDTH']), p) for a, g in prop if a.get('WIDTH') and a.get('FINAL_ROAD_TYPE2') == 'PR' for p in shapely.get_parts(g) if p.geom_type == 'Polygon' and p.length > 6 * float(a['WIDTH'])]
    if not ok: return
    ok = ok[::max(1, len(ok) // 400)]   # a spread of them is enough, and quick
    err = []
    for w, p in ok:
        E = Edge(np.array([p])); m = [p.representative_point()] ; q = np.array([[m[0].x, m[0].y]]); t = np.radians(np.arange(0, 180, 2)); n = np.c_[np.cos(t), np.sin(t)]; Q = np.repeat(q, len(t), 0); err.append((E.reach(Q, n) + E.reach(Q, -n)).min() - w)
    e = np.array(err); print(f'self-test on {len(e)} proposed roads: half are within {np.median(abs(e)):.2f} m of the stated width; {np.mean(abs(e) < .5):.0%} within 0.5 m, {np.mean(abs(e) < 1):.0%} within 1 m')
def main(ex, pr, out=None):
    P = pieces([g for p in ex.split(',') for _, g in polys(p)]); selftest(polys(pr)); P = pieces([shapely.union_all(P)]); E = Edge(P); b = shapely.total_bounds(P); Q = []; N = []; W = []
    ways = [w for w in json.load(open(os.path.join(D, 'roads.json'))) if w['hw'] not in ('footway', 'path', 'steps', 'corridor', 'cycleway', 'pedestrian', 'platform')]
    for k, w in enumerate(ways):
        p = np.array(w['p'], float).reshape(-1, 2)
        if (p.max(0) < b[:2]).any() or (p.min(0) > b[2:]).any(): continue
        e = np.diff(p, axis=0); l = np.hypot(*e.T); L = l.sum()
        if L < 8: continue
        s = np.arange(4, L - 3, 8) if L > 16 else np.array([L / 2]); c = np.r_[0, np.cumsum(l)]; i = np.clip(np.searchsorted(c, s, 'right') - 1, 0, len(l) - 1); d = e[i] / np.maximum(l[i], 1e-9)[:, None]; Q.append(p[i] + d * (s - c[i])[:, None]); N.append(np.c_[-d[:, 1], d[:, 0]]); W += [k] * len(s)
    Q, N, W = np.vstack(Q), np.vstack(N), np.array(W); ins = E.inside(Q); a, c = E.reach(Q, N), E.reach(Q, -N); full = a + c; res = []
    for k in np.unique(W):
        m = W == k; v = full[m & ins]; v = v[np.isfinite(v)]
        if len(v) < 2 or (m & ins).sum() < .5 * m.sum(): continue
        base = np.percentile(v, 35); u = v[v < 1.5 * base]   # junctions open sideways: leave those readings out
        res.append(dict(id=ways[k]['id'], hw=ways[k]['hw'], width=round(float(np.median(u)), 1), spread=round(float(np.subtract(*np.percentile(u, [75, 25]))), 1), n=int(len(u)), of=int(m.sum())))
    n = len(np.unique(W)); print(f'{len(res)} of {n} OSM roads in the area measured'); r = np.array([x['spread'] / x['width'] for x in res]); print(f'steady along their length (spread under 15%): {np.mean(r < .15):.0%}')
    for h in ('primary', 'secondary', 'tertiary', 'residential', 'service'): v = [x['width'] for x in res if x['hw'] == h]; print(' ', h, len(v), 'typical', np.median(v).round(1) if v else '-')
    if out: json.dump(res, open(out, 'w'))
if __name__ == '__main__': main(*sys.argv[1:])
