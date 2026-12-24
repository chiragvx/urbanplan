// Finds faults in how a city's roads and junctions come out: steps in height, broken angles, roads over one another.
// It builds the road surfaces piece by piece with the map's own code (src/net/generate.ts), lays a half-metre grid over
// them and compares what is there, so it sees what the eye sees. Changes nothing.
//   npm run roads:faults -- <pune|mumbai> [i,j]      -> data/raw/faults/<city>.json, .csv (one row per place, worst first)
//   npm run roads:faults -- --self                       -> faults planted in a clean crossing must all be found
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Heightfield } from '../../src/geo/heightfield';
import { CityDoc } from '../../src/doc/doc';
import { Compiler } from '../../src/doc/compile';
import { newMeta } from '../../src/doc/format';
import { baseLayers } from '../../src/doc/base';
import { parsePiece, windowPieces, windowTile, type Piece, type RegionManifest } from '../../src/data/region';
import type { Obj } from '../../src/doc/types';

export type Kind = 'step' | 'slope' | 'overlap' | 'cross' | 'kink' | 'tight' | 'fold' | 'spike' | 'sharp' | 'hole' | 'squeezed' | 'touch' | 'width' | 'lanes';
export interface Fault { kind: Kind; x: number; z: number; size: number; score: number; note: string; ids: string[]; names: string[]; cls: string }
const RANK: Record<string, number> = { motorway: 0, trunk: 0, primary: 1, secondary: 2, tertiary: 3, unclassified: 4, residential: 4, living_street: 5, busway: 4, service: 6, track: 7 };
const CELL = 0.5, hyp = Math.hypot, r1 = (v: number) => Math.round(v * 10) / 10;
type P2 = [number, number];

