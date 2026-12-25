// Finds faults in how a city's roads and junctions come out: steps in height, broken angles, roads over one another.
// It builds the road surfaces piece by piece with the map's own code (src/net/generate.ts), lays a half-metre grid over
// them and compares what is there, so it sees what the eye sees. Changes nothing.
//   npm run roads:faults -- <pune|mumbai> [i,j]      -> data/raw/faults/<city>.json, .csv (one row per place, worst first)
//   npm run roads:faults -- --self                       -> faults planted in a clean crossing must all be found
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { Heightfield } from '../../src/geo/heightfield';
import { CityDoc } from '../../src/doc/doc';
import { Compiler } from '../../src/doc/compile';
import { newMeta } from '../../src/doc/format';
import { baseLayers } from '../../src/doc/base';
import { parsePiece, windowPieces, windowTile, type Piece, type RegionManifest } from '../../src/data/region';
import type { Obj } from '../../src/doc/types';
import { inspect, places, SAY, type Fault, type Kind } from '../../src/doc/roadfaults';

// ---------------- the report: the worst of each kind, with a plan of each ----------------
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
function writeReport(city: string, L: any[], file: string, url: (p: any) => string) {
  const name = city[0].toUpperCase() + city.slice(1), n: Record<string, number> = {}, kinds = Object.keys(SAY) as Kind[];
  for (const p of L) for (const k of new Set(p.faults.map((f: Fault) => f.kind))) n[k as string] = (n[k as string] ?? 0) + 1;
  const card = (p: any, r: number) => `<a class="c" href="${url(p)}" target="_blank"><svg viewBox="0 0 64 64">${p.pic}${p.faults.slice(0, 12).map((f: Fault) => `<circle cx="${r1(f.x - p.x + 32)}" cy="${r1(f.z - p.z + 32)}" r="1.6"/>`).join('')}</svg><b>${esc(p.faults[0].names.join(' / ') || 'Unnamed road')}</b><span>${esc(p.faults[0].note)}</span><i>#${r}${p.faults.length > 1 ? `, ${p.faults.length} faults here` : ''}</i></a>`;
  const sect = kinds.filter((k) => n[k]).sort((a, b) => Number(a === 'squeezed') - Number(b === 'squeezed') || n[b] - n[a]).map((k) => { const l = L.map((p, i) => [p, i + 1] as const).filter(([p]) => p.faults[0].kind === k && p.pic).slice(0, 12); return `<h2 id="${k}">${SAY[k][0]} <small>${n[k].toLocaleString('en-IN')} places</small></h2><p>${SAY[k][1]}</p><div class="g">${l.map(([p, i]) => card(p, i)).join('')}</div>`; }).join('');
  fs.writeFileSync(file, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}: road faults</title><style>body{font:15px/1.45 system-ui,sans-serif;margin:32px auto;max-width:1160px;padding:0 20px;color:#16181b;background:#fff}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 0}small{font-weight:400;color:#6b7075}p{margin:4px 0 12px;color:#50555a}.g{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}.c{display:flex;flex-direction:column;gap:3px;color:inherit;text-decoration:none;border:1px solid #dcdcd8;border-radius:8px;padding:8px}.c:hover{border-color:#16181b}svg{width:100%;aspect-ratio:1;background:#eef0e6;border-radius:4px;overflow:hidden}circle{fill:none;stroke:#d92d20;stroke-width:.7}span{font-size:13px}i{font-style:normal;font-size:12px;color:#6b7075}nav a{margin-right:14px;color:inherit}</style><h1>${name}: road faults</h1><p>${L.filter((p) => !p.quiet).length.toLocaleString('en-IN')} places with a fault to see, and ${L.filter((p) => p.quiet).length.toLocaleString('en-IN')} more where junctions are only too close together. The worst of each kind are shown; the .csv beside this page lists all. Each picture is 64 m across, north up: roads grey, junctions blue-grey, raised roads brown, faults ringed in red. A click opens the place on the live map.</p><nav>${kinds.filter((k) => n[k]).map((k) => `<a href="#${k}">${SAY[k][0]}</a>`).join('')}</nav>${sect}</html>`);
}

const r1 = (v: number) => Math.round(v * 10) / 10;

// ---------------- a city, piece by piece ----------------
function pieceFaults(city: string, one: boolean) {
  const dir = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), city), M: RegionManifest = JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8')), cache = new Map<string, Piece>();
  const G = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'global.json.gz'))).toString());
  const piece = (i: number, j: number) => { const k = `${i}_${j}`; if (!cache.has(k)) { if (cache.size > 24) cache.delete(cache.keys().next().value!); const b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.bin.gz'))); cache.set(k, parsePiece({ json: zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.json.gz'))).toString(), bin: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer })); } return cache.get(k)!; };
  return (i: number, j: number) => {
    const list = windowPieces(M, i, j), T = windowTile(M, i, j, new Map(list.map(([a, b]) => [`${a}_${b}`, piece(a, b)])));
    const hf = new Heightfield(T.terrain.n, T.terrain.cell, T.terrain.heights, { base: M.base, ox: T.ox, oz: T.oz }), P = M.piece, rect = [i * P, j * P, (i + 1) * P, (j + 1) * P], PAD = 160;
    const base = new Map<string, Obj>(); for (const o of [...G.roads, ...baseLayers('')]) base.set(o.id, o);
    const objs = new Map<string, any>(); for (const [a, b] of list) for (const o of piece(a, b).objs) if (o.kind === 'section' || o.kind === 'junction') objs.set(o.id, o);
    for (const o of objs.values()) if (o.kind === 'section') { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const q of o.path) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); } if (x1 < rect[0] - PAD || x0 > rect[2] + PAD || z1 < rect[1] - PAD || z0 > rect[3] + PAD || !objs.has(o.a) || !objs.has(o.b)) continue; base.set(o.id, o); base.set(o.a, objs.get(o.a)); base.set(o.b, objs.get(o.b)); }
    const doc = new CityDoc(base, newMeta(M.id, M.fingerprint, 'faults')), C = new Compiler(doc, hf); C.full();
    const { faults, pic } = inspect(C, doc, rect), L = places(faults), n = new Map<string, number>();
    // (pictures for the worst of each kind only)
    return { places: L.map((p) => { const k = p.faults[0].kind, c = (n.get(k) ?? 0) + 1; n.set(k, c); return { ...p, pic: c <= (one ? 12 : 3) ? pic(p.x, p.z) : '' }; }), roads: doc.ids('section').size };
  };
}

