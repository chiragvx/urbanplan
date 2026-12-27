// One width and lane count per road (step 4 of docs/plans/road-fix.md), for main roads: collectors and up.
//  - A road is the pieces of one name that follow on, with the other half of it where it is drawn as two one-way halves.
//  - Its width: set by hand (Fix mode), else its usual Development Plan width rounded to a standard one, else the standard
//    for its type (STANDARD). Captured widths aren't used.
//  - It changes only where a big road crosses, and only for 500 m or more by more than a step.
//  - One lane count, divider and footpath: the mapped lane count where the source map has one and it fits the width.
//  - A plan width takes in the whole corridor. Where other roads are drawn inside it (a highway's service roads), the main
//    one gets the standard for its type along all its length, and a strip beside a bigger road SIDE.
//  - Buildings are never cut: that width is the most a road gets. Where walls stand closer, the footpath goes first, then
//    divider and lane width, then lanes (only where the whole space between the walls is too small for them), for the
//    whole stretch and not house by house. What still touches is off its middle: step 5 moves it.
//  - A tight spot, beside another road, takes from the footpath only. Halves that stay apart get half of it each.
//  - Bridges, flyovers and underpasses keep the road's lanes, without footpaths; those over a road of their own keep theirs.
// Slip roads, roundabouts, bus roads, roads put right by hand and signed off ones stay as they are.
//   npm run roads:uniform -- <pune|mumbai> [--dry] [--list]
//   npm run roads:uniform -- <pune|mumbai> --centre            first: main roads moved to where they fit (centre.ts)
//   npm run roads:uniform -- <pune|mumbai> --bridges           then: bridges take the lanes of the road they carry (tried, not applied yet)
//   npm run roads:uniform -- <pune|mumbai> --splits            last: a road has all the lanes it splits into at a flyover (tried, not applied yet)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { bez } from '../../src/net/model';
import { CLASS_RANK, type Part, type SectionObj } from '../../src/doc/types';
import { findBorrowed, isBorrowed, median } from '../places/width';
import { City, fixedIds, nearOf, signedOff, type Objs } from './fixes';
import { openCity } from './window';
import { centre, MAX, type In } from './centre';

/** Standard sizes, kerb to kerb with footpaths: [width, lanes both ways]. For roads without a DP width; the most they get. */
export const STANDARD: Record<string, { divided: [number, number]; plain: [number, number] }> = {
  motorway: { divided: [27, 6], plain: [12, 2] },
  trunk: { divided: [24, 6], plain: [12, 2] },
  primary: { divided: [21, 4], plain: [12, 2] },
  secondary: { divided: [18, 4], plain: [12, 2] },
  tertiary: { divided: [15, 2], plain: [7.5, 2] },
};
/** a strip that runs beside a bigger road (service road, one-way or not) */
const SIDE: [number, number] = [7.5, 2];
/** a one-way road by itself isn't this wide: that is a corridor */
const ONE_MAX = 21;
if (process.env.SIZES) for (const [k, v] of Object.entries(JSON.parse(process.env.SIZES) as Record<string, Partial<(typeof STANDARD)[string]>>)) Object.assign(STANDARD[k], v);
const WIDTHS = [6, 7.5, 9, 12, 15, 18, 21, 24, 27, 30, 36, 45, 60];
const round = (w: number) => WIDTHS.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a)), down = (w: number) => [...WIDTHS].reverse().find((v) => v <= w + 0.3) ?? w;
/** a new width lasts at least this far (m), and differs by more than this */
const LAST = 500, STEP = 1.3;
/** a narrower footpath lasts at least this far (m) */
const CALM = 200;
/** a road takes the width all of it but this share has room for between the buildings, all along */
const TIGHT = +(process.env.TIGHT ?? 0.1);

const city = process.argv[2] ?? 'pune', flag = (n: string) => process.argv.includes('--' + n), C = new City(city), byHand = fixedIds(city), hyp = Math.hypot;

// ---------------- what the map says ----------------
interface Way { link: boolean; one: boolean; round: boolean; lanes: number }
const ways = new Map<number, Way>(), raw = path.join('data', 'raw', 'region', city);
if (!fs.existsSync(raw)) { console.log(`${city}: the OpenStreetMap download (${raw}) isn't here`); process.exit(1); }
for (const f of fs.readdirSync(raw)) if (/^c_.*\.osm$/.test(f)) for (const m of fs.readFileSync(path.join(raw, f), 'utf8').matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
  const tag = (k: string) => new RegExp(`k="${k}" v="([^"]*)"`).exec(m[2])?.[1], h = tag('highway'); if (!h) continue;
  ways.set(+m[1], { link: h.endsWith('_link'), one: ['yes', '1', 'true', '-1'].includes(tag('oneway') ?? ''), round: /roundabout|circular/.test(tag('junction') ?? ''), lanes: parseInt(tag('lanes') ?? '', 10) || 0 });
}
const waysOf = (s: SectionObj) => (s.wayIds ?? []).map((w) => ways.get(w)).filter((w): w is Way => !!w);

