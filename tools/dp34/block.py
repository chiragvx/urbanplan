"""The four trial sheets as one block: their printed frames tile a single grid, so one placing serves all of them.
Writes <sheet>.reg.json (affine from the frame's corners) and a report of what's left against OSM's roads."""
import json, math, os, sys
import cv2, numpy as np
from scipy.optimize import least_squares
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
from register import offsets, roads
CELL = {'IC31': (0, 0), 'IC32': (1, 0), 'IC29': (0, 1), 'IC30': (1, 1)}
F = json.load(open(os.path.join(D, 'frames.json')))
M = {n: cv2.imread(os.path.join(D, n + '.mask.png'), 0) // 255 for n in CELL}
def to_cell(n):   # scan pixels -> grid cells (least squares on the four corners)
    i, j = CELL[n]; P = np.column_stack([np.array(F[n]), np.ones(4)]); Q = np.array([[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], float)
    return np.linalg.lstsq(P, Q, rcond=None)[0].T
C = {n: to_cell(n) for n in CELL}
def sheet(G, n): return np.column_stack([G[:, :2] @ C[n][:, :2], G[:, :2] @ C[n][:, 2] + G[:, 2]])

if __name__ == '__main__':
    A = np.array(json.load(open(os.path.join(D, 'IC29.reg.json')))['affine']); c = np.array(F['IC29']) @ A[:, :2].T + A[:, 2]
    e1, e2 = c[1] - c[0], c[3] - c[0]; G = np.column_stack([e1, e2, c[0] - e2])
    R = roads(); lo, hi = np.array([-5200, 2100]), np.array([1200, 5600]); R = R[((R[:, :2] > lo) & (R[:, :2] < hi)).all(1)]
    N = np.column_stack([-R[:, 3], R[:, 2]])
    use = [a for a in sys.argv[1:] if a in CELL] or list(CELL)
    for reach in (20, 12, 8, 6, 6):
        P, nn, o = [], [], []
        for n in use:
            off, _ = offsets(M[n], sheet(G, n), R, reach); ok = np.isfinite(off); P.append(R[ok, :2]); nn.append(N[ok]); o.append(off[ok])
        P, nn, o = np.vstack(P), np.vstack(nn), np.concatenate(o); m = P.mean(0)
        x = least_squares(lambda x: ((np.column_stack([x[0] + (P - m) @ x[2:4], x[1] + (P - m) @ x[4:6]])) * nn).sum(1) + o, np.zeros(6), loss='cauchy', f_scale=2., x_scale=[1, 1, 1e-3, 1e-3, 1e-3, 1e-3]).x
        L = np.array([x[2:4], x[4:6]]); G = np.column_stack([G[:, :2] + L @ G[:, :2], G[:, 2] + x[:2] + L @ (G[:, 2] - m)])
    e = G[:, :2]; print(f'grid cell {np.hypot(*e[:, 0]):.1f} x {np.hypot(*e[:, 1]):.1f} m, turn {math.degrees(math.atan2(e[1, 0], e[0, 0])):.3f} deg, square to {abs(90 - math.degrees(math.acos(e[:, 0] @ e[:, 1] / np.hypot(*e[:, 0]) / np.hypot(*e[:, 1])))):.3f} deg')
    hw = {w['id']: w['hw'] for w in json.load(open(os.path.join(D, 'roads.json')))}
    main = np.array([hw[int(i)].replace('_link', '') in ('trunk', 'primary', 'secondary', 'tertiary') for i in R[:, 4]])
    rep = {}
    for n in CELL:
        A = sheet(G, n); off, wid = offsets(M[n], A, R, 15); ok = np.isfinite(off)
        # per 250 m block: the shift that best explains the offsets there (the sheet's own distortion, OSM's noise averaged out)
        sh = []
        k = np.floor(R[:, :2] / 250).astype(int)
        for b in np.unique(k[ok], axis=0):
            s = ok & (k == b).all(1) & (abs(off) < 10)
            if s.sum() < 60: continue
            q = least_squares(lambda x: (N[s] @ x) + off[s], [0, 0], loss='cauchy', f_scale=1.5).x
            if np.linalg.eigvalsh(N[s].T @ N[s] / s.sum())[0] > .15: sh.append([*((b + .5) * 250), *q])
        sh = np.array(sh).reshape(-1, 4); d = np.hypot(sh[:, 2], sh[:, 3]); a, am = abs(off[ok]), abs(off[ok & main])
        print(f'{n}: {ok.sum()} samples |offset| median {np.median(a):.2f}; main roads {np.median(am):.2f} (p90 {np.percentile(am, 90):.2f}, n {len(am)}); block shifts n {len(d)}' + (f' median {np.median(d):.2f} p90 {np.percentile(d, 90):.2f} max {d.max():.2f}, mean ({sh[:, 2].mean():.2f}, {sh[:, 3].mean():.2f})' if len(d) else ''), flush=True)
        json.dump({'affine': A.tolist(), 'blocks': sh.tolist()}, open(os.path.join(D, n + '.block.json'), 'w'))
    json.dump(G.tolist(), open(os.path.join(D, 'grid.json'), 'w'))