/** The faults inside a rectangle of a built network. */
export function inspect(C: Compiler, doc: CityDoc, rect: number[], draw = true): { faults: Fault[]; pic: (x: number, z: number) => string } {
  const M = C.mesher as any, [X0, Z0, X1, Z1] = rect, W = Math.ceil((X1 - X0) / CELL), Hh = Math.ceil((Z1 - Z0) / CELL), N = W * Hh, out: Fault[] = [];
  const items = [...M.items.values()].filter((it: any) => it.x1 >= X0 && it.x0 <= X1 && it.z1 >= Z0 && it.z0 <= Z1) as any[];
  // who's who: a piece of road belongs to its section; a junction's surface to the junction
  const seg = (k: string) => (k[0] === 's' ? M.geos.get(k.slice(2)) : null), nodesOf = items.map((it) => { const g = seg(it.key); return g ? [g.s.a, g.s.b] : [it.key.slice(2)]; });
  const raised = items.map((it, i) => { const g = seg(it.key); return g ? !!g.s.elevated : (M.nodes.get(nodesOf[i][0])?.lift ?? 0) > 0.25; });
  const itemAt = new Map(items.map((it, i) => [it.key as string, i]));
  const joined = (a: number, b: number) => nodesOf[a].some((n) => nodesOf[b].includes(n));
  const armsAt = (n: string) => (M.ends.get(n) ?? []) as any[];
  const ownersOf = (i: number): string[] => { const g = seg(items[i].key); return g ? [g.s.owner ?? g.s.id] : armsAt(nodesOf[i][0]).map((e) => e.g.s.owner ?? e.g.s.id); };
  const add = (kind: Kind, x: number, z: number, size: number, score: number, note: string, own: string[]) => {
    if (x < X0 || x >= X1 || z < Z0 || z >= Z1) return;
    const ids = [...new Set(own)], secs = ids.map((i) => doc.get(i) as any).filter(Boolean), cls = secs.map((s) => s.cls).sort((a, b) => (RANK[a] ?? 5) - (RANK[b] ?? 5))[0] ?? '';
    // (a fault on a main road counts for more than one on a lane)
    out.push({ kind, x: r1(x), z: r1(z), size: Math.round(size * 100) / 100, score: r1(score * (1.6 - 0.15 * (RANK[cls] ?? 5))), note, ids, names: [...new Set(secs.map((s) => s.name).filter(Boolean))] as string[], cls });
  };

  // ---- the grid: ground roads and raised ones apart, each cell the surface on it and its height ----
  const who = [new Int32Array(N).fill(-1), new Int32Array(N).fill(-1)], ht = [new Float32Array(N), new Float32Array(N)], pave = new Int32Array(N).fill(-1);
  interface Hit { n: number; x: number; z: number; dz: number; flat: number }
  const both = new Map<number, Hit>(), folded = new Map<number, Hit>(), over = new Map<number, Hit>();
  const count = (m: Map<number, Hit>, k: number, c: number, dz: number) => { let h = m.get(k); if (!h) m.set(k, (h = { n: 0, x: 0, z: 0, dz: 0, flat: 0 })); h.n++; h.x += X0 + ((c % W) + 0.5) * CELL; h.z += Z0 + (Math.floor(c / W) + 0.5) * CELL; h.dz = Math.max(h.dz, dz); if (dz < 0.03) h.flat++; };
  const pair = (a: number, b: number) => (a < b ? a * 65536 + b : b * 65536 + a);
  const raster = (P: any, f: (c: number, y: number, up: boolean) => void) => {
    const { pos, idx } = P;
    for (let t = 0; t < idx.length; t += 3) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3, ax = pos[a], az = pos[a + 2], bx = pos[b], bz = pos[b + 2], cx = pos[c], cz = pos[c + 2], D = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
      if (Math.abs(D) < 1e-4) continue;
      const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - X0) / CELL - 0.5)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx, cx) - X0) / CELL - 0.5)), j0 = Math.max(0, Math.ceil((Math.min(az, bz, cz) - Z0) / CELL - 0.5)), j1 = Math.min(Hh - 1, Math.floor((Math.max(az, bz, cz) - Z0) / CELL - 0.5));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = X0 + (i + 0.5) * CELL, z = Z0 + (j + 0.5) * CELL, u = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / D, v = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / D;
        if (u < 0 || v < 0 || u + v > 1) continue;
        f(j * W + i, pos[a + 1] + (pos[b + 1] - pos[a + 1]) * u + (pos[c + 1] - pos[a + 1]) * v, D < 0);
      }
    }
  };
  items.forEach((it, k) => {
    const P = it.layers.asphalt; if (!P) return; const L = raised[k] ? 1 : 0;
    raster(P, (c, y, up) => {
      if (!up) count(folded, k, c, 0.1);
      for (const l of [0, 1]) { const o = who[l][c]; if (o < 0) continue; const dz = Math.abs(ht[l][c] - y); if (o === k) { if (dz > 0.05) count(folded, k, c, dz); } else if (dz < 3.5) count(both, pair(o, k), c, dz); }
      if (who[L][c] < 0 || y > ht[L][c]) { who[L][c] = k; ht[L][c] = y; }
    });
  });
  items.forEach((it, k) => { const P = it.layers.paving; if (P) raster(P, (c, y) => { pave[c] = k; for (const l of [0, 1]) { const o = who[l][c]; if (o >= 0 && o !== k && !joined(o, k) && y > ht[l][c] - 0.02 && y - ht[l][c] < 1.5) count(over, pair(o, k), c, y - ht[l][c]); } }); });

  // ---- surfaces that meet: a step between neighbouring cells of two of them ----
  const steps = new Map<number, Hit & { up: number }>();
  for (let c = 0; c < N; c++) for (const d of [1, W]) {
    const e = c + d; if (e >= N || (d === 1 && c % W === W - 1)) continue;
    for (const l of [0, 1]) for (const m of [0, 1]) {
      const a = who[l][c], b = who[m][e]; if (a < 0 || b < 0 || a === b) continue;
      if (!joined(a, b)) continue;
      if (l !== m && (who[l][e] === a || who[m][c] === b)) continue; // (one runs on beneath the other)
      const dz = Math.abs(ht[l][c] - ht[m][e]); if (dz < 0.12 || dz > 6) continue;
      const k = pair(a, b); let h = steps.get(k); if (!h) steps.set(k, (h = { n: 0, x: 0, z: 0, dz: 0, flat: 0, up: 0 }));
      h.n++; h.x += X0 + ((c % W) + 0.5) * CELL; h.z += Z0 + (Math.floor(c / W) + 0.5) * CELL; h.dz = Math.max(h.dz, dz); h.up += dz;
    }
  }
  for (const [k, h] of steps) if (h.n >= 3) { const a = Math.floor(k / 65536), b = k % 65536, dz = h.up / h.n; if (dz > 0.12) add('step', h.x / h.n, h.z / h.n, dz, 20 + 60 * Math.min(1, dz), `${dz.toFixed(2)} m step along ${(h.n * CELL).toFixed(0)} m where two surfaces meet`, [...ownersOf(a), ...ownersOf(b)]); }

  // ---- surfaces on the same ground ----
  const line = (i: number): P2[] => { const g = seg(items[i].key); return g ? Array.from({ length: g.pts.length / 2 }, (_, q): P2 => [g.pts[q * 2], g.pts[q * 2 + 1]]) : []; };
  const crossing = (a: P2[], b: P2[]): P2 | null => { for (let i = 1; i < a.length; i++) for (let j = 1; j < b.length; j++) { const [p, q, r, s] = [a[i - 1], a[i], b[j - 1], b[j]], d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]); if (Math.abs(d) < 1e-6) continue; const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d; if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; } return null; };
  for (const [k, h] of both) {
    const a = Math.floor(k / 65536), b = k % 65536, m2 = h.n * CELL * CELL, own = [...ownersOf(a), ...ownersOf(b)], x = h.x / h.n, z = h.z / h.n;
    if (m2 < 3) continue;
    const X = !joined(a, b) && crossing(line(a), line(b));
    if (X) { add('cross', X[0], X[1], m2, 70, h.dz < 0.5 ? 'two roads cross on one level with no junction' : `two roads cross only ${h.dz.toFixed(1)} m apart in height`, own); continue; }
    add('overlap', x, z, m2, Math.min(70, 12 + m2 * 0.9) * (joined(a, b) ? 0.8 : 1), `${m2.toFixed(0)} m² covered twice${h.dz > 0.05 ? `, up to ${h.dz.toFixed(2)} m apart in height` : ''}: ${joined(a, b) ? 'arms of one junction' : 'roads that don’t join'}`, own);
  }
  for (const [k, h] of over) { const m2 = h.n * CELL * CELL; if (m2 >= 4) add('overlap', h.x / h.n, h.z / h.n, m2, Math.min(60, 10 + m2 * 0.7), `a footpath lies over ${m2.toFixed(0)} m² of another road`, [...ownersOf(Math.floor(k / 65536)), ...ownersOf(k % 65536)]); }
  for (const [k, h] of folded) { const m2 = h.n * CELL * CELL; if (m2 >= 1) add('fold', h.x / h.n, h.z / h.n, m2, Math.min(60, 18 + m2 * 2), `${m2.toFixed(0)} m² of the surface is folded over itself`, ownersOf(k)); }

  // ---- small holes, asphalt all round ----
  const seen = new Uint8Array(N), stack = new Int32Array(400);
  for (let c = 0; c < N; c++) {
    if (seen[c] || who[0][c] >= 0 || who[1][c] >= 0 || pave[c] >= 0) continue;
    // (only one with road just before it can start a hole)
    if (c % W === 0 || (who[0][c - 1] < 0 && who[1][c - 1] < 0)) continue;
    let n = 1, top = 1, open = false, sx = 0, sz = 0; stack[0] = c; const mark = [c]; seen[c] = 1; const by = new Set<number>();
    while (top && !open) { const q = stack[--top], i = q % W, j = Math.floor(q / W); sx += i; sz += j; if (!i || !j || i === W - 1 || j === Hh - 1) { open = true; break; } for (const e of [q - 1, q + 1, q - W, q + W]) { const o = who[0][e] >= 0 ? who[0][e] : who[1][e]; if (o >= 0) { by.add(o); continue; } if (pave[e] >= 0) { open = true; break; } if (seen[e]) continue; seen[e] = 1; mark.push(e); if (++n > 60 || top >= 395) { open = true; break; } stack[top++] = e; } }
    if (open) { for (const q of mark) seen[q] = 0; seen[c] = 1; continue; }
    if (n >= 3 && by.size > 1) add('hole', X0 + (sx / n + 0.5) * CELL, Z0 + (sz / n + 0.5) * CELL, n * CELL * CELL, 14 + n * 0.6, `a ${(n * CELL * CELL).toFixed(1)} m² hole between surfaces`, [...by].flatMap(ownersOf));
  }

  // ---- lines: bends tighter than the road, kinks, breaks in slope, junctions that don't fit ----
  const inR = (x: number, z: number) => x >= X0 && x < X1 && z >= Z0 && z < Z1;
  const level = (g: any, x: number, z: number) => { const i = Math.floor((x - X0) / CELL), j = Math.floor((z - Z0) / CELL); if (i < 0 || j < 0 || i >= W || j >= Hh) return null; const c = j * W + i, l = g.s.elevated ? 1 : 0; return who[l][c] >= 0 && items[who[l][c]].key === 's:' + g.s.id ? ht[l][c] : null; };
  for (const g of M.geos.values()) {
    const n = g.pts.length / 2, mid = Math.floor(n / 2), s0 = g.trimA, s1 = g.len - g.trimB, own = [g.s.owner ?? g.s.id]; if (!inR(g.pts[mid * 2], g.pts[mid * 2 + 1])) continue;
    const at = (s: number): P2 => { let i = 1; while (i < n - 1 && g.cum[i] < s) i++; const t = (s - g.cum[i - 1]) / (g.cum[i] - g.cum[i - 1] || 1); return [g.pts[i * 2 - 2] + (g.pts[i * 2] - g.pts[i * 2 - 2]) * t, g.pts[i * 2 - 1] + (g.pts[i * 2 + 1] - g.pts[i * 2 - 1]) * t]; };
    // tightest bend that is drawn (over 6 m)
    let R = Infinity, rx = 0, rz = 0;
    for (let s = s0 + 3; s <= s1 - 3; s += 1.5) { const a = at(s - 3), b = at(s), c = at(s + 3), t = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); if (t > 0.05 && 3 / t < R) { R = 3 / t; rx = b[0]; rz = b[1]; } }
    const cw = Math.min(g.t.cwL, g.t.cwR); if (R < cw * 0.95) add('tight', rx, rz, R, 22 + 20 * (1 - R / cw), `bends on a ${R.toFixed(1)} m radius, tighter than half its ${(cw * 2).toFixed(1)} m width`, own);
    // slope along it, every 4 m
    const zs: (number | null)[] = []; for (let s = s0 + 0.5; s < s1; s += 4) { const p = at(s); zs.push(level(g, p[0], p[1])); }
    let bk = 0, bi = 0, st = 0; for (let i = 1; i < zs.length; i++) { const a = zs[i - 1], b = zs[i], c = zs[i + 1]; if (a === null || b === null) continue; st = Math.max(st, Math.abs(b - a) / 4); if (c !== null && c !== undefined) { const v = Math.abs(c - 2 * b + a) / 4; if (v > bk) { bk = v; bi = i; } } }
    if (bk > 0.1 || st > 0.2) { const p = at(s0 + 0.5 + 4 * bi); add('slope', p[0], p[1], Math.max(bk, st), 15 + 120 * Math.min(0.4, Math.max(bk, st * 0.6)), bk > 0.1 ? `slope changes by ${(bk * 100).toFixed(0)}% within 4 m` : `${(st * 100).toFixed(0)}% steep`, own); }
    const want = g.rawA + g.rawB; if (want > g.len * 0.98 && want > 6) { const p = at(g.len / 2), J = [g.s.a, g.s.b].every((q) => ['junction', 'roundabout'].includes(M.kinds.get(q))); if (J) add('squeezed', p[0], p[1], want - g.len, 12 + Math.min(30, (want - g.len) * 1.5), `two junctions ${g.len.toFixed(0)} m apart need ${want.toFixed(0)} m`, own); }
  }
  const cos = Math.cos((8 * Math.PI) / 180);

  // ---- a road that carries on: its width and lanes on one side of the node against the other ----
  const deg = (a: any, b: any) => (Math.acos(Math.max(-1, Math.min(1, a.ux * b.ux + a.uz * b.uz))) * 180) / Math.PI, nameOf = (e: any) => (doc.get(e.g.s.owner ?? e.g.s.id) as any)?.name || '';
  /** the two arms of each road that runs straight on through a node (never one that forks or merges there) */
  const through = (id: string): [any, any][] => {
    if (M.kinds.get(id) === 'roundabout') return [];
    const E = armsAt(id), out: [any, any][] = [];
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
      const a = E[i], b = E[j], t = deg(a, b); if (a.g === b.g || t < 155 || !!a.g.s.elevated !== !!b.g.s.elevated) continue;
      if (E.length > 2 && !(nameOf(a) && nameOf(a) === nameOf(b))) continue;
      if (E.some((c) => c !== a && c !== b && (deg(c, a) < 35 || deg(c, b) < 35))) continue;
      out.push([a, b]);
    }
    return out;
  };
  const wide = (e: any) => e.g.t.cwL + e.g.t.cwR, wOf = new Map<string, number[]>(), sid = (e: any) => (e.g.s.owner ?? e.g.s.id) as string;
  /** traffic lanes left to right as one drives through: +1 along, -1 against, 0 shared; offsets from the centre */
  const lanesOf = (e: any, asIs: boolean) => { const L: { o: number; d: number }[] = []; let o = e.g.t.hwL; for (const p of e.g.t.parts) { if (p.kind === 'lane' || p.kind === 'bus') L.push({ o: o - p.width / 2, d: p.dir }); o -= p.width; } return asIs ? L : L.map((l) => ({ o: -l.o, d: -l.d || 0 })).reverse(); };
  for (const [id, node] of M.nodes as Map<string, any>) for (const [a, b] of through(id)) {
    const wa = wide(a), wb = wide(b), own = [sid(a), sid(b)], J = M.kinds.get(id) === 'junction', dw = Math.abs(wa - wb);
    if (sid(a) !== sid(b)) for (const [e, w] of [[a, wb], [b, wa]] as const) (wOf.get(sid(e)) ?? wOf.set(sid(e), []).get(sid(e))!).push(w);
    if (!inR(node.x, node.z)) continue;
    if (dw >= 3 && Math.max(wa, wb) > Math.min(wa, wb) * 1.25) {
      const room = Math.min(a.g.len, b.g.len) * 0.45, short = !J && room < dw * 5; // (drawn as a 1 : 10 taper where there is room)
      add('width', node.x, node.z, dw, Math.min(60, 10 + dw * 2.2 + (short ? 12 : 0)), `${Math.min(wa, wb).toFixed(1)} m wide on one side, ${Math.max(wa, wb).toFixed(1)} m on the other${J ? ' of a junction' : short ? ', with no room to taper' : ''}`, own);
    }
    const A = lanesOf(a, !a.atA), B = lanesOf(b, b.atA); if (!A.length || !B.length || A.some((l) => !l.d) || B.some((l) => !l.d)) continue;
    const n = (L: typeof A, d: number) => L.filter((l) => l.d === d), one = (L: typeof A) => L.every((l) => l.d === L[0].d);
    if (one(A) && one(B) && A[0].d !== B[0].d) { add('lanes', node.x, node.z, A.length, 45, 'one-way traffic meets head on', own); continue; }
    let gone = 0, shift = 0;
    for (const d of [1, -1]) {
      const p = n(A, d), q = n(B, d), [s, l] = p.length < q.length ? [p, q] : [q, p]; gone = Math.max(gone, l.length - s.length);
      if (!s.length) continue;
      let best = Infinity; for (let k = 0; k + s.length <= l.length; k++) best = Math.min(best, Math.max(...s.map((v, i) => Math.abs(v.o - l[k + i].o)))); shift = Math.max(shift, best);
    }
    if (gone >= 2 || shift > 1.2) { const c = (L: typeof A) => `${n(L, 1).length} + ${n(L, -1).length}`; add('lanes', node.x, node.z, Math.max(gone, shift), Math.min(60, 8 + gone * 7 + shift * 7), gone >= 1 ? `${c(A)} lanes become ${c(B)}${shift > 1.2 ? `, and shift ${shift.toFixed(1)} m sideways` : ''}` : `lanes shift ${shift.toFixed(1)} m sideways`, own); }
  }
  // a short stretch wider or narrower than the road on both sides of it
  for (const s of doc.all('section') as any[]) {
    const W2 = wOf.get(s.id); if (W2?.length !== 2) continue;
    const gs = [] as any[]; for (let k = 0; M.geos.has(`${s.id}~${k}`); k++) gs.push(M.geos.get(`${s.id}~${k}`)); if (!gs.length) continue;
    const len = gs.reduce((v, g) => v + g.len, 0), w = gs[0].t.cwL + gs[0].t.cwR, g = gs[gs.length >> 1], m = (g.pts.length >> 2) * 2; if (len > 150) continue;
    const lo = Math.min(...W2), hi = Math.max(...W2), d = w < lo ? lo - w : w > hi ? w - hi : 0;
    if (d >= 3 && (w < lo ? lo / w : w / hi) > 1.25) add('width', g.pts[m], g.pts[m + 1], d, Math.min(70, 22 + d * 2.5 + (150 - len) / 10), `${w < lo ? 'narrows' : 'widens'} to ${w.toFixed(1)} m for only ${len.toFixed(0)} m, between ${lo.toFixed(1)} m and ${hi.toFixed(1)} m`, [s.id]);
  }

  for (const [id, node] of M.nodes as Map<string, any>) {
    if (!inR(node.x, node.z)) continue;
    const E = armsAt(id), kind = M.kinds.get(id), own = E.map((e) => e.g.s.owner ?? e.g.s.id), J = M.junctions.get(id);
    if (E.length === 2 && kind !== 'junction' && kind !== 'roundabout') { const d = -(E[0].ux * E[1].ux + E[0].uz * E[1].uz); if (d < cos) { const t = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI; add('kink', node.x, node.z, t, 14 + t * 0.8, `the road turns ${t.toFixed(0)}° at a point`, own); } }
    // a bend whose tip is on the point between two pieces of road
    if (E.length === 2 && kind !== 'junction' && kind !== 'roundabout') {
      const out = (e: any, d: number): P2 => { const g = e.g, n = g.pts.length / 2, s = e.atA ? Math.min(g.len, d) : Math.max(0, g.len - d); let i = 1; while (i < n - 1 && g.cum[i] < s) i++; const t = (s - g.cum[i - 1]) / (g.cum[i] - g.cum[i - 1] || 1); return [g.pts[i * 2 - 2] + (g.pts[i * 2] - g.pts[i * 2 - 2]) * t, g.pts[i * 2 - 1] + (g.pts[i * 2 + 1] - g.pts[i * 2 - 1]) * t]; };
      const on = (s: number) => (s < 0 ? out(E[0], -s) : out(E[1], s)), cw = Math.min(...E.map((e) => Math.min(e.g.t.cwL, e.g.t.cwR))), d = -(E[0].ux * E[1].ux + E[0].uz * E[1].uz);
      let R = Infinity, at: P2 = [node.x, node.z];
      // (a kink is told below; here the road does turn smoothly, only too fast)
      if (d >= cos && Math.min(E[0].g.len, E[1].g.len) > 6) for (let s = -3; s <= 3; s += 1.5) { const a = on(s - 3), b = on(s), c = on(s + 3), t = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))); if (t > 0.05 && 3 / t < R) { R = 3 / t; at = b; } }
      if (R < cw * 0.95) add('tight', at[0], at[1], R, 22 + 20 * (1 - R / cw), `bends on a ${R.toFixed(1)} m radius, tighter than half its ${(cw * 2).toFixed(1)} m width`, own);
    }
    if (kind === 'junction' && E.length > 1) for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) { const a = E[i], b = E[j], d = a.ux * b.ux + a.uz * b.uz, t = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI; if (t < 14 && Math.min(a.g.len, b.g.len) > 12 && Math.max(a.trim, b.trim) > 18) add('sharp', node.x, node.z, t, 12 + (14 - t), `two arms leave only ${t.toFixed(0)}° apart, the junction stretches ${Math.max(a.trim, b.trim).toFixed(0)} m`, [a.g.s.owner ?? a.g.s.id, b.g.s.owner ?? b.g.s.id]); }
    if (J?.ring?.length > 3) {
      const Q = (J.ring as P2[]).filter((p, i, a) => { const q = a[(i + 1) % a.length]; return hyp(p[0] - q[0], p[1] - q[1]) > 0.05; }), n = Q.length; let w = 0, wx = 0, wz = 0;
      for (let i = 0; i < n; i++) { const a = Q[(i + n - 1) % n], b = Q[i], c = Q[(i + 1) % n], la = hyp(b[0] - a[0], b[1] - a[1]), lc = hyp(c[0] - b[0], c[1] - b[1]); if (Math.min(la, lc) < 0.6) continue; const t = Math.acos(Math.max(-1, Math.min(1, ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / (la * lc)))); if (t > w) { w = t; wx = b[0]; wz = b[1]; } }
      if (w > 2.35) add('spike', wx, wz, (w * 180) / Math.PI, 16 + (w - 2.35) * 25, `the junction’s edge doubles back by ${((w * 180) / Math.PI).toFixed(0)}°`, own);
    }
    // a dead end on, or a step away from, a road it isn't joined to
    if (kind === 'end' && E.length === 1) {
      const e = E[0], me = itemAt.get('s:' + e.g.s.id) ?? -1, near = new Set<number>();
      if (me >= 0) for (const a of [0.8, 1.6, 2.4]) for (const o of [-0.6, 0, 0.6]) { const i = Math.floor((node.x - e.ux * a - e.uz * o * e.cwL - X0) / CELL), j = Math.floor((node.z - e.uz * a + e.ux * o * e.cwL - Z0) / CELL); if (i < 0 || j < 0 || i >= W || j >= Hh) continue; const c = j * W + i, l = raised[me] ? 1 : 0, k = who[l][c]; if (k >= 0 && k !== me && !joined(k, me) && Math.abs(ht[l][c] - (level(e.g, node.x + e.ux, node.z + e.uz) ?? ht[l][c])) < 2) near.add(k); }
      if (near.size) add('touch', node.x, node.z, 0, 26, 'ends against another road without joining it', [...own, ...[...near].flatMap(ownersOf)]);
    }
  }

  // ---- a small plan of a place: each surface its own grey, by height ----
  const pic = (x: number, z: number) => {
    const R = 32, S: string[] = []; if (!draw) return '';
    const f = (v: number, o: number) => Math.round((v - o + R) * 10) / 10;
    for (const [lay, fill] of [['paving', '#d9d9d5'], ['asphalt', '']] as const) for (const k of items.map((_, i) => i).sort((a, b) => Number(raised[a]) - Number(raised[b]))) {
      const it = items[k], P = it.layers[lay]; if (!P || it.x1 < x - R || it.x0 > x + R || it.z1 < z - R || it.z0 > z + R) continue;
      const D: string[] = []; for (let t = 0; t < P.idx.length; t += 3) { const v = [0, 1, 2].map((q) => P.idx[t + q] * 3), px = v.map((q) => P.pos[q]), pz = v.map((q) => P.pos[q + 2]); if (Math.max(...px) < x - R || Math.min(...px) > x + R || Math.max(...pz) < z - R || Math.min(...pz) > z + R) continue; D.push(`M${f(px[0], x)} ${f(pz[0], z)}L${f(px[1], x)} ${f(pz[1], z)}L${f(px[2], x)} ${f(pz[2], z)}Z`); }
      if (D.length) S.push(`<path d="${D.join('')}" ${fill ? `fill="${fill}"` : `fill="${it.key[0] === 'n' ? '#5d6b7a' : raised[k] ? '#b58a4a' : '#7c8086'}" fill-opacity=".62"`}/>`);
    }
    return S.join('');
  };
  return { faults: out, pic };
}