// ---------------- the city's roads ----------------
type Sec = SectionObj & { reserve?: number; elevated?: boolean; tunnel?: boolean; viaduct?: boolean; bridge?: string };
const S = new Map<string, Sec>();
for (const k of C.keys) for (const o of C.piece(k).objs) if (o.kind === 'section') S.set(o.id, o);
const MAIN = new Set(Object.keys(STANDARD)), total = (P: Part[]) => P.reduce((n, p) => n + p.width, 0), lanesOf = (s: Sec) => s.parts.filter((p) => p.kind === 'lane');
const high = (s: Sec) => (s.elevated ? 1 : s.tunnel ? -1 : 0), deck = (s: Sec) => !!s.elevated || !!s.tunnel || (s.bridge ?? 'none') !== 'none';
const oneWay = (s: Sec) => { const d = new Set(lanesOf(s).map((p) => p.dir)); return d.size === 1 && !d.has(0); }, divided = (s: Sec) => s.parts.some((p) => p.kind === 'median');
interface At { id: string; i: number; x: number; z: number; dx: number; dz: number; l: number; r: number }
const pts = new Map<string, At[]>(), LEN = new Map<string, number>(), cells = new Map<string, At[]>(), CELL = 35;
for (const s of S.values()) {
  const out: At[] = []; let l = 0;
  for (let i = 1; i < s.path.length; i++) {
    const a = s.path[i - 1], b = s.path[i], P = [a.x, a.z, a.x + a.ox, a.z + a.oz, b.x + b.ix, b.z + b.iz, b.x, b.z], n = Math.max(1, Math.ceil(hyp(b.x - a.x, b.z - a.z) / 5));
    for (let k = i > 1 ? 1 : 0; k <= n; k++) { const t = k / n, p = bez(P, t), q = bez(P, Math.min(1, t + 0.01)), o = bez(P, Math.max(0, t - 0.01)), d = hyp(q[0] - o[0], q[1] - o[1]) || 1; if (out.length) l += hyp(p[0] - out[out.length - 1].x, p[1] - out[out.length - 1].z); out.push({ id: s.id, i, x: p[0], z: p[1], dx: (q[0] - o[0]) / d, dz: (q[1] - o[1]) / d, l: 99, r: 99 }); }
  }
  pts.set(s.id, out); LEN.set(s.id, l);
  for (const p of out) { const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`; (cells.get(k) ?? cells.set(k, []).get(k)!).push(p); }
}
const len = (s: Sec) => LEN.get(s.id)!, sum = (L: Sec[]) => L.reduce((n, s) => n + len(s), 0);
const own = (s: Sec) => MAIN.has(s.cls) && lanesOf(s).length > 0 && !signedOff(city, s) && !waysOf(s).some((w) => w.link || w.round) && !s.parts.some((p) => p.kind === 'bus');
const main = [...S.values()].filter(own);
findBorrowed([...S.values()].filter((s) => MAIN.has(s.cls)).map((s) => ({ s, pts: pts.get(s.id)!.flatMap((p) => [p.x, p.z]) })));

/** What runs beside a point of a road: how far off, on which side (left +), which road. */
function* beside(p: At, reach: number, level: number) {
  const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL), seen = new Map<string, number>();
  for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const q of cells.get(`${i},${j}`) ?? []) {
    if (q.id === p.id || Math.abs(p.dx * q.dx + p.dz * q.dz) < 0.9) continue;
    const ex = q.x - p.x, ez = q.z - p.z, along = Math.abs(ex * p.dx + ez * p.dz), side = ex * p.dz - ez * p.dx;
    if (along > 4 || Math.abs(side) < 2.5 || Math.abs(side) > reach || seen.has(q.id) || high(S.get(q.id)!) !== level) continue;
    seen.set(q.id, 1); yield { q, side };
  }
}

// ---------------- room between the buildings ----------------
/** from a road's middle to the nearest wall on each side, for the whole piece; buildings it runs right through left out */
const wall = new Map<string, { l: number; r: number }>(), through = new Map<string, Set<string>>(), OFF = 0.15;
{
  const near = new Map<string, At[]>(), cell = 32, W = openCity(city), done = new Set<string>();
  const ends = new Set(main.flatMap((s) => [s.a, s.b])), own = new Set(main.map((s) => s.id));
  for (const s of flag('centre') ? S.values() : main) if ((flag('bridges') ? deck(s) : !deck(s)) && (own.has(s.id) || ends.has(s.a) || ends.has(s.b))) { wall.set(s.id, { l: 99, r: 99 }); for (const p of pts.get(s.id)!) { const k = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`; (near.get(k) ?? near.set(k, []).get(k)!).push(p); } }
  const isIn = (o: ArrayLike<number>, x: number, z: number) => { let c = false; for (let i = 0, n = o.length / 2, j = n - 1; i < n; j = i++) { const a = o[i * 2 + 1], b = o[j * 2 + 1]; if (a > z !== b > z && x < ((o[j * 2] - o[i * 2]) * (z - a)) / (b - a) + o[i * 2]) c = !c; } return c; };
  for (const [i, j] of W.M.pieces as unknown as [number, number][]) for (const b of W.piece(i, j).buildings as unknown as { outer: ArrayLike<number>; holes?: ArrayLike<number>[] }[]) {
    const o = b.outer, id = `${o[0]},${o[1]},${o.length}`; if (done.has(id)) continue; done.add(id);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (let k = 0; k < o.length; k += 2) { x0 = Math.min(x0, o[k]); x1 = Math.max(x1, o[k]); z0 = Math.min(z0, o[k + 1]); z1 = Math.max(z1, o[k + 1]); }
    const by: At[] = []; for (let a = Math.floor((x0 - 31) / cell); a <= Math.floor((x1 + 31) / cell); a++) for (let c = Math.floor((z0 - 31) / cell); c <= Math.floor((z1 + 31) / cell); c++) for (const p of near.get(`${a},${c}`) ?? []) if (p.x > x0 - 31 && p.x < x1 + 31 && p.z > z0 - 31 && p.z < z1 + 31) by.push(p);
    if (!by.length) continue;
    const over = new Set<string>(); for (const p of by) if (p.x > x0 && p.x < x1 && p.z > z0 && p.z < z1 && !over.has(p.id) && isIn(o, p.x, p.z) && !(b.holes ?? []).some((h) => isIn(h, p.x, p.z))) over.add(p.id);
    for (const s of over) (through.get(s) ?? through.set(s, new Set()).get(s)!).add(id);
    const Q: number[] = []; for (let k = 0, n = o.length / 2; k < n; k++) { const m = (k + 1) % n, ex = o[m * 2] - o[k * 2], ez = o[m * 2 + 1] - o[k * 2 + 1], c = Math.max(1, Math.ceil(hyp(ex, ez) / 2)); for (let t = 0; t < c; t++) Q.push(o[k * 2] + (ex * t) / c, o[k * 2 + 1] + (ez * t) / c); }
    for (const p of by) { if (over.has(p.id)) continue; const w = wall.get(p.id)!; for (let k = 0; k < Q.length; k += 2) { const ex = Q[k] - p.x, ez = Q[k + 1] - p.z, al = ex * p.dx + ez * p.dz; if (al > 2.8 || al < -2.8) continue; const side = ex * p.dz - ez * p.dx; if (side >= 0) { if (side < p.l) p.l = side; } else if (-side < p.r) p.r = -side; } if (p.l < w.l) w.l = p.l; if (p.r < w.r) w.r = p.r; }
  }
}
/** the widest a piece can be as it lies, and if it were moved to the middle of its room */
const moved = (s: Sec) => { const w = wall.get(s.id)!; return 2 * (Math.min((w.l + w.r) / 2, Math.min(w.l, w.r) + MAX) - OFF); };
const asIs = (s: Sec) => { if (flag('centre')) return moved(s); const w = wall.get(s.id)!; return 2 * (Math.min(w.l, w.r) - OFF); };