// ---------------- planted faults ----------------
function self() {
  const lane = (n: number) => [...Array(n).fill({ kind: 'lane', width: 3.5, dir: 1 }), ...Array(n).fill({ kind: 'lane', width: 3.5, dir: -1 })];
  const J = (id: string, x: number, z: number, lift = 0) => ({ kind: 'junction', id, x, z, lift, signals: false });
  const S = (id: string, a: any, b: any, more: any = {}, via: any[] = []) => { const p = [a, ...via, b], path = p.map((q, i) => { const n = p[i + 1], w = p[i - 1]; return { x: q.x, z: q.z, ix: w ? (w.x - q.x) / 3 : 0, iz: w ? (w.z - q.z) / 3 : 0, ox: n ? (n.x - q.x) / 3 : 0, oz: n ? (n.z - q.z) / 3 : 0, lift: q.lift ?? 0 }; }); return { kind: 'section', id, a: a.id, b: b.id, path, parts: lane(1), cls: 'residential', name: id, road: 'r', surface: 'asphalt', bridge: 'none', deck: 0, elevated: false, viaduct: false, wayIds: [1], widthSrc: 'osm', ...more }; };
  const run = (objs: any[]) => { const n = 65, hf = new Heightfield(n, 8, new Float32Array(n * n).fill(10), { base: 0, ox: 0, oz: 0 } as never), base = new Map<string, Obj>(baseLayers('').map((o) => [o.id, o])); base.set('r', { kind: 'road', id: 'r', name: '', cls: 'residential', parts: lane(1) } as never); for (const o of objs) base.set(o.id, o); const doc = new CityDoc(base, newMeta('t', 't', 't')), C = new Compiler(doc, hf); C.full(); return new Set(inspect(C, doc, [-200, -200, 200, 200], false).faults.map((f) => f.kind)); };
  const c = J('c', 0, 0), w = J('w', -90, 0), e = J('e', 90, 0), n = J('n', 0, -90), s = J('s', 0, 90), cross = [c, w, e, n, s, S('W', w, c), S('E', c, e), S('N', n, c), S('S', c, s)];
  const p = J('p', 60, -70), q = J('q', 60, 70), t = J('t', 40, 60), u = J('u', 40, 5.5), v = J('v', 80, 60), k = J('k', -90, -60), m = J('m', -40, -60), l = J('l', 5, -78), d = J('d', 9, 0), d2 = J('d2', 40, 0), ow = (dir: number) => Array(2).fill({ kind: 'lane', width: 3.5, dir }), y = J('y', 9, 70);
  const T: [string, Kind | null, any[]][] = [
    ['a clean crossing', null, cross],
    ['a road over another with no junction', 'cross', [...cross, p, q, S('X', p, q)]],
    ['a road along another', 'overlap', [...cross, J('g', 20, 4), J('h', 85, 4), S('Y', J('g', 20, 4), J('h', 85, 4))]],
    ['a dead end against a road', 'touch', [...cross, t, u, S('D', t, u)]],
    ['a corner at a point', 'kink', [...cross, k, m, l, S('K', k, l, {}, [m])]],
    ['two junctions on top of each other', 'squeezed', [c, w, e, n, s, d, y, S('W', w, c), S('M', c, d), S('E', d, e), S('N', n, c), S('Z', d, y)]],
    ['a road twice as wide past a point', 'width', [w, c, e, S('W', w, c), S('E', c, e, { parts: lane(2) })]],
    ['a short narrow stretch', 'width', [w, c, d2, e, S('W', w, c, { parts: lane(2) }), S('M', c, d2), S('E', d2, e, { parts: lane(2) })]],
    ['one-way roads head on', 'lanes', [w, c, e, S('W', w, c, { parts: ow(1) }), S('E', c, e, { parts: ow(-1) })]],
    ['lanes that shift sideways', 'lanes', [w, c, e, S('W', w, c, { parts: lane(1) }), S('E', c, e, { parts: [{ kind: 'lane', width: 3.5, dir: 1 }, { kind: 'median', width: 4, dir: 0 }, { kind: 'lane', width: 3.5, dir: -1 }] })]],
    ['the same road drawn from both ends', null, [w, c, e, S('W', w, c, { parts: lane(2) }), S('E', e, c, { parts: lane(2) })]],
    ['a road that weaves', 'wavy', [w, e, S('W', w, e, {}, [J('1', -45, 1.8), J('2', 0, -1.8), J('3', 45, 1.8)])]],
    ['a hairpin tighter than the road', 'tight', [...cross, v, J('o', 84, 60), { ...S('H', v, J('o', 84, 60)), path: [{ x: 80, z: 60, ix: 0, iz: 0, ox: 0, oz: 12, lift: 0 }, { x: 82, z: 92, ix: -2.6, iz: 0, ox: 2.6, oz: 0, lift: 0 }, { x: 84, z: 60, ix: 0, iz: 12, ox: 0, oz: 0, lift: 0 }] }]],
  ];
  let bad = 0; for (const [name, kind, objs] of T) { const F = run(objs), ok = kind ? F.has(kind) : !F.size; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${[...F].join(', ') || 'nothing found'}`); }
  // a step: a junction's surface pushed up after it is built
  { const n2 = 65, hf = new Heightfield(n2, 8, new Float32Array(n2 * n2).fill(10), { base: 0, ox: 0, oz: 0 } as never), base = new Map<string, Obj>(baseLayers('').map((o) => [o.id, o])); base.set('r', { kind: 'road', id: 'r', name: '', cls: 'residential', parts: lane(1) } as never); for (const o of cross) base.set(o.id, o as never); const doc = new CityDoc(base, newMeta('t', 't', 't')), C = new Compiler(doc, hf); C.full(); const P = (C.mesher as any).items.get('n:c').layers.asphalt.pos; for (let i = 1; i < P.length; i += 3) P[i] += 0.3; const F = inspect(C, doc, [-200, -200, 200, 200], false).faults.filter((f) => f.kind === 'step'), ok = F.length > 0 && Math.abs(F[0].size - 0.3) < 0.05; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} a junction 0.30 m too high: ${F.map((f) => f.note)[0] ?? 'nothing found'}`); }
  return bad;
}

