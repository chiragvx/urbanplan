// The parts stations are put together from (metro: station.ts, railway: railstation.ts): colours, boxes and outlines
// carried along a track.
import { rgbHex, type GeomBuilder } from './geom';

/** A track as drawn: centre line, level per point, half width. */
export interface Deck { pts: Float32Array; ys: Float32Array; w: number }
export type V3 = [number, number, number];
export type RGB = [number, number, number];
/** A place on a track: its point, level and direction. */
export interface Frame { x: number; z: number; y: number; tx: number; tz: number }

export const C = { slab: rgbHex(0xc9c9c6), light: rgbHex(0xe4e5e4), roof: rgbHex(0xeceeee), steel: rgbHex(0x9aa0a5), glass: rgbHex(0x9fb4be), tactile: rgbHex(0xd9b84a), pier: rgbHex(0xc4c4c1), dark: rgbHex(0x4a4f54) };

/** A convex solid from two matching outlines (its ends), faces outwards. `caps`: which ends are closed (1 first, 2 second). */
export function solid(gb: GeomBuilder, a: V3[], b: V3[], rgb: RGB, caps = 3) {
  const n = a.length, mid: V3 = [0, 0, 0];
  for (const p of [...a, ...b]) for (const k of [0, 1, 2]) mid[k] += p[k] / (2 * n);
  const face = (p: V3[]) => {
    const u = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], v = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const L = Math.hypot(nx, ny, nz);
    if (L < 1e-6) return;
    const out = nx * (p[0][0] - mid[0]) + ny * (p[0][1] - mid[1]) + nz * (p[0][2] - mid[2]) >= 0, s = (out ? 1 : -1) / L;
    nx *= s; ny *= s; nz *= s;
    const k = p.map((q) => gb.v(q[0], q[1], q[2], nx, ny, nz, ...rgb))[0];
    for (let i = 1; i + 1 < p.length; i++) if (out) gb.tri(k, k + i, k + i + 1); else gb.tri(k, k + i + 1, k + i);
  };
  if (caps & 1) face(a);
  if (caps & 2) face(b);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; face([a[i], a[j], b[j], b[i]]); }
}
/** a point `o` m left of the track and `h` m above its level */
export const at = (f: Frame, o: number, h: number, along = 0): V3 => [f.x + f.tz * o + f.tx * along, f.y + h, f.z - f.tx * o + f.tz * along];
/** An outline across the track (out, up), carried along the frames. */
export const carry = (gb: GeomBuilder, F: Frame[], outline: [number, number][], rgb: RGB) => { for (let i = 0; i + 1 < F.length; i++) solid(gb, outline.map(([o, h]) => at(F[i], o, h)), outline.map(([o, h]) => at(F[i + 1], o, h)), rgb, (i ? 0 : 1) | (i + 2 < F.length ? 0 : 2)); };
export const rect = (o0: number, o1: number, h0: number, h1: number): [number, number][] => [[o0, h0], [o1, h0], [o1, h1], [o0, h1]];
/** A box at a frame: along ± a, across o0…o1, heights h0…h1. */
export const box = (gb: GeomBuilder, f: Frame, a: number, o0: number, o1: number, h0: number, h1: number, rgb: RGB, mid = 0) => solid(gb, rect(o0, o1, h0, h1).map(([o, h]) => at(f, o, h, mid - a)), rect(o0, o1, h0, h1).map(([o, h]) => at(f, o, h, mid + a)), rgb);
