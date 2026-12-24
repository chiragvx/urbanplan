// Put the fixes made by hand back into a city, or check they're there (tools/roads/fixes.ts).
import fs from 'node:fs';
import path from 'node:path';
import { fixedIds, restore } from './fixes';
const check = process.argv.includes('--check'), dir = process.env.BAKE_OUT ?? path.join('public', 'regions');
const cities = process.argv.slice(2).filter((a) => !a.startsWith('-'));
for (const c of cities.length ? cities : fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, 'region.json')))) {
  const n = fixedIds(c).size, { off, lost } = restore(c, !check);
  console.log(`${c}: ${n} roads and junctions fixed by hand, ${off.length ? `${off.length} ${check ? 'overwritten' : `put back${lost.length ? ` but ${lost.length} not (their junctions are gone): ${lost.slice(0, 5).join(', ')}` : ''}`}` : 'all in place'}`);
  if ((check && off.length) || lost.length) process.exitCode = 1;
}
