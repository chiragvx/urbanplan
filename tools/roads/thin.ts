// Fewer bend points on a baked city's roads: neighbouring curve pieces are joined while the road stays within LIMIT of
// where it was. Junctions, ids and the direction roads arrive in stay as they are; bridges, ramps and anything raised
// isn't touched. A road that would come onto a building, another road or out of the city's own road outline at the full
// limit gets a smaller one, or stays.
//   npm run bake:thin -- <pune|mumbai>      (run by tools/bake-region.ts, before the airports; a thinned city is left alone)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { samplePath } from '../../src/doc/ops';
import { fitCubics } from '../../src/net/model';
import { REGIONS } from '../region-config.mjs';
import { fixedIds } from './fixes';

const LIMIT = 1.5, TRY = [LIMIT, 1, 0.6], SPAN = 14;
type P2 = [number, number];
const id = process.argv[2] ?? 'pune', out = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), id);
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const r2 = (v: number) => Math.round(v * 100) / 100, hyp = Math.hypot;
const M = JSON.parse(fs.readFileSync(path.join(out, 'region.json'), 'utf8'));
if (M.thin) { console.log(`${id}: roads already thinned to ${M.thin} m`); process.exit(0); }

class Grid<T> {
  private m = new Map<number, T[]>();
  constructor(private c: number) {}
  private k(i: number, j: number) { return (i + 50000) * 100000 + j + 50000; }
  add(x0: number, z0: number, x1: number, z1: number, t: T) {
    const c = this.c;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) { const k = this.k(i, j), l = this.m.get(k); if (l) l.push(t); else this.m.set(k, [t]); }
  }
  at(x: number, z: number): T[] { return this.m.get(this.k(Math.floor(x / this.c), Math.floor(z / this.c))) ?? []; }
}

// ---------------- the city: roads, buildings, its own road outlines ----------------
const dir = path.join(out, 'p'), files = fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz'));
const secs = new Map<string, any>(), blds = new Grid<Float32Array>(24), seen = new Set<string>();
for (const f of files) {
  const h = gz(path.join(dir, f)), b = zlib.gunzipSync(fs.readFileSync(path.join(dir, f.replace('.json', '.bin')))), ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  for (const o of h.objs) if (o.kind === 'section') secs.set(o.id, o);
  const at = (n: string) => { const s = h.sections.find((q: any) => q.name === n); return new (n === 'bldPts' ? Float32Array : Uint32Array)(ab as ArrayBuffer, s.offset, s.length); };
  const pts = at('bldPts') as Float32Array, poly = at('bldPoly'), st = at('bldRingStart'), ct = at('bldRingCount');
  h.bldIds.forEach((_: number, k: number) => {
    const r = poly[k * 2], g = pts.slice(st[r] * 2, (st[r] + ct[r]) * 2);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < g.length; i += 2) { x0 = Math.min(x0, g[i]); x1 = Math.max(x1, g[i]); z0 = Math.min(z0, g[i + 1]); z1 = Math.max(z1, g[i + 1]); }
    const key = `${x0},${z0},${x1},${z1}`; if (seen.has(key)) return; seen.add(key);
    blds.add(x0, z0, x1, z1, g);
  });
}
const planFile = (REGIONS as any)[id].plan, edges = new Grid<[number, number, number, number]>(24);
const planned = !!planFile && fs.existsSync(planFile);
if (planned) for (const r of JSON.parse(fs.readFileSync(planFile, 'utf8')).outlines as number[][]) for (let k = 0; k < r.length; k += 2) { const m = (k + 2) % r.length; edges.add(Math.min(r[k], r[m]), Math.min(r[k + 1], r[m + 1]), Math.max(r[k], r[m]), Math.max(r[k + 1], r[m + 1]), [r[k], r[k + 1], r[m], r[m + 1]]); }

