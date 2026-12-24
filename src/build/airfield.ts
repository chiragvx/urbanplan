// Airports, put together from parts: runway, taxiway, apron, aircraft stand, jet bridge, hangar, control tower, holding
// position, vehicle crossing, gate, fence, floodlight mast, wind sock, helipad. Each part has its own maker below; an
// airport is only a list of parts with places and names, so a new one needs no new code. From the city's
// airport.json.gz (tools/airport/airport.mjs); fixed, named, not editable. Runways, taxiways, aprons, stands, bridges
// and hangars stand where the map has them; markings, heights, masts and signs are typical ones.
import { at, box, C, rect, solid, type Frame, type RGB, type V3 } from './bays';
import { drapePolygon, GeomBuilder, rgbHex } from './geom';
import { block, forecourt, parking, terminal, type Big, type Fore } from './terminal';

export type PartKind = 'runway' | 'taxiway' | 'apron' | 'stand' | 'bridge' | 'hangar' | 'tower' | 'terminal' | 'hold' | 'crossing' | 'gate' | 'road' | 'fence' | 'mast' | 'sock' | 'helipad' | 'forecourt' | 'parking';
export interface Part {
  id: string; k: PartKind; name: string;
  /** a line (x, z …) and its width: runway, taxiway, jet bridge */
  p?: number[]; w?: number;
  /** an outline: apron, hangar, terminal */
  r?: number[];
  /** a place, its direction (radians, x → z), and its radius or its length (across the taxiway: crossing) */
  x?: number; z?: number; rot?: number; s?: number; len?: number; wid?: number; h?: number;
  /** taxiway or stand: what it's called on the signs; hold, crossing: the taxiway's; hold: the runway it guards */
  ref?: string; tx?: string; rw?: string;
  /** taxiway: only the painted line into a stand, over the apron */
  lead?: 1;
  /** runway: the numbers at its two ends, how far in the landing thresholds are, its surface and published length */
  ends?: [string, string]; th?: [number, number]; surf?: string; pub?: number;
  /** hangar: which side the doors are on, how wide, and whether it's a plain box; m² */
  side?: number; door?: number; box?: 0 | 1; area?: number;
  /** stand: big enough for a wide-body */
  wide?: 0 | 1;
  /** gate: on the map, or where a road goes through the fence */
  mapped?: 0 | 1;
  runs?: number[][];
  /** a terminal with its own drawings, the drop-off before it; the level it all stands on */
  big?: Big; deck?: Fore; y?: number;
}
export interface Airport {
  id: string; name: string; full: string; iata?: string; icao: string; alt: string[]; military?: 1;
  x: number; z: number; ring: number[]; area: number;
  /** the ground under it (cm, as the terrain is), what everything stands on */
  level: { x0: number; z0: number; cell: number; nx: number; nz: number; h: number[] };
  /** its taxiways' paving, rounded where they meet, in pieces without holes; `s`: 0 concrete, 1 the asphalt shoulder round it, 2 asphalt by a runway; the lines across the shoulders (x, z, x, z) */
  pave: { s: 0 | 1 | 2; r: number[] }[]; ticks?: number[];
  parts: Part[];
}

const K = {
  asphalt: rgbHex(0x4b4c50), strip: rgbHex(0x5d5d60), road: rgbHex(0x8a867f), taxi: rgbHex(0xb5afa4), shoulder: rgbHex(0x66625f), apron: rgbHex(0xa8a299), white: rgbHex(0xf2f2ee), yellow: rgbHex(0xe8b923), red: rgbHex(0xc23a32),
  hull: rgbHex(0xf3f4f5), wing: rgbHex(0xc3c8cc), fin: rgbHex(0x7f8a94), dark: rgbHex(0x4a4f54), shed: rgbHex(0xc7cbcd), door: rgbHex(0x8e979d), concrete: rgbHex(0xd5d4cf), sock: rgbHex(0xe5732b),
};
// (metres over the ground: aprons under the service roads crossing them, taxiways over those, runways on top)
const UP = { apron: 0.02, shoulder: 0.09, taxi: 0.12, runway: 0.17, paint: 0.05 };

