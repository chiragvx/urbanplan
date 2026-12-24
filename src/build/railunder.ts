// Which railway bridges need their height: most mapped ones are 15–45 m over a drain, or over a road that dips under the
// tracks, and stay at the level of the ground; those a road or railway on the ground really passes beneath are raised.
import type { TileData } from '../data/tile';

type RailIn = TileData['rails'][number];
/** A road (centre line) that may pass under a railway: its surface against the ground (m) at a point `f` along its piece `i`. */
export interface RoadUnder { pts: ArrayLike<number>; above: (i: number, f: number) => number }

/** a bridge longer than this keeps its height whatever is below: a flyover, or one over a creek */
export const LONG = 150;
/** a road this far below the ground (m) passes under the tracks as they are; one this far above it passes over them */
const SUNK = -3, OVER = 3.5;
const CELL = 64;

/** Off the ground: on a bridge or a layer above. */
export const raised = (r: RailIn) => r.bridge || r.layer > 0;

/** For each railway: is it a bridge that stays near the ground? Bridges end to end count as one. */
export function lowBridges(rails: RailIn[], roads: RoadUnder[]): boolean[] {
  const out = rails.map(() => false), up = rails.map((r, i) => (raised(r) && !r.metro && !r.tunnel && r.deck === undefined && !(r as { zs?: unknown }).zs && r.layer <= 1 ? i : -1)).filter((i) => i >= 0);
  if (!up.length) return out;
  const len = (p: ArrayLike<number>) => { let L = 0; for (let k = 2; k + 1 < p.length; k += 2) L += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]); return L; };
  // end to end
  const root = new Map(up.map((i) => [i, i])), find = (i: number): number => { while (root.get(i) !== i) i = root.get(i)!; return i; }, at = new Map<string, number>();
  for (const i of up) { const p = rails[i].pts; for (const k of [0, p.length - 2]) { const id = `${Math.round(p[k] * 2)},${Math.round(p[k + 1] * 2)}`, o = at.get(id); if (o === undefined) at.set(id, i); else root.set(find(i), find(o)); } }
  const long = new Map<number, number>(), high = new Set<number>();
  for (const i of up) { const c = find(i); long.set(c, (long.get(c) ?? 0) + len(rails[i].pts)); }
  // what crosses them
  const grid = new Map<string, [number, number][]>(), cells = (a: ArrayLike<number>, k: number, f: (id: string) => void) => {
    for (let x = Math.floor(Math.min(a[k], a[k + 2]) / CELL); x <= Math.floor(Math.max(a[k], a[k + 2]) / CELL); x++) for (let z = Math.floor(Math.min(a[k + 1], a[k + 3]) / CELL); z <= Math.floor(Math.max(a[k + 1], a[k + 3]) / CELL); z++) f(`${x},${z}`);
  };
  for (const i of up) for (let k = 0; k + 3 < rails[i].pts.length; k += 2) cells(rails[i].pts, k, (id) => { const l = grid.get(id); if (l) l.push([i, k]); else grid.set(id, [[i, k]]); });
  const cross = (q: ArrayLike<number>, counts: (i: number, k: number, f: number, x: number, z: number) => boolean) => {
    for (let k = 0; k + 3 < q.length; k += 2) cells(q, k, (id) => {
      for (const [i, a] of grid.get(id) ?? []) {
        if (high.has(find(i))) continue;
        const p = rails[i].pts, rx = p[a + 2] - p[a], rz = p[a + 3] - p[a + 1], sx = q[k + 2] - q[k], sz = q[k + 3] - q[k + 1], D = rx * sz - rz * sx;
        if (Math.abs(D) < 1e-9) continue;
        const t = ((q[k] - p[a]) * sz - (q[k + 1] - p[a + 1]) * sx) / D, u = ((q[k] - p[a]) * rz - (q[k + 1] - p[a + 1]) * rx) / D;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && counts(i, k / 2, u, p[a] + rx * t, p[a + 1] + rz * t)) high.add(find(i));
      }
    });
  };
  for (const r of roads) cross(r.pts, (_i, k, f) => { const h = r.above(k, f); return h > SUNK && h < OVER; });
  // (not where a track only joins it: at one of its own ends, on or beside the bridge)
  for (const r of rails) if (!raised(r) && !r.tunnel && !r.metro) { const q = r.pts, n = q.length; cross(q, (_i, _k, _f, x, z) => Math.hypot(q[0] - x, q[1] - z) > 6 && Math.hypot(q[n - 2] - x, q[n - 1] - z) > 6); }
  for (const i of up) { const c = find(i); out[i] = !high.has(c) && long.get(c)! <= LONG; }
  return out;
}
