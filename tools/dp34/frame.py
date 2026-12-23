"""Mumbai DP 2034 sheets (data/raw/dp34/<sheet>.pdf): the scan turned upright, and the printed frame's corners.
Writes <sheet>.png (upright, full size) and frames.json {sheet: [[u, v] x 4: NW NE SE SW]} in pixels of it."""
import io, json, os, sys
import cv2, numpy as np, pymupdf
D = os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'raw', 'dp34')

def upright(name):
    p = os.path.join(D, name + '.png')
    if os.path.exists(p): return cv2.imread(p)
    d = pymupdf.open(os.path.join(D, name + '.pdf'))
    im = cv2.imdecode(np.frombuffer(d.extract_image(d[0].get_images()[0][0])['image'], np.uint8), 1)
    im = np.rot90(im, d[0].rotation // 90 * -1 % 4).copy()   # page rotation is clockwise
    cv2.imwrite(p, im, [cv2.IMWRITE_PNG_COMPRESSION, 1])
    return im

def lines(dark, axis, lo, hi, strips=24):
    """The straight dark line between lo and hi across `axis`: a robust fit over strips. Returns (slope, offset, spread, hits)."""
    if axis == 1: dark = dark.T
    L = dark.shape[1]; pts = []
    for k in range(strips):
        a, b = int(L * (0.08 + 0.84 * k / strips)), int(L * (0.08 + 0.84 * (k + 1) / strips))
        prof = dark[lo:hi, a:b].mean(1)
        for i in np.argsort(prof)[-4:]:
            if prof[i] > 0.55: pts.append(((a + b) / 2, lo + i))
    pts = np.array(pts, float)
    best = None
    for i in range(len(pts)):
        for j in range(i + 1, len(pts)):
            if abs(pts[i, 0] - pts[j, 0]) < L * 0.2: continue
            m = (pts[j, 1] - pts[i, 1]) / (pts[j, 0] - pts[i, 0])
            if abs(m) > 0.02: continue
            r = np.abs(pts[:, 1] - (pts[i, 1] + m * (pts[:, 0] - pts[i, 0])))
            n = (r < 3).sum()
            if best is None or n > best[0]: best = (n, r < 3)
    if best is None: return None
    q = pts[best[1]]; m, c = np.polyfit(q[:, 0], q[:, 1], 1)
    return m, c, float(np.std(q[:, 1] - (m * q[:, 0] + c))), int(best[0])

if __name__ == '__main__':
    out = {}
    for name in sys.argv[1:]:
        im = upright(name); H, W = im.shape[:2]
        g = cv2.cvtColor(im, cv2.COLOR_BGR2GRAY)
        dark = (g < 150).astype(np.float32)
        # map part: left 80 % of the width, top 75 % of the height
        m = dark[:int(H * .75), :int(W * .8)]
        fr = {k: lines(m, ax, int(lo), int(hi)) for k, ax, lo, hi in (('top', 0, H * .09, H * .135), ('bot', 0, H * .66, H * .745), ('left', 1, W * .03, W * .085), ('right', 1, W * .70, W * .775))}
        print(name, (W, H), {k: None if v is None else [round(float(x), 5) for x in v] for k, v in fr.items()}, flush=True)
        if any(v is None for v in fr.values()): continue
        def X(h, v):  # y = m x + c ;  x = n y + d
            y = (h[0] * v[1] + h[1]) / (1 - h[0] * v[0]); return [float(v[0] * y + v[1]), float(y)]
        c = [X(fr['top'], fr['left']), X(fr['top'], fr['right']), X(fr['bot'], fr['right']), X(fr['bot'], fr['left'])]
        out[name] = c; c = np.array(c)
        print('   sides px', [round(float(np.hypot(*(c[(i + 1) % 4] - c[i]))), 1) for i in range(4)], 'ruled m at 1:4000', )
    json.dump(out, open(os.path.join(D, 'frames.json'), 'w'))