/** The meshes of an airport: surfaces (each on top of the one before), paint, buildings, and what's too fine to see from afar. */
export interface AirfieldMesh { apron: GeomBuilder; shoulder: GeomBuilder; taxi: GeomBuilder; runway: GeomBuilder; paint: GeomBuilder; body: GeomBuilder; fine: GeomBuilder }

export const levelOf = (A: Airport) => {
  const { x0, z0, cell, nx, nz, h } = A.level;
  return (x: number, z: number) => {
    const u = Math.min(nx - 1.001, Math.max(0, (x - x0) / cell)), v = Math.min(nz - 1.001, Math.max(0, (z - z0) / cell)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * nx + i;
    return ((h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + nx] * (1 - a) + h[k + nx + 1] * a) * b) / 100;
  };
};
type Level = (x: number, z: number) => number;
const near = (p: number[], x: number, z: number) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) { const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], u = Math.max(0, Math.min(1, ((x - p[i]) * dx + (z - p[i + 1]) * dz) / (dx * dx + dz * dz || 1e-9))); d = Math.min(d, Math.hypot(p[i] + dx * u - x, p[i + 1] + dz * u - z)); } return d; };

// ---------------- flat things ----------------
/** A quad lying on the ground, facing up. */
function lay(gb: GeomBuilder, q: [number, number][], Y: Level, up: number, rgb: RGB) {
  const k = q.map(([x, z]) => gb.v(x, Y(x, z) + up, z, 0, 1, 0, ...rgb))[0];
  const c = (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]) - (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]);
  for (let i = 1; i + 1 < q.length; i++) if (c > 0) gb.tri(k, k + i, k + i + 1); else gb.tri(k, k + i + 1, k + i);
}
/** A band along a line, `off` to its left, mitred, following the ground. `on`: draw it there. */
function band(gb: GeomBuilder, p: number[], w: number, Y: Level, up: number, rgb: RGB, off = 0, on?: (x: number, z: number) => boolean) {
  const P: [number, number][] = [];
  for (let i = 0; i + 1 < p.length; i += 2) { if (i) { const L = Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]), k = Math.ceil(L / (on ? 4 : 20)); for (let q = 1; q < k; q++) P.push([p[i - 2] + ((p[i] - p[i - 2]) * q) / k, p[i - 1] + ((p[i + 1] - p[i - 1]) * q) / k]); } P.push([p[i], p[i + 1]]); }
  let last: number | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[i], c = P[Math.min(P.length - 1, i + 1)], u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]], lu = Math.hypot(u[0], u[1]) || 1, lv = Math.hypot(v[0], v[1]) || 1;
    let tx = u[0] / lu + v[0] / lv, tz = u[1] / lu + v[1] / lv; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const m = 1 / Math.max(0.6, Math.abs(i && i < P.length - 1 ? (tx * u[0] + tz * u[1]) / lu : 1)), e = (o: number): [number, number] => [b[0] + tz * o * m, b[1] - tx * o * m], A = e(off + w / 2), B = e(off - w / 2);
    const k = gb.v(A[0], Y(...A) + up, A[1], 0, 1, 0, ...rgb); gb.v(B[0], Y(...B) + up, B[1], 0, 1, 0, ...rgb);
    if (last !== null && (!on || (on(b[0], b[1]) && on(a[0], a[1])))) { gb.tri(last, last + 1, k); gb.tri(last + 1, k + 1, k); }
    last = k;
  }
}
const disc = (gb: GeomBuilder, x: number, z: number, r: number, Y: Level, up: number, rgb: RGB, n = 14) => lay(gb, Array.from({ length: n }, (_, i): [number, number] => [x + r * Math.cos((i / n) * 2 * Math.PI), z + r * Math.sin((i / n) * 2 * Math.PI)]), Y, up, rgb);
/** Ground marks in a place's own frame: along its direction, out to its left. */
const marks = (gb: GeomBuilder, x: number, z: number, rot: number, Y: Level, up: number) => {
  const c = Math.cos(rot), s = Math.sin(rot), w = (a: number, o: number): [number, number] => [x + c * a + s * o, z + s * a - c * o];
  return (a0: number, a1: number, o0: number, o1: number, rgb: RGB) => { const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / 24)); for (let i = 0; i < n; i++) { const p = a0 + ((a1 - a0) * i) / n, q = a0 + ((a1 - a0) * (i + 1)) / n; lay(gb, [w(p, o0), w(q, o0), w(q, o1), w(p, o1)], Y, up, rgb); } };
};
// the strokes of each number on a runway: top, right upper, right lower, foot, left lower, left upper, middle
const STROKES: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };

function runway(m: AirfieldMesh, r: Part, Y: Level) {
  const [ax, az, bx, bz] = r.p!, L = Math.hypot(bx - ax, bz - az), rot = Math.atan2(bz - az, bx - ax), w = r.w!, up = UP.runway + UP.paint;
  // shoulders, then the runway
  band(m.taxi, r.p!, w + 15, Y, UP.taxi + 0.02, K.strip);
  band(m.runway, r.p!, w, Y, UP.runway, K.asphalt);
  for (const e of [0, 1] as const) {
    // (each end drawn as it's landed on: along the runway, from the threshold)
    const [x, z, d] = e ? [bx, bz, rot + Math.PI] : [ax, az, rot], t = r.th![e], M = marks(m.paint, x, z, d, Y, up), bars = Math.round(w / 7.5), step = (w - 6) / (bars * 2 + 1);
    M(t, t + 1.8, -w / 2 + 1, w / 2 - 1, K.white);
    for (let i = 0; i < bars; i++) for (const s of [-1, 1]) M(t + 6, t + 36, s * (step + i * step), s * (step + i * step + step * 0.55), K.white);
    if (t > 40) for (let a = 20; a < t - 25; a += 60) { M(a, a + 22, -0.5, 0.5, K.white); for (const s of [-1, 1]) for (let q = 0; q < 6; q++) M(a + 22 - q * 1.6 + 6, a + 24 - q * 1.6 + 6, s * q * 0.7, s * (q * 0.7 + 0.9), K.white); }
    // the number, 12 m tall, read from the approach
    const n = r.ends![e], H = 12, W = 5, T = 1.5;
    [...n.replace(/\D/g, '')].forEach((ch, i, all) => {
      const left = ((all.length - 1) / 2 - i) * (W + 3) + W / 2, a = t + 48, S = STROKES[ch] ?? '';
      const S1 = (k: string, a0: number, a1: number, o0: number, o1: number) => { if (S.includes(k)) M(a + a0, a + a1, left - o0, left - o1, K.white); };
      S1('a', H - T, H, 0, W); S1('g', H / 2 - T / 2, H / 2 + T / 2, 0, W); S1('d', 0, T, 0, W);
      S1('f', H / 2, H, 0, T); S1('b', H / 2, H, W - T, W); S1('e', 0, H / 2, 0, T); S1('c', 0, H / 2, W - T, W);
    });
    // where to touch down
    if (L > 1500) { for (const s of [-1, 1]) { M(t + 400, t + 445, s * 9, s * 15, K.white); for (const [d2, k] of [[150, 3], [300, 3], [600, 2], [750, 1]]) for (let q = 0; q < k; q++) M(t + d2, t + d2 + 22, s * (9 + q * 3.4), s * (11 + q * 3.4), K.white); } }
  }
  const M = marks(m.paint, ax, az, rot, Y, up);
  for (let a = r.th![0] + 78; a < L - r.th![1] - 100; a += 50) M(a, a + 30, -0.45, 0.45, K.white);
  for (const s of [-1, 1]) M(r.th![0], L - r.th![1], s * (w / 2 - 1.6), s * (w / 2 - 0.7), K.white);
}
function taxiway(m: AirfieldMesh, t: Part, Y: Level, clear: (x: number, z: number) => boolean, runways: Part[]) {
  const p = t.p!, n = p.length;
  if (t.lead) { band(m.paint, p, 0.4, Y, UP.apron + UP.paint + 0.07, K.yellow); return; }
  // (its paving is the airport's, `pave`.) An exit's line goes on over the runway, curving into the centre line
  for (const e of [0, 1]) {
    const q = e ? Array.from({ length: n / 2 }, (_, i) => [p[n - 2 - i * 2], p[n - 1 - i * 2]]).flat() : p, r = runways.find((s) => near(s.p!, q[0], q[1]) < 3);
    if (!r) continue;
    const [ax, az, bx, bz] = r.p!, L = Math.hypot(bx - ax, bz - az), l = Math.hypot(q[2] - q[0], q[3] - q[1]) || 1;
    if (Math.abs((q[2] - q[0]) * (bx - ax) + (q[3] - q[1]) * (bz - az)) / (l * L) < 0.82) continue;
    let k = 2; while (k < n - 2 && !clear(q[k], q[k + 1])) k += 2;
    band(m.paint, q.slice(0, k + 2), 0.5, Y, UP.runway + UP.paint + 0.01, K.yellow, 0, (x, z) => near(r.p!, x, z) < r.w! / 2 + 3);
  }
  band(m.paint, p, 0.5, Y, UP.taxi + UP.paint, K.yellow, 0, clear);
}
/** Holding position: two solid lines and two broken ones across the taxiway, and a red board either side. */
function hold(m: AirfieldMesh, h: Part, Y: Level) {
  const M = marks(m.paint, h.x!, h.z!, h.rot!, Y, UP.taxi + UP.paint), w = h.w! / 2, f: Frame = { x: h.x!, z: h.z!, y: Y(h.x!, h.z!), tx: Math.cos(h.rot!), tz: Math.sin(h.rot!) };
  for (const a of [-2.4, -1.2]) M(a, a + 0.6, -w, w, K.yellow);
  for (const a of [0, 1.2]) for (let o = -w; o < w - 0.5; o += 2.4) M(a, a + 0.6, o, Math.min(w, o + 1.2), K.yellow);
  for (const s of [-1, 1]) { const o = s * (w + 4); box(m.fine, f, 0.2, Math.min(o, o + s * 3), Math.max(o, o + s * 3), 0.5, 1.7, K.red, -2); box(m.fine, f, 0.1, o + s * 1.5 - 0.1, o + s * 1.5 + 0.1, 0, 0.5, K.dark, -2); }
}
/** Vehicle crossing: the road's edges as a run of offset blocks over the taxiway, and a stop line and board at each side. */
function crossing(m: AirfieldMesh, c: Part, Y: Level) {
  const M = marks(m.paint, c.x!, c.z!, c.rot!, Y, UP.taxi + UP.paint), L = c.len! / 2, w = c.w! / 2, f: Frame = { x: c.x!, z: c.z!, y: Y(c.x!, c.z!), tx: Math.cos(c.rot!), tz: Math.sin(c.rot!) };
  for (const s of [-1, 1]) for (let a = -L, i = 0; a < L; a += 1.5, i++) { const o = s * w + (i % 2 ? 0.35 : -0.35); M(a, Math.min(L, a + 1.5), o - 0.35, o + 0.35, K.white); }
  for (const s of [-1, 1]) { const a = s * (L + 3); M(a, a + s * 0.7, s > 0 ? -w : 0, s > 0 ? 0 : w, K.white); box(m.fine, f, 0.06, s * (-w - 1.6), s * (-w - 0.7), 1.3, 2.2, K.red, a); box(m.fine, f, 0.05, s * (-w - 1.15) - 0.05, s * (-w - 1.15) + 0.05, 0, 1.3, K.dark, a); }
}
function helipad(m: AirfieldMesh, h: Part, Y: Level) {
  const r = h.s!, up = UP.taxi + 0.03;
  disc(m.taxi, h.x!, h.z!, r, Y, UP.taxi + 0.01, K.taxi, 24);
  for (let i = 0; i < 24; i++) { const a = (i / 24) * 2 * Math.PI, b = ((i + 1) / 24) * 2 * Math.PI, q = (t: number, k: number): [number, number] => [h.x! + k * Math.cos(t), h.z! + k * Math.sin(t)]; lay(m.paint, [q(a, r * 0.82), q(a, r * 0.92), q(b, r * 0.92), q(b, r * 0.82)], Y, up + UP.paint, K.white); }
  const M = marks(m.paint, h.x!, h.z!, 0, Y, up + UP.paint), k = r * 0.4;
  for (const s of [-1, 1]) M(s * k * 0.62 - k * 0.16, s * k * 0.62 + k * 0.16, -k, k, K.white); M(-k * 0.5, k * 0.5, -k * 0.14, k * 0.14, K.white);
}

