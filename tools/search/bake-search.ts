// The search file of each city: every named locality, road, building, station and bus stop with where it is, from the baked
// map (public/regions/<city>) → public/regions/<city>/search.json.gz. Run after bake:region: npm run bake:search
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as PLACES from '../places/places.config';
import type { SearchFile } from '../../src/search/find';
import { plain } from '../../src/search/find';
import { heart, type Airport, type Part } from '../../src/build/airfield';

type Row = SearchFile['rows'][number];
const gz = (f: string) => JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'));
const r0 = Math.round;
const placeOf = (p: Part): [number, number] => (p.x !== undefined ? [p.x, p.z!] : heart(p.r!));
const CONFIG: Record<string, PLACES.PlaceConfig[]> = { pune: PLACES.PUNE, mumbai: PLACES.MUMBAI };

for (const { id } of JSON.parse(fs.readFileSync('public/regions/index.json', 'utf8')).regions as { id: string }[]) {
  const dir = `public/regions/${id}/`, M = JSON.parse(fs.readFileSync(dir + 'region.json', 'utf8')), F = M.frame, B = M.bounds;
  const xz = (lat: number, lon: number): [number, number] => [(lon - F.lon0) * F.kx, -(lat - F.lat0) * F.kz];
  const inside = (x: number, z: number) => x > B[0] && x < B[2] && z > B[1] && z < B[3];

  // localities: OpenStreetMap's place names where fetched, the site's own places, the DP report's localities
  const areas: Row[] = [];
  const addArea = (aid: string, name: string, alt: string[], lat: number, lon: number, size: number) => {
    const [x, z] = xz(lat, lon);
    if (!inside(x, z)) return;
    const same = areas.find((a) => plain(a[2]) === plain(name) && Math.hypot(a[4] - x, a[5] - z) < 2500);
    if (same) { for (const n of alt) if (!same[3].includes(n) && n !== same[2]) same[3].push(n); return; }
    areas.push([0, aid, name, [...new Set(alt)].filter((n) => n !== name), r0(x), r0(z), size, '']);
  };
  for (const p of CONFIG[id] ?? []) addArea(`p:${p.slug}`, p.name, p.aka ?? [], p.lat, p.lon, p.r * 1.4);
  // (names.json: tools/search/names.mjs; places.json: the older Overpass fetch)
  const stations: Row[] = [], metroIds = new Set<string>();
  for (const file of ['places.json', 'names.json'].map((n) => `data/raw/cities/${id}/${n}`)) if (fs.existsSync(file)) for (const e of JSON.parse(fs.readFileSync(file, 'utf8')).elements) {
    const t = e.tags ?? {}, at = e.center ?? e, name = t['name:en'] ?? t.name;
    if (!t.name || at.lat === undefined) continue;
    const alt = [...new Set([t.name, t['name:mr'], t.alt_name].filter((n) => n && n !== name))] as string[];
    if (t.place) addArea(`${e.type[0]}${e.id}`, name, alt, at.lat, at.lon, 700);
    else if (t.railway) {
      if (t.station === 'subway') metroIds.add(`n${e.id}`);
      const [x, z] = xz(at.lat, at.lon), full = /station|terminus/i.test(name) ? name : `${name} Station`;
      if (inside(x, z) && !stations.some((s) => s[2] === full && Math.hypot(s[4] - x, s[5] - z) < 600)) stations.push([3, `n${e.id}`, full, alt, r0(x), r0(z), 300, '']);
    }
  }
  // the metro's own stations take the place of the map's (one per station, on its track, opening its card)
  if (fs.existsSync(dir + 'metro.json.gz')) for (const m of gz(dir + 'metro.json.gz').stations as { id: string; name: string; x: number; z: number; lines: string[] }[]) {
    if (!m.name) continue;
    const bare = (n: string) => plain(n.replace(/ (metro )?station$/i, '')), alt = new Set<string>();
    for (let i = stations.length - 1; i >= 0; i--) if (metroIds.has(stations[i][1]) && Math.hypot(stations[i][4] - m.x, stations[i][5] - m.z) < 260) { for (const n of [stations[i][2], ...stations[i][3]]) if (bare(n) !== bare(m.name)) alt.add(n); stations.splice(i, 1); }
    stations.push([3, m.id, `${m.name} Metro Station`, [...alt], r0(m.x), r0(m.z), 200, '']);
  }
  // the railway's too
  if (fs.existsSync(dir + 'railway.json.gz')) for (const m of gz(dir + 'railway.json.gz').stations as { id: string; name: string; alt?: string[]; x: number; z: number; len: number }[]) {
    const bare = (n: string) => plain(n.replace(/\s*\(.*?\)/g, '').replace(/ (railway )?station$/i, '')), mine = new Set([m.name, ...(m.alt ?? [])].map(bare)), alt = new Set<string>(m.alt ?? []);
    for (let i = stations.length - 1; i >= 0; i--) if (stations[i][1].startsWith('n') && !metroIds.has(stations[i][1]) && Math.hypot(stations[i][4] - m.x, stations[i][5] - m.z) < 1500 && [stations[i][2], ...stations[i][3]].some((n) => mine.has(bare(n)))) { for (const n of stations[i][3]) alt.add(n); stations.splice(i, 1); }
    stations.push([3, m.id, /terminus|csmt/i.test(m.name) ? m.name : `${m.name} Railway Station`, [...alt].filter((n) => n !== m.name), r0(m.x), r0(m.z), 300, '']);
  }
  // airports, by all the names they go by (opening their card)
  if (fs.existsSync(dir + 'airport.json.gz')) for (const a of gz(dir + 'airport.json.gz').airports as { id: string; name: string; full: string; iata?: string; icao: string; alt: string[]; x: number; z: number }[])
    areas.push([0, `air:${a.id}`, a.name, [...new Set([a.full, ...a.alt, a.icao, 'Airport'])].filter((n) => n !== a.name), r0(a.x), r0(a.z), 3200, '']);
  if (id === 'pune') for (const a of JSON.parse(fs.readFileSync('src/site/dpreport/generated/areas.json', 'utf8')).areas) addArea(`d:${a.slug}`, a.name, [], a.lat, a.lon, 700);

  const near = (x: number, z: number) => {
    let best = '', d = 3000;
    for (const a of areas) { const k = Math.hypot(a[4] - x, a[5] - z); if (k < d) { d = k; best = a[2]; } }
    return best;
  };

  const roadName = new Map<string, string>();
  for (const o of gz(dir + 'global.json.gz').roads) if (o.name) roadName.set(o.id, o.name);
  const parts = new Map<string, { x: number; z: number; road: string; len: number; aka?: string }[]>();
  const blds: { id: number; name: string; x: number; z: number; size: number }[] = [], stops: Row[] = stations.map((s) => [3, s[1], s[2], s[3], s[4], s[5], s[6], near(s[4], s[5])]);
  const seen = new Set<string>();
  for (const f of fs.readdirSync(dir + 'p').filter((n) => n.endsWith('.json.gz'))) {
    const h = gz(`${dir}p/${f}`), bin = zlib.gunzipSync(fs.readFileSync(`${dir}p/${f.replace('.json.gz', '.bin.gz')}`));
    const S = (name: string, C: typeof Float32Array | typeof Uint32Array) => {
      const s = h.sections.find((q: { name: string }) => q.name === name);
      return s ? new C(bin.buffer.slice(bin.byteOffset + s.offset, bin.byteOffset + s.offset + s.length * 4)) : new C(0);
    };
    for (const o of h.objs) {
      if (o.kind !== 'section' || seen.has(o.id)) continue; // (a section reaching two pieces is in both)
      seen.add(o.id);
      const name = roadName.get(o.road) ?? o.name;
      if (!name) continue;
      const p = o.path[Math.floor(o.path.length / 2)], q = o.path[0], e = o.path[o.path.length - 1];
      const l = parts.get(name) ?? [];
      l.push({ x: o.path.length > 2 ? p.x : (q.x + e.x) / 2, z: o.path.length > 2 ? p.z : (q.z + e.z) / 2, road: o.road, len: Math.hypot(e.x - q.x, e.z - q.z), ...(o.aka ? { aka: o.aka } : {}) });
      parts.set(name, l);
    }
    const P = S('bldPts', Float32Array), poly = S('bldPoly', Uint32Array), rs = S('bldRingStart', Uint32Array), rc = S('bldRingCount', Uint32Array);
    h.bldNames.forEach((name: string, k: number) => {
      // (block numbers — "C-34/35" — are no use without their society)
      if (!name || !/[\p{L}\p{M}]{3}/u.test(name)) return;
      const ring = poly[k * 2];
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = rs[ring]; i < rs[ring] + rc[ring]; i++) { x0 = Math.min(x0, P[i * 2]); x1 = Math.max(x1, P[i * 2]); z0 = Math.min(z0, P[i * 2 + 1]); z1 = Math.max(z1, P[i * 2 + 1]); }
      blds.push({ id: h.bldIds[k], name: name.trim(), x: (x0 + x1) / 2, z: (z0 + z1) / 2, size: Math.max(x1 - x0, z1 - z0) });
    });
    const bs = S('busStops', Float32Array);
    h.busStopNames.forEach((name: string, k: number) => {
      const x = bs[k * 2], z = bs[k * 2 + 1];
      // (the two sides of the road are one stop)
      if (name && !stops.some((s) => s[2] === name && Math.hypot(s[4] - x, s[5] - z) < 250)) stops.push([3, `b${r0(x)}_${r0(z)}`, name, [], r0(x), r0(z), 120, near(x, z)]);
    });
  }

  // a road is its name's sections within 400 m of one another: two "1st Lane"s across town stay two
  const LABEL = new Map((CONFIG[id] ?? []).flatMap((p) => (p.roads ?? []).flatMap((r) => (typeof r === 'string' ? [] : [[r.osm, r.label] as const]))));
  const roads: Row[] = [];
  for (const [name, list] of parts) {
    const left = new Set(list);
    for (const first of list) {
      if (!left.delete(first)) continue;
      const group = [first];
      for (let i = 0; i < group.length; i++) for (const o of left) if (Math.hypot(o.x - group[i].x, o.z - group[i].z) < 400 + (o.len + group[i].len) / 2) { left.delete(o); group.push(o); }
      const cx = group.reduce((a, o) => a + o.x, 0) / group.length, cz = group.reduce((a, o) => a + o.z, 0) / group.length;
      // the point on the road nearest its middle
      const at = group.reduce((a, o) => (Math.hypot(o.x - cx, o.z - cz) < Math.hypot(a.x - cx, a.z - cz) ? o : a));
      const reach = Math.max(...group.map((o) => Math.hypot(o.x - at.x, o.z - at.z) + o.len / 2)) * 2;
      const ids = [...new Set(group.map((o) => o.road).filter(Boolean))], label = LABEL.get(name);
      const alt = [...new Set([...(label ? [label] : []), ...group.flatMap((o) => (o.aka && plain(o.aka) !== plain(name) ? [o.aka] : []))])];
      roads.push([1, ids[0] ?? `r:${plain(name)}`, name, alt, r0(at.x), r0(at.z), r0(reach), near(at.x, at.z), ids]);
    }
  }
  // one entry for a name on several blocks standing together (the largest)
  const buildings: Row[] = [], named = new Map<string, Row[]>();
  for (const b of blds.sort((a, c) => c.size - a.size)) {
    const l = named.get(b.name) ?? [];
    if (l.some((o) => Math.hypot(o[4] - b.x, o[5] - b.z) < 200)) continue;
    const row: Row = [2, `w${b.id}`, b.name, [], r0(b.x * 10) / 10, r0(b.z * 10) / 10, r0(b.size), near(b.x, b.z)];
    l.push(row); named.set(b.name, l); buildings.push(row);
  }
  // an airport's own buildings: terminals, towers, hangars with a name
  if (fs.existsSync(dir + 'airport.json.gz')) for (const a of gz(dir + 'airport.json.gz').airports as Airport[]) for (const p of a.parts) if (p.k === 'terminal' || p.k === 'tower' || (p.k === 'hangar' && p.name !== 'Hangar')) {
    const [x, z] = placeOf(p); buildings.push([2, `air:${a.id}/${p.id}`, p.name, p.name.includes('Juhu') ? [] : [`${a.name} ${p.name}`], r0(x), r0(z), 300, a.name]);
  }
  const out: SearchFile = { v: 1, city: id, rev: M.fingerprint, rows: [...areas, ...roads, ...buildings, ...stops] };
  const buf = zlib.gzipSync(JSON.stringify(out), { level: 9 });
  fs.writeFileSync(dir + 'search.json.gz', buf);
  console.log(`${id}: ${areas.length} areas, ${roads.length} roads, ${buildings.length} buildings, ${stops.length} stations and stops, ${(buf.length / 1024).toFixed(0)} kB`);
}
