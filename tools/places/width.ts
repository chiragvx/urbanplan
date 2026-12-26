// One road's typical width and lanes from its pieces, for the pages (tools/places, tools/maps). A divided road can still be
// drawn as two one-way halves for part of its length: a half's width must never pass for the road's.
//  - Mumbai, where the city's outlines were measured along at least a quarter of it: the whole road's width today, edge to edge
//    (`whole`), however it is drawn. Its lanes, and that it is one-way, are said only where most of it is drawn about that
//    wide: a 40 m road drawn as a 7.5 m half hasn't two lanes.
//  - else, a road mostly drawn whole: from its whole pieces only.
//  - else (mostly one-way pieces): from those, as `pair` (each way) or `single` (a one-way street).
import { isOneway, laneCount, totalWidth } from '../../src/doc/xsection';
import { CLASS_RANK, type SectionObj } from '../../src/doc/types';

export type City = 'pune' | 'mumbai';
/** a piece of the road, its line [x,z,…] and the length of it that counts */
export type Piece = { s: SectionObj; pts: number[]; len: number };
export interface Typical { w: number; min: number; max: number; lanes?: number; oneway?: 'pair' | 'single'; whole?: true; narrow: number; used: Piece[] }

const sum = (L: Piece[]) => L.reduce((a, p) => a + p.len, 0);
/**
 * Pieces whose measured width is another road's: a service road along a highway lies inside the highway's outline, so what
 * was measured across it is the highway. Found by a bigger road of another name beside its middle, running the same way,
 * within half that width (a flyover overhead doesn't count: the outline is the ground road's). Call once a city, before the widths are asked for.
 */
const borrowed = new Set<string>();
export function findBorrowed(list: { s: SectionObj; pts: number[] }[]): number {
  borrowed.clear();
  const rank = (s: SectionObj) => CLASS_RANK[s.cls] ?? 9, C = 100, cells = new Map<string, { s: SectionObj; ax: number; az: number; bx: number; bz: number }[]>();
  for (const { s, pts: P } of list) if (rank(s) <= 3 && s.name && !s.tunnel && (s.bridge ?? 'none') === 'none') for (let k = 0; k + 3 < P.length; k += 2) {
    const [ax, az, bx, bz] = P.slice(k, k + 4), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 50)), seen = new Set<string>();
    for (let i = 0; i <= n; i++) { const c = `${Math.floor((ax + ((bx - ax) * i) / n) / C)},${Math.floor((az + ((bz - az) * i) / n) / C)}`; if (!seen.has(c)) { seen.add(c); (cells.get(c) ?? cells.set(c, []).get(c)!).push({ s, ax, az, bx, bz }); } }
  }
  for (const { s, pts: P } of list) {
    if (!s.reserve || P.length < 4) continue;
    search: for (const f of [0.5, 0.25, 0.75]) {
    const m = Math.min(P.length - 4, Math.floor((P.length / 2) * f) * 2), x = (P[m] + P[m + 2]) / 2, z = (P[m + 1] + P[m + 3]) / 2, dx = P[m + 2] - P[m], dz = P[m + 3] - P[m + 1], l = Math.hypot(dx, dz) || 1;
    const cx = Math.floor(x / C), cz = Math.floor(z / C);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of cells.get(`${cx + i},${cz + j}`) ?? []) {
      if (o.s.name === s.name || rank(o.s) >= rank(s)) continue;
      const ex = o.bx - o.ax, ez = o.bz - o.az, L2 = ex * ex + ez * ez; if (!L2) continue;
      if (Math.abs(ex * dx + ez * dz) < 0.94 * l * Math.sqrt(L2)) continue;
      const t = Math.max(0, Math.min(1, ((x - o.ax) * ex + (z - o.az) * ez) / L2));
      if (Math.hypot(o.ax + ex * t - x, o.az + ez * t - z) < s.reserve / 2) { borrowed.add(s.id); break search; }
    }
    }
  }
  // (a road that runs along a bigger one for a third of its measured length or more: all of it, for the bigger road may be
  // up on a flyover, or its name missing, beside the rest)
  const by = new Map<string, { ids: string[]; all: number; of: number }>();
  for (const { s, pts: P } of list) if (s.reserve && s.name) {
    let l = 0; for (let k = 0; k + 3 < P.length; k += 2) l += Math.hypot(P[k + 2] - P[k], P[k + 3] - P[k + 1]);
    const k = `${s.name}|${s.cls}`, e = by.get(k) ?? by.set(k, { ids: [], all: 0, of: 0 }).get(k)!;
    e.ids.push(s.id); e.all += l; if (borrowed.has(s.id)) e.of += l;
  }
  for (const e of by.values()) if (e.of >= e.all / 3) for (const id of e.ids) borrowed.add(id);
  return borrowed.size;
}
export const isBorrowed = (s: SectionObj) => borrowed.has(s.id);
/** its width was measured across the city's outlines, and is its own */
export const isMeasured = (s: SectionObj, city: City) => city === 'mumbai' && !!s.reserve && !borrowed.has(s.id);
/** the width today of the whole road at this piece: measured across the city's outlines in Mumbai, else as drawn */
export const widthAt = (s: SectionObj, city: City) => (isMeasured(s, city) ? Math.max(s.reserve!, totalWidth(s.parts)) : totalWidth(s.parts));