const inRing = (x: number, z: number, g: Float32Array) => { let c = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
const crosses = (a: P2, b: P2, e: [number, number, number, number]) => { const o = (x0: number, z0: number, x1: number, z1: number, x: number, z: number) => (x1 - x0) * (z - z0) - (z1 - z0) * (x - x0) > 0; return o(a[0], a[1], b[0], b[1], e[0], e[1]) !== o(a[0], a[1], b[0], b[1], e[2], e[3]) && o(e[0], e[1], e[2], e[3], a[0], a[1]) !== o(e[0], e[1], e[2], e[3], b[0], b[1]); };

/** Along a road every 3 m or so: where it is and which way is across. */
interface Row { x: number; z: number; nx: number; nz: number; s: number }
const rows = (P: any[]): Row[] => {
  const S = samplePath(P, 24), R: Row[] = []; let last = -9;
  for (let i = 0; i < S.pts.length; i++) {
    if (S.s[i] - last < 3 && i < S.pts.length - 1) continue; last = S.s[i];
    const a = S.pts[Math.max(0, i - 1)], b = S.pts[Math.min(S.pts.length - 1, i + 1)], l = hyp(b[0] - a[0], b[1] - a[1]) || 1;
    R.push({ x: S.pts[i][0], z: S.pts[i][1], nx: -(b[1] - a[1]) / l, nz: (b[0] - a[0]) / l, s: S.s[i] });
  }
  return R;
};
const width = (s: any) => s.parts.reduce((n: number, p: any) => n + p.width, 0) / 2;
/** half the driven width, as laid out about the middle */
const driven = (s: any) => { const W = width(s); let at = -W, lo = W, hi = -W; for (const p of s.parts) { if (p.kind === 'lane') { lo = Math.min(lo, at); hi = Math.max(hi, at + p.width); } at += p.width; } return hi > lo ? Math.max(-lo, hi) : W; };

// other roads, as they are now (a road joined gets its new place in)
const line = new Map<string, Row[]>(), near = new Grid<[string, number]>(24), half = new Map<string, number>();
const lay = (s: any, R: Row[]) => { line.set(s.id, R); R.forEach((r, i) => near.add(r.x - 2, r.z - 2, r.x + 2, r.z + 2, [s.id, i])); };
for (const s of secs.values()) { half.set(s.id, width(s)); lay(s, rows(s.path)); }

/** What's wrong with a road here: rows on a building, out of the plan's outline, on another road. */
function trouble(s: any, R: Row[]) {
  const w = half.get(s.id)!, d = driven(s) - 0.2, L = R[R.length - 1].s, on = new Map<Float32Array, number>(); let outside = 0, over = 0;
  for (const r of R) {
    for (const k of [-w, 0, w]) { const x = r.x + r.nx * k, z = r.z + r.nz * k; for (const g of blds.at(x, z)) if (inRing(x, z, g)) on.set(g, (on.get(g) ?? 0) + 1); }
    if (planned) for (const k of [-d, d]) { const q: P2 = [r.x + r.nx * k, r.z + r.nz * k]; if ([...new Set([...edges.at(r.x, r.z), ...edges.at(q[0], q[1])])].some((e) => crosses([r.x, r.z], q, e))) outside++; }
    if (r.s < 12 || r.s > L - 12) continue;
    let hit = false;
    for (let i = -1; i <= 1 && !hit; i++) for (let j = -1; j <= 1 && !hit; j++) for (const [o, k] of near.at(r.x + i * 24, r.z + j * 24)) {
      if (o === s.id) continue; const q = line.get(o)![k], t = secs.get(o);
      if (!q || t.a === s.a || t.a === s.b || t.b === s.a || t.b === s.b) { if (!q || !(t.a === s.a && t.b === s.b) && !(t.a === s.b && t.b === s.a)) continue; }
      if (hyp(q.x - r.x, q.z - r.z) < w + half.get(o)! - 0.4) { hit = true; break; }
    }
    if (hit) over++;
  }
  return { on, outside, over };
}
const worse = (a: ReturnType<typeof trouble>, b: ReturnType<typeof trouble>) => (b.outside > a.outside + 1 ? 'outline' : b.over > a.over + 1 ? 'road' : [...b.on].some(([g, n]) => n > (a.on.get(g) ?? 0)) ? 'building' : '');

// ---------------- joining pieces ----------------
const unit = (x: number, z: number, fx: number, fz: number): P2 => { let l = hyp(x, z); if (l > 1e-3) return [x / l, z / l]; l = hyp(fx, fz) || 1; return [fx / l, fz / l]; };
const bez = (c: P2[], t: number): P2 => { const u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t; return [a * c[0][0] + b * c[1][0] + d * c[2][0] + e * c[3][0], a * c[0][1] + b * c[1][1] + d * c[2][1] + e * c[3][1]]; };
const toSeg = (p: P2, a: P2, b: P2) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1e-9))); return hyp(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t); };
const tightest = (R: P2[]) => { let r = Infinity; for (let i = 1; i + 1 < R.length; i++) { const a = hyp(R[i][0] - R[i - 1][0], R[i][1] - R[i - 1][1]), b = hyp(R[i + 1][0] - R[i][0], R[i + 1][1] - R[i][1]), c = hyp(R[i + 1][0] - R[i - 1][0], R[i + 1][1] - R[i - 1][1]), k = Math.abs((R[i][0] - R[i - 1][0]) * (R[i + 1][1] - R[i][1]) - (R[i][1] - R[i - 1][1]) * (R[i + 1][0] - R[i][0])) * 2; if (k > 1e-6) r = Math.min(r, (a * b * c) / k); } return r; };

