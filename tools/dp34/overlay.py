"""The trial sheets on the map's own north-up grid, with OSM's road lines in red. overlay.py x0 z0 x1 z1 m_per_px out.png [--plain]"""
import json, os, sys
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from frame import D, upright
x0, z0, x1, z1, r = map(float, sys.argv[1:6]); W, H = int((x1 - x0) / r), int((z1 - z0) / r); o = np.full((H, W, 3), 255, np.uint8)
F = json.load(open(os.path.join(D, 'frames.json')))
for n in ('IC31', 'IC32', 'IC29', 'IC30'):
    A = np.array(json.load(open(os.path.join(D, n + '.block.json')))['affine']); T = np.array([[1 / r, 0, -x0 / r], [0, 1 / r, -z0 / r], [0, 0, 1]]) @ np.vstack([A, [0, 0, 1]])
    im = upright(n); k = np.zeros(im.shape[:2], np.uint8); cv2.fillPoly(k, [np.array(F[n]).astype(np.int32)], 255)
    if r > .7: im = cv2.GaussianBlur(im, (0, 0), r / .34 / 2.5)
    q = cv2.warpAffine(im, T[:2], (W, H), flags=cv2.INTER_LINEAR); m = cv2.warpAffine(k, T[:2], (W, H)) > 200; o[m] = q[m]
if '--plain' not in sys.argv:
    for w in json.load(open(os.path.join(D, 'roads.json'))):
        if w['hw'] in ('footway', 'path', 'steps', 'service', 'corridor'): continue
        p = (np.array(w['p']).reshape(-1, 2) - [x0, z0]) / r
        if (p.max(0) > 0).all() and (p.min(0) < [W, H]).all(): cv2.polylines(o, [np.rint(p * 8).astype(np.int32)], False, (0, 0, 255), 2, cv2.LINE_AA, 3)
cv2.imwrite(sys.argv[6], o); print(o.shape)
