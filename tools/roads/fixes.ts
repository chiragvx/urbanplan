// Roads and junctions put right by hand (Fix mode, src/fix), written into the baked city and kept in
// data/fixes/<city>.json with how each was before: so a fix can be undone, and put back after the city is baked again.
// Scripts that change roads leave these alone (fixedIds), and `npm test` fails if one of them was overwritten.
//   npm run roads:fixes -- <pune|mumbai>          put every saved fix back into the city's files
//   npm run roads:fixes -- <pune|mumbai> --check  only say which aren't there any more
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

type O = Record<string, any>;
/** objects by id; null = not there */
export type Objs = Record<string, O | null>;
export interface Fix { id: string; at: string; undone?: string; place: { x: number; z: number; name: string }; before: Objs; after: Objs }
export interface Fine { x: number; z: number; name: string; at: string }
export interface Store { version: 1; fixes: Fix[]; fine: Fine[] }
/** what a write did: the objects each piece holds now (of those it touched), and the objects themselves */
export interface Written { pieces: Record<string, string[]>; objs: Objs }

const PAD = 64; // (as tools/bake-region.ts: a section reaching this close to a piece belongs to it too)
const KINDS = ['section', 'junction', 'road'];
const regions = () => process.env.BAKE_OUT ?? path.join('public', 'regions'), dirOf = (city: string) => path.join(regions(), city);
const storeFile = (city: string) => path.join(process.env.FIXES_DIR ?? path.join('data', 'fixes'), `${city}.json`);
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString());
/** (never half a file: written beside it, then moved over it) */
const put = (f: string, data: string | Buffer) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', data); fs.renameSync(f + '.tmp', f); };
const putGz = (f: string, v: unknown) => put(f, zlib.gzipSync(JSON.stringify(v), { level: 9 }));
/** the same object, whatever order its keys are in */
const canon = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? 'null';

export const isCity = (c: unknown): c is string => typeof c === 'string' && /^[a-z][a-z0-9-]*$/.test(c) && fs.existsSync(path.join(dirOf(c), 'region.json'));
export function store(city: string): Store {
  const f = storeFile(city);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { version: 1, fixes: [], fine: [] };
}
function keep(city: string, S: Store) {
  // (a fix a line, so git shows them one by one)
  const l = (a: unknown[]) => (a.length ? `[\n${a.map((v) => '  ' + JSON.stringify(v)).join(',\n')}\n ]` : '[]');
  put(storeFile(city), `{\n "version": 1,\n "fixes": ${l(S.fixes)},\n "fine": ${l(S.fine)}\n}\n`);
}
/** Every object the saved fixes say something about, as they leave it. */
export function fixedObjs(city: string): Objs {
  const out: Objs = {};
  for (const f of store(city).fixes) if (!f.undone) Object.assign(out, f.after);
  return out;
}
/** Roads and junctions put right by hand: for scripts, to leave alone. */
export const fixedIds = (city: string) => new Set(Object.keys(fixedObjs(city)));

/** The way to Mumbai's Terminal 2, laid out by hand (tools/airport/t2.mjs) and signed off: scripts leave these roads alone. */
const DONE: Record<string, { box: number[]; names: string[] }> = { mumbai: { box: [-2500, -2700, -900, -1500], names: ['Sahar Elevated Road'] } };
export const signedOff = (city: string, s: O): boolean => { const D = DONE[city], P = s.path; return !!D && (D.names.includes(s.name) || [P[0], P[P.length - 1]].some((q: O) => q.x > D.box[0] && q.z > D.box[1] && q.x < D.box[2] && q.z < D.box[3])); };

// ---------------- the baked city ----------------