/** Faults close together are one place to look at. */
export function places(F: Fault[], r = 22) {
  const L: { x: number; z: number; score: number; faults: Fault[] }[] = [];
  for (const f of [...F].sort((a, b) => b.score - a.score)) {
    const p = L.find((q) => hyp(q.x - f.x, q.z - f.z) < r);
    if (!p) L.push({ x: f.x, z: f.z, score: f.score, faults: [f] });
    else { const same = p.faults.filter((q) => q.kind === f.kind).length; p.faults.push(f); p.score += f.score * (same ? 0.15 / same : 0.35); }
  }
  return L.sort((a, b) => b.score - a.score);
}

// ---------------- the report: the worst of each kind, with a plan of each ----------------
export const SAY: Record<Kind, [string, string]> = {
  step: ['Height steps', 'Two surfaces meet at different heights'], slope: ['Slope breaks', 'The road pitches up or down suddenly'], overlap: ['Overlaps', 'Two surfaces cover the same ground'], cross: ['Crossings with no junction', 'Roads cross on one level without joining'],
  kink: ['Kinks', 'The road turns at a point'], tight: ['Too-tight bends', 'The bend is tighter than the road is wide'], fold: ['Folded surfaces', 'A surface doubles over itself'], spike: ['Spiked junctions', 'The junction’s edge doubles back'], sharp: ['Very sharp forks', 'Two arms leave almost side by side'],
  hole: ['Holes', 'Bare ground inside a junction'], squeezed: ['Junctions too close', 'Two junctions need more room than there is between them'], touch: ['Loose ends', 'A road ends against another without joining'],
  width: ['Sudden width changes', 'The road is a lane or more wider or narrower from one stretch to the next'], lanes: ['Uneven lanes', 'Lanes stop, appear, turn against each other or shift sideways where the road carries on'],
};
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function writeReport(city: string, L: any[], file: string, url: (p: any) => string) {
  const name = city[0].toUpperCase() + city.slice(1), n: Record<string, number> = {}, kinds = Object.keys(SAY) as Kind[];
  for (const p of L) for (const k of new Set(p.faults.map((f: Fault) => f.kind))) n[k as string] = (n[k as string] ?? 0) + 1;
  const card = (p: any, r: number) => `<a class="c" href="${url(p)}" target="_blank"><svg viewBox="0 0 64 64">${p.pic}${p.faults.slice(0, 12).map((f: Fault) => `<circle cx="${r1(f.x - p.x + 32)}" cy="${r1(f.z - p.z + 32)}" r="1.6"/>`).join('')}</svg><b>${esc(p.faults[0].names.join(' / ') || 'Unnamed road')}</b><span>${esc(p.faults[0].note)}</span><i>#${r}${p.faults.length > 1 ? `, ${p.faults.length} faults here` : ''}</i></a>`;
  const sect = kinds.filter((k) => n[k]).sort((a, b) => Number(a === 'squeezed') - Number(b === 'squeezed') || n[b] - n[a]).map((k) => { const l = L.map((p, i) => [p, i + 1] as const).filter(([p]) => p.faults[0].kind === k && p.pic).slice(0, 12); return `<h2 id="${k}">${SAY[k][0]} <small>${n[k].toLocaleString('en-IN')} places</small></h2><p>${SAY[k][1]}</p><div class="g">${l.map(([p, i]) => card(p, i)).join('')}</div>`; }).join('');
  fs.writeFileSync(file, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}: road faults</title><style>body{font:15px/1.45 system-ui,sans-serif;margin:32px auto;max-width:1160px;padding:0 20px;color:#16181b;background:#fff}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 0}small{font-weight:400;color:#6b7075}p{margin:4px 0 12px;color:#50555a}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}.c{display:flex;flex-direction:column;gap:3px;color:inherit;text-decoration:none;border:1px solid #dcdcd8;border-radius:8px;padding:8px}.c:hover{border-color:#16181b}svg{width:100%;aspect-ratio:1;background:#eef0e6;border-radius:4px;overflow:hidden}circle{fill:none;stroke:#d92d20;stroke-width:.7}span{font-size:13px}i{font-style:normal;font-size:12px;color:#6b7075}nav a{margin-right:14px;color:inherit}</style><h1>${name}: road faults</h1><p>${L.filter((p) => !p.quiet).length.toLocaleString('en-IN')} places with a fault to see, and ${L.filter((p) => p.quiet).length.toLocaleString('en-IN')} more where junctions are only too close together. The worst of each kind are shown; the .csv beside this page lists all. Each picture is 64 m across, north up: roads grey, junctions blue-grey, raised roads brown, faults ringed in red. A click opens the place on the live map.</p><nav>${kinds.filter((k) => n[k]).map((k) => `<a href="#${k}">${SAY[k][0]}</a>`).join('')}</nav>${sect}</html>`);
}

// ---------------- a city, piece by piece ----------------
function pieceFaults(city: string, one: boolean) {
  const dir = path.join('public', 'regions', city), M: RegionManifest = JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8')), cache = new Map<string, Piece>();
  const G = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'global.json.gz'))).toString());
  const piece = (i: number, j: number) => { const k = `${i}_${j}`; if (!cache.has(k)) { if (cache.size > 24) cache.delete(cache.keys().next().value!); const b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.bin.gz'))); cache.set(k, parsePiece({ json: zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.json.gz'))).toString(), bin: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer })); } return cache.get(k)!; };
  return (i: number, j: number) => {
    const list = windowPieces(M, i, j), T = windowTile(M, i, j, new Map(list.map(([a, b]) => [`${a}_${b}`, piece(a, b)])));
    const hf = new Heightfield(T.terrain.n, T.terrain.cell, T.terrain.heights, { base: M.base, ox: T.ox, oz: T.oz }), P = M.piece, rect = [i * P, j * P, (i + 1) * P, (j + 1) * P], PAD = 160;
    const base = new Map<string, Obj>(); for (const o of [...G.roads, ...baseLayers('')]) base.set(o.id, o);
    const objs = new Map<string, any>(); for (const [a, b] of list) for (const o of piece(a, b).objs) if (o.kind === 'section' || o.kind === 'junction') objs.set(o.id, o);
    for (const o of objs.values()) if (o.kind === 'section') { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const q of o.path) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); } if (x1 < rect[0] - PAD || x0 > rect[2] + PAD || z1 < rect[1] - PAD || z0 > rect[3] + PAD || !objs.has(o.a) || !objs.has(o.b)) continue; base.set(o.id, o); base.set(o.a, objs.get(o.a)); base.set(o.b, objs.get(o.b)); }
    const doc = new CityDoc(base, newMeta(M.id, M.fingerprint, 'faults')), C = new Compiler(doc, hf); C.full();
    const { faults, pic } = inspect(C, doc, rect), L = places(faults), n = new Map<string, number>();
    // (pictures for the worst of each kind only)
    return { places: L.map((p) => { const k = p.faults[0].kind, c = (n.get(k) ?? 0) + 1; n.set(k, c); return { ...p, pic: c <= (one ? 12 : 3) ? pic(p.x, p.z) : '' }; }), roads: doc.ids('section').size };
  };
}