// ---------------- roads ----------------
const parent = new Map<string, string>(), find = (k: string): string => { let r = k; while (parent.get(r) !== r) r = parent.get(r)!; while (parent.get(k) !== r) { const n = parent.get(k)!; parent.set(k, r); k = n; } return r; };
const join = (a: string, b: string) => { const x = find(a), y = find(b); if (x !== y) parent.set(x, y); };
for (const s of main) parent.set(s.id, s.id);
// ("Senapati Bapat Marg (Tulsi Pipe Road)" is Senapati Bapat Marg)
const strip = new Set<string>();
const key = (s: Sec) => (s.name.split(' | ')[0].replace(/\s*\(.*\)\s*$/, '') || `road ${s.road}`) + (strip.has(s.id) ? ' (side)' : '');
for (const s of main) {
  const P = pts.get(s.id)!, k = CLASS_RANK[s.cls]; let n = 0, other = 0;
  // (with its other half close beside it, it is a road of its own next to the bigger one)
  if (oneWay(s)) for (const p of P) for (const { q, side } of beside(p, 22, 0)) { const o = S.get(q.id)!; if (o.cls === s.cls && oneWay(o) && Math.abs(side) < 22 && p.dx * q.dx + p.dz * q.dz < 0 === (lanesOf(s)[0].dir === lanesOf(o)[0].dir)) { other++; break; } }
  if (other > 0.3 * P.length) continue;
  for (const p of P) for (const { q, side } of beside(p, 35, 0)) { const o = S.get(q.id)!; if (CLASS_RANK[o.cls] < k && CLASS_RANK[o.cls] <= 2 && !(s.cls === 'primary' && s.name && s.name !== o.name && !/service/i.test(s.name)) && !waysOf(o).some((w) => w.link) && Math.abs(side) < 35) { n++; break; } }
  if (n > 0.5 * P.length && !deck(s) && (oneWay(s) || isBorrowed(s) || (s.reserve ?? 0) > 2 * total(s.parts))) strip.add(s.id);
}
const at = new Map<string, Sec[]>(); for (const s of S.values()) for (const j of [s.a, s.b]) (at.get(j) ?? at.set(j, []).get(j)!).push(s);

// ---------------- bridges ----------------
// A bridge often has a name of its own ("Aga Khan Bridge" on East Avenue), so it is a road of its own above, with no ground
// piece to go by, and kept the lanes it was imported with. Where nothing else meets it and the road runs straight on at both
// ends with the same lanes, it is that road: it takes its lanes and divider, if no building stands closer than that.
if (flag('bridges')) {
  const isMain = new Set(main.map((s) => s.id)), next: Objs = {}, was: Objs = {}, seen = new Set<string>(), left: string[] = [];
  const out = (s: Sec, j: string) => { const P = pts.get(s.id)!, p = s.a === j ? P[0] : P[P.length - 1], k = s.a === j ? 1 : -1; return [p.dx * k, p.dz * k]; };
  /** the only main road that runs straight on from here */
  const on = (s: Sec, j: string) => { const o = at.get(j)!.filter((q) => q !== s); if (o.length !== 1 || !isMain.has(o[0].id)) return null; const u = out(s, j), v = out(o[0], j); return u[0] * v[0] + u[1] * v[1] < -0.85 ? o[0] : null; };
  const flip = (L: Part[]) => [...L].reverse().map((p) => ({ ...p, dir: -p.dir as -1 | 0 | 1 })), core = (L: Part[]) => L.filter((p) => p.kind === 'lane' || p.kind === 'median'), count = (L: Part[]) => [1, 0, -1].map((d) => L.filter((p) => p.kind === 'lane' && p.dir === d).length).join();
  for (const s0 of main) if (deck(s0) && !seen.has(s0.id)) {
    // the whole bridge, piece by piece, each with whether it is drawn the other way round
    const run: { s: Sec; back: boolean }[] = [{ s: s0, back: false }], ends: Part[][] = []; seen.add(s0.id); let ok = true;
    for (const start of [s0.a, s0.b]) for (let s = s0, j = start, back = false; ; ) {
      const o = on(s, j); if (!o) { ok = false; break; }
      // (they meet end to start, or one of them is the other way round)
      const b2 = back !== ((s.a === j) === (o.a === j)); if (!deck(o)) { ends.push(b2 ? flip(o.parts) : o.parts); break; }
      if (seen.has(o.id)) { ok = false; break; } seen.add(o.id); run.push({ s: o, back: b2 }); j = o.a === j ? o.b : o.a; s = o; back = b2;
    }
    if (ends.length !== 2 || !ok) continue;
    const [A, B] = ends.map(core), n = count(s0.parts); if (count(A) === n && count(B) === n && run.every((r) => count(r.back ? flip(r.s.parts) : r.s.parts) === n)) continue;
    const where = `${s0.name || 'no name'} (${key(s0)}) at ${Math.round(s0.path[0].x)}, ${Math.round(s0.path[0].z)}: ${n}, between ${count(A)} and ${count(B)}`;
    const kind = (L: Part[]) => [1, 0, -1].map((d) => +L.some((p) => p.kind === 'lane' && p.dir === d)).join();
    if (count(A) !== count(B) || kind(A) !== kind(s0.parts)) { left.push(where + ' – the two ends differ'); continue; }
    if (run.some((r) => byHand.has(r.s.id))) { left.push(where + ' – set by hand'); continue; }
    const mid = total(A) <= total(B) ? A : B, parts: Part[] = [{ kind: 'shoulder', width: 0.5, dir: 0 } as Part, ...mid, { kind: 'shoulder', width: 0.5, dir: 0 } as Part];
    const tight = run.find((r) => total(parts) > total(r.s.parts) && total(parts) > asIs(r.s)); if (tight || run.some((r) => through.has(r.s.id))) { left.push(where + ' – a building stands too close'); continue; }
    for (const { s, back } of run) { next[s.id] = { ...s, parts: back ? flip(parts) : parts, widthSrc: 'default' }; was[s.id] = s; }
    console.log(`  ${where}: now ${count(A)}, ${total(parts).toFixed(1)} m`);
  }
  console.log(`${city}: ${Object.keys(next).length} bridge pieces take the lanes of their road; left as they are: ${left.length}`); for (const l of left) console.log('  left: ' + l);
  if (!flag('dry')) { const f = path.join(C.dir, 'today.json.gz'), est: Record<string, Part[]> = fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()) : {}; for (const [id, s] of Object.entries(was)) est[id] ??= (s as Sec).parts; C.change(next, nearOf(C, was, next)); C.write(); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(est), { level: 9 })); console.log(`${city}: written to ${C.dir}`); }
  process.exit(0);
}
/** a big road (secondary or more) of another name comes in here */
const big = (j: string, name: string) => at.get(j)!.some((o) => (CLASS_RANK[o.cls] ?? 9) <= 3 && !deck(o) && key(o) !== name && !waysOf(o).some((w) => w.link));
/** the other half of a road drawn as two: the other way, beside it for most of its length, of the same name or (close by) the same class */
const half = new Map<string, number>(), next2: [string, string][] = [];
for (const s of main) {
  if (oneWay(s)) {
    const n = new Map<string, number>(), P = pts.get(s.id)!, D: number[] = [];
    for (const p of P) { let hit = Infinity; for (const { q, side } of beside(p, 45, high(s))) { const o = S.get(q.id)!; const same = key(o) === key(s); if (parent.has(o.id) && oneWay(o) && (same || (o.cls === s.cls && Math.abs(side) < 25)) && p.dx * q.dx + p.dz * q.dz < 0 === (lanesOf(s)[0].dir === lanesOf(o)[0].dir)) { if (same) n.set(o.id, (n.get(o.id) ?? 0) + 1); hit = Math.min(hit, Math.abs(side)); } } if (hit < Infinity) D.push(hit); }
    if (D.length >= 0.4 * P.length) { half.set(s.id, D.sort((a, b) => a - b)[D.length >> 1]); for (const [o, c] of n) if (c > 1) join(s.id, o); }
  }
  for (const j of [s.a, s.b]) for (const o of at.get(j)!) if (o !== s && parent.has(o.id) && key(o) === key(s)) { if (big(j, key(s))) next2.push([s.id, o.id]); else join(s.id, o.id); }
}
// (a name that breaks off and picks up within 40 m: a crossing drawn as several points)
const ends = new Map<string, { s: Sec; x: number; z: number }[]>();
for (const s of main) if (s.name) for (const p of [s.path[0], s.path[s.path.length - 1]]) { const k = `${s.name}|${Math.floor(p.x / 40)}|${Math.floor(p.z / 40)}`; (ends.get(k) ?? ends.set(k, []).get(k)!).push({ s, x: p.x, z: p.z }); }
for (const s of main) if (s.name) for (const p of [s.path[0], s.path[s.path.length - 1]]) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of ends.get(`${s.name}|${Math.floor(p.x / 40) + i}|${Math.floor(p.z / 40) + j}`) ?? []) if (o.s !== s && hyp(o.x - p.x, o.z - p.z) < 40) next2.push([s.id, o.s.id]);

