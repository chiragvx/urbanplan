// Localities and railway stations of each city from the regional OpenStreetMap file (Geofabrik .osm.pbf), for
// tools/search/bake-search.ts.  node tools/search/names.mjs  ->  data/raw/cities/<id>/names.json
// Only nodes are read, so this decodes the few protobuf fields it needs itself.
import fs from 'node:fs';
import zlib from 'node:zlib';
const PBF = process.argv[2] ?? 'data/raw/region/western-zone.osm.pbf';
const PLACE = new Set(['suburb', 'neighbourhood', 'quarter', 'town', 'village', 'locality', 'hamlet']);
const KEEP = ['name', 'name:en', 'name:mr', 'alt_name', 'place', 'railway', 'station'];
const cities = JSON.parse(fs.readFileSync('public/regions/index.json', 'utf8')).regions.map(({ id }) => {
  const { frame: f, bounds: b } = JSON.parse(fs.readFileSync(`public/regions/${id}/region.json`, 'utf8'));
  return { id, w: f.lon0 + b[0] / f.kx, s: f.lat0 - b[3] / f.kz, e: f.lon0 + b[2] / f.kx, n: f.lat0 - b[1] / f.kz, out: [] };
});
let p = 0;
const varint = (b) => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
const zig = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);
/** [field, bytes or number] of a message */
function* fields(b) {
  let at = 0;
  while (at < b.length) {
    p = at; const k = varint(b), t = k & 7;
    let v;
    if (t === 0) v = varint(b); else if (t === 2) { const n = varint(b); v = b.subarray(p, p + n); p += n; } else p += t === 1 ? 8 : 4;
    at = p;
    yield [Math.floor(k / 8), v];
  }
}
const deltas = (b) => { const o = []; let v = 0; p = 0; while (p < b.length) o.push((v += zig(varint(b)))); return o; };
const fd = fs.openSync(PBF, 'r'), size = fs.fstatSync(fd).size;
const read = (at, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, at); return b; };
for (let at = 0; at < size;) {
  const hl = read(at, 4).readUInt32BE(0), H = Object.fromEntries(fields(read(at + 4, hl))), blob = at + 4 + hl;
  at = blob + H[3];
  if (H[1].toString() !== 'OSMData') continue;
  const B = Object.fromEntries(fields(read(blob, H[3]))), data = B[3] ? zlib.inflateSync(B[3]) : B[1];
  const strings = [], groups = []; let gran = 100, lat0 = 0, lon0 = 0;
  for (const [f, v] of fields(data)) {
    if (f === 1) for (const [, s] of fields(v)) strings.push(s);
    else if (f === 2) groups.push(v); else if (f === 17) gran = v; else if (f === 19) lat0 = v; else if (f === 20) lon0 = v;
  }
  for (const g of groups) for (const [f, dense] of fields(g)) {
    if (f !== 2) continue;
    const D = Object.fromEntries(fields(dense));
    if (!D[10]) continue;
    const kv = []; p = 0; while (p < D[10].length) kv.push(varint(D[10]));
    let i = 0, ids, lats, lons;
    for (let k = 0; k < kv.length; i++) {
      const from = k; while (kv[k]) k += 2;
      if (k > from) {
        let tags = null;
        for (let q = from; q < k; q += 2) { const key = strings[kv[q]].toString(); if (KEEP.includes(key)) (tags ??= {})[key] = strings[kv[q + 1]].toString(); }
        if (tags?.name && (PLACE.has(tags.place) || tags.railway === 'station' || tags.railway === 'halt')) {
          ids ??= deltas(D[1]); lats ??= deltas(D[8]); lons ??= deltas(D[9]);
          const lat = (lat0 + gran * lats[i]) * 1e-9, lon = (lon0 + gran * lons[i]) * 1e-9;
          for (const c of cities) if (lon > c.w && lon < c.e && lat > c.s && lat < c.n) c.out.push({ type: 'node', id: ids[i], lat, lon, tags });
        }
      }
      k++;
    }
  }
}
for (const c of cities) {
  fs.mkdirSync(`data/raw/cities/${c.id}`, { recursive: true });
  fs.writeFileSync(`data/raw/cities/${c.id}/names.json`, JSON.stringify({ elements: c.out }));
  console.log(c.id, c.out.length, 'names,', c.out.filter((e) => e.tags.railway).length, 'stations');
}
