// Airports of a baked city, put together from named parts that src/build/airfield.ts builds: runways, taxiways, aprons,
// aircraft stands, jet bridges, hangars, control towers, runway holding positions, vehicle crossings, gates, fence.
// Position, direction and outline are OpenStreetMap's; what it doesn't have (holding positions, masts, some
// stands, heights) is placed by rule at typical sizes. To airport.json.gz (fixed, not in the document). The ground
// under an airport is levelled in the pieces; plain buildings it draws itself are taken out.
//   node tools/rail/extract.mjs airport          (once: runways and the rest from the regional file)
//   node tools/airport/airport.mjs <pune|mumbai> [--dry]      (run at the end of tools/bake-region.ts; safe to run again)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import C from 'clipper-lib';
import { REGIONS, regionFrame } from '../region-config.mjs';
import { hyp, inRing, pieces, r2, readRaw, thin } from '../rail/shared.mjs';
import { down, T2 } from './t2.mjs';

const id = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry');
const R = REGIONS[id], F = regionFrame(R), P = R.piece;
const raw = path.join('data', 'raw', 'region', id), out = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), id), dir = path.join('data', 'raw', 'airport');

// The airports drawn, by the map's outline. `military`: an air base too — its side stays plain ground and buildings,
// with nothing named. `hold`: holding positions from the runway's centre line (m); `taxi`: a taxiway's width where not mapped.
const AIRPORTS = {
  mumbai: [
    { osm: /^Chhatrapati Shivaji/, id: 'BOM', name: 'Mumbai Airport', full: 'Chhatrapati Shivaji Maharaj International Airport', iata: 'BOM', icao: 'VABB', hold: 100, asphalt: 70, taxi: 25, shoulder: 14, curve: 32, alt: ['CSMIA', 'BOM', 'Sahar Airport', 'Santacruz Airport', 'Mumbai International Airport'] },
    { osm: /^Juhu Aerodrome/, id: 'VAJJ', name: 'Juhu Aerodrome', full: 'Juhu Aerodrome', icao: 'VAJJ', hold: 40, taxi: 12, alt: ['Juhu Airport'], light: true },
  ],
  pune: [{ osm: /^Pune International Airport/, id: 'PNQ', name: 'Pune Airport', full: 'Pune International Airport', iata: 'PNQ', icao: 'VAPO', hold: 75, taxi: 23, alt: ['PNQ', 'Lohegaon Airport'], military: true }],
}[id] ?? [];
const NARROW = { L: 38, W: 36, r: 2 }, WIDE = { L: 64, W: 62, r: 3 };

