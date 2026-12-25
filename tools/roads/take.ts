// Take some places of a trial bake (BAKE_OUT) into the city as it is, and leave the rest of it alone: a change of the
// importer is worth having where it does better, not where it does worse. A place is a set of roads and junctions that
// change together. Hand fixes and signed off roads stay as they are.
//   node tools/dev/take.mjs <city> <trial folder> <places.json: string[][]>     (npm run roads:take -- …)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { baseFingerprintOf } from '../../src/doc/base';
import { City, fixedIds, nearOf, signedOff, wrong, type Objs } from './fixes';

const [city, trial, list] = process.argv.slice(2), C = new City(city), byHand = fixedIds(city);
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
const read = (dir: string) => { const D = new Map<string, any>(); for (const f of fs.readdirSync(path.join(dir, 'p'))) if (f.endsWith('.json.gz')) for (const o of gz(path.join(dir, 'p', f)).objs) if (o.kind === 'section' || o.kind === 'junction') D.set(o.id, o); return D; };
const was = read(C.dir), now = read(path.join(trial, city)), places: string[][] = JSON.parse(fs.readFileSync(list, 'utf8'));
const names = new Map<string, any>(gz(path.join(trial, city, 'global.json.gz')).roads.map((r: any) => [r.id, r])), mine = new Set<string>(gz(path.join(C.dir, 'global.json.gz')).roads.map((r: any) => r.id));

// a street's id is made from its first stretch, so it may have another in the trial: the one most of its stretches have here
const votes = new Map<string, Map<string, number>>();
for (const [id, o] of now) { const w = was.get(id); if (o.kind === 'section' && w && o.road && w.road) { const v = votes.get(o.road) ?? votes.set(o.road, new Map()).get(o.road)!; v.set(w.road, (v.get(w.road) ?? 0) + 1); } }
const street = (r: string) => [...(votes.get(r) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r;

// a one-way road that was made narrower here (widths.ts) isn't widened again because its neighbour moved off
const lanes = (s: any) => s.parts.filter((p: any) => p.kind === 'lane').length, oneWay = (s: any) => new Set(s.parts.filter((p: any) => p.kind === 'lane').map((p: any) => p.dir)).size < 2;
const byWay = new Map<number, any[]>(); for (const o of was.values()) if (o.kind === 'section' && oneWay(o)) for (const w of o.wayIds ?? []) (byWay.get(w) ?? byWay.set(w, []).get(w)!).push(o);
const partsOf = (o: any) => {
  if (!oneWay(o)) return o.parts;
  const m = o.path[o.path.length >> 1], far = (q: any) => Math.min(...q.path.map((p: any) => Math.hypot(p.x - m.x, p.z - m.z)));
  const w = was.get(o.id) ?? (o.wayIds ?? []).flatMap((k: number) => byWay.get(k) ?? []).sort((a: any, b: any) => far(a) - far(b))[0];
  return w && oneWay(w) && lanes(w) < lanes(o) ? w.parts : o.parts;
};

const next: Objs = {}, before: Objs = {}; let left = 0;
for (const P of places) {
  if (P.some((id) => byHand.has(id) || [was.get(id), now.get(id)].some((o) => o?.kind === 'section' && signedOff(city, o)))) { left++; continue; }
  for (const id of P) {
    const o = now.get(id); if (was.has(id)) before[id] = was.get(id);
    if (o?.kind !== 'section') { next[id] = o ?? null; continue; }
    const road = o.road && street(o.road); next[id] = { ...o, road, parts: partsOf(o) };
    if (road && !mine.has(road)) next[road] = names.get(road);
  }
}
const near = nearOf(C, before, next);
// (a copy of a junction may be left in a piece none of its roads reach: that one has to follow too)
for (const k of C.keys) if (!near.has(k) && C.piece(k).objs.some((o: any) => o.kind === 'junction' && o.id in next)) near.add(k);
const bad = wrong(C, next, near);
if (bad) throw new Error(bad);
C.change(next, near); C.write();
const all = read(C.dir), rf = path.join(C.dir, 'region.json'), M = JSON.parse(fs.readFileSync(rf, 'utf8'));
for (const s of all.values()) if (s.kind === 'section' && (!all.has(s.a) || !all.has(s.b))) throw new Error(`road ${s.id} ends nowhere`);
M.fingerprint = baseFingerprintOf(all.keys()); // the roads' ids changed: maps saved on the old ones are matched up again
if (M.counts) { const n = (k: string) => [...all.values()].filter((o) => o.kind === k).length; if (M.counts.sections) M.counts.sections += n('section') - [...was.values()].filter((o) => o.kind === 'section').length; if (M.counts.junctions) M.counts.junctions += n('junction') - [...was.values()].filter((o) => o.kind === 'junction').length; }
fs.writeFileSync(rf, JSON.stringify(M));
// what was taken, for test-roads (kept with the backup it compares with, not in git)
const kept = path.join('data', 'raw', 'roads', `taken-${city}.json`), had: string[] = fs.existsSync(kept) ? JSON.parse(fs.readFileSync(kept, 'utf8')) : [];
if (!process.env.BAKE_OUT) { fs.mkdirSync(path.dirname(kept), { recursive: true }); fs.writeFileSync(kept, JSON.stringify([...new Set([...had, ...Object.keys(before), ...Object.keys(next)])])); }
console.log(`${city}: ${places.length - left} places taken, ${left} left (by hand or signed off); ${Object.keys(next).length} roads and junctions, ${near.size} pieces`);
