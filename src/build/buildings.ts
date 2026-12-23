// Buildings: footprint extrusion with holes, foundations into terrain, per-style facade UVs, rooftop details.
import { GeomBuilder, rgbHex, signedArea } from './geom';
import earcut from 'earcut';
import type { Building } from '../data/tile';
import type { Heightfield } from '../geo/heightfield';

/** Anything that can say whether a point lies on a road/junction surface. */
export interface SurfaceQuery { onRoad(x: number, z: number): boolean }

/**
 * Resolve building ↔ road conflicts so nothing clips: shrink footprints that poke into a road,
 * drop ones that sit on it (OSM footprints and inferred road widths don't always agree).
 */
export function resolveConflicts(buildings: Building[], surfaces: SurfaceQuery): { kept: Building[]; shrunk: number; dropped: number } {
  const kept: Building[] = [];
  let shrunk = 0, dropped = 0;
  const onRoad = (x: number, z: number) => surfaces.onRoad(x, z);
  for (const b of buildings) {
    const n = b.outer.length / 2;
    let cx = 0, cz = 0;
    for (let i = 0; i < n; i++) { cx += b.outer[i * 2]; cz += b.outer[i * 2 + 1]; }
    cx /= n; cz /= n;
    if (onRoad(cx, cz)) { dropped++; continue; }
    const hits = (ring: Float32Array) => {
      for (let i = 0; i < ring.length / 2; i++) {
        const j = (i + 1) % (ring.length / 2);
        if (onRoad(ring[i * 2], ring[i * 2 + 1])) return true;
        if (onRoad((ring[i * 2] + ring[j * 2]) / 2, (ring[i * 2 + 1] + ring[j * 2 + 1]) / 2)) return true;
      }
      return false;
    };
    if (!hits(b.outer)) { kept.push(b); continue; }
    let ok = false, outer = b.outer;
    for (let k = 1; k <= 8 && !ok; k++) {
      const f = 1 - k * 0.06;
      outer = b.outer.map((v, i) => (i % 2 ? cz + (v - cz) * f : cx + (v - cx) * f)) as Float32Array;
      ok = !hits(outer);
    }
    if (ok) { kept.push({ ...b, outer, holes: [] }); shrunk++; } else dropped++;
  }
  return { kept, shrunk, dropped };
}

export const FACADE_STYLES = ['apartment', 'glass', 'house', 'industrial', 'civic'] as const;
export type FacadeStyle = (typeof FACADE_STYLES)[number];
export const BAY = 3.0;   // metres per window bay (texture repeats every 4 bays)
export const FLOOR = 3.2; // metres per floor (texture repeats every 4 floors)