// ---------------- planted faults ----------------
function self() {
  const lane = (n: number) => [...Array(n).fill({ kind: 'lane', width: 3.5, dir: 1 }), ...Array(n).fill({ kind: 'lane', width: 3.5, dir: -1 })];
  const J = (id: string, x: number, z: number, lift = 0) => ({ kind: 'junction', id, x, z, lift, signals: false });
  const S = (id: string, a: any, b: any, more: any = {}, via: any[] = []) => { const p = [a, ...via, b], path = p.map((q, i) => { const n = p[i + 1], w = p[i - 1]; return { x: q.x, z: q.z, ix: w ? (w.x - q.x) / 3 : 0, iz: w ? (w.z - q.z) / 3 : 0, ox: n ? (n.x - q.x) / 3 : 0, oz: n ? (n.z - q.z) / 3 : 0, lift: q.lift ?? 0 }; }); return { kind: 'section', id, a: a.id, b: b.id, path, parts: lane(1), cls: 'residential', name: id, road: 'r', surface: 'asphalt', bridge: 'none', deck: 0, elevated: false, viaduct: false, wayIds: [1], widthSrc: 'osm', ...more }; };
  const run = (objs: any[]) => { const n = 65, hf = new Heightfield(n, 8, new Float32Array(n * n).fill(10), { base: 0, ox: 0, oz: 0 } as never), base = new Map<string, Obj>(baseLayers('').map((o) => [o.id, o])); base.set('r', { kind: 'road', id: 'r', name: '', cls: 'residential', parts: lane(1) } as never); for (const o of objs) base.set(o.id, o); const doc = new CityDoc(base, newMeta('t', 't', 't')), C = new Compiler(doc, hf); C.full(); return new Set(inspect(C, doc, [-200, -200, 200, 200], false).faults.map((f) => f.kind)); };
  const c = J('c', 0, 0), w = J('w', -90, 0), e = J('e', 90, 0), n = J('n', 0, -90), s = J('s', 0, 90), cross = [c, w, e, n, s, S('W', w, c), S('E', c, e), S('N', n, c), S('S', c, s)];
  const p = J('p', 60, -70), q = J('q', 60, 70), t = J('t', 40, 60), u = J('u', 40, 5.5), v = J('v', 80, 60), k = J('k', -90, -60), m = J('m', -40, -60), l = J('l', 5, -78), d = J('d', 9, 0), d2 = J('d2', 40, 0), ow = (dir: number) => Array(2).fill({ kind: 'lane', width: 3.5, dir }), y = J('y', 9, 70);
  const T: [string, Kind | null, any[]][] = [
    ['a clean crossing', null, cross],
    ['a road over another with no junction', 'cross', [...cross, p, q, S('X', p, q)]],
    ['a road along another', 'overlap', [...cross, J('g', 20, 4), J('h', 85, 4), S('Y', J('g', 20, 4), J('h', 85, 4))]],
    ['a dead end against a road', 'touch', [...cross, t, u, S('D', t, u)]],
    ['a corner at a point', 'kink', [...cross, k, m, l, S('K', k, l, {}, [m])]],
    ['two junctions on top of each other', 'squeezed', [c, w, e, n, s, d, y, S('W', w, c), S('M', c, d), S('E', d, e), S('N', n, c), S('Z', d, y)]],
    ['a road twice as wide past a point', 'width', [w, c, e, S('W', w, c), S('E', c, e, { parts: lane(2) })]],
    ['a short narrow stretch', 'width', [w, c, d2, e, S('W', w, c, { parts: lane(2) }), S('M', c, d2), S('E', d2, e, { parts: lane(2) })]],
    ['one-way roads head on', 'lanes', [w, c, e, S('W', w, c, { parts: ow(1) }), S('E', c, e, { parts: ow(-1) })]],
    ['lanes that shift sideways', 'lanes', [w, c, e, S('W', w, c, { parts: lane(1) }), S('E', c, e, { parts: [{ kind: 'lane', width: 3.5, dir: 1 }, { kind: 'median', width: 4, dir: 0 }, { kind: 'lane', width: 3.5, dir: -1 }] })]],
    ['the same road drawn from both ends', null, [w, c, e, S('W', w, c, { parts: lane(2) }), S('E', e, c, { parts: lane(2) })]],
    ['a hairpin tighter than the road', 'tight', [...cross, v, J('o', 84, 60), { ...S('H', v, J('o', 84, 60)), path: [{ x: 80, z: 60, ix: 0, iz: 0, ox: 0, oz: 12, lift: 0 }, { x: 82, z: 92, ix: -2.6, iz: 0, ox: 2.6, oz: 0, lift: 0 }, { x: 84, z: 60, ix: 0, iz: 12, ox: 0, oz: 0, lift: 0 }] }]],
  ];
  let bad = 0; for (const [name, kind, objs] of T) { const F = run(objs), ok = kind ? F.has(kind) : !F.size; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${[...F].join(', ') || 'nothing found'}`); }
  // a step: a junction's surface pushed up after it is built
  { const n2 = 65, hf = new Heightfield(n2, 8, new Float32Array(n2 * n2).fill(10), { base: 0, ox: 0, oz: 0 } as never), base = new Map<string, Obj>(baseLayers('').map((o) => [o.id, o])); base.set('r', { kind: 'road', id: 'r', name: '', cls: 'residential', parts: lane(1) } as never); for (const o of cross) base.set(o.id, o as never); const doc = new CityDoc(base, newMeta('t', 't', 't')), C = new Compiler(doc, hf); C.full(); const P = (C.mesher as any).items.get('n:c').layers.asphalt.pos; for (let i = 1; i < P.length; i += 3) P[i] += 0.3; const F = inspect(C, doc, [-200, -200, 200, 200], false).faults.filter((f) => f.kind === 'step'), ok = F.length > 0 && Math.abs(F[0].size - 0.3) < 0.05; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} a junction 0.30 m too high: ${F.map((f) => f.note)[0] ?? 'nothing found'}`); }
  return bad;
}

