"""Reads the number in a width label. Trained on drawn labels only (Arial Bold in an oval), plus real non-labels as "nothing here".
usage: reader.py train [seconds]   -> data/raw/dp34/reader.pt
       reader.py read <sheets...>  -> <sheet>.widths.json: the ovals that hold a width, with text, sureness and ink colour"""
import json, os, random, re, sys, time
import cv2, numpy as np, torch, torch.nn as nn
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
CH = '0123456789.'; torch.set_num_threads(6)
class Net(nn.Module):
    def __init__(s):
        super().__init__(); L = []; c = 3
        for o, p in ((24, (2, 2)), (48, (2, 2)), (80, (2, 1)), (96, (2, 1))): L += [nn.Conv2d(c, o, 3, padding=1), nn.BatchNorm2d(o), nn.ReLU(), nn.MaxPool2d(p)]; c = o
        s.f = nn.Sequential(*L); s.h = nn.Sequential(nn.Conv1d(96 * 3, 128, 3, padding=1), nn.ReLU(), nn.Dropout(.1), nn.Conv1d(128, len(CH) + 1, 3, padding=1))
    def forward(s, x): y = s.f(x); return s.h(y.flatten(1, 2)).permute(2, 0, 1).log_softmax(2)   # 24 steps
def tens(q): return torch.from_numpy(np.asarray(q, np.float32).transpose(0, 3, 1, 2) / 127.5 - 1)
FONT = {(f, s): ImageFont.truetype(f'C:/Windows/Fonts/{f}.ttf', s) for f in ('arialbd', 'arial') for s in range(54, 121, 3)}
BG = [(255, 150, 40), (253, 240, 228), (255, 255, 255), (250, 190, 0), (200, 60, 60), (120, 200, 20), (130, 130, 135), (235, 215, 180)]
def inside(q, a, b):                                # only what is within the outline, the rest white
    m = np.zeros(q.shape[:2], np.uint8); cv2.ellipse(m, (48, 24), (int(round(a * 1.5 - 3)), int(round(b * 1.5 - 3))), 0, 0, 360, 255, -1); m = cv2.GaussianBlur(m, (0, 0), .8)[..., None] / 255.
    return (q * m + 250 * (1 - m)).astype(np.uint8)
def draw(real):
    S = 3; W, H = 96 * S, 48 * S; base = real[random.randrange(len(real))][..., ::-1].copy(); im = Image.fromarray(base).resize((W, H), Image.BICUBIC) if random.random() < .75 else Image.new('RGB', (W, H), random.choice(BG)); d = ImageDraw.Draw(im); kind = random.random(); ea, eb = random.choice([(27, 18.5), (31, 19), (24, 18.5), (34, 20)])   # real scan under drawn labels too, or its grain gives the answer away
    if kind < .16: lab = ''; im = Image.fromarray(base).resize((W, H), Image.BICUBIC)
    elif kind < .24:                                  # a plot number or a code, not a width
        d.rectangle((0, 0, W, H), fill=(253, 240, 228)); t = random.choice([str(random.randint(1, 1999)), random.choice(['EE1.2', 'RR2.1', 'EOS1.4', 'ET4.3', '96/9', '379/6', 'ROAD'])]); d.text((W / 2, H / 2), t, font=FONT['arial', 60], fill=(80, 75, 75), anchor='mm'); lab = ''
    else:
        lab = f'{random.choice([random.randint(1, 9), random.randint(10, 69), random.randint(10, 69)])}' + random.choice(['', '.%d' % random.randint(0, 9), '.%d' % random.randint(0, 9), '.%02d' % random.randint(0, 99), '.%02d' % random.randint(0, 9)])
        ink = random.choice([(15, 15, 15)] * 3 + [(235, 110, 80), (215, 90, 215)]); a, b = random.uniform(36, 51) * S, 28 * S * random.uniform(.96, 1.08); cx, cy = W / 2 + random.uniform(-5, 5), H / 2 + random.uniform(-4, 4); ea, eb = a / S / 1.5, b / S / 1.5
        d.ellipse((cx - a, cy - b, cx + a, cy + b), fill=(random.randint(238, 255),) * 3, outline=(90, 90, 90) if ink[0] < 50 else ink, width=random.randint(3, 7))
        f = FONT['arialbd', random.choice(range(75, 121, 3))]; w = int(f.getlength(lab)); m = Image.new('L', (w + 8, 130), 0); ImageDraw.Draw(m).text((4, 65), lab, font=f, fill=255, anchor='lm', stroke_width=random.choice([0, 1, 2, 3]))
        fit = min(random.uniform(.6, .98), random.uniform(1.4, 1.9) * a / w); m = m.resize((max(8, int(m.width * fit)), int(130 * random.uniform(.92, 1.08)))).rotate(random.uniform(-9, 9), expand=True, resample=Image.BICUBIC)
        im.paste(ink, (int(cx - m.width / 2 + random.uniform(-6, 6)), int(cy - m.height / 2 + random.uniform(-6, 6))), m)
        if random.random() < .12: y = cy + random.uniform(-8, 8); d.line((cx - a * .8, y, cx + a * .8, y + random.uniform(-10, 10)), fill=ink, width=5)
        if random.random() < .2: d.line([random.uniform(0, W), 0, random.uniform(0, W), H], fill=random.choice([(20, 20, 20), (235, 110, 80), (30, 90, 180)]), width=random.randint(2, 7))
    if lab and random.random() < .15: im, lab = im.rotate(180), ''   # upside down: not to be read this way
    q = cv2.resize(np.asarray(im), (96, 48), interpolation=cv2.INTER_AREA); q = cv2.GaussianBlur(q, (0, 0), random.uniform(.3, 1.4))
    q = np.clip(q * random.uniform(.88, 1.05) + np.random.normal(0, random.uniform(0, 8), q.shape), 0, 255).astype(np.uint8)
    return inside(cv2.imdecode(cv2.imencode('.jpg', q, [1, random.randint(45, 95)])[1], 1), ea, eb), lab