/** The map's raised roads to Terminal 2, as they were first baked (kept: the pieces hold them cut and raised). */
function approaches(base) {
  const f = path.join(dir, `${id}-T2-roads.json`), all = new Map(); for (const p of base) for (const o of p.head.objs) if (o.kind === 'section' || o.kind === 'junction') all.set(o.id, o);
  const is = (o, l) => o.kind === 'section' && o.wayIds?.some((w) => l.includes(+w)), fresh = [...all.values()].some((o) => is(o, [T2.loop]));
  let O; if (fresh) { O = { secs: {}, juncs: {} }; for (const o of all.values()) { if (o.kind === 'section' && o.path.some((q) => q.lift > 0.3)) O.secs[o.id] = { a: o.a, b: o.b, path: o.path, wayIds: o.wayIds, w: o.parts.reduce((s, q) => s + q.width, 0) }; if (o.kind === 'junction' && o.lift > 0.3) O.juncs[o.id] = o.lift; } if (!dry) fs.writeFileSync(f, JSON.stringify(O)); } else O = JSON.parse(fs.readFileSync(f, 'utf8'));
  // (each section as a line: the curve between two points, finely)
  const B = (a, b, t) => { const s = 1 - t, m = (k) => s * s * s * a[k] + 3 * s * s * t * (a[k] + a['o' + k]) + 3 * s * t * t * (b[k] + b['i' + k]) + t * t * t * b[k]; return [m('x'), m('z')]; };
  const fine = (P) => { const o = [[P[0].x, P[0].z]]; for (let i = 0; i + 1 < P.length; i++) for (let k = 1; k <= 12; k++) o.push(B(P[i], P[i + 1], k / 12)); return o; };
  const lines = [], cuts = [], dead = new Set();
  for (const [sid, o] of Object.entries(O.secs)) {
    if (o.wayIds.some((w) => +w === T2.loop)) { lines.push({ p: fine(o.path), w: o.w, loop: true }); dead.add(sid); continue; }
    const e = T2.ends.find((q) => o.wayIds.some((w) => q.ways.includes(+w))); if (!e || !o.path.some((q) => q.z > e.cut && Math.abs(q.x - T2.x) < 400)) continue;
    if (o.path.every((q) => q.z > e.cut)) { lines.push({ p: fine(o.path), w: o.w }); dead.add(sid); continue; }
    // cut where it crosses the line: what's north of it stays the map's
    const back2 = o.path[0].z > e.cut, P = (back2 ? [...o.path].reverse().map((q) => ({ ...q, ix: q.ox, iz: q.oz, ox: q.ix, oz: q.iz })) : o.path), i = P.findIndex((q, k) => k && q.z > e.cut) - 1, a = P[i], b = P[i + 1];
    let u = 0, v = 1; for (let k = 0; k < 40; k++) { const m = (u + v) / 2; if (B(a, b, m)[1] > e.cut) v = m; else u = m; }
    const at = B(a, b, u), mix = (p, q) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u], p1 = [a.x + a.ox, a.z + a.oz], p2 = [b.x + b.ix, b.z + b.iz], q1 = mix([a.x, a.z], p1), q2 = mix(p1, p2), r1 = mix(q1, q2);
    const N = [...P.slice(0, i), { ...a, ox: r2(q1[0] - a.x), oz: r2(q1[1] - a.z) }, { x: r2(at[0]), z: r2(at[1]), ix: r2(r1[0] - at[0]), iz: r2(r1[1] - at[1]), ox: 0, oz: 0, lift: 0 }], jid = `j${sid}T2`, near2 = hyp(a.x - at[0], a.z - at[1]) < 6 && i > 0 ? N.splice(N.length - 2, 1) : 0;
    cuts.push({ sid, jid, w: o.w, x: r2(at[0]), z: r2(at[1]), back: back2, path: back2 ? [...N].reverse().map((q) => ({ ...q, ix: q.ox, iz: q.oz, ox: q.ix, oz: q.iz })) : N, near2: !!near2 });
    lines.push({ p: [at, ...Array.from({ length: 12 }, (_, k) => B(a, b, u + ((1 - u) * (k + 1)) / 12)), ...(P.length > i + 2 ? fine(P.slice(i + 1)).slice(1) : [])], w: o.w, x: at[0] });
  }
  return { O, lines, cuts, dead };
}
/** One deck of them and the lanes: its outline (and the opening in it), in pieces without holes, where its walls and piers go, its lines. */
function oneDeck(S, taken) {
  // (each side one strip: as wide as the map's roads together where it takes over, easing to the lanes' own road)
  const quad = (a, b) => wound([a[0], b[0], b[1], a[1]]), strips = S.lines.filter((l) => l.loop).flatMap((l) => grow([path2(l.p)], l.w / 2, true));
  S.mids = T2.arms.map((m) => {
    const e = T2.ends.find((q) => S.cuts.some((k) => k.z === q.cut && (k.x < T2.x) === (m[0][0] < T2.x))), on = S.cuts.filter((k) => k.z === e.cut && (k.x < T2.x) === (m[0][0] < T2.x)), x0 = Math.min(...on.map((k) => k.x - k.w / 2)), x1 = Math.max(...on.map((k) => k.x + k.w / 2)), z1 = m[0][1], n = 24, row = [];
    for (let i = 0; i <= n; i++) { const t = i / n, u = t * t * (3 - 2 * t), z = e.cut + (z1 - e.cut) * t; row.push([[x0 + (m[0][0] - 7.5 - x0) * u, z], [x1 + (m[0][0] + 7.5 - x1) * u, z]]); }
    for (let i = 0; i < n; i++) strips.push(quad(row[i], [row[i + 1][0], row[i + 1][1]].map((q) => [q[0], q[1] + 0.4])));
    return [...row.slice(0, n).map((r) => [(r[0][0] + r[1][0]) / 2, r[0][1]]), ...m];
  });
  const north = Math.min(...T2.ends.map((e) => e.cut)), sq = (a, b, c, d) => wound([[a, b], [c, b], [c, d], [a, d]]), keep = [sq(T2.x - 400, T2.ends[0].cut, T2.x, 0), sq(T2.x, T2.ends[1].cut, T2.x + 400, 0)];
  // (the corners where they meet filled round, then the outside smoothed)
  let g = union([...strips, wound(T2.deck)]); g = grow(grow(grow(g, 16), -24), 8); g = clip(C.ClipType.ctDifference, clip(C.ClipType.ctIntersection, union([...g, ...strips, wound(T2.deck)]), keep), [...taken, sq(T2.x - 400, T2.front, T2.x + 400, 0)]);
  g = grow(g, 0.02).filter((q) => Math.abs(C.Clipper.Area(q)) > 200 * U * U); const rings = C.Clipper.CleanPolygons(g, 12).map((q) => { const p = thinRing(back(q), 0.06); return p; });
  const tiles2 = [], cut2 = (a, b, c, d) => { for (const q of clip(C.ClipType.ctIntersection, rings.map((r, i) => { const w = path2(r); return C.Clipper.Orientation(w) === C.Clipper.Orientation(g[i]) ? w : w.reverse(); }), [sq(a, b, c, d)])) if (Math.abs(C.Clipper.Area(q)) > 0.3 * U * U) tiles2.push(back(q).flat().map(r2)); };
  for (const [x0, x1] of [[T2.x - 400, T2.x], [T2.x, T2.x + 400]]) { cut2(x0, T2.flat, x1, 0); for (let z = T2.flat; z > north; z -= 7) cut2(x0, z - 7, x1, z); }
  return { rings: rings.map((r) => r.flat().map(r2)), tiles: tiles2 };
}
/** The map's roads up to it: cut where the deck takes over, at its height there, easing down into the raised roads as they were. */
function raise(base, on, level, S) {
  const g = pairs(on[on.length - 1].big.body[0]), y = r2(g.reduce((a, q) => a + level(...q), 0) / g.length), top = y + T2.up;
  for (const p of on) p.y = y;
  const ground = (x, z) => { const i = Math.floor(x / P), j = Math.floor(z / P), p = base.find((q) => q.head.i === i && q.head.j === j), n = P / R.cell + 1; if (!p) return y; const u = (x - i * P) / R.cell, v = (z - j * P) / R.cell, a = Math.min(n - 2, Math.floor(u)), b = Math.min(n - 2, Math.floor(v)), T = p.A.terrain, f = u - a, h = v - b, k = b * n + a; return ((T[k] * (1 - f) + T[k + 1] * f) * (1 - h) + (T[k + n] * (1 - f) + T[k + n + 1] * f) * h) * 0.02; };
  const now = new Map(Object.entries(S.O.secs).filter(([k]) => !S.dead.has(k)).map(([k, o]) => [k, { ...o, path: o.path.map((q) => ({ ...q })) }]));
  for (const c of S.cuts) { const o = now.get(c.sid); o.path = c.path.map((q) => ({ ...q })); if (c.back) o.a = c.jid; else o.b = c.jid; }
  const dist = new Map(S.cuts.map((c) => [c.jid, T2.flat - c.z])), len = (o) => o.path.reduce((a, q, i) => a + (i ? hyp(q.x - o.path[i - 1].x, q.z - o.path[i - 1].z) : 0), 0);
  for (let k = 0; k < 40; k++) for (const o of now.values()) { const l = len(o); for (const [a, b] of [[o.a, o.b], [o.b, o.a]]) if (dist.has(a) && dist.get(a) + l < (dist.get(b) ?? 420)) dist.set(b, dist.get(a) + l); }
  // (the higher of the two, the corner between them rounded)
  let most = 0; const lift = (x, z, d, was) => { const want = top - down(d) - ground(x, z), k = 2.4, h = Math.max(0, k - Math.abs(want - was)) / k, v = d < T2.flat - Math.min(...T2.ends.map((e) => e.cut)) + 1 && want > was ? want : Math.max(want, was) + (h * h * k) / 4; most = Math.max(most, v); return r2(v); };
  const J = {}; for (const [k, d] of dist) { const c = S.cuts.find((q) => q.jid === k); if (c) J[k] = r2(top - down(d) - ground(c.x, c.z)); }
  const pos = new Map(); for (const p of base) for (const o of p.head.objs) if (o.kind === 'junction') pos.set(o.id, o); for (const [k, d] of dist) if (!J[k] && S.O.juncs[k] !== undefined && pos.has(k)) J[k] = lift(pos.get(k).x, pos.get(k).z, d, S.O.juncs[k]);
  for (const o of now.values()) { const l = len(o), da = dist.get(o.a) ?? Infinity, db = dist.get(o.b) ?? Infinity; if (da === Infinity && db === Infinity) continue; o.on = true; let s = 0; o.path.forEach((q, i) => { if (i) s += hyp(q.x - o.path[i - 1].x, q.z - o.path[i - 1].z); const end = i ? (i === o.path.length - 1 ? o.b : '') : o.a; q.lift = J[end] ?? lift(q.x, q.z, Math.min(da + s, db + l - s), q.lift); }); }
  for (const p of base) {
    const before = JSON.stringify(p.head.objs), has = new Set(p.head.objs.map((o) => o.id));
    for (const o of p.head.objs) { const n = o.kind === 'section' && now.get(o.id); if (n?.on) Object.assign(o, { a: n.a, b: n.b, path: n.path }); if (o.kind === 'junction' && J[o.id] !== undefined) o.lift = J[o.id]; }
    for (const c of S.cuts) if (has.has(c.sid) && !has.has(c.jid)) p.head.objs.push({ kind: 'junction', id: c.jid, x: c.x, z: c.z, lift: J[c.jid], signals: false });
    if (JSON.stringify(p.head.objs) !== before) p.touched = true;
  }
  return `${id}: Terminal 2 at ${y.toFixed(1)} m, its road at ${top.toFixed(1)} m; ${S.cuts.length} raised roads end at its deck, up to ${most.toFixed(1)} m over the ground`;
}
const lost = { sections: new Set(), junctions: new Set() };
/** Take the map's own things inside a boundary out of the pieces: service roads (cut where they pass it), paths, trees, stops, painted ground; `lawn`: the airfield's grass instead. */
function wipe(base, ring, bound, lawn) {
  const n = { roads: 0, paths: 0, trees: 0, 'ground areas': 0 }, done = new Map(), seen = new Set(), green = lawn(), isIn = (q) => inRing(q.x, q.z, ring);
  const cutAt = (a, b) => { let u = 0, v = 1; for (let i = 0; i < 24; i++) { const m = (u + v) / 2; if (isIn({ x: a.x + (b.x - a.x) * m, z: a.z + (b.z - a.z) * m })) v = m; else u = m; } return { x: r2(a.x + (b.x - a.x) * u), z: r2(a.z + (b.z - a.z) * u) }; };
  const cut = (o) => {
    // (streets and raised roads that only pass the edge stay whole)
    const f = o.path.map(isIn), some = f.some(Boolean); if (!some || o.path.some((q) => q.lift) || !(/^(service|track|residential|unclassified|living_street)$/.test(o.cls ?? '') || f.every(Boolean))) return { o };
    let best = null; for (let i = 0; i < f.length; i++) if (!f[i]) { let j = i; while (j + 1 < f.length && !f[j + 1]) j++; if (!best || j - i > best[1] - best[0]) best = [i, j]; i = j; }
    if (!best) return { o: null };
    const P = o.path.slice(best[0], best[1] + 1).map((q) => ({ ...q })), add = [], N = { ...o };
    const end = (from, to, side) => { const q = cutAt(from, to), id = `j${o.id}${side}`; add.push({ kind: 'junction', id, x: q.x, z: q.z, lift: 0, signals: false }); return { x: q.x, z: q.z, ix: 0, iz: 0, ox: 0, oz: 0, lift: 0 }; };
    if (best[0] > 0) { P[0].ix = P[0].iz = 0; P.unshift(end(o.path[best[0]], o.path[best[0] - 1], 'x')); N.a = add[add.length - 1].id; }
    if (best[1] < f.length - 1) { const l = P[P.length - 1]; l.ox = l.oz = 0; P.push(end(o.path[best[1]], o.path[best[1] + 1], 'y')); N.b = add[add.length - 1].id; }
    let len = 0; for (let i = 1; i < P.length; i++) len += hyp(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);
    return len < 12 ? { o: null } : { o: { ...N, path: P }, add };
  };
  for (const p of base) {
    const objs = []; let hit = false;
    for (const o of p.head.objs) {
      if (o.kind === 'section') { if (!done.has(o.id)) done.set(o.id, cut(o)); const c = done.get(o.id); if (c.o !== o && !(c.o && c.o.path.length === o.path.length && c.o.a === o.a && c.o.b === o.b)) { hit = true; if (!seen.has(o.id)) { seen.add(o.id); n.roads++; if (!c.o) lost.sections.add(o.id); } } if (c.o) { objs.push(c.o); for (const j of c.add ?? []) objs.push(j); } continue; }
      if (o.kind === 'line' && o.layer === 'paths') { const f = pairs(o.pts).filter((q) => inRing(...q, ring)).length; if (f && f * 2 >= o.pts.length / 2) { hit = true; if (!seen.has(o.id)) { seen.add(o.id); n.paths++; } continue; } }
      objs.push(o);
    }
    // (a road's end already on the boundary is cut there again: its junction is there once)
    const once = new Set(); p.objs2 = objs.filter((o) => (once.has(o.id) ? false : once.add(o.id))); if (p.objs2.length < p.head.objs.length) hit = true; if (hit) p.touched = true;
    // trees, bus stops, signals
    for (const k of ['trees', 'busStops', 'signals']) { const a = p.A[k], w = 2, keep = []; if (!a?.length) continue; for (let i = 0; i < a.length; i += w) if (!inRing(a[i], a[i + 1], ring)) keep.push(i / w); if (keep.length * w < a.length) { p.touched = true; n.trees += a.length / w - keep.length; if (k === 'busStops') p.head.busStopNames = keep.map((i) => p.head.busStopNames[i]); p.A[k] = new a.constructor(keep.flatMap((i) => [a[i * w], a[i * w + 1]])); } }
    // painted ground, cut at the boundary, and the airfield's grass (land use 3)
    const [x0, z0, x1, z1] = p.head.rect, sq = [wound([[x0, z0], [x1, z0], [x1, z1], [x0, z1]])], out2 = [], A2 = p.A; let ch = false;
    const parts2 = (paths) => { const c = new C.Clipper(), t = new C.PolyTree(); c.AddPaths(paths, C.PolyType.ptSubject, true); c.Execute(C.ClipType.ctUnion, t, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return C.JS.PolyTreeToExPolygons(t).map((e) => [e.outer, ...e.holes].map(back)).filter((e) => areaOf(e[0]) > 2); };
    for (let q = 0; q < A2.areaKind.length; q++) {
      const r = Array.from({ length: A2.areaPoly[q * 2 + 1] }, (_, i) => { const s = A2.areaRingStart[A2.areaPoly[q * 2] + i], c = A2.areaRingCount[A2.areaPoly[q * 2] + i]; return pairs(A2.areaPts.slice(s * 2, (s + c) * 2)); });
      const o = wound(r[0]), hs = r.slice(1).map((h) => wound(h).reverse()), IN = clip(C.ClipType.ctIntersection, [o], bound);
      if (!IN.length || IN.reduce((a, g) => a + Math.abs(C.Clipper.Area(g)), 0) < 4 * U * U) { out2.push({ k: A2.areaKind[q], r }); continue; }
      ch = true; n['ground areas']++; for (const e of parts2(clip(C.ClipType.ctDifference, [o, ...hs], bound))) out2.push({ k: A2.areaKind[q], r: e });
    }
    const mine = clip(C.ClipType.ctIntersection, green, sq); if (mine.length) { ch = true; for (const e of parts2(mine)) out2.push({ k: 3, r: e }); }
    if (ch) {
      p.touched = true; const pts = [], poly = [], st = [], ct = [];
      for (const e of out2) { poly.push(st.length, e.r.length); for (const g of e.r) { st.push(pts.length / 2); ct.push(g.length); for (const v of g) pts.push(v[0], v[1]); } }
      Object.assign(A2, { areaPts: new Float32Array(pts), areaPoly: new Uint32Array(poly), areaRingStart: new Uint32Array(st), areaRingCount: new Uint32Array(ct), areaKind: new Uint8Array(out2.map((e) => e.k)) });
    }
  }
  // (a junction goes with the last of its roads)
  const used = new Set(base.flatMap((p) => p.objs2).filter((o) => o.kind === 'section').flatMap((o) => [o.a, o.b]));
  for (const p of base) { p.head.objs = p.objs2.filter((o) => { if (o.kind !== 'junction' || used.has(o.id) || !isIn(o)) return true; lost.junctions.add(o.id); p.touched = true; return false; }); delete p.objs2; }
  return n;
}

const osm = JSON.parse(fs.readFileSync(path.join(dir, 'osm.json'), 'utf8'));
const all = osm.ways.map((w) => ({ id: String(w.id), t: w.tags, k: w.tags.aeroway, closed: w.nds.length > 3 && w.nds[0] === w.nds[w.nds.length - 1], p: w.nds.map((n) => osm.nodes[n]).filter(Boolean).map((q) => F.proj(q[0], q[1])) })).filter((w) => w.p.length > 1);
const { pos, nodes, ways } = readRaw(raw, (t) => /gate|toll_booth/.test(t.barrier ?? '') || /^service|^(track|unclassified|residential|tertiary|secondary|primary)$/.test(t.highway ?? '') || t.landuse === 'military', /"barrier"|"highway"|"military"/);
const xz = (n) => { const p = pos.get(n); return p && F.proj(p[0], p[1]); };
const { around, save } = pieces(out, P);

const flat = (p) => p.flatMap((q) => [r2(q[0]), r2(q[1])]), pairs = (g) => { const o = []; for (let i = 0; i < g.length; i += 2) o.push([g[i], g[i + 1]]); return o; };
const mean = (p) => [p.reduce((a, q) => a + q[0], 0) / p.length, p.reduce((a, q) => a + q[1], 0) / p.length];
const long = (p) => p.reduce((a, q, i) => a + (i ? hyp(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0);
const areaOf = (p) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return Math.abs(a / 2); };
/** Nearest point on a line: distance, point, direction there. */
const near = (p, x, z) => { let b = { d: Infinity }; for (let i = 0; i + 1 < p.length; i++) { const dx = p[i + 1][0] - p[i][0], dz = p[i + 1][1] - p[i][1], L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((x - p[i][0]) * dx + (z - p[i][1]) * dz) / L2)), qx = p[i][0] + dx * u, qz = p[i][1] + dz * u, d = hyp(qx - x, qz - z); if (d < b.d) b = { d, x: qx, z: qz, i, u, yaw: Math.atan2(dz, dx) }; } return b; };
/** Where two lines cross. */
const cross = (p, q) => { const o = []; for (let i = 0; i + 1 < p.length; i++) for (let j = 0; j + 1 < q.length; j++) { const [ax, az] = p[i], [bx, bz] = p[i + 1], [cx, cz] = q[j], [dx, dz] = q[j + 1], D = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx); if (Math.abs(D) < 1e-9) continue; const u = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / D, v = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / D; if (u >= 0 && u <= 1 && v >= 0 && v <= 1) o.push({ x: ax + (bx - ax) * u, z: az + (bz - az) * u, a: Math.atan2(bz - az, bx - ax), b: Math.atan2(dz - cz, dx - cx) }); } return o; };
/** The smallest box round an outline: centre, direction of its long side, length, width, and how much of it is filled. */
const boxOf = (p) => { let best = null; for (let i = 0; i + 1 < p.length; i++) { const a = Math.atan2(p[i + 1][1] - p[i][1], p[i + 1][0] - p[i][0]), c = Math.cos(a), s = Math.sin(a); let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity; for (const [x, z] of p) { const u = x * c + z * s, v = z * c - x * s; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); } const A = (u1 - u0) * (v1 - v0); if (!best || A < best.A) { const u = (u0 + u1) / 2, v = (v0 + v1) / 2; best = { A, x: u * c - v * s, z: u * s + v * c, a, len: u1 - u0, wid: v1 - v0 }; } } if (best.wid > best.len) { [best.len, best.wid] = [best.wid, best.len]; best.a += Math.PI / 2; } best.fill = areaOf(p) / (best.A || 1); return best; };
// outlines grown, joined and cut (cm)
const U = 100, path2 = (p) => p.map(([x, z]) => ({ X: Math.round(x * U), Y: Math.round(z * U) })), back = (g) => g.map((q) => [q.X / U, q.Y / U]);
const grow = (list, d, open = false) => { const o = new C.ClipperOffset(2, 25), r = []; for (const g of list) o.AddPath(g, C.JoinType.jtRound, open ? C.EndType.etOpenRound : C.EndType.etClosedPolygon); o.Execute(r, d * U); return r; };
const clip = (type, a, b) => { const c = new C.Clipper(), r = []; c.AddPaths(a, C.PolyType.ptSubject, true); c.AddPaths(b, C.PolyType.ptClip, true); c.Execute(type, r, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero); return r; };
const union = (a) => clip(C.ClipType.ctUnion, a, []), wound = (p) => { const g = path2(p); if (!C.Clipper.Orientation(g)) g.reverse(); return g; };
/** Points left out of a closed outline (given without its last point again). */
const thinRing = (g, tol) => { let k = 1, d = 0; g.forEach((q, i) => { const e = hyp(q[0] - g[0][0], q[1] - g[0][1]); if (e > d) { d = e; k = i; } }); return [...thin(g.slice(0, k + 1), tol).slice(0, -1), ...thin([...g.slice(k), g[0]], tol).slice(0, -1)]; };
/** A taxiway's line as it's painted: a curve through the mapped points (straights stay straight, square corners stay). */
const curve = (p) => {
  const n = p.length; if (n < 3) return p;
  const d = p.slice(1).map((q, i) => { const l = hyp(q[0] - p[i][0], q[1] - p[i][1]) || 1; return [(q[0] - p[i][0]) / l, (q[1] - p[i][1]) / l, l]; });
  const turn = (i) => Math.acos(Math.max(-1, Math.min(1, d[i - 1][0] * d[i][0] + d[i - 1][1] * d[i][1])));
  // (the way it heads at each point: more like the longer of its two sides)
  const T = p.map((_, i) => { if (!i || i === n - 1 || turn(i) > 0.9) return null; const a = d[i - 1], b = d[i], x = a[0] * a[2] + b[0] * b[2], z = a[1] * a[2] + b[1] * b[2], l = hyp(x, z) || 1; return [x / l, z / l]; });
  // (an end goes on turning as its curve does)
  const mirror = (c, t) => { const k = 2 * (c[0] * t[0] + c[1] * t[1]); return [k * c[0] - t[0], k * c[1] - t[1]]; };
  const o = [p[0]];
  for (let i = 0; i < n - 1; i++) {
    const c = d[i], L = c[2], a = T[i] ?? (T[i + 1] && !i && L < 60 ? mirror(c, T[i + 1]) : c), b = T[i + 1] ?? (T[i] && i === n - 2 && L < 60 ? mirror(c, T[i]) : c), bend = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1])), k = bend < 0.02 ? 1 : Math.min(16, Math.max(2, Math.ceil(L / 5)));
    for (let q = 1; q < k; q++) { const u = q / k, u2 = u * u, u3 = u2 * u, h = [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, -2 * u3 + 3 * u2, u3 - u2]; o.push([0, 1].map((m) => h[0] * p[i][m] + h[1] * L * a[m] + h[2] * p[i + 1][m] + h[3] * L * b[m])); }
    o.push(p[i + 1]);
  }
  return o;
};
const pick = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return (h % 1000) / 1000; };
const rnd = (a) => Math.round(a * 1e4) / 1e4;

