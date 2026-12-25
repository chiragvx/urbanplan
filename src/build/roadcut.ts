// Buildings and roads that overlap (OSM footprints and road widths don't always agree): only the strip on the road comes
// off the building, along the road's own edge. A small road through the middle of one (a gate, a porch, an arch) goes under
// it, and the building stays whole. A building with a name is never taken away.
import ClipperLib from 'clipper-lib';
import { signedArea } from './geom';
import type { Building } from '../data/tile';
import type { Compiler } from '../doc/compile';
import type { CityDoc } from '../doc/doc';

/** a road's or junction's outline on the ground: a line with half its width, or a ring */
export interface RoadShape { line?: Float32Array; hw?: number; ring?: Float32Array; small: boolean; x0: number; z0: number; x1: number; z1: number }

const CL = ClipperLib as any, S = 1000; // (whole millimetres)
type P = { X: number; Y: number }[];
/** a building stands this far off a road's edge */
const GAP = 0.1;
/** a small road whose middle gets further than this into a building runs through it, and goes under (m) */
const THROUGH = 2;
/** … as does one that would leave less than this of it */
const WHOLE = 0.7;
/** what is left of a building where a main road took the rest, at least (of it, and m²) */
const REST = 0.15, REST_M2 = 10;

/** Roads near a place, square by square. */
export class RoadIndex {
  private cells = new Map<number, RoadShape[]>();
  private static C = 40;
  private key(i: number, j: number) { return (i + 32768) * 65536 + (j + 32768); }
  constructor(shapes: Iterable<RoadShape>) {
    const C = RoadIndex.C;
    for (const s of shapes) for (let i = Math.floor(s.x0 / C); i <= Math.floor(s.x1 / C); i++) for (let j = Math.floor(s.z0 / C); j <= Math.floor(s.z1 / C); j++) {
      const k = this.key(i, j), l = this.cells.get(k); if (l) l.push(s); else this.cells.set(k, [s]);
    }
  }
  in(x0: number, z0: number, x1: number, z1: number): RoadShape[] {
    const C = RoadIndex.C, i0 = Math.floor(x0 / C), i1 = Math.floor(x1 / C), j0 = Math.floor(z0 / C), j1 = Math.floor(z1 / C), out: RoadShape[] = [];
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const s of this.cells.get(this.key(i, j)) ?? []) if (s.x1 > x0 && s.x0 < x1 && s.z1 > z0 && s.z0 < z1 && !out.includes(s)) out.push(s);
    return out;
  }
}

/** shapes of a line or ring, with their extent */
export function roadShape(o: { line?: Float32Array; hw?: number; ring?: Float32Array }, small: boolean): RoadShape {
  const p = o.line ?? o.ring!, m = o.line ? o.hw! + GAP : 0; let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); }
  return { line: o.line, hw: o.hw, ring: o.ring, small, x0: x0 - m, z0: z0 - m, x1: x1 + m, z1: z1 + m };
}

const SMALL = new Set(['service', 'residential', 'unclassified', 'living_street', 'track', 'footway', 'path', 'pedestrian', 'cycleway', 'steps']);
/** The outlines of a document's roads and junctions (touching a box, if given), with which are small (a junction is when all its roads are). */
export function shapesOf(C: Compiler, doc: CityDoc, box?: [number, number, number, number]): RoadShape[] {
  const big = new Set<string>(); for (const s of doc.all('section')) if (!SMALL.has(s.cls)) big.add(s.a).add(s.b);
  const out: RoadShape[] = [];
  for (const it of box ? C.mesher.itemsIn(...box) : C.mesher.items.values()) for (const st of it.stamps) {
    const k = it.key;
    if (!(st.line && st.line.length >= 4) && !(st.ring && st.ring.length >= 6)) continue;
    const own = k[0] === 'n' ? undefined : C.sectionOfCode(st.code), s = own && doc.get<'section'>(own);
    out.push(roadShape(st, k[0] === 'n' ? !big.has(k.slice(2)) : !s || SMALL.has(s.cls)));
  }
  return out;
}

