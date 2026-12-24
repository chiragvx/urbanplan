// Metro stations (public/regions/<city>/metro.json.gz) against the tracks the scene draws: every one above ground has
// its track, sits on it, follows it without a kink, and no building stands in for it; lines and connections hold.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildRail } from '../../src/build/rail';
import { GeomBuilder } from '../../src/build/geom';
import { buildStations, trackAt, type Station } from '../../src/build/station';

let bad = 0, n = 0;
const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; console.log('FAIL', m); } };
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
for (const city of ['pune', 'mumbai']) {
  const dir = path.join('public', 'regions', city), M = gz(path.join(dir, 'metro.json.gz')), G = gz(path.join(dir, 'global.json.gz')), S = M.stations as Station[];
  const rails = G.lines.filter((l: any) => l.kind === 'line' && l.layer === 'metro').map((l: any) => ({ pts: new Float32Array(l.pts), bridge: l.props.bridge === 1, tunnel: l.depth > 3, layer: l.depth < -0.5 ? 1 : 0, service: l.props.service === 1, both: l.props.both === 1, metro: true }));
  const flat = { sample: () => 0, sampleSurface: () => 0 };
  const { decks } = buildRail({ rails } as never, flat as never);
  let far = 0;
  for (const s of S.filter((q) => !q.under)) {
    const t = trackAt(decks, s.x, s.z, s.rot, s.len / 2);
    ok(!!t, `${city}: no track at ${s.name || s.id} ${s.lines}`);
    if (!t) continue;
    const d = Math.min(...t.p.map((p) => Math.hypot(p[0] - s.x, p[2] - s.z)));
    far = Math.max(far, d);
    let turn = 0, step = 0;
    for (let i = 1; i + 1 < t.p.length; i++) {
      const a = Math.atan2(t.p[i][2] - t.p[i - 1][2], t.p[i][0] - t.p[i - 1][0]), b = Math.atan2(t.p[i + 1][2] - t.p[i][2], t.p[i + 1][0] - t.p[i][0]), q = Math.abs(((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      turn = Math.max(turn, q); step = Math.max(step, Math.abs(t.p[i][1] - t.p[i - 1][1]));
    }
    if (turn >= 0.35) for (let i = 1; i < t.p.length; i++) if (process.env.SHOW) console.log(s.name, t.p[i].map((v) => v.toFixed(1)).join(' '));
    ok(turn < 0.35, `${city}: ${s.name} track turns ${(turn * 57).toFixed(0)}° at a point`);
    ok(step < 1.2, `${city}: ${s.name} platform steps ${step.toFixed(1)} m`);
    const gb = new GeomBuilder();
    ok(buildStations(gb, [s], decks, () => 0).length === 1 && gb.pos.every(Number.isFinite), `${city}: ${s.name} builds`);
  }
  for (const s of S.filter((q) => q.under)) ok((s.ent?.length ?? 0) > 0, `${city}: ${s.name} has no entrance`);
  // over hilly ground (a made-up one) every viaduct keeps near its height over it, without steep stretches
  const hill = (x: number, z: number) => 14 * Math.sin(x / 700) + 10 * Math.cos(z / 900), H = buildRail({ rails: rails.filter((r: any) => r.both && r.bridge) } as never, { sample: hill, sampleSurface: hill } as never).decks;
  let hi = 0, lo = 99, steep = 0;
  for (const D of H) for (let k = 0; k < D.ys.length; k++) { const h = D.ys[k] - hill(D.pts[k * 2], D.pts[k * 2 + 1]); hi = Math.max(hi, h); lo = Math.min(lo, h); if (k) steep = Math.max(steep, Math.abs(D.ys[k] - D.ys[k - 1]) / (Math.hypot(D.pts[k * 2] - D.pts[k * 2 - 2], D.pts[k * 2 + 1] - D.pts[k * 2 - 1]) || 1)); }
  ok(H.length > 0 && hi < 13 && lo > 5.5 && steep < 0.06, `${city}: viaducts stand ${lo.toFixed(1)}-${hi.toFixed(1)} m over the ground, up to ${(steep * 100).toFixed(1)}% steep`);
  // each line's viaduct is there all along (the twin tracks merge into one: neither may vanish)
  for (const l of M.lines) {
    const gaps: string[] = [];
    for (let i = 0; i + 3 < l.pts.length; i += 2) { const L = Math.hypot(l.pts[i + 2] - l.pts[i], l.pts[i + 3] - l.pts[i + 1]); for (let d = 0; d < L; d += 60) {
      const x = l.pts[i] + ((l.pts[i + 2] - l.pts[i]) * d) / L, z = l.pts[i + 1] + ((l.pts[i + 3] - l.pts[i + 1]) * d) / L;
      const under = rails.some((r: any) => { if (!r.tunnel) return false; for (let k = 0; k + 3 < r.pts.length; k += 2) { const ax = r.pts[k], az = r.pts[k + 1], dx = r.pts[k + 2] - ax, dz = r.pts[k + 3] - az, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); if (Math.hypot(ax + dx * u - x, az + dz * u - z) < 25) return true; } return false; });
      if (!under && !decks.some((D) => { for (let k = 0; k < D.pts.length; k += 2) if (Math.hypot(D.pts[k] - x, D.pts[k + 1] - z) < 25) return true; return false; })) gaps.push(`${Math.round(x)},${Math.round(z)}`);
    } }
    ok(!gaps.length, `${city}: ${l.name} has no track at ${gaps.length} points: ${gaps.slice(0, 6).join(' ')}`);
  }
  const ids = new Set(S.map((s) => s.id));
  ok(ids.size === S.length, `${city}: ids are unique`);
  for (const l of M.lines) { ok(l.stops.every((i: string) => ids.has(i)) && l.km.length === l.stops.length - 1 && new Set(l.stops).size === l.stops.length, `${city}: ${l.name} stops`); ok(l.km.every((k: number) => k > 0.3 && k < 3), `${city}: ${l.name} distances ${l.km}`); }
  for (const s of S) ok((s.metro ?? []).every((i) => S.find((q) => q.id === i)?.metro?.includes(s.id)), `${city}: ${s.name} changes both ways`);
  // no building left on the platforms
  const stay: string[] = [];
  for (const f of fs.readdirSync(path.join(dir, 'p')).filter((q) => q.endsWith('.json.gz'))) {
    const [i, j] = f.split('.')[0].split('_').map(Number), P = 2048, near = S.filter((s) => s.x > i * P - 120 && s.x < (i + 1) * P + 120 && s.z > j * P - 120 && s.z < (j + 1) * P + 120);
    if (!near.length) continue;
    const h = gz(path.join(dir, 'p', f)), b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', f.replace('.json', '.bin')))), at = (q: string) => h.sections.find((s: any) => s.name === q), u8 = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
    const pts = new Float32Array(u8, at('bldPts').offset, at('bldPts').length), poly = new Uint32Array(u8, at('bldPoly').offset, at('bldPoly').length), st = new Uint32Array(u8, at('bldRingStart').offset, at('bldRingStart').length), ct = new Uint32Array(u8, at('bldRingCount').offset, at('bldRingCount').length);
    h.bldIds.forEach((id: number, k: number) => {
      const r = poly[k * 2], g = pts.slice(st[r] * 2, (st[r] + ct[r]) * 2);
      for (const s of near) if (Math.hypot(g[0] - s.x, g[1] - s.z) < 400) for (const [x, z] of s.under ? s.ent ?? [] : [-0.3, 0, 0.3].map((a) => [s.x + Math.cos(s.rot) * s.len * a, s.z + Math.sin(s.rot) * s.len * a])) {
        let c = false;
        for (let p = 0, q = g.length - 2; p < g.length; q = p, p += 2) if (g[p + 1] > z !== g[q + 1] > z && x < ((g[q] - g[p]) * (z - g[p + 1])) / (g[q + 1] - g[p + 1]) + g[p]) c = !c;
        if (c) { stay.push(`${s.name}: ${id} ${h.bldNames[k]}`); break; }
      }
    });
  }
  ok(!stay.length, `${city}: buildings on the track in ${stay.join('; ')}`);
  console.log(`${city}: ${S.length} stations, farthest from its drawn track ${far.toFixed(1)} m`);
}
console.log(`metro: ${n - bad}/${n} passed`);
process.exit(bad ? 1 : 0);