if (!isMainThread) {
  const f = pieceFaults(workerData.city, workerData.one);
  parentPort!.on('message', (m: [number, number] | null) => { if (!m) process.exit(0); let r: unknown; try { r = f(m[0], m[1]); } catch (e) { r = { error: String((e as Error).stack) }; } parentPort!.postMessage({ at: m, r }); });
} else if (process.argv.includes('--self')) process.exit(self() ? 1 : 0);
else {
  const city = process.argv[2] ?? 'pune', one = process.argv[3]?.split(',').map(Number), M = JSON.parse(fs.readFileSync(path.join('public', 'regions', city, 'region.json'), 'utf8')), t0 = Date.now();
  const todo: [number, number][] = one ? [[one[0], one[1]]] : M.pieces.map((p: number[]) => [p[0], p[1]] as [number, number]), all: any[] = []; let roads = 0, left = todo.length; const errors: string[] = [];
  const n = Math.min(todo.length, Math.max(1, Math.min(8, os.cpus().length - 6)));
  await new Promise<void>((done) => { for (let k = 0; k < n; k++) { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { city, one: !!one } }), next = () => w.postMessage(todo.shift() ?? null); w.on('message', ({ at, r }: any) => { if (r.error) errors.push(`${at}: ${r.error}`); else { all.push(...r.places); roads += r.roads; } if (!--left) done(); next(); }); w.on('error', (e) => { errors.push(String(e)); if (!--left) done(); }); next(); } });
  // junctions too close together are a cause: with nothing wrong to see there, the place goes to the end of the list
  for (const p of all) p.quiet = p.faults.every((f: Fault) => f.kind === 'squeezed');
  const L = all.sort((a, b) => Number(a.quiet) - Number(b.quiet) || b.score - a.score || a.x - b.x || a.z - b.z), seenN = L.filter((p) => !p.quiet).length;
  const F = M.frame, ll = (x: number, z: number) => [F.lat0 - z / F.kz, F.lon0 + x / F.kx], url = (p: any) => { const [a, o] = ll(p.x, p.z); return `https://urbanplan-seven.vercel.app/map/?region=${city}&at=${a.toFixed(5)},${o.toFixed(5)},19`; };
  const out = path.join('data', 'raw', 'faults'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${city}${one ? '-' + one.join('_') : ''}.json`), JSON.stringify(L.map((p, i) => ({ rank: i + 1, url: url(p), ...p, score: r1(p.score) }))));
  const q = (s: unknown) => `"${String(s).replace(/"/g, '""')}"`;
  fs.writeFileSync(path.join(out, `${city}${one ? '-' + one.join('_') : ''}.csv`), '\ufeffrank,score,worst fault,what,roads,class,all faults,x,z,map\n' + L.map((p, i) => [i + 1, r1(p.score), p.faults[0].kind, q(p.faults[0].note), q(p.faults[0].names.join(' / ')), p.faults[0].cls, q(Object.entries(p.faults.reduce((a: any, f: Fault) => ((a[f.kind] = (a[f.kind] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ')), p.x, p.z, url(p)].join(',')).join('\n'));
  const by: Record<string, number[]> = {}; for (const p of L) for (const f of p.faults) (by[f.kind] ??= []).push(f.score);
  console.log(`${city}: ${seenN} places with faults to see (and ${L.length - seenN} where junctions are only too close) in ${((Date.now() - t0) / 1000).toFixed(0)} s`); console.table(Object.fromEntries(Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([k, v]) => [k, { faults: v.length, 'score over 40': v.filter((s) => s > 40).length }])));
  writeReport(city, L, path.join(out, `${city}${one ? '-' + one.join('_') : ''}.html`), url);
  if (errors.length) { console.log(errors.length, 'pieces failed:', errors.slice(0, 3).join('\n')); process.exitCode = 1; }
}
