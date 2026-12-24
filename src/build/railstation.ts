// Railway stations, put together from bays like the metro's (station.ts): platforms at their mapped place and width with
// a low shelter on columns, the yellow name boards at their ends, and footbridges over the tracks with a flight of stairs
// down to every platform and to the street. Platforms follow the level of the tracks beside them (src/build/rail.ts).
// From the city's railway.json.gz (tools/rail/railway.mjs); fixed, named, not editable. Platforms and footbridges stand
// where the map has them; heights, shelters and stairs are typical ones.
import { at, box, C, rect, solid, type Deck, type Frame, type RGB } from './bays';
import { rgbHex, type GeomBuilder } from './geom';
import type { Station } from './station';

export interface Platform {
  /** sections along it: x, z, half width */
  s: number[];
  /** where trains stop: 1 left of its direction, 2 right */
  side: number;
  /** on a viaduct, over other tracks */
  up?: 1;
  /** its line's colour, where that isn't the station's */
  c?: string;
}
/** A footbridge: its ends, and which way along the track the stairs to the street go at each (0: no room) */
export type FootBridge = [number, number, number, number, number, number];

const TOP = 0.95, HIGH = 6.6, FLIGHT = 13; // platform and footbridge above the rails' bed, length of a flight (m)
const BOARD = rgbHex(0xf0c21c);
type Ground = (x: number, z: number) => number;

/** Frames along a platform, at the level of the tracks beside it. */
export function platformFrames(p: Platform, decks: Deck[], ground: Ground): { F: Frame[]; w: number[] } {
  const n = p.s.length / 3, x = (i: number) => p.s[i * 3], z = (i: number) => p.s[i * 3 + 1], best = new Array<number>(n).fill(14), y = new Array<number>(n).fill(NaN);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) { x0 = Math.min(x0, x(i) - 14); x1 = Math.max(x1, x(i) + 14); z0 = Math.min(z0, z(i) - 14); z1 = Math.max(z1, z(i) + 14); }
  for (const D of decks) for (let k = 0; k < D.ys.length; k++) {
    const a = D.pts[k * 2], b = D.pts[k * 2 + 1];
    if (a < x0 || a > x1 || b < z0 || b > z1 || (p.up && D.ys[k] - ground(a, b) < 2.5)) continue;
    for (let i = 0; i < n; i++) { const d = Math.hypot(a - x(i), b - z(i)); if (d < best[i]) { best[i] = d; y[i] = D.ys[k]; } }
  }
  for (let i = 0; i < n; i++) if (Number.isNaN(y[i])) y[i] = ground(x(i), z(i)) + 0.3;
  let L = y;
  // (tracks beside it can lie at different levels: no steps from one section to the next)
  for (let k = 0; k < 4 || (k < 60 && L.some((v, i) => i > 0 && Math.abs(v - L[i - 1]) > 0.4)); k++) L = L.map((v, i) => (L[Math.max(0, i - 1)] + v * 2 + L[Math.min(n - 1, i + 1)]) / 4);
  const F = L.map((v, i): Frame => { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = x(b) - x(a), dz = z(b) - z(a), l = Math.hypot(dx, dz) || 1; return { x: x(i), z: z(i), y: v, tx: dx / l, tz: dz / l }; });
  return { F, w: F.map((_, i) => p.s[i * 3 + 2]) };
}

/** Where a footbridge crosses a platform: how far along it, in sections. */
function meets(F: Frame[], b: FootBridge): number | null {
  const dx = b[2] - b[0], dz = b[3] - b[1], side = (f: Frame) => (f.x - b[0]) * dz - (f.z - b[1]) * dx, L2 = dx * dx + dz * dz || 1;
  for (let i = 0; i + 1 < F.length; i++) {
    const p = side(F[i]), q = side(F[i + 1]);
    if (p > 0 === q > 0) continue;
    const u = p / (p - q), x = F[i].x + (F[i + 1].x - F[i].x) * u, z = F[i].z + (F[i + 1].z - F[i].z) * u, t = ((x - b[0]) * dx + (z - b[1]) * dz) / L2;
    return t > -0.1 && t < 1.1 ? i + u : null;
  }
  return null;
}
const between = (F: Frame[], k: number): Frame => { const i = Math.min(F.length - 2, Math.floor(k)), u = k - i, a = F[i], b = F[i + 1]; return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, y: a.y + (b.y - a.y) * u, tx: a.tx, tz: a.tz }; };