function hash01(n: number) {
  let h = (n * 2654435761) >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13; h = Math.imul(h, 3266489909) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export const PALETTES: Record<FacadeStyle, number[]> = {
  // neutral: off-whites a shade apart, so neighbours tell apart without any one standing out
  apartment: [0xf4f4f2, 0xefefed, 0xeaeae8, 0xf1f0ee, 0xe7e8e9, 0xededeb],
  glass: [0xe2e6e9, 0xdde1e4, 0xe7eaec],
  house: [0xf4f3f1, 0xefeeec, 0xeaeae8, 0xf1f1f0],
  industrial: [0xdcdcda, 0xd6d6d4, 0xe0e0de],
  civic: [0xefeeea, 0xe9e8e4, 0xf2f1ee],
};

export function styleOf(b: Building): FacadeStyle {
  switch (b.kind) {
    case 1: return b.h > 14 ? 'glass' : 'apartment';
    case 2: return 'industrial';
    case 3: case 4: case 8: return 'civic';
    case 5: case 6: return b.kind === 6 ? 'industrial' : 'house';
    case 7: return 'glass';
    default: return 'apartment';
  }
}

export interface BuildingMeshes {
  walls: Record<FacadeStyle, GeomBuilder>;
  roofs: GeomBuilder;
  /** parapets, stair rooms and tanks: drawn close up only. `uv.x` is the height above the roof, so they can sink into it */
  detail: GeomBuilder;
}

export function buildBuildings(list: Building[], hf: Heightfield): BuildingMeshes {
  const walls = Object.fromEntries(FACADE_STYLES.map((s) => [s, new GeomBuilder()])) as Record<FacadeStyle, GeomBuilder>;
  const roofs = new GeomBuilder(), detail = new GeomBuilder();
  for (const b of list) {
    const style = styleOf(b);
    const r = hash01(b.id * 7 + 3);
    const pal = PALETTES[style];
    const wallCol = rgbHex(pal[Math.floor(r * pal.length)]);
    const roofCol = rgbHex(style === 'industrial' ? 0xdededc : 0xf3f3f1);

    // Foundation: sink to the lowest ground point; height counts from the highest so nothing floats.
    let gMin = Infinity, gMax = -Infinity;
    for (const ring of [b.outer, ...b.holes]) for (let i = 0; i < ring.length; i += 2) {
      const g = hf.sampleSurface(ring[i], ring[i + 1]);
      gMin = Math.min(gMin, g); gMax = Math.max(gMax, g);
    }
    const y0 = b.minH > 0 ? gMax + b.minH : gMin - 0.8;
    const yTop = gMax + b.h;
    const vBase = gMin; // floors counted from ground

    const wb = walls[style];
    for (const [ri, ring] of [b.outer, ...b.holes].entries()) {
      const isHole = ri > 0;
      const cw = signedArea(ring) > 0; // clockwise in x/z (z south)
      const n = ring.length / 2;
      let u = hash01(b.id) * 4 * BAY;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        let ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
        // GeomBuilder.wall normal = left of a→b. Outward is left for CW outer rings; flip otherwise.
        const flip = cw === isHole;
        if (flip) { [ax, bx] = [bx, ax]; [az, bz] = [bz, az]; }
        const L = Math.hypot(bx - ax, bz - az);
        const i0 = wb.v(ax, y0, az, 0, 0, 0, ...wallCol, u / (4 * BAY), (y0 - vBase) / (4 * FLOOR));
        wb.v(bx, y0, bz, 0, 0, 0, ...wallCol, (u + L) / (4 * BAY), (y0 - vBase) / (4 * FLOOR));
        wb.v(bx, yTop, bz, 0, 0, 0, ...wallCol, (u + L) / (4 * BAY), (yTop - vBase) / (4 * FLOOR));
        wb.v(ax, yTop, az, 0, 0, 0, ...wallCol, u / (4 * BAY), (yTop - vBase) / (4 * FLOOR));
        let nx = bz - az, nz = -(bx - ax);
        const nl = Math.hypot(nx, nz) || 1;
        nx /= nl; nz /= nl;
        for (let k = 0; k < 4; k++) { wb.nor[(i0 + k) * 3] = nx; wb.nor[(i0 + k) * 3 + 1] = 0; wb.nor[(i0 + k) * 3 + 2] = nz; }
        wb.tri(i0, i0 + 2, i0 + 1);
        wb.tri(i0, i0 + 3, i0 + 2);
        u += L;
      }
    }

    // Roof (with courtyards)
    const flat: number[] = [], holes: number[] = [];
    [b.outer, ...b.holes].forEach((ring, k) => { if (k) holes.push(flat.length / 2); for (const v of ring) flat.push(v); });
    const tris = earcut(flat, holes.length ? holes : undefined);
    const base = roofs.vertexCount;
    for (let i = 0; i < flat.length; i += 2) roofs.v(flat[i], yTop, flat[i + 1], 0, 1, 0, ...roofCol, flat[i] * 0.25, flat[i + 1] * 0.25);
    for (let k = 0; k < tris.length; k += 3) {
      const a = tris[k], c1 = tris[k + 1], c2 = tris[k + 2];
      const cross = (flat[c1 * 2 + 1] - flat[a * 2 + 1]) * (flat[c2 * 2] - flat[a * 2]) - (flat[c1 * 2] - flat[a * 2]) * (flat[c2 * 2 + 1] - flat[a * 2 + 1]);
      if (cross > 0) roofs.tri(base + a, base + c1, base + c2); else roofs.tri(base + a, base + c2, base + c1);
    }

    // Parapet + rooftop clutter for Indian flat roofs
    const area = Math.abs(signedArea(b.outer));
    if (style !== 'industrial' && b.h > 5 && area > 40) {
      const from = detail.vertexCount;
      parapet(detail, b.outer, yTop, 0.9, roofCol);
      let cx = 0, cz = 0;
      for (let i = 0; i < b.outer.length; i += 2) { cx += b.outer[i]; cz += b.outer[i + 1]; }
      cx /= b.outer.length / 2; cz /= b.outer.length / 2;
      const yaw = Math.atan2(b.outer[3] - b.outer[1], b.outer[2] - b.outer[0]);
      const spread = Math.min(6, Math.sqrt(area) * 0.3);
      if (b.h > 12 && area > 150) detail.box(cx, cz, yTop, yTop + 3, 4, 3.6, yaw, wallCol); // stair / lift room
      const tanks = area > 400 ? 3 : area > 120 ? 2 : 1;
      for (let t = 0; t < tanks; t++) {
        const ox = (hash01(b.id * 31 + t) - 0.5) * spread, oz = (hash01(b.id * 17 + t) - 0.5) * spread;
        detail.box(cx + ox, cz + oz, yTop, yTop + 1.4, 1.3, 1.3, yaw, rgbHex(0xc9c9c7));
      }
      for (let i = from; i < detail.vertexCount; i++) { detail.uv[i * 2] = detail.pos[i * 3 + 1] - yTop; detail.uv[i * 2 + 1] = 0; }
    }
  }
  return { walls, roofs, detail };
}