const r2 = (v: number) => Math.round(v * 100) / 100;
const P = (kind: Part['kind'], width: number, dir: -1 | 0 | 1 = 0) => ({ kind, width: r2(width), dir }) as Part, few = (n: number, p: Part) => Array.from({ length: n }, () => ({ ...p }));
const keep = (L: Part[]) => L.filter((p) => p.width >= 0.25);

// ---------------- splits ----------------
// Where a road goes up on a flyover or bridge and carries on beside it, it is one road before that, with all the lanes: the
// middle ones go up, the outer ones are the service lanes. No junction and no taper (generate.ts draws it so when the lanes
// add up). The lanes go back to the last big junction. If the buildings leave no room for that many, it stays as it is.
if (flag('splits')) {
  const isMain = new Set(main.map((s) => s.id)), next: Objs = {}, was: Objs = {}, left: string[] = [], T = { joints: 0, fine: 0, set: 0, pieces: 0, more: 0, room: 0, hand: 0, cross: 0 };
  const out = (s: Sec, j: string) => { const P = pts.get(s.id)!, p = s.a === j ? P[0] : P[P.length - 1], k = s.a === j ? 1 : -1; return [p.dx * k, p.dz * k]; };
  const dot = (a: Sec, b: Sec, j: string) => { const u = out(a, j), v = out(b, j); return u[0] * v[0] + u[1] * v[1]; };
  /** lanes away from a junction and towards it */
  const count = (s: Sec, j: string): [number, number] => { const L = lanesOf(s), f = L.filter((p) => p.dir === 1).length, b = L.filter((p) => p.dir === -1).length; return s.a === j ? [f, b] : [b, f]; };
  const want = new Map<string, { s: Sec; j: string; n: [number, number]; from: string }>();
  for (const [j, A] of at) {
    if (A.length !== 3) continue;
    const ramp = A.filter((s) => s.elevated || s.tunnel), G = A.filter((s) => !s.elevated && !s.tunnel); if (ramp.length !== 1 || !G.every((s) => MAIN.has(s.cls) || s.cls === 'service') || !lanesOf(ramp[0]).length) continue;
    const [p, q] = dot(ramp[0], G[0], j) > dot(ramp[0], G[1], j) ? [G[1], G[0]] : [G[0], G[1]]; if (dot(p, q, j) > -0.9 || dot(ramp[0], q, j) < 0.9) continue;
    T.joints++; const r = count(ramp[0], j), g = count(q, j), have = count(p, j), sum2: [number, number] = [r[1] + g[1], r[0] + g[0]], name = `${p.name || 'no name'} at ${Math.round((p.a === j ? p.path[0] : p.path[p.path.length - 1]).x)}, ${Math.round((p.a === j ? p.path[0] : p.path[p.path.length - 1]).z)}: ${have.join('+')}, splits into ${r[1]}+${r[0]} up and ${g[1]}+${g[0]} beside`;
    if (have[0] === sum2[0] && have[1] === sum2[1]) { T.fine++; continue; }
    if (!isMain.has(p.id) || byHand.has(p.id)) { T.hand++; continue; }
    if ((have[0] === 0) !== (sum2[0] === 0) || (have[1] === 0) !== (sum2[1] === 0)) { T.cross++; left.push(name + ' – one-way and two-way mixed'); continue; }
    if (have[0] > sum2[0] || have[1] > sum2[1]) { T.more++; left.push(name + ' – more lanes before than after'); continue; }
    // back along the road to the last big junction
    const run: { s: Sec; j: string }[] = []; for (let s = p, k = j, l = 0; ; ) {
      run.push({ s, j: k }); l += len(s); const e = s.a === k ? s.b : s.a; if (big(e, key(p)) || l > 600) break;
      const o = at.get(e)!.filter((v) => v !== s && isMain.has(v.id) && !deck(v) && key(v) === key(p) && !byHand.has(v.id) && dot(s, v, e) < -0.85); if (o.length !== 1 || at.get(e)!.some((v) => deck(v)) || run.some((v) => v.s === o[0])) break;
      s = o[0]; k = e;
    }
    const w = (n: number, lane: number, med: number, walk: number) => n * lane + med + 2 * walk, n = sum2[0] + sum2[1];
    const got: { id: string; had: Objs[string]; w: ReturnType<typeof want.get> }[] = []; let made = 0, ends = 0; for (const { s, j: k } of run) {
      const med = s.parts.find((v) => v.kind === 'median')?.width ?? (sum2[0] && sum2[1] && n > 2 ? 1.2 : 0), half2 = half.has(s.id), side = s.parts.filter((v) => v.kind === 'sidewalk'), walk0 = side.length ? Math.max(...side.map((v) => v.width)) : 0.5, sides = half2 ? 1 : 2;
      // (as far as the buildings, and the roads that run beside it, leave room)
      const by2 = pts.get(s.id)!.map((v) => { let m = Infinity; for (const { q, side } of beside(v, 40, 0)) if (q.id !== s.id && S.get(q.id)!.cls !== 'service') m = Math.min(m, 2 * (Math.abs(side) - total(S.get(q.id)!.parts) / 2)); return m; }).sort((x, y) => x - y);
      const free = Math.min(asIs(s), Math.max(total(s.parts), by2[Math.floor(by2.length * 0.1)])), lane0 = lanesOf(s)[0].width, tries = [[Math.min(3.5, Math.max(3.2, lane0)), med, walk0], [3.2, med, Math.min(walk0, 1.5)], [3, Math.min(med, 1.2), 1], [2.9, Math.min(med, 1), 0.4]];
      const fit = tries.find(([a, b, c]) => w(n, a, b, sides === 2 ? c : c / 2) <= free); if (!fit) break;
      const old = want.get(s.id); if (old && old.n[0] + old.n[1] >= n) break;
      const f = s.a === k ? sum2 : ([sum2[1], sum2[0]] as [number, number]), [a, b, c] = fit, W2 = P('sidewalk', c);
      const parts = half2 && (f[0] === 0 || f[1] === 0) ? (f[0] ? [W2, ...few(f[0], P('lane', a, 1))] : [...few(f[1], P('lane', a, -1)), W2]) : [W2, ...few(f[0], P('lane', a, 1)), ...(f[0] && f[1] ? [P('median', b)] : []), ...few(f[1], P('lane', a, -1)), W2];
      got.push({ id: s.id, had: next[s.id] ?? null, w: old }); want.set(s.id, { s, j: k, n: sum2, from: name }); next[s.id] = { ...s, parts: keep(parts) }; was[s.id] = s; made++; if (at.get(s.a === k ? s.b : s.a)!.length > 2) ends = made;
    }
    // (it starts at a junction, not somewhere along the road, wherever there is one)
    if (ends) for (const { id, had, w } of got.splice(ends)) { if (w) { next[id] = had; want.set(id, w); } else { delete next[id]; delete was[id]; want.delete(id); } made--; }
    if (made) { T.set++; T.pieces += made; console.log(`  ${name}: now ${sum2.join('+')} on ${made} of ${run.length} pieces, ${total((next[run[0].s.id] as Sec).parts).toFixed(1)} m (was ${total(p.parts).toFixed(1)})`); } else { T.room++; left.push(name + ` – no room between the buildings (${asIs(p).toFixed(1)} m)`); }
  }
  console.log(`${city}: ${T.joints} places where a road splits around a ramp: ${T.fine} add up already, ${T.set} put right (${T.pieces} pieces), left: ${T.room} for buildings, ${T.more} with more lanes before, ${T.cross} one-way and two-way mixed, ${T.hand} small roads or set by hand`);
  for (const l of left) console.log('  left: ' + l);
  if (!flag('dry')) { const f = path.join(C.dir, 'today.json.gz'), est: Record<string, Part[]> = fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()) : {}; for (const [id, s] of Object.entries(was)) est[id] ??= (s as Sec).parts; C.change(next, nearOf(C, was, next)); C.write(); fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(est), { level: 9 })); console.log(`${city}: written to ${C.dir}`); }
  process.exit(0);
}

