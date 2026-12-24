// One-way roads and slip roads drawn too wide. The Development Plan measures a whole corridor; a slip road or one half of
// a divided road that the import didn't join got all of it, and lies over the road beside it. A slip road is never sized
// from the plan: it gets its mapped lanes, or as many as mapped ones of its kind mostly have. A one-way road lying over
// one that runs along it gets the same, and then as much less as it takes to lie beside it: footpaths first, then lane
// widths; an unmapped slip road may come down to one lane, any other keeps its lanes (one that still doesn't fit is in the
// wrong place, not too wide). One-way streets that stand alone keep their measured width. Nothing is ever widened; roads put
// right by hand are left alone.
//   npm run roads:widths -- <pune|mumbai> [--dry]
import fs from 'node:fs';
import path from 'node:path';
import { bez } from '../../src/net/model';
import type { Part, SectionObj } from '../../src/doc/types';
import { City, fixedIds, nearOf, signedOff, type Objs } from './fixes';

const city = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry'), C = new City(city), byHand = fixedIds(city);
const LANE: Record<string, number> = { motorway: 3.5, trunk: 3.5, primary: 3.5, secondary: 3.25, tertiary: 3.25 }, MIN_LANE = 2.8, /** a single lane on its own */ ONE = 3.5;
const SMALL = new Set(['service', 'track', 'living_street']);
/** it lies over the other road along this much of its length */
const OVER = 0.3;

// ---------------- what the map says ----------------
interface Way { link: boolean; one: boolean; lanes: number; cls: string }
const ways = new Map<number, Way>(), raw = path.join('data', 'raw', 'region', city);
if (!fs.existsSync(raw)) { console.log(`${city}: the OpenStreetMap download (${raw}) isn't here`); process.exit(1); }
for (const f of fs.readdirSync(raw)) if (/^c_.*\.osm$/.test(f)) for (const m of fs.readFileSync(path.join(raw, f), 'utf8').matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
  const tag = (k: string) => new RegExp(`k="${k}" v="([^"]*)"`).exec(m[2])?.[1], h = tag('highway'); if (!h) continue;
  const link = h.endsWith('_link'), o = tag('oneway');
  ways.set(+m[1], { link, one: ['yes', '1', 'true', '-1'].includes(o ?? '') || (link && o !== 'no'), lanes: parseInt(tag('lanes') ?? '', 10) || 0, cls: h.replace('_link', '') });
}
// lanes most one-way roads of a kind are mapped with (2 where hardly any are)
const typical = new Map<string, number>(), votes = new Map<string, Map<number, number>>(), kindOf = (cls: string, link: boolean) => cls + (link ? '_link' : '');
for (const w of ways.values()) if (w.one && w.lanes) { const k = kindOf(w.cls, w.link), v = votes.get(k) ?? votes.set(k, new Map()).get(k)!; v.set(w.lanes, (v.get(w.lanes) ?? 0) + 1); }
for (const [k, v] of votes) { const all = [...v].sort((a, b) => b[1] - a[1]); if (all.reduce((n, q) => n + q[1], 0) >= 10) typical.set(k, all[0][0]); }

