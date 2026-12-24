// Metro and monorail from the regional OpenStreetMap file (Geofabrik .osm.pbf): tracks open, being built and proposed,
// and the lines' route relations (stops in order), the suburban railway's too. The city extracts (tools/fetch-region.mjs) hold open tracks only.
//   node tools/rail/extract.mjs            ->  data/raw/rail/osm.json      (a few protobuf fields, decoded here; 4 workers)
//   node tools/rail/extract.mjs airport    ->  data/raw/airport/osm.json   (runways, taxiways, aprons, stands, hangars … instead)
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

const PBF = 'data/raw/region/western-zone.osm.pbf', URBAN = /^(subway|light_rail|monorail)$/, SUBURBAN = /suburban|\bMEMU\b/i, AIR = process.argv[2] === 'airport' || !!workerData?.air;
let p = 0;
const varint = (b) => { let c = b[p++], v = c & 127, m = 128; while (c & 128) { c = b[p++]; v += (c & 127) * m; m *= 128; } return v; };
const zig = (v) => (v % 2 ? -(v + 1) / 2 : v / 2);
function* fields(b) {
  let at = 0;
  while (at < b.length) {
    p = at; const k = varint(b), t = k & 7; let v;
    if (t === 0) v = varint(b); else if (t === 2) { const n = varint(b); v = b.subarray(p, p + n); p += n; } else p += t === 1 ? 8 : 4;
    at = p; yield [k >>> 3, v];
  }
}
const packed = (b) => { const o = []; p = 0; while (p < b.length) o.push(varint(b)); return o; };
const deltas = (b) => { const o = []; let v = 0; p = 0; while (p < b.length) o.push((v += zig(varint(b)))); return o; };
function block(fd, at, n) {
  const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, at);
  const B = Object.fromEntries(fields(b)), data = B[3] ? zlib.inflateSync(B[3]) : B[1], o = { strings: [], groups: [], gran: 100, lat0: 0, lon0: 0 };
  for (const [f, v] of fields(data)) { if (f === 1) for (const [, s] of fields(v)) o.strings.push(s); else if (f === 2) o.groups.push(v); else if (f === 17) o.gran = v; else if (f === 19) o.lat0 = v; else if (f === 20) o.lon0 = v; }
  return o;
}
function ways(fd, list) {
  const out = { ways: [], routes: [] };
  for (const [at, n] of list) {
    const B = block(fd, at, n), rail = B.strings.findIndex((s) => s.toString() === (AIR ? 'aeroway' : 'railway')), rt = B.strings.findIndex((s) => s.toString() === 'route');
    if (rail < 0 && rt < 0) continue;
    for (const g of B.groups) for (const [f, v] of fields(g)) {
      if (f !== 3 && f !== 4) continue;
      const E = Object.fromEntries(fields(v)); if (!E[2]) continue;
      const k = packed(E[2]); if (!k.includes(f === 3 ? rail : rt)) continue;
      const u = packed(E[3]), tags = Object.fromEntries(k.map((q, i) => [B.strings[q].toString(), B.strings[u[i]].toString()]));
      if (f === 3 && AIR) out.ways.push({ id: E[1], tags, nds: deltas(E[8]) });
      else if (f === 3 && (URBAN.test(tags.railway) || (/^(construction|proposed)$/.test(tags.railway) && (URBAN.test(tags[tags.railway]) || URBAN.test(tags[tags.railway + ':railway']))))) out.ways.push({ id: E[1], tags, nds: deltas(E[8]) });
      if (f === 4 && !AIR && (URBAN.test(tags.route) || (tags.route === 'train' && SUBURBAN.test(`${tags.network ?? ''} ${tags.ref ?? ''}`)))) { const r = packed(E[8]), t = packed(E[10]); out.routes.push({ id: E[1], tags, members: deltas(E[9]).map((id, i) => [t[i], id, B.strings[r[i]].toString()]) }); }
    }
  }
  return out;
}
function nodes(fd, list, want) {
  const out = {};
  for (const [at, n] of list) {
    const B = block(fd, at, n);
    for (const g of B.groups) for (const [f, v] of fields(g)) {
      if (f !== 2) continue;
      const D = Object.fromEntries(fields(v)), ids = deltas(D[1]);
      const hit = []; for (let i = 0; i < ids.length; i++) if (want.has(ids[i])) hit.push(i);
      if (!hit.length) continue;
      const la = deltas(D[8]), lo = deltas(D[9]);
      let names = null;
      if (D[10]) { names = {}; const kv = packed(D[10]); let i = 0; for (let k = 0; k < kv.length; k++) { if (!kv[k]) { i++; continue; } const key = B.strings[kv[k]].toString(); if (key === 'name' || key === 'name:en') (names[i] ??= {})[key] = B.strings[kv[k + 1]].toString(); k++; } }
      for (const i of hit) out[ids[i]] = [(B.lat0 + B.gran * la[i]) * 1e-9, (B.lon0 + B.gran * lo[i]) * 1e-9, ...(names?.[i] ? [names[i]['name:en'] ?? names[i].name] : [])];
    }
  }
  return out;
}
if (!isMainThread) {
  const fd = fs.openSync(PBF, 'r');
  parentPort.on('message', ({ job, list, want }) => parentPort.postMessage(job === 'ways' ? ways(fd, list) : nodes(fd, list, new Set(want))));
} else {
  const fd = fs.openSync(PBF, 'r'), size = fs.fstatSync(fd).size, blobs = [];
  for (let at = 0; at < size;) { const h = Buffer.alloc(4); fs.readSync(fd, h, 0, 4, at); const hl = h.readUInt32BE(0), hb = Buffer.alloc(hl); fs.readSync(fd, hb, 0, hl, at + 4); const H = Object.fromEntries(fields(hb)); if (H[1].toString() === 'OSMData') blobs.push([at + 4 + hl, H[3]]); at += 4 + hl + H[3]; }
  const N = 4, W = Array.from({ length: N }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { air: AIR } }));
  const all = (job, want) => Promise.all(W.map((w, i) => new Promise((ok, no) => { w.once('message', ok); w.once('error', no); w.postMessage({ job, want, list: blobs.filter((_, k) => k % N === i) }); })));
  const a = await all('ways'), osm = { ways: a.flatMap((x) => x.ways), routes: a.flatMap((x) => x.routes) };
  const want = new Set([...osm.ways.flatMap((w) => w.nds), ...osm.routes.flatMap((r) => r.members.filter((m) => m[0] === 0).map((m) => m[1]))]);
  osm.nodes = Object.assign({}, ...(await all('nodes', [...want])));
  for (const w of W) await w.terminate();
  const dir = AIR ? 'data/raw/airport' : 'data/raw/rail';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/osm.json`, JSON.stringify(osm));
  console.log(`${osm.ways.length} ways, ${osm.routes.length} routes, ${Object.keys(osm.nodes).length} of ${want.size} nodes`);
}