/** Parapet round the roof edge: the outer wall carried up, a flat top `t` wide and an inner face. */
function parapet(gb: GeomBuilder, ring: Float32Array, y: number, h: number, rgb: [number, number, number], t = 0.25) {
  const n = ring.length / 2;
  const sg = signedArea(ring) > 0 ? -1 : 1;
  // each corner drawn in along its mitre (held back where the corner is sharp)
  const inn = new Float32Array(ring.length);
  const nor = (i: number) => { const j = (i + 1) % n, dx = ring[j * 2] - ring[i * 2], dz = ring[j * 2 + 1] - ring[i * 2 + 1], l = Math.hypot(dx, dz) || 1; return [(dz / l) * sg, (-dx / l) * sg]; };
  for (let i = 0; i < n; i++) {
    const p = nor((i + n - 1) % n), q = nor(i), mx = p[0] + q[0], mz = p[1] + q[1], k = t / Math.max(0.5, (mx * mx + mz * mz) / 2);
    inn[i * 2] = ring[i * 2] + mx * k; inn[i * 2 + 1] = ring[i * 2 + 1] + mz * k;
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2], az = ring[i * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1];
    const cx = inn[i * 2], cz = inn[i * 2 + 1], dx = inn[j * 2], dz = inn[j * 2 + 1];
    // (gb.wall faces left of a → b)
    if (sg < 0) { gb.wall(ax, az, bx, bz, y, y, y + h, y + h, rgb); gb.wall(dx, dz, cx, cz, y, y, y + h, y + h, rgb); }
    else { gb.wall(bx, bz, ax, az, y, y, y + h, y + h, rgb); gb.wall(cx, cz, dx, dz, y, y, y + h, y + h, rgb); }
    const k = gb.v(ax, y + h, az, 0, 1, 0, ...rgb);
    gb.v(bx, y + h, bz, 0, 1, 0, ...rgb); gb.v(dx, y + h, dz, 0, 1, 0, ...rgb); gb.v(cx, y + h, cz, 0, 1, 0, ...rgb);
    if (sg < 0) { gb.tri(k, k + 1, k + 2); gb.tri(k, k + 2, k + 3); } else { gb.tri(k, k + 2, k + 1); gb.tri(k, k + 3, k + 2); }
  }
}