/** a stretch between big junctions */
interface Road { id: string; list: Sec[]; near: Set<Road>; w: number; src: 'hand' | 'dp' | 'std'; cls: string; div: boolean; lanes: number; tagged: boolean }
const roadLen = (L: Sec[]) => L.reduce((n, s) => n + len(s) * (half.has(s.id) ? 0.5 : 1), 0);
const most = <T>(L: Sec[], f: (s: Sec) => T | undefined): [T | undefined, number] => { const m = new Map<T, number>(); let all = 0; for (const s of L) { const v = f(s); all += len(s); if (v !== undefined) m.set(v, (m.get(v) ?? 0) + len(s)); } const b = [...m].sort((p, q) => q[1] - p[1])[0]; return b ? [b[0], b[1] / (all || 1)] : [undefined, 0]; };
/** the lanes the source map gives, both ways together */
const tagOf = (s: Sec) => { const W = waysOf(s).filter((w) => w.lanes); if (!W.length) return undefined; const n = Math.max(...W.map((w) => w.lanes)); return half.has(s.id) ? 2 * n : oneWay(s) ? n : W.every((w) => w.one) ? 2 * n : n; };
/** roads whose plan width has other roads drawn inside it */
const shared = new Set<string>();
const MINL = 2.9, MAXL = 3.75;
function settle(R: Road) {
  const G = R.list.filter((s) => !deck(s)), L = G.length ? G : R.list, hand = L.filter((s) => byHand.has(s.id));
  R.cls = most(L, (s) => s.cls)[0]!;
  const one = L.filter((s) => oneWay(s) && !half.has(s.id)), rest = L.filter((s) => !oneWay(s) || half.has(s.id));
  const D = L.filter((s) => s.reserve && (!isBorrowed(s) || (s.cls === 'primary' && s.name)) && !(one.includes(s) && s.reserve > ONE_MAX)), side = L.some((s) => strip.has(s.id)), dp = !side && !shared.has(key(L[0])) && sum(D) >= 0.25 * sum(L) ? round(median(D.map((s) => [s.reserve!, len(s)]))) : 0;
  const share = sum(rest) ? sum(rest.filter((s) => divided(s) || half.has(s.id))) / sum(rest) : 0;
  R.div = sum(rest) > 0 && (dp ? (share >= 0.5 && dp >= 15) || dp >= 24 : share >= 0.5);
  const std = side ? SIDE : STANDARD[R.cls][R.div ? 'divided' : 'plain'];
  if (hand.length) { R.w = median(hand.map((s) => [total(s.parts), len(s)])); R.src = 'hand'; } else if (dp) { R.w = dp; R.src = 'dp'; } else { R.w = std[0]; R.src = 'std'; }
  const [tag, how] = most(rest.length ? rest : one, tagOf); R.tagged = tag !== undefined && how >= 0.25;
  if (side) R.div = false;
  R.lanes = R.tagged ? tag! : R.src === 'std' ? std[1] : R.w < 15 ? 2 : R.w < 24 ? (R.div ? 4 : 2) : R.w < 27 ? 4 : R.w < 45 ? 6 : R.w < 60 ? 8 : 10;
  if (side) R.lanes = Math.min(2, R.lanes);
  // (more lanes mapped than its type's standard has room for)
  else if (R.src === 'std' && R.tagged && R.div) R.w = Math.max(R.w, WIDTHS.find((v) => v >= R.lanes * MINL + 1.2 + 2.4) ?? 60);
}
const roads = new Map<string, Road>();
for (const s of main) { const r = find(s.id); let R = roads.get(r); if (!R) roads.set(r, (R = { id: r, list: [], near: new Set(), w: 0, src: 'std', cls: s.cls, div: false, lanes: 2, tagged: false })); R.list.push(s); }
const roadOf = new Map<string, Road>(); for (const R of roads.values()) { for (const s of R.list) roadOf.set(s.id, R); settle(R); }
for (const [a, b] of next2) { const A = roadOf.get(a)!, B = roadOf.get(b)!; if (A !== B) { A.near.add(B); B.near.add(A); } }
const merge = (A: Road, B: Road) => { A.list.push(...B.list); for (const s of B.list) roadOf.set(s.id, A); for (const n of B.near) { n.near.delete(B); if (n !== A) { n.near.add(A); A.near.add(n); } } A.near.delete(B); roads.delete(B.id); settle(A); };
const went = roads.size;
for (;;) {
  let done = true;
  for (const R of [...roads.values()].sort((a, b) => roadLen(a.list) - roadLen(b.list))) {
    if (!roads.has(R.id) || !R.near.size) continue;
    const N = [...R.near].sort((a, b) => roadLen(b.list) - roadLen(a.list)), l = roadLen(R.list);
    const to = l < LAST ? N[0] : N.find((n) => Math.max(n.w, R.w) / Math.min(n.w, R.w) <= STEP && roadLen(n.list) >= l);
    if (to) { merge(to, R); done = false; }
  }
  if (done) break;
}