interface Join { c: P2[]; off: number }
/** One curve for the pieces i..j, if it stays close enough (measured both ways) and turns no tighter than they do. */
function joined(P: any[], S: P2[], i: number, j: number): Join | null {
  const pts = S.slice(i * 16, j * 16 + 1).filter((q, k, a) => !k || hyp(q[0] - a[k - 1][0], q[1] - a[k - 1][1]) > 0.02), A = P[i], B = P[j];
  if (pts.length < 3) return null;
  const c = fitCubics(pts, unit(A.ox, A.oz, P[i + 1].x - A.x, P[i + 1].z - A.z), unit(-B.ix, -B.iz, B.x - P[j - 1].x, B.z - P[j - 1].z), LIMIT, 99)[0], R = Array.from({ length: 33 }, (_, k) => bez(c, k / 32));
  let off = 0;
  for (const p of pts) { let b = Infinity; for (let k = 1; k < R.length; k++) b = Math.min(b, toSeg(p, R[k - 1], R[k])); off = Math.max(off, b); }
  if (off > LIMIT) return null;
  for (const p of R) { let b = Infinity; for (let k = 1; k < pts.length; k++) b = Math.min(b, toSeg(p, pts[k - 1], pts[k])); off = Math.max(off, b); }
  if (off > LIMIT || tightest(R) < Math.min(12, 0.7 * tightest(pts))) return null;
  return { c, off };
}
/** The road with as few points as stay within `tol` (and of those, the closest). */
function thinned(P: any[], tol: number, J: Map<number, Join | null>, S: P2[]) {
  const n = P.length, best: { n: number; off: number; from: number }[] = [{ n: 0, off: 0, from: -1 }];
  for (let j = 1; j < n; j++) {
    let b = { n: best[j - 1].n + 1, off: best[j - 1].off, from: j - 1 };
    for (let i = j - 2; i >= Math.max(0, j - SPAN); i--) {
      const k = i * 1000 + j; if (!J.has(k)) J.set(k, joined(P, S, i, j));
      const q = J.get(k); if (!q || q.off > tol) continue;
      const m = best[i].n + 1, o = best[i].off + q.off; if (m < b.n || (m === b.n && o < b.off)) b = { n: m, off: o, from: i };
    }
    best.push(b);
  }
  if (best[n - 1].n === n - 1) return null;
  const at: number[] = []; for (let j = n - 1; j >= 0; j = best[j].from) at.unshift(j);
  const Q = at.map((k) => ({ ...P[k] })); let off = 0;
  for (let k = 1; k < at.length; k++) if (at[k] - at[k - 1] > 1) {
    const q = J.get(at[k - 1] * 1000 + at[k])!, a = Q[k - 1], b = Q[k]; off = Math.max(off, q.off);
    a.ox = r2(q.c[1][0] - a.x); a.oz = r2(q.c[1][1] - a.z); b.ix = r2(q.c[2][0] - b.x); b.iz = r2(q.c[2][1] - b.z);
  }
  return { Q, off };
}

const byHand = fixedIds(id); // (put right by hand in Fix mode: left alone)
let was = 0, now = 0, most = 0, raised = 0; const less = { outline: 0, road: 0, building: 0 } as Record<string, number>, changed = new Map<string, any[]>(), byLimit: Record<string, number> = {};
for (const s of [...secs.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
  const P = s.path; was += P.length - 2; now += P.length - 2;
  if (P.length < 3 || byHand.has(s.id)) continue;
  if (s.elevated || s.bridge !== 'none' || P.some((q: any) => q.lift)) { raised += P.length - 2; continue; }
  const S = samplePath(P, 16).pts as P2[], J = new Map<number, Join | null>(), T0 = trouble(s, line.get(s.id)!);
  for (const tol of TRY) {
    const t = thinned(P, tol, J, S); if (!t) break;
    const R = rows(t.Q), why = worse(T0, trouble(s, R));
    if (why) { if (tol === LIMIT) less[why]++; continue; }
    now -= P.length - t.Q.length; most = Math.max(most, t.off); byLimit[tol] = (byLimit[tol] ?? 0) + 1;
    changed.set(s.id, t.Q); s.path = t.Q; lay(s, R);
    break;
  }
}
for (const f of files) {
  const h = gz(path.join(dir, f)); let hit = false;
  for (const o of h.objs) if (o.kind === 'section' && changed.has(o.id)) { o.path = changed.get(o.id); hit = true; }
  if (hit) fs.writeFileSync(path.join(dir, f), zlib.gzipSync(JSON.stringify(h), { level: 9 }));
}
M.thin = LIMIT;
fs.writeFileSync(path.join(out, 'region.json'), JSON.stringify(M));
console.log(`${id}: bend points ${was} -> ${now} (${Math.round(100 - (100 * now) / was)}% fewer) on ${changed.size} roads, moved at most ${most.toFixed(2)} m; at limits ${JSON.stringify(byLimit)}; held back by ${JSON.stringify(less)}; ${raised} on raised roads kept`);
