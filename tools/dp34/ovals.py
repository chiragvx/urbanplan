"""Width labels on a sheet, found by the shape of their printed oval at any turn, whatever colour lies under them.
usage: ovals.py <sheet> [contact.png]  -> <sheet>.ovals.json {u, v, ang, a, b, ring, col, score}, <sheet>.ovals.npy upright crops (48 x 96)"""
import json, math, os, sys
from concurrent.futures import ThreadPoolExecutor
import cv2, numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from frame import D, upright
SIZES = [(27, 18.5), (31, 19), (24, 18.5), (34, 20)]   # half axes in pixels, full size
def points(a, b, t, n=64):
    p = np.linspace(0, 2 * math.pi, n, endpoint=False); c, s = math.cos(t), math.sin(t)
    x, y = a * np.cos(p), b * np.sin(p); nx, ny = np.cos(p) / a, np.sin(p) / b; l = np.hypot(nx, ny); nx, ny = nx / l, ny / l
    return np.stack([x * c - y * s, x * s + y * c], 1), np.stack([nx * c - ny * s, nx * s + ny * c], 1)
def main(name, out=None):
    im = upright(name); F = np.array(json.load(open(os.path.join(D, 'frames.json')))[name]); g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
    x0, x1, y0, y1 = [int(v) for v in (F[:, 0].min(), F[:, 0].max(), F[:, 1].min(), F[:, 1].max())]
    h = cv2.resize(g, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA).astype(np.float32); h = cv2.GaussianBlur(h, (0, 0), .8)
    gx = cv2.Sobel(h, cv2.CV_32F, 1, 0, scale=.125); gy = cv2.Sobel(h, cv2.CV_32F, 0, 1, scale=.125)
    m = np.hypot(gx, gy); k = np.minimum(m, 7) / 7 / np.maximum(m, 1e-3); gx *= k; gy *= k   # direction, with strength capped
    line = np.minimum(cv2.morphologyEx(h, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8)) - h, 30) / 30   # thin dark lines, for ovals on white roads
    best = np.full(h.shape, -1, np.float32); arg = np.zeros(h.shape, np.uint8)
    jobs = [(i, t) for i in range(len(SIZES)) for t in range(0, 180, 10)]
    def one(j):
        a, b = SIZES[j[0]]; P, N = points(a / 2 - 1, b / 2 - 1, math.radians(j[1])); R = 18; kx = np.zeros((2 * R + 1,) * 2, np.float32); ky = kx.copy()
        for p, n in zip(P, N):                      # inside edge of the outline: white falling to dark, going outwards
            u, v = p + R; i, l = int(v), int(u); fy, fx = v - i, u - l
            for dy, dx, w in ((0, 0, (1 - fy) * (1 - fx)), (0, 1, (1 - fy) * fx), (1, 0, fy * (1 - fx)), (1, 1, fy * fx)):
                kx[i + dy, l + dx] -= w * n[0] / len(P); ky[i + dy, l + dx] -= w * n[1] / len(P)
        return cv2.filter2D(gx, -1, kx) + cv2.filter2D(gy, -1, ky)
    def two(j):
        a, b = SIZES[j[0]]; R = 24; k = np.zeros((2 * R + 1,) * 2, np.float32)
        for f, w in ((1, 1.), (.76, -.35), (1.24, -.35)):
            P, _ = points(a / 2 * f, b / 2 * f, math.radians(j[1]))
            for p in P + R:
                i, l = int(p[1]), int(p[0]); fy, fx = p[1] - i, p[0] - l
                for dy, dx, q in ((0, 0, (1 - fy) * (1 - fx)), (0, 1, (1 - fy) * fx), (1, 0, fy * (1 - fx)), (1, 1, fy * fx)): k[i + dy, l + dx] += w * q / len(P)
        return cv2.filter2D(line, -1, k)
    best2 = best.copy(); arg2 = arg.copy()
    with ThreadPoolExecutor(4) as ex:
        for s in range(0, len(jobs), 4):
            for n, r in enumerate(ex.map(one, jobs[s:s + 4])): w = r > best; best[w] = r[w]; arg[w] = s + n
            for n, r in enumerate(ex.map(two, jobs[s:s + 4])): w = r > best2; best2[w] = r[w]; arg2[w] = s + n
    V = []; U = []; G = []
    for B, Q, lim in ((best, arg, .3), (best2, arg2, .3)): y, x = np.nonzero((B == cv2.dilate(B, np.ones((13, 13)))) & (B > lim)); V += y.tolist(); U += x.tolist(); G += [(float(B[i, l]), int(Q[i, l])) for i, l in zip(y, x)]
    found = []; crops = []
    def ringscore(u, v, a, b, t):                  # share of the outline that is really a thin dark line with white inside
        P, N = points(a, b, t, 72); o = np.arange(-5, 6); q = np.rint(np.array([u, v]) + P[:, None] + o[None, :, None] * N[:, None]).astype(int)
        s = g[q[..., 1].clip(0, g.shape[0] - 1), q[..., 0].clip(0, g.shape[1] - 1)].astype(int)
        return float(((s[:, :4].max(1) - s[:, 3:9].min(1)) > 28).mean())
    for u, v, (s0, j0) in zip(U, V, G):
        a, b = SIZES[jobs[j0][0]]; t = jobs[j0][1]
        if not (x0 < 2 * u < x1 and y0 < 2 * v < y1): continue
        if ringscore(2 * u, 2 * v, a, b, math.radians(t)) < .4: continue
        c = (ringscore(2 * u, 2 * v, a, b, math.radians(t)), 2 * u, 2 * v, a, b, t)
        for st in (3, 2, 1):                        # climb to the best fit: place, size, turn
            for _ in range(3):
                z = c
                for d in ((st, 0, 0, 0, 0), (-st, 0, 0, 0, 0), (0, st, 0, 0, 0), (0, -st, 0, 0, 0), (0, 0, 1, 0, 0), (0, 0, -1, 0, 0), (0, 0, 0, 1, 0), (0, 0, 0, -1, 0), (0, 0, 0, 0, 3 * st), (0, 0, 0, 0, -3 * st)):
                    q = [z[i + 1] + d[i] for i in range(5)]
                    if not (20 <= q[2] <= 38 and 15 <= q[3] <= 23 and q[2] / q[3] > 1.2): continue
                    r = ringscore(*q[:4], math.radians(q[4]))
                    if r > c[0]: c = (r, *q)
                if c is z: break
        if c[0] < .8: continue
        r, uu, vv, a, b, t = c; M = cv2.getRotationMatrix2D((float(uu), float(vv)), t, 1.5); M[:, 2] += np.array([48, 24]) - (uu, vv)
        q = cv2.warpAffine(im, M, (96, 48), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE); z = q[10:38, 16:80].astype(np.int16)
        white = float((z.min(2) > 200).mean()); ink = z[z.min(2) < 120]
        if white < .2 or len(ink) < 60: continue
        k = np.zeros((48, 96), np.uint8); cv2.ellipse(k, (48, 24), (int(a * 1.5 - 6), int(b * 1.5 - 6)), 0, 0, 360, 1, -1); p = q[k > 0].astype(int); p = p[p.min(1) > 205]; paper = float((p[:, 2] - p[:, 0]).mean()) if len(p) > 50 else 99.   # a label's paper is pure white, a plot's is cream
        md = np.median(ink, 0); col = 'black' if md.max() - md.min() < 60 else 'red' if md[2] > md[0] else 'blue'
        found.append(dict(u=int(uu), v=int(vv), ang=float(t), a=a, b=b, ring=round(r, 2), score=round(s0, 2), white=round(white, 2), paper=round(paper, 1), col=col)); crops.append(q)
    keep = []                                      # one per place, the best outline
    for i in sorted(range(len(found)), key=lambda i: -found[i]['ring'] - found[i]['score']):
        if all(math.hypot(found[i]['u'] - found[j]['u'], found[i]['v'] - found[j]['v']) > 22 for j in keep): keep.append(i)
    found = [found[i] for i in keep]; crops = np.array([crops[i] for i in keep], np.uint8).reshape(-1, 48, 96, 3)
    json.dump(found, open(os.path.join(D, name + '.ovals.json'), 'w')); np.save(os.path.join(D, name + '.ovals.npy'), crops)
    if out and len(crops):
        C = 12; o = np.full(((len(crops) + C - 1) // C * 66, C * 100, 3), 255, np.uint8)
        for i, q in enumerate(crops):
            y, x = i // C * 66, i % C * 100; o[y:y + 48, x:x + 96] = q; cv2.putText(o, f'{i} {found[i]["ring"]} {found[i]["score"]}', (x + 2, y + 60), 0, .35, (0, 0, 200), 1, cv2.LINE_AA)
        cv2.imwrite(out, o)
    print(name, 'peaks', len(U), 'kept', len(found), {c: sum(f['col'] == c for f in found) for c in ('black', 'red', 'blue')})
if __name__ == '__main__': main(*sys.argv[1:3])
