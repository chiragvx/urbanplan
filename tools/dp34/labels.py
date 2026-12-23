"""Width labels on a sheet: a printed oval with a number, sitting on its road. Finds them, and measures the road there.
usage: labels.py <sheet> <contact.png>  -> <sheet>.labels.json, and a contact sheet turned upright for reading"""
import json, math, os, sys
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from frame import D, upright
name, out = sys.argv[1:3]
im = upright(name); F = np.array(json.load(open(os.path.join(D, 'frames.json')))[name]); g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
A = np.array(json.load(open(os.path.join(D, name + '.block.json')))['affine']); mpp = float(np.sqrt(abs(np.linalg.det(A[:, :2]))))
sat = im.max(2).astype(np.int16) - im.min(2)
dark = ((g < 160) & (sat < 70)).astype(np.uint8)
cs, hier = cv2.findContours(dark, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
found = []
for c, h in zip(cs, hier[0]):
    if h[3] < 0 or len(c) < 60: continue            # the inside edge of an outline
    (x, y), (a, b), t = cv2.fitEllipse(c); lo, hi = min(a, b), max(a, b)
    if not (18 < lo < 62 and 34 < hi < 100 and 1.15 < hi / lo < 2.8): continue
    if abs(cv2.contourArea(c) / (math.pi * a * b / 4) - 1) > .22: continue
    if not (F[0, 0] < x < F[1, 0] and F[0, 1] < y < F[2, 1]): continue
    ang = t + 90 if b >= a else t
    ang = (ang + 90) % 180 - 90
    M = cv2.getRotationMatrix2D((x, y), ang, 1.6); M[:, 2] += np.array([70, 40]) - (x, y)
    q = cv2.warpAffine(im, M, (140, 80))
    if cv2.cvtColor(q[25:55, 30:110], cv2.COLOR_BGR2GRAY).min() > 110: continue   # no number in it
    if any(math.hypot(x - f['u'], y - f['v']) < 15 for f in found): continue
    found.append({'u': x, 'v': y, 'ang': ang, 'lo': lo, 'hi': hi, 'img': q})
# the road's width beside the label: white or orange (new / widened), across, 5 directions, just clear of the oval
b_, g_, r_ = [im[..., i].astype(np.int16) for i in range(3)]
white = (im.min(2) > 228) & (r_ - b_ < 10); orange = (r_ > 215) & (g_ > 125) & (g_ < 178) & (b_ < 75)
road = cv2.medianBlur(((white | orange).astype(np.uint8)), 5)
def width(u, v, d):  # corridor through (u, v) across direction d
    n = np.array([-d[1], d[0]]); s = np.arange(-160, 161); p = np.rint(np.array([u, v]) + s[:, None] * n).astype(int)
    p = p.clip(0, np.array(road.shape[::-1]) - 1); k = road[p[:, 1], p[:, 0]]
    if not k[155:166].any(): return None
    i = 160
    while i > 4 and k[i - 4:i].any(): i -= 1
    j = 160
    while j < 316 and k[j + 1:j + 5].any(): j += 1
    return None if i <= 4 or j >= 316 else (j - i + 1) * mpp
for f in found:
    # the label is turned along or across its road: take the direction whose widths are the steadiest
    best = None
    for t in np.arange(0, 180, 3):
        d = np.array([math.cos(math.radians(t)), math.sin(math.radians(t))])
        w = [width(f['u'] + d[0] * s, f['v'] + d[1] * s, d) for s in (-110, -90, -70, -55, 55, 70, 90, 110)]; w = [x for x in w if x]
        if len(w) >= 5:
            sc = np.median(w) + 2 * np.std(w)
            if best is None or sc < best[0]: best = (sc, float(np.median(w)), float(np.std(w)), int(t))
    f['w'], f['sd'], f['dir'] = best[1:] if best else (None, None, None)
found = [f for f in found if f['w']]
cols = 9; o = np.full((((len(found) + cols - 1) // cols) * 100, cols * 145, 3), 255, np.uint8)
for i, f in enumerate(found):
    y, x = (i // cols) * 100, (i % cols) * 145; o[y:y + 80, x:x + 140] = f.pop('img'); cv2.putText(o, f'#{i} {f["w"]:.1f}+-{f["sd"]:.1f}', (x + 2, y + 95), 0, .42, (0, 0, 200), 1, cv2.LINE_AA)
cv2.imwrite(out, o); json.dump(found, open(os.path.join(D, name + '.labels.json'), 'w')); print(name, len(found), f'{mpp:.4f} m/px')
