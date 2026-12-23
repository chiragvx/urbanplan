// Finding by name: spelling, short forms, order. Run by npm test.
import { far, finder, latLon, plain, score, type Item } from '../../src/search/find';
import { likelyHeight } from '../../src/data/heights';
import { buildingHeight } from '../osm-features.mjs';
let bad = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) bad++; };
const it = (kind: Item['kind'], name: string, x = 0, alt: string[] = []): Item => ({ kind, id: name + x, name, alt, x, z: 0, size: 50, near: '' });
ok(plain('M.G. Rd') === 'mg road', 'M.G. Rd reads as mg road');
ok(plain('कात्रज') === 'कात्रज', 'Marathi keeps its vowel signs');
ok(score('north main road', 'main') === 2 && score('north main road', 'mian') === -1, 'a word inside a name; short words need the right letters');
const find = finder([it('area', 'Kothrud', 9000), it('road', 'Kothrud Depot Road', 500), it('road', 'MG Road', 8000), it('road', 'MG Road', 100), it('building', 'Phoenix Marketcity'), it('road', 'Gopal Krushna Gokhale Path', 0, ['FC Road'])]);
const top = (q: string) => find(q, [0, 0])[0]?.hits[0];
ok(top('kothrud')?.kind === 'area', 'the locality itself before a road named after it');
ok(top('mg rd')?.x === 100, 'of two with one name, the closer');
ok(top('fc road')?.name === 'Gopal Krushna Gokhale Path', 'found by the name people use');
ok(top('market phoenix')?.kind === 'building', 'words in any order');
ok(top('kothurd')?.name === 'Kothrud', 'two letters swapped still finds it');
ok(find('k', [0, 0]).length === 0 && find('zzzz', [0, 0]).length === 0, 'one letter or nonsense: nothing');
ok(latLon('18.5362, 73.8940')?.[1] === 73.894 && latLon('MG Road') === null, 'coordinates');
ok(far(432) === '430 m' && far(1240) === '1.2 km' && far(12400) === '12 km', 'distances');
{
  // the viewer tells a guessed height from a mapped one by working the guess out again
  let same = true;
  for (let id = 1e6; id < 1e6 + 3000; id++) for (const [kind, area] of [[id % 9, 100], [id % 9, 900], [id % 9, 4000]]) if (Math.abs(buildingHeight(id, {}, kind, area).h - likelyHeight(id, kind, area)) > 1e-9) same = false;
  ok(same, 'a guessed height is the bake’s own guess');
}
if (bad) { console.error(`${bad} search checks failed`); process.exit(1); }
console.log('all search checks passed');