const segDist2 = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number, dx: number, dz: number) => {
  const rx = bx - ax, rz = bz - az, sx = dx - cx, sz = dz - cz, D = rx * sz - rz * sx;
  if (D) { const t = ((cx - ax) * sz - (cz - az) * sx) / D, u = ((cx - ax) * rz - (cz - az) * rx) / D; if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0; }
  const pt = (px: number, pz: number, x: number, z: number, ex: number, ez: number) => { const l = ex * ex + ez * ez, t = l ? Math.max(0, Math.min(1, ((px - x) * ex + (pz - z) * ez) / l)) : 0, a = x + ex * t - px, b = z + ez * t - pz; return a * a + b * b; };
  return Math.min(pt(ax, az, cx, cz, sx, sz), pt(bx, bz, cx, cz, sx, sz), pt(cx, cz, ax, az, rx, rz), pt(dx, dz, ax, az, rx, rz));
};

const inside = (r: Float32Array, x: number, z: number) => { let c = false; for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) { const az = r[i * 2 + 1], bz = r[j * 2 + 1]; if (az > z !== bz > z && x < ((r[j * 2] - r[i * 2]) * (z - az)) / (bz - az) + r[i * 2]) c = !c; } return c; };

/** The part of a road that lies on a building, as Clipper paths; null when they don't touch. */
function strips(r: RoadShape, b: Building, bx0: number, bz0: number, bx1: number, bz1: number): P[] | null {
  const o = b.outer, n = o.length / 2;
  if (r.ring) {
    const g = r.ring, m = g.length / 2; let hit = inside(o, g[0], g[1]) || inside(g, o[0], o[1]);
    for (let i = 0; i < m && !hit; i++) { const j = (i + 1) % m; for (let k = 0; k < n && !hit; k++) { const l = (k + 1) % n; hit = segDist2(g[i * 2], g[i * 2 + 1], g[j * 2], g[j * 2 + 1], o[k * 2], o[k * 2 + 1], o[l * 2], o[l * 2 + 1]) === 0; } }
    if (!hit) return null;
    const p: P = []; for (let i = 0; i < m; i++) p.push({ X: Math.round(g[i * 2] * S), Y: Math.round(g[i * 2 + 1] * S) });
    return [p];
  }
  const L = r.line!, h = r.hw!, w = h + GAP, m = L.length / 2;
  let hit = inside(o, L[0], L[1]);
  const out: P[] = [];
  // runs of the line that come near, each with its two edges
  const run = (a: number, e: number) => {
    const A: P = [], B: P = [];
    for (let i = a; i <= e; i++) {
      const p = Math.max(0, i - 1), q = Math.min(m - 1, i + 1);
      let ux = L[i * 2] - L[p * 2], uz = L[i * 2 + 1] - L[p * 2 + 1], vx = L[q * 2] - L[i * 2], vz = L[q * 2 + 1] - L[i * 2 + 1];
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz); if (lu) { ux /= lu; uz /= lu; } if (lv) { vx /= lv; vz /= lv; }
      if (!lu) { ux = vx; uz = vz; } if (!lv) { vx = ux; vz = uz; }
      let nx = -(uz + vz), nz = ux + vx; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      const k = w / Math.max(0.5, -nx * uz + nz * ux);
      A.push({ X: Math.round((L[i * 2] + nx * k) * S), Y: Math.round((L[i * 2 + 1] + nz * k) * S) }); B.push({ X: Math.round((L[i * 2] - nx * k) * S), Y: Math.round((L[i * 2 + 1] - nz * k) * S) });
    }
    out.push(A.concat(B.reverse()));
  };
  let from = -1;
  for (let i = 0; i + 1 < m; i++) {
    const ax = L[i * 2], az = L[i * 2 + 1], bx = L[i * 2 + 2], bz = L[i * 2 + 3];
    const near = Math.max(ax, bx) + w > bx0 && Math.min(ax, bx) - w < bx1 && Math.max(az, bz) + w > bz0 && Math.min(az, bz) - w < bz1;
    if (near) { if (from < 0) from = i; if (!hit) { const lx = Math.min(ax, bx) - h, hx = Math.max(ax, bx) + h, lz = Math.min(az, bz) - h, hz = Math.max(az, bz) + h; for (let k = 0, l = n - 1; k < n && !hit; l = k++) { const px = o[k * 2], pz = o[k * 2 + 1], qx = o[l * 2], qz = o[l * 2 + 1]; if ((px < lx && qx < lx) || (px > hx && qx > hx) || (pz < lz && qz < lz) || (pz > hz && qz > hz)) continue; hit = segDist2(ax, az, bx, bz, px, pz, qx, qz) < h * h; } } }
    else if (from >= 0) { run(from, i); from = -1; }
  }
  if (from >= 0) run(from, m - 1);
  return hit && out.length ? out : null;
}

