// Underpasses (tools/roads/underpass.ts) in the real cities: each stays in one piece with the junctions at its ends, has
// its roof and flags as its depth says, is the same road in every piece that holds it, and starts from the ground.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { levelFlags } from '../../src/doc/ops';
import type { JunctionObj, SectionObj } from '../../src/doc/types';

let bad = 0; const ok = (c: boolean, m: string) => { console.log(`${c ? 'ok  ' : 'FAIL'} ${m}`); if (!c) bad++; };
for (const city of ['mumbai', 'pune']) {
  const dir = path.join('public', 'regions', city, 'p'); if (!fs.existsSync(dir)) { console.log(`${city} isn’t baked: skipped`); continue; }
  const S = new Map<string, SectionObj>(), J = new Map<string, JunctionObj>(), differ = new Set<string>();
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) for (const o of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString()).objs) {
    const M = o.kind === 'section' ? S : o.kind === 'junction' ? J : null; if (!M) continue;
    const was = M.get(o.id); if (was && JSON.stringify(was) !== JSON.stringify(o)) differ.add(o.id); M.set(o.id, o);
  }
  const low = [...S.values()].filter((s) => s.path.some((p) => (p.lift ?? 0) < -0.25)), at = (id: string) => J.get(id)?.lift ?? 0;
  ok(low.length > 20, `${city}: ${low.length} stretches of road run below the ground`);
  const apart = low.filter((s) => Math.abs((s.path[0].lift ?? 0) - at(s.a)) > 0.05 || Math.abs((s.path[s.path.length - 1].lift ?? 0) - at(s.b)) > 0.05);
  ok(!apart.length, `${city}: each meets its junctions at their height${apart.length ? ': ' + apart.map((s) => s.id).join(', ') : ''}`);
  const off = low.filter((s) => { const f = levelFlags(s.path.map((p) => p.lift ?? 0)); return !!f.tunnel !== !!s.tunnel || !!f.elevated !== !!s.elevated; });
  ok(!off.length, `${city}: each is marked as what its depth makes it${off.length ? ': ' + off.map((s) => s.id).join(', ') : ''}`);
  const torn = [...low.map((s) => s.id), ...low.flatMap((s) => [s.a, s.b])].filter((id) => differ.has(id));
  ok(!torn.length, `${city}: each is the same in every piece${torn.length ? ': ' + torn.join(', ') : ''}`);
  // a junction below the ground takes every road at it down
  const sunk = new Set([...J.values()].filter((j) => j.lift < -0.25).map((j) => j.id)), flat = [...S.values()].filter((s) => (sunk.has(s.a) && (s.path[0].lift ?? 0) > -0.2) || (sunk.has(s.b) && (s.path[s.path.length - 1].lift ?? 0) > -0.2));
  ok(!flat.length, `${city}: no road at a sunk junction stays on the ground${flat.length ? ': ' + flat.map((s) => s.id).join(', ') : ''}`);
}
if (bad) { console.log(`${bad} failed`); process.exit(1); }