/** A covered flight of stairs from height `h` at the frame to `g`, going `d` along the track. */
function flight(gb: GeomBuilder, f: Frame, d: number, w: number, h: number, g: number) {
  const run = (o0: number, o1: number, h0: number, h1: number, rgb: RGB) => solid(gb, rect(o0, o1, h0, h1).map(([o, q]) => at(f, o, h + q, d * 1.8)), rect(o0, o1, h0, h1).map(([o, q]) => at(f, o, g + q, d * (1.8 + FLIGHT))), rgb);
  run(-w, w, -0.4, 0, C.slab);
  for (const o of [-w, w - 0.12]) run(o, o + 0.12, 0, 1.1, C.light);
  run(-w - 0.25, w + 0.25, 2.6, 2.75, C.roof);
  for (const q of [0.3, 0.95]) for (const o of [-w + 0.06, w - 0.06]) { const y = h + (g - h) * q; box(gb, f, 0.06, o - 0.06, o + 0.06, y, y + 2.65, C.steel, d * (1.8 + FLIGHT * q)); }
}

function platform(gb: GeomBuilder, F: Frame[], w: number[], side: number, ground: Ground, tint: RGB, gaps: [number, number][]) {
  const n = F.length - 1, sweep = (from: number, to: number, o: (i: number) => [number, number][], rgb: RGB) => { for (let i = from; i < to; i++) solid(gb, o(i).map(([a, h]) => at(F[i], a, h)), o(i + 1).map(([a, h]) => at(F[i + 1], a, h)), rgb, (i === from ? 1 : 0) | (i === to - 1 ? 2 : 0)); };
  const low = F.map((f) => { const d = f.y - ground(f.x, f.z); return d > 2.5 ? -1.4 : -d - 0.6; });
  sweep(0, n, (i) => rect(-w[i], w[i], low[i], TOP), C.slab);
  // the edges trains stop at
  for (const [bit, d] of [[1, 1], [2, -1]]) if (side & bit) sweep(0, n, (i) => rect(d * (w[i] - 0.75), d * (w[i] - 0.4), TOP, TOP + 0.03), C.tactile);
  // on a viaduct: piers
  for (let i = 1; i < n; i += 3) if (low[i] === -1.4) box(gb, F[i], 0.7, -Math.min(1.2, w[i] * 0.6), Math.min(1.2, w[i] * 0.6), ground(F[i].x, F[i].z) - 1 - F[i].y, -1.4, C.pier);
  // the shelter: all but the ends, open where stairs come down
  const roof = (i: number) => i >= Math.round(n * 0.08) && i < Math.round(n * 0.92) && !gaps.some(([a, b]) => i + 1 > a && i < b);
  const W = (i: number) => w[i] + 0.3, rise = (i: number) => TOP + 3.3 + Math.min(1, W(i) * 0.18);
  for (let i = 0; i < n; i++) {
    if (!roof(i)) continue;
    let e = i; while (e < n && roof(e)) e++;
    for (const d of [-1, 1]) {
      sweep(i, e, (k) => [[0, rise(k)], [d * W(k), TOP + 3.3], [d * W(k), TOP + 3.45], [0, rise(k) + 0.15]], C.roof);
      sweep(i, e, (k) => rect(d * W(k), d * (W(k) + 0.12), TOP + 3.1, TOP + 3.5), tint);
    }
    for (let k = i; k <= e; k++) for (const o of w[k] > 3.6 ? [-w[k] * 0.45, w[k] * 0.45] : [0]) { const top = rise(k) - (Math.abs(o) / W(k)) * (rise(k) - TOP - 3.3); box(gb, F[k], 0.14, o - 0.14, o + 0.14, TOP, top, C.steel, k === i ? 0.3 : k === e ? -0.3 : 0); }
    i = e;
  }
  // name boards
  for (const [i, d] of [[0, 1], [n, -1]]) { const b = Math.min(1.7, w[i] - 0.5); if (b < 0.7) continue; box(gb, F[i], 0.07, -b, b, TOP + 1.3, TOP + 2.7, BOARD, d * 5); for (const o of [-b + 0.15, b - 0.15]) box(gb, F[i], 0.06, o - 0.07, o + 0.07, TOP, TOP + 1.3, C.dark, d * 5); }
}

