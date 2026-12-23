// Metro stations, put together from bays: platforms, line-coloured edge, roof on columns, a Y-shaped pier under every
// other bay, and at the ends stairs down to the street over a footbridge. The bays follow the viaduct as it's drawn
// (its curve, level and width: src/build/rail.ts), so a station always sits on its track. Underground stations show
// their street entrances. They come from the city's metro.json.gz (tools/rail/stations.mjs) and aren't in the document:
// fixed, named, not editable. Typical sizes, not surveyed ones.
import { rgbHex, type GeomBuilder } from './geom';

export interface Station {
  id: string; name: string; x: number; z: number;
  /** direction of the track (radians, x → z) and platform length (m) */
  rot: number; len: number;
  under: 0 | 1;
  lines: string[];
  /** its line's name when that isn't one of the lines listed (being built) */
  track?: string;
  tint: string;
  /** street stairs: metres out from the track, at each end (a, b) and side (1, 2), where there is room */
  ex?: Partial<Record<'a1' | 'a2' | 'b1' | 'b2', number>>;
  /** underground: entrances x,z */
  ent?: [number, number][];
  /** metro stations to change at, and railway stations beside it */
  metro?: string[]; rail?: string[];
}
/** A metro track as drawn: centre line, level per point, half width. */
export interface Deck { pts: Float32Array; ys: Float32Array; w: number }

type V3 = [number, number, number];
type RGB = [number, number, number];
interface Frame { x: number; z: number; y: number; tx: number; tz: number }

const BAY = 10, PLATFORM = 5;
const C = { slab: rgbHex(0xc9c9c6), light: rgbHex(0xe4e5e4), roof: rgbHex(0xeceeee), steel: rgbHex(0x9aa0a5), glass: rgbHex(0x9fb4be), tactile: rgbHex(0xd9b84a), pier: rgbHex(0xc4c4c1), dark: rgbHex(0x4a4f54) };

/** A convex solid from two matching outlines (its ends), faces outwards. */
function solid(gb: GeomBuilder, a: V3[], b: V3[], rgb: RGB) {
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
  face(a); face(b);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; face([a[i], a[j], b[j], b[i]]); }
}
/** a point `o` m left of the track and `h` m above its level */
const at = (f: Frame, o: number, h: number, along = 0): V3 => [f.x + f.tz * o + f.tx * along, f.y + h, f.z - f.tx * o + f.tz * along];
/** An outline across the track (out, up), carried along the frames. */
const carry = (gb: GeomBuilder, F: Frame[], outline: [number, number][], rgb: RGB) => { for (let i = 0; i + 1 < F.length; i++) solid(gb, outline.map(([o, h]) => at(F[i], o, h)), outline.map(([o, h]) => at(F[i + 1], o, h)), rgb); };
const rect = (o0: number, o1: number, h0: number, h1: number): [number, number][] => [[o0, h0], [o1, h0], [o1, h1], [o0, h1]];
/** A box at a frame: along ± a, across o0…o1, heights h0…h1. */
const box = (gb: GeomBuilder, f: Frame, a: number, o0: number, o1: number, h0: number, h1: number, rgb: RGB, mid = 0) => solid(gb, rect(o0, o1, h0, h1).map(([o, h]) => at(f, o, h, mid - a)), rect(o0, o1, h0, h1).map(([o, h]) => at(f, o, h, mid + a)), rgb);