export class City {
  readonly M: any; readonly dir: string;
  private open = new Map<string, any>(); private dirty = new Set<string>(); private roads: any = null; private roadsDirty = false;
  constructor(readonly city: string) { this.dir = dirOf(city); this.M = JSON.parse(fs.readFileSync(path.join(this.dir, 'region.json'), 'utf8')); }
  get keys(): string[] { return this.M.pieces.map((p: number[]) => `${p[0]}_${p[1]}`); }
  piece(k: string) { let p = this.open.get(k); if (!p) { p = gz(path.join(this.dir, 'p', k + '.json.gz')); this.open.set(k, p); } return p; }
  private get global() { return (this.roads ??= gz(path.join(this.dir, 'global.json.gz'))); }
  /** the pieces something is in */
  over(o: O): string[] {
    const X: number[] = [], Z: number[] = [], P = this.M.piece, g = this.M.grid;
    if (o.kind === 'section') for (const a of o.path) { X.push(a.x, a.x + a.ix, a.x + a.ox); Z.push(a.z, a.z + a.iz, a.z + a.oz); } else { X.push(o.x); Z.push(o.z); }
    const out: string[] = [];
    for (let j = Math.floor((Math.min(...Z) - PAD) / P); j <= Math.floor((Math.max(...Z) + PAD) / P); j++) for (let i = Math.floor((Math.min(...X) - PAD) / P); i <= Math.floor((Math.max(...X) + PAD) / P); i++) if (i >= g.i0 && i <= g.i1 && j >= g.j0 && j <= g.j1) out.push(`${i}_${j}`);
    return out;
  }
  /** Objects as the files have them, looked for in some pieces (and the city's list of roads). */
  read(ids: string[], keys: Iterable<string>): Objs {
    const want = new Set(ids), out: Objs = Object.fromEntries(ids.map((i) => [i, null]));
    for (const k of keys) for (const o of this.piece(k).objs) if (want.has(o.id)) out[o.id] = o;
    for (const o of this.global.roads) if (want.has(o.id)) out[o.id] = o;
    return out;
  }
  /** Which of these the files don't hold as given: every copy counts (a road is in each piece it reaches). */
  unlike(want: Objs, keys: Iterable<string>): string[] {
    const off = new Set<string>(), seen = new Map<string, Set<string>>(), text = new Map(Object.entries(want).map(([i, o]) => [i, canon(o)]));
    const look = (o: O, k: string) => { const t = text.get(o.id); if (t === undefined) return; if (canon(o) !== t) off.add(o.id); (seen.get(o.id) ?? seen.set(o.id, new Set()).get(o.id)!).add(k); };
    for (const k of keys) for (const o of this.piece(k).objs) look(o, k);
    for (const o of this.global.roads) look(o, 'all');
    for (const [i, o] of Object.entries(want)) if (o && (o.kind === 'section' ? this.over(o).some((k) => !seen.get(i)?.has(k)) : !seen.has(i))) off.add(i);
    return [...off];
  }
  /** Put objects in place of what was there (null: gone). `near`: the pieces they were in, or are in now. */
  change(next: Objs, near: Set<string>): Written {
    const secs = Object.values(next).filter((o): o is O => o?.kind === 'section'), W: Written = { pieces: {}, objs: { ...next } };
    const known = new Map<string, O>(); for (const k of near) for (const o of this.piece(k).objs) if (o.kind === 'junction') known.set(o.id, o);
    for (const [id, o] of Object.entries(next)) if (o?.kind === 'junction') known.set(id, o); else if (!o) known.delete(id);
    for (const k of near) {
      const p = this.piece(k), have = new Map<string, O>(p.objs.map((o: O) => [o.id, o])), now: string[] = [];
      const set = (o: O) => { have.set(o.id, o); now.push(o.id); };
      for (const [id, o] of Object.entries(next)) if (!o || o.kind === 'section') have.delete(id);
      for (const s of secs) if (this.over(s).includes(k)) set(s);
      // a junction is in every piece one of its sections is in
      const used = new Set<string>(); for (const o of have.values()) if (o.kind === 'section') used.add(o.a).add(o.b);
      for (const id of used) { const j = known.get(id); if (j && (id in next || !have.has(id))) { set(j); W.objs[id] = j; } }
      for (const [id, o] of Object.entries(next)) if (o?.kind === 'junction' && have.has(id) && !used.has(id)) set(o);
      W.pieces[k] = now; p.objs = [...have.values()]; this.dirty.add(k);
    }
    for (const [id, o] of Object.entries(next)) {
      const R = this.global.roads as O[], at = R.findIndex((r) => r.id === id);
      if (o?.kind === 'road') { if (at >= 0) R[at] = o; else R.push(o); this.roadsDirty = true; } else if (!o && at >= 0) { R.splice(at, 1); this.roadsDirty = true; }
    }
    return W;
  }
  write() {
    for (const k of this.dirty) putGz(path.join(this.dir, 'p', k + '.json.gz'), this.piece(k));
    if (this.roadsDirty) putGz(path.join(this.dir, 'global.json.gz'), this.global);
    this.dirty.clear(); this.roadsDirty = false;
  }
}