// ---------------- standing things ----------------
const ringOf = (r: number, h: number, n = 8): [number, number][] => Array.from({ length: n }, (_, i) => [r * Math.sin(((i + 0.5) / n) * 2 * Math.PI), h + r * Math.cos(((i + 0.5) / n) * 2 * Math.PI)]);
/** Aircraft stand: its painted lines. */
function stand(m: AirfieldMesh, s: Part, Y: Level) {
  const L = s.wide ? 64 : 38, M = marks(m.paint, s.x!, s.z!, s.rot!, Y, UP.apron + UP.paint + 0.06);
  // the line the nose wheel follows, and where it stops
  M(-L * 0.62, L * 0.4, -0.2, 0.2, K.yellow); M(L * 0.4, L * 0.4 + 0.5, -2.5, 2.5, K.yellow);
}
/** Jet bridge: a round lobby at the building, the tunnel, its wheels, the cab at the door. */
function jetBridge(gb: GeomBuilder, b: Part, Y: Level) {
  const p = b.p!, n = p.length / 2, y = Y(p[0], p[1]);
  const F = Array.from({ length: n }, (_, i): Frame => { const a = Math.max(0, i - 1) * 2, c = Math.min(n - 1, i + 1) * 2, L = Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1]) || 1; return { x: p[i * 2], z: p[i * 2 + 1], y, tx: (p[c] - p[a]) / L, tz: (p[c + 1] - p[a + 1]) / L }; });
  const end = F[n - 1], o8 = (f: Frame, r: number, h: number) => ringOf(r, 0, 10).map(([o, a]) => at(f, o, h, a));
  const up = b.h ?? 3.9; solid(gb, o8(F[0], 2.6, up), o8(F[0], 2.6, up + 3.4), C.light); solid(gb, o8(F[0], 0.7, -0.3), o8(F[0], 0.7, up), C.pier);
  // (from the building's floor down to the aircraft's door)
  const run = [0]; for (let i = 1; i < n; i++) run.push(run[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1])); F.forEach((f, i) => { f.y += (up - 3.9) * (1 - run[i] / (run[n - 1] || 1)); });
  for (let i = 0; i + 1 < n; i++) { solid(gb, rect(-1.6, 1.6, 4.1, 7).map(([o, h]) => at(F[i], o, h)), rect(-1.6, 1.6, 4.1, 7).map(([o, h]) => at(F[i + 1], o, h)), C.light); for (const d of [-1, 1]) solid(gb, rect(d * 1.6, d * 1.66, 5.2, 6.4).map(([o, h]) => at(F[i], o, h)), rect(d * 1.6, d * 1.66, 5.2, 6.4).map(([o, h]) => at(F[i + 1], o, h)), C.glass); }
  box(gb, end, 1.9, -2.2, 2.2, 3.9, 7.2, K.shed); box(gb, end, 0.35, -2, 2, 0, 4.1, C.steel, -5); box(gb, end, 0.8, -2.2, -1.6, 0, 1.1, K.dark, -5); box(gb, end, 0.8, 1.6, 2.2, 0, 1.1, K.dark, -5);
}
/** Hangar: walls, a shallow curved roof along it, and sliding doors on the side the aircraft come in by. */
function hangar(gb: GeomBuilder, h: Part, Y: Level) {
  const f: Frame = { x: h.x!, z: h.z!, y: Y(h.x!, h.z!), tx: Math.cos(h.rot!), tz: Math.sin(h.rot!) }, H = h.h!, eave = H * 0.74, l = h.len! / 2, w = h.wid! / 2;
  if (!h.box) { block(gb, h.r!, f.y - 0.5, f.y + H * 0.9, K.shed); return; }
  const n = 8, prof: [number, number][] = [[-w, -0.5], [w, -0.5], ...Array.from({ length: n + 1 }, (_, i): [number, number] => { const a = (i / n) * Math.PI; return [w * Math.cos(a), eave + (H - eave) * Math.sin(a)]; })];
  solid(gb, prof.map(([o, q]) => at(f, o, q, -l)), prof.map(([o, q]) => at(f, o, q, l)), K.shed);
  // (sides: 0 ahead, 1 to the right of its direction, 2 behind, 3 to the left)
  const ends = h.side! % 2 === 0, half = (ends ? w : l) - 1.2, s = h.side === 0 || h.side === 3 ? 1 : -1, leaves = Math.max(2, Math.min(10, Math.round(half / 5)));
  for (let i = 0; i < leaves; i++) {
    const a = -half + (2 * half * i) / leaves + 0.15, b = -half + (2 * half * (i + 1)) / leaves - 0.15, d = i % 2 ? 0.28 : 0.45, top = eave * 0.9;
    if (ends) box(gb, f, d / 2, a, b, 0, top, K.door, s * (l + d / 2)); else box(gb, f, (b - a) / 2, s > 0 ? w : -w - d, s > 0 ? w + d : -w, 0, top, K.door, (a + b) / 2);
  }
  // roof lights along the ridge
  for (let a = -l + 4; a < l - 3; a += 8) box(gb, f, 1.4, -w * 0.12, w * 0.12, H - 0.1, H + 0.35, C.glass, a);
}
/** Control tower: a low block, a tapering shaft, and the glass room looking out all round. */
function tower(gb: GeomBuilder, t: Part, Y: Level) {
  const f: Frame = { x: t.x!, z: t.z!, y: Y(t.x!, t.z!), tx: 1, tz: 0 }, H = t.h!, r = Math.min(t.s!, H * 0.16);
  const O = (k: number, h: number) => ringOf(k, 0, 12).map(([o, a]) => at(f, o, h, a)), seg = (k0: number, h0: number, k1: number, h1: number, rgb: RGB) => solid(gb, O(k0, h0), O(k1, h1), rgb);
  box(gb, f, r * 1.7, -r * 1.4, r * 1.4, -0.5, 5, K.concrete);
  seg(r * 0.72, -0.5, r * 0.56, H - 9, K.concrete); seg(r * 0.56, H - 9, r * 1.15, H - 6, K.concrete); seg(r * 1.25, H - 6, r * 1.25, H - 5.2, C.light);
  seg(r * 1.05, H - 5.2, r * 1.28, H - 1.8, C.glass); seg(r * 1.4, H - 1.8, r * 1.4, H - 1.1, C.light); seg(r * 0.7, H - 1.1, r * 0.6, H, K.concrete); box(gb, f, 0.12, -0.12, 0.12, H, H + 6, K.red);
}
/** Gate: a guard's cabin, and a red and white barrier over each lane. */
function gate(gb: GeomBuilder, g: Part, Y: Level) {
  const f: Frame = { x: g.x!, z: g.z!, y: Y(g.x!, g.z!), tx: Math.cos(g.rot!), tz: Math.sin(g.rot!) }, w = g.w! / 2;
  box(gb, f, 2, w + 1, w + 4, -0.3, 2.7, K.concrete, -1); box(gb, f, 2.4, w + 0.6, w + 4.4, 2.7, 2.95, C.dark, -1); box(gb, f, 1.4, w + 0.95, w + 1, 1.1, 2.2, C.glass, -1);
  for (const s of [-1, 1]) { box(gb, f, 0.22, s * (w + 0.4) - 0.22, s * (w + 0.4) + 0.22, 0, 1.2, C.dark, s * 1.5); for (let i = 0; i < 5; i++) { const a = s * (w + 0.2 - (i * (w - 0.1)) / 5), b = s * (w + 0.2 - ((i + 1) * (w - 0.1)) / 5); box(gb, f, 0.07, Math.min(a, b), Math.max(a, b), 0.95, 1.1, i % 2 ? K.white : K.red, s * 1.5); } }
  for (const s of [-1, 1]) box(gb, f, 0.35, s * (w + 5.6) - 0.35, s * (w + 5.6) + 0.35, -0.3, 2.9, K.concrete);
}
/** Fence: a low concrete footing, posts and three rails, open enough to see the airfield through. */
function fence(gb: GeomBuilder, p: number[], Y: Level) {
  const strip = (a: V3, b: V3, h: number, rgb: RGB) => { const L = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1, nx = (b[2] - a[2]) / L, nz = -(b[0] - a[0]) / L; for (const s of [1, -1]) { const k = gb.v(a[0], a[1], a[2], nx * s, 0, nz * s, ...rgb); gb.v(b[0], b[1], b[2], nx * s, 0, nz * s, ...rgb); gb.v(b[0], b[1] + h, b[2], nx * s, 0, nz * s, ...rgb); gb.v(a[0], a[1] + h, a[2], nx * s, 0, nz * s, ...rgb); if (s > 0) { gb.tri(k, k + 2, k + 1); gb.tri(k, k + 3, k + 2); } else { gb.tri(k, k + 1, k + 2); gb.tri(k, k + 2, k + 3); } } };
  for (let i = 0; i + 3 < p.length; i += 2) {
    const L = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]), n = Math.max(1, Math.round(L / 8)), q = (k: number, h: number): V3 => { const x = p[i] + ((p[i + 2] - p[i]) * k) / n, z = p[i + 1] + ((p[i + 3] - p[i + 1]) * k) / n; return [x, Y(x, z) + h, z]; };
    for (let k = 0; k < n; k++) { const a = q(k, 0); strip(q(k, -0.4), q(k + 1, -0.4), 0.95, K.concrete); for (const h of [1.1, 1.75, 2.4]) strip(q(k, h), q(k + 1, h), 0.09, C.steel); gb.box(a[0], a[2], a[1], a[1] + 2.75, 0.14, 0.14, 0, C.steel); }
  }
}
const mast = (gb: GeomBuilder, s: Part, Y: Level) => { const f: Frame = { x: s.x!, z: s.z!, y: Y(s.x!, s.z!), tx: 1, tz: 0 }; box(gb, f, 0.9, -0.9, 0.9, -0.3, 0.5, K.concrete); box(gb, f, 0.25, -0.25, 0.25, 0.5, 24, C.steel); box(gb, f, 2, -0.3, 0.3, 23.4, 24.6, K.dark); box(gb, f, 0.3, -2, 2, 23.4, 24.6, K.dark); };
const sock = (gb: GeomBuilder, s: Part, Y: Level) => { const f: Frame = { x: s.x!, z: s.z!, y: Y(s.x!, s.z!), tx: 0.94, tz: 0.34 }; box(gb, f, 0.09, -0.09, 0.09, 0, 6.6, K.white); for (let i = 0; i < 5; i++) { const e = (k: number) => ringOf(0.55 - k * 0.07, 6.2 - k * 0.12, 6).map(([o, h]) => at(f, o, h, 0.2 + k * 0.8)); solid(gb, e(i), e(i + 1), i % 2 ? K.white : K.sock); } };