/** The track through a station: points either side of it along the decks, from one piece of line into the next. Null: none here. */
export function trackAt(decks: Deck[], x: number, z: number, rot: number, half: number, reach = 40): { p: V3[]; mid: number; w: number } | null {
  const c = Math.cos(rot), s = Math.sin(rot);
  let best: { d: number; k: number; i: number } | null = null;
  decks.forEach((D, k) => {
    const n = D.pts.length / 2;
    for (let i = 0; i < n; i++) {
      const d = Math.hypot(D.pts[i * 2] - x, D.pts[i * 2 + 1] - z);
      if (d > reach || (best && d >= best.d)) continue;
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = D.pts[b * 2] - D.pts[a * 2], dz = D.pts[b * 2 + 1] - D.pts[a * 2 + 1];
      if (Math.abs(dx * c + dz * s) > 0.8 * Math.hypot(dx, dz)) best = { d, k, i };
    }
  });
  if (!best) return null;
  const B = best as { k: number; i: number }, start = decks[B.k];
  const walk = (dir: 1 | -1): V3[] => {
    let D = start, i = B.i, hops = 0;
    const n0 = D.pts.length / 2, a = Math.max(0, i - 1), b = Math.min(n0 - 1, i + 1);
    let sg = ((D.pts[b * 2] - D.pts[a * 2]) * c + (D.pts[b * 2 + 1] - D.pts[a * 2 + 1]) * s >= 0 ? 1 : -1) * dir, len = 0;
    const out: V3[] = [[D.pts[i * 2], D.ys[i], D.pts[i * 2 + 1]]];
    while (len < half + 4) {
      const last = out[out.length - 1], was = out[out.length - 2];
      i += sg;
      if (i < 0 || i >= D.pts.length / 2) {
        // on into the piece that starts here
        const hx = was ? last[0] - was[0] : c * dir, hz = was ? last[2] - was[2] : s * dir, H = Math.hypot(hx, hz) || 1;
        let next: { D: Deck; i: number; sg: number; d: number } | null = null;
        for (const E of decks) {
          const n = E.pts.length / 2;
          if (E === D || n < 2) continue;
          for (const [j, g] of [[0, 1], [n - 1, -1]]) {
            const d = Math.hypot(E.pts[j * 2] - last[0], E.pts[j * 2 + 1] - last[2]), ex = E.pts[(j + g) * 2] - E.pts[j * 2], ez = E.pts[(j + g) * 2 + 1] - E.pts[j * 2 + 1];
            if (d < 8 && (ex * hx + ez * hz) / ((Math.hypot(ex, ez) || 1) * H) > 0.8 && (!next || d < next.d)) next = { D: E, i: j, sg: g, d };
          }
        }
        if (next && hops++ < 6) { D = next.D; i = next.i; sg = next.sg; continue; }
        // the line's end: straight on
        const L = half + 4 - len; out.push([last[0] + (hx / H) * L, last[1], last[2] + (hz / H) * L]);
        break;
      }
      const q: V3 = [D.pts[i * 2], D.ys[i], D.pts[i * 2 + 1]], d = Math.hypot(q[0] - last[0], q[2] - last[2]);
      if (d < 1.5) continue; // (pieces meet within a metre or so)
      out.push(q); len += d;
    }
    return out;
  };
  const back = walk(-1).reverse(), p = [...back, ...walk(1).slice(1)];
  let mid = 0;
  for (let i = 1; i < back.length; i++) mid += Math.hypot(p[i][0] - p[i - 1][0], p[i][2] - p[i - 1][2]);
  return { p, mid, w: start.w };
}

/** Frames along the track at distances from the station's middle. */
function frames(t: { p: V3[]; mid: number }, ds: number[]): Frame[] {
  const S = [0];
  for (let i = 1; i < t.p.length; i++) S.push(S[i - 1] + Math.hypot(t.p[i][0] - t.p[i - 1][0], t.p[i][2] - t.p[i - 1][2]));
  const pt = (d: number): V3 => { const v = Math.max(0, Math.min(S[S.length - 1], t.mid + d)); let i = 1; while (i < S.length - 1 && S[i] < v) i++; const f = (v - S[i - 1]) / (S[i] - S[i - 1] || 1), a = t.p[i - 1], b = t.p[i]; return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]; };
  return ds.map((d) => { const q = pt(d), a = pt(d - 4), b = pt(d + 4), dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 1; return { x: q[0], y: q[1], z: q[2], tx: dx / L, tz: dz / L }; });
}