// ---------------- cross-sections ----------------
interface Layout { n: number; lane: number; med: number; walk: number; edge: number }
/** Lanes, divider, footpaths and shoulders of a whole road `w` wide; the lane count asked for, if it fits. */
function layout(w: number, n: number, div: boolean, pier: boolean): Layout {
  const med0 = div ? Math.max(pier ? 2.5 : 0, w >= 45 ? 3 : w >= 30 ? 2 : 1.2) : 0, walk0 = w < 7 ? 0.3 : w < 9 ? 0.6 : w < 12 ? 1.2 : w < 18 ? 1.5 : w < 24 ? 1.8 : w < 30 ? 2.2 : 3;
  // (a divided road this wide with one lane a side is a carriageway's count read as the road's)
  const even = div && w >= 18 ? Math.max(4, n + (n % 2)) : n > 1 && n % 2 && div ? n + 1 : n;
  let k = Math.max(1, even); while (k > 2 && k * MINL + med0 + 2 * Math.min(walk0, 1.2) > w) k -= 2;
  // (much more room than its lanes take: footpaths up to 5 m, a wider divider and shoulders, then another lane each way)
  while (div && k * MAXL + med0 + (w >= 45 ? 4 : 1) + 2 * 5 + 4 < w) k += 2;
  let lane = Math.min(3.5, Math.max(Math.min(MINL, (w - med0 - 0.6) / k), Math.floor(((w - med0 - 2 * walk0) / k) * 20) / 20)), left = w - med0 - k * lane, med = med0, edge = 0;
  let walk = left / 2;
  if (walk > 5) { edge = Math.min(2, walk - 5); walk -= edge; }
  if (walk > 5 && div) { const m = Math.min(4 - med > 0 ? 4 - med : 0, 2 * (walk - 5)); med += m; walk -= m / 2; }
  return { n: k, lane: r2(lane), med: r2(med), walk: r2(walk), edge: r2(edge) };
}
function partsOf(s: Sec, R: Road, L: Layout, walk: number): Part[] {
  const w = deck(s) ? 0 : walk, e = deck(s) ? 0.5 : L.edge;
  if (half.has(s.id)) { const d = lanesOf(s)[0].dir as 1 | -1, k = Math.max(1, Math.round(L.n / 2)), A = [P('sidewalk', w), P('shoulder', e)], B = [P('lane', L.lane, d)]; return keep(d > 0 ? [...A, ...few(k, B[0])] : [...few(k, B[0]), ...A.reverse()]); }
  if (oneWay(s)) return keep([P('sidewalk', w), P('shoulder', e), ...few(L.n, P('lane', L.lane, lanesOf(s)[0].dir as 1)), P('shoulder', e), P('sidewalk', w)]);
  if (L.n === 1) return keep([P('sidewalk', w), P('lane', L.lane, 0), P('sidewalk', w)]);
  return keep([P('sidewalk', w), P('shoulder', e), ...few(Math.ceil(L.n / 2), P('lane', L.lane, 1)), P('median', L.med), ...few(Math.floor(L.n / 2), P('lane', L.lane, -1)), P('shoulder', e), P('sidewalk', w)]);
}
/** half widths as planned so far */
const hw = new Map([...S.values()].map((s) => [s.id, total(s.parts) / 2]));
/** room from a road's middle to the edge of what runs beside it, along it; between two halves, to the middle */
const room = (s: Sec) => { const O: number[] = []; for (const p of pts.get(s.id)!) { let r = Infinity; for (const { q, side } of beside(p, 60, high(s))) { if (half.has(s.id) && half.has(q.id) && pts.get(s.id)![0].dx * pts.get(q.id)![0].dx + pts.get(s.id)![0].dz * pts.get(q.id)![0].dz < 0) continue; const o = S.get(q.id)!; if (o.a === s.a && o.b === s.b) continue; r = Math.min(r, Math.abs(side) - hw.get(q.id)!); } O.push(r); } return O; };
/** … but never narrower than the road mostly is now, or than its mapped lanes take: what lies over it there already did */
const floor = (R: Road) => { const G = R.list.filter((s) => !deck(s)); return Math.min(R.w, Math.max(R.cls === 'tertiary' ? 6 : 9, down(median(G.map((s) => [total(s.parts) * (half.has(s.id) ? 2 : 1), len(s)]))), R.tagged ? R.lanes * MINL + (R.div ? 1.2 : 0) : 0)); };
interface Plan { L: Layout; w: number; walk: number }
const plan = new Map<string, Plan>(), lay = new Map<Road, Layout & { w: number }>(); let squeezed = 0, tightened = 0;
const order = [...roads.values()].sort((a, b) => (CLASS_RANK[a.cls] - CLASS_RANK[b.cls]) || roadLen(b.list) - roadLen(a.list));
/** the width a third of the road is tighter than, beside what is drawn next to it (not more than its own) */
const fit = (R: Road, G: Sec[], rm: Map<string, number[]>) => {
  const F: [number, number][] = []; for (const s of G) { const r = rm.get(s.id)!, l = len(s) / r.length, f = half.has(s.id) ? half.get(s.id)! / 2 : 0; for (const v of r) F.push([Math.min(R.w, f ? 2 * (v + f) : 2 * v), l]); }
  F.sort((a, b) => a[0] - b[0]); const all = F.reduce((n, q) => n + q[1], 0); let t = 0; for (const [v, l] of F) { t += l; if (t >= all / 3) return v; } return R.w;
};
// corridors shared with other roads: judged by name, so that the whole road gets the one or the other
{ const T = new Map<string, [number, number]>();
  for (const R of order) if (R.src === 'dp') { const G = R.list.filter((s) => !deck(s)); if (!G.length) continue; const k = key(R.list[0]), t = T.get(k) ?? T.set(k, [0, 0]).get(k)!, l = roadLen(R.list); t[0] += l; if (R.w >= 15 && fit(R, G, new Map(G.map((s) => [s.id, room(s)]))) < 0.8 * R.w) t[1] += l; }
  for (const [k, [a, b]] of T) if (b >= a / 3) shared.add(k);
  for (const R of order) if (shared.has(key(R.list[0]))) settle(R); }