/** Everything an airport is made of. */
export function buildAirfield(A: Airport): AirfieldMesh {
  const m: AirfieldMesh = { apron: new GeomBuilder(), shoulder: new GeomBuilder(), taxi: new GeomBuilder(), runway: new GeomBuilder(), paint: new GeomBuilder(), body: new GeomBuilder(), fine: new GeomBuilder() }, Y = levelOf(A);
  const strips = A.parts.filter((p) => p.k === 'runway'), clear = (x: number, z: number) => !strips.some((r) => near(r.p!, x, z) < r.w! / 2 + 2);
  for (const g of A.pave) { const up = g.s === 1 ? UP.shoulder : UP.taxi; drapePolygon(g.s === 1 ? m.shoulder : m.taxi, new Float32Array(g.r), [], (x, z) => Y(x, z) + up, [K.taxi, K.shoulder, K.strip][g.s], 25); }
  for (let i = 0, t = A.ticks ?? []; i < t.length; i += 4) band(m.paint, t.slice(i, i + 4), 0.45, Y, UP.shoulder + UP.paint, K.yellow);
  for (const p of A.parts) switch (p.k) {
    case 'runway': runway(m, p, Y); break;
    case 'taxiway': taxiway(m, p, Y, clear, strips); break;
    case 'apron': drapePolygon(m.apron, new Float32Array(p.r!), [], (x, z) => Y(x, z) + UP.apron, K.apron, 25); break;
    case 'stand': stand(m, p, Y); break;
    case 'bridge': jetBridge(m.body, p, Y); break;
    case 'hangar': hangar(m.body, p, Y); break;
    case 'tower': tower(m.body, p, Y); break;
    case 'hold': hold(m, p, Y); break;
    case 'crossing': crossing(m, p, Y); break;
    case 'gate': gate(m.fine, p, Y); break;
    case 'road': band(m.shoulder, p.p!, p.w!, Y, UP.apron + 0.04, K.road); break;
    case 'fence': for (const r of p.runs!) fence(m.fine, r, Y); break;
    case 'mast': mast(m.fine, p, Y); break;
    case 'sock': sock(m.fine, p, Y); break;
    case 'helipad': helipad(m, p, Y); break;
    case 'terminal': terminal(m, p, Y); break;
    case 'forecourt': forecourt(m, p, Y); break;
    case 'parking': parking(m, p, Y); break;
  }
  return m;
}
type Rect = [number, number, number, number];
export interface Cover { line?: Float32Array; hw?: number; ring?: Float32Array; carve: boolean; code: number; cover: number; box: Rect }
/** What the airport's surfaces cover: the terrain isn't drawn under them. In short lengths, so a small part of the map can be asked for. */
export function airfieldCover(A: Airport): Cover[] {
  const out: Cover[] = [], box = (p: ArrayLike<number>, m: number): Rect => { const b: Rect = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < p.length; i += 2) { b[0] = Math.min(b[0], p[i] - m); b[1] = Math.min(b[1], p[i + 1] - m); b[2] = Math.max(b[2], p[i] + m); b[3] = Math.max(b[3], p[i + 1] + m); } return b; };
  const outer = A.pave.some((g) => g.s === 1);
  for (const g of A.pave) if (outer ? true : g.s !== 1) out.push({ ring: new Float32Array(g.r), carve: false, code: 0, cover: 0, box: box(g.r, 2) });
  for (const p of A.parts) {
    if (p.k === 'apron') out.push({ ring: new Float32Array(p.r!), carve: false, code: 0, cover: 0.5, box: box(p.r!, 2) });
    else if (p.k === 'runway' || p.k === 'road') for (let i = 0; i + 3 < p.p!.length; i += 2) {
      const [ax, az, bx, bz] = p.p!.slice(i, i + 4), n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 80)), hw = p.w! / 2, at = (k: number) => [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
      for (let k = 0; k < n; k++) { const l = new Float32Array([...at(k), ...at(k + 1)]); out.push({ line: l, hw, carve: false, code: 0, cover: hw - 0.5, box: box(l, hw + 2) }); }
    }
  }
  return out;
}
export const inOutline = (x: number, z: number, g: ArrayLike<number>) => { let c = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
export const lineDist = near;
/** Somewhere well inside an outline: the middle, or for an L or an X the roomiest place. */
export function heart(g: number[]): [number, number] {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < g.length; i += 2) { x0 = Math.min(x0, g[i]); x1 = Math.max(x1, g[i]); z0 = Math.min(z0, g[i + 1]); z1 = Math.max(z1, g[i + 1]); }
  const e = [...g, g[0], g[1]], N = 14; let best: [number, number] = [(x0 + x1) / 2, (z0 + z1) / 2], d = -1;
  for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) { const x = x0 + ((x1 - x0) * i) / N, z = z0 + ((z1 - z0) * j) / N; if (!inOutline(x, z, g)) continue; const k = near(e, x, z); if (k > d) { d = k; best = [x, z]; } }
  return best;
}
