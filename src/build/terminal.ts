// Terminal buildings for the airports: a glass front between floor slabs under a roof that stands out over it, for any
// outline; and Mumbai's Terminal 2 from its architects' drawings (tools/airport/t2.mjs): one roof on mushroom columns,
// open in front over the raised drop-off, the piers round it, the garden and the car park. Everything is closed: each
// slab, roof and rim has its top, its edge and its underside, so nothing is seen through from any side.
import { at, C, rect, solid, type Frame, type RGB, type V3 } from './bays';
import { drapePolygon, GeomBuilder, rgbHex, signedArea } from './geom';
import type { AirfieldMesh, Part } from './airfield';

/** Terminal 2's own measures, heights over the aircraft parking. */
export interface Big { levels: number[]; up: number; pier: number; top: number; under: number; peak: number; front: number; x: number; roof: number[]; body: number[][]; hall: number[]; cols: number[]; louvre: number[]; axes: number[][] }
export interface Fore { x: number; front: number; row: number; flat: number; tiles: number[][]; rings: number[][]; lines: number[][]; feet: number[]; gaps: number[][]; garden: number[]; hall: number[]; cores: number[][] }

// (the underside of the roof is lit from below, as it is: brighter than daylight alone would leave it)
const lit = (h: number, k: number): RGB => rgbHex(h).map((v) => v * k) as RGB;
const K = {
  concrete: rgbHex(0xd5d4cf), sand: rgbHex(0xd8ccb6), roof: rgbHex(0xe8dfcc), rim: rgbHex(0xf4f0e6), joint: rgbHex(0xb3a78f), cone: rgbHex(0x9b9f92), light: rgbHex(0x8fa0a4), soffit: lit(0xf3eee2, 1.7), coffer: lit(0xdcd3c0, 1.35), lamp: lit(0xfffbee, 2.6),
  mullion: rgbHex(0xd9dee0), glass: rgbHex(0x8fa9b3), deep: rgbHex(0x5f757f), gold: rgbHex(0xc9ab6b), road: rgbHex(0x98999d), kerb: rgbHex(0xc9c6bd), white: rgbHex(0xf2f2ee), green: rgbHex(0xb3c79c), tree: rgbHex(0x7f9a78), path: rgbHex(0xcfc4ad), path2: rgbHex(0xd2d2cf), louvre: rgbHex(0x8e938f), sign: rgbHex(0x24282c),
};
type Edge = (i: number) => boolean;
/** An outline turned the one way everything here takes it (its outside to the right-hand normal of each side). */
const turned = (r: number[]) => { if (signedArea(r) > 0) return r; const o: number[] = []; for (let i = r.length - 2; i >= 0; i -= 2) o.push(r[i], r[i + 1]); return o; };
/** The outline moved out by d (mitred, held at sharp corners). */
function moved(r: number[], d: number): number[] {
  if (!d) return r;
  const n = r.length, o: number[] = [];
  for (let i = 0; i < n; i += 2) {
    const a = (i - 2 + n) % n, b = (i + 2) % n, ux = r[i] - r[a], uz = r[i + 1] - r[a + 1], vx = r[b] - r[i], vz = r[b + 1] - r[i + 1], lu = Math.hypot(ux, uz) || 1, lv = Math.hypot(vx, vz) || 1;
    const ax = uz / lu, az = -ux / lu, bx = vz / lv, bz = -vx / lv, k = d / Math.max(0.5, 1 + ax * bx + az * bz);
    o.push(r[i] + (ax + bx) * k, r[i + 1] + (az + bz) * k);
  }
  return o;
}
/** The faces between two outlines with the same points, side by side: up the one is an outer wall, inwards a top, outwards an underside. */
function loft(gb: GeomBuilder, A: number[], ya: number, B: number[], yb: number, rgb: RGB) {
  const n = A.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n, ex = A[j] - A[i], ez = A[j + 1] - A[i + 1], wx = (B[i] + B[j] - A[i] - A[j]) / 2, wy = yb - ya, wz = (B[i + 1] + B[j + 1] - A[i + 1] - A[j + 1]) / 2;
    let nx = wy * ez, ny = wz * ex - wx * ez, nz = -wy * ex; const L = Math.hypot(nx, ny, nz);
    if (L < 1e-7) continue;
    nx /= L; ny /= L; nz /= L;
    const k = gb.v(A[i], ya, A[i + 1], nx, ny, nz, ...rgb); gb.v(A[j], ya, A[j + 1], nx, ny, nz, ...rgb); gb.v(B[j], yb, B[j + 1], nx, ny, nz, ...rgb); gb.v(B[i], yb, B[i + 1], nx, ny, nz, ...rgb);
    gb.tri(k, k + 2, k + 1); gb.tri(k, k + 3, k + 2);
  }
}
/** A profile (out from the wall, height) carried round an outline. */
function round(gb: GeomBuilder, r: number[], y: number, prof: [number, number][], rgb: RGB) {
  const rings = prof.map(([d]) => moved(r, d));
  for (let i = 0; i + 1 < prof.length; i++) loft(gb, rings[i], y + prof[i][1], rings[i + 1], y + prof[i + 1][1], rgb);
}
/** A flat face over an outline, looking up or down. */
function cap(gb: GeomBuilder, r: number[], y: number, rgb: RGB, down = false) {
  const v = gb.nor.length, t = gb.idx.length;
  drapePolygon(gb, new Float32Array(r), [], () => y, rgb, 1e6);
  if (!down) return;
  for (let i = v; i < gb.nor.length; i++) gb.nor[i] = -gb.nor[i];
  for (let i = t; i < gb.idx.length; i += 3) [gb.idx[i + 1], gb.idx[i + 2]] = [gb.idx[i + 2], gb.idx[i + 1]];
}
/** A closed block over an outline. */
export function block(gb: GeomBuilder, r0: number[], y0: number, y1: number, rgb: RGB, top: RGB = rgb) { const r = turned(r0); loft(gb, r, y0, r, y1, rgb); cap(gb, r, y1, top); cap(gb, r, y0, rgb, true); }
/** Something at every so many metres along the sides of an outline. */
function along(r: number[], step: number, f: (x: number, z: number, yaw: number, i: number) => void, on?: Edge) {
  for (let i = 0; i < r.length; i += 2) { if (on && !on(i)) continue; const j = (i + 2) % r.length, L = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]), k = Math.round(L / step), yaw = Math.atan2(r[j + 1] - r[i + 1], r[j] - r[i]); for (let q = 0; q < k; q++) f(r[i] + ((r[j] - r[i]) * (q + 0.5)) / k, r[i + 1] + ((r[j + 1] - r[i + 1]) * (q + 0.5)) / k, yaw, i); }
}
const inside = (x: number, z: number, g: number[]) => { let c = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
/** Well inside: d metres from the sides, near enough. */
const deepIn = (x: number, z: number, g: number[], d: number) => inside(x, z, g) && [[d, 0], [-d, 0], [0, d], [0, -d]].every(([a, b]) => inside(x + a, z + b, g));

/** The outside of a terminal: a plinth, glass from it to the roof, a slab's edge at each floor, posts and rails on the glass, the roof standing out, its rim and what's on it. */
function shell(gb: GeomBuilder, r0: number[], y: number, levels: number[], H: number, o: { post: number; out: number; fascia: number; roof: RGB; plinth?: number; kit?: number }) {
  const r = turned(r0), foot = o.plinth ?? 0.7, eave = H - o.fascia;
  round(gb, r, y, [[0.12, -1.5], [0.12, foot], [0, foot]], K.concrete);
  round(gb, r, y, [[0, foot], [0, eave]], K.glass);
  for (const l of levels) round(gb, r, y, [[0, l - 0.9], [0.4, l - 0.9], [0.4, l + 0.15], [0, l + 0.15]], C.light);
  // a rail between floors, and the shaded glass under each slab
  [...levels, eave].forEach((l, i) => { const from = i ? levels[i - 1] + 0.15 : foot, to = i < levels.length ? l - 0.9 : l; if (to - from > 3.2) round(gb, r, y, [[0, to - 1.3], [0.14, to - 1.3], [0.14, to - 1.12], [0, to - 1.12]], K.mullion); if (to - from > 1.5) round(gb, r, y, [[0.03, to - 1.1], [0.03, to]], K.deep); });
  along(r, o.post, (x, z, yaw) => gb.box(x, z, y + foot, y + eave, 0.22, 0.9, yaw, K.mullion));
  round(gb, r, y, [[0, eave], [o.out, eave], [o.out, H], [-0.7, H], [-0.7, H - 0.6]], K.rim);
  const top = moved(r, -0.7); cap(gb, top, y + H - 0.6, o.roof);
  if (o.kit) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
    let yaw = 0, best = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, L = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]); if (L > best) { best = L; yaw = Math.atan2(r[j + 1] - r[i + 1], r[j] - r[i]); } }
    const c = Math.cos(yaw), s = Math.sin(yaw), mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, R = Math.hypot(x1 - x0, z1 - z0) / 2;
    for (let u = -R, i = 0; u < R; u += o.kit, i++) for (let v = -R, j = 0; v < R; v += o.kit * 0.7, j++) { const x = mx + u * c - v * s, z = mz + u * s + v * c; if (!deepIn(x, z, r, 6)) continue; if ((i + j * 2) % 5 === 0) gb.box(x, z, y + H - 0.6, y + H + 1.5, 4.2, 2.6, yaw, C.steel); else gb.box(x, z, y + H - 0.6, y + H - 0.15, 3, 1.4, yaw, C.glass); }
  }
}
/** Terminal: for any outline and height, floors at an even spacing. */
export function terminal(m: AirfieldMesh, t: Part, Y: (x: number, z: number) => number) {
  const r = t.r!, n = r.length, H = t.h!; let y = 0; for (let i = 0; i < n; i += 2) y += Y(r[i], r[i + 1]) / (n / 2);
  if (t.big) { bigTerminal(m, t.big, t.y ?? y); return; }
  const floors = Math.max(1, Math.round((H - 1.5) / 5.5)), each = (H - 1.5) / floors;
  shell(m.body, r, y, Array.from({ length: floors - 1 }, (_, i) => (i + 1) * each), H, { post: 4.5, out: H > 8 ? 2.6 : 1.4, fascia: 1.5, roof: C.roof, kit: 22 });
}