const military = [...ways.values()].filter((w) => w.tags.landuse === 'military' || w.tags.military).map((w) => w.nds.map(xz).filter(Boolean).flat());
const roads = [...ways.values()].filter((w) => w.tags.highway && !w.tags.tunnel && !(w.tags.bridge && w.tags.bridge !== 'no')).map((w) => ({ id: w.id, t: w.tags, nds: w.nds, p: w.nds.map(xz).filter(Boolean) })).filter((w) => w.p.length > 1);
const guns = [...nodes.values()].filter((n) => /gate|toll_booth/.test(n.tags.barrier ?? '')).map((n) => ({ id: n.id, t: n.tags, at: xz(n.id) })).filter((n) => n.at);

const file = { v: 1, airports: [] }, gone = [], report = [];
for (const A of AIRPORTS) {
  const o = all.find((w) => w.k === 'aerodrome' && w.closed && A.osm.test(w.t.name ?? ''));
  if (!o) { console.log(`${id}: ${A.name} isn't in the map data`); continue; }
  const mapped = o.p.slice(0, -1); let ringP = mapped, ring = ringP.flat(); const mid = mean(ringP), reach = Math.max(...ringP.map((q) => hyp(q[0] - mid[0], q[1] - mid[1])));
  let edge = [...ringP, ringP[0]]; const parts = [], ids = new Set();
  const add = (p) => { let k = p.id; for (let n = 2; ids.has(k); n++) k = `${p.id}-${n}`; ids.add(k); parts.push({ ...p, id: k }); return parts[parts.length - 1]; };
  const mine = all.filter((w) => w !== o && hyp(w.p[0][0] - mid[0], w.p[0][1] - mid[1]) < reach + 500 && (inRing(...w.p[w.p.length >> 1], ring) || near(edge, ...mean(w.p)).d < 350));
  const of = (k) => mine.filter((w) => w.k === k), base = around(mid[0], mid[1], reach + 500);
  const bld = base.flatMap((p) => p.rings.map((r, q) => ({ p, q, g: r[0], h: p.A.bldHeight[q], osm: String(p.head.bldIds[q]) }))).filter((b) => hyp(b.g[0] - mid[0], b.g[1] - mid[1]) < reach + 560);

  // ---------------- runways: one straight strip each, over its pieces ----------------
  const named = [...new Set(of('runway').map((w) => w.t.ref).filter(Boolean))], used = new Set(), RW = [];
  for (const ref of named) {
    const main = of('runway').filter((w) => w.t.ref === ref).sort((a, b) => long(b.p) - long(a.p))[0], a0 = main.p[0], b0 = main.p[main.p.length - 1], L = hyp(b0[0] - a0[0], b0[1] - a0[1]), tx = (b0[0] - a0[0]) / L, tz = (b0[1] - a0[1]) / L;
    const on = of('runway').filter((w) => w.t.ref === ref || w.p.every((q) => Math.abs((q[0] - a0[0]) * tz - (q[1] - a0[1]) * tx) < 12 && (q[0] - a0[0]) * tx + (q[1] - a0[1]) * tz > -600 && (q[0] - a0[0]) * tx + (q[1] - a0[1]) * tz < L + 600));
    on.forEach((w) => used.add(w));
    const s = (list) => { const u = list.flatMap((w) => w.p.map((q) => (q[0] - a0[0]) * tx + (q[1] - a0[1]) * tz)); return [Math.min(...u), Math.max(...u)]; };
    const [u0, u1] = s(on), live = on.filter((w) => w.t.runway !== 'displaced_threshold' && w.t.ref === ref), [d0, d1] = s(live.length ? live : on);
    // (the end whose number is the direction it's flown from there)
    const nums = ref.split('/'), hd = ((Math.atan2(tx, -tz) * 180) / Math.PI + 360) % 360, off = (n) => Math.abs(((hd - parseInt(n, 10) * 10 + 540) % 360) - 180), ends = off(nums[0]) <= off(nums[1]) ? nums : [nums[1], nums[0]];
    const at = (u) => [a0[0] + tx * u, a0[1] + tz * u], w = +(on.find((q) => q.t.width)?.t.width ?? (A.light ? 23 : 45));
    RW.push(add({ id: `runway-${ref.replace('/', '-')}`, k: 'runway', name: `Runway ${ref}`, p: flat([at(u0), at(u1)]), w, ends, th: [r2(d0 - u0), r2(u1 - d1)], len: Math.round(u1 - u0), surf: main.t.surface ?? '', ...(+main.t.length ? { pub: +main.t.length } : {}) }));
  }
  const rwLine = (r) => pairs(r.p), onRunway = (x, z, m = 0) => RW.some((r) => near(rwLine(r), x, z).d < r.w / 2 + m);

  // ---------------- taxiways, aprons ----------------
  const TX = [];
  for (const w of mine.filter((q) => /^taxi(way|lane)$/.test(q.k) && !q.t.tunnel)) {
    const ref = (w.t.ref ?? (/^[A-Z]{1,2}\d{0,2}$/.test(w.t.name ?? '') ? w.t.name : '')).trim();
    TX.push(add({ id: `taxiway-${ref || w.id}`, k: 'taxiway', name: ref ? `Taxiway ${ref}` : 'Taxiway', ref, p: flat(thin(curve(thin(w.p, 0.15)), 0.04)), w: Math.min(40, +(w.t.width ?? 0) || (w.k === 'taxilane' ? A.taxi * 0.8 : A.taxi)) }));
  }
  const txLines = TX.map((t) => ({ t, p: pairs(t.p) })), taxiAt = (x, z) => txLines.reduce((b, q) => { if (hyp(q.p[0][0] - x, q.p[0][1] - z) > 2500) return b; const n = near(q.p, x, z); return n.d < b.d ? { ...n, t: q.t } : b; }, { d: Infinity });
  for (const w of of('apron').concat(of('helipad').filter((q) => q.closed && !A.military && areaOf(q.p) > 1200)).filter((q) => q.closed)) add({ id: `apron-${w.id}`, k: 'apron', name: 'Apron', r: flat(thinRing(w.p.slice(0, -1), 0.2)), area: Math.round(areaOf(w.p)) });
  for (const w of of('helipad')) if (w.closed && !A.military && areaOf(w.p) <= 1200) { const c = mean(w.p.slice(0, -1)); if (!onRunway(...c)) add({ id: `helipad-${w.id}`, k: 'helipad', name: 'Helipad', x: r2(c[0]), z: r2(c[1]), s: r2(Math.max(4, Math.min(16, Math.sqrt(areaOf(w.p) / Math.PI)))) }); }

  // ---------------- buildings: terminals keep theirs, hangars and towers are drawn from parts ----------------
  const drop = (b, why) => { b.p.drop.add(b.q); b.out = true; gone.push({ id: b.osm, name: b.p.head.bldNames[b.q] || '', why }); };
  const TM = of('terminal').filter((w) => w.closed && areaOf(w.p) > 250 && (!A.military || w.t.name)).map((w) => { const g = w.p.slice(0, -1), b = bld.find((q) => q.osm === w.id), n = +(w.t['building:levels'] ?? 0); if (b) drop(b, 'terminal'); return add({ id: `terminal-${w.id}`, k: 'terminal', name: w.t.name || 'Airport building', r: flat(thinRing(g, 0.15)), h: r2(+(w.t.height ?? 0) || (n ? n * 6.5 : areaOf(g) > 12000 ? 14 : 9)), area: Math.round(areaOf(g)) }); });
  // (Terminal 2 has its own drawings: its body without the open front of the roof, the raised drop-off before it, the car park)
  const big = A.id === 'BOM' ? TM.find((t) => t.id === `terminal-${T2.osm}`) : null; let front = [], ways2 = null;
  if (big) {
    const q2 = (p) => p.map(([x, z]) => [r2(x), r2(z)]), one = (l) => l.map(back).sort((a, b) => areaOf(b) - areaOf(a))[0], half = [wound([[-900, -2300], [-300, -2300], [-300, T2.front + 1.6], [-900, T2.front + 1.6]])], roof = wound(T2.roof);
    const open = clip(C.ClipType.ctIntersection, grow([roof], 1.5), half), body = clip(C.ClipType.ctDifference, [wound(pairs(big.r))], open).filter((g) => Math.abs(C.Clipper.Area(g)) > 60 * U * U);
    const hall = one(clip(C.ClipType.ctDifference, grow([roof], -8), [wound([[-900, -2300], [-300, -2300], [-300, T2.front], [-900, T2.front]])]));
    Object.assign(big, { h: T2.top, big: { levels: T2.levels, up: T2.up, pier: T2.pier, top: T2.top, under: T2.under, peak: T2.peak, front: T2.front, x: T2.x, roof: flat(q2(T2.roof)), body: body.map((g) => flat(q2(thinRing(back(g), 0.05)))), hall: flat(q2(thinRing(hall, 0.05))), cols: flat(q2(T2.cols)), louvre: flat(q2(T2.louvre)), axes: T2.axes.map(flat) } });
    ways2 = approaches(base); const deck = oneDeck(ways2, [wound(T2.garden), wound(T2.park)]), park = add({ id: 'parking-T2', k: 'parking', name: 'Terminal 2 car park', r: flat(q2(T2.park)), h: T2.up, area: Math.round(areaOf(T2.park)) });
    const outer = deck.rings.map(pairs).sort((a, b) => areaOf(b) - areaOf(a))[0];
    // (its lines: along the middle of each road; its piers: every 28 m along them, clear of what's on the ground)
    const mids = [...ways2.lines.filter((l) => l.loop).map((l) => l.p), ...ways2.mids], under = base.flatMap((p) => p.head.objs).filter((o) => o.kind === 'section' && !o.path.some((q) => q.lift > 0.3) && !T2.gone.includes(+o.wayIds?.[0])).map((o) => ({ p: o.path.map((q) => [q.x, q.z]), w: o.parts.reduce((a, q) => a + q.width, 0) })), feet = [];
    for (const m of mids) { let left = 12; for (let i = 0; i + 1 < m.length; i++) { const L = hyp(m[i + 1][0] - m[i][0], m[i + 1][1] - m[i][1]); let u = left; for (; u < L; ) { const x = m[i][0] + ((m[i + 1][0] - m[i][0]) * u) / L, z = m[i][1] + ((m[i + 1][1] - m[i][1]) * u) / L, bad = under.some((w) => near(w.p, x, z).d < w.w / 2 + 2.2) || inRing(x, z, T2.park.flat()) || inRing(x, z, T2.hall.flat()) || feet.some((f) => hyp(f[0] - x, f[1] - z) < 13); if (!bad) feet.push([x, z]); u += bad ? 4 : 28; } left = u - L; } }
    const fore = add({ id: 'forecourt-T2', k: 'forecourt', name: 'Terminal 2 departures', r: flat(q2(outer)), area: 0, h: T2.up, deck: { x: T2.x, front: T2.front, row: T2.z, flat: T2.flat, tiles: deck.tiles, rings: deck.rings, lines: mids.map((m) => flat(q2(thin(m, 0.05)))), feet: flat(q2(feet)), gaps: T2.ends.flatMap((e) => { const k = ways2.cuts.filter((c) => c.z === e.cut).sort((a, b) => a.x - b.x); return k.slice(1).map((c, i) => [r2(k[i].x + k[i].w / 2), r2(c.x - c.w / 2), e.cut]).filter((g) => g[1] - g[0] > 0.4); }), garden: flat(q2(T2.garden)), hall: flat(q2(T2.hall)), cores: T2.cores.map((g) => flat(q2(g))) } });
    fore.area = Math.round(deck.tiles.reduce((a, g) => a + areaOf(pairs(g)), 0)); front = [fore, park];
  }
  if (!A.military) for (const w of of('hangar').filter((q) => q.closed && areaOf(q.p) > 120)) {
    const g = w.p.slice(0, -1), B = boxOf(w.p), src = bld.find((q) => q.osm === w.id), tx = taxiAt(B.x, B.z);
    // the doors: on the side facing the apron or taxiway
    const c = Math.cos(B.a), s = Math.sin(B.a), to = of('apron').filter((q) => q.closed).map((q) => near(q.p, B.x, B.z)).concat(tx.d < Infinity ? [tx] : []).sort((a, b) => a.d - b.d)[0];
    const du = to ? (to.x - B.x) * c + (to.z - B.z) * s : 1, dv = to ? (to.z - B.z) * c - (to.x - B.x) * s : 0, side = Math.abs(du) / B.len > Math.abs(dv) / B.wid ? (du > 0 ? 0 : 2) : dv > 0 ? 1 : 3;
    const wide = side % 2 ? B.len : B.wid;
    add({ id: `hangar-${w.id}`, k: 'hangar', name: w.t.name || 'Hangar', r: flat(thinRing(g, 0.2)), x: r2(B.x), z: r2(B.z), rot: rnd(B.a), len: r2(B.len), wid: r2(B.wid), h: r2(+(w.t.height ?? 0) || Math.max(6, Math.min(24, 5 + Math.min(B.wid, B.len) * 0.28))), side, box: B.fill > 0.86 ? 1 : 0, door: r2(wide), area: Math.round(areaOf(g)) });
    if (src) drop(src, 'hangar');
  }
  for (const w of of('tower').filter((q) => q.closed)) {
    const c = mean(w.p.slice(0, -1)), src = bld.find((q) => q.osm === w.id), sky = w.id === '59395139';
    add({ id: `tower-${w.id}`, k: 'tower', name: w.t.name === 'Juhu ATC' ? 'Juhu control tower' : 'Air traffic control tower', x: r2(c[0]), z: r2(c[1]), s: r2(Math.max(3, Math.min(8, Math.sqrt(areaOf(w.p) / Math.PI)))), h: A.light ? 22 : sky ? 34 : 30 });
    if (src) drop(src, 'control tower');
  }
  // (cargo buildings are the airport's own; kept beside the raw data, since the plain ones go from the pieces)
  const cargoF = path.join(dir, `${id}-${A.id}-cargo.json`), cargo = fs.existsSync(cargoF) ? JSON.parse(fs.readFileSync(cargoF, 'utf8')) : [];
  if (!A.military) for (const b of bld) if (!b.out && /cargo/i.test(b.p.head.bldNames[b.q]) && near(edge, ...mean(pairs(b.g))).d < 350 && !cargo.some((c) => c.id === b.osm)) cargo.push({ id: b.osm, name: b.p.head.bldNames[b.q], g: flat(pairs(b.g)), h: r2(b.h) });
  if (cargo.length && !dry) fs.writeFileSync(cargoF, JSON.stringify(cargo));
  for (const c of cargo) {
    const g = pairs(c.g), B = boxOf([...g, g[0]]), t = taxiAt(B.x, B.z), cs = Math.cos(B.a), sn = Math.sin(B.a), du = t.d < Infinity ? (t.x - B.x) * cs + (t.z - B.z) * sn : 1, dv = t.d < Infinity ? (t.z - B.z) * cs - (t.x - B.x) * sn : 0, side = Math.abs(du) / B.len > Math.abs(dv) / B.wid ? (du > 0 ? 0 : 2) : dv > 0 ? 1 : 3, src = bld.find((q) => q.osm === c.id && !q.out);
    if (!parts.some((p) => p.id === `hangar-${c.id}`)) add({ id: `cargo-${c.id}`, k: 'hangar', name: c.name, r: flat(thinRing(g, 0.2)), x: r2(B.x), z: r2(B.z), rot: rnd(B.a), len: r2(B.len), wid: r2(B.wid), h: Math.max(9, c.h), side, box: B.fill > 0.86 ? 1 : 0, door: r2(side % 2 ? B.len : B.wid), area: Math.round(areaOf(g)) });
    if (src) drop(src, 'cargo');
  }
  // (only what's drawn here is in the way: the map's own buildings inside the boundary go)
  const solid = [].concat(parts.filter((p) => p.k === 'hangar' || p.k === 'terminal').map((p) => p.r), front.map((p) => p.r));
  const hits = (x, z, r) => solid.some((g) => hyp(g[0] - x, g[1] - z) < 700 && (inRing(x, z, g) || near([...pairs(g), [g[0], g[1]]], x, z).d < r));

  // ---------------- stands and jet bridges ----------------
  const placed = [], arms = [];
  /** Room for an aircraft with its nose tip here, heading (hx, hz), or null (none is drawn). */
  const park = (x, z, hx, hz, S, mine = null) => {
    const cx = x - hx * S.L / 2, cz = z - hz * S.L / 2;
    if (placed.some((q) => hyp(q.x - cx, q.z - cz) < (q.S.W + S.W) / 2 + 3)) return null;
    for (const [u, v] of [[0.44, 0], [0.2, 0], [0, 0.45], [0, -0.45], [-0.45, 0], [-0.42, 0.18], [-0.42, -0.18]]) if (hits(cx + hx * S.L * u - hz * S.W * v, cz + hz * S.L * u + hx * S.W * v, 1.5)) return null;
    if (RW.some((r) => near(rwLine(r), cx, cz).d < 90)) return null;
    // (clear of the other jet bridges; its own only touches its door)
    for (const b of arms) for (const [u, v, m] of [[0.42, 0, 3.5], [0.25, 0, 4], [0, 0, 4], [-0.25, 0, 4], [-0.45, 0, 3], [0, 0.22, 3], [-0.06, 0.42, 3], [0, -0.22, 3], [-0.06, -0.42, 3]]) if (!(b.id === mine && u > 0.3) && near(b.p, cx + hx * S.L * u - hz * S.W * v, cz + hz * S.L * u + hx * S.W * v).d < m) return null;
    placed.push({ x: cx, z: cz, S }); return { x: r2(cx), z: r2(cz), rot: rnd(Math.atan2(hz, hx)), wide: S === WIDE ? 1 : 0 };
  };
  const stand = (key, ref, x, z, hx, hz, mine = null) => { const S = pick(key) < 0.25 && !A.light && !A.military ? [WIDE, NARROW] : [NARROW]; for (const q of S) { const at = park(x, z, hx, hz, q, mine); if (at) { add({ id: `stand-${ref || key}`, k: 'stand', name: ref ? `Aircraft stand ${ref}` : 'Aircraft stand', ref, ...at }); return true; } } return false; };
  const later = [];
  for (const w of of('jet_bridge')) {
    if (long(w.p) < 6 || long(w.p) > 120) continue;
    let p = w.p; const T = TM.map((t) => [...pairs(t.r), [t.r[0], t.r[1]]]), d = (q) => Math.min(...T.map((t) => near(t, ...q).d));
    if (d(p[0]) > d(p[p.length - 1])) p = [...p].reverse();
    if (d(p[0]) > 60) continue;
    const arm = { id: w.id, p: [...p], ref: w.t.ref, part: add({ id: `bridge-${w.t.ref ?? w.id}`, k: 'bridge', name: w.t.ref ? `Jet bridge ${w.t.ref}` : 'Jet bridge', p: flat(thin(p, 0.3)) }) };
    arms.push(arm);
    // the aircraft at its end faces the building, its left front door at the bridge
    const e = p[p.length - 1], n = T.map((t) => near(t, ...e)).sort((a, b) => a.d - b.d)[0];
    let hx = Math.cos(n.yaw + Math.PI / 2), hz = Math.sin(n.yaw + Math.PI / 2); if (hx * (n.x - e[0]) + hz * (n.z - e[1]) < 0) { hx = -hx; hz = -hz; }
    later.push(() => arm.used || stand(w.id, w.t.ref, e[0] - hz * 2.4 + hx * 5.5, e[1] + hx * 2.4 + hz * 5.5, hx, hz, w.id));
  }
  // the lines that lead into stands: paint on the apron, not taxiways. A stand is at the end of each, and the jet
  // bridge there reaches its door
  for (const { t, p } of txLines) {
    if (t.ref || long(p) > 190 || long(p) < 25) continue;
    const dead = [p[0], p[p.length - 1]].map((q) => !txLines.some((o) => o.t !== t && hyp(o.p[0][0] - q[0], o.p[0][1] - q[1]) < 2500 && near(o.p, ...q).d < 3));
    if (dead[0] === dead[1]) continue;
    const q = dead[0] ? [...p].reverse() : p, tip = q[q.length - 1], was = q[q.length - 2];
    // (at the big airports, those with no jet bridge too: stands out on the apron)
    if (!arms.some((b) => near(b.p, ...tip).d < 45) && (A.light || A.military || onRunway(...tip, 90))) continue;
    t.lead = 1;
    const l = hyp(tip[0] - was[0], tip[1] - was[1]) || 1, hx = (tip[0] - was[0]) / l, hz = (tip[1] - was[1]) / l, side = (S) => [tip[0] - hx * 5.5 + hz * (S.r + 1.6), tip[1] - hz * 5.5 - hx * (S.r + 1.6)];
    const arm = arms.filter((b) => !b.used).map((b) => ({ b, d: hyp(b.p[b.p.length - 1][0] - side(NARROW)[0], b.p[b.p.length - 1][1] - side(NARROW)[1]) })).filter((o) => o.d < 24).sort((a, b) => a.d - b.d)[0]?.b;
    if (!stand(t.id, arm?.ref, tip[0], tip[1], hx, hz, arm?.id)) continue;
    if (arm) { const S = parts[parts.length - 1].wide ? WIDE : NARROW; arm.used = true; arm.p[arm.p.length - 1] = side(S); arm.part.p = flat(thin(arm.p, 0.3)); }
  }
  for (const f of later) f();
  for (const w of of('parking_position')) {
    // (the end further from a taxiway is where the nose stops)
    if (long(w.p) < 12) continue;
    const a = w.p[0], b = w.p[w.p.length - 1], q = w.p[1], r = w.p[w.p.length - 2], fwd = taxiAt(...b).d >= taxiAt(...a).d, tip = fwd ? b : a, was = fwd ? r : q, l = hyp(tip[0] - was[0], tip[1] - was[1]) || 1;
    stand(w.id, w.t.ref, tip[0], tip[1], (tip[0] - was[0]) / l, (tip[1] - was[1]) / l);
  }

  // ---------------- paving and grounds the map leaves out ----------------
  // (the paving of runways and taxiways, first: aprons go round it)
  const strips = RW.map((r) => { const [a, b] = rwLine(r), nx = -(b[1] - a[1]) / r.len * (r.w / 2 + 7.5), nz = (b[0] - a[0]) / r.len * (r.w / 2 + 7.5); return wound([[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]); });
  const bands = [...new Set(TX.map((t) => t.w))].flatMap((w) => { const l = txLines.filter((q) => q.t.w === w && !q.t.lead).map((q) => path2(q.p)); return l.length ? grow(l, w / 2, true) : []; });
  const round = (g, k) => grow(grow(g, k), -k), core = round(union([...bands, ...strips]), A.curve ?? (A.light ? 8 : 20)), pave = [];
  // (stands with no apron under them get one: round the aircraft and jet bridges, up to the terminal's walls)
  const walls = TM.map((t) => wound(pairs(t.r))), had = parts.filter((p) => p.k === 'apron').map((p) => wound(pairs(p.r)));
  const spots = [...placed.map((q) => [[q.x, q.z], [q.x + 0.1, q.z]]), ...arms.map((b) => b.p), ...txLines.filter((q) => q.t.lead).map((q) => q.p)].map(path2);
  if (spots.length) {
    const close = grow(grow(union(grow(spots, 38, true)), 60), -66), rest = clip(C.ClipType.ctDifference, close, [...walls, ...core, ...union(grow(had, 0.5))]).map(back).filter((g) => areaOf(g) > 4000 && C.Clipper.Orientation(path2(g)));
    for (const g of rest) add({ id: 'apron-stands', k: 'apron', name: 'Apron', r: flat(thinRing(g, 0.3)), area: Math.round(areaOf(g)) });
  }
  // (taxiways meet each other and the runway in curves, not corners, with a paved shoulder at the big airports. Cut into
  // squares, so no piece has a hole in it and a small part of the map can be asked for)
  const tile = (g, x0, z0, s, kind) => { const c = clip(C.ClipType.ctIntersection, g, [wound([[x0, z0], [x0 + s, z0], [x0 + s, z0 + s], [x0, z0 + s]])]); if (!c.length) return; if (s > 12 && c.some((q) => !C.Clipper.Orientation(q))) { for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) tile(c, x0 + (i * s) / 2, z0 + (j * s) / 2, s / 2, kind); return; } for (const q of c.map(back)) if (areaOf(q) > 0.5) pave.push({ s: kind, r: flat(q) }); };
  const tiles = (g, kind) => { let b = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of g) for (const v of q) b = [Math.min(b[0], v.X / U), Math.min(b[1], v.Y / U), Math.max(b[2], v.X / U), Math.max(b[3], v.Y / U)]; for (let x = Math.floor(b[0] / 160) * 160; x < b[2]; x += 160) for (let z = Math.floor(b[1] / 160) * 160; z < b[3]; z += 160) tile(g, x, z, 160, kind); };
  const slim = (g) => C.Clipper.CleanPolygons(g, 6).filter((q) => q.length > 2);
  // (round the terminal everything is paved: a gap closed in by the stands' apron and the taxiways is apron, not grass)
  const aprons = () => union(parts.filter((p) => p.k === 'apron').map((p) => wound(pairs(p.r)))), standsAt = parts.filter((p) => p.id === 'apron-stands').map((p) => [...pairs(p.r), [p.r[0], p.r[1]]]);
  if (standsAt.length) for (const h of union([...core, ...grow(aprons(), 0.8), ...grow(walls, 0.8)]).filter((q) => !C.Clipper.Orientation(q)).map(back)) {
    const a = areaOf(h); if (a < 4 || a > 60000) continue;
    let on = 0, all3 = 0; h.forEach((q, i) => { const r = h[(i + 1) % h.length], l = hyp(r[0] - q[0], r[1] - q[1]), m = [(q[0] + r[0]) / 2, (q[1] + r[1]) / 2]; all3 += l; if (standsAt.some((s) => near(s, ...m).d < 2)) on += l; });
    if (on / all3 > 0.25 || (a < 2500 && on)) add({ id: 'apron-gap', k: 'apron', name: 'Apron', r: flat(thinRing(back(grow([wound(h)], 1.2)[0] ?? wound(h)), 0.2)), area: Math.round(a) });
  }
  // (Terminal 2's inner bays, between its piers and the stands, are paved right up to its walls)
  if (big) { const T = [wound(pairs(big.r))]; for (const g of clip(C.ClipType.ctDifference, clip(C.ClipType.ctIntersection, grow(grow(union([...aprons(), ...core, ...T]), 45), -45), clip(C.ClipType.ctIntersection, grow(T, 75), [wound([[-1100, T2.front], [-200, T2.front], [-200, -1300], [-1100, -1300]])])), [...T, ...core, ...aprons()])) if (C.Clipper.Area(g) > 30 * U * U) add({ id: 'apron-bay', k: 'apron', name: 'Apron', r: flat(thinRing(back(grow([g], 1)[0]), 0.2)), area: Math.round(Math.abs(C.Clipper.Area(g)) / U / U) }); }
  // concrete, but asphalt from the holding positions to the runway, and on the shoulders (not where they'd be on an apron)
  const strip2 = RW.map((r) => { const [a, b] = rwLine(r), d = A.asphalt ?? A.hold - 12, tx = (b[0] - a[0]) / r.len, tz = (b[1] - a[1]) / r.len; return wound([[a[0] - tx * 40 - tz * d, a[1] - tz * 40 + tx * d], [b[0] + tx * 40 - tz * d, b[1] + tz * 40 + tx * d], [b[0] + tx * 40 + tz * d, b[1] + tz * 40 - tx * d], [a[0] - tx * 40 + tz * d, a[1] - tz * 40 - tx * d]]); });
  tiles(slim(clip(C.ClipType.ctDifference, core, strip2)), 0); tiles(slim(clip(C.ClipType.ctIntersection, core, union(strip2))), 2);
  const ticks = [];
  if (A.shoulder) {
    const off = union([...aprons(), ...walls]); tiles(slim(grow(grow(clip(C.ClipType.ctDifference, grow(core, A.shoulder), [...off, ...core]), -2.5), 2.6).filter((q) => Math.abs(C.Clipper.Area(q)) > 300 * U * U || !C.Clipper.Orientation(q))), 1);
    // (short yellow lines across the shoulders, every 15 m: not for aircraft)
    const offs = off.map(back), inside2 = (x, z) => offs.reduce((n, g) => (inRing(x, z, flat(g)) ? n + 1 : n), 0) % 2 === 1;
    for (const g of core.map(back)) { let left = 8; for (let i = 0; i < g.length; i++) { const a = g[i], b = g[(i + 1) % g.length], l = hyp(b[0] - a[0], b[1] - a[1]); let s = left; for (; s < l; s += 15) { const x = a[0] + ((b[0] - a[0]) * s) / l, z = a[1] + ((b[1] - a[1]) * s) / l, nx = (b[1] - a[1]) / l, nz = -(b[0] - a[0]) / l; if (!onRunway(x, z, 12) && !inside2(x + nx * 9, z + nz * 9)) ticks.push(r2(x + nx * 0.8), r2(z + nz * 0.8), r2(x + nx * 8.8), r2(z + nz * 8.8)); } left = s - l; } }
  }

  // (the airport's outline in the map misses its terminals and some aprons: it takes in all its parts)
  if (!A.military) {
    const all2 = [wound(mapped), ...grow(txLines.map((q) => path2(q.p)), 32, true), ...grow(parts.filter((p) => p.k === 'apron').map((p) => wound(pairs(p.r))), 14), ...grow(parts.filter((p) => p.k === 'hangar').map((p) => wound(pairs(p.r))), 10), ...walls];
    const g = grow(grow(union(all2), 30), -30).map(back).sort((a, b) => areaOf(b) - areaOf(a))[0];
    // (somebody else's building at the edge, a hotel, stays outside)
    const other = bld.filter((b) => !b.out && b.p.head.bldNames[b.q] && !/cargo|airport|terminal|hangar|air india|csmia/i.test(b.p.head.bldNames[b.q]) && inRing(...mean(pairs(b.g)), flat(g)) && !inRing(...mean(pairs(b.g)), mapped.flat()));
    const g2 = other.length ? clip(C.ClipType.ctDifference, [wound(g)], grow(other.map((b) => wound(pairs(b.g))), 25)).map(back).sort((a, b) => areaOf(b) - areaOf(a))[0] : g;
    ringP = thinRing(g2, 0.8); ring = ringP.flat(); edge = [...ringP, ringP[0]];
  }
  // (Terminal 2's bridges leave it at its second level)
  if (big) for (const p of parts) if (p.k === 'bridge' && near([...pairs(big.r), [big.r[0], big.r[1]]], p.p[0], p.p[1]).d < 25) p.h = T2.levels[0];
  // ---------------- nothing of the plain map inside: its buildings, service roads, paths, trees and ground go ----------------
  const wiped = wipe(base, ring, [wound(ringP)], () => clip(C.ClipType.ctIntersection, [wound(ringP)], clip(C.ClipType.ctDifference, grow(core, A.light ? 90 : 130), grow([...aprons(), ...walls, ...parts.filter((p) => p.k === 'hangar').map((p) => wound(pairs(p.r)))], 22))));
  for (const b of bld) if (!b.out && inRing(...mean(pairs(b.g)), ring)) drop(b, 'inside the airport');
  if (big) {
    const land = grow(union([wound(T2.deck), ...[T2.garden, T2.park].map(wound)]), 1.5).map(back).sort((a, b) => areaOf(b) - areaOf(a))[0], g = land.flat();
    for (const b of bld) if (!b.out && (inRing(...mean(pairs(b.g)), g) || pairs(b.g).some((q) => inRing(...q, g)))) drop(b, 'at Terminal 2');
    for (const [k, v] of Object.entries(wipe(base, g, [wound(land)], () => []))) wiped[k] += v;
    const ends = new Set(), dead = new Set(), off = (o) => o.kind === 'section' && o.wayIds?.length && (ways2.dead.has(o.id) || o.wayIds.every((w) => T2.gone.includes(+w)));
    for (const p of base) for (const o of p.head.objs) if (off(o)) { dead.add(o.id); ends.add(o.a); ends.add(o.b); }
    for (const p of base) for (const o of p.head.objs) if (o.kind === 'section' && !dead.has(o.id)) { ends.delete(o.a); ends.delete(o.b); }
    if (dead.size) for (const p of base) { const k = p.head.objs.filter((o) => !dead.has(o.id) && !(o.kind === 'junction' && ends.has(o.id))); if (k.length < p.head.objs.length) { p.head.objs = k; p.touched = true; } }
    for (const d of dead) lost.sections.add(d); for (const d of ends) lost.junctions.add(d); wiped.roads += dead.size;
  }

  // ---------------- holding positions, vehicle crossings ----------------
  for (const r of RW) { const l = rwLine(r), L = r.len, tx = (l[1][0] - l[0][0]) / L, tz = (l[1][1] - l[0][1]) / L; for (const d of [-A.hold, A.hold]) { const line = [[l[0][0] - tx * 25 + tz * d, l[0][1] - tz * 25 - tx * d], [l[1][0] + tx * 25 + tz * d, l[1][1] + tz * 25 - tx * d]]; for (const { t, p } of txLines) if (!t.lead) for (const c of cross(p, line)) if (Math.abs(Math.sin(c.a - c.b)) > 0.5 && !onRunway(c.x, c.z, 15) && !parts.some((q) => q.k === 'hold' && hyp(q.x - c.x, q.z - c.z) < 25)) {
    // (pointing at its runway)
    const s = Math.sign((l[0][0] - c.x) * tz - (l[0][1] - c.z) * tx) || 1, towards = Math.atan2(-tx * s, tz * s), rot = Math.cos(c.a - towards) > 0 ? c.a : c.a + Math.PI;
    add({ id: `hold-${t.ref || 'x'}-${r.ends[0]}`, k: 'hold', name: `Holding position, ${r.name}`, x: r2(c.x), z: r2(c.z), rot: rnd(rot), w: t.w, rw: r.name, tx: t.ref });
  } } }
  const inside = roads.filter((w) => /^(service|track)/.test(w.t.highway) && w.t.access !== 'military' && w.p.some((q) => inRing(q[0], q[1], ring)));
  for (const w of inside) for (const { t, p } of txLines) if (!t.lead) for (const c of cross(p, w.p)) {
    const s = Math.abs(Math.sin(c.a - c.b));
    if (s < 0.55 || onRunway(c.x, c.z, 20) || parts.some((q) => q.k === 'crossing' && hyp(q.x - c.x, q.z - c.z) < 22) || parts.some((q) => q.k === 'hold' && hyp(q.x - c.x, q.z - c.z) < 16)) continue;
    add({ id: `crossing-${t.ref || 'x'}`, k: 'crossing', name: t.ref ? `Vehicle crossing, Taxiway ${t.ref}` : 'Vehicle crossing', x: r2(c.x), z: r2(c.z), rot: rnd(c.b), len: r2(t.w / s), w: w.t.lanes === '1' ? 5 : 8, tx: t.ref });
  }

  // the service roads the crossings belong to, and those round the stands: only over paving
  const paved = [...core.map(back).map(flat), ...parts.filter((p) => p.k === 'apron').map((p) => p.r)], on = (x, z) => core.length && (paved.slice(0, core.length).reduce((n, g) => (inRing(x, z, g) ? n + 1 : n), 0) % 2 === 1 || paved.slice(core.length).some((g) => inRing(x, z, g)));
  for (const w of inside) {
    const has = parts.some((q) => q.k === 'crossing' && near(w.p, q.x, q.z).d < 1), pts = [];
    for (let i = 0; i + 1 < w.p.length; i++) { const L = hyp(w.p[i + 1][0] - w.p[i][0], w.p[i + 1][1] - w.p[i][1]), k = Math.max(1, Math.ceil(L / 4)); for (let q = 0; q < k; q++) pts.push([w.p[i][0] + ((w.p[i + 1][0] - w.p[i][0]) * q) / k, w.p[i][1] + ((w.p[i + 1][1] - w.p[i][1]) * q) / k]); } pts.push(w.p[w.p.length - 1]);
    const ok = pts.map((q) => on(...q)); let last = -1; if (has) ok.forEach((o, i) => { if (!o) return; if (last >= 0 && (i - last) * 4 < 150) for (let q = last + 1; q < i; q++) ok[q] = true; last = i; });
    let run = []; const end = () => { if (long(run) > (has ? 12 : 40)) add({ id: `road-${w.id ?? 'x'}`, k: 'road', name: 'Service road', p: flat(thin(run, 0.2)), w: w.t.lanes === '1' ? 4 : 7 }); run = []; };
    pts.forEach((q, i) => { if (ok[i]) run.push(q); else if (run.length > 1) end(); else run = []; }); if (run.length > 1) end();
  }

  // ---------------- gates and the fence between them ----------------
  const gates = [], street = (x, z) => { let b = [260, '']; for (const w of roads) if (w.t.name && /[a-z]/i.test(w.t['name:en'] ?? w.t.name)) { const n = near(w.p, x, z); if (n.d < b[0]) b = [n.d, w.t['name:en'] ?? w.t.name]; } return b[1]; };
  const gate = (at, yaw, mapped, w) => { if (front.some((p) => near([...pairs(p.r), [p.r[0], p.r[1]]], at.x, at.z).d < 45 || inRing(at.x, at.z, p.r)) || gates.some((g) => hyp(g.x - at.x, g.z - at.z) < 45)) return; const n = street(at.x, at.z); gates.push({ x: at.x, z: at.z }); add({ id: `gate-${gates.length}`, k: 'gate', name: n ? `Airport gate, ${n}` : 'Airport gate', x: r2(at.x), z: r2(at.z), rot: rnd(yaw), w, mapped }); };
  const mil = (x, z) => A.military && military.some((g) => g.length > 6 && inRing(x, z, g) && !TM.some((t) => hyp(t.r[0] - x, t.r[1] - z) < 420));
  const openings = [];
  for (const n of guns) {
    const e = near(edge, ...n.at); if (e.d > 40) continue;
    if (n.t.access === 'military' || mil(...n.at)) { openings.push([e.x, e.z, 9]); continue; }
    const w = roads.find((q) => q.nds.includes(n.id)); if (!w) continue;
    const y = near(w.p, ...n.at).yaw; if (Math.abs(Math.sin(y - e.yaw)) < 0.4) continue;
    gate({ x: e.x, z: e.z }, y, 1, 8);
  }
  for (const w of roads) if (!/^(footway|path|steps|cycleway|corridor)/.test(w.t.highway)) for (const c of cross(edge, w.p)) { if (w.t.access === 'military' || A.military || Math.abs(Math.sin(c.a - c.b)) < 0.35) openings.push([c.x, c.z, 9]); else if (!/^(service)/.test(w.t.highway)) openings.push([c.x, c.z, 12]); else { gate(c, c.b, 0, 8); openings.push([c.x, c.z, 7]); } }
  for (const t of txLines) for (const c of cross(edge, t.p)) openings.push([c.x, c.z, t.t.w / 2 + 6]);
  const runs = []; let cur = [];
  for (let i = 0; i + 1 < edge.length; i++) { const L = hyp(edge[i + 1][0] - edge[i][0], edge[i + 1][1] - edge[i][1]), k = Math.max(1, Math.ceil(L / 2)); for (let q = 0; q < k; q++) { const x = edge[i][0] + ((edge[i + 1][0] - edge[i][0]) * q) / k, z = edge[i][1] + ((edge[i + 1][1] - edge[i][1]) * q) / k; const open = gates.some((g) => hyp(g.x - x, g.z - z) < 6.5) || openings.some((g) => hyp(g[0] - x, g[1] - z) < g[2]) || onRunway(x, z, 4) || solid.some((g) => hyp(g[0] - x, g[1] - z) < 700 && inRing(x, z, g)); if (open) { if (cur.length > 2) runs.push(cur); cur = []; } else cur.push([x, z]); } }
  if (cur.length > 2) runs.push(cur);
  const fence = add({ id: 'fence', k: 'fence', name: A.military ? 'Airport boundary' : 'Airside fence', runs: runs.map((r) => flat(thin(r, 0.25))), len: Math.round(runs.reduce((a, r) => a + long(r), 0)) });

  // ---------------- floodlight masts along the aprons, wind socks by the runways ----------------
  for (const a of parts.filter((q) => q.k === 'apron' && q.area > 9000)) {
    const g = [...pairs(a.r), [a.r[0], a.r[1]]]; let left = 60;
    for (let i = 0; i + 1 < g.length; i++) { const L = hyp(g[i + 1][0] - g[i][0], g[i + 1][1] - g[i][1]); let u = left; for (; u < L; u += 130) { const x = g[i][0] + ((g[i + 1][0] - g[i][0]) * u) / L, z = g[i][1] + ((g[i + 1][1] - g[i][1]) * u) / L; if (taxiAt(x, z).d > 30 && !onRunway(x, z, 80) && !hits(x, z, 3) && inRing(x, z, ring) && !placed.some((q) => hyp(q.x - x, q.z - z) < q.S.W / 2 + 6) && !parts.some((q) => q.k === 'mast' && hyp(q.x - x, q.z - z) < 90)) add({ id: 'mast', k: 'mast', name: 'Floodlight mast', x: r2(x), z: r2(z) }); } left = u - L; }
  }
  for (const r of RW) for (const e of [0, 1]) { const l = rwLine(r), L = r.len, tx = (l[1][0] - l[0][0]) / L, tz = (l[1][1] - l[0][1]) / L, u = e ? L - r.th[1] - 320 : r.th[0] + 320; let done = false; for (const d of [100, -100, 65, -65, 130, -130]) { const x = l[0][0] + tx * u + tz * d, z = l[0][1] + tz * u - tx * d; if (done || !inRing(x, z, ring) || taxiAt(x, z).d < 28 || onRunway(x, z, 30) || hits(x, z, 6)) continue; add({ id: `sock-${r.ends[e]}`, k: 'sock', name: `Wind sock, Runway ${r.ends[e]}`, x: r2(x), z: r2(z) }); done = true; } }

  // ---------------- the ground: level under it, easing into what's around ----------------
  const cell = R.cell, keepF = path.join(dir, `${id}-${A.id}-ground.json`), orig = fs.existsSync(keepF) ? JSON.parse(fs.readFileSync(keepF, 'utf8')) : {};
  const PAD = 160, x0 = Math.floor((Math.min(...ringP.map((q) => q[0])) - PAD) / cell) * cell, z0 = Math.floor((Math.min(...ringP.map((q) => q[1])) - PAD) / cell) * cell, nx = Math.ceil((Math.max(...ringP.map((q) => q[0])) + PAD - x0) / cell) + 1, nz = Math.ceil((Math.max(...ringP.map((q) => q[1])) + PAD - z0) / cell) + 1, cx = x0 + (nx * cell) / 2, cz = z0 + (nz * cell) / 2;
  const H = new Float64Array(nx * nz).fill(NaN), wet = new Uint8Array(nx * nz), at = [];
  for (const p of around(cx, cz, Math.max(nx, nz) * cell / 2 + 10)) {
    const n = P / cell + 1, T = p.A.terrain, W = p.A.waterMask, key = p.k;
    if (!p.head.level?.includes(A.id)) orig[key] = null;
    const keep = orig[key] ?? Array.from(T); orig[key] = keep;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = Math.round((p.head.i * P + i * cell - x0) / cell), b = Math.round((p.head.j * P + j * cell - z0) / cell); if (a < 0 || b < 0 || a >= nx || b >= nz) continue; const k = b * nx + a; H[k] = keep[j * n + i] * 0.02; if (W?.[j * n + i]) wet[k] = 1; at.push([p, j * n + i, k]); }
  }
  // (a wide average: the DEM's bumps are its buildings and noise; water is left out of it)
  let V = Float64Array.from(H, (v, k) => (Number.isNaN(v) || wet[k] ? 0 : v)), Wt = Float64Array.from(H, (v, k) => (Number.isNaN(v) || wet[k] ? 0 : 1));
  const blur = (a, r) => { for (const [n, m, si, sj] of [[nx, nz, 1, nx], [nz, nx, nx, 1]]) { const o2 = new Float64Array(a.length); for (let j = 0; j < m; j++) { let s = 0; const g = (i) => a[j * sj + Math.max(0, Math.min(n - 1, i)) * si]; for (let i = -r; i <= r; i++) s += g(i); for (let i = 0; i < n; i++) { o2[j * sj + i * si] = s / (2 * r + 1); s += g(i + r + 1) - g(i - r); } } a = o2; } return a; };
  for (let k = 0; k < 3; k++) { V = blur(V, 15); Wt = blur(Wt, 15); }
  const L = V.map((v, k) => (Wt[k] > 1e-6 ? v / Wt[k] : 0));
  const touched = new Set();
  for (const [p, k, g] of at) {
    const x = x0 + (g % nx) * cell, z = z0 + Math.floor(g / nx) * cell, inn = inRing(x, z, ring), d = inn ? 0 : near(edge, x, z).d;
    if (d > PAD - 10) continue;
    const u = Math.max(0, 1 - d / 140), w = u * u * (3 - 2 * u), v = wet[g] ? H[g] : H[g] + (L[g] - H[g]) * w;
    p.A.terrain[k] = Math.round(v / 0.02); touched.add(p);
  }
  for (const p of touched) { p.touched = true; p.head.level = [...new Set([...(p.head.level ?? []), A.id])]; }
  if (big) report.push(raise(base, front.concat(big), (x, z) => L[Math.round((z - z0) / cell) * nx + Math.round((x - x0) / cell)], ways2));
  // the level itself, coarse: what the parts stand on
  const S = 3, lx = Math.ceil((nx - 1) / S) + 1, lz = Math.ceil((nz - 1) / S) + 1, lev = [];
  for (let j = 0; j < lz; j++) for (let i = 0; i < lx; i++) lev.push(Math.round(L[Math.min(nz - 1, j * S) * nx + Math.min(nx - 1, i * S)] * 100));
  if (!dry) fs.writeFileSync(keepF, JSON.stringify(orig));

  file.airports.push({ pave, ...(ticks.length ? { ticks } : {}), id: A.id, name: A.name, full: A.full, ...(A.iata ? { iata: A.iata } : {}), icao: A.icao, alt: A.alt, ...(A.military ? { military: 1 } : {}), x: r2(mid[0]), z: r2(mid[1]), ring: flat(thinRing(ringP, 0.3)), area: Math.round(areaOf(ringP)), level: { x0, z0, cell: cell * S, nx: lx, nz: lz, h: lev }, parts });
  const n = {}; for (const p of parts) n[p.k] = (n[p.k] ?? 0) + 1;
  report.push(`${id}: ${A.name}: cleared ${Object.entries(wiped).map((e) => `${e[1]} ${e[0]}`).join(', ')}`);
  report.push(`${id}: ${A.name}: ${Object.entries(n).map((e) => `${e[1]} ${e[0]}`).join(', ')}; fence ${(fence.len / 1000).toFixed(1)} km; ground moved ≤ ${at.reduce((a, [, , k]) => (wet[k] || !inRing(x0 + (k % nx) * cell, z0 + Math.floor(k / nx) * cell, ring) ? a : Math.max(a, Math.abs(L[k] - H[k]))), 0).toFixed(1)} m`);
}
if (!dry) {
  fs.writeFileSync(path.join(out, 'airport.json.gz'), zlib.gzipSync(JSON.stringify(file), { level: 9 }));
  const rf = path.join(out, 'region.json'), M = JSON.parse(fs.readFileSync(rf)); for (const k of ['sections', 'junctions']) if (M.counts[k]) M.counts[k] -= lost[k].size; save(M); M.airports = file.airports.length > 0; fs.writeFileSync(rf, JSON.stringify(M));
}
for (const r of report) console.log(r);
console.log(`${id}: ${gone.length} plain buildings taken out${dry ? ' (dry run)' : ''}`);
const log = path.join(dir, `${id}.json`), was = !dry && fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')).gone : [];
fs.writeFileSync(dry ? log.replace('.json', '.dry.json') : log, JSON.stringify({ gone: [...was.filter((g) => !gone.some((q) => q.id === g.id)), ...gone] }, null, 1));