if (!isMainThread) {
  const f = pieceFaults(workerData.city, workerData.one);
  parentPort!.on('message', (m: [number, number] | null) => { if (!m) process.exit(0); let r: unknown; try { r = f(m[0], m[1]); } catch (e) { r = { error: String((e as Error).stack) }; } parentPort!.postMessage({ at: m, r }); });
} else if (process.argv.includes('--self')) process.exit(self() ? 1 : 0);
else {
  const city = process.argv[2] ?? 'pune', one = process.argv[3]?.split(',').map(Number), M = JSON.parse(fs.readFileSync(path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), city, 'region.json'), 'utf8')), t0 = Date.now();
  const todo: [number, number][] = one ? [[one[0], one[1]]] : M.pieces.map((p: number[]) => [p[0], p[1]] as [number, number]), all: any[] = []; let roads = 0, left = todo.length; const errors: string[] = [];
  const n = Math.min(todo.length, Math.max(1, Math.min(8, os.cpus().length - 6)));
  await new Promise<void>((done) => { for (let k = 0; k < n; k++) { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { city, one: !!one } }), next = () => w.postMessage(todo.shift() ?? null); w.on('message', ({ at, r }: any) => { if (r.error) errors.push(`${at}: ${r.error}`); else { all.push(...r.places); roads += r.roads; } if (!--left) done(); next(); }); w.on('error', (e) => { errors.push(String(e)); if (!--left) done(); }); next(); } });
  // junctions too close together are a cause: with nothing wrong to see there, the place goes to the end of the list
  for (const p of all) p.quiet = p.faults.every((f: Fault) => f.kind === 'squeezed');
  const L = all.sort((a, b) => Number(a.quiet) - Number(b.quiet) || b.score - a.score || a.x - b.x || a.z - b.z), seenN = L.filter((p) => !p.quiet).length;
  const F = M.frame, ll = (x: number, z: number) => [F.lat0 - z / F.kz, F.lon0 + x / F.kx], url = (p: any) => { const [a, o] = ll(p.x, p.z); return `https://urbanplan-seven.vercel.app/map/?region=${city}&at=${a.toFixed(5)},${o.toFixed(5)},19`; };
  const out = process.env.FAULTS_OUT ?? path.join('data', 'raw', 'faults'); // (BAKE_OUT and FAULTS_OUT: a trial bake's own list) fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${city}${one ? '-' + one.join('_') : ''}.json`), JSON.stringify(L.map((p, i) => ({ rank: i + 1, url: url(p), ...p, score: r1(p.score) }))));
  // the list Fix mode walks through
  if (!one) fs.writeFileSync(path.join(out, `${city}-list.json`), JSON.stringify({ made: new Date().toISOString(), places: L.map((p) => ({ x: p.x, z: p.z, score: r1(p.score), quiet: p.quiet || undefined, kinds: [...new Set(p.faults.map((f: Fault) => f.kind))], why: Object.fromEntries([...p.faults].reverse().map((f: Fault) => [f.kind, f.note])), name: p.faults[0].names.join(' / '), cls: p.faults[0].cls, note: p.faults[0].note, n: p.faults.length })) }));
  const q = (s: unknown) => `"${String(s).replace(/"/g, '""')}"`;
  fs.writeFileSync(path.join(out, `${city}${one ? '-' + one.join('_') : ''}.csv`), '\ufeffrank,score,worst fault,what,roads,class,all faults,x,z,map\n' + L.map((p, i) => [i + 1, r1(p.score), p.faults[0].kind, q(p.faults[0].note), q(p.faults[0].names.join(' / ')), p.faults[0].cls, q(Object.entries(p.faults.reduce((a: any, f: Fault) => ((a[f.kind] = (a[f.kind] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(', ')), p.x, p.z, url(p)].join(',')).join('\n'));
  const by: Record<string, number[]> = {}; for (const p of L) for (const f of p.faults) (by[f.kind] ??= []).push(f.score);
  console.log(`${city}: ${seenN} places with faults to see (and ${L.length - seenN} where junctions are only too close) in ${((Date.now() - t0) / 1000).toFixed(0)} s`); console.table(Object.fromEntries(Object.entries(by).sort((a, b) => b[1].length - a[1].length).map(([k, v]) => [k, { faults: v.length, 'score over 40': v.filter((s) => s > 40).length }])));
  writeReport(city, L, path.join(out, `${city}${one ? '-' + one.join('_') : ''}.html`), url);
  if (errors.length) { console.log(errors.length, 'pieces failed:', errors.slice(0, 3).join('\n')); process.exitCode = 1; }
}
