"""Place a Mumbai DP 2034 sheet on the map: its white road corridors against OpenStreetMap's road centre lines.

Each sheet alone, from only the printed scale (1:4000) and a rough place. Writes <sheet>.reg.json:
  affine: [x, z] = A [u, v, 1]  (upright scan pixels -> the Mumbai frame, metres east / south)
and prints how far the corridors' centres stand from OSM's lines after it, along and across."""
import json, math, os, sys
import cv2, numpy as np
from scipy.optimize import least_squares
sys.path.insert(0, os.path.dirname(__file__))
from frame import D, upright
MPP = 0.331
SKIP = {'footway', 'path', 'steps', 'cycleway', 'pedestrian', 'track', 'service', 'construction', 'proposed', 'corridor', 'bridleway', 'platform'}

def corridors(im, frame):
    """White road corridors: white (not the cream of the plots), narrower than ~45 m, inside the frame."""
    q = cv2.resize(im, None, fx=.5, fy=.5, interpolation=cv2.INTER_AREA)
    q = cv2.medianBlur(q, 5).astype(np.int16)
    b, g, r = q[..., 0], q[..., 1], q[..., 2]
    white = ((q.min(2) > 232) & (r - b < 9)).astype(np.uint8)
    white = cv2.morphologyEx(white, cv2.MORPH_CLOSE, np.ones((7, 7), np.uint8))   # names and lines drawn on a road
    white = cv2.morphologyEx(white, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    s = cv2.resize(white, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA)
    wide = cv2.dilate(cv2.morphologyEx(s, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))), np.ones((5, 5), np.uint8))
    white[cv2.resize(wide, (white.shape[1], white.shape[0]), interpolation=cv2.INTER_NEAREST) > 0] = 0
    keep = np.zeros_like(white); cv2.fillPoly(keep, [(np.array(frame) / 2).astype(np.int32)], 1)
    return white * keep   # half size

def roads():
    out = []
    for w in json.load(open(os.path.join(D, 'roads.json'))):
        if w['hw'].replace('_link', '') in SKIP or w['b']: continue
        p = np.array(w['p'], float).reshape(-1, 2); seg = np.hypot(*np.diff(p, axis=0).T); L = seg.sum()
        if L < 15: continue
        t = np.arange(2, L, 4.0); c = np.r_[0, seg.cumsum()]
        q = np.column_stack([np.interp(t, c, p[:, 0]), np.interp(t, c, p[:, 1])])
        d = np.column_stack([np.interp(t + 1, c, p[:, 0]) - np.interp(t - 1, c, p[:, 0]), np.interp(t + 1, c, p[:, 1]) - np.interp(t - 1, c, p[:, 1])])
        n = np.hypot(*d.T); ok = n > .5
        out.append(np.column_stack([q[ok], d[ok] / n[ok, None], np.full(ok.sum(), w['id'])]))
    return np.vstack(out)

def coarse(mask, R, c0, win, turn):
    """Best shift and turn, at 4 m a pixel, `win` metres round the guess of the frame's centre."""
    k = MPP * 2 / 4.0
    ref = np.zeros((int(2 * win / 4) + 720, int(2 * win / 4) + 1180), np.uint8); o = np.array(c0) - np.array(ref.shape[::-1]) * 2.0
    P = ((R[:, :2] - o) / 4).astype(int); ok = ((P >= 0) & (P < np.array(ref.shape[::-1]))).all(1); ref[P[ok, 1], P[ok, 0]] = 255
    ref = cv2.GaussianBlur(cv2.dilate(ref, np.ones((3, 3), np.uint8)), (0, 0), 1.5).astype(np.float32)
    ys, xs = np.nonzero(mask); u0, v0 = xs.min(), ys.min(); mask = mask[v0:ys.max() + 1, u0:xs.max() + 1]
    H, W = mask.shape; best = (-1,)
    for rot in turn + np.arange(-.6, .61, .2):
        M = cv2.getRotationMatrix2D((0, 0), -rot, k); cs = M[:, :2] @ np.array([[0, W, W, 0], [0, 0, H, H]]); M[:, 2] = -cs.min(1); sz = np.ceil(np.ptp(cs, axis=1)).astype(int) + 1
        t = cv2.GaussianBlur(cv2.warpAffine(mask.astype(np.float32) * 255, M, tuple(int(x) for x in sz), flags=cv2.INTER_AREA), (0, 0), 1.5)
        r = cv2.matchTemplate(ref, t, cv2.TM_CCOEFF_NORMED); _, mx, _, loc = cv2.minMaxLoc(r)
        r2 = r.copy(); second = -1; cv2.circle(r2, loc, 25, -1, -1); second = r2.max()
        if mx > best[0]: best = (mx, second, rot, np.column_stack([M[:, :2] * 4 / 2, (M[:, 2] + loc - M[:, :2] @ [u0, v0]) * 4 + o]))
    return best