// ---------------- the city's roads ----------------
const S = new Map<string, SectionObj>();
for (const k of C.keys) for (const o of C.piece(k).objs) if (o.kind === 'section') S.set(o.id, o);
interface At { id: string; x: number; z: number; dx: number; dz: number }
const pts = new Map<string, At[]>(), cells = new Map<string, At[]>(), CELL = 30;
for (const s of S.values()) {
  if (SMALL.has(s.cls)) continue;
  const out: At[] = [];
  for (let i = 1; i < s.path.length; i++) {
    const a = s.path[i - 1], b = s.path[i], P = [a.x, a.z, a.x + a.ox, a.z + a.oz, b.x + b.ix, b.z + b.iz, b.x, b.z], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 5));
    for (let k = 0; k <= n; k++) { const at = (t: number) => bez(P, t), t = k / n, p = at(t), q = at(Math.min(1, t + 0.01)), o = at(Math.max(0, t - 0.01)), l = Math.hypot(q[0] - o[0], q[1] - o[1]) || 1; out.push({ id: s.id, x: p[0], z: p[1], dx: (q[0] - o[0]) / l, dz: (q[1] - o[1]) / l }); }
  }
  pts.set(s.id, out);
  for (const p of out) { const k = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`; (cells.get(k) ?? cells.set(k, []).get(k)!).push(p); }
}
const len = (s: SectionObj) => { const p = pts.get(s.id)!; let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z); return l; };
const total = (parts: Part[]) => parts.reduce((n, p) => n + p.width, 0), high = (s: SectionObj) => (s.elevated ? 1 : s.tunnel ? -1 : 0);
/** half widths as they stand now (narrowed as we go) */
const half = new Map([...S.values()].map((s) => [s.id, total(s.parts) / 2]));
/** Along it: how far the nearest road that runs with it leaves it room on either side (m from its middle). */
function room(s: SectionObj): number[] {
  return pts.get(s.id)!.map((p) => {
    let r = Infinity;
    const cx = Math.floor(p.x / CELL), cz = Math.floor(p.z / CELL);
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cz - 1; j <= cz + 1; j++) for (const q of cells.get(`${i},${j}`) ?? []) {
      if (q.id === s.id || Math.abs(p.dx * q.dx + p.dz * q.dz) < 0.85 || high(S.get(q.id)!) !== high(s)) continue;
      const along = Math.abs((q.x - p.x) * p.dx + (q.z - p.z) * p.dz), side = Math.abs((q.z - p.z) * p.dx - (q.x - p.x) * p.dz);
      if (along > 4 || side < 2.5) continue; // (it carries on into this one, or joins it here)
      r = Math.min(r, side - half.get(q.id)!);
    }
    return r;
  });
}

interface Job { s: SectionObj; n: number; min: number; link: boolean; why: 'slip' | 'over'; len: number; lane: number }
const jobs: Job[] = [];
for (const s of S.values()) {
  if (!pts.has(s.id) || byHand.has(s.id) || signedOff(city, s) || !(s.cls in LANE)) continue;
  const L = s.parts.filter((p) => p.kind === 'lane'), W = (s.wayIds ?? []).map((w) => ways.get(w)).filter((w): w is Way => !!w);
  if (!L.length || new Set(L.map((p) => p.dir)).size > 1 || !W.length || !W.every((w) => w.one)) continue;
  const link = W.every((w) => w.link), tag = Math.max(...W.map((w) => w.lanes)), dp = (s as { widthSrc?: string }).widthSrc === 'dp';
  const R = room(s), h = half.get(s.id)!, over = R.filter((r) => r < h - 1).length / R.length;
  if (!(link && dp) && over < OVER) continue;
  const n = Math.min(L.length, tag || typical.get(kindOf(s.cls, link)) || 2);
  jobs.push({ s, n, min: link && !tag ? 1 : n, link, why: link && dp ? 'slip' : 'over', len: len(s), lane: LANE[s.cls] });
}

// ---------------- their widths ----------------
/** Footpath, lanes, kerb strip: as asked for, or what fits into `max` metres. */
function layout(j: Job, max: number) {
  let n = j.n, lane = Math.min(j.lane, Math.max(...j.s.parts.filter((p) => p.kind === 'lane').map((p) => p.width))), path = Math.min(j.link ? 1.2 : 2, ...j.s.parts.filter((p) => p.kind === 'sidewalk').map((p) => p.width));
  path = Math.max(0, path);
  if (n * lane + 2 * path > max) path = Math.max(0.3, Math.min(path, (max - n * lane) / 2));
  while (n * lane + 2 * path > max) { const l = (max - 2 * path) / n; if (l >= (n === 1 ? ONE : MIN_LANE)) { lane = l; break; } if (n <= j.min) { lane = n === 1 ? ONE : MIN_LANE; break; } n--; lane = j.lane; }
  return { n, lane: Math.floor(lane * 20 + 1e-6) / 20, path: Math.floor(path * 10 + 1e-6) / 10 };
}
const width = (l: { n: number; lane: number; path: number }) => l.n * l.lane + 2 * l.path;
const plan = new Map<string, ReturnType<typeof layout>>();
for (const j of jobs) { const l = layout(j, 1e9); plan.set(j.s.id, l); half.set(j.s.id, Math.min(half.get(j.s.id)!, width(l) / 2)); }
// then into the room beside the other roads, the same along a whole road (twice: they make room for each other)
const roads = new Map<string, Job[]>(); for (const j of jobs) { const k = `${j.s.road}|${j.n}|${j.link}`; (roads.get(k) ?? roads.set(k, []).get(k)!).push(j); }
for (let go = 0; go < 2; go++) for (const js of roads.values()) {
  const fit = js.map((j) => { const r = room(j.s).filter((v) => v < Infinity).sort((a, b) => a - b); return r.length < 2 ? Infinity : 2 * Math.max(MIN_LANE / 2 + 0.3, r[Math.floor(r.length * 0.2)]); });
  // (the width most of the road has room for)
  const by = js.map((j, i) => [Math.min(fit[i], width(plan.get(j.s.id)!)), j.len]).sort((a, b) => a[0] - b[0]), all = by.reduce((n, q) => n + q[1], 0); let acc = 0, mid = by[by.length - 1][0]; for (const [w, l] of by) { acc += l; if (acc >= all / 2) { mid = w; break; } }
  js.forEach((j, i) => { const l = layout(j, Math.min(fit[i] < mid - 1 ? fit[i] : mid, width(layout(j, 1e9)))); plan.set(j.s.id, l); half.set(j.s.id, Math.min(total(j.s.parts), width(l)) / 2); });
}

const next: Objs = {}, was: Objs = {}, tally = { slip: 0, over: 0 }; let cutBy = 0;
for (const j of jobs) {
  const l = plan.get(j.s.id)!, old = total(j.s.parts), dir = j.s.parts.find((p) => p.kind === 'lane')!.dir; if (width(l) > old - 0.3) continue;
  const lane = j.s.parts.find((p) => p.kind === 'lane')!, side = j.s.parts.find((p) => p.kind === 'sidewalk') ?? { kind: 'sidewalk', dir: 0 };
  const walk = l.path > 0 ? [{ ...side, width: l.path } as Part] : [];
  next[j.s.id] = { ...j.s, parts: [...walk, ...Array.from({ length: l.n }, () => ({ ...lane, width: l.lane, dir }) as Part), ...walk.map((p) => ({ ...p }))] };
  was[j.s.id] = j.s; tally[j.why]++; cutBy += old - width(l);
  if (process.env.WHY) console.log(`${j.why} ${j.s.id} ${(j.s.name || j.s.cls).slice(0, 34).padEnd(34)} ${old.toFixed(1)} → ${width(l).toFixed(1)} m, ${j.s.parts.filter((p) => p.kind === 'lane').length} → ${l.n} lanes @${j.s.path[0].x},${j.s.path[0].z}`);
}
const n = Object.keys(next).length;
console.log(`${city}: usual lanes ${[...typical].filter(([k]) => k.endsWith('_link')).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`${city}: ${tally.slip} slip roads that had a corridor's width, ${tally.over} one-way roads lying over the one beside them; ${n ? (cutBy / n).toFixed(1) : 0} m narrower on average`);
if (!dry && n) { C.change(next, nearOf(C, was, next)); C.write(); console.log(`${n} roads written`); }