function elevated(gb: GeomBuilder, s: Station, decks: Deck[], ground: (x: number, z: number) => number, tint: RGB) {
  const t = trackAt(decks, s.x, s.z, s.rot, s.len / 2);
  if (!t) return false;
  const n = Math.max(6, Math.round(s.len / BAY)), F = frames(t, Array.from({ length: n + 1 }, (_, i) => (i / n - 0.5) * s.len));
  const inner = t.w - 0.75, outer = inner + PLATFORM, P = 1.15, over = outer + 1.1;
  // (it's level along the platforms, as stations are)
  const rise = (o: number) => 7.4 - 2.6 * (o / over) ** 2;
  for (const d of [-1, 1]) {
    carry(gb, F, rect(d * inner, d * outer, P - 0.35, P), C.slab);
    carry(gb, F, rect(d * (inner + 0.4), d * (inner + 0.75), P, P + 0.03), C.tactile);
    carry(gb, F, rect(d * outer, d * (outer + 0.25), P - 1.15, P + 0.3), tint);
    carry(gb, F, rect(d * outer, d * (outer + 0.1), P + 0.3, P + 1.5), C.light);
    F.forEach((f, i) => { const e = i === 0 ? 0.3 : i === n ? -0.3 : 0; box(gb, f, 0.2, d * (outer - 0.7), d * (outer - 0.3), P, rise(outer - 0.5), C.steel, e); });
  }
  const R = 8;
  for (let k = 0; k < R; k++) { const a = -over + (2 * over * k) / R, b = a + (2 * over) / R; carry(gb, F, [[a, rise(a)], [b, rise(b)], [b, rise(b) + 0.2], [a, rise(a) + 0.2]], C.roof); }
  // the ends' edge in the line's colour
  for (const f of [F[0], F[n]]) for (let k = 0; k < R; k++) { const a = -over + (2 * over * k) / R, b = a + (2 * over) / R, q: [number, number][] = [[a, rise(a) - 0.25], [b, rise(b) - 0.25], [b, rise(b) + 0.28], [a, rise(a) + 0.28]]; solid(gb, q.map(([o, h]) => at(f, o, h, -0.15)), q.map(([o, h]) => at(f, o, h, 0.15)), tint); }
  for (let i = 1; i < n; i += 2) {
    const f = F[i], g = ground(f.x, f.z);
    if (f.y - g < 4.5) continue;
    const y: [number, number][] = [[-1.2, -3], [1.2, -3], [outer, 0], [outer, P - 0.36], [-outer, P - 0.36], [-outer, 0]];
    solid(gb, y.map(([o, h]) => at(f, o, h, -0.7)), y.map(([o, h]) => at(f, o, h, 0.7)), C.pier);
    box(gb, f, 1, -1.1, 1.1, g - 1 - f.y, -2.9, C.pier);
  }
  // stairs to the street: a landing tower, a covered flight down along the road, a footbridge to the platform
  for (const [k, o] of Object.entries(s.ex ?? {})) {
    const e = k[0] === 'a' ? -1 : 1, d = k[1] === '1' ? 1 : -1, [f] = frames(t, [e * (s.len / 2 - 14)]);
    const foot = at(f, d * o, 0, e * 9), g = ground(foot[0], foot[2]) - f.y, top = Math.max(P, g + 1), a = d * (o - 2), b = d * (o + 2);
    const mid = ground(...([at(f, d * o, 0, -e * 6)[0], at(f, d * o, 0, -e * 6)[2]] as [number, number])) - f.y;
    // tower: its base, a glazed landing and a cap
    box(gb, f, 3, a, b, mid - 0.5, top, C.light, -e * 6);
    box(gb, f, 2.9, a + d * 0.1, b - d * 0.1, top, top + 2.8, C.glass, -e * 6);
    box(gb, f, 3.3, a - d * 0.3, b + d * 0.3, top + 2.8, top + 3.15, tint, -e * 6);
    // the flight, its walls and roof
    const run = (o0: number, o1: number, h0: number, h1: number, rgb: RGB) => solid(gb, rect(o0, o1, h0, h1).map(([p, h]) => at(f, p, top + h, -e * 3)), rect(o0, o1, h0, h1).map(([p, h]) => at(f, p, g + h, e * 9)), rgb);
    run(a + d * 0.4, b - d * 0.4, -0.45, 0, C.slab);
    for (const p of [a + d * 0.3, b - d * 0.45]) run(p, p + d * 0.12, 0, 1.2, C.light);
    run(a + d * 0.1, b - d * 0.1, 2.7, 2.85, C.roof);
    for (const q of [0.35, 0.95]) for (const p of [a + d * 0.35, b - d * 0.35]) { const h = top + (g - top) * q; box(gb, f, 0.08, p - 0.08, p + 0.08, h, h + 2.75, C.steel, -e * 3 + e * 12 * q); }
    if (o - 2 > outer + 0.3) {
      box(gb, f, 1.7, d * (outer - 0.1), a, top - 0.35, top, C.slab, -e * 6);
      for (const q of [-1.6, 1.6]) box(gb, f, 0.06, d * (outer + 0.1), a, top, top + 1.2, C.glass, -e * 6 + q);
      box(gb, f, 1.9, d * outer, a, top + 2.7, top + 2.85, C.roof, -e * 6);
    }
  }
  return true;
}

