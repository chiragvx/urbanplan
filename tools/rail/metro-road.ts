// One line per metro, on the exact middle of the road under it. Each line's route (metro.json.gz) is taken along the
// middle of its two tracks, then onto the median of the main road it follows: a two-way road's own median, or halfway
// between a pair of one-way carriageways. Where it crosses roads, runs beside one or turns away it keeps its own curve.
// The same line then is the viaduct (global.json.gz), the line on the map and what the stations stand on.
//   npm run bake:metro-road -- <pune|mumbai>      (after stations.mjs and the road thinning; safe to run again)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { samplePath } from '../../src/doc/ops';
import { typeFromParts } from '../../src/net/model';
import { REGIONS } from '../region-config.mjs';
import { clear, pieces } from './shared.mjs';

type P2 = [number, number];
const id = process.argv[2] ?? 'pune', out = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), id);
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()), put = (f: string, o: unknown) => fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(o), { level: 9 }));
const r2 = (v: number) => Math.round(v * 100) / 100, hyp = Math.hypot;
const H = 4, REACH = 13; // m between points; farthest a road's middle may be from the tracks as mapped

// the tracks and routes as mapped are kept beside the raw data: a run on a finished city starts from them again
const gf = path.join(out, 'global.json.gz'), mf = path.join(out, 'metro.json.gz'), G = gz(gf), M = gz(mf);
const keep = path.join('data', 'raw', 'rail', `${id}-metro-tracks.json`), old = fs.existsSync(keep) ? JSON.parse(fs.readFileSync(keep, 'utf8')) : null;
const isMetro = (l: any) => l.layer === 'metro', done = G.lines.some((l: any) => isMetro(l) && l.props.both);
if (done && !old) throw new Error(`${id}: the metro is on its roads already, but its mapped tracks (${keep}) are gone: bake the city again`);
const now = G.lines.filter((l: any) => isMetro(l) && !l.props.both), have = new Set(now.map((l: any) => l.id));
const src: { tracks: any[]; lines: Record<string, number[]>; stations: any[] } = done
  ? { tracks: old.tracks, lines: M.road ? old.lines : Object.fromEntries(M.lines.map((l: any) => [l.id, l.pts])), stations: M.road ? old.stations : M.stations }
  : { tracks: now, lines: Object.fromEntries(M.lines.map((l: any) => [l.id, l.pts])), stations: M.stations };
fs.mkdirSync(path.dirname(keep), { recursive: true });
fs.writeFileSync(keep, JSON.stringify({ tracks: src.tracks, lines: src.lines, stations: (src.stations = src.stations.map((s: any) => ({ id: s.id, x: s.x, z: s.z, rot: s.rot, ex: s.ex }))) }));

