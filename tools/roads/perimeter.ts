// Perimeter roads: unnamed service lanes that only go round a building (found by tools/roads/measure/perimeter.py, which has
// the rules). They are taken out of the baked city and kept, as they were, in data/removed/<city>.json: from there they are
// taken out again when the city is baked again, and can be put back.
//   npm run roads:perimeter -- <pune|mumbai>                       take out what the list says
//   npm run roads:perimeter -- <pune|mumbai> --found <ids.json>    add these to the list first (measure/perim-<city>.json)
//   npm run roads:perimeter -- <pune|mumbai> --back x,z            put the group nearest to a place back, for good
//   npm run roads:perimeter -- <pune|mumbai> --back all
import fs from 'node:fs';
import path from 'node:path';
import { baseFingerprintOf } from '../../src/doc/base';
import { City, fixedIds, nearOf, signedOff, wrong, type Objs } from './fixes';

type O = Record<string, any>;
/** `back`: groups put back by hand, never taken out again */
interface Removed { version: 1; objs: Record<string, O>; back: string[] }
const args = process.argv.slice(2), opt = (n: string) => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
const city = args[0], file = path.join(process.env.REMOVED_DIR ?? path.join('data', 'removed'), `${city}.json`), C = new City(city);
const R: Removed = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { version: 1, objs: {}, back: [] };
const keep = () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `{\n "version": 1,\n "back": ${JSON.stringify(R.back)},\n "objs": {\n${Object.keys(R.objs).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(R.objs[k])}`).join(',\n')}\n }\n}\n`); };

const read = () => { const D = new Map<string, O>(); for (const k of C.keys) for (const o of C.piece(k).objs) if (o.kind === 'section' || o.kind === 'junction') D.set(o.id, o); return D; };
const all = read(), dead = (o: O) => o.kind === 'section' && o.cls === 'service' && !o.name && !o.elevated && !o.tunnel && !o.locked;
const long = (s: O) => s.path.reduce((l: number, p: O, i: number) => l + (i ? Math.hypot(p.x - s.path[i - 1].x, p.z - s.path[i - 1].z) : 0), 0);
/** the same stretch of road: both ends within 2 m, and as long */
const same = (a: O, b: O) => { const d = (p: O, q: O) => Math.hypot(p.x - q.x, p.z - q.z), A = [a.path[0], a.path[a.path.length - 1]], B = [b.path[0], b.path[b.path.length - 1]]; return (Math.max(d(A[0], B[0]), d(A[1], B[1])) < 2 || Math.max(d(A[0], B[1]), d(A[1], B[0])) < 2) && Math.abs(long(a) - long(b)) < 3; };
const put = (next: Objs, before: Objs) => {
  const near = nearOf(C, before, next); for (const k of C.keys) if (!near.has(k) && C.piece(k).objs.some((o: O) => o.id in next)) near.add(k);
  const bad = wrong(C, next, near); if (bad) throw new Error(bad);
  C.change(next, near); C.write();
  const now = read(), rf = path.join(C.dir, 'region.json'), M = JSON.parse(fs.readFileSync(rf, 'utf8')), n = (D: Map<string, O>, k: string) => [...D.values()].filter((o) => o.kind === k).length;
  for (const s of now.values()) if (s.kind === 'section' && (!now.has(s.a) || !now.has(s.b))) throw new Error(`road ${s.id} ends nowhere`);
  M.fingerprint = baseFingerprintOf(now.keys());
  if (M.counts) { M.counts.sections += n(now, 'section') - n(all, 'section'); M.counts.junctions += n(now, 'junction') - n(all, 'junction'); }
  fs.writeFileSync(rf, JSON.stringify(M));
  return near.size;
};

const back = opt('--back');
if (back) {
  // a group: removed roads that hang together
  const S = Object.values(R.objs).filter((o) => o.kind === 'section'), at = new Map<string, O[]>(); for (const s of S) for (const j of [s.a, s.b]) (at.get(j) ?? at.set(j, []).get(j)!).push(s);
  const go = new Set<O>();
  if (back === 'all') for (const s of S) go.add(s);
  else {
    const [x, z] = back.split(',').map(Number), near = S.map((s) => [Math.min(...s.path.map((p: O) => Math.hypot(p.x - x, p.z - z))), s] as [number, O]).sort((a, b) => a[0] - b[0])[0];
    if (!near || !(near[0] < 100)) throw new Error('no removed road within 100 m of there');
    const todo = [near[1]]; while (todo.length) { const s = todo.pop()!; if (go.has(s)) continue; go.add(s); for (const j of [s.a, s.b]) todo.push(...at.get(j)!); }
  }
  const next: Objs = {};
  for (const s of go) { next[s.id] = s; for (const j of [s.a, s.b]) if (!all.has(j)) { if (!R.objs[j]) throw new Error(`junction ${j} isn't there any more`); next[j] = R.objs[j]; } }
  const n = put(next, {});
  for (const id of Object.keys(next)) { delete R.objs[id]; if (next[id]!.kind === 'section') R.back.push(id); }
  keep(); console.log(`${city}: ${go.size} roads put back, in ${n} pieces`);
  process.exit(0);
}

const found = opt('--found'), want = new Set<string>(found ? JSON.parse(fs.readFileSync(found, 'utf8')) : []), byWay = new Map<number, O[]>();
let lost = 0;
if (Object.keys(R.objs).length) {
  for (const o of all.values()) if (dead(o)) for (const w of o.wayIds ?? []) (byWay.get(w) ?? byWay.set(w, []).get(w)!).push(o);
  // (after another bake a road may have another id: the same source road, in the same place)
  for (const o of Object.values(R.objs)) if (o.kind === 'section') {
    if (all.has(o.id)) { want.add(o.id); continue; }
    const s = (o.wayIds ?? []).flatMap((w: number) => byWay.get(w) ?? []).find((q: O) => same(q, o)); if (s) want.add(s.id); else lost++;
  }
}
const byHand = fixedIds(city), skip = new Set(R.back), gone = [...want].map((id) => all.get(id)).filter((o): o is O => !!o && dead(o) && !byHand.has(o.id) && !skip.has(o.id) && !signedOff(city, o));
const ids = new Set(gone.map((o) => o.id)), next: Objs = Object.fromEntries(gone.map((o) => [o.id, null])), used = new Set<string>(); for (const s of all.values()) if (s.kind === 'section' && !ids.has(s.id)) used.add(s.a).add(s.b);
for (const s of gone) for (const j of [s.a, s.b]) if (!used.has(j) && !byHand.has(j)) next[j] = null;
if (!gone.length) { console.log(`${city}: no perimeter roads to take out (${Object.keys(R.objs).length} in the list, all gone)`); process.exit(0); }
const before: Objs = Object.fromEntries(Object.keys(next).map((id) => [id, all.get(id)!]));
const n = put(next, before);
if (!process.env.BAKE_OUT || process.env.REMOVED_DIR) { for (const [id, o] of Object.entries(before)) R.objs[id] = o!; keep(); }
console.log(`${city}: ${gone.length} perimeter roads and ${Object.keys(next).length - gone.length} junctions out, in ${n} pieces; ${want.size - gone.length} of those asked for stay${lost ? `; ${lost} from the list weren't there (already out)` : ''}`);