/** Why a set of changes can't go into the city, or null. */
export function wrong(C: City, next: Objs, near: Set<string>): string | null {
  const num = (...v: unknown[]) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
  const js = new Set<string>(); for (const k of near) for (const o of C.piece(k).objs) if (o.kind === 'junction') js.add(o.id);
  for (const [id, o] of Object.entries(next)) if (o?.kind === 'junction') js.add(id); else if (!o) js.delete(id);
  for (const [id, o] of Object.entries(next)) {
    if (!o) continue;
    if (o.id !== id || !KINDS.includes(o.kind)) return `${id} isn't a road or junction`;
    if (o.kind === 'junction' && !num(o.x, o.z, o.lift)) return `junction ${id} has no proper place`;
    if (o.kind === 'section') {
      if (!Array.isArray(o.path) || o.path.length < 2 || !o.path.every((a: O) => num(a.x, a.z, a.ix, a.iz, a.ox, a.oz, a.lift))) return `road ${id} has no proper line`;
      if (!Array.isArray(o.parts) || !o.parts.length || !o.parts.every((p: O) => num(p.width) && typeof p.kind === 'string')) return `road ${id} has no lanes`;
      if (!js.has(o.a) || !js.has(o.b)) return `road ${id} ends at a junction that isn't there`;
    }
  }
  // nothing left hanging on a junction that goes
  const gone = Object.keys(next).filter((i) => !next[i]);
  if (gone.length) for (const k of near) for (const o of C.piece(k).objs) if (o.kind === 'section' && !(o.id in next) && (gone.includes(o.a) || gone.includes(o.b))) return `road ${o.id} still ends at a junction being removed`;
  return null;
}

/** Pieces to look in for a change: where its objects were, and where they go. */
export function nearOf(C: City, ...sets: Objs[]) {
  const near = new Set<string>();
  for (const s of sets) for (const o of Object.values(s)) if (o && o.kind !== 'road') for (const k of C.over(o)) near.add(k);
  // (a junction is also in the pieces its long roads reach)
  const js = new Set(sets.flatMap((s) => Object.keys(s)));
  for (const k of [...near]) for (const o of C.piece(k).objs) if (o.kind === 'section' && (js.has(o.a) || js.has(o.b))) for (const q of C.over(o)) near.add(q);
  return near;
}

/** Save a fix: `was` is each object as the editor loaded it. */
export function save(city: string, r: { was: Objs; now: Objs; place: Fix['place'] }): { fix: Fix; written: Written } {
  const C = new City(city), ids = Object.keys(r.now);
  if (!ids.length) throw new Error('nothing to save');
  const near = nearOf(C, r.was, r.now), before = C.read(ids, near);
  if (C.unlike(r.was, near).length) throw new Error('The city’s files changed since this page loaded. Reload the page and save again: your edits are kept.');
  const bad = wrong(C, r.now, near); if (bad) throw new Error(bad);
  const S = store(city), at = new Date().toISOString(), fix: Fix = { id: `f${Date.now().toString(36)}`, at, place: r.place, before, after: r.now };
  const written = C.change(r.now, near);
  S.fixes.push(fix); keep(city, S); C.write();
  return { fix, written };
}

/** Take a fix back out. */
export function undo(city: string, id: string): Written {
  const S = store(city), f = S.fixes.find((q) => q.id === id);
  if (!f || f.undone) throw new Error('no such fix');
  const C = new City(city), near = nearOf(C, f.before, f.after);
  if (C.unlike(f.after, near).length) {
    const later = S.fixes.slice(S.fixes.indexOf(f) + 1).filter((q) => !q.undone && Object.keys(q.after).some((i) => i in f.after));
    throw new Error(later.length ? `A later fix (${later[0].place.name || 'unnamed road'}) changed the same roads: undo that one first` : 'These roads were changed since by something else');
  }
  const bad = wrong(C, f.before, near); if (bad) throw new Error(`Can’t undo: ${bad}`);
  const W = C.change(f.before, near);
  f.undone = new Date().toISOString(); keep(city, S); C.write();
  return W;
}

/** "Looks fine": the place isn't shown again (`off`: it is). */
export function fine(city: string, p: { x: number; z: number; name: string }, off = false) {
  const S = store(city);
  S.fine = S.fine.filter((q) => Math.hypot(q.x - p.x, q.z - p.z) > 1);
  if (!off) S.fine.push({ x: p.x, z: p.z, name: p.name, at: new Date().toISOString() });
  keep(city, S);
}

/** Put the saved fixes back where a script changed them, or only list them. */
export function restore(city: string, write = true): { off: string[]; lost: string[] } {
  const want = fixedObjs(city), ids = Object.keys(want), lost: string[] = [];
  if (!ids.length) return { off: [], lost };
  const C = new City(city), all = new Set(C.keys), now = C.read(ids, all), off = C.unlike(want, all);
  if (!off.length || !write) return { off, lost };
  const next: Objs = Object.fromEntries(off.map((i) => [i, want[i]]));
  // (a road whose junction has another id since the city was baked again can't go back by itself)
  const js = new Set<string>(); for (const k of all) for (const o of C.piece(k).objs) if (o.kind === 'junction') js.add(o.id);
  for (const i of off) if (want[i]?.kind === 'junction') js.add(i);
  for (const i of off) { const o = want[i]; if (o?.kind === 'section' && (!js.has(o.a) || !js.has(o.b))) { lost.push(i); delete next[i]; } }
  const near = nearOf(C, now, next), bad = wrong(C, next, near); if (bad) throw new Error(bad);
  C.change(next, near); C.write();
  return { off, lost };
}