for (const go of [0, 1]) {
  squeezed = tightened = 0;
  for (const R of order) {
    // a corridor's width with other roads drawn in it: what most of the road has room for (a third may be tighter)
    const G = R.list.filter((s) => !deck(s)); let w = R.w; const pier = sum(R.list.filter((s) => s.viaduct)) > 0.3 * sum(R.list);
    const rm = new Map(G.map((s) => [s.id, room(s)]));
    if (G.length && R.src !== 'hand') { const v = fit(R, G, rm), lanes = R.lanes * MINL + (R.div ? 1.2 : 0); if (v < Math.min(lanes, R.w - 0.3)) { const f = floor(R); if (Math.max(down(v), f) < R.w - 0.3) { w = down(Math.max(down(v), f)); squeezed++; } } }
    // the width most of the road has between the buildings
    if (G.length && R.src !== 'hand') {
      const part = (f: (s: Sec) => number) => { const F = G.map((s) => [half.has(s.id) ? 2 * f(s) + (R.div ? 1.2 : 0) : f(s), len(s)]).sort((a, b) => a[0] - b[0]), all = sum(G); let t = 0; for (const [v, l] of F) { t += l; if (t >= all * TIGHT) return v; } return w; };
      const v = Math.max(part(asIs), Math.min(part(moved), R.lanes * MINL + (R.div ? 1.2 : 0) + 1)); if (v < w - 0.3) { w = Math.max(6, down(v)); tightened++; }
    }
    const one = !R.list.some((s) => half.has(s.id) || !oneWay(s)), L = { ...layout(w, one ? Math.min(R.lanes, 4) : R.lanes, R.div && !one && w >= 12, pier), w }; lay.set(R, L);
    // footpaths where another road leaves no room for them: whole, half or a kerb strip, over CALM m at least
    const core = (s: Sec) => (half.has(s.id) ? (L.n / 2) * L.lane : L.n * L.lane + (oneWay(s) ? 0 : L.med)) / 2 + L.edge * (half.has(s.id) ? 0.5 : 1);
    const LV = L.walk > 1 ? [L.walk, r2(L.walk / 2), 0.5] : [L.walk], lv = new Map<string, number>();
    for (const s of G) { const v = [...rm.get(s.id)!].sort((a, b) => a - b), free = v[v.length >> 1] - core(s) + 0.5, i = LV.findIndex((w) => w <= free); lv.set(s.id, i < 0 ? LV.length - 1 : i); }
    if (LV.length > 1) for (let pass = 0; pass < 6; pass++) {
      const ends = new Map<string, Sec[]>(), seen = new Set<string>(); for (const s of G) for (const j of [s.a, s.b]) (ends.get(j) ?? ends.set(j, []).get(j)!).push(s);
      let moved = false;
      for (const s of G) if (!seen.has(s.id)) {
        const run = [s], me = lv.get(s.id)!, by = new Map<number, number>(); seen.add(s.id); let l = 0;
        for (let i = 0; i < run.length; i++) { l += len(run[i]); for (const j of [run[i].a, run[i].b]) for (const o of ends.get(j)!) if (lv.get(o.id) !== me) by.set(lv.get(o.id)!, (by.get(lv.get(o.id)!) ?? 0) + len(o)); else if (!seen.has(o.id)) { seen.add(o.id); run.push(o); } }
        if (l < CALM && by.size) { const to = [...by].sort((a, b) => b[1] - a[1])[0][0]; for (const o of run) lv.set(o.id, to); moved = true; }
      }
      if (!moved) break;
    }
    // … and where the walls are closer: steps down from there, the same ones all along the road
    const steps: Layout[] = LV.map((walk) => ({ ...L, walk })), d2 = R.div && !one && L.med > 0;
    for (let n = L.n; ; n = n > 2 ? n - 2 : n - 1) {
      const med = d2 && n > 2 ? 1 : 0; if (n < 1) break;
      if (n < L.n) steps.push({ n, lane: Math.min(L.lane, 3.2), med, walk: n > 1 ? 1 : 0.5, edge: 0 });
      steps.push({ n, lane: Math.min(L.lane, 3), med: Math.min(L.med, med), walk: 0.4, edge: 0 }, { n, lane: Math.min(L.lane, n > 1 ? 2.75 : 3), med: Math.min(L.med, med && 0.5), walk: 0.25, edge: 0 });
    }
    const wide = (s: Sec, q: Layout) => (half.has(s.id) ? Math.max(1, Math.round(q.n / 2)) * q.lane + q.edge + q.walk : q.n * q.lane + (oneWay(s) ? 0 : q.med) + 2 * q.edge + 2 * q.walk);
    for (const s of G) {
      let i = lv.get(s.id)!; const a = asIs(s), m = Math.max(a, moved(s));
      while (i < steps.length - 1 && wide(s, steps[i]) > a && (steps[i + 1].n === steps[i].n || wide(s, steps[i]) > m)) i++;
      lv.set(s.id, i);
    }
    // (a wider bit shorter than CALM next to a tight one goes with it: only ever narrower)
    const ends = new Map<string, Sec[]>(); for (const s of G) for (const j of [s.a, s.b]) (ends.get(j) ?? ends.set(j, []).get(j)!).push(s);
    for (let pass = 0, go = true; go && pass < 12; pass++) {
      go = false; const seen = new Set<string>();
      for (const s of G) if (!seen.has(s.id)) {
        const run = [s], me = lv.get(s.id)!; let l = 0, to = Infinity; seen.add(s.id);
        for (let i = 0; i < run.length; i++) { l += len(run[i]); for (const j of [run[i].a, run[i].b]) for (const o of ends.get(j)!) { const v = lv.get(o.id)!; if (v > me) to = Math.min(to, v); else if (v === me && !seen.has(o.id)) { seen.add(o.id); run.push(o); } } }
        if (l < CALM && to < Infinity) { for (const o of run) lv.set(o.id, to); go = true; }
      }
    }
    for (const s of R.list) { const q = deck(s) ? L : steps[lv.get(s.id)!]; plan.set(s.id, { L: q, w, walk: deck(s) ? 0 : q.walk }); hw.set(s.id, deck(s) ? core(s) : wide(s, q) / 2); }
  }
}

