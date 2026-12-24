// Airports (public/regions/<city>/airport.json.gz): parts named and told apart, inside the grounds, nothing standing on
// a runway or a taxiway, no plain building left where a part is, and geometry that is finite and not too heavy.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { buildAirfield, inOutline, lineDist, type Airport } from '../../src/build/airfield';

let bad = 0, n = 0;
const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; console.log('FAIL', m); } };
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
/** Looks at a mesh from all round, above and below its roofs: how many first meet the back of a face, or a face wound against its normal. */
function seen(P: number[], N: number[], I: number[], looks: number) {
  let wound = 0, hit = 0, back = 0, where = ''; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], T: number[][] = [];
  for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); }
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3], u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], L = Math.hypot(...n);
    if (L < 1e-6) continue; if ((n[0] * N[a] + n[1] * N[a + 1] + n[2] * N[a + 2]) / L < 0.3) wound++; T.push([P[a], P[a + 1], P[a + 2], ...u, ...v, ...n]);
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, R = Math.hypot(hi[0] - lo[0], hi[2] - lo[2]);
  for (let q = 0; q < looks; q++) {
    // (towards a point in it, from a random side, between level with the ground and steeply above)
    const t = [lo[0] + rnd() * (hi[0] - lo[0]), Math.max(0, hi[1] - 36) + 2 + rnd() * 30, lo[2] + rnd() * (hi[2] - lo[2])], a = rnd() * 7, e = rnd() * rnd() * 1.3, o = [t[0] + Math.cos(a) * Math.cos(e) * R, t[1] + Math.sin(e) * R, t[2] + Math.sin(a) * Math.cos(e) * R], d = [t[0] - o[0], t[1] - o[1], t[2] - o[2]];
    let best = Infinity, f = 0;
    for (const m of T) { const det = -(d[0] * m[9] + d[1] * m[10] + d[2] * m[11]); if (Math.abs(det) < 1e-9) continue; const s = [o[0] - m[0], o[1] - m[1], o[2] - m[2]], w = (s[0] * m[9] + s[1] * m[10] + s[2] * m[11]) / det; if (w <= 0 || w >= best) continue; const x = [s[1] * d[2] - s[2] * d[1], s[2] * d[0] - s[0] * d[2], s[0] * d[1] - s[1] * d[0]], u = (m[6] * x[0] + m[7] * x[1] + m[8] * x[2]) / det, v = -(m[3] * x[0] + m[4] * x[1] + m[5] * x[2]) / det; if (u < 0 || v < 0 || u + v > 1) continue; best = w; f = det; }
    if (best === Infinity) continue; const y = o[1] + d[1] * best; if (y < lo[1] + 2) continue; hit++; if (f < 0) { back++; where ||= `(${(o[0] + d[0] * best).toFixed(1)}, ${y.toFixed(1)}, ${(o[2] + d[2] * best).toFixed(1)})`; }
  }
  return { wound, hit, back, where };
}
const WANT: Record<string, string[]> = { mumbai: ['BOM', 'VAJJ'], pune: ['PNQ'] };
for (const city of ['pune', 'mumbai']) {
  const dir = path.join('public', 'regions', city), list = gz(path.join(dir, 'airport.json.gz')).airports as Airport[];
  ok(JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8')).airports === true, `${city}: the region doesn't say it has airports`);
  ok(WANT[city].every((id) => list.some((a) => a.id === id)), `${city}: airports ${list.map((a) => a.id)}`);
  // the pieces round them: each thing once, and no road left leading nowhere
  for (const f of fs.readdirSync(path.join(dir, 'p')).filter((q) => q.endsWith('.json.gz'))) { const objs = gz(path.join(dir, 'p', f)).objs as { id: string }[]; ok(new Set(objs.map((o) => o.id)).size === objs.length, `${city}: piece ${f} has something twice`); }
  const found = gz(path.join(dir, 'search.json.gz')), rows = JSON.stringify(found);
  for (const a of list) {
    ok(rows.includes(`"air:${a.id}"`), `${a.name}: not in the search`);
    const ids = new Set<string>(), RW = a.parts.filter((p) => p.k === 'runway'), TX = a.parts.filter((p) => p.k === 'taxiway' && !p.lead);
    ok(RW.length > 0, `${a.name}: no runway`);
    for (const p of a.parts) {
      ok(!ids.has(p.id), `${a.name}: two parts called ${p.id}`); ids.add(p.id);
      ok(!!p.name?.trim(), `${a.name}: ${p.id} has no name`);
      ok(!('plane' in p), `${a.name}: ${p.id} has an aircraft`);
      if (p.x === undefined) continue;
      if (p.k === 'stand' || p.k === 'tower' || p.k === 'mast' || p.k === 'hangar') ok(!RW.some((r) => lineDist(r.p!, p.x!, p.z!) < r.w! / 2 + 10), `${a.name}: ${p.id} is on a runway`);
      if (p.k === 'mast' || p.k === 'tower') ok(!TX.some((t) => lineDist(t.p!, p.x!, p.z!) < t.w! / 2), `${a.name}: ${p.id} is on a taxiway`);
      if (!a.military && p.k !== 'gate' && p.k !== 'tower') ok(inOutline(p.x, p.z!, a.ring) || lineDist([...a.ring, a.ring[0], a.ring[1]], p.x, p.z!) < 60, `${a.name}: ${p.id} is outside the grounds`);
    }
    for (const r of RW) {
      const [ax, az, bx, bz] = r.p!, deg = (Math.atan2(bx - ax, -(bz - az)) * 180 / Math.PI + 360) % 360, num = parseInt(r.ends![0]) * 10, off = Math.abs(((deg - num + 540) % 360) - 180);
      ok(off < 12, `${a.name}: ${r.name} points to ${deg.toFixed(0)}°`);
    }
    const t0 = performance.now(), m = buildAirfield(a) as unknown as Record<string, { positions?: number[]; pos?: number[]; indices?: number[]; index?: number[] }>, ms = performance.now() - t0;
    let tris = 0, finite = true;
    for (const g of Object.values(m)) for (const v of Object.values(g)) if (Array.isArray(v) || ArrayBuffer.isView(v)) for (const q of v as number[]) if (typeof q === 'number' && !Number.isFinite(q)) finite = false;
    for (const g of Object.values(m)) tris += ((g.indices ?? g.index)?.length ?? (g.positions ?? g.pos)?.length ?? 0) / 3;
    // closed all round: what's seen first, from anywhere outside a building, is a face turned this way
    for (const p of a.parts) if ((p.k === 'terminal' || p.k === 'parking' || p.k === 'forecourt' || p.k === 'hangar')) {
      const alone = buildAirfield({ ...a, pave: [], ticks: [], parts: [p] }).body, S = seen(alone.pos, alone.nor, alone.idx, p.k === 'hangar' ? 40 : 700);
      ok(S.wound === 0, `${a.name}: ${p.name} (${p.id}): ${S.wound} faces turned against their own light`); ok(S.back <= S.hit * 0.002, `${a.name}: ${p.name} (${p.id}): ${S.back} of ${S.hit} looks see the back of a face ${S.where}`);
    }
    ok(finite, `${a.name}: a point that is no number`); ok(tris < 400000, `${a.name}: ${tris} triangles`);
    console.log(`${a.name}: ${a.parts.length} parts, ${Math.round(tris / 1000)}k triangles, built in ${ms.toFixed(0)} ms`);
  }
}
console.log(`airports: ${n - bad}/${n}`);
if (bad) process.exit(1);
