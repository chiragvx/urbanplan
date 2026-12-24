// Railway stations (public/regions/<city>/railway.json.gz) against the tracks the scene draws: platforms beside a track
// and clear of it, level, without kinks; no building over them; footbridges cross them; lines and connections hold.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildRail } from '../../src/build/rail';
import { lowBridges } from '../../src/build/railunder';
import { GeomBuilder } from '../../src/build/geom';
import { buildRailStations, platformFrames } from '../../src/build/railstation';
import type { Station } from '../../src/build/station';

let bad = 0, n = 0;
const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; console.log('FAIL', m); } };
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
for (const city of ['pune', 'mumbai']) {
  const dir = path.join('public', 'regions', city), M = gz(path.join(dir, 'railway.json.gz')), S = M.stations as Station[], metro = new Set(gz(path.join(dir, 'metro.json.gz')).stations.map((s: Station) => s.id));
  const rails = gz(path.join(dir, 'global.json.gz')).lines.filter((l: any) => l.kind === 'line' && l.layer === 'rail').map((l: any) => ({ pts: new Float32Array(l.pts), bridge: l.props.bridge === 1 || l.depth < -0.5, tunnel: l.depth > 3, layer: l.depth < -0.5 ? 1 : 0, service: l.props.service === 1, metro: false }));
  const { decks } = buildRail({ rails } as never, { sample: () => 0, sampleSurface: () => 0 } as never);
  const cell = new Map<string, [number, number][]>();
  for (const l of rails) for (let i = 0; i + 3 < l.pts.length; i += 2) { const L = Math.hypot(l.pts[i + 2] - l.pts[i], l.pts[i + 3] - l.pts[i + 1]), k = Math.max(1, Math.ceil(L)); for (let j = 0; j < k; j++) { const x = l.pts[i] + ((l.pts[i + 2] - l.pts[i]) * j) / k, z = l.pts[i + 1] + ((l.pts[i + 3] - l.pts[i + 1]) * j) / k, q = `${Math.floor(x / 20)},${Math.floor(z / 20)}`; (cell.get(q) ?? cell.set(q, []).get(q)!).push([x, z]); } }
  const near = (x: number, z: number) => { let d = 40; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of cell.get(`${Math.floor(x / 20) + a},${Math.floor(z / 20) + b}`) ?? []) d = Math.min(d, Math.hypot(p[0] - x, p[1] - z)); return d; };
  const lone: string[] = []; // (some platforms are mapped where the tracks aren't, or not yet)
  let plats = 0, on = 0, all = 0, tris = 0, most = 0;
  for (const s of S) {
    const mine = decks.filter((D) => { for (let i = 0; i < D.pts.length; i += 2) if (Math.hypot(D.pts[i] - s.x, D.pts[i + 1] - s.z) < s.len) return true; return false; });
    for (const p of s.plats!) {
      plats++;
      const { F, w } = platformFrames(p, mine, () => 0);
      let beside = 0, over = 0, turn = 0, step = 0;
      F.forEach((f, i) => {
        const L = near(f.x + f.tz * w[i], f.z - f.tx * w[i]), R = near(f.x - f.tz * w[i], f.z + f.tx * w[i]);
        if (Math.min(L, R) < 3.4) beside++;
        if (Math.min(L, R) < 1.2 || near(f.x, f.z) < 1.2) over++;
        all++; if (Math.min(L, R) >= 1.2) on++;
        if (i) { const g = F[i - 1]; turn = Math.max(turn, Math.acos(Math.min(1, g.tx * f.tx + g.tz * f.tz))); step = Math.max(step, Math.abs(f.y - g.y)); }
      });
      const id = `${city}: ${s.name} platform at ${Math.round(F[0].x)},${Math.round(F[0].z)}`;
      if (beside < F.length * 0.5) lone.push(`${s.name} ${beside}/${F.length}`);
      ok(p.up === 1 || over <= F.length * 0.1, `${id} is over a track at ${over} of ${F.length} sections`);
      ok(turn < 0.6, `${id} turns ${(turn * 57).toFixed(0)}° at a point`);
      ok(step < 1.2, `${id} steps ${step.toFixed(1)} m`);
      ok(w.every((v) => v > 0.9 && v < 25), `${id} is ${Math.min(...w).toFixed(1)}–${Math.max(...w).toFixed(1)} m wide each way`);
    }
    for (const b of s.fob!) { const L = Math.hypot(b[2] - b[0], b[3] - b[1]); ok(L > 5 && L < 260, `${city}: ${s.name} footbridge is ${L.toFixed(0)} m`); }
    const gb = new GeomBuilder(); buildRailStations(gb, [s], mine, () => 0);
    ok(gb.vertexCount > 0 && gb.pos.every(Number.isFinite), `${city}: ${s.name} builds`);
    tris += gb.idx.length / 3; most = Math.max(most, gb.idx.length / 3);
    ok((s.metro ?? []).every((i) => metro.has(i)), `${city}: ${s.name} metro stations exist`);
    ok((s.rail ?? []).every((i) => S.find((q) => q.id === i)?.rail?.includes(s.id)), `${city}: ${s.name} is beside both ways`);
  }
  ok(lone.length < plats * 0.12, `${city}: platforms with no track beside: ${lone.join('; ')}`);
  const ids = new Set(S.map((s) => s.id));
  ok(ids.size === S.length && new Set(S.map((s) => s.name)).size === S.length, `${city}: ids and names are unique`);
  for (const l of M.lines) { ok(l.stops.every((i: string) => ids.has(i)) && l.km.length === l.stops.length - 1 && new Set(l.stops).size === l.stops.length, `${city}: ${l.name} stops`); ok(l.km.every((k: number) => k > 0.3 && k < 9), `${city}: ${l.name} distances ${l.km}`); }
  // no building left over a platform's middle (a station of several floors over its tracks may)
  const stay: string[] = [];
  for (const f of fs.readdirSync(path.join(dir, 'p')).filter((q) => q.endsWith('.json.gz'))) {
    const [i, j] = f.split('.')[0].split('_').map(Number), P = 2048, at = S.filter((s) => s.x > i * P - 700 && s.x < (i + 1) * P + 700 && s.z > j * P - 700 && s.z < (j + 1) * P + 700);
    if (!at.length) continue;
    const h = gz(path.join(dir, 'p', f)), b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', f.replace('.json', '.bin')))), u8 = b.buffer.slice(b.byteOffset, b.byteOffset + b.length), sec = (q: string) => h.sections.find((s: any) => s.name === q);
    const pts = new Float32Array(u8, sec('bldPts').offset, sec('bldPts').length), poly = new Uint32Array(u8, sec('bldPoly').offset, sec('bldPoly').length), st = new Uint32Array(u8, sec('bldRingStart').offset, sec('bldRingStart').length), ct = new Uint32Array(u8, sec('bldRingCount').offset, sec('bldRingCount').length);
    h.bldIds.forEach((id: number, k: number) => {
      const r = poly[k * 2], g = pts.subarray(st[r] * 2, (st[r] + ct[r]) * 2);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let p = 0; p < g.length; p += 2) { x0 = Math.min(x0, g[p]); x1 = Math.max(x1, g[p]); z0 = Math.min(z0, g[p + 1]); z1 = Math.max(z1, g[p + 1]); }
      let hit = 0, who = '';
      for (const s of at) for (const q of s.plats!) for (let a = 0; a < q.s.length; a += 3) { const x = q.s[a], z = q.s[a + 1]; if (x < x0 || x > x1 || z < z0 || z > z1) continue; let c = false; for (let p = 0, o = g.length - 2; p < g.length; o = p, p += 2) if (g[p + 1] > z !== g[o + 1] > z && x < ((g[o] - g[p]) * (z - g[p + 1])) / (g[o + 1] - g[p + 1]) + g[p]) c = !c; if (c) { hit++; who = s.name; } }
      if (hit > 2) stay.push(`${who}: ${id} ${h.bldNames[k]} (${hit})`);
    });
  }
  ok(stay.length <= (city === 'mumbai' ? 6 : 0), `${city}: buildings over platforms: ${stay.join('; ')}`);
  console.log(`${city}: ${S.length} stations, ${plats} platforms, ${((on / all) * 100).toFixed(1)}% of their length clear of the rails, ${Math.round(tris / 1000)}k triangles (most ${Math.round(most / 1000)}k); without a track beside: ${lone.join('; ')}; over platforms: ${stay.join('; ') || 'nothing'}`);
}
// bridges on the main lines: near the ground over a drain or a sunk road, up where a road or railway on the ground passes beneath
{
  const R = (x0: number, z0: number, x1: number, z1: number, bridge = false) => ({ pts: new Float32Array([x0, z0, x1, z1]), bridge, tunnel: false, layer: bridge ? 1 : 0, service: false, metro: false });
  const road = (h: number) => ({ pts: [15, -50, 15, 50], above: () => h }), line = [R(-600, 0, 0, 0), R(0, 0, 30, 0, true), R(30, 0, 630, 0)], flat = { sample: () => 0, sampleSurface: () => 0 } as never;
  ok(lowBridges(line, [])[1], 'a short bridge over a drain is low');
  ok(lowBridges(line, [road(-4.1)])[1], 'a bridge over a sunk road is low');
  ok(lowBridges(line, [road(6)])[1], 'a bridge under a flyover is low');
  ok(!lowBridges(line, [road(0)])[1], 'a bridge over a road on the ground is up');
  ok(!lowBridges([...line, R(-20, -40, 60, 40)], [])[1], 'a bridge over another railway is up');
  ok(lowBridges([...line, R(30, 0, 200, 60)], [])[1], 'a track that joins at its end does not raise it');
  ok(!lowBridges([R(0, 0, 100, 0, true), R(100, 0, 200, 0, true)], []).some(Boolean), 'bridges end to end count as one: long, so up');
  const at = (D: { pts: Float32Array; ys: Float32Array }, x: number) => { let k = 0; D.pts.forEach((v, i) => { if (i % 2 === 0 && Math.abs(v - x) < Math.abs(D.pts[k * 2] - x)) k = i / 2; }); return D.ys[k]; };
  const up = buildRail({ rails: line } as never, flat).decks, low = buildRail({ rails: line.map((r, i) => ({ ...r, low: i === 1 })) } as never, flat).decks;
  ok(Math.abs(at(up[1], 15) - 7.5) < 0.01 && Math.abs(at(up[0], 0) - 7.5) < 0.01, 'a raised bridge and the track to it meet at its deck');
  ok(Math.abs(at(up[0], -100) - 4) < 0.1 && Math.abs(at(up[0], -300) - 0.3) < 0.01, 'its approach comes down at 3.5 % and stays on the ground');
  ok(low.every((D) => D.ys.every((y) => Math.abs(y - 0.3) < 0.01)), 'a low bridge leaves the tracks on the ground');
}
console.log(`railway: ${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
