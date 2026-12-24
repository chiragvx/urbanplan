// A city's roads a window at a time, as the editor has them, for scripts that change roads in bulk (underpass.ts, ramps.ts).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { CityDoc } from '../../src/doc/doc';
import { Compiler } from '../../src/doc/compile';
import { Heightfield } from '../../src/geo/heightfield';
import { newMeta } from '../../src/doc/format';
import { baseLayers } from '../../src/doc/base';
import { parsePiece, windowPieces, windowTile, type Piece, type RegionManifest } from '../../src/data/region';
import type { Obj, SectionObj } from '../../src/doc/types';

export type P2 = [number, number];
const hyp = Math.hypot;

export function openCity(city: string) {
  const dir = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), city), M: RegionManifest = JSON.parse(fs.readFileSync(path.join(dir, 'region.json'), 'utf8'));
  const G = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'global.json.gz'))).toString());
  const cache = new Map<string, Piece>();
  const piece = (i: number, j: number) => { const k = `${i}_${j}`; let p = cache.get(k); if (!p) { if (cache.size > 40) cache.delete(cache.keys().next().value!); const b = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.bin.gz'))); p = parsePiece({ json: zlib.gunzipSync(fs.readFileSync(path.join(dir, 'p', k + '.json.gz'))).toString(), bin: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }, i, j); cache.set(k, p); } return p; };
  function windowOf(i: number, j: number, box: number[]) {
    const list = windowPieces(M, i, j), T = windowTile(M, i, j, new Map(list.map(([a, b]) => [`${a}_${b}`, piece(a, b)])));
    const hf = new Heightfield(T.terrain.n, T.terrain.cell, T.terrain.heights, { base: M.base, ox: T.ox, oz: T.oz });
    const base = new Map<string, Obj>(); for (const o of [...G.roads, ...baseLayers('')]) base.set(o.id, o);
    const secs: SectionObj[] = [], js = new Map<string, Obj>();
    for (const [a, b] of list) for (const o of piece(a, b).objs) if (o.kind === 'junction') js.set(o.id, o); else if (o.kind === 'section' && !base.has(o.id)) { const X = o.path.map((q) => q.x), Z = o.path.map((q) => q.z); if (Math.max(...X) > box[0] && Math.min(...X) < box[2] && Math.max(...Z) > box[1] && Math.min(...Z) < box[3]) { base.set(o.id, o); secs.push(o); } }
    for (const s of secs) for (const k of [s.a, s.b]) base.set(k, js.get(k)!);
    const doc = new CityDoc(base, newMeta(M.id, M.fingerprint, 'roads')), C = new Compiler(doc, hf); C.full();
    return { doc, C, hf };
  }
  return { dir, M, G, piece, windowOf };
}

export const width = (s: SectionObj) => s.parts.reduce((n, p) => n + p.width, 0) / 2;
export const nearest = (L: P2[], x: number, z: number) => { let d = Infinity; for (let i = 1; i < L.length; i++) { const [a, b] = [L[i - 1], L[i]], dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, hyp(a[0] + dx * t - x, a[1] + dz * t - z)); } return d; };
export const cut = (a: P2, b: P2, p: P2, q: P2) => { const rx = b[0] - a[0], rz = b[1] - a[1], sx = q[0] - p[0], sz = q[1] - p[1], D = rx * sz - rz * sx; if (!D) return null; const t = ((p[0] - a[0]) * sz - (p[1] - a[1]) * sx) / D, u = ((p[0] - a[0]) * rz - (p[1] - a[1]) * rx) / D; return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null; };
