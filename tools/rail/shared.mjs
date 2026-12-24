// What the station tools share (tools/rail/stations.mjs: metro, tools/rail/railway.mjs: railway): the city's raw
// OpenStreetMap files, its baked pieces with their buildings (read, take out, lower, write back) and small geometry.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export const r2 = (v) => Math.round(v * 100) / 100, hyp = Math.hypot;
export const latin = (s) => /[a-z]/i.test(s);
const XML = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
const text = (s) => s.replace(/&(amp|quot|apos|lt|gt);/g, (m) => XML[m]).replace(/\u00a0/g, ' ').trim();

/** Points, and the tagged nodes and ways to do with stations (`more`: a test for others to keep, `also`: text those carry). */
export function readRaw(raw, more = () => false, also = null) {
  const pos = new Map(), nodes = new Map(), ways = new Map();
  for (const f of fs.readdirSync(raw).filter((n) => /^c_.*\.osm$/.test(n))) {
    let buf = '';
    for (const line of fs.readFileSync(path.join(raw, f), 'utf8').split('\n')) {
      const s = buf ? buf + line : line.trimStart();
      const node = s.startsWith('<node '), way = s.startsWith('<way ');
      if (!node && !way) continue;
      // (an element can run over several lines)
      if (!/^<[^>]*\/>\s*$/.test(s) && !s.includes(node ? '</node>' : '</way>')) { buf = s; continue; }
      buf = '';
      const eid = /id="(\d+)"/.exec(s)[1];
      if (node && !pos.has(eid)) { const la = / lat="([-\d.]+)"/.exec(s), lo = / lon="([-\d.]+)"/.exec(s); if (la) pos.set(eid, [+la[1], +lo[1]]); }
      if (!/railway|public_transport|station|transportation|"bridge"/.test(s) && !also?.test(s)) continue;
      const tags = {};
      for (const m of s.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[m[1]] = text(m[2]);
      if (node) { if (tags.railway || tags.public_transport || (also && more(tags))) nodes.set(eid, { id: eid, tags }); }
      else if (tags.railway || tags.public_transport || more(tags) || /station|transportation/.test(tags.building ?? '')) ways.set(eid, { id: eid, tags, nds: [...s.matchAll(/<nd ref="(\d+)"/g)].map((m) => m[1]) });
    }
  }
  return { pos, nodes, ways };
}

/** The baked pieces of a city, read as needed; `save` writes those with buildings to drop or changed (`touched`). */
export function pieces(out, P) {
  const cache = new Map();
  const TYPES = { Float32Array, Uint32Array, Uint16Array, Uint8Array };
  function piece(i, j) {
    const k = `${i}_${j}`;
    if (cache.has(k)) return cache.get(k);
    const base = path.join(out, 'p', k);
    if (!fs.existsSync(base + '.bin.gz')) { cache.set(k, null); return null; }
    const head = JSON.parse(zlib.gunzipSync(fs.readFileSync(base + '.json.gz'))), b = zlib.gunzipSync(fs.readFileSync(base + '.bin.gz'));
    const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), A = {};
    for (const s of head.sections) A[s.name] = new TYPES[s.type](ab, s.offset, s.length);
    const rings = head.bldIds.map((_, q) => { const r0 = A.bldPoly[q * 2], n = A.bldPoly[q * 2 + 1]; return Array.from({ length: n }, (_, r) => { const st = A.bldRingStart[r0 + r], c = A.bldRingCount[r0 + r]; return A.bldPts.slice(st * 2, (st + c) * 2); }); });
    const p = { k, base, head, A, rings, drop: new Set() };
    cache.set(k, p);
    return p;
  }
  const around = (x, z, r) => { const l = []; for (let j = Math.floor((z - r) / P); j <= Math.floor((z + r) / P); j++) for (let i = Math.floor((x - r) / P); i <= Math.floor((x + r) / P); i++) { const p = piece(i, j); if (p) l.push(p); } return l; };
  const roadsNear = (s, r) => around(s.x, s.z, r).flatMap((p) => p.head.objs.filter((o) => o.kind === 'section' && o.path.some((a) => hyp(a.x - s.x, a.z - s.z) < r + 60)));
  function save(M) {
    for (const p of cache.values()) if (p?.drop.size || p?.touched) {
      const keep = p.rings.map((_, q) => q).filter((q) => !p.drop.has(q)), pts = [], poly = [], start = [], count = [];
      for (const q of keep) { poly.push(start.length, p.rings[q].length); for (const g of p.rings[q]) { start.push(pts.length / 2); count.push(g.length / 2); for (const v of g) pts.push(v); } }
      const pick = (a) => a.constructor.from(keep, (q) => a[q]);
      Object.assign(p.A, { bldPts: new Float32Array(pts), bldPoly: new Uint32Array(poly), bldRingStart: new Uint32Array(start), bldRingCount: new Uint32Array(count), bldHeight: pick(p.A.bldHeight), bldMinHeight: pick(p.A.bldMinHeight), bldKind: pick(p.A.bldKind), bldRoof: pick(p.A.bldRoof) });
      let len = 0; const parts = [];
      p.head.sections = p.head.sections.map((s) => { const a = p.A[s.name], pad = (4 - (len % 4)) % 4; if (pad) { parts.push(Buffer.alloc(pad)); len += pad; } const e = { ...s, offset: len, length: a.length }; parts.push(Buffer.from(a.buffer, a.byteOffset, a.byteLength)); len += a.byteLength; return e; });
      p.head.bldIds = keep.map((q) => p.head.bldIds[q]); p.head.bldNames = keep.map((q) => p.head.bldNames[q]);
      fs.writeFileSync(p.base + '.bin.gz', zlib.gzipSync(Buffer.concat(parts), { level: 9 }));
      fs.writeFileSync(p.base + '.json.gz', zlib.gzipSync(JSON.stringify(p.head), { level: 9 }));
      const e = M.pieces.find((q) => q[0] === p.head.i && q[1] === p.head.j); if (e) e[2] -= p.drop.size;
      M.counts.buildings -= p.drop.size;
    }
  }
  return { around, roadsNear, save };
}