// ---------------- moved over ----------------
if (flag('centre')) {
  // left where they are: junctions on bridges, ramps and roundabouts, on what was put right by hand or signed off, on a road under a flyover or the metro
  const stay = new Set(byHand), isMain = new Set(main.map((s) => s.id)); let under = 0;
  for (const s of S.values()) {
    let hold = deck(s) || byHand.has(s.id) || signedOff(city, s) || half.has(s.id) || waysOf(s).some((w) => w.round) || s.parts.some((p) => p.kind === 'bus') || !!s.viaduct;
    if (!hold && isMain.has(s.id)) { const P = pts.get(s.id)!; let n = 0; for (const p of P) { const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL); out: for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const q of cells.get(`${i},${j}`) ?? []) if (hyp(q.x - p.x, q.z - p.z) < 9 && Math.abs(p.dx * q.dx + p.dz * q.dz) > 0.9 && S.get(q.id)!.elevated) { n++; break out; } } if (n > 0.3 * P.length) { hold = true; under++; } }
    if (hold) stay.add(s.a).add(s.b).add(s.id);
  }
  const roads: In[] = [];
  for (const [id] of wall) { const s = S.get(id)!; if (stay.has(id)) continue; roads.push({ s, main: isMain.has(id), hw: hw.get(id)!, spots: pts.get(id)!.map((p) => { let rl = 99, rr = 99; for (const { q, side } of beside(p, 40, 0)) { const e = Math.max(0, Math.abs(side) - hw.get(q.id)!); if (side > 0) rl = Math.min(rl, e); else rr = Math.min(rr, e); } return { ...p, rl, rr }; }) }); }
  const endOf = new Map<string, In>(); for (const r of roads) for (const j of [r.s.a, r.s.b]) endOf.set(j, r);
  const M = centre(roads, (j) => stay.has(j)), next: Objs = {}, was: Objs = {}, js = new Map<string, any>(); for (const k of C.keys) for (const o of C.piece(k).objs) if (o.kind === 'junction') js.set(o.id, o);
  for (const [id, s] of M.moved) { next[id] = s; was[id] = S.get(id)!; }
  for (const id of M.at.keys()) { const j = js.get(id), e = endOf.get(id); if (!j || !e) continue; const P = M.moved.get(e.s.id)!.path, p = e.s.a === id ? P[0] : P[P.length - 1]; next[id] = { ...j, x: p.x, z: p.z }; was[id] = j; }
  const D = [...M.at.values()].map((v) => hyp(v.x, v.z)).sort((a, b) => a - b);
  console.log(`${city}: ${D.length} junctions and ${M.moved.size} roads moved, half of the junctions by under ${(D[D.length >> 1] ?? 0).toFixed(1)} m, nine in ten under ${(D[Math.floor(D.length * 0.9)] ?? 0).toFixed(1)} m, ${MAX} m at most; ${under} pieces under a flyover left`);
  if (!flag('dry')) { C.change(next, nearOf(C, was, next)); C.write(); console.log(`${city}: moved, written to ${C.dir}`); }
  process.exit(0);
}

// ---------------- write ----------------
const next: Objs = {}, was: Objs = {}, T = { wider: 0, narrower: 0, lanes: 0 };
for (const R of roads.values()) {
  // (a flyover over a road of its own name keeps what it has: step 6 makes the lanes add up)
  const ground = R.list.some((s) => !deck(s));
  for (const s of R.list) {
    if (byHand.has(s.id)) continue;
    if (deck(s)) { const over = pts.get(s.id)!.some((p) => [-1, 0, 1].some((l) => l !== high(s) && [...beside(p, 25, l)].some(({ q }) => parent.has(q.id)))); if (over || !ground) continue; }
    const parts = partsOf(s, R, plan.get(s.id)!.L, plan.get(s.id)!.walk), a = total(s.parts), b = total(parts), src = R.src === 'std' ? 'default' : 'dp';
    if (JSON.stringify(parts) === JSON.stringify(s.parts)) continue;
    if (b > a + 0.3) T.wider += len(s); else if (b < a - 0.3) T.narrower += len(s); if (lanesOf(s).length !== parts.filter((p) => p.kind === 'lane').length) T.lanes += len(s);
    next[s.id] = { ...s, parts, widthSrc: src }; was[s.id] = s;
  }
}
// The widths and lanes these pieces had: what the pages go by (tools/places/region.ts), for a uniform width says nothing of
// how wide a road is today, and a road drawn at its plan width would seem to need no widening. The first ones are kept.
const EST = path.join(C.dir, 'today.json.gz'), est: Record<string, Part[]> = fs.existsSync(EST) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(EST)).toString()) : {};
for (const [id, s] of Object.entries(was)) est[id] ??= (s as Sec).parts;
const km = (m: number) => (m / 1000).toFixed(0), R = [...roads.values()], by = (k: string) => km(R.filter((r) => r.src === k).reduce((n, r) => n + roadLen(r.list), 0));
console.log(`${city}: ${main.length} pieces of main road in ${R.length} roads (${went} between big junctions); ${half.size} pieces are halves; width from the plan ${by('dp')} km, standard ${by('std')} km, by hand ${by('hand')} km; ${squeezed} narrower than that for the roads beside them; lanes mapped on ${km(R.filter((r) => r.tagged).reduce((n, r) => n + roadLen(r.list), 0))} km`);
console.log(`${city}: ${Object.keys(next).length} pieces change: ${km(T.wider)} km wider, ${km(T.narrower)} km narrower, ${km(T.lanes)} km with other lanes`);
// what still touches a building: too far to one side of its room (step 5 moves it), no room at all, or right through one
const left = main.filter((s) => !deck(s) && !byHand.has(s.id) && 2 * hw.get(s.id)! > asIs(s) + 0.05), none = left.filter((s) => 2 * hw.get(s.id)! > moved(s) + 0.05), shift = left.filter((s) => !none.includes(s)).map((s) => hw.get(s.id)! - asIs(s) / 2).sort((a, b) => a - b);
console.log(`${city}: ${tightened} roads narrower all along for the buildings; ${km(sum(main.filter((s) => !deck(s) && 2 * hw.get(s.id)! < lay.get(roadOf.get(s.id)!)!.w * (half.has(s.id) ? 0.5 : 1) - 1.5)))} km narrower than their road; still touching: ${left.length} pieces, ${km(sum(left))} km: ${shift.length} fit if moved (half of them by ${(shift[shift.length >> 1] ?? 0).toFixed(1)} m, nine in ten by ${(shift[Math.floor(shift.length * 0.9)] ?? 0).toFixed(1)}), ${none.length} have no room; ${through.size} pieces run through a building`);
if (flag('list')) fs.writeFileSync(path.join('data', 'raw', 'roads', `uniform-${city}.json`), JSON.stringify(R.map((r) => ({ name: key(r.list[0]), cls: r.cls, div: r.div, src: r.src, dp: r.w, w: lay.get(r)!.w, lanes: lay.get(r)!.n, tagged: r.tagged, len: Math.round(roadLen(r.list)), x: Math.round(r.list[0].path[0].x), z: Math.round(r.list[0].path[0].z), one: !r.list.some((s) => half.has(s.id) || !oneWay(s)), ids: r.list.map((s) => s.id) }))));
if (!flag('dry')) { C.change(next, nearOf(C, was, next)); C.write(); fs.writeFileSync(EST, zlib.gzipSync(JSON.stringify(est), { level: 9 })); console.log(`${city}: written to ${C.dir}`); }