def offsets(mask, A, R, reach):
    """For each road sample: how far across to the middle of the corridor it stands in (m), and the corridor's width."""
    Ai = np.linalg.inv(np.vstack([A, [0, 0, 1]])); H, W = mask.shape
    t = np.arange(-reach - 25, reach + 25.01, .5); n = np.column_stack([-R[:, 3], R[:, 2]])
    S = R[:, None, :2] + t[None, :, None] * n[:, None, :]
    uv = (S @ Ai[:2, :2].T + Ai[:2, 2]) / 2
    c = uv[:, len(t) // 2]; inside = (c[:, 0] > 20) & (c[:, 1] > 20) & (c[:, 0] < W - 20) & (c[:, 1] < H - 20)
    idx = np.where(inside)[0]; q = np.rint(uv[idx]).astype(int); v = mask[q[..., 1].clip(0, H - 1), q[..., 0].clip(0, W - 1)] > 0
    off = np.full(len(R), np.nan); wid = np.full(len(R), np.nan)
    for i, row in zip(idx, v):
        e = np.flatnonzero(np.diff(np.r_[0, row.view(np.int8), 0])); a, b = e[::2], e[1::2]
        if not len(a): continue
        m = (t[a] + t[b - 1]) / 2; w = (b - a) * .5; ok = (w > 4) & (w < 46) & (np.abs(m) <= reach)
        if ok.any(): j = np.where(ok)[0][np.argmin(np.abs(m[ok]))]; off[i], wid[i] = m[j], w[j]
    return off, wid

def refine(mask, A, R, dof):
    n = np.column_stack([-R[:, 3], R[:, 2]])
    for reach in (30, 20, 12, 8, 6, 6):
        off, _ = offsets(mask, A, R, reach); ok = np.isfinite(off)
        P, N, o = R[ok, :2], n[ok], off[ok]; c = P.mean(0)
        # move the sheet by -offset across each road: small affine (or similarity) in metres
        def f(x):
            if dof == 4: d = np.column_stack([x[0] + x[2] * (P - c)[:, 0] - x[3] * (P - c)[:, 1], x[1] + x[3] * (P - c)[:, 0] + x[2] * (P - c)[:, 1]])
            else: d = np.column_stack([x[0] + (P - c) @ x[2:4], x[1] + (P - c) @ x[4:6]])
            return (d * N).sum(1) + o
        x = least_squares(f, np.zeros(dof), loss='cauchy', f_scale=2.0, x_scale=np.r_[1, 1, np.full(dof - 2, 1e-3)]).x
        L = np.array([[x[2], -x[3]], [x[3], x[2]]]) if dof == 4 else np.array([x[2:4], x[4:6]])
        T = np.eye(3); T[:2, :2] += L; T[:2, 2] = x[:2] - L @ c
        A = (T @ np.vstack([A, [0, 0, 1]]))[:2]
    return A

if __name__ == '__main__':
    F = json.load(open(os.path.join(D, 'frames.json'))); R = roads()
    guess = lambda lat, lon: ((lon - 72.88) * 105204.4, -(lat - 19.08) * 110540)
    for name in [a for a in sys.argv[1:] if a[0] != '-']:
        im = upright(name); m = corridors(im, F[name]); cv2.imwrite(os.path.join(D, name + '.mask.png'), m * 255)
        # the frame's own tilt in the scan, and the plan grid's turn from our north (UTM zone 43 at Mumbai: about 0.7 deg)
        f0 = np.array(F[name]); tilt = math.degrees(math.atan2(*(f0[1] - f0[0])[::-1]))
        below = {'IC31': 'IC29', 'IC32': 'IC30'}.get(name) if '--seed' in sys.argv else None
        if below:   # a start only: the sheet north of one already placed, its frame's foot on that one's head
            B = json.load(open(os.path.join(D, below + '.reg.json')))['affine']; B = np.array(B); fb = np.array(F[below]); at = (fb @ B[:, :2].T + B[:, 2])
            c0, win = at[:2].mean(0) - (at[2:].mean(0) - at[:2].mean(0)) / 2, 150
        else: c0, win = guess(19.035, 72.855), 4000
        c = coarse(m, R, c0, win, -.7 - tilt)
        print(name, f'coarse {c[0]:.3f} (next best {c[1]:.3f}) turn {c[2]:.1f}', flush=True)
        A = c[3]
        box = np.array([[0, 0], [im.shape[1], im.shape[0]]]) @ A[:, :2].T + A[:, 2]; lo, hi = box.min(0) - 100, box.max(0) + 100
        Rs = R[((R[:, :2] > lo) & (R[:, :2] < hi)).all(1)]
        A = refine(m, A, Rs, 4); A = refine(m, A, Rs, 6)
        off, wid = offsets(m, A, Rs, 15); q = off[np.isfinite(off)]
        fr = np.array(F[name]); G = fr @ A[:, :2].T + A[:, 2]
        s = np.linalg.svd(A[:, :2])[1]
        print(f'   {len(q)} samples; |offset| median {np.median(abs(q)):.2f} p90 {np.percentile(abs(q), 90):.2f} m; scale {s[0]:.4f}/{s[1]:.4f} m/px turn {math.degrees(math.atan2(A[1, 0], A[0, 0])):.3f}; frame {np.round(G).tolist()}', flush=True)
        json.dump({'affine': A.tolist(), 'median': float(np.median(abs(q))), 'n': int(len(q))}, open(os.path.join(D, name + '.reg.json'), 'w'))
