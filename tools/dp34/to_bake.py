"""Mumbai's plan layers as the region bake wants them: today's road widths per OSM way, and exact outlines for land cover and water.
usage: to_bake.py -> data/raw/dp34/bake.json  (needs fetch.py and measure.py run first)"""
import json, os, re, sys, collections
import numpy as np, shapely
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
import measure as M
A = os.path.join(D, 'ags')
# existing uses that show on the ground → land cover kinds (tools/osm-features.mjs areaKind). Tanks are left to OSM: many are dry or built over
KIND = [(r'EOS1\.3', 11), (r'EOS2\.[45]', 10), (r'EOS|LAYOUT RG|EAM|TI$', 3), (r'ESA4\.[1-8]', 12), (r'ET4', 13), (r'ET1\.6', 8), (r'EE|EH|EO|EPU', 7), (r'ER', 0), (r'EMS|EP1|EP2', 2), (r'ESA', 1)]
def kind(c): return next((k for r, k in KIND if re.match(r, c)), None) if not c.startswith('EOS1.1') else None
def rings(g, least):
    for p in shapely.get_parts(shapely.make_valid(shapely.simplify(g, .15))):
        if p.geom_type == 'Polygon' and p.area >= least:
            f = lambda r: np.round(np.asarray(r.coords)[:-1], 2).tolist(); yield p.area, dict(outer=f(p.exterior), holes=[f(h) for h in p.interiors if shapely.Polygon(h).area > 20])
W = {str(r['id']): dict(w=r['width'], n=max(4, r['n'] * 4), iqr=r['spread'], exact=True) for r in json.load(open(os.path.join(D, 'widths.today.json'))) if r['spread'] <= max(3, .35 * r['width']) and 2.5 <= r['width'] <= 90}
areas = []; n = collections.Counter()
for f in ('47', '1541', '1121'):
    for a, g in M.polys(os.path.join(A, f + '.json')):
        c = (a.get('FINAL_DES_CODE') or a.get('FINAL_CODE') or a.get('NEW_DES_CODE_31') or '').strip(); k = kind(c)
        if k is None: n['left out ' + c[:4]] += 1; continue
        for _, r in rings(g, 30): areas.append(dict(kind=k, **r)); n[k] += 1
water = [r for _, g in M.polys(os.path.join(A, '48.json')) for a, r in rings(g, 40)]; big = sorted((round(shapely.Polygon(r['outer']).area / 1e4, 1) for r in water), reverse=True)
U = shapely.simplify(shapely.union_all(M.pieces([g for f in ('44', '1537', '1126') for _, g in M.polys(os.path.join(A, f + '.json'))])), .1)
outlines = [np.round(np.asarray(r.coords)[:-1], 2).ravel().tolist() for p in shapely.get_parts(U) if p.geom_type == 'Polygon' for r in (p.exterior, *p.interiors) if shapely.Polygon(r).area > 4]
bridges = [r['outer'] for a, g in M.polys(os.path.join(A, '43.json')) if a['TYPE'].upper() in ('BRIDGE', 'ROAD OVER BRIDGE') for _, r in rings(g, 60)]
json.dump(dict(widths=W, areas=areas, waters=water, outlines=outlines, bridges=bridges), open(os.path.join(D, 'bake.json'), 'w'))
print(len(W), 'road widths;', len(areas), 'land-cover shapes', dict(n)); print(len(water), 'water shapes, largest (ha):', big[:12], 'total', round(sum(big)))