export function median(L: [number, number][]): number {
  const S = [...L].sort((a, b) => a[0] - b[0]), half = S.reduce((a, q) => a + q[1], 0) / 2;
  let t = 0;
  for (const [v, l] of S) { t += l; if (t >= half) return v; }
  return S.length ? S[S.length - 1][0] : 0;
}
function direction(one: Piece[]): 'pair' | 'single' {
  const dir = (P: number[]) => { const dx = P[P.length - 2] - P[0], dz = P[P.length - 1] - P[1], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  const ref = dir([...one].sort((p, q) => q.len - p.len)[0].pts);
  let fwd = 0, bwd = 0;
  for (const p of one) { const d = dir(p.pts); if (d[0] * ref[0] + d[1] * ref[1] >= 0) fwd += p.len; else bwd += p.len; }
  return Math.min(fwd, bwd) >= 0.3 * (fwd + bwd) ? 'pair' : 'single';
}
const commonLanes = (L: Piece[]) => {
  const by = new Map<number, number>();
  for (const p of L) { const n = laneCount(p.s.parts).all; by.set(n, (by.get(n) ?? 0) + p.len); }
  return [...by].sort((p, q) => q[1] - p[1])[0][0];
};

export function typical(list: Piece[], city: City): Typical {
  const L = list.filter((p) => p.len > 0), all = sum(L);
  const one = L.filter((p) => isOneway(p.s.parts)), two = L.filter((p) => !isOneway(p.s.parts));
  const mostly = sum(one) > all / 2, oneway = mostly ? direction(one) : undefined, drawn = mostly ? one : two;
  const measured = L.filter((p) => isMeasured(p.s, city));
  const whole = all > 0 && sum(measured) >= all / 4, used = whole ? measured : drawn;
  const ws = used.map((p) => [whole ? widthAt(p.s, city) : totalWidth(p.s.parts), p.len] as [number, number]), w = median(ws);
  const full = whole ? used.filter((p) => totalWidth(p.s.parts) >= 0.6 * widthAt(p.s, city)) : drawn, known = !whole || sum(full) >= sum(used) / 2;
  return {
    w, min: Math.min(...ws.map((q) => q[0])), max: Math.max(...ws.map((q) => q[0])),
    ...(known ? { lanes: commonLanes(full) } : {}),
    ...(oneway && (!whole || (known && oneway === 'single')) ? { oneway } : {}), ...(whole ? { whole: true as const } : {}),
    narrow: ws.filter(([v]) => v < 0.75 * w).reduce((a, [, l]) => a + l, 0), used,
  };
}
