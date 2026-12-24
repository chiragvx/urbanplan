// Roads that OpenStreetMap has in a tunnel under a road or railway on the ground, sunk below it: the bake drew them flat,
// straight through whatever they pass under. Each gets the deepest profile its ramps have room for: down from the
// nearest junction on either side, level under the crossing with a roof over it, and up again. A road or railway on a
// deck above is passed under as it is; passages through buildings stay. Long tunnels run straight between their mouths.
// With no room before the next junction, a small one sinks part of the way and its other roads climb out of it; a bigger
// road is never pulled down. Roads put right by hand are left alone, and a change that leaves a
// place with worse faults than it had isn't made.
//   npm run roads:underpass -- <pune|mumbai> [--dry] [--only id,id]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CityDoc } from '../../src/doc/doc';
import { Compiler } from '../../src/doc/compile';
import { Heightfield } from '../../src/geo/heightfield';
import { newMeta } from '../../src/doc/format';
import { baseLayers } from '../../src/doc/base';
import { anchorsOf, anchorStations, insertAt, levelFlags, pruneSplits, samplePath } from '../../src/doc/ops';
import { inspect } from '../../src/doc/roadfaults';
import { parsePiece, windowPieces, windowTile, type Piece, type RegionManifest } from '../../src/data/region';
import type { Obj, SectionObj } from '../../src/doc/types';
import { City, fixedIds, nearOf, type Objs } from './fixes';

const city = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry'), only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
/** road below the ground, and where its roof begins: a full 5.5 m of headroom, then as in the older city subways */
const DEPTHS = [6.6, 5.6, 4.7, 4.1];
/** how far a junction near one may sink, and a bigger road's (m) */
const SINK = 4.8, SINK_BIG = 0.8;
const RANK: Record<string, number> = { motorway: 0, trunk: 0, primary: 1, secondary: 2, tertiary: 3, busway: 3, unclassified: 4, residential: 4, living_street: 5, service: 6, track: 7 };
const BESIDE = 3, REACH = 260, LONG = 200, hyp = Math.hypot, r2 = (v: number) => Math.round(v * 100) / 100;
type P2 = [number, number];

const dir = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), city), M: RegionManifest = JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8'));
const G = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'global.json.gz'))).toString());

// ---------------- which ways are tunnels ----------------
const tunnels = new Set<number>(), raw = path.join('data', 'raw', 'region', city);
if (!fs.existsSync(raw)) { console.log(`${city}: the OpenStreetMap download (${raw}) isn't here`); process.exit(1); }
for (const f of fs.readdirSync(raw)) if (/^c_.*\.osm$/.test(f)) for (const m of fs.readFileSync(path.join(raw, f), 'utf8').matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) if (m[2].includes('k="highway"') && m[2].includes('k="tunnel" v="yes"')) tunnels.add(+m[1]);

