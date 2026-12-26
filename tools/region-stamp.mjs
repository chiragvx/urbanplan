// The numbers each city goes by (public/regions/index.json and region.json: road pieces, junctions, roads, buildings, and
// the day its base map last changed), taken from its files after roads were joined, removed or edited.   npm run bake:stamp
import fs from 'node:fs';
import zlib from 'node:zlib';
const file = 'public/regions/index.json', I = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const r of I.regions) {
  const dir = `public/regions/${r.id}/`, M = JSON.parse(fs.readFileSync(dir + 'region.json', 'utf8')), S = new Map(), J = new Set(); let buildings = 0;
  for (const f of fs.readdirSync(dir + 'p')) if (f.endsWith('.json.gz')) {
    const h = JSON.parse(zlib.gunzipSync(fs.readFileSync(dir + 'p/' + f)).toString('utf8')); buildings += h.bldIds.length;
    for (const o of h.objs) if (o.kind === 'section') S.set(o.id, o.road); else if (o.kind === 'junction') J.add(o.id);
  }
  const roads = new Set(S.values()).size;
  // (the day changes only when the roads did: their fingerprint)
  if (M.stamped !== M.fingerprint) { M.baked = new Date().toISOString(); M.stamped = M.fingerprint; }
  M.counts = { sections: S.size, junctions: J.size, roads, buildings }; r.counts = { sections: S.size, roads, buildings }; r.baked = M.baked;
  fs.writeFileSync(dir + 'region.json', JSON.stringify(M)); console.log(r.id, r.baked.slice(0, 10), M.counts);
}
fs.writeFileSync(file, JSON.stringify(I));
