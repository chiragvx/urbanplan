// A road's typical width for the pages (tools/places/width.ts).   npm test
import assert from 'node:assert/strict';
import { findBorrowed, typical, type Piece } from '../places/width';
const lane = (dir: number) => ({ kind: 'lane', width: 3.5, dir }) as any;
const piece = (dirs: number[], len: number, reserve?: number, back = false): Piece => ({ s: { parts: dirs.map(lane), ...(reserve ? { reserve } : {}) } as any, pts: back ? [len, 0, 0, 0] : [0, 0, len, 0], len });
let n = 0; const t = (name: string, f: () => void) => { f(); n++; console.log('ok', name); };
t('a road mostly whole takes its width and lanes from its whole pieces', () => { const r = typical([piece([1, 1, -1, -1], 600), piece([1, 1], 500)], 'pune'); assert.equal(r.w, 14); assert.equal(r.min, 14); assert.equal(r.lanes, 4); assert.equal(r.oneway, undefined); });
t('two halves are a pair, each its own width', () => { const r = typical([piece([1, 1], 500), piece([1, 1], 500, undefined, true)], 'pune'); assert.equal(r.w, 7); assert.equal(r.oneway, 'pair'); });
t('Mumbai: halves measured by the city are the whole road, without a half\'s lanes', () => { const r = typical([piece([1, 1], 500, 40), piece([1, 1], 500, 40, true)], 'mumbai'); assert.equal(r.w, 40); assert.ok(r.whole); assert.equal(r.oneway, undefined); assert.equal(r.lanes, undefined); });
t('Mumbai: a road drawn at its measured width keeps its lanes', () => { const r = typical([piece([1, 1, -1, -1], 500, 15)], 'mumbai'); assert.equal(r.w, 15); assert.equal(r.lanes, 4); });
t('Pune: the plan\'s width never passes for today\'s', () => { const r = typical([piece([1, -1], 500, 30)], 'pune'); assert.equal(r.w, 7); assert.equal(r.whole, undefined); });
t('Mumbai: a service road keeps its own width, not the highway\'s beside it', () => {
  const side = piece([1, 1], 500, 60), main = piece([1, 1, 1, 1], 500, 60); Object.assign(side.s, { id: 'side', cls: 'secondary', name: 'Side Road' }); Object.assign(main.s, { id: 'main', cls: 'trunk', name: 'Highway' }); main.pts = [0, 15, 500, 15];
  assert.equal(findBorrowed([side, main]), 1); assert.equal(typical([side], 'mumbai').w, 7); assert.equal(typical([main], 'mumbai').w, 60);
});
console.log(n, 'passed');
