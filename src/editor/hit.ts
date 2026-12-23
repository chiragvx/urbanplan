// Spatial index for picking / snapping in world metres: sections (centre line + half widths), junctions,
// lines (utilities, rail, paths) and buildings. Updated per document change.
import type { CityDoc } from '../doc/doc';
import type { Compiler } from '../doc/compile';
import type { Id, Kind } from '../doc/types';
import { anchorsOf } from '../doc/ops';
import { earthworkBox } from '../doc/terrain';

export interface Pick { kind: Kind; id: Id; d: number; p?: [number, number] }

const CELL = 50;
const key = (i: number, j: number) => i * 100003 + j;

export class HitIndex {
  private cells = new Map<number, Set<Id>>();
  private idCells = new Map<Id, number[]>();

  constructor(readonly doc: CityDoc, readonly C: Compiler) {}

  private bboxOf(id: Id): [number, number, number, number] | null {
    const o = this.doc.get(id);
    if (!o) return null;
    if (o.kind === 'section') { const g = this.C.geo(id); return g ? [g.x0, g.z0, g.x1, g.z1] : null; }
    if (o.kind === 'junction') {
      const r = this.C.junctionRing(id);
      if (!r) return [o.x - 4, o.z - 4, o.x + 4, o.z + 4];
      let x0 = o.x, z0 = o.z, x1 = o.x, z1 = o.z;
      for (const [x, z] of r) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      return [x0, z0, x1, z1];
    }
    if (o.kind === 'earthwork') return earthworkBox(o);
    const pts = o.kind === 'line' ? o.pts : o.kind === 'building' ? o.outer : o.kind === 'region' || o.kind === 'plot' ? o.ring : null;
    if (!pts || pts.length < 2) return null;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]); }
    const pad = o.kind === 'line' ? Math.max(o.size, Number(o.props.len ?? 0)) / 2 + 1 : 0;
    return [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
  }

  private add(id: Id) {
    const b = this.bboxOf(id);
    if (!b) return;
    const ks: number[] = [];
    for (let i = Math.floor(b[0] / CELL); i <= Math.floor(b[2] / CELL); i++) for (let j = Math.floor(b[1] / CELL); j <= Math.floor(b[3] / CELL); j++) {
      const k = key(i, j);
      (this.cells.get(k) ?? this.cells.set(k, new Set()).get(k)!).add(id);
      ks.push(k);
    }
    this.idCells.set(id, ks);
  }

  private remove(id: Id) {
    for (const k of this.idCells.get(id) ?? []) this.cells.get(k)?.delete(id);
    this.idCells.delete(id);
  }

  rebuild() {
    this.cells.clear(); this.idCells.clear();
    for (const k of ['section', 'junction', 'line', 'building', 'region', 'earthwork', 'plot'] as Kind[]) for (const id of this.doc.ids(k)) this.add(id);
  }

  update(ids: Iterable<Id>) {
    for (const id of ids) { this.remove(id); this.add(id); }
  }

  /** Candidate ids whose boxes touch a rectangle. */
  query(x0: number, z0: number, x1: number, z1: number): Set<Id> {
    const out = new Set<Id>();
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++)
      for (const id of this.cells.get(key(i, j)) ?? []) out.add(id);
    return out;
  }

  /** Distance from a point to a section's centre line, the nearest point and its half width there. */
  sectionDist(id: Id, x: number, z: number) {
    const g = this.C.geo(id);
    if (!g) return null;
    let best = Infinity, bp: [number, number] = [0, 0], side = 0, bs = 0;
    const P = g.pts;
    for (let i = 0; i + 3 < P.length; i += 2) {
      const ax = P[i], az = P[i + 1], dx = P[i + 2] - ax, dz = P[i + 3] - az;
      const L2 = dx * dx + dz * dz || 1e-9;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz);
      if (d < best) { best = d; bp = [px, pz]; side = dx * (z - az) - dz * (x - ax); bs = g.cum[i / 2] + (g.cum[i / 2 + 1] - g.cum[i / 2]) * t; }
    }
    // left of a→b (screen: x east, z south) is the negative cross side
    const hw = side < 0 ? g.t.hwL : g.t.hwR;
    return { d: best, p: bp, hw, left: side < 0, s: bs };
  }

  /**
   * What's under the cursor. `tol` = pick slack in metres. Layers decide what's pickable.
   * Order: junction surfaces, roads, lines, buildings.
   */
  pick(x: number, z: number, tol: number, can: (kind: Kind, layer?: Id, id?: Id) => boolean): Pick | null {
    const cand = this.query(x - tol - 30, z - tol - 30, x + tol + 30, z + tol + 30);
    let best: Pick | null = null;
    const offer = (p: Pick) => { if (!best || p.d < best.d) best = p; };
    // a click inside a plot that isn't on a road's surface picks the plot (junction handles, dead ends and roads'
    // pick slack inside it don't steal it); the smallest plot when they nest
    let onRoad = false, plot: { id: Id; a: number } | null = null;
    for (const id of cand) {
      const o = this.doc.get(id);
      if (!o) continue;
      if (o.kind === 'junction' && can('junction')) {
        const r = this.C.junctionRing(id);
        const dc = Math.hypot(o.x - x, o.z - z);
        // the centre handle wins (small junctions sit inside big junction surfaces), then the surface
        if (dc < tol + 2) offer({ kind: 'junction', id, d: -2000 + dc });
        else if (r && inPoly(r, x, z)) offer({ kind: 'junction', id, d: -1000 + dc });
      } else if (o.kind === 'section' && can('section', undefined, id)) {
        const sd = this.sectionDist(id, x, z);
        if (sd && sd.d <= sd.hw + tol) offer({ kind: 'section', id, d: sd.d - sd.hw, p: sd.p });
        if (sd && sd.d <= sd.hw) onRoad = true;
      } else if (o.kind === 'line' && can('line', o.layer)) {
        if (o.props.shape === 'point') {
          // a placed structure: inside its (rotated) footprint
          const r = (Number(o.props.rot ?? 0) * Math.PI) / 180, dx = x - o.pts[0], dz = z - o.pts[1];
          const al = Math.abs(dx * Math.cos(r) + dz * Math.sin(r)), ac = Math.abs(-dx * Math.sin(r) + dz * Math.cos(r));
          const hl = Math.max(Number(o.props.len ?? o.size), 6) / 2, hw = Math.max(o.size, 6) / 2;
          if (al <= hl + tol && ac <= hw + tol) offer({ kind: 'line', id, d: -2 });
        } else if (o.props.shape === 'area') {
          if (inRing(o.pts, x, z)) offer({ kind: 'line', id, d: 6 });
          else { const d = polyDist([...o.pts, o.pts[0], o.pts[1]], x, z); if (d <= tol) offer({ kind: 'line', id, d: d + 0.5 }); }
        } else {
          const d = polyDist(o.pts, x, z);
          if (d <= o.size / 2 + tol) offer({ kind: 'line', id, d: d - o.size / 2 + 0.5 });
        }
      } else if (o.kind === 'plot' && can('plot')) {
        // a sandbox plot sits over the buildings on it
        if (inRing(o.ring, x, z)) {
          offer({ kind: 'plot', id, d: 4 });
          let a = 0;
          for (let i = 0; i < o.ring.length; i += 2) { const j = (i + 2) % o.ring.length; a += o.ring[i] * o.ring[j + 1] - o.ring[j] * o.ring[i + 1]; }
          if (!plot || Math.abs(a) < plot.a) plot = { id, a: Math.abs(a) };
        }
        else { const d = polyDist([...o.ring, o.ring[0], o.ring[1]], x, z); if (d <= tol) offer({ kind: 'plot', id, d: d + 0.5 }); }
      } else if (o.kind === 'building' && can('building')) {
        if (inRing(o.outer, x, z)) offer({ kind: 'building', id, d: 5 });
      } else if (o.kind === 'earthwork' && can('earthwork')) {
        const d = earthworkDist(o, x, z);
        if (d <= tol) offer({ kind: 'earthwork', id, d: 40 + d });
      } else if (o.kind === 'region' && can('region')) {
        // the land under everything else: anything on it wins
        if (inRing(o.ring, x, z) && !o.holes?.some((h) => inRing(h, x, z))) offer({ kind: 'region', id, d: 50 + Math.sqrt(o.area) / 1000 });
      }
    }
    // placed structures (stations, substations) still sit over the plot
    const b = best as Pick | null;
    if (plot && !onRoad && b && b.kind !== 'line' && b.kind !== 'plot') return { kind: 'plot', id: (plot as { id: Id }).id, d: 4 };
    return best;
  }

  /** Nearest junction centre within r. */
  nearestJunction(x: number, z: number, r: number, exclude?: Set<Id>): { id: Id; d: number } | null {
    let best: { id: Id; d: number } | null = null;
    for (const id of this.query(x - r, z - r, x + r, z + r)) {
      if (exclude?.has(id)) continue;
      const o = this.doc.get(id);
      if (o?.kind !== 'junction') continue;
      const d = Math.hypot(o.x - x, o.z - z);
      if (d <= r && (!best || d < best.d)) best = { id, d };
    }
    return best;
  }

  /** Nearest point on any section centre line within r. */
  nearestSection(x: number, z: number, r: number, exclude?: Set<Id>): { id: Id; d: number; p: [number, number] } | null {
    let best: { id: Id; d: number; p: [number, number] } | null = null;
    for (const id of this.query(x - r, z - r, x + r, z + r)) {
      if (exclude?.has(id) || this.doc.get(id)?.kind !== 'section') continue;
      const sd = this.sectionDist(id, x, z);
      if (sd && sd.d <= r && (!best || sd.d < best.d)) best = { id, d: sd.d, p: sd.p };
    }
    return best;
  }

  /** Ids of a kind whose geometry touches a rectangle (marquee). */
  inRect(x0: number, z0: number, x1: number, z1: number, kinds: Kind[], can: (kind: Kind, layer?: Id, id?: Id) => boolean): Id[] {
    const out: Id[] = [];
    for (const id of this.query(x0, z0, x1, z1)) {
      const o = this.doc.get(id);
      if (!o || !kinds.includes(o.kind)) continue;
      if (!can(o.kind, o.kind === 'line' ? o.layer : undefined, id)) continue;
      const inside = (x: number, z: number) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
      if (o.kind === 'junction') { if (inside(o.x, o.z)) out.push(id); continue; }
      if (o.kind === 'section') { const P = anchorsOf(this.doc, o); const g = this.C.geo(id); const pts = g ? g.pts : P.flatMap((p) => [p.x, p.z]); for (let i = 0; i < pts.length; i += 2) if (inside(pts[i], pts[i + 1])) { out.push(id); break; } continue; }
      const pts = o.kind === 'line' ? o.pts : o.kind === 'building' ? o.outer : o.kind === 'plot' || o.kind === 'region' ? o.ring : [];
      let hit = false;
      for (let i = 0; i < pts.length; i += 2) if (inside(pts[i], pts[i + 1])) { hit = true; break; }
      // a box drawn inside a plot / area still catches it
      if (!hit && (o.kind === 'plot' || (o.kind === 'line' && o.props.shape === 'area')) && inRing(pts, (x0 + x1) / 2, (z0 + z1) / 2)) hit = true;
      if (hit) out.push(id);
    }
    return out;
  }
}

export function polyDist(pts: number[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i], az = pts[i + 1], dx = pts[i + 2] - ax, dz = pts[i + 3] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

export function inRing(r: ArrayLike<number>, x: number, z: number) {
  let c = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

function inPoly(P: [number, number][], x: number, z: number) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** Distance from a point to an earthwork's footprint (0 inside). */
export function earthworkDist(o: import('../doc/types').EarthworkObj, x: number, z: number): number {
  const P = o.pts;
  if (o.op === 'pad' || o.op === 'pond') return inRing(P, x, z) ? 0 : polyDist([...P, P[0], P[1]], x, z);
  if (o.op === 'slope') return Math.max(0, polyDist(P.slice(0, 4), x, z) - o.radius);
  const stride = 3, line: number[] = [];
  for (let i = 0; i + 1 < P.length; i += stride) line.push(P[i], P[i + 1]);
  if (line.length === 2) return Math.max(0, Math.hypot(x - line[0], z - line[1]) - o.radius);
  return Math.max(0, polyDist(line, x, z) - o.radius);
}