def truth(n):                                       # labels read by eye: index of the oval -> text
    f = json.load(open(os.path.join(D, n + '.ovals.json'))); o = {}
    for t in json.load(open(os.path.join(os.path.dirname(__file__), 'truth.json')))[n]:
        i = min(range(len(f)), key=lambda i: (f[i]['u'] - t['u']) ** 2 + (f[i]['v'] - t['v']) ** 2)
        if (f[i]['u'] - t['u']) ** 2 + (f[i]['v'] - t['v']) ** 2 < 200: o[i] = t
    return o
def shake(x, a, b, lab):                            # a real label, moved, turned, stretched and relit; also upside down as "nothing"
    M = cv2.getRotationMatrix2D((48, 24), random.uniform(-12, 12), random.uniform(.88, 1.1)); M[0] *= random.uniform(.92, 1.08); M[:, 2] += (random.uniform(-6, 6) + 48 - (M[0, 0] * 48 + M[0, 1] * 24 + M[0, 2]), random.uniform(-4, 4))
    y = cv2.warpAffine(inside(x, a, b), M, (96, 48), flags=cv2.INTER_LINEAR, borderValue=(250, 250, 250)).astype(np.float32); y = np.clip(250 - (250 - y) * random.uniform(.8, 1.15) + np.random.normal(0, random.uniform(0, 7), y.shape), 0, 255).astype(np.uint8)
    if random.random() < .25: y = cv2.GaussianBlur(y, (0, 0), random.uniform(.4, 1.1))
    return (y[::-1, ::-1].copy(), '') if random.random() < .25 else (y, lab)