/** Does the middle of a road get well inside a building (not only along its wall)? */
function through(r: RoadShape, b: Building, x0: number, z0: number, x1: number, z1: number): boolean {
  if (!r.line) return false;
  const L = r.line, rings = [b.outer, ...b.holes];
  const deep = (x: number, z: number) => {
    if (x < x0 + THROUGH || x > x1 - THROUGH || z < z0 + THROUGH || z > z1 - THROUGH || !inside(b.outer, x, z) || b.holes.some((h) => inside(h, x, z))) return false;
    for (const q of rings) for (let i = 0, n = q.length / 2, j = n - 1; i < n; j = i++) {
      const ax = q[j * 2], az = q[j * 2 + 1], ex = q[i * 2] - ax, ez = q[i * 2 + 1] - az, l = ex * ex + ez * ez, t = l ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l)) : 0, u = ax + ex * t - x, v = az + ez * t - z;
      if (u * u + v * v < THROUGH * THROUGH) return false;
    }
    return true;
  };
  for (let i = 0; i + 3 < L.length; i += 2) {
    const ax = L[i], az = L[i + 1], ex = L[i + 2] - ax, ez = L[i + 3] - az, n = Math.max(1, Math.ceil(Math.hypot(ex, ez)));
    if (Math.max(ax, ax + ex) < x0 || Math.min(ax, ax + ex) > x1 || Math.max(az, az + ez) < z0 || Math.min(az, az + ez) > z1) continue;
    for (let k = 0; k <= n; k++) if (deep(ax + (ex * k) / n, az + (ez * k) / n)) return true;
  }
  return false;
}

const paths = (b: Building): P[] => [b.outer, ...b.holes].filter((r) => r.length >= 6).map((r, i) => { const p: P = []; for (let k = 0; k < r.length; k += 2) p.push({ X: Math.round(r[k] * S), Y: Math.round(r[k + 1] * S) }); if (CL.Clipper.Orientation(p) !== (i === 0)) p.reverse(); return p; });
const areaOf = (p: P) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j].X + p[i].X) * (p[i].Y - p[j].Y); return Math.abs(a) / 2 / S / S; };

