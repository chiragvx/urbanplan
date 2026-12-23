"""Scores the reader against labels read by eye (truth.json). IC31 and IC32 were never trained on."""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
T = json.load(open(os.path.join(os.path.dirname(__file__), 'truth.json')))
for n, t in T.items():
    r = json.load(open(os.path.join(D, n + '.widths.json'))); used = set(); bad = []; ok = 0
    for x in t:
        c = [(i, y) for i, y in enumerate(r) if (y['u'] - x['u']) ** 2 + (y['v'] - x['v']) ** 2 < 200]
        if not c: bad.append(f"{x['text']} missed"); continue
        i, y = c[0]; used.add(i)
        if y['text'] and float(y['text']) == float(x['text']): ok += 1
        else: bad.append(f"{x['text']} read as {y['text'] or 'nothing'} ({y['sure']})")
    extra = [f"{y['text']} ({y['sure']})" for i, y in enumerate(r) if i not in used and y['sure'] > .5]
    print(n, 'TEST ' if n in ('IC31', 'IC32') else 'train', f'{ok}/{len(t)} right;', 'wrong:', bad, 'false labels:', extra, 'lowest sure:', min((y['sure'] for i, y in enumerate(r) if i in used), default=0))