def batch(seed, real): random.seed(seed); np.random.seed(seed); return [draw(real) for _ in range(3000)]
def train(secs):
    random.seed(1); np.random.seed(1); torch.manual_seed(1); real = []; seen = []   # IC31 and IC32 are never used here: they are the test
    for n in ('IC29', 'IC30'):
        f = json.load(open(os.path.join(D, n + '.ovals.json'))); q = np.load(os.path.join(D, n + '.ovals.npy')); tr = truth(n); real += [x for i, x in enumerate(q) if i not in tr]
        for i, t in tr.items(): x = q[i][..., ::-1]; seen.append((x, f[i]['a'], f[i]['b'], t['text']) if not t['down'] else (x[::-1, ::-1], f[i]['a'], f[i]['b'], t['text']))
    print('real non-labels', len(real)); t0 = time.time()
    from multiprocessing import Pool
    with Pool(5) as mp: pool = sum(mp.starmap(batch, [(k, real) for k in range(8)]), [])
    pool = [shake(*random.choice(seen)) for _ in range(7000)] + pool; random.shuffle(pool); X = np.array([p[0] for p in pool]); print('drawn', round(time.time() - t0, 1), 's'); t0 = time.time()
    net = Net(); opt = torch.optim.AdamW(net.parameters(), 2e-3); hold = 29000; step = 0
    while time.time() - t0 < secs:
        for g in opt.param_groups: g['lr'] = 2e-3 * max(.03, 1 - (time.time() - t0) / secs)
        i = np.random.randint(0, hold, 96); lab = [pool[j][1] for j in i]; y = net(tens(X[i])); tl = torch.tensor([len(l) for l in lab]); tg = torch.tensor([CH.index(c) + 1 for l in lab for c in l])
        loss = nn.functional.ctc_loss(y, tg, torch.full((96,), y.shape[0]), tl, zero_infinity=True); opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 3); opt.step(); step += 1
    net.eval(); r = decode(net, X[hold:]); print('steps', step, 'loss', round(loss.item(), 3), 'drawn labels held back, read right:', round(np.mean([a[0] == pool[hold + i][1] for i, a in enumerate(r)]), 4)); torch.save(net.state_dict(), os.path.join(D, 'reader.pt'))
def decode(net, q):
    out = []
    with torch.no_grad():
        for s in range(0, len(q), 256):
            y = net(tens(q[s:s + 256])).exp().permute(1, 0, 2).numpy()
            for p in y:
                k = p.argmax(1); t = ''.join(CH[c - 1] for n, c in enumerate(k) if c and (n == 0 or k[n - 1] != c)); out.append((t, float(p.max(1).min())))
    return out
OK = re.compile(r'\d{1,2}(\.\d{1,2})?')
def vote(net, q):                                   # nine slightly moved copies, each way up: the reading with the most weight
    S = [(0, 0, 0), (-3, 0, 0), (3, 0, 0), (0, -2, 5), (0, 2, -5), (0, 0, 12), (0, 0, -12), (0, 0, 22), (0, 0, -22)]; out = [{} for _ in q]
    for dx, dy, t in S:
        M = cv2.getRotationMatrix2D((48, 24), t, 1); M[:, 2] += (dx, dy)
        for i, (t, p) in enumerate(decode(net, np.stack([cv2.warpAffine(x, M, (96, 48), borderValue=(250, 250, 250)) for x in q]))):
            if OK.fullmatch(t) and 2 <= float(t) <= 70: out[i][t] = out[i].get(t, 0) + p / len(S)
    return [max(o.items(), key=lambda k: k[1]) if o else ('', 0.) for o in out]
def read(names, ring=.9):
    net = Net(); net.load_state_dict(torch.load(os.path.join(D, 'reader.pt'))); net.eval()
    for n in names:
        f = json.load(open(os.path.join(D, n + '.ovals.json'))); q = np.load(os.path.join(D, n + '.ovals.npy'))[..., ::-1]; w = [i for i, x in enumerate(f) if x['ring'] >= ring and (x['paper'] < 9 or x['ring'] >= .985)]; q = np.array([inside(q[i], f[i]['a'], f[i]['b']) for i in w]); a, b = vote(net, q), vote(net, q[:, ::-1, ::-1]); keep = []
        for i, up, dn in zip(w, a, b): flip = dn[1] > up[1]; r = dn if flip else up; r = r if '.' in r[0] or r[1] > .5 else ('', 0.); keep.append({**f[i], 'i': i, 'text': r[0], 'sure': round(r[1], 3), 'flip': flip})
        json.dump(keep, open(os.path.join(D, n + '.widths.json'), 'w')); print(n, 'full outlines', len(keep), 'read', sum(k['sure'] > 0 for k in keep), 'sure', sum(k['sure'] > .5 for k in keep))
if __name__ == '__main__': train(float(sys.argv[2]) if len(sys.argv) > 2 else 60) if sys.argv[1] == 'train' else read(sys.argv[2:])