/** A street entrance of an underground station: stairs going down under a glazed canopy, with a sign. */
function entrance(gb: GeomBuilder, x: number, z: number, rot: number, ground: (x: number, z: number) => number, tint: RGB) {
  const f: Frame = { x, z, y: ground(x, z), tx: Math.cos(rot), tz: Math.sin(rot) };
  box(gb, f, 5, -2.4, 2.4, -0.4, 0.18, C.slab);
  box(gb, f, 3.8, -1.7, 1.7, 0.18, 0.24, C.dark, 0.4);
  for (const o of [-2.2, 2.05]) { box(gb, f, 4.8, o, o + 0.15, 0.18, 1, C.light); box(gb, f, 4.7, o + 0.03, o + 0.12, 1, 2.6, C.glass); }
  box(gb, f, 0.1, -2.05, 2.05, 0.18, 2.6, C.glass, 4.7);
  // roof rising to the way in
  solid(gb, rect(-2.7, 2.7, 3.3, 3.5).map(([o, h]) => at(f, o, h, -5.6)), rect(-2.7, 2.7, 2.6, 2.8).map(([o, h]) => at(f, o, h, 5.2)), C.roof);
  solid(gb, rect(-2.72, 2.72, 3.15, 3.55).map(([o, h]) => at(f, o, h, -5.8)), rect(-2.72, 2.72, 3.15, 3.55).map(([o, h]) => at(f, o, h, -5.55)), tint);
  for (const o of [-2.2, 2.2]) box(gb, f, 0.09, o - 0.09, o + 0.09, 0.18, 3.3, C.steel, -5);
  box(gb, f, 0.12, 3, 3.24, 0, 4, C.steel, -5);
  box(gb, f, 0.14, 2.7, 3.54, 3.2, 4.1, tint, -5);
}

/** Every station in view of the window; returns those with something drawn. */
export function buildStations(gb: GeomBuilder, list: Station[], decks: Deck[], ground: (x: number, z: number) => number): Station[] {
  return list.filter((s) => {
    const tint = rgbHex(parseInt(s.tint.slice(1), 16));
    if (!s.under) return elevated(gb, s, decks, ground, tint);
    for (const [x, z] of s.ent ?? []) entrance(gb, x, z, s.rot, ground, tint);
    return !!s.ent?.length;
  });
}