/** Railway stations in view of the window; returns those drawn. */
export function buildRailStations(gb: GeomBuilder, list: Station[], decks: Deck[], ground: Ground): Station[] {
  return list.filter((s) => {
    const tint = rgbHex(parseInt(s.tint.slice(1), 16)), P = (s.plats ?? []).map((p) => ({ p, ...platformFrames(p, decks, ground), gaps: [] as [number, number][] }));
    for (const b of s.fob ?? []) {
      const L = Math.hypot(b[2] - b[0], b[3] - b[1]), tx = (b[2] - b[0]) / L, tz = (b[3] - b[1]) / L;
      const on = P.map((q) => ({ q, k: meets(q.F, b) })).filter((o): o is { q: (typeof P)[number]; k: number } => o.k !== null);
      const level = on.length ? Math.max(...on.map((o) => between(o.q.F, o.k).y)) : ground((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) + 0.3;
      const f: Frame = { x: (b[0] + b[2]) / 2, z: (b[1] + b[3]) / 2, y: level, tx, tz }, h = L / 2 + 1.8;
      box(gb, f, h, -1.8, 1.8, HIGH - 0.45, HIGH, C.slab);
      for (const o of [-1.8, 1.68]) box(gb, f, h, o, o + 0.12, HIGH, HIGH + 1.15, C.light);
      box(gb, f, h + 0.2, -2.1, 2.1, HIGH + 2.7, HIGH + 2.9, C.roof);
      for (const o of [-2.16, 2.04]) box(gb, f, h + 0.2, o, o + 0.12, HIGH + 2.55, HIGH + 2.95, tint);
      const posts = Math.max(2, Math.round((2 * h) / 8));
      for (let i = 0; i <= posts; i++) for (const o of [-1.74, 1.74]) box(gb, f, 0.07, o - 0.07, o + 0.07, HIGH, HIGH + 2.7, C.steel, -h + 0.1 + ((2 * h - 0.2) * i) / posts);
      for (const { q, k } of on) {
        const e = between(q.F, k), n = q.F.length - 1, step = Math.hypot(q.F[1].x - q.F[0].x, q.F[1].z - q.F[0].z) || 10, long = (FLIGHT + 2.5) / step;
        // (towards the longer part of the platform)
        const d = k < n / 2 ? 1 : -1, wide = Math.min(...q.w.slice(Math.max(0, Math.floor(d > 0 ? k : k - long)), Math.ceil(d > 0 ? k + long : k) + 1)), w = Math.min(1.5, Math.max(0.7, wide - 1.1));
        q.gaps.push(d > 0 ? [k - 0.25, k + long] : [k - long, k + 0.25]);
        for (const o of [-w, w]) box(gb, e, 0.2, o - 0.2, o + 0.2, TOP, level - e.y + HIGH - 0.45, C.pier);
        // (it lands on the platform where that is by then)
        const land = between(q.F, Math.max(0, Math.min(n - 0.01, k + d * long)));
        flight(gb, e, d, w, level - e.y + HIGH, land.y - e.y + TOP);
      }
      // to the street
      for (const [x, z, d] of [[b[0], b[1], b[4]], [b[2], b[3], b[5]]]) {
        const c = Math.cos(s.rot), n = Math.sin(s.rot), g = ground(x + c * d * (FLIGHT + 1.8), z + n * d * (FLIGHT + 1.8)), e: Frame = { x, z, y: level, tx: c, tz: n };
        for (const o of [-1.2, 1.2]) box(gb, e, 0.2, o - 0.2, o + 0.2, ground(x, z) - level - 0.5, HIGH - 0.45, C.pier);
        if (d) flight(gb, e, d, 1.5, HIGH, g - level + 0.05);
      }
    }
    for (const q of P) platform(gb, q.F, q.w, q.p.side, ground, q.p.c ? rgbHex(parseInt(q.p.c.slice(1), 16)) : tint, q.gaps);
    return P.length > 0;
  });
}
/** On a platform (or within `r` m of it): no trees there, nor on the tracks beside it. */
export const onPlatform = (s: Station, x: number, z: number, r = 9) => (s.plats ?? []).some((p) => { for (let i = 0; i < p.s.length; i += 3) if (Math.hypot(p.s[i] - x, p.s[i + 1] - z) < Math.max(6, p.s[i + 2] + r)) return true; return false; });
