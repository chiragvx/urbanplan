"""Mumbai DP 2034 plan layers from the city's public map server (no login), as GeoJSON-like files in lon/lat.
Gentle: two requests at a time; resumes where it stopped. Property and land-record layers, and staff usernames, are left out on purpose.
usage: fetch.py [layer ids...]  -> data/raw/dp34/ags/<id>.json, index.json"""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(__file__))
from frame import D
B = 'https://agsmaps.mcgm.gov.in/server/rest/services/Development_Plan_2034/MapServer/'; O = os.path.join(D, 'ags'); os.makedirs(os.path.join(O, 'parts'), exist_ok=True)
LAYERS = {3: 'planned width labels', 45: 'proposed roads', 44: 'existing roads', 6: 'road names', 46: 'reservations', 47: 'designations', 0: 'zones', 60: 'SM changes', 61: 'EP changes', 57: 'EP and SM changes', 83: 'sanctioned EP', 192: 'corrections notified', 92: 'corrections as per DCPR', 1503: 'colour corrections', 85: 'relocations', 81: 'road realignment', 2000: 'section 37 changes',
          193: 'traffic road lines', 194: 'survey road lines', 42: 'bridges, lines', 43: 'bridges and tunnels', 41: 'coastal road', 48: 'water', 1516: 'buffer width labels', 1532: 'SPA width labels', 1537: 'SPA existing roads', 1538: 'SPA proposed roads', 1540: 'SPA reservations', 1541: 'SPA designations', 1544: 'SPA zones',
          1126: 'Gorai existing roads', 1127: 'Gorai proposed roads', 1136: 'Gorai width labels', 1122: 'Gorai reservations', 1121: 'Gorai designations', 1104: 'Gorai zones'}
SKIP = ('USER', 'APPROVED_BY')
def get(p, **k):
    k['f'] = 'json'; body = urllib.parse.urlencode(k).encode()
    for n in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(B + p, body), timeout=60) as r: j = json.load(r)
            if 'error' not in j: return j
            err = j['error']
        except Exception as e: err = repr(e)
        time.sleep(3 * (n + 1))
    raise RuntimeError(f'{p}: {err}')
def layer(i):
    t = time.time(); out = os.path.join(O, f'{i}.json')
    if os.path.exists(out): return i, 'have', None
    try:
        m = get(str(i)); names = [f['name'] for f in m['fields'] if f['type'] != 'esriFieldTypeGeometry' and not f['name'].startswith('SHAPE') and not any(s in f['name'].upper() for s in SKIP + (('MODIFNUM',) if i in (193, 194) else ()))]   # MODIFNUM holds staff names there
        ids = sorted(get(f'{i}/query', where='1=1', returnIdsOnly='true').get('objectIds') or []); feats = []; size = 20 if i in (44, 1537, 1126) else 250
        for s in range(0, len(ids), size):
            part = os.path.join(O, 'parts', f'{i}_{s}.json')
            if os.path.exists(part): q = json.load(open(part, encoding='utf-8'))
            else:
                q = get(f'{i}/query', objectIds=','.join(map(str, ids[s:s + size])), outFields=','.join(names), outSR=4326, returnGeometry='true', geometryPrecision=7)['features']
                json.dump(q, open(part + '.t', 'w', encoding='utf-8')); os.replace(part + '.t', part); time.sleep(.2)
            feats += q
        json.dump(dict(id=i, name=m['name'], label=LAYERS.get(i), type=m['geometryType'], fetched=time.strftime('%Y-%m-%d'), expected=len(ids), fields=names, features=feats), open(out + '.t', 'w', encoding='utf-8')); os.replace(out + '.t', out)
        r = (i, f'{len(feats)} of {len(ids)}', round(time.time() - t))
    except Exception as e: r = (i, f'FAILED {e}', round(time.time() - t))
    print(*r, LAYERS.get(i), flush=True); return r
if __name__ == '__main__':
    with ThreadPoolExecutor(2) as ex: R = list(ex.map(layer, [int(a) for a in sys.argv[1:]] or LAYERS))
    print('done; failed:', [r[0] for r in R if 'FAILED' in str(r[1])])
