"""Puts each width that was read on the map, and on the OSM road it belongs to if there is one.
usage: attach.py <sheets...> -> data/raw/dp34/widths.geo.json [{x, z, w, sure, ink, check, orange, road, hw, off}]; check = a person should look: coloured labels are later changes and may be struck through"""
import json, math, os, sys
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from frame import D, upright
R = [w for w in json.load(open(os.path.join(D, 'roads.json'))) if w['hw'] not in ('footway', 'path', 'steps', 'corridor', 'cycleway', 'pedestrian')]
A0 = []; own = []
for k, w in enumerate(R): p = np.array(w['p'], float).reshape(-1, 2); A0.append(np.hstack([p[:-1], p[1:]])); own += [k] * (len(p) - 1)
S = np.vstack(A0); own = np.array(own); out = []
for n in sys.argv[1:]:
    J = json.load(open(os.path.join(D, n + '.block.json'))); A = np.array(J['affine']); B = np.array(J['blocks']).reshape(-1, 4); im = upright(n)
    for y in json.load(open(os.path.join(D, n + '.widths.json'))):
        if y['sure'] < .15: continue
        p = A @ [y['u'], y['v'], 1]; b = B[np.hypot(B[:, 0] - p[0], B[:, 1] - p[1]) < 260] if len(B) else B
        t = math.radians(y['ang']); d = A[:, :2] @ [math.cos(t), math.sin(t)]; d /= np.hypot(*d); w = float(y['text'])
        u, v = y['u'], y['v']; z = im[v - 60:v + 60, u - 60:u + 60].astype(int).reshape(-1, 3); yy, xx = np.mgrid[-60:60, -60:60]; ring = (np.hypot(xx, yy) > 34).ravel() & (np.hypot(xx, yy) < 48).ravel(); z = z[ring]
        orange = float(((z[:, 2] > 200) & (z[:, 1] > 110) & (z[:, 1] < 225) & (z[:, 2] - z[:, 0] > 55) & (z[:, 1] - z[:, 0] > 20) & (z[:, 2] - z[:, 1] > 22) & (z[:, 2] - z[:, 1] < 125)).mean())
        e = S[:, 2:] - S[:, :2]; L = (e ** 2).sum(1); s = np.clip(((p - S[:, :2]) * e).sum(1) / np.maximum(L, 1e-9), 0, 1); c = S[:, :2] + s[:, None] * e; dist = np.hypot(*(c - p).T); ang = np.degrees(np.arccos(np.clip(np.abs(e @ d) / np.sqrt(np.maximum(L, 1e-9)), 0, 1)))
        ok = (dist < w / 2 + 6) & (np.minimum(ang, 90 - ang) < 20); i = min(np.nonzero(ok)[0], key=lambda i: dist[i] + ang[i] / 10) if ok.any() else None
        out.append(dict(sheet=n, u=u, v=v, x=round(float(p[0]), 1), z=round(float(p[1]), 1), w=w, sure=y['sure'], ink=y['col'], check=bool(y['col'] != 'black' or y['sure'] < .45), orange=round(orange, 2), road=R[own[i]]['id'] if i is not None else None, hw=R[own[i]]['hw'] if i is not None else None, off=round(float(dist[i]), 1) if i is not None else None))
json.dump(out, open(os.path.join(D, 'widths.geo.json'), 'w'), indent=0)
print(len(out), 'widths;', sum(o['road'] is not None for o in out), 'on a road we already have;', sum(o['road'] is None for o in out), 'with none there')