// ---------------- the city in windows, as the editor has it ----------------
const cache = new Map<string, Piece>();
const piece = (i: number, j: number) => { const k = `${i}_${j}`; let p = cache.get(k); if (!p) { if (cache.size > 40) cache.delete(cache.keys().next().value!); const b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.bin.gz'))); p = parsePiece({ json: zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.json.gz'))).toString(), bin: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }, i, j); cache.set(k, p); } return p; };
function windowOf(i: number, j: number, box: number[]) {
  const list = windowPieces(M, i, j), T = windowTile(M, i, j, new Map(list.map(([a, b]) => [`${a}_${b}`, piece(a, b)])));
  const hf = new Heightfield(T.terrain.n, T.terrain.cell, T.terrain.heights, { base: M.base, ox: T.ox, oz: T.oz });
  const base = new Map<string, Obj>(); for (const o of [...G.roads, ...baseLayers('')]) base.set(o.id, o);
  const secs: SectionObj[] = [], js = new Map<string, Obj>();
  for (const [a, b] of list) for (const o of piece(a, b).objs) if (o.kind === 'junction') js.set(o.id, o); else if (o.kind === 'section' && !base.has(o.id)) { const X = o.path.map((q) => q.x), Z = o.path.map((q) => q.z); if (Math.max(...X) > box[0] && Math.min(...X) < box[2] && Math.max(...Z) > box[1] && Math.min(...Z) < box[3]) { base.set(o.id, o); secs.push(o); } }
  for (const s of secs) for (const k of [s.a, s.b]) base.set(k, js.get(k)!);
  const doc = new CityDoc(base, newMeta(M.id, M.fingerprint, 'underpass')), C = new Compiler(doc, hf); C.full();
  return { doc, C, hf };
}
const width = (s: SectionObj) => s.parts.reduce((n, p) => n + p.width, 0) / 2;
const nearest = (L: P2[], x: number, z: number) => { let d = Infinity; for (let i = 1; i < L.length; i++) { const [a, b] = [L[i - 1], L[i]], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, hyp(a[0] + dx * t - x, a[1] + dz * t - z)); } return d; };
const cut = (a: P2, b: P2, p: P2, q: P2) => { const rx = b[0] - a[0], rz = b[1] - a[1], sx = q[0] - p[0], sz = q[1] - p[1], D = rx * sz - rz * sx; if (!D) return null; const t = ((p[0] - a[0]) * sz - (p[1] - a[1]) * sx) / D, u = ((p[0] - a[0]) * rz - (p[1] - a[1]) * rx) / D; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null; };

// ---------------- one underpass ----------------
const done = new Set<string>(), byHand = fixedIds(city), all: Objs = {}, was: Objs = {};
const all0 = new Map<string, SectionObj>();
for (const [i, j] of M.pieces.map((p: number[]) => [p[0], p[1]])) for (const o of piece(i, j).objs) if (o.kind === 'section' && o.wayIds?.some((w) => tunnels.has(w))) all0.set(o.id, o);
interface Row { x: number; z: number; u: number; T: number; tun: boolean; hw: number }
const tally: Record<string, number> = {}, say = (s: SectionObj, what: string, more = '') => { const k = what; tally[k] = (tally[k] ?? 0) + 1; const m = s.path[0]; console.log(`${k.padEnd(12)} ${s.id.padEnd(13)} ${(s.name || s.cls).slice(0, 34).padEnd(34)} ${more} @${m.x.toFixed(0)},${m.z.toFixed(0)}`); };