export const inRing = (x, z, g) => { let c = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
const partsW = (o) => (o.parts ?? []).reduce((a, q) => a + (q.width ?? 0), 0);
/** Free of buildings `bl` and roads `secs`: a box of len × wid turned by yaw. */
export function clear(x, z, len, wid, yaw, secs, bl) {
  const c = Math.cos(yaw), n = Math.sin(yaw);
  // (a building can be smaller than it, or cross it: its walls are walked too)
  for (const g of bl) for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) {
    if (hyp(g[i] - x, g[i + 1] - z) > 300) break;
    const L = hyp(g[i] - g[j], g[i + 1] - g[j + 1]), k = Math.max(1, Math.ceil(L / 2));
    for (let q = 0; q < k; q++) { const px = g[j] + ((g[i] - g[j]) * q) / k - x, pz = g[j + 1] + ((g[i + 1] - g[j + 1]) * q) / k - z; if (Math.abs(px * c + pz * n) < len / 2 && Math.abs(pz * c - px * n) < wid / 2) return false; }
  }
  for (const a of [-len / 2, 0, len / 2]) for (const o of [-wid / 2, wid / 2]) {
    const px = x + c * a - n * o, pz = z + n * a + c * o;
    for (const g of bl) if (inRing(px, pz, g)) return false;
    for (const q of secs) {
      const h = partsW(q) / 2 - 1.5; // a stair may take the back of the footpath
      for (let i = 0; i + 1 < q.path.length; i++) {
        const A = q.path[i], B = q.path[i + 1], dx = B.x - A.x, dz = B.z - A.z, L2 = dx * dx + dz * dz || 1e-9, u = Math.max(0, Math.min(1, ((px - A.x) * dx + (pz - A.z) * dz) / L2));
        if (hyp(A.x + dx * u - px, A.z + dz * u - pz) < h) return false;
      }
    }
  }
  return true;
}

/** Points left out where the line stays within `tol` m. */
export const thin = (p, tol) => { if (p.length < 3) return p; const a = p[0], b = p[p.length - 1], L = hyp(b[0] - a[0], b[1] - a[1]) || 1e-9; let m = 0, k = 0; for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((p[i][0] - a[0]) * (b[1] - a[1]) - (p[i][1] - a[1]) * (b[0] - a[0])) / L; if (d > m) { m = d; k = i; } } return m <= tol ? [a, b] : [...thin(p.slice(0, k + 1), tol).slice(0, -1), ...thin(p.slice(k), tol)]; };
