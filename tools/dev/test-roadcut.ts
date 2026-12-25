// Buildings and the roads that touch them (src/build/roadcut.ts).
import { clearOfRoads, RoadIndex, roadShape } from '../../src/build/roadcut';
import { signedArea } from '../../src/build/geom';
import type { Building } from '../../src/data/tile';
let n = 0, bad = 0; const ok = (c: boolean, m: string) => { n++; if (!c) { bad++; console.log('FAIL', m); } };
const F = (...a: number[]) => new Float32Array(a), box = (x0: number, z0: number, x1: number, z1: number) => F(x0, z0, x1, z0, x1, z1, x0, z1);
const B = (outer: Float32Array, name = '', holes: Float32Array[] = []): Building => ({ outer, holes, h: 12, minH: 0, kind: 0, roof: 0, name, id: 1 });
const road = (small: boolean, hw: number, ...p: number[]) => roadShape({ line: F(...p), hw }, small), cut = (b: Building, ...r: ReturnType<typeof road>[]) => clearOfRoads(b, new RoadIndex(r));
const of = (K: Building[]) => K.reduce((a, b) => a + Math.abs(signedArea(b.outer)) - b.holes.reduce((c, h) => c + Math.abs(signedArea(h)), 0), 0), near = (a: number, b: number, t = 1) => Math.abs(a - b) < t;
const xs = (K: Building[]) => K.flatMap((b) => [...b.outer].filter((_, i) => i % 2 === 0));
const H = B(box(0, 0, 20, 20)), yard = B(box(0, 0, 40, 40), '', [box(15, 15, 25, 25)]);
ok(cut(H, road(false, 3, -10, -10, 30, -10))[0] === H, 'a road that misses it changes nothing');
ok(cut(H, road(false, 3, -2.99, -10, -2.99, 30)).length === 1, 'a road along the wall leaves it');
for (const small of [true, false]) { const K = cut(H, road(small, 4, -2, -10, -2, 30)); ok(K.length === 1 && near(of(K), 17.9 * 20) && near(Math.min(...xs(K)), 2.1, 0.02) && near(Math.max(...xs(K)), 20, 0.01), `only the strip comes off (small: ${small})`); }
{ const K = cut(yard, road(false, 4, -2, -10, -2, 50)); ok(K.length === 1 && K[0].holes.length === 1 && near(of(K), 37.9 * 40 - 100), 'the courtyard stays'); }
ok(cut(H, road(true, 3, 10, -10, 10, 30))[0] === H, 'a small lane through the middle goes under');
ok(cut(B(box(0, 0, 60, 60)), road(true, 1.5, 30, -10, 30, 30)).length === 1 && cut(B(box(0, 0, 60, 60)), road(true, 1.5, 30, -10, 30, 30))[0].outer.length === 8, 'a small lane that ends inside goes under');
{ const K = cut(B(box(0, 0, 60, 20)), road(false, 5, 30, -10, 30, 30)); ok(K.length === 2 && near(of(K), 49.8 * 20), 'a main road takes its strip and both sides stand'); }
ok(cut(B(box(0, 0, 6, 6)), road(false, 8, 3, -10, 3, 30)).length === 0, 'a hut under a main road goes');
{ const N = B(box(0, 0, 6, 6), 'Temple'); ok(cut(N, road(false, 8, 3, -10, 3, 30))[0] === N, 'one with a name never goes'); }
{ const odd = B(box(0, 0, 20, 20), '', [box(100, 0, 200, 100)]), K = cut(odd, road(false, 4, -2, -10, -2, 30)); ok(K.length === 1 && near(of(K), 17.9 * 20), 'a courtyard drawn outside its building is not a building'); }
{ const j = roadShape({ ring: box(-5, -5, 5, 5) }, false), K = cut(H, j); ok(K.length === 1 && near(of(K), 375), 'a junction takes its corner'); }
console.log(`road cuts: ${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