for (const S0 of all0.values()) {
  if (done.has(S0.id) || (only && !only.includes(S0.id))) continue;
  if (S0.tunnel) { done.add(S0.id); say(S0, 'already'); continue; }
  const X = S0.path.map((q) => q.x), Z = S0.path.map((q) => q.z), cx = (Math.min(...X) + Math.max(...X)) / 2, cz = (Math.min(...Z) + Math.max(...Z)) / 2;
  const { doc, C, hf } = windowOf(Math.floor(cx / M.piece), Math.floor(cz / M.piece), [Math.min(...X) - 600, Math.min(...Z) - 600, Math.max(...X) + 600, Math.max(...Z) + 600]);
  // (what the ones done before it changed)
  const prior = Object.entries(all).filter(([id, o]) => o && doc.get(id)); if (prior.length) { doc.absorb(Object.fromEntries(prior) as never); C.full(); }

  // the run: on from the tunnel both ways, while no other road joins
  const arms = (j: string) => doc.sectionsAt(j), isT = (s: SectionObj) => !!s.wayIds?.some((w) => tunnels.has(w));
  const run: { s: SectionObj; fwd: boolean }[] = [{ s: doc.get<'section'>(S0.id)!, fwd: true }];
  const grow = (end: boolean) => {
    for (let far = 0; far < REACH; ) {
      const e = end ? run[run.length - 1] : run[0], j = e.fwd === end ? e.s.b : e.s.a, A = arms(j);
      if (A.length !== 2 || Math.abs(doc.get<'junction'>(j)!.lift) > 0.25) break;
      const n = A.find((q) => q.id !== e.s.id); if (!n || n.elevated || n.bridge !== 'none' || n.tunnel || run.some((r) => r.s.id === n.id) || byHand.has(n.id)) break;
      const fwd = end ? n.a === j : n.b === j; if (end) run.push({ s: n, fwd }); else run.unshift({ s: n, fwd });
      far = isT(n) ? 0 : far + samplePath(anchorsOf(doc, n), 12).len;
    }
  };
  grow(true); grow(false);
  for (const r of run) if (isT(r.s)) done.add(r.s.id);
  if (run.some((r) => byHand.has(r.s.id))) { say(S0, 'by hand'); continue; }
  const ids = new Set(run.map((r) => r.s.id)), lens = run.map((r) => samplePath(anchorsOf(doc, r.s), 24).len), L = lens.reduce((a, b) => a + b, 0), starts = lens.map((_, i) => lens.slice(0, i).reduce((a, b) => a + b, 0));
  const R: Row[] = [];
  run.forEach((r, i) => { const S = samplePath(anchorsOf(doc, r.s), 24), n = Math.max(2, Math.ceil(lens[i] / 1.5)); for (let k = i ? 1 : 0; k <= n; k++) { const u = (lens[i] * k) / n, l = r.fwd ? u : lens[i] - u; let q = 1; while (q < S.s.length - 1 && S.s[q] < l) q++; const f = (l - S.s[q - 1]) / (S.s[q] - S.s[q - 1] || 1), x = S.pts[q - 1][0] + (S.pts[q][0] - S.pts[q - 1][0]) * f, z = S.pts[q - 1][1] + (S.pts[q][1] - S.pts[q - 1][1]) * f; R.push({ x, z, u: starts[i] + u, T: hf.sample(x, z), tun: isT(r.s), hw: width(r.s) }); } });

  // what's on the ground above it
  interface Over { u0: number; u1: number; name: string; tun: boolean }
  const over: Over[] = [], line = (s: SectionObj): P2[] => samplePath(anchorsOf(doc, s), 12).pts as P2[];
  const meet = (Q: P2[], hw: number, name: string, high: (x: number, z: number) => number, shares: P2[]) => {
    for (let i = 1; i < R.length; i++) for (let k = 1; k < Q.length; k++) {
      const t = cut([R[i - 1].x, R[i - 1].z], [R[i].x, R[i].z], Q[k - 1], Q[k]); if (t === null) continue;
      const x = R[i].x, z = R[i].z; if (high(x, z) > 4.2 || shares.some((p) => hyp(p[0] - x, p[1] - z) < 6)) continue;
      const on = (q: Row) => { const a = R[Math.max(0, R.indexOf(q) - 1)], b = R[Math.min(R.length - 1, R.indexOf(q) + 1)], l = hyp(b.x - a.x, b.z - a.z) || 1, nx = -(b.z - a.z) / l, nz = (b.x - a.x) / l; return [-q.hw, 0, q.hw].some((o) => nearest(Q, q.x + nx * o, q.z + nz * o) < hw); };
      let a = i, b = i; while (a > 0 && R[i].u - R[a - 1].u < 45 && on(R[a - 1])) a--; while (b < R.length - 1 && R[b + 1].u - R[i].u < 45 && on(R[b + 1])) b++;
      over.push({ u0: R[a].u, u1: R[b].u, name, tun: R[i].tun });
    }
  };
  for (const q of doc.all('section')) {
    if (ids.has(q.id) || q.tunnel || isT(q)) continue;
    const Q = line(q), P = anchorsOf(doc, q); if (!Q.some((p) => R.some((r) => Math.abs(r.x - p[0]) < 120 && Math.abs(r.z - p[1]) < 120))) continue;
    // (height of a ramp or deck where it passes over)
    const St = anchorStations(P), high = (x: number, z: number) => { if (!q.elevated) return 0; const S = samplePath(P, 12); let b = 0, bd = Infinity; S.pts.forEach((p, i) => { const d = hyp(p[0] - x, p[1] - z); if (d < bd) { bd = d; b = S.s[i]; } }); let k = 1; while (k < St.length - 1 && St[k] < b) k++; const f = Math.max(0, Math.min(1, (b - St[k - 1]) / (St[k] - St[k - 1] || 1))); return P[k - 1].lift + (P[k].lift - P[k - 1].lift) * f; };
    const shares = run.flatMap((r) => [r.s.a, r.s.b]).filter((j) => j === q.a || j === q.b).map((j) => { const J = doc.get<'junction'>(j)!; return [J.x, J.z] as P2; });
    meet(Q, width(q), q.name || q.cls, high, shares);
  }
  for (const l of G.lines) if ((l.layer === 'rail' || l.layer === 'metro') && l.depth <= 0) { const Q: P2[] = []; for (let i = 0; i < l.pts.length; i += 2) Q.push([l.pts[i], l.pts[i + 1]]); if (Q.some((p, i) => i && R.some((r) => Math.min(p[0], Q[i - 1][0]) - 20 < r.x && Math.max(p[0], Q[i - 1][0]) + 20 > r.x && Math.min(p[1], Q[i - 1][1]) - 20 < r.z && Math.max(p[1], Q[i - 1][1]) + 20 > r.z))) meet(Q, 2.6, 'railway', () => -l.depth, []); }

  // (an ordinary road that crosses the way in, well away from the tunnel: the ramp has to be up by then)
  const inT = R.filter((r) => r.tun), t0 = inT[0].u, t1 = inT[inT.length - 1].u, long = t1 - t0 > LONG && ['motorway', 'trunk', 'primary'].includes(S0.cls);
  let zones = over.filter((o) => o.tun || (o.u1 > t0 - 15 && o.u0 < t1 + 15)).map((o): P2 => [Math.max(0, o.u0 - BESIDE), Math.min(L, o.u1 + BESIDE)]).sort((a, b) => a[0] - b[0]);
  if (!zones.length) { say(S0, 'nothing over'); continue; }
  // crossings close together share a roof
  let Zs: P2[] = []; const join = () => { Zs = []; for (const z of [...zones].sort((p, q) => p[0] - q[0])) { const l = Zs[Zs.length - 1]; if (l && z[0] < l[1] + 25) l[1] = Math.max(l[1], z[1]); else Zs.push([...z]); } };
  join();
  const mouth = (end: boolean) => {
    const e = end ? run[run.length - 1] : run[0], j = e.fwd === end ? e.s.b : e.s.a, n = arms(j).length; if (n < 3) return 1;
    const a = ((C.mesher as any).ends.get(j) ?? []).find((q: any) => q.g.s.owner === e.s.id); return (a?.trim ?? 8) + 1.5;
  };
  let lo = 0, hi = L;
  const bounds = () => { lo = mouth(false); hi = L - mouth(true); for (const o of over) if (!zones.some((z) => o.u0 >= z[0] && o.u1 <= z[1])) { if (o.u1 < Zs[0][0]) lo = Math.max(lo, o.u1 + 2); else if (o.u0 > Zs[Zs.length - 1][1]) hi = Math.min(hi, o.u0 - 2); } };

  // the deepest its ramps have room for
  const Tat = (u: number) => { let i = 1; while (i < R.length - 1 && R[i].u < u) i++; const a = R[i - 1], b = R[i], f = (u - a.u) / (b.u - a.u || 1); return a.T + (b.T - a.T) * f; };
  const under = (u: number) => Zs.some((z) => u >= z[0] && u <= z[1]);
  const Ta = Tat(0), Tb = Tat(L);
  const shape = (D: number, g: number) => R.map((r) => { let z = r.T; if (long) z = Math.min(z, Ta + ((Tb - Ta) * r.u) / L); for (const q of R) if (under(q.u)) z = Math.min(z, q.T - D + g * Math.abs(q.u - r.u)); return z; });
  const fits = (z: number[]) => R.every((r, i) => (r.u > lo && r.u < hi) || r.T - z[i] < 0.3);
  type Side = { s: SectionObj; len: number; ga: number; gb: number };
  /** The rest of it when the ends of the run are still below the ground: junctions sunk, their other roads climbing out. */
let why = ''; const no = (t: string) => { why = t; return null; };
  const spread = (z: number[], g: number) => {
    const ends: [SectionObj, string][] = [], nodes = new Map<string, number>(), sides = new Map<string, Side>(), trim = (j: string, id: string) => ((C.mesher as any).ends.get(j) ?? []).find((q: any) => q.g.s.owner === id)?.trim ?? 6;
    const own = Math.min(...run.map((q) => RANK[q.s.cls] ?? 5)), todo: [string, number][] = [];
    for (const [end, u] of [[false, lo0], [true, hi0]] as const) {
      const e = end ? run[run.length - 1] : run[0], j = e.fwd === end ? e.s.b : e.s.a, J = doc.get<'junction'>(j)!, T = hf.sample(J.x, J.z); let zj = Infinity;
      R.forEach((q, i) => { if (Math.abs(q.u - u) < 1.6) zj = Math.min(zj, z[i]); }); if (zj > T - 0.25) continue;
      if (arms(j).length < 2) return no('dead end'); // (it can't come up at all)
      R.forEach((q, i) => { if (end ? q.u > u : q.u < u) z[i] = Math.min(q.T, zj); }); todo.push([j, zj]);
    }
    while (todo.length) {
      todo.sort((a, b) => a[1] - b[1]); const [j, zj] = todo.shift()!; if (nodes.has(j)) continue;
      const J = doc.get<'junction'>(j)!, down = hf.sample(J.x, J.z) - zj, A = arms(j); nodes.set(j, zj);
      if (down > SINK || J.lift > 0.25 || J.R || nodes.size > 9) return no(down > SINK ? `junction ${down.toFixed(1)} m down` : J.R ? 'roundabout' : nodes.size > 9 ? 'too many junctions' : 'raised junction');
      for (const q of A) {
        if (ids.has(q.id)) continue;
        if (byHand.has(q.id) || (!q.tunnel && (q.elevated || q.bridge !== 'none') && down > 1.5)) return no(`beside ${q.name || q.cls} off the ground`);
        if ((RANK[q.cls] ?? 5) < own && (RANK[q.cls] ?? 5) <= 2 && down > SINK_BIG) return no(`bigger road ${q.name || q.cls}`);
        if (q.tunnel || q.elevated || q.bridge !== 'none') { ends.push([q, j]); continue; } // (its own ramp starts lower)
        const o = q.a === j ? q.b : q.a, len = samplePath(anchorsOf(doc, q), 24).len, O = doc.get<'junction'>(o)!, tj = trim(j, q.id), to = trim(o, q.id), zo = zj + g * Math.max(0, len - tj - to), To = hf.sample(O.x, O.z);
        sides.set(q.id, { s: q, len, ga: trim(q.a, q.id), gb: trim(q.b, q.id) });
        if (zo < To - 0.25) { if (arms(o).length < 2) return no('side road ends too soon'); if (!nodes.has(o)) todo.push([o, zo]); }
      }
    }
    // no other road over a side road that's sunk now
    const out = new Map<string, { len: number; T: number[]; z: number[]; step: number }>();
    for (const { s: q, len, ga, gb } of sides.values()) {
      const S = samplePath(anchorsOf(doc, q), 24), n = Math.max(2, Math.ceil(len / 1.5)), T: number[] = [], zz: number[] = [], XZ: P2[] = [], za = nodes.get(q.a) ?? Infinity, zb = nodes.get(q.b) ?? Infinity;
      for (let k = 0; k <= n; k++) { const l = (len * k) / n; let m = 1; while (m < S.s.length - 1 && S.s[m] < l) m++; const f = (l - S.s[m - 1]) / (S.s[m] - S.s[m - 1] || 1), x = S.pts[m - 1][0] + (S.pts[m][0] - S.pts[m - 1][0]) * f, y = S.pts[m - 1][1] + (S.pts[m][1] - S.pts[m - 1][1]) * f, t = hf.sample(x, y); XZ.push([x, y]); T.push(t); zz.push(Math.min(t, za + g * Math.max(0, l - ga), zb + g * Math.max(0, len - gb - l))); }
      for (const o of doc.all('section')) { if (o.id === q.id || ids.has(o.id) || o.elevated || [o.a, o.b].some((k) => k === q.a || k === q.b)) continue; const Q = line(o); if (!Q.some((p) => Math.abs(p[0] - XZ[0][0]) < len + 60 && Math.abs(p[1] - XZ[0][1]) < len + 60)) continue; for (let a = 1; a < XZ.length; a++) if (T[a] - zz[a] > 0.4) for (let b = 1; b < Q.length; b++) if (cut(XZ[a - 1], XZ[a], Q[b - 1], Q[b]) !== null) return no(`side road ${q.name || q.cls} under ${o.name || o.cls}`); }
      out.set(q.id, { len, T, z: zz, step: len / n });
    }
    return { nodes, out, ends };
  };
  const lo0 = mouth(false), hi0 = L - mouth(true), none = { nodes: new Map<string, number>(), out: new Map<string, { len: number; T: number[]; z: number[]; step: number }>(), ends: [] as [SectionObj, string][] };
  let best: { D: number; g: number; z: number[]; more: NonNullable<ReturnType<typeof spread>> } | null = null;
  const crossed = (z: number[]) => R.some((r, i) => r.T - z[i] > 0.4 && over.some((o) => !zones.some((q) => o.u0 >= q[0] && o.u1 <= q[1]) && r.u > o.u0 && r.u < o.u1));
  for (let go = 0; go < 4 && !best; go++) {
    bounds();
    for (const [g, Ds, wide] of [[0.06, DEPTHS.slice(0, 3), 0], [0.08, DEPTHS, 0], [0.08, DEPTHS.slice(2), 1], [0.11, DEPTHS.slice(1), 0], [0.11, DEPTHS.slice(2), 1]] as [number, number[], number][]) {
      for (const D of Ds) { const z = shape(D, g); if (!wide) { if (fits(z)) best = { D, g, z, more: none }; } else if (!crossed(z)) { const more = spread(z, g); if (more) best = { D, g, z, more }; } if (best) break; }
      if (best) break;
    }
    if (best) break;
    // another road over the ramp: a roof under that one too, the nearest first
    const mid = (Zs[0][0] + Zs[Zs.length - 1][1]) / 2, next = over.filter((o) => !zones.some((z) => o.u0 >= z[0] && o.u1 <= z[1]) && (o.u1 > Zs[0][0] - 70 && o.u0 < Zs[Zs.length - 1][1] + 70)).sort((p, q) => Math.abs(p.u0 - mid) - Math.abs(q.u0 - mid))[0];
    if (!next) break;
    zones.push([Math.max(0, next.u0 - BESIDE), Math.min(L, next.u1 + BESIDE)]); join();
  }
  const room = Math.min(Zs[0][0] - lo, hi - Zs[Zs.length - 1][1]), names = [...new Set(over.filter((o) => zones.some((z) => o.u0 >= z[0] - 1 && o.u1 <= z[1] + 1)).map((o) => o.name))].slice(0, 3).join(', ');
  if (!best) { say(S0, 'no room', `ramp room ${room.toFixed(0)} m, under ${names}: ${why || 'another road crosses the ramp'}`); continue; }
  const wide = best.more.nodes.size > 0;

  // the profile as few points: straight between them, within 12 cm
  const z = best.z.map((v, i) => (v > R[i].T - 0.05 || (!wide && (R[i].u <= lo || R[i].u >= hi)) ? R[i].T : v)), keepAt = new Set([0, R.length - 1]);
  R.forEach((r, i) => { if (i && under(r.u) !== under(R[i - 1].u)) keepAt.add(under(r.u) ? i - 1 : i); if (i && (z[i] < R[i].T) !== (z[i - 1] < R[i - 1].T)) keepAt.add(z[i] < R[i].T ? i - 1 : i); });
  const split = (a: number, b: number) => { let m = -1, d = 0.12; for (let i = a + 1; i < b; i++) { const e = Math.abs(z[a] + ((z[b] - z[a]) * (R[i].u - R[a].u)) / (R[b].u - R[a].u) - z[i]); if (z[i] < R[i].T && e > d) { d = e; m = i; } } if (m > 0) { keepAt.add(m); split(a, m); split(m, b); } };
  { const K = [...keepAt].sort((a, b) => a - b); for (let i = 1; i < K.length; i++) split(K[i - 1], K[i]); }
  const stops = [...keepAt].sort((a, b) => a - b).map((i) => R[i].u), zAt = (u: number) => { let i = 1; while (i < R.length - 1 && R[i].u < u) i++; const f = Math.max(0, Math.min(1, (u - R[i - 1].u) / (R[i].u - R[i - 1].u || 1))); return z[i - 1] + (z[i] - z[i - 1]) * f; };

  const rect = [Math.min(...R.map((r) => r.x)) - 30, Math.min(...R.map((r) => r.z)) - 30, Math.max(...R.map((r) => r.x)) + 30, Math.max(...R.map((r) => r.z)) + 30];
  const count = () => { const F = inspect(C, doc, rect, false).faults.filter((f) => f.kind !== 'squeezed'); return { n: F.length, cross: F.filter((f) => f.kind === 'cross').length, score: F.reduce((a, f) => a + f.score, 0), F }; };
  const before = count(), roof = r2(best.D - 0.1), first: Objs = {}, next: Objs = {};
  doc.transact('Underpass', () => {
    run.forEach((r, i) => {
      const s = doc.get<'section'>(r.s.id)!, len = lens[i], loc = (u: number) => (r.fwd ? u - starts[i] : starts[i] + len - u);
      if (R.every((q, k) => q.u < starts[i] - 0.01 || q.u > starts[i] + len + 0.01 || z[k] >= q.T - 0.05)) return;
      let P = pruneSplits(anchorsOf(doc, s));
      for (const u of stops) { const l = loc(u); if (l < 1.5 || l > len - 1.5 || anchorStations(P).some((x) => Math.abs(x - l) < 1)) continue; P = insertAt(P, l); }
      const at = anchorStations(P), scale = len / (at[at.length - 1] || 1);
      const p = P.map((a, k) => { const u = r.fwd ? starts[i] + at[k] * scale : starts[i] + len - at[k] * scale; const d = r2(zAt(u) - hf.sample(a.x, a.z)); return { ...a, lift: d > -0.05 ? 0 : d }; });
      doc.update(s.id, { path: p, ...levelFlags(p.map((a) => a.lift)), roof });
      for (const [j, l] of [[s.a, p[0].lift], [s.b, p[p.length - 1].lift]] as [string, number][]) if (arms(j).length === 2 && !best!.more.nodes.has(j)) doc.set(j, 'lift', l);
    });
  });
  // the junctions that sank, and their other roads up out of them
  if (wide) doc.transact('Side roads', () => {
    for (const [j, zj] of best!.more.nodes) { const J = doc.get<'junction'>(j)!; doc.set(j, 'lift', r2(zj - hf.sample(J.x, J.z))); }
    for (const [q, j] of best!.more.ends) { const s = doc.get<'section'>(q.id)!, p = anchorsOf(doc, s); doc.update(s.id, { path: p, ...levelFlags(p.map((a) => a.lift)) }); void j; }
    for (const [id, q] of best!.more.out) {
      const n = q.z.length - 1; if (q.z.every((v, k) => v > q.T[k] - 0.05)) continue;
      const keep = new Set([0, n]); q.z.forEach((v, k) => { if (k && (v < q.T[k] - 0.02) !== (q.z[k - 1] < q.T[k - 1] - 0.02)) keep.add(v < q.T[k] - 0.02 ? k - 1 : k); });
      const more = (a: number, b: number) => { let m = -1, d = 0.12; for (let k = a + 1; k < b; k++) { const e = Math.abs(q.z[a] + ((q.z[b] - q.z[a]) * (k - a)) / (b - a) - q.z[k]); if (q.z[k] < q.T[k] - 0.02 && e > d) { d = e; m = k; } } if (m > 0) { keep.add(m); more(a, m); more(m, b); } };
      { const K = [...keep].sort((a, b) => a - b); for (let i = 1; i < K.length; i++) more(K[i - 1], K[i]); }
      const s = doc.get<'section'>(id)!; let P = pruneSplits(anchorsOf(doc, s));
      for (const k of [...keep].sort((a, b) => a - b)) { const l = k * q.step; if (l < 2 || l > q.len - 2 || anchorStations(P).some((x) => Math.abs(x - l) < 1)) continue; P = insertAt(P, l); }
      const at = anchorStations(P), end = at[at.length - 1] || 1, na = best!.more.nodes.get(s.a), nb = best!.more.nodes.get(s.b);
      const p = P.map((a, k) => { const v = (at[k] / end) * n, i = Math.min(n - 1, Math.floor(v)), h = q.z[i] + (q.z[i + 1] - q.z[i]) * (v - i), T = hf.sample(a.x, a.z), z = k === 0 ? na ?? T : k === P.length - 1 ? nb ?? T : h, d = r2(z - T); return { ...a, lift: d > -0.05 ? 0 : d }; });
      doc.update(id, { path: p, ...levelFlags(p.map((a) => a.lift)), roof });
    }
  });
  const changed = [...doc.patch.keys()]; C.update(changed);
  const after = count(), info = `${best.D.toFixed(1)} m, ramps ${(best.g * 100).toFixed(0)} %, room ${room.toFixed(0)}${wide ? `, ${best.more.nodes.size} junctions down to ${Math.max(...[...best.more.nodes].map(([j, zj]) => { const J = doc.get<'junction'>(j)!; return hf.sample(J.x, J.z) - zj; })).toFixed(1)} m` : ''}, faults ${before.n}→${after.n} (${before.score.toFixed(0)}→${after.score.toFixed(0)}), under ${names}`;
  if (process.env.WHY) for (const f of after.F.filter((f) => f.ids.some((i) => ids.has(i)))) console.log('     ', f.kind, f.score, f.note, f.names.join('/'));
  const tracks = over.some((o) => o.name === 'railway'); // (drawn flat through the tracks: worse than any of these)
  if (after.score > before.score + (tracks ? 85 : 15)) { say(S0, 'worse', info); continue; }
  for (const id of changed) { first[id] = doc.base.get(id) as never; next[id] = JSON.parse(JSON.stringify(doc.get(id))); }
  for (const id of changed) { was[id] ??= first[id]; all[id] = next[id]; }
  say(S0, 'sunk', info);
}

console.log(`${city}: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ')}`);
if (!dry && Object.keys(all).length) { const Cy = new City(city), near = nearOf(Cy, was, all), W = Cy.change(all, near); Cy.write(); console.log(`${Object.keys(all).length} roads and junctions written into ${Object.keys(W.pieces).length} pieces`); }