/** A round shape from outlines at rising heights. */
const turn = (gb: GeomBuilder, x: number, z: number, y: number, prof: [number, number][], rgb: RGB, n = 16, squash: (a: number) => number = () => 1) => {
  const ring = (k: number) => Array.from({ length: n }, (_, i) => { const a = -(i / n) * 2 * Math.PI, q = k * squash(a); return [x + q * Math.sin(a), z + q * Math.cos(a)]; }).flat();
  const R = prof.map(([k]) => turned(ring(k))); for (let i = 0; i + 1 < prof.length; i++) loft(gb, R[i], y + prof[i][1], R[i + 1], y + prof[i + 1][1], rgb);
  return R;
};
function bigTerminal(m: AirfieldMesh, b: Big, y: number) {
  const gb = m.body, roof = turned(b.roof), hall = turned(b.hall), T = b.top, U = b.under, cols: [number, number][] = []; for (let i = 0; i < b.cols.length; i += 2) cols.push([b.cols[i], b.cols[i + 1]]);
  // ---- the piers and the shops between them
  for (const g of b.body) shell(gb, g, y, b.levels, b.pier, { post: 4.5, out: 0.9, fascia: 2.1, roof: K.sand, plinth: 1.2 });
  const deck = y + b.pier - 0.6, over = (x: number, z: number) => b.body.some((g) => deepIn(x, z, g, 2)) && !inside(x, z, roof);
  const F = (p: number[], up: number): Frame[] => Array.from({ length: p.length / 2 }, (_, i) => { const a = Math.max(0, i - 1) * 2, c = Math.min(p.length / 2 - 1, i + 1) * 2, L = Math.hypot(p[c] - p[a], p[c + 1] - p[a + 1]) || 1; return { x: p[i * 2], z: p[i * 2 + 1], y: up, tx: (p[c] - p[a]) / L, tz: (p[c + 1] - p[a + 1]) / L }; });
  const strip = F(b.louvre, deck); for (let i = 0; i + 1 < strip.length; i++) solid(gb, rect(-2.6, 2.6, -0.3, 0.9).map(([o, h]) => at(strip[i], o, h)), rect(-2.6, 2.6, -0.3, 0.9).map(([o, h]) => at(strip[i + 1], o, h)), K.louvre, (i ? 0 : 1) | (i + 2 < strip.length ? 0 : 2));
  // joints across the piers' roofs, and small roof lights between them
  for (const a of b.axes) {
    const L = Math.hypot(a[2] - a[0], a[3] - a[1]), tx = (a[2] - a[0]) / L, tz = (a[3] - a[1]) / L, yaw = Math.atan2(tz, tx);
    for (let s = 6, i = 0; s < L; s += 11, i++) {
      const x = a[0] + tx * s, z = a[1] + tz * s;
      if (i % 3 === 0) { let p = 0, q = 0; while (p < 90 && over(x - tz * (p + 1), z + tx * (p + 1))) p++; while (q < 90 && over(x + tz * (q + 1), z - tx * (q + 1))) q++; if (p + q > 8 && over(x, z)) gb.box(x - (tz * (p - q)) / 2, z + (tx * (p - q)) / 2, deck - 0.2, deck + 0.12, 0.5, p + q, yaw, K.joint); }
      else for (const o of [-7, 7]) if (over(x + tz * o, z - tx * o)) gb.box(x + tz * o, z - tx * o, deck - 0.2, deck + 0.45, 1.7, 1.7, yaw, C.glass);
    }
  }
  // ---- the hall under the roof: glass all round, and in front the cable-hung wall over the way in
  loft(gb, hall, y - 1, hall, y + U + 0.6, K.glass);
  const zf = b.front, x0 = Math.min(...hall.filter((_, i) => i % 2 === 0 && Math.abs(hall[i + 1] - zf) < 1)), x1 = Math.max(...hall.filter((_, i) => i % 2 === 0 && Math.abs(hall[i + 1] - zf) < 1)), wide = x1 - x0, bars = Math.round(wide / 2.83);
  for (let i = 0; i <= bars; i++) gb.box(x0 + (wide * i) / bars, zf, y + b.up, y + U + 0.3, i % 4 ? 0.09 : 0.2, i % 4 ? 0.3 : 0.7, 0, K.mullion);
  for (let h = b.up + 2.5; h < U; h += 2.5) solid(gb, box3(x0, x1, y + h - 0.05, y + h + 0.05, zf - 0.16)[0], box3(x0, x1, y + h - 0.05, y + h + 0.05, zf + 0.1)[1], K.mullion);
  // the ways in: gold-lined porches with dark doors, between the columns
  for (let i = -4; i < 4; i++) {
    const x = b.x + (i + 0.5) * 34, w = 6, d = 4.2, z = zf - d / 2, a = y + b.up;
    for (const s of [-1, 1]) gb.box(x + s * w, z, a, a + 4.3, 0.5, d, 0, K.gold);
    solid(gb, box3(x - w - 0.6, x + w + 0.6, a + 4.3, a + 5, zf - d - 0.4)[0], box3(x - w - 0.6, x + w + 0.6, a + 4.3, a + 5, zf + 0.1)[1], K.gold);
    gb.box(x, zf - 1.2, a, a + 4.3, w * 2 - 0.5, 0.2, 0, C.dark); for (const s of [-3, -1, 1, 3]) gb.box(x + s * 1.4, zf - 1.35, a, a + 3, 0.12, 0.12, 0, K.white);
    gb.box(x, zf - d - 0.5, a + 5, a + 6.1, 5, 0.25, 0, K.sign);
  }
  // ---- the roof: flat on top, its edge sloping in underneath
  round(gb, roof, y, [[-5.6, U], [-0.25, T - 1.7], [0, T - 1.1], [0, T - 0.35], [-0.35, T], [-2.4, T], [-2.4, T - 0.25]], K.rim);
  cap(gb, moved(roof, -2.4), y + T - 0.25, K.roof); cap(gb, moved(roof, -5.6), y + U, K.soffit, true);
  // a cone over each column, drawn out to a point north and south, white at its tip
  const leaf = (a: number) => 1 + 0.42 * Math.pow(Math.abs(Math.cos(a)), 7);
  for (const [x, z] of cols) { const R = turn(gb, x, z, y, [[11.4, T - 0.5], [11.2, T + 0.15], [2.4, b.peak - 0.7], [2.2, b.peak - 0.2]], K.cone, 24, leaf); cap(gb, R[3], y + b.peak - 0.2, K.white); }
  // small square roof lights, corner to corner, in rows between the cones
  const near = (x: number, z: number, d: number) => cols.some(([a, c]) => Math.hypot(a - x, (c - z) / 1.35) < d), inner = moved(roof, -12), zb = cols[0][1];
  for (let j = -3; j < 28; j++) for (let i = -11; i <= 11; i++) { const x = b.x + i * 17 + (j % 2 ? 8.5 : 0), z = zb + j * 8; if (inside(x, z, inner) && !near(x, z, 14.5)) solid(gb, dia(x, z, y + T - 0.5, 2.9), dia(x, z, y + T + 0.35, 2.6), K.light); }
  // ---- underneath, in front: the coffers and their lamps, and the columns opening out into them
  const open = moved(roof, -7.5);
  for (let j = -5; j < 13; j++) for (let i = -42; i <= 42; i++) for (const k of [0, 1]) { const x = b.x + i * 4.25 + (k ? 2.125 : 0), z = zb + j * 4 + (k ? 2 : 0); if (z > zf - 2.5 || !inside(x, z, open) || near(x, z, 9)) continue; flat(gb, x, z, y + U - 0.03, 1.55, 1.45, K.coffer); if ((i + j * 3 + k) % 4 === 0) flat(gb, x, z, y + U - 0.06, 0.7, 0.65, K.lamp); }
  for (const [x, z] of cols) {
    if (z > zf - 4) continue;
    const P: [number, number][] = [[1.9, b.up], [1.85, b.up + 5.2], [2.15, b.up + 7.4], [3, b.up + 9.6], [4.6, b.up + 11.6], [7.2, b.up + 13.3], [10.6, b.up + 14.4], [15, U + 0.05]], n = 16, R = turn(gb, x, z, y, [[1.9, -1], ...P], K.soffit, n);
    // the pattern on it: a sunk panel in every other face, as the real ones are cast
    for (let k = 2; k < P.length; k++) for (let i = 0; i < n; i++) if ((i + k) % 2 === 0) { const A = R[k], B = R[k + 1], j = (i + 1) % n, c = (u: number, v: number): V3 => { const e = [0, 1].map((q) => (A[i * 2 + q] * (1 - u) + A[j * 2 + q] * u) * (1 - v) + (B[i * 2 + q] * (1 - u) + B[j * 2 + q] * u) * v); const h = P[k - 1][1] + (P[k][1] - P[k - 1][1]) * v, d = Math.hypot(e[0] - x, e[1] - z) || 1; return [e[0] + ((e[0] - x) / d) * 0.05, y + h - 0.05, e[1] + ((e[1] - z) / d) * 0.05]; }; face(gb, [c(0.18, 0.14), c(0.82, 0.14), c(0.82, 0.86), c(0.18, 0.86)], K.coffer); }
    turn(gb, x, z, y, [[3.4, b.up - 0.1], [3.4, b.up + 0.9], [1.8, b.up + 0.9]], K.kerb, 6);
  }
}
/** A box from its two ends along z. */
const box3 = (x0: number, x1: number, y0: number, y1: number, z: number): [V3[], V3[]] => { const g: V3[] = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]; return [g, g]; };
const dia = (x: number, z: number, y: number, k: number): V3[] => [[x - k, y, z], [x, y, z - k], [x + k, y, z], [x, y, z + k]];
/** A four-sided face, seen from the side its points go round as the outside of a wall does. */
function face(gb: GeomBuilder, q: V3[], rgb: RGB) {
  const [a, b, , d] = q, e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
  let nx = w[1] * e[2] - w[2] * e[1], ny = w[2] * e[0] - w[0] * e[2], nz = w[0] * e[1] - w[1] * e[0]; const L = Math.hypot(nx, ny, nz) || 1; nx /= L; ny /= L; nz /= L;
  const k = q.map((p) => gb.v(p[0], p[1], p[2], nx, ny, nz, ...rgb))[0]; gb.tri(k, k + 2, k + 1); gb.tri(k, k + 3, k + 2);
}
/** A diamond on the underside, looking down. */
function flat(gb: GeomBuilder, x: number, z: number, y: number, a: number, b: number, rgb: RGB) {
  const k = gb.v(x - a, y, z, 0, -1, 0, ...rgb); gb.v(x, y, z - b, 0, -1, 0, ...rgb); gb.v(x + a, y, z, 0, -1, 0, ...rgb); gb.v(x, y, z + b, 0, -1, 0, ...rgb);
  gb.tri(k, k + 1, k + 2); gb.tri(k, k + 2, k + 3);
}

