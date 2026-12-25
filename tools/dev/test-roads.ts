// Thinned roads (tools/roads/thin.ts) and the metro on their middle (tools/rail/metro-road.ts): roads still start and end
// at their junctions, have few points and sane curves; each metro is one line, the same on the map and as a viaduct.
// With the city as it was before at hand (ROADS_WAS, or the local backup): nothing but the bends changed, by 1.5 m at most.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { levelFlags, samplePath } from '../../src/doc/ops';

// (since then: roads sunk or their flyover ends eased, whose height and what follows from it may differ (underpass.ts,
// ramps.ts), and one-way roads made narrower (widths.ts), never wider)
const offGround = (s: any) => s.path.some((q: any) => q.lift), wide = (s: any) => s.parts.reduce((w: number, p: any) => w + p.width, 0), oneWay = (s: any) => new Set(s.parts.filter((p: any) => p.kind === 'lane').map((p: any) => p.dir)).size === 1, KEYS = Object.keys(levelFlags([-7, -7])), flags = (o: any, s: any) => Object.fromEntries(KEYS.filter((k) => k in s || k in o).map((k) => [k, o[k]]));
let bad = 0, n = 0;
const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; if (bad < 40) console.log('FAIL', m); } };
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()), hyp = Math.hypot;
type P2 = [number, number];
const off = (p: P2, L: P2[]) => { let b = Infinity; for (let i = 1; i < L.length; i++) { const [ax, az] = L[i - 1], dx = L[i][0] - ax, dz = L[i][1] - az, u = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / (dx * dx + dz * dz || 1e-9))); b = Math.min(b, hyp(p[0] - ax - dx * u, p[1] - az - dz * u)); } return b; };
const read = (dir: string) => { const S = new Map<string, any>(), J = new Map<string, any>(); let twice = 0; for (const f of fs.readdirSync(path.join(dir, 'p')).filter((q) => q.endsWith('.json.gz'))) for (const o of gz(path.join(dir, 'p', f)).objs) { const m = o.kind === 'section' ? S : o.kind === 'junction' ? J : null; if (!m) continue; const was = m.get(o.id); if (was && JSON.stringify(was) !== JSON.stringify(o)) twice++; m.set(o.id, o); } return { S, J, twice }; };
const before = process.env.ROADS_WAS ?? path.join('data', 'raw', 'backup', '2026-12-24-before-road-thinning', 'regions');
for (const city of ['pune', 'mumbai']) {
  const dir = path.join('public', 'regions', city), { S, J, twice } = read(dir), R = JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8'));
  ok(!twice, `${city}: ${twice} roads differ from one piece to the next`);
  ok(R.thin === 1.5, `${city}: roads aren't thinned`);
  let bends = 0, loose = 0, wild = 0;
  for (const s of S.values()) {
    const P = s.path, a = J.get(s.a), b = J.get(s.b), e = P[P.length - 1]; bends += P.length - 2;
    if (a && b && (hyp(P[0].x - a.x, P[0].z - a.z) > 0.05 || hyp(e.x - b.x, e.z - b.z) > 0.05)) loose++;
    for (let i = 1; i < P.length; i++) { const d = hyp(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z); if (hyp(P[i - 1].ox, P[i - 1].oz) > 3 * d + 2 || hyp(P[i].ix, P[i].iz) > 3 * d + 2) wild++; }
  }
  ok(loose === 0, `${city}: ${loose} roads don't meet their junctions`);
  ok(wild < 40, `${city}: ${wild} curves with handles far longer than they are`);
  ok(bends < S.size * 0.6, `${city}: ${bends} bend points on ${S.size} roads`);
  // the metro
  const G = gz(path.join(dir, 'global.json.gz')).lines.filter((l: any) => l.layer === 'metro'), M = gz(path.join(dir, 'metro.json.gz')), xy = (a: number[]) => Array.from({ length: a.length / 2 }, (_, i): P2 => [a[i * 2], a[i * 2 + 1]]);
  const one = G.filter((l: any) => l.props.both).map((l: any) => xy(l.pts)), under = G.filter((l: any) => l.props.tunnel).map((l: any) => xy(l.pts));
  ok(one.length > 2 && new Set(G.map((l: any) => l.id)).size === G.length, `${city}: metro lines`);
  for (const l of M.lines) { let w = 0, at = ''; for (const p of xy(l.pts)) { const d = Math.min(...one.map((L: P2[]) => off(p, L))); if (d > w && !(under.some((L: P2[]) => off(p, L) < 12))) { w = d; at = p.join(','); } } ok(w < 0.6, `${city}: ${l.name} on the map is ${w.toFixed(1)} m from its viaduct at ${at}`); }
  for (const s of M.stations) if (!s.under && s.lines.length) { const d = Math.min(...one.map((L: P2[]) => off([s.x, s.z], L))); ok(d < 0.6, `${city}: ${s.name} stands ${d.toFixed(1)} m off its line`); }
  for (const L of one) for (let i = 1; i + 1 < L.length; i++) { const a = Math.atan2(L[i][1] - L[i - 1][1], L[i][0] - L[i - 1][0]), b = Math.atan2(L[i + 1][1] - L[i][1], L[i + 1][0] - L[i][0]), t = Math.abs(((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); if (t > 0.12) ok(false, `${city}: metro turns ${(t * 57).toFixed(0)}° at ${L[i]}`); }
  // against the city as it was
  if (fs.existsSync(path.join(before, city, 'p'))) {
    const W = read(path.join(before, city)); let far = 0, which = '', was = 0;
    const raised = new Set<string>(); for (const s of [...S.values(), ...W.S.values()]) if (s.elevated) raised.add(s.a).add(s.b);
    // (places taken from a later bake, where the import joins divided roads better: take.ts; the rest is as it was)
    const list = path.join('data', 'raw', 'roads', `taken-${city}.json`); if (fs.existsSync(list)) for (const id of JSON.parse(fs.readFileSync(list, 'utf8')) as string[]) for (const m of [W.S, W.J, S, J]) m.delete(id);
    // (perimeter roads taken out: they are gone, and every one of them is kept in data/removed)
    const rf = path.join('data', 'removed', `${city}.json`);
    if (fs.existsSync(rf)) { const R = JSON.parse(fs.readFileSync(rf, 'utf8')).objs; let still = 0; for (const id of Object.keys(R)) { if (S.has(id) || J.has(id)) still++; W.S.delete(id); W.J.delete(id); } ok(!still, `${city}: ${still} removed perimeter roads are back`); }
    ok(W.S.size === S.size && W.J.size === J.size && [...W.S.keys()].every((k) => S.has(k)) && [...W.J].every(([k, j]) => JSON.stringify(j) === JSON.stringify(J.has(k) ? { ...J.get(k), lift: j.lift } : null) && (J.get(k).lift === j.lift || J.get(k).lift < 0 || j.lift > 0 || raised.has(k))), `${city}: junctions or road ids changed`);
    let other = 0, wider = 0, narrower = 0;
    for (const [k, o] of W.S) { const s = S.get(k); if (!s) continue; was += o.path.length - 2; const { roof: _r, ...now } = offGround(s) || offGround(o) ? { ...s, ...flags(o, s) } : { ...s }; if (now.tunnel === false && !('tunnel' in o)) delete now.tunnel; if (JSON.stringify(o.parts) !== JSON.stringify(s.parts)) { if (oneWay(s) && oneWay(o) && wide(s) < wide(o)) narrower++; else wider++; now.parts = o.parts; } if (JSON.stringify({ ...o, path: 0 }) !== JSON.stringify({ ...now, path: 0 })) other++; if (o.path.length === s.path.length) continue; const A = samplePath(o.path, 12).pts as P2[], B = samplePath(s.path, 24).pts as P2[]; for (let i = 0; i < A.length; i += 3) { const d = off(A[i], B); if (d > far) { far = d; which = k; } } }
    ok(!other, `${city}: ${other} roads changed in more than their bends`);
    ok(!wider, `${city}: ${wider} roads have other lanes than before and aren't one-way ones made narrower`);
    ok(far < 1.56, `${city}: ${which} moved ${far.toFixed(2)} m`);
    console.log(`${city}: bend points ${was} -> ${bends}, farthest move ${far.toFixed(2)} m; ${narrower} one-way roads narrower`);
  }
}
console.log(`roads: ${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