interface Part { outer: P; holes: P[]; area: number }
/** a shape less others, in parts; slivers left out */
function less(from: P[], cut: P[]): Part[] {
  const c = new CL.Clipper(), t = new CL.PolyTree(), out: Part[] = [];
  c.AddPaths(from, CL.PolyType.ptSubject, true); c.AddPaths(cut.map((p) => (CL.Clipper.Orientation(p) ? p : p.slice().reverse())), CL.PolyType.ptClip, true);
  // (positive: a courtyard drawn outside its building is nothing, not a building of its own)
  c.Execute(CL.ClipType.ctDifference, t, CL.PolyFillType.pftPositive, CL.PolyFillType.pftNonZero);
  const walk = (node: any) => { for (const o of node.Childs()) {
    const outer: P = o.Contour(), holes: P[] = []; for (const h of o.Childs()) { holes.push(h.Contour()); walk(h); }
    const area = areaOf(outer) - holes.reduce((a, h) => a + areaOf(h), 0); let len = 0; for (let i = 0, j = outer.length - 1; i < outer.length; j = i++) len += Math.hypot(outer[i].X - outer[j].X, outer[i].Y - outer[j].Y) / S;
    if (area > 4 && (area * 2) / len > 0.7) out.push({ outer, holes, area });
  } };
  walk(t);
  return out.sort((a, b) => b.area - a.area);
}
const back = (Q: Part[]): P[] => Q.flatMap((q) => [q.outer, ...q.holes]);
/** a ring without the points a straight wall doesn't need (a road's curve is cut in short straights) */
function ringOf(p: P): Float32Array {
  const n = p.length, keep: number[] = [], OFF = 120;
  // from its farthest corner round, each point as far on as the wall between stays straight
  let s = 0; for (let i = 1; i < n; i++) if (p[i].X + p[i].Y > p[s].X + p[s].Y) s = i;
  const at = (i: number) => p[(s + i) % n];
  for (let i = 0; i < n; ) {
    keep.push(i); const a = at(i); let j = i + 1;
    for (; j < n; j++) {
      const c = at(j + 1), dx = c.X - a.X, dy = c.Y - a.Y, l = Math.hypot(dx, dy); let ok = l > 0 && j - i < 12;
      for (let k = i + 1; ok && k <= j; k++) { const b = at(k); ok = Math.abs((b.X - a.X) * dy - (b.Y - a.Y) * dx) < OFF * l && (b.X - a.X) * dx + (b.Y - a.Y) * dy >= 0 && (b.X - c.X) * dx + (b.Y - c.Y) * dy <= 0; }
      if (!ok) break;
    }
    i = j;
  }
  const q = keep.length < 3 ? p : keep.map(at), o = new Float32Array(q.length * 2);
  q.forEach((v, i) => { o[i * 2] = v.X / S; o[i * 2 + 1] = v.Y / S; });
  return o;
}

/** A building clear of the roads: itself, what is left of it (it may be in parts), or nothing (a main road runs over it). */
export function clearOfRoads(b: Building, roads: RoadIndex): Building[] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; const o = b.outer;
  for (let i = 0; i < o.length; i += 2) { x0 = Math.min(x0, o[i]); x1 = Math.max(x1, o[i]); z0 = Math.min(z0, o[i + 1]); z1 = Math.max(z1, o[i + 1]); }
  const main: P[] = [], small: P[][] = [];
  for (const r of roads.in(x0, z0, x1, z1)) { const s = strips(r, b, x0, z0, x1, z1); if (!s) continue; if (!r.small) main.push(...s); else if (!through(r, b, x0, z0, x1, z1)) small.push(s); }
  if (!main.length && !small.length) return [b];
  const whole = Math.abs(signedArea(o)) - b.holes.reduce((a, h) => a + Math.abs(signedArea(h)), 0);
  let at = paths(b), parts: Part[] | null = null;
  const done = (q: Part[]) => q.map((p) => ({ ...b, outer: ringOf(p.outer), holes: p.holes.map(ringOf) })).filter((p) => p.outer.length >= 6);
  // (nearly always: every strip at once leaves it in one piece, most of it there)
  if (main.length + small.length > 1) { const q = less(at, main.concat(...small)); if (q.length === 1 && q[0].area >= WHOLE * whole) return done(q); }
  if (main.length) {
    const q = less(at, main), rest = q.reduce((a, p) => a + p.area, 0);
    if (rest < Math.max(REST_M2, REST * whole) || (b.name && rest < 0.5 * whole)) { if (!b.name) return []; }
    else { parts = q; at = back(q); }
  }
  for (const s of small) {
    const q = less(at, s), had = parts ? parts.reduce((a, p) => a + p.area, 0) : whole;
    if (!q.length || q.length > (parts ? parts.length : 1) || q[0].area < WHOLE * (parts ? parts[0].area : whole) || q.reduce((a, p) => a + p.area, 0) < WHOLE * had) continue; // (it goes under)
    parts = q; at = back(q);
  }
  if (!parts) return [b];
  return done(parts);
}
