// Thinned roads (tools/roads/thin.ts) and the metro on their middle (tools/rail/metro-road.ts): roads still start and end
// at their junctions, have few points and sane curves; each metro is one line, the same on the map and as a viaduct.
// With the city as it was before main roads got one width each at hand (ROADS_WAS, or the local backup): only what that step
// may change did (centre.ts, uniform.ts). Up to then the roads were held to the city before thinning, last at 6a767d3.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { samplePath } from '../../src/doc/ops';
import { fixedIds, signedOff } from '../roads/fixes';

let bad = 0, n = 0;
const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; if (bad < 40) console.log('FAIL', m); } };
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()), hyp = Math.hypot;
type P2 = [number, number];
const off = (p: P2, L: P2[]) => { let b = Infinity; for (let i = 1; i < L.length; i++) { const [ax, az] = L[i - 1], dx = L[i][0] - ax, dz = L[i][1] - az, u = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / (dx * dx + dz * dz || 1e-9))); b = Math.min(b, hyp(p[0] - ax - dx * u, p[1] - az - dz * u)); } return b; };
const read = (dir: string) => { const S = new Map<string, any>(), J = new Map<string, any>(); let twice = 0; for (const f of fs.readdirSync(path.join(dir, 'p')).filter((q) => q.endsWith('.json.gz'))) for (const o of gz(path.join(dir, 'p', f)).objs) { const m = o.kind === 'section' ? S : o.kind === 'junction' ? J : null; if (!m) continue; const was = m.get(o.id); if (was && JSON.stringify(was) !== JSON.stringify(o)) twice++; m.set(o.id, o); } return { S, J, twice }; };
const before = process.env.ROADS_WAS ?? path.join('data', 'raw', 'backup', '2026-12-26-before-step4', 'regions');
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
    const W = read(path.join(before, city)), hand = fixedIds(city), MAIN = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
    const rf = path.join('data', 'removed', `${city}.json`);
    if (fs.existsSync(rf)) { const still = Object.keys(JSON.parse(fs.readFileSync(rf, 'utf8')).objs).filter((id) => S.has(id) || J.has(id)).length; ok(!still, `${city}: ${still} removed perimeter roads are back`); }
    // (what was put right by hand is held to its record instead: npm run roads:fixes -- <city> --check)
    const lost = (a: Map<string, any>, b: Map<string, any>) => [...a.keys()].filter((k) => !b.has(k) && !hand.has(k)).length;
    ok(!lost(W.S, S) && !lost(W.J, J) && !lost(S, W.S) && !lost(J, W.J), `${city}: roads or junctions came or went`);
    const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
    let far = 0, which = '', other = 0, bent = 0, lanes = 0, mine = 0, moved = 0, widths = 0;
    for (const [k, o] of W.J) { const j = J.get(k); if (!j || hand.has(k) || same(o, j)) continue; moved++; if (!same(o, { ...j, x: o.x, z: o.z })) other++; const d = hyp(j.x - o.x, j.z - o.z); if (d > far) { far = d; which = k; } }
    for (const [k, o] of W.S) {
      const s = S.get(k); if (!s || hand.has(k) || same(o, s)) continue;
      if (signedOff(city, o)) mine++;
      if (!same({ ...o, path: 0, parts: 0, widthSrc: 0 }, { ...s, path: 0, parts: 0, widthSrc: 0 })) other++;
      if (!same(o.parts, s.parts)) { widths++; if (!MAIN.includes(s.cls) || !['dp', 'default'].includes(s.widthSrc)) lanes++; } else if (o.widthSrc !== s.widthSrc) other++;
      if (same(o.path, s.path)) continue;
      if (o.path.length !== s.path.length || o.path.some((q: any, i: number) => q.lift !== s.path[i].lift)) { bent++; continue; }
      const A = samplePath(o.path, 12).pts as P2[], B = samplePath(s.path, 24).pts as P2[]; for (let i = 0; i < A.length; i += 3) { const d = off(A[i], B); if (d > far) { far = d; which = k; } }
    }
    ok(!other, `${city}: ${other} roads or junctions changed in more than their place and width`);
    ok(!bent, `${city}: ${bent} roads have other points or heights than before`);
    ok(!lanes, `${city}: ${lanes} small roads have other lanes, or a width without its source`);
    ok(!mine, `${city}: ${mine} signed off roads were changed`);
    // (4 m for a junction; a sharp bend's middle goes a little further as its ends do)
    ok(far < 5, `${city}: ${which} moved ${far.toFixed(2)} m`);
    console.log(`${city}: ${moved} junctions moved, ${widths} pieces of main road with another width, farthest move ${far.toFixed(2)} m`);
  }
}
console.log(`roads: ${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
