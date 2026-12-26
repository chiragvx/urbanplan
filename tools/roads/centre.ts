// Main roads moved to where they fit between the buildings (docs/plans/road-fix.md, step 4), before they get their widths:
// a building is never cut, so a road with a wall close on one side and room on the other moves over, as little as it has to.
// Points and junctions slide; none is added, and a straight road stays straight. Small roads that end on a moved junction
// follow it, and never get closer to a wall than they were. Used by uniform.ts --centre.
import type { SectionObj } from '../../src/doc/types';

/** a point along a road: on which part of its line, how far along that, and the nearest wall and road edge on each side */
export interface Spot { i: number; x: number; z: number; dx: number; dz: number; l: number; r: number; rl: number; rr: number }
export interface In { s: SectionObj; main: boolean; /** half the width it is to have */ hw: number; spots: Spot[] }

/** farthest a road moves (m) */
export const MAX = 4;
/** sideways over along, at most: main roads, small ones */
const LEAN = 1 / 25, LEAN_SMALL = 1 / 6;
const GAP = 0.2, ROUNDS = 400;

interface V { x: number; z: number; free: boolean }
export function centre(roads: In[], fixed: (junction: string) => boolean): { moved: Map<string, SectionObj>; at: Map<string, { x: number; z: number }> } {
  const J = new Map<string, V>(), own = new Map<string, V[]>(), ends = new Set(roads.filter((r) => r.main).flatMap((r) => [r.s.a, r.s.b]));
  const jv = (id: string) => J.get(id) ?? J.set(id, { x: 0, z: 0, free: ends.has(id) && !fixed(id) }).get(id)!;
  for (const { s } of roads) own.set(s.id, s.path.map((_, i) => (i === 0 ? jv(s.a) : i === s.path.length - 1 ? jv(s.b) : { x: 0, z: 0, free: true })));
  /** keep (1-f)·a + f·b within lo..hi along n */
  interface Hold { a: V; b: V; f: number; nx: number; nz: number; lo: number; hi: number; q: number }
  const small: Hold[] = [], main: Hold[] = [];
  const hold = (L: Hold[], a: V, b: V, f: number, nx: number, nz: number, lo: number, hi: number) => { const q = (a.free ? (1 - f) ** 2 : 0) + (b.free ? f * f : 0); if (q > 0.01) L.push({ a, b, f, nx, nz, lo, hi, q }); };
  const slope: { a: V; b: V; nx: number; nz: number; side: number; along: number }[] = [];
  for (const { s, main: big, hw, spots } of roads) {
    const U = own.get(s.id)!;
    for (let i = 1; i < s.path.length; i++) { const p = s.path[i - 1], q = s.path[i], c = Math.hypot(q.x - p.x, q.z - p.z) || 1; if (U[i - 1].free || U[i].free) slope.push({ a: U[i - 1], b: U[i], nx: (q.z - p.z) / c, nz: -(q.x - p.x) / c, side: c * (big ? LEAN : LEAN_SMALL), along: c * 0.3 }); }
    for (const p of spots) {
      const A = s.path[p.i - 1], B = s.path[p.i], ex = B.x - A.x, ez = B.z - A.z, f = Math.max(0, Math.min(1, ((p.x - A.x) * ex + (p.z - A.z) * ez) / (ex * ex + ez * ez || 1))), h = hw + GAP;
      // room to the walls as wide as it is to be; to other roads (and for small roads) no less than there is
      const l = Math.min(p.l - (big ? h : Math.min(h, p.l)), p.rl - Math.min(h, p.rl)), r = Math.min(p.r - (big ? h : Math.min(h, p.r)), p.rr - Math.min(h, p.rr));
      if (l > MAX && r > MAX) continue;
      const mid = (l - r) / 2; hold(big ? main : small, U[p.i - 1], U[p.i], f, p.dz, -p.dx, l + r < 0 ? mid : -r, l + r < 0 ? mid : l);
    }
  }
  const go = (L: Hold[]) => { for (const h of L) { const v = (1 - h.f) * (h.a.x * h.nx + h.a.z * h.nz) + h.f * (h.b.x * h.nx + h.b.z * h.nz), e = v < h.lo ? h.lo - v : v > h.hi ? h.hi - v : 0; if (!e) continue; const k = e / h.q; if (h.a.free) { h.a.x += k * (1 - h.f) * h.nx; h.a.z += k * (1 - h.f) * h.nz; } if (h.b.free) { h.b.x += k * h.f * h.nx; h.b.z += k * h.f * h.nz; } } };
  const all = [...new Set([...J.values(), ...[...own.values()].flat()])].filter((v) => v.free);
  for (let n = 0; n < ROUNDS; n++) {
    if (n < ROUNDS * 0.7) for (const v of all) { v.x *= 0.99; v.z *= 0.99; }
    go(small); go(main);
    for (const v of all) { const d = Math.hypot(v.x, v.z); if (d > MAX) { v.x *= MAX / d; v.z *= MAX / d; } }
    for (const h of slope) {
      const x = h.b.x - h.a.x, z = h.b.z - h.a.z, m = (h.a.free ? 1 : 0) + (h.b.free ? 1 : 0), over = (v: number, lim: number) => (v > lim ? v - lim : v < -lim ? v + lim : 0), en = over(x * h.nx + z * h.nz, h.side) / m, ea = over(-x * h.nz + z * h.nx, h.along) / m;
      if (!en && !ea) continue; const cx = en * h.nx - ea * h.nz, cz = en * h.nz + ea * h.nx; if (h.a.free) { h.a.x += cx; h.a.z += cz; } if (h.b.free) { h.b.x -= cx; h.b.z -= cz; }
    }
  }
  for (const v of all) if (Math.hypot(v.x, v.z) < 0.05) v.x = v.z = 0;

  // the lines: points moved, handles turned with them (both sides of a point alike, so a curve stays one)
  const r2 = (v: number) => Math.round(v * 100) / 100, moved = new Map<string, SectionObj>(), at = new Map<string, { x: number; z: number }>();
  for (const [id, v] of J) if (v.x || v.z) at.set(id, v);
  for (const { s } of roads) {
    const U = own.get(s.id)!; if (!U.some((v) => v.x || v.z)) continue;
    const turn = (i: number, k: number, hx: number, hz: number) => { const p = s.path[i], q = s.path[k]; if (!q || !(hx || hz)) return null; const ax = q.x - p.x, az = q.z - p.z, bx = ax + U[k].x - U[i].x, bz = az + U[k].z - U[i].z; return { a: Math.atan2(ax * bz - az * bx, ax * bx + az * bz), g: Math.hypot(bx, bz) / (Math.hypot(ax, az) || 1) }; };
    const rot = (x: number, z: number, t: { a: number; g: number } | null) => { if (!t) return [x, z]; const c = Math.cos(t.a) * t.g, n = Math.sin(t.a) * t.g; return [r2(x * c - z * n), r2(x * n + z * c)]; };
    moved.set(s.id, { ...s, path: s.path.map((p, i) => {
      const I = turn(i, i - 1, p.ix, p.iz), O = turn(i, i + 1, p.ox, p.oz); if (I && O) I.a = O.a = (I.a + O.a) / 2;
      const [ix, iz] = rot(p.ix, p.iz, I), [ox, oz] = rot(p.ox, p.oz, O); return { ...p, x: r2(p.x + U[i].x), z: r2(p.z + U[i].z), ix, iz, ox, oz };
    }) });
  }
  return { moved, at };
}
