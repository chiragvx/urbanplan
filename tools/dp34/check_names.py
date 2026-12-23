"""Do the districts' names agree with the suburbs and stations the map knows? Lists the ones that don't."""
import json, os, sys, numpy as np, shapely
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
ds = json.load(open(os.path.join(D, 'districts.json'), encoding='utf-8'))['districts']
G = [shapely.union_all([shapely.make_valid(shapely.Polygon(np.reshape(r, (-1, 2)))) for r in d['rings']]) for d in ds]
base = lambda s: s.replace(' East', '').replace(' West', '').lower()
ok = 0; bad = set()
for f in ('places.json', 'names.json'):
    p = 'data/raw/cities/mumbai/' + f
    for e in json.load(open(p, encoding='utf-8'))['elements'] if os.path.exists(p) else []:
        t = e.get('tags', {}); a = e.get('center') or e; n = t.get('name:en') or t.get('name')
        if not n or 'lat' not in a or t.get('place') != 'suburb' and t.get('railway') != 'station': continue
        q = shapely.Point((a['lon'] - 72.88) * 105204.42, (19.08 - a['lat']) * 110540); k = [d['name'] for d, g in zip(ds, G) if g.contains(q)]
        own = [d['name'] for d in ds if n.lower().startswith(base(d['name'])) or n.lower() == d['name'].lower()]
        if not own or not k: continue
        if k[0] in own and not (t.get('place') and any(n.endswith(s) and k[0].endswith(o) for s, o in ((' East', ' West'), (' West', ' East')))): ok += 1
        else: bad.add((('suburb ' if t.get('place') else 'station ') + n, k[0], round(min(g.distance(q) for d, g in zip(ds, G) if d['name'] in own))))
print('agree', ok, 'not', len(bad)); [print(' ', *b) for b in sorted(bad)]
