// Fixes made by hand in Fix mode (tools/roads/fixes.ts), on a small copy of Mumbai: saved into every piece they reach,
// undone to exactly what was there, put back after a script wrote over them; and, in the real cities, all still in place.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

let bad = 0; const ok = (c: boolean, m: string) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) bad++; };
const src = path.join('public', 'regions', 'mumbai');
if (!fs.existsSync(path.join(src, 'region.json'))) { console.log('Mumbai isn’t baked: skipped'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'up-fixes-')), dir = path.join(tmp, 'regions', 'mumbai');
fs.mkdirSync(path.join(dir, 'p'), { recursive: true });
const M = JSON.parse(fs.readFileSync(path.join(src, 'region.json'), 'utf8')), I = -2, J = -6;
M.grid = { i0: I, i1: I + 1, j0: J, j1: J + 1 }; M.pieces = M.pieces.filter((p: number[]) => p[0] >= I && p[0] <= I + 1 && p[1] >= J && p[1] <= J + 1);
fs.writeFileSync(path.join(dir, 'region.json'), JSON.stringify(M)); fs.copyFileSync(path.join(src, 'global.json.gz'), path.join(dir, 'global.json.gz'));
for (const p of M.pieces) fs.copyFileSync(path.join(src, 'p', `${p[0]}_${p[1]}.json.gz`), path.join(dir, 'p', `${p[0]}_${p[1]}.json.gz`));
const F = await import('../roads/fixes'), files = M.pieces.map((p: number[]) => `${p[0]}_${p[1]}`) as string[];
const real = fs.readdirSync(path.join('public', 'regions')).filter((d) => F.isCity(d)).map((c) => [c, F.restore(c, false).off.length] as const);
for (const [c, n] of real) ok(n === 0, `${c}: every fix made by hand is still in the city (${F.fixedIds(c).size} roads and junctions${n ? `, ${n} overwritten: npm run roads:fixes -- ${c}` : ''})`);

process.env.BAKE_OUT = path.join(tmp, 'regions'); process.env.FIXES_DIR = path.join(tmp, 'fixes');
const read = (k: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.json.gz'))).toString()), objs = (k: string) => new Map<string, any>(read(k).objs.map((o: any) => [o.id, o]));
const canon = (v: any): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)), snap = () => files.map((k) => canon([...objs(k).values()].sort((a, b) => (a.id < b.id ? -1 : 1)))).join('|');
const first = snap(), clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)), P = M.piece, edge = (I + 1) * P;

// a road across the border of two pieces, bent
const A = objs(`${I}_${J}`), B = objs(`${I + 1}_${J}`);
const s = [...A.values()].find((o) => o.kind === 'section' && B.has(o.id) && !o.elevated && o.path.some((q: any) => q.x < edge) && o.path.some((q: any) => q.x > edge))!;
const bent = clone(s); bent.path[0].ox += 3; bent.verified = true;
const a = F.save('mumbai', { was: { [s.id]: s }, now: { [s.id]: bent }, place: { x: s.path[0].x, z: s.path[0].z, name: s.name } });
ok([I, I + 1].every((i) => canon(objs(`${i}_${J}`).get(s.id)) === canon(bent)), 'a changed road is changed in both pieces it’s in');
ok(F.fixedIds('mumbai').has(s.id), 'it counts as fixed by hand');
try { F.save('mumbai', { was: { [s.id]: s }, now: { [s.id]: s }, place: a.fix.place }); ok(false, 'a save from an old page is refused'); } catch (e) { ok(/Reload/.test((e as Error).message), 'a save from an old page is refused'); }

// split in two, by a new junction
const mid = { kind: 'junction', id: 'jTest', x: 0, z: 0, lift: 0, signals: false }, half = clone(bent), rest = clone(bent), m = { x: (bent.path[0].x + bent.path.at(-1).x) / 2, z: (bent.path[0].z + bent.path.at(-1).z) / 2 };
Object.assign(mid, m); const an = (q: any) => ({ x: q.x, z: q.z, ix: 0, iz: 0, ox: 0, oz: 0, lift: 0 });
half.path = [an(bent.path[0]), an(m)]; half.b = 'jTest'; rest.id = 'sTest'; rest.a = 'jTest'; rest.path = [an(m), an(bent.path.at(-1))];
const b = F.save('mumbai', { was: { [s.id]: bent, sTest: null, jTest: null }, now: { [s.id]: half, sTest: rest, jTest: mid }, place: a.fix.place });
ok(files.every((k) => { const o = objs(k); return [...o.values()].filter((q) => q.kind === 'section' && ['sTest', s.id].includes(q.id)).every((q) => o.has(q.a) && o.has(q.b)); }), 'a split road has its junctions in every piece');
try { F.undo('mumbai', a.fix.id); ok(false, 'an earlier fix can’t be undone under a later one'); } catch (e) { ok(/later fix/.test((e as Error).message), 'an earlier fix can’t be undone under a later one'); }

// a script writes over it
{ const k = `${I}_${J}`, h = read(k); for (const o of h.objs) if (o.id === s.id) o.path = s.path; fs.writeFileSync(path.join(dir, 'p', k + '.json.gz'), zlib.gzipSync(JSON.stringify(h))); }
{ const k = `${I + 1}_${J}`, h = read(k); for (const o of h.objs) if (o.id === s.id) o.path = s.path; fs.writeFileSync(path.join(dir, 'p', k + '.json.gz'), zlib.gzipSync(JSON.stringify(h))); }
ok(F.restore('mumbai', false).off.includes(s.id), 'a fix written over by a script is noticed');
F.restore('mumbai'); ok(!F.restore('mumbai', false).off.length && canon(objs(`${I}_${J}`).get(s.id)) === canon(half), 'and put back');

// undone, one after the other
F.undo('mumbai', b.fix.id); F.undo('mumbai', a.fix.id);
ok(snap() === first, 'undoing them leaves the city exactly as it was');
ok(!F.fixedIds('mumbai').size && F.store('mumbai').fixes.length === 2, 'the history keeps both, as undone');

// a road removed: not while it would leave others hanging
const j = [...A.values()].find((o) => o.kind === 'junction' && [...A.values()].some((q) => q.kind === 'section' && (q.a === o.id || q.b === o.id)) && o.x > I * P + 400 && o.x < edge - 400 && o.z > J * P + 400 && o.z < (J + 1) * P - 400)!;
try { F.save('mumbai', { was: { [j.id]: j }, now: { [j.id]: null }, place: a.fix.place }); ok(false, 'a junction with roads on it can’t be removed alone'); } catch (e) { ok(/still ends/.test((e as Error).message), 'a junction with roads on it can’t be removed alone'); }
ok(snap() === first, 'a refused save changes nothing');
F.fine('mumbai', { x: 1, z: 2, name: 'x' }); ok(F.store('mumbai').fine.length === 1, 'a place found fine is kept'); F.fine('mumbai', { x: 1, z: 2, name: 'x' }, true); ok(!F.store('mumbai').fine.length, 'and can be taken back');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(bad ? `${bad} failed` : 'fixes: all good'); process.exit(bad ? 1 : 0);