/** Pieces of lines, found by place. */
class Segs<T> {
  private m = new Map<string, [P2, P2, T][]>();
  constructor(private c = 40) {}
  add(p: P2[], t: T) { for (let i = 1; i < p.length; i++) { const a = p[i - 1], b = p[i], c = this.c; if (hyp(b[0] - a[0], b[1] - a[1]) < 1e-3) continue; for (let x = Math.floor(Math.min(a[0], b[0]) / c); x <= Math.floor(Math.max(a[0], b[0]) / c); x++) for (let z = Math.floor(Math.min(a[1], b[1]) / c); z <= Math.floor(Math.max(a[1], b[1]) / c); z++) { const k = `${x},${z}`, l = this.m.get(k); if (l) l.push([a, b, t]); else this.m.set(k, [[a, b, t]]); } } }
  /** those beside a point (nearest place of each, offset to the left of the way t) that run along t */
  beside(p: P2, t: P2, r: number, along = 0.94) {
    const S = new Set<[P2, P2, T]>(), L: { o: number; q: P2; d: number; same: boolean; t: T }[] = [], c = this.c, n = Math.ceil(r / c);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) for (const s of this.m.get(`${Math.floor(p[0] / c) + i},${Math.floor(p[1] / c) + j}`) ?? []) S.add(s);
    for (const [a, b, v] of S) {
      const dx = b[0] - a[0], dz = b[1] - a[1], l = hyp(dx, dz), u = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (l * l), k = (dx * t[0] + dz * t[1]) / l;
      if (Math.abs(k) < along || u < -0.5 / l || u > 1 + 0.5 / l) continue;
      const w = Math.max(0, Math.min(1, u)), q: P2 = [a[0] + dx * w, a[1] + dz * w], d = hyp(q[0] - p[0], q[1] - p[1]);
      if (d <= r) L.push({ o: (q[0] - p[0]) * t[1] - (q[1] - p[1]) * t[0], q, d, same: k > 0, t: v });
    }
    return L.sort((a, b) => a.d - b.d);
  }
}
const pairs = (a: ArrayLike<number>) => Array.from({ length: a.length / 2 }, (_, i): P2 => [a[i * 2], a[i * 2 + 1]]);
const even = (p: P2[], h: number) => { const o: P2[] = [p[0]]; let L = 0; for (let i = 1; i < p.length; i++) L += hyp(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); const n = Math.max(2, Math.round(L / h)), st = L / n; let at = st, acc = 0; for (let i = 1; i < p.length; i++) { const l = hyp(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); while (at <= acc + l + 1e-6 && o.length < n) { const u = (at - acc) / (l || 1); o.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * u, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * u]); at += st; } acc += l; } o.push(p[p.length - 1]); return o; };
const dirs = (p: P2[], k = 2): P2[] => p.map((_, i) => { const a = p[Math.max(0, i - k)], b = p[Math.min(p.length - 1, i + k)], l = hyp(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
const slim = (p: P2[], e: number): P2[] => { const on = new Uint8Array(p.length); on[0] = on[p.length - 1] = 1; const go: [number, number][] = [[0, p.length - 1]]; while (go.length) { const [a, b] = go.pop()!; let m = -1, w = e; const dx = p[b][0] - p[a][0], dz = p[b][1] - p[a][1], l2 = dx * dx + dz * dz || 1e-9; for (let i = a + 1; i < b; i++) { const u = Math.max(0, Math.min(1, ((p[i][0] - p[a][0]) * dx + (p[i][1] - p[a][1]) * dz) / l2)), d = hyp(p[i][0] - p[a][0] - dx * u, p[i][1] - p[a][1] - dz * u); if (d > w) { w = d; m = i; } } if (m > 0) { on[m] = 1; go.push([a, m], [m, b]); } } return p.filter((_, i) => on[i]); };
/** A smooth line through targets p, each held as firmly as w: least squares with its bending kept small over ~`len` m. */
function fair(p: P2[], w: number[], len: number): P2[] {
  const n = p.length; if (n < 5) return p;
  const lam = (len / H) ** 4, d = new Float64Array(n), e = new Float64Array(n), f = new Float64Array(n);
  for (let i = 0; i < n; i++) d[i] = w[i] + 1e-9;
  for (let i = 1; i + 1 < n; i++) { d[i - 1] += lam; d[i] += 4 * lam; d[i + 1] += lam; e[i - 1] -= 2 * lam; e[i] -= 2 * lam; f[i - 1] += lam; }
  const D = new Float64Array(n), E = new Float64Array(n), F = new Float64Array(n);
  for (let i = 0; i < n; i++) { D[i] = d[i] - (i > 0 ? E[i - 1] ** 2 * D[i - 1] : 0) - (i > 1 ? F[i - 2] ** 2 * D[i - 2] : 0); E[i] = (e[i] - (i > 0 ? E[i - 1] * F[i - 1] * D[i - 1] : 0)) / D[i]; F[i] = f[i] / D[i]; }
  const o = p.map((): P2 => [0, 0]);
  for (const c of [0, 1] as const) { const y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = w[i] * p[i][c] - (i > 0 ? E[i - 1] * y[i - 1] : 0) - (i > 1 ? F[i - 2] * y[i - 2] : 0); for (let i = n - 1; i >= 0; i--) o[i][c] = y[i] / D[i] - (i + 1 < n ? E[i] * o[i + 1][c] : 0) - (i + 2 < n ? F[i] * o[i + 2][c] : 0); }
  return o;
}

// ---------------- roads, with the place of their median ----------------
const RANK: Record<string, number> = { motorway: 0, trunk: 0, primary: 0.1, secondary: 0.2, tertiary: 0.35, unclassified: 0.7, residential: 0.7, living_street: 0.8 };
interface Road { id: string; cls: string; name: string; one: boolean; cw: number }
const roads = new Segs<Road>(), secs = new Map<string, any>();
for (const f of fs.readdirSync(path.join(out, 'p')).filter((q) => q.endsWith('.json.gz'))) for (const o of gz(path.join(out, 'p', f)).objs) if (o.kind === 'section' && RANK[o.cls] !== undefined) secs.set(o.id, o);
for (const s of secs.values()) {
  const t = typeFromParts(s.parts), mid = (() => { // left of the road's own line
    if (t.oneway || !t.lanesB) return 0;
    let o = t.hwL, last = 0; const at: number[] = [], med: number[] = [];
    for (const p of t.parts) { if (p.kind === 'median') med.push(o - p.width / 2); if (p.dir) { if (last && p.dir !== last) at.push(o); last = p.dir; } o -= p.width; }
    return med.length === 1 ? med[0] : at.length === 1 ? (med.sort((a, b) => Math.abs(a - at[0]) - Math.abs(b - at[0]))[0] ?? at[0]) : 0;
  })();
  const S = samplePath(s.path, 10).pts as P2[], T = dirs(S, 1);
  roads.add(S.map((q, i): P2 => [q[0] + T[i][1] * mid, q[1] - T[i][0] * mid]), { id: s.id, cls: s.cls, name: s.name, one: t.oneway, cw: t.cwL });
}

// ---------------- each line's middle, then its road ----------------
const main = src.tracks.filter((l) => !l.props.service), tracks = new Segs<any>();
for (const l of main) tracks.add(pairs(l.pts), l);
interface Spine { id: string; name: string; raw: P2[]; T: P2[]; pts: P2[]; kind: ('up' | 'ground' | 'under')[]; on: boolean[]; shared: boolean[]; off: number[]; beside: boolean }
const spines: Spine[] = [];
for (const l of M.lines) {
  // along the tracks: halfway between the two, smooth where the route changes from one to the other
  let p = even(pairs(src.lines[l.id]), H), T = dirs(p, 3); const kind: Spine['kind'] = [];
  const mid = p.map((q, i): P2 | null => {
    const near = tracks.beside(q, T[i], 14, 0.9), a = near[0]; if (!a) { kind.push(kind[i - 1] ?? 'up'); return null; }
    kind.push(a.t.props.tunnel ? 'under' : a.t.props.bridge ? 'up' : 'ground');
    const b = near.find((k) => k.t !== a.t && Math.abs(k.o - a.o) >= 2 && Math.abs(k.o - a.o) <= 12 && k.t.props.tunnel === a.t.props.tunnel);
    return b ? [(a.q[0] + b.q[0]) / 2, (a.q[1] + b.q[1]) / 2] : a.q;
  });
  p = fair(p.map((q, i) => mid[i] ?? q), mid.map((q) => (q ? 1 : 0.05)), 14); T = dirs(p, 3);
  // which road's middle at each point (or none): the cheapest way through them all, changes costing most.
  // A line that runs beside its road nearly all the way (Mumbai's Line 7: the highway's flyovers stand in its middle) stays there
  const far = p.flatMap((q, i) => { const k = kind[i] === 'up' && roads.beside(q, T[i], 34).find((v) => !v.t.one && RANK[v.t.cls] < 0.3); return k ? [k.d] : []; }), beside = far.length > 0 && far.filter((d) => d < 9).length < far.length / 3;
  const cand = p.map((q, i) => {
    const L: { o: number; c: number; q: P2 | null }[] = [{ o: 0, c: 1.6, q: null }]; if (beside || kind[i] === 'under') return L;
    const near = roads.beside(q, T[i], 34), one = near.filter((k) => k.t.one);
    for (const k of near) if (!k.t.one && k.d < REACH) L.push({ o: k.o, c: (k.d / 9) ** 2 + RANK[k.t.cls], q: k.q });
    // (a pair: one each way, traffic on the left, nothing but the gap between them)
    for (const a of one) if (a.same) for (const b of one) if (!b.same && a.o > b.o) {
      const gap = a.o - a.t.cw - (b.o + b.t.cw), o = (a.o - a.t.cw + b.o + b.t.cw) / 2;
      if (gap < -8 || gap > 32 || Math.abs(o) > REACH || Math.abs(RANK[a.t.cls] - RANK[b.t.cls]) > 0.3 || near.some((k) => k !== a && k !== b && k.o < a.o - 1 && k.o > b.o + 1 && RANK[k.t.cls] <= RANK[a.t.cls])) continue;
      L.push({ o, c: (o / 9) ** 2 + Math.max(RANK[a.t.cls], RANK[b.t.cls]), q: [q[0] + T[i][1] * o, q[1] - T[i][0] * o] });
    }
    return L;
  });
  const cost: number[][] = [], from: number[][] = [];
  cand.forEach((L, i) => { cost.push([]); from.push([]); for (const a of L) { let b = i ? Infinity : 0, k = 0; if (i) cand[i - 1].forEach((v, j) => { const d = Math.abs(v.o - a.o), t = cost[i - 1][j] + (!v.q !== !a.q ? 30 : !a.q ? 0 : d * 0.4 + (d > 2 ? 6 : 0)); if (t < b) { b = t; k = j; } }); cost[i].push(b + a.c); from[i].push(k); } });
  const pick: { o: number; q: P2 | null }[] = []; for (let i = p.length - 1, j = cost[i].indexOf(Math.min(...cost[i])); i >= 0; j = from[i][j], i--) pick.unshift(cand[i][j]);
  const on = pick.map((k) => !!k.q), W = p.map(() => 1), goal = pick.map((k, i): P2 => k.q ?? p[i]);
  // a change of road, or on and off one: let it swing over, longer for a bigger step
  for (let i = 1; i < p.length; i++) { const d = hyp(goal[i][0] - p[i][0] - goal[i - 1][0] + p[i - 1][0], goal[i][1] - p[i][1] - goal[i - 1][1] + p[i - 1][1]); if (d > 0.8) { const n = Math.ceil((8 + 6 * d) / H); for (let k = i - n; k < i + n; k++) if (W[k] !== undefined) { W[k] = 0.0005; } } }
  // (portals stay where they are)
  for (let i = 0; i < p.length; i++) if (kind[i] === 'under') W[i] = 1;
  const pts = fair(goal, W, 11);
  spines.push({ id: l.id, name: l.name, raw: p, T, pts, kind, on: on.map((v, i) => v && W[i] === 1), shared: p.map(() => false), off: goal.map((g, i) => hyp(g[0] - pts[i][0], g[1] - pts[i][1])), beside });
}
// two lines on the same tracks: the second takes the first's place
for (let b = 1; b < spines.length; b++) for (let a = 0; a < b; a++) {
  const g = new Segs<number>(), A = spines[a], B = spines[b]; A.raw.forEach((q, i) => i && g.add([A.raw[i - 1], q], i));
  const hit = B.raw.map((q, i) => (B.shared[i] || B.kind[i] === 'under' ? undefined : g.beside(q, B.T[i], 7)[0]));
  for (let i = 0; i < hit.length; ) { let j = i; while (j < hit.length && hit[j]) j++; if (j - i > 12) for (let k = i; k < j; k++) { B.pts[k] = A.pts[hit[k]!.t]; B.shared[k] = true; B.on[k] = A.on[hit[k]!.t]; } i = Math.max(j, i + 1); }
}

// ---------------- viaducts, tracks left over, stations ----------------
const made: any[] = [], moved = new Segs<{ s: Spine; i: number }>();
for (const s of spines) {
  s.raw.forEach((q, i) => i && s.kind[i] !== 'under' && moved.add([s.raw[i - 1], q], { s, i }));
  for (let i = 0, k = 0; i < s.pts.length - 1; ) {
    if (s.kind[i] === 'under' || s.shared[i]) { i++; continue; }
    let j = i; while (j + 1 < s.pts.length && s.kind[j + 1] === s.kind[i] && !s.shared[j + 1]) j++;
    // (it runs on to meet what follows, and starts where the last ended)
    const a = i > 0 && (s.shared[i - 1] || s.kind[i - 1] === 'under') ? i - 1 : i, b = Math.min(s.pts.length - 1, j + 1), q = slim(s.pts.slice(a, b + 1), 0.04);
    if (q.length > 1) { const up = s.kind[i] === 'up'; made.push({ kind: 'line', id: `metro-${s.id}-${k++}`.toLowerCase(), layer: 'metro', pts: q.flat().map(r2), depth: up ? -9 : 0, size: 9, name: '', props: { bridge: up ? 1 : 0, tunnel: 0, service: 0, both: 1 } }); }
    i = j + 1;
  }
}
/** how far the line moved from the tracks beside q */
const shift = (q: P2, t: P2, r: number): P2 | null => { const k = moved.beside(q, t, r, 0.8)[0]; if (!k) return null; const { s, i } = k.t; return [s.pts[i][0] - s.raw[i][0], s.pts[i][1] - s.raw[i][1]]; };
const left: any[] = []; let gone = 0;
for (const l of src.tracks) {
  const q = even(pairs(l.pts), H), T = dirs(q, 1), free = !l.props.service && !l.props.tunnel;
  const runs: P2[][] = [];
  if (!free) runs.push(q);
  else { const off = q.map((p, i) => !moved.beside(p, T[i], 9, 0.85).length); for (let i = 0; i < q.length; ) { let j = i; while (j < q.length && off[j]) j++; if (j - i > 8) runs.push(q.slice(Math.max(0, i - 1), j + 1)); i = Math.max(j, i + 1); } }
  if (!runs.length) { gone++; continue; }
  runs.forEach((p, k) => {
    // its ends go along with the line they join
    let hit = runs.length > 1 || p.length !== q.length;
    if (!l.props.tunnel) for (const e of [0, 1]) { const D = dirs(p, 2), z = e ? p.length - 1 : 0, d = shift(p[z], D[z], 5); if (!d || hyp(d[0], d[1]) < 0.05) continue; hit = true; p = p.map((v, i) => { const u = Math.max(0, 1 - (Math.abs(i - z) * H) / 80), w = u * u * (3 - 2 * u); return [v[0] + d[0] * w, v[1] + d[1] * w]; }); }
    left.push(hit ? { ...l, id: runs.length > 1 ? `${l.id}-${k}` : l.id, pts: slim(p, 0.04).flat().map(r2) } : l);
  });
}
const { around, roadsNear } = pieces(out, (REGIONS as any)[id].piece);
let far = 0;
for (const s of M.stations) {
  const o = src.stations.find((q) => q.id === s.id); if (!o || s.under) continue;
  const k = moved.beside([o.x, o.z], [Math.cos(o.rot), Math.sin(o.rot)], 14, 0.8)[0]; if (!k) { console.log(`${id}: ${s.name || s.id} isn't on a line drawn here`); continue; }
  const { s: L, i } = k.t, a = L.pts[Math.max(0, i - 3)], b = L.pts[Math.min(L.pts.length - 1, i + 3)], p = L.pts[i], u = [b[0] - a[0], b[1] - a[1]], l = hyp(u[0], u[1]) || 1, d = ((o.x - L.raw[i][0]) * u[0] + (o.z - L.raw[i][1]) * u[1]) / l;
  s.x = r2(p[0] + (u[0] / l) * d); s.z = r2(p[1] + (u[1] / l) * d); far = Math.max(far, hyp(s.x - o.x, s.z - o.z));
  let yaw = Math.atan2(u[1], u[0]); if (Math.cos(yaw - o.rot) < 0) yaw += Math.PI; s.rot = Math.round(Math.atan2(Math.sin(yaw), Math.cos(yaw)) * 1e4) / 1e4;
  // the stairs' free ground, from where it stands now (as in stations.mjs)
  const S = roadsNear(s, 140), bl = around(s.x, s.z, 160).flatMap((q: any) => q.rings.map((r: any) => r[0]).filter((g: any) => hyp(g[0] - s.x, g[1] - s.z) < 260)), c = Math.cos(s.rot), n = Math.sin(s.rot), ex: any = {};
  for (const [q, e, w] of [['a1', -1, 1], ['a2', -1, -1], ['b1', 1, 1], ['b2', 1, -1]] as [string, number, number][]) for (let v = 13; v <= 30; v++) { const t = e * (s.len / 2 - 14); if (clear(s.x + c * t - n * v * w, s.z + n * t + c * v * w, 18, 4, s.rot, S, bl)) { ex[q] = v; break; } }
  s.ex = ex;
}
for (const l of M.lines) { const s = spines.find((q) => q.id === l.id)!; l.pts = slim(s.pts, 0.25).flat().map((v) => Math.round(v * 10) / 10); }
M.road = 1;
G.lines = [...G.lines.filter((l: any) => !isMetro(l)), ...left, ...made];
put(gf, G); put(mf, M);

const count = (L: any[]) => L.reduce((n, l) => n + l.pts.length / 2, 0);
console.log(`${id}: metro points ${count(src.tracks)} -> ${count(left) + count(made)}, ${gone} tracks into ${made.length} pieces of one line; stations moved up to ${far.toFixed(1)} m`);
for (const s of spines) { const up = s.kind.map((k, i) => (k !== 'under' ? i : -1)).filter((i) => i >= 0); if (!up.length) continue; if (s.beside) { console.log(`  ${s.name}: ${((up.length * H) / 1000).toFixed(1)} km above ground, beside its road: kept as mapped`); continue; } const on = up.filter((i) => s.on[i]), e = on.map((i) => s.off[i]).sort((a, b) => a - b), mv = on.map((i) => hyp(s.pts[i][0] - s.raw[i][0], s.pts[i][1] - s.raw[i][1])).sort((a, b) => a - b); console.log(`  ${s.name}: ${((up.length * H) / 1000).toFixed(1)} km above ground, ${Math.round((100 * on.length) / up.length)}% on a road's middle (off it by ${e[e.length >> 1]?.toFixed(2)}, 99% ${e[Math.floor(e.length * 0.99)]?.toFixed(2)} m; moved ${mv[mv.length >> 1]?.toFixed(1)}, at most ${mv[mv.length - 1]?.toFixed(1)} m)`); }