const lineNear = (g: number[], x: number, z: number) => { let d = Infinity; for (let i = 0; i < g.length; i += 2) { const j = (i + 2) % g.length, dx = g[j] - g[i], dz = g[j + 1] - g[i + 1], u = Math.max(0, Math.min(1, ((x - g[i]) * dx + (z - g[i + 1]) * dz) / (dx * dx + dz * dz || 1e-9))); d = Math.min(d, Math.hypot(g[i] + dx * u - x, g[i + 1] + dz * u - z)); } return d; };
/** An outline with points close enough to follow a slope. */
const fine = (g: number[]) => { const o: number[] = []; for (let i = 0; i < g.length; i += 2) { const j = (i + 2) % g.length, k = Math.max(1, Math.ceil(Math.hypot(g[j] - g[i], g[j + 1] - g[i + 1]) / 7)); for (let q = 0; q < k; q++) o.push(g[i] + ((g[j] - g[i]) * q) / k, g[i + 1] + ((g[j + 1] - g[i + 1]) * q) / k); } return o; };
/** The raised drop-off before Terminal 2: the lanes under its roof and the roads into them on their piers, the arrivals hall below, the garden along it. */
export function forecourt(m: AirfieldMesh, t: Part, Y: (x: number, z: number) => number) {
  const f = t.deck!, gb = m.body, y = t.y ?? Y(t.r![0], t.r![1]), H = y + t.h!, X = f.x, garden = turned(f.garden), hall = turned(f.hall);
  // level under the roof and round the garden, then one slope down to the city's raised roads (as tools/airport/t2.mjs has it)
  const D = (_: number, z: number) => { const d = f.flat - z; return H - (d <= 0 ? 0 : 0.045 * (d < 70 ? (d * d) / 140 : d - 35)); };
  for (const g of f.tiles) { drapePolygon(gb, new Float32Array(g), [], D, K.road, 1e6); const v = gb.nor.length, k = gb.idx.length; drapePolygon(gb, new Float32Array(g), [], (x, z) => D(x, z) - 1.3, K.concrete, 1e6); for (let i = v; i < gb.nor.length; i++) gb.nor[i] = -gb.nor[i]; for (let i = k; i < gb.idx.length; i += 3) [gb.idx[i + 1], gb.idx[i + 2]] = [gb.idx[i + 2], gb.idx[i + 1]]; }
  // its edge all round, and a footpath and a wall along it, but not at the doors, the garden or where the city's roads come in
  const ends = f.lines.map((l) => (l[1] < l[l.length - 1] ? [l[0], l[1]] : [l[l.length - 2], l[l.length - 1]])).filter((q) => q[1] < f.flat);
  f.rings.forEach((g0) => {
    const g = fine(g0), n = g.length, hole = f.rings.some((q) => q !== g0 && inside(g0[0], g0[1], q)), r = turned(g), o = hole ? [...Array(n / 2).keys()].reverse().flatMap((i) => [r[i * 2], r[i * 2 + 1]]) : r;
    const off = (d: number) => { const a = moved(r, hole ? d : -d); return hole ? [...Array(n / 2).keys()].reverse().flatMap((i) => [a[i * 2], a[i * 2 + 1]]) : a; }, wall = off(0.3), path = off(1.7);
    const q = (A: number[], a: number, B: number[], b: number, i: number, rgb: RGB) => { const j = (i + 2) % n, P = (G: number[], k: number, u: number): V3 => [G[k], D(G[k], G[k + 1]) + u, G[k + 1]]; face(gb, [P(A, i, a), P(A, j, a), P(B, j, b), P(B, i, b)], rgb); };
    const on: boolean[] = []; for (let i = 0; i < n; i += 2) { const j = (i + 2) % n, x = (o[i] + o[j]) / 2, z = (o[i + 1] + o[j + 1]) / 2; on.push(!(z > f.front - 1.5 || ends.some((e) => Math.abs(z - e[1]) < 0.6 && Math.abs(o[i + 1] - o[j + 1]) < 0.4 && Math.abs(x - e[0]) < 25) || (z > -2240 && lineNear(garden, x, z) < 1.2))); }
    for (let i = 0; i < n; i += 2) {
      q(o, -1.3, o, on[i / 2] ? 1 : 0, i, K.kerb); if (!on[i / 2]) continue;
      q(o, 1, wall, 1, i, K.rim); q(wall, 1, wall, 0.16, i, K.kerb); q(wall, 0.16, path, 0.16, i, K.path2); q(path, 0.16, path, -0.05, i, K.kerb);
      for (const [k, e] of [[i, -1], [(i + 2) % n, 1]]) if (!on[(i / 2 + e + n / 2) % (n / 2)]) { const P = (G: number[], u: number): V3 => [G[k], D(G[k], G[k + 1]) + u, G[k + 1]], F4 = (a: V3, b: V3, c: V3, d: V3) => face(gb, e > 0 ? [a, b, c, d] : [b, a, d, c], K.kerb); F4(P(o, -0.05), P(wall, -0.05), P(wall, 1), P(o, 1)); F4(P(wall, -0.05), P(path, -0.05), P(path, 0.16), P(wall, 0.16)); }
    }
  });
  for (let i = 0; i < f.feet.length; i += 2) { const x = f.feet[i], z = f.feet[i + 1], h = D(x, z); turn(gb, x, z, 0, [[1.1, Math.min(y, Y(x, z)) - 5], [1.1, h - 3.4], [3, h - 1.25]], K.concrete, 12); }
  for (const [x0, x1, z] of f.gaps) gb.box((x0 + x1) / 2, z + 0.3, D(0, z) - 0.1, D(0, z) + 1, x1 - x0 + 0.6, 0.3, 0, K.kerb);
  // broken lines along the middle of the roads
  for (const l of f.lines) { let s = 0; for (let i = 0; i + 3 < l.length; i += 2) { const L = Math.hypot(l[i + 2] - l[i], l[i + 3] - l[i + 1]), tx = (l[i + 2] - l[i]) / L, tz = (l[i + 3] - l[i + 1]) / L; for (let u = 0; u < L; u += 1.2, s += 1.2) { if (s % 9 > 3.6) continue; const e = Math.min(L, u + 1.2), c: [number, number][] = [[u, 0.09], [e, 0.09], [e, -0.09], [u, -0.09]]; if (l[i + 1] + tz * e > f.row - 24) continue; const k = c.map(([a, o]) => { const x = l[i] + tx * a + tz * o, z = l[i + 1] + tz * a - tx * o; return m.paint.v(x, D(x, z) + 0.03, z, 0, 1, 0, ...K.white); })[0]; m.paint.tri(k, k + 2, k + 1); m.paint.tri(k, k + 3, k + 2); } } }
  // ---- arrivals, one floor below the road: glass towards the garden, under the slab
  loft(gb, hall, y - 1, hall, H - 1.2, K.glass);
  along(hall, 4, (x, z, yaw) => gb.box(x, z, y - 0.5, H - 1.3, 0.2, 0.6, yaw, K.mullion));
  for (const h of [5, 9.5]) round(gb, hall, y, [[0, h - 0.5], [0.3, h - 0.5], [0.3, h], [0, h]], C.light);
  // ---- the lanes: kerbed islands, the one the columns stand on wider; broken lines between; stripes to walk across to the doors
  const isl = (z: number, w: number, l: number, h = 0.18) => { const g = [X - l, z - w / 2, X + l, z - w / 2, X + l + w / 2, z, X + l, z + w / 2, X - l, z + w / 2, X - l - w / 2, z]; block(gb, g, H - 0.1, H + h, K.kerb); };
  isl(f.row, 7.5, 150); isl(f.row + 20.5, 2.6, 140); isl(f.row + 35.5, 1.6, 132);
  block(gb, [X - 165, f.front - 6.4, X + 165, f.front - 6.4, X + 165, f.front + 0.4, X - 165, f.front + 0.4], H - 0.1, H + 0.18, K.path);
  const mark = (x0: number, x1: number, z1: number, z2: number, rgb: RGB, up = 0.03) => { const k = m.paint.v(x0, H + up, z1, 0, 1, 0, ...rgb); m.paint.v(x1, H + up, z1, 0, 1, 0, ...rgb); m.paint.v(x1, H + up, z2, 0, 1, 0, ...rgb); m.paint.v(x0, H + up, z2, 0, 1, 0, ...rgb); m.paint.tri(k, k + 2, k + 1); m.paint.tri(k, k + 3, k + 2); };
  for (const [z, l] of [[f.row - 14.5, 130], [f.row - 9.5, 135], [f.row + 9, 140], [f.row + 14.2, 140], [f.row + 28, 134]]) for (let x = -l; x < l; x += 9) mark(X + x, X + x + 3.6, z - 0.09, z + 0.09, K.white);
  for (const u of [-85, -17, 17, 85]) for (const [a, b] of [[f.row - 23.5, f.row - 4], [f.row + 4, f.row + 19], [f.row + 22, f.row + 34.5], [f.row + 36.5, f.front - 6.6]]) for (let k = -3; k <= 3; k++) mark(X + u + k * 1.15 - 0.3, X + u + k * 1.15 + 0.3, a, b, K.white);
  // boards over the lanes: which doors for which airline
  for (const u of [-119, -51, 51, 119]) { gb.box(X + u, f.row + 20.5, H, H + 5.6, 0.25, 0.25, 0, C.steel); gb.box(X + u, f.row + 20.5, H + 4.3, H + 5.6, 5.4, 0.3, 0, K.sign); }
  // ---- the garden, level with the lanes: lawn, paths, trees; posts along its open side; two stair and lift halls
  block(gb, garden, H - 1.1, H + 0.05, K.kerb, K.path);
  const z1 = Math.max(...garden.filter((_, i) => i % 2)), lawn = (u0: number, u1: number, a: number, b: number) => block(gb, [X + u0, a, X + u1, a, X + u1, b, X + u0, b], H, H + 0.3, K.green);
  for (const s of [-1, 1]) for (const [a, b] of [[8, 26], [30, 48], [52, 70]]) lawn(s > 0 ? a : -b, s > 0 ? b : -a, -2255, z1 - 14);
  for (let u = -120; u < 120; u += 20) lawn(u + 1.5, u + 18.5, z1 - 8, z1 - 2.5);
  for (let u = -125; u <= 125.1; u += 12.5) gb.box(X + u, -2234.6, y - 3, H - 1, 0.8, 0.8, 0, K.concrete);
  for (const c of f.cores) { shell(gb, c, y, [5, 9.5, 16], 20.5, { post: 4, out: 0.7, fascia: 1, roof: C.steel }); }
  for (const s of [-1, 1]) for (const u of [13, 21, 35, 43, 57, 65]) for (const z of [-2251, -2243]) tree(gb, X + s * u, z, H + 0.3, 2.3);
}
const tree = (gb: GeomBuilder, x: number, z: number, y: number, k: number) => { gb.box(x, z, y - 0.2, y + k, 0.25, 0.25, 0, C.dark); turn(gb, x, z, y, [[0.05, k * 0.7], [k * 0.85, k * 1.15], [k * 0.75, k * 1.8], [0.05, k * 2.3]], K.tree, 7); };
/** A car park of open floors with a garden on top. */
export function parking(m: AirfieldMesh, t: Part, Y: (x: number, z: number) => number) {
  const gb = m.body, r = turned(t.r!), y = t.y ?? Y(r[0], r[1]), H = t.h!;
  loft(gb, r, y - 4, r, y + H - 0.6, K.deep);
  for (let h = 0; h < H - 1; h += 3.2) round(gb, r, y, [[0, h - 0.35], [0.45, h - 0.35], [0.45, h + 0.95], [0, h + 0.95]], K.concrete);
  along(r, 8, (x, z, yaw) => gb.box(x, z, y - 4, y + H - 0.6, 0.6, 0.9, yaw, K.concrete));
  round(gb, r, y, [[0, H - 0.8], [0.5, H - 0.8], [0.5, H + 0.7], [-0.3, H + 0.7], [-0.3, H]], K.kerb); cap(gb, moved(r, -0.3), y + H, K.path);
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); z0 = Math.min(z0, r[i + 1]); z1 = Math.max(z1, r[i + 1]); }
  for (let x = x0 + 14; x < x1 - 26; x += 24) { if (Math.abs(x + 9 - (x0 + x1) / 2) < 12) continue; block(gb, [x, z0 + 3, x + 19, z0 + 3, x + 19, z1 - 3, x, z1 - 3], y + H - 0.1, y + H + 0.3, K.green); for (const u of [4.5, 14.5]) for (const z of [z0 + 6.5, z1 - 6]) tree(gb, x + u, z, y + H + 0.3, 2.4); }
}
