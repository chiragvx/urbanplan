// What roads do to buildings, as the viewer does it (src/build/roadcut.ts), over a whole city: how many are cut, go or have
// a road under them. A window at a time.  node tools/dev/buildings.mjs [pune] [mumbai]   (npm run roads:buildings)
import fs from 'node:fs';
import path from 'node:path';
import { openCity } from '../window';
import { clearOfRoads, RoadIndex, shapesOf } from '../../../src/build/roadcut';
import { signedArea } from '../../../src/build/geom';

for (const city of process.argv.slice(2).filter((a) => !a.startsWith('-')).concat(process.argv.length > 2 ? [] : ['pune', 'mumbai'])) {
  const W = openCity(city), P = W.M.piece, n: Record<string, number> = { buildings: 0, whole: 0, cut: 0, 'in parts': 0, gone: 0, 'named gone': 0, 'cut by a quarter or more': 0 }, gone: unknown[] = [], by = { 'main roads': 0, 'main junctions': 0, 'small roads': 0, any: 0 }; let ms = 0, lost = 0, area = 0;
  for (const [i, j] of W.M.pieces as unknown as [number, number][]) {
    const T = W.piece(i, j); if (!T.buildings.length) continue;
    const { doc, C } = W.windowOf(i, j, [i * P - 80, j * P - 80, (i + 1) * P + 80, (j + 1) * P + 80]);
    const t0 = performance.now(), all = shapesOf(C, doc), ix = new RoadIndex(all), per = { 'main roads': new RoadIndex(all.filter((s) => !s.small && s.line)), 'main junctions': new RoadIndex(all.filter((s) => !s.small && s.ring)), 'small roads': new RoadIndex(all.filter((s) => s.small)) };
    for (const b of T.buildings as any[]) {
      const B = { ...b, outer: new Float32Array(b.outer), holes: (b.holes ?? []).map((h: number[]) => new Float32Array(h)), name: b.name ?? '' };
      const K = clearOfRoads(B, ix), of = (x: any) => Math.abs(signedArea(x.outer)) - x.holes.reduce((a: number, h: Float32Array) => a + Math.abs(signedArea(h)), 0), a0 = of(B), a1 = K.reduce((a, k) => a + of(k), 0);
      if (!(K.length === 1 && K[0] === B)) { by.any++; for (const k of ['main roads', 'main junctions', 'small roads'] as const) { const Q = clearOfRoads(B, per[k]); if (!(Q.length === 1 && Q[0] === B)) by[k]++; } }
      n.buildings++; if (a0 > 0) { area += a0; lost += Math.max(0, a0 - a1); }
      if (!K.length) { n.gone++; gone.push([Math.round(a0), B.name, Math.round(B.outer[0]), Math.round(B.outer[1])]); if (B.name) n['named gone']++; } else if (K.length === 1 && K[0] === B) n.whole++; else { n.cut++; if (K.length > 1) n['in parts']++; if (a1 < 0.75 * a0) n['cut by a quarter or more']++; }
    }
    ms += performance.now() - t0;
  }
  console.log(city, 'touched by', JSON.stringify(by));
  console.log(city, n, `ground lost ${(100 * lost / area).toFixed(2)}%, ${(ms * 1000 / n.buildings).toFixed(0)} µs a building`); console.log('  biggest gone', JSON.stringify((gone as any[]).sort((a, b) => b[0] - a[0]).slice(0, 8)));
  fs.writeFileSync(path.join('data', 'raw', 'roads', 'measure', `buildings-${city}.json`), JSON.stringify(n));
}
