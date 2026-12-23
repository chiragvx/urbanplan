// Metro stations of a baked city: finds them in the raw OpenStreetMap files, writes them with their lines, stops in order
// and connections to metro.json.gz (fixed, named elements: drawn by src/build/station.ts, not in the document), and takes the buildings that
// stand in for them out of the pieces (OSM draws a station as building=yes, which the bake turns into a tower).
//   node tools/rail/stations.mjs <pune|mumbai> [--dry]      (run at the end of tools/bake-region.ts; safe to run again)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { REGIONS, regionFrame } from '../region-config.mjs';

const id = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry');
const R = REGIONS[id], F = regionFrame(R), P = R.piece;
const raw = path.join('data', 'raw', 'region', id), out = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), id);
const r2 = (v) => Math.round(v * 100) / 100, hyp = Math.hypot;
const XML = { '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' };
const text = (s) => s.replace(/&(amp|quot|apos|lt|gt);/g, (m) => XML[m]).replace(/\u00a0/g, ' ').trim();

// ---------------- raw data: metro tracks, stops, stations, entrances, platforms ----------------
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
    if (!/railway|public_transport|station|transportation/.test(s)) continue;
    const tags = {};
    for (const m of s.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)) tags[m[1]] = text(m[2]);
    if (node) { if (tags.railway || tags.public_transport) nodes.set(eid, { id: eid, tags }); }
    else if (tags.railway || tags.public_transport || /station|transportation/.test(tags.building ?? '')) ways.set(eid, { id: eid, tags, nds: [...s.matchAll(/<nd ref="(\d+)"/g)].map((m) => m[1]) });
  }
}
const xz = (nid) => { const p = pos.get(nid); return p && F.proj(p[0], p[1]); };
const yes = (v) => !!v && v !== 'no';

// main tracks as the map draws them (OSM's own points; the scene follows the viaduct it draws, src/build/station.ts)
const LINES = {
  mumbai: [
    ['1', 'Line 1', '#2d6fb7', 'Versova|D. N. Nagar|Azad Nagar|Andheri|Western Express Highway|Chakala - J.B. Nagar|Airport Road|Marol Naka|Saki Naka|Asalpha|Jagruti Nagar|Ghatkopar'],
    ['2A', 'Line 2A', '#c9a227', 'Dahisar (East)|Anand Nagar|Kandarpada=Rushi Sankul|Mandapeshwar - I.C. Colony|Eksar|Borivali (West)|Shimpoli|Kandivali (West)|Dahanukarwadi|Valnai-Meeth Chowky|Malad (West)=Malad West|Lower Malad|Bangur Nagar|Goregaon (West)|Oshiwara|Lower Oshiwara|Andheri (West)'],
    ['2B', 'Line 2B', '#c9a227', 'Chembur|Diamond Garden|Shivaji Chowk (Chembur)|Deonar|Mankhurd|Mandale'],
    ['3', 'Line 3', '#3aa39b', 'Cuffe Parade|Vidhan Bhavan|Churchgate|Hutatma Chowk|Chhatrapati Shivaji Maharaj Terminus|Kalbadevi|Girgaon|Grant Road|Jagannath Shankar Sheth=Jagannath Shankar Sheth Metro|Mahalaxmi|Science Museum=Science Centre|Acharya Atre Chowk|Worli|Siddhivinayak Temple|Dadar|Shitala Devi Mandir|Dharavi|Bandra Kurla Complex=Bandra Kurla Complex (BKC)|Bandra Colony|Santacruz|CSMIA Domestic T1=CSMIA Domestic|Sahar Road|CSMIA International T2|Marol Naka|MIDC - Andheri|SEEPZ|Aarey JVLR'],
    ['7', 'Line 7', '#b8483e', 'Dahisar (East)|Ovaripada|Rashtriya Udyan|Devipada|Magathane|Poisar=Mahindra & Mahindra|Akurli|Kurar|Dindoshi|Aarey|Goregaon (East)|Jogeshwari (East)|Mogra|Gundavali'],
    ['7A', 'Line 7A', '#b8483e', 'Gundavali|Airport Colony'],
    ['9', 'Line 9', '#b8483e', 'Dahisar (East)|Pandurang Wadi|Miragaon|Kashigaon'],
  ],
  pune: [
    ['purple', 'Purple Line', '#7a4fa3', 'PCMC Bhavan|Sant Tukaram Nagar|Nashik Phata|Kasarwadi|Phugewadi|Dapodi|Bopodi|Khadki|Range Hills|Shivaji Nagar=Shivajinagar|District Court|Kasba Peth=कसबा पेठ|Mahatma Phule Mandai=महात्मा फुले मंदाई|Swargate'],
    ['aqua', 'Aqua Line', '#2b9fb5', 'Vanaz|Anandnagar|Paud Phata|SNDT College|Garware College|Deccan Gymkhana|Chhatrapati Sambhaji Udyan|PMC Bhavan|District Court^|Mangalwar Peth|Pune Railway Station|Ruby Hall Clinic|Bund Garden|Yerwada|Kalyani Nagar|Ramwadi'],
['pink', 'Pink Line', '#c75b8d', 'Megapolis Circle>District Court^'],
  ],
}[id] ?? [];
// lines being built and proposed, and which lines run (tools/rail/extract.mjs). A line being built whose stations are
// on the map already stands there: its viaduct goes in like the open ones. The others are only shown as plans.
const isMetroBuilding = (t) => !!t.building && (t.station === 'subway' || t.station === 'light_rail' || t.subway === 'yes' || /metro/i.test(`${t.name ?? ''} ${t.network ?? ''} ${t.operator ?? ''}`)) && (t.railway === 'station' || t.public_transport === 'station' || /station|transportation/.test(t.building));
const osm = JSON.parse(fs.readFileSync(path.join('data', 'raw', 'rail', 'osm.json'), 'utf8'));
const inside = ([x, z]) => x > F.x0 && x < F.x1 && z > F.z0 && z < F.z1;
const plans = new Map(), added = [];
const nameLine = (n) => (n ?? '').replace(/^(Mumbai|Pune) Metr\w* /i, '').replace(/^Line[- ]?(\d+\w*):.*$/i, 'Line $1').replace(/^Line 3 \((Pink|Shiv).*$/i, 'Pink Line').replace(/^Dahisar \(W\).*$/, 'Line 2B').trim();
{
  const sites = [...ways.values()].filter((w) => isMetroBuilding(w.tags)).map((w) => xz(w.nds[0])).filter(Boolean);
  const by = new Map();
  for (const w of osm.ways) {
    const st = w.tags.railway;
    if (st !== 'construction' && st !== 'proposed') continue;
    const pts = w.nds.map((k) => osm.nodes[k]).filter(Boolean).map((q) => F.proj(q[0], q[1]));
    if (!pts.some(inside)) continue;
    const n = nameLine(w.tags.name), g = by.get(n + st) ?? by.set(n + st, { name: n, st, ways: [] }).get(n + st);
    g.ways.push({ w, pts });
  }
  for (const g of by.values()) {
    const has = g.st === 'construction' && sites.filter((q) => g.ways.some((k) => k.pts.some((v, i) => i && Math.abs((q[0] - v[0]) * (k.pts[i - 1][1] - v[1]) - (q[1] - v[1]) * (k.pts[i - 1][0] - v[0])) / (hyp(k.pts[i - 1][0] - v[0], k.pts[i - 1][1] - v[1]) || 1) < 40 && hyp(q[0] - v[0], q[1] - v[1]) < hyp(k.pts[i - 1][0] - v[0], k.pts[i - 1][1] - v[1]) + 40))).length > 1;
    for (const { w, pts } of g.ways) {
      if (!has) { if (g.name && !w.tags.service) (plans.get(g.name) ?? plans.set(g.name, { name: g.name, status: g.st === 'construction' ? 'building' : 'proposed', paths: [] }).get(g.name)).paths.push(pts); continue; }
      const wid = String(w.id);
      for (const k of w.nds) if (osm.nodes[k] && !pos.has(String(k))) pos.set(String(k), osm.nodes[k]);
      ways.set(wid, { id: wid, nds: w.nds.map(String), tags: { ...w.tags, railway: 'subway', ...(w.tags.service ? {} : { service: undefined }) } });
      added.push({ w, pts });
    }
  }
}
const tracks = [];
for (const w of ways.values()) {
  const t = w.tags;
  if (!(t.railway === 'subway' || t.railway === 'light_rail') || t.service === 'yard' || t.service === 'siding' || t.service === 'spur') continue;
  const pts = w.nds.map(xz).filter(Boolean);
  if (pts.length > 1) tracks.push({ id: w.id, pts, nds: new Set(w.nds), up: yes(t.bridge) || +(t.layer ?? 0) > 0, under: yes(t.tunnel), name: t.name ?? '', service: !!t.service });
}
const onTrack = (x, z, ok = () => true, max = 60) => {
  let best = null;
  for (const t of tracks) {
    if (!ok(t)) continue;
    for (let i = 0; i + 1 < t.pts.length; i++) {
      const [ax, az] = t.pts[i], [bx, bz] = t.pts[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)), qx = ax + dx * u, qz = az + dz * u, d = hyp(qx - x, qz - z);
      if (d < max && (!best || d < best.d)) best = { d, x: qx, z: qz, yaw: Math.atan2(dz, dx), t };
    }
  }
  return best;
};

// ---------------- one station per place and line ----------------
const S = [];
const same = (a, b) => Math.abs(Math.cos(a - b)) > 0.85;
const clean = (n) => (n ?? '').replace('Savitribal', 'Savitribai').replace(/\s*\[.*?\]|\s*\((east|west)bound\)|\s*\(((aqua|pink|purple) line|line \d\w*)\)/gi, '').replace(/\bPune Railway$/, 'Pune Railway Station').replace(/\s*metro\s*(station)?$/i, '').replace(/(?<!railway)\s+station$/i, '').trim();
const latin = (s) => /[a-z]/i.test(s);
const add = (x, z, name, reach) => {
  const q = onTrack(x, z, (t) => !t.service, reach) ?? onTrack(x, z, () => true, reach);
  if (!q) return null;
  const called = (k) => !!name && k.names.includes(name);
  // (a stop is mapped per direction, often at either end of the platforms)
  let s = S.find((k) => hyp(k.x - q.x, k.z - q.z) < (called(k) ? 260 : 110) && same(k.yaw, q.yaw) && Math.abs((k.x - q.x) * -Math.sin(k.yaw) + (k.z - q.z) * Math.cos(k.yaw)) < (called(k) ? 30 : 22) && k.under === q.t.under);
  if (!s) S.push(s = { x: q.x, z: q.z, yaw: q.yaw, under: q.t.under, up: q.t.up, names: [], at: [], on: new Set(), line: '' });
  s.at.push([q.x, q.z]); s.on.add(q.t); s.up ||= q.t.up;
  if (q.t.name) s.line ||= q.t.name;
  if (name) s.names.push(name);
  s.x = s.at.reduce((a, p) => a + p[0], 0) / s.at.length; s.z = s.at.reduce((a, p) => a + p[1], 0) / s.at.length;
  return s;
};
const nameOf = (t) => clean(latin(t.name ?? '') ? t.name : t['name:en'] ?? t.name);
for (const n of nodes.values()) if (n.tags.railway === 'stop' && tracks.some((t) => t.nds.has(n.id))) { const p = xz(n.id); add(p[0], p[1], nameOf(n.tags), 5); }
// platforms say how long a station is and where its middle lies
for (const w of ways.values()) {
  if (w.tags.railway !== 'platform' && w.tags.public_transport !== 'platform') continue;
  const p = w.nds.map(xz).filter(Boolean);
  if (p.length < 2) continue;
  const cx = p.reduce((a, q) => a + q[0], 0) / p.length, cz = p.reduce((a, q) => a + q[1], 0) / p.length, q = onTrack(cx, cz, () => true, 16);
  if (!q) continue;
  const along = p.map((v) => (v[0] - q.x) * Math.cos(q.yaw) + (v[1] - q.z) * Math.sin(q.yaw)), len = Math.max(...along) - Math.min(...along);
  if (len < 50 || len > 260) continue;
  const s = S.find((k) => hyp(k.x - q.x, k.z - q.z) < 120 && Math.abs((k.x - q.x) * -Math.sin(k.yaw) + (k.z - q.z) * Math.cos(k.yaw)) < 18 && same(k.yaw, q.yaw) && k.under === q.t.under);
  const mid = (Math.max(...along) + Math.min(...along)) / 2, mx = q.x + Math.cos(q.yaw) * mid, mz = q.z + Math.sin(q.yaw) * mid;
  if (s) (s.plat ??= []).push([mx, mz, len]);
  else if (!w.tags.construction) { const k = add(mx, mz, nameOf(w.tags), 20); if (k) (k.plat ??= []).push([mx, mz, len]); }
}
// stations with a name but no stop on the track yet (lines being built)
const listed = JSON.parse(fs.readFileSync(path.join('data', 'raw', 'cities', id, 'names.json'), 'utf8')).elements.filter((e) => e.tags.railway === 'station' && e.tags.station === 'subway');
for (const e of listed) {
  const [x, z] = F.proj(e.lat, e.lon), near = S.filter((s) => hyp(s.x - x, s.z - z) < 160).sort((a, b) => hyp(a.x - x, a.z - z) - hyp(b.x - x, b.z - z))[0];
  if (near) { if (!near.names.length) near.names.push(nameOf(e.tags)); } else add(x, z, nameOf(e.tags), 45);
}
for (const w of ways.values()) if (isMetroBuilding(w.tags)) {
  const q = w.nds.map(xz).filter(Boolean), x = q.reduce((a, v) => a + v[0], 0) / q.length, z = q.reduce((a, v) => a + v[1], 0) / q.length, near = S.find((s) => hyp(s.x - x, s.z - z) < 160);
  if (near) { if (!near.names.length && w.tags.name) near.names.push(nameOf(w.tags)); } else add(x, z, nameOf(w.tags), 30);
}
for (const s of S) {
  if (s.plat) { s.x = s.plat.reduce((a, p) => a + p[0], 0) / s.plat.length; s.z = s.plat.reduce((a, p) => a + p[1], 0) / s.plat.length; }
  // the middle between the two tracks, and their direction there
  const a = onTrack(s.x, s.z, (t) => s.on.has(t), 60) ?? onTrack(s.x, s.z, (t) => t.under === s.under, 60), b = a && onTrack(a.x, a.z, (t) => t !== a.t && t.under === s.under && !t.service, 14);
  if (a) { s.yaw = a.yaw; s.x = a.x; s.z = a.z; if (b && same(b.yaw, a.yaw)) { s.x = (a.x + b.x) / 2; s.z = (a.z + b.z) / 2; } }
  s.len = Math.round(Math.min(200, Math.max(90, s.plat ? Math.max(...s.plat.map((p) => p[2])) : 140)) / 10) * 10;
  if (!s.names.length && id === 'pune' && hyp(s.x + 9319, s.z + 6011) < 200) s.names.push('Ram Nagar'); // (between NICMAR and Laxmi Nagar)
  s.name = s.names.filter(latin).sort((p, q) => s.names.filter((n) => n === q).length - s.names.filter((n) => n === p).length)[0] ?? s.names[0] ?? '';
}

// ---------------- lines: which stops, in what order, and their way along the tracks ----------------
const key = (n) => n.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
// the tracks as a graph: map nodes, and near neighbours joined (twin tracks have few crossovers)
const G = new Map(), link = (a, b, w) => { (G.get(a) ?? G.set(a, []).get(a)).push([b, w]); (G.get(b) ?? G.set(b, []).get(b)).push([a, w]); };
{
  const cell = new Map(), C = 20;
  for (const w of ways.values()) {
    if (w.tags.railway !== 'subway' && w.tags.railway !== 'light_rail') continue;
    const n = w.nds.filter((q) => pos.has(q)), slow = w.tags.service ? 1.5 : 1;
    for (let i = 0; i + 1 < n.length; i++) { const a = xz(n[i]), b = xz(n[i + 1]); link(n[i], n[i + 1], hyp(a[0] - b[0], a[1] - b[1]) * slow); }
    for (const q of n) { const p = xz(q), k = `${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`; (cell.get(k) ?? cell.set(k, []).get(k)).push([q, p]); }
  }
  for (const [k, l] of cell) { const [i, j] = k.split(',').map(Number); for (let a = 0; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [q, p] of l) for (const [q2, p2] of cell.get(`${i + a},${j + b}`) ?? []) { const d = hyp(p[0] - p2[0], p[1] - p2[1]); if (q < q2 && d < 16) link(q, q2, d * 2 + 40); } }
}
function route(a, b) {
  // (from and to the tracks at the platforms, on their own level: two lines can stand side by side, or cross)
  const near = (s) => {
    const m = new Map();
    for (const w of ways.values()) {
      if ((w.tags.railway !== 'subway' && w.tags.railway !== 'light_rail') || yes(w.tags.tunnel) !== s.under) continue;
      const n = w.nds.filter((k) => pos.has(k));
      for (let i = 0; i + 1 < n.length; i++) {
        const [ax, az] = xz(n[i]), [bx, bz] = xz(n[i + 1]), dx = bx - ax, dz = bz - az, u = Math.max(0, Math.min(1, ((s.x - ax) * dx + (s.z - az) * dz) / (dx * dx + dz * dz || 1e-9)));
        if (hyp(ax + dx * u - s.x, az + dz * u - s.z) < 20) for (const [k, x, z] of [[n[i], ax, az], [n[i + 1], bx, bz]]) m.set(k, hyp(x - s.x, z - s.z));
      }
    }
    return [...m];
  };
  const from = near(a), to = new Map(near(b)), D = new Map(from), prev = new Map(), done = new Set(), Q = from.map(([k, d]) => [d, k]);
  let end = null, best = Infinity;
  while (Q.length) {
    Q.sort((p, q) => q[0] - p[0]);
    const [d, k] = Q.pop();
    if (done.has(k)) continue;
    done.add(k);
    if (to.has(k) && d + to.get(k) < best) { best = d + to.get(k); end = k; }
    if (d > best) break;
    if (d > (hyp(a.x - b.x, a.z - b.z) + 2000) * 1.8) return null;
    for (const [n, w] of G.get(k)) if (d + w < (D.get(n) ?? Infinity)) { D.set(n, d + w); prev.set(n, k); Q.push([d + w, n]); }
  }
  if (!end) return null;
  const out = [];
  for (let k = end; k; k = prev.get(k)) out.push(xz(k));
  return [[a.x, a.z], ...out.reverse(), [b.x, b.z]];
}
const lineList = [], odd = [];
const OWN = { purple: /purple/i, aqua: /aqua/i, pink: /pink|line 3/i, '2A': /line 2/i, 7: /line 7$/i, 9: /line 9/i }; // which tracks are the line's (Pune's lines meet at stations of one name)
const pickOwn = (l, lid) => { const o = OWN[lid] ? l.filter((s) => OWN[lid].test(s.line)) : l; return o.length ? o : l; };
for (const [lid, name, color, stops] of LINES) {
  const L = { id: lid, name, color, stops: [], pts: [], km: [] };
  let last = null, order = stops;
  if (stops.includes('>')) { // every station along the track between the two
    const [a, b] = stops.split('>').map((n) => pickOwn(S.filter((s) => s.names.some((q) => key(q) === key(n)) && !(n.endsWith('^') && s.under)), lid)[0]);
    const w = a && b && route(a, b);
    if (!w) { odd.push(`${name}: no way from end to end`); continue; }
    order = S.map((s) => { let k = -1, d = 30; w.forEach((p, i) => { for (let u = 0; u < 1; u += 0.1) { const q = w[i + 1] ?? p, e = hyp(p[0] + (q[0] - p[0]) * u - s.x, p[1] + (q[1] - p[1]) * u - s.z); if (e < d) { d = e; k = i + u; } } }); return { s, k }; }).filter((q) => q.k >= 0 && !q.s.under).sort((p, q) => p.k - q.k).map((q) => q.s);
  }
  for (const n of Array.isArray(order) ? order : order.split('|')) {
    // ^: the one above ground, where an underground station has the same name
    const given = typeof n === 'object' ? n : null, up = !given && n.endsWith('^'), [show, ...alt] = given ? [given.name] : n.replace('^', '').split('='), ks = [show, ...alt].map(key);
    const c = given ?? pickOwn(S.filter((s) => s.names.some((q) => ks.includes(key(q))) && !(lid === '3' && !s.under && show !== 'Aarey JVLR') && !(lid === '1' && s.under) && !(up && s.under)), lid).sort((a, b) => last ? hyp(a.x - last.x, a.z - last.z) - hyp(b.x - last.x, b.z - last.z) : 0)[0];
    if (!c) { odd.push(`${name}: no ${show}`); continue; }
    c.name = show; (c.lines ??= []).push(lid);
    if (last) {
      const p = route(last, c), d = hyp(c.x - last.x, c.z - last.z);
      if (!p) odd.push(`${name}: no track ${last.name} - ${show} (${Math.round(d)} m)`);
      const w = p ?? [[last.x, last.z], [c.x, c.z]], km = w.reduce((a, q, i) => a + (i ? hyp(q[0] - w[i - 1][0], q[1] - w[i - 1][1]) : 0), 0);
      if (d > 3200 || km > d * 1.7 + 100) odd.push(`${name}: ${last.name} - ${show} ${Math.round(d)} m, ${Math.round(km)} m by track`);
      L.pts.push(...(L.pts.length ? w.slice(1) : w)); L.km.push(Math.round(km / 10) / 100);
    }
    L.stops.push(c); last = c;
  }
  lineList.push(L);
}
for (const s of S) s.tint = lineList.find((l) => l.id === s.lines?.[0])?.color ?? '#8a94a0';

// ---------------- the pieces: buildings and roads around each station ----------------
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
const inRing = (x, z, g) => { let c = false; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) if (g[i + 1] > z !== g[j + 1] > z && x < ((g[j] - g[i]) * (z - g[i + 1])) / (g[j + 1] - g[i + 1]) + g[i]) c = !c; return c; };
const tagged = new Set();
for (const w of ways.values()) if (isMetroBuilding(w.tags)) tagged.add(Number(w.id));
const HALF = 11; // platforms, out to their edge
const gone = [];
for (const s of S) {
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  for (const p of around(s.x, s.z, 150)) p.rings.forEach((r, q) => {
    const g = r[0];
    let near = false;
    for (let i = 0; i < g.length && !near; i += 2) near = hyp(g[i] - s.x, g[i + 1] - s.z) < 170;
    if (!near || p.drop.has(q)) return;
    const oid = p.head.bldIds[q], isTag = tagged.has(Math.abs(oid));
    // how much of it lies in the station's box, and how much of the track there it covers
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < g.length; i += 2) { x0 = Math.min(x0, g[i]); x1 = Math.max(x1, g[i]); z0 = Math.min(z0, g[i + 1]); z1 = Math.max(z1, g[i + 1]); }
    let all = 0, inside = 0;
    const st = Math.max(1, Math.min(x1 - x0, z1 - z0) / 14);
    for (let x = x0 + st / 2; x < x1; x += st) for (let z = z0 + st / 2; z < z1; z += st) if (inRing(x, z, g)) {
      all++;
      const a = (x - s.x) * c + (z - s.z) * n, o = -(x - s.x) * n + (z - s.z) * c;
      if (Math.abs(a) < s.len / 2 + 10 && Math.abs(o) < HALF) inside++;
    }
    let track = 0;
    for (let a = -s.len / 2; a <= s.len / 2; a += 4) if (inRing(s.x + c * a, s.z + n * a, g)) track++;
    const share = all ? inside / all : 0;
    const why = isTag ? 'mapped as a metro station' : !s.under && share > 0.5 ? 'in the station' : !s.under && track >= 3 ? 'across the track' : '';
    if (!why) return;
    p.drop.add(q); s.cleared = (s.cleared ?? 0) + 1;
    gone.push({ id: oid, name: p.head.bldNames[q], h: r2(p.A.bldHeight[q]), m2: Math.round(all * st * st), station: s.name, why });
  });
}
// tagged station buildings away from any station found (none may stay as a tower)
const left = [];
for (const wid of tagged) if (!gone.some((g) => Math.abs(g.id) === wid)) { const p = xz(ways.get(String(wid)).nds[0]); if (p) left.push({ id: wid, name: ways.get(String(wid)).tags.name ?? '', at: p.map(Math.round), near: r2(Math.min(...S.map((s) => hyp(s.x - p[0], s.z - p[1])))) }); }

// ---------------- free ground for the stairs ----------------
const partsW = (o) => (o.parts ?? []).reduce((a, q) => a + (q.width ?? 0), 0);
const roadsNear = (s, r) => around(s.x, s.z, r).flatMap((p) => p.head.objs.filter((o) => o.kind === 'section' && o.path.some((a) => hyp(a.x - s.x, a.z - s.z) < r + 60)));
function clear(x, z, len, wid, yaw, secs, bl) {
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
const list = [];
const entrances = [...nodes.values()].filter((n) => n.tags.railway === 'subway_entrance').map((n) => xz(n.id));
S.sort((a, b) => a.x - b.x || a.z - b.z);
for (const s of S) {
  const secs = roadsNear(s, 140), bl = around(s.x, s.z, 160).flatMap((p) => p.rings.filter((_, q) => !p.drop.has(q)).map((r) => r[0]).filter((g) => hyp(g[0] - s.x, g[1] - s.z) < 260));
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw), sid = `ms${Math.round(s.x)}_${Math.round(s.z)}`.replace(/-/g, 'm');
  if (!s.under) {
    const ex = {};
    for (const [k, e, d] of [['a1', -1, 1], ['a2', -1, -1], ['b1', 1, 1], ['b2', 1, -1]]) {
      for (let o = 13; o <= 30; o += 1) { const a = e * (s.len / 2 - 14); if (clear(s.x + c * a - n * o * d, s.z + n * a + c * o * d, 18, 4, s.yaw, secs, bl)) { ex[k] = o; break; } }
    }
    s.ex = Object.keys(ex).length;
    s.out = { id: sid, ex };
  } else {
    let at = entrances.filter((p) => hyp(p[0] - s.x, p[1] - s.z) < 260 && !S.some((k) => k !== s && k.under && hyp(p[0] - k.x, p[1] - k.z) < hyp(p[0] - s.x, p[1] - s.z)));
    s.mapped = at.length;
    // a small building drawn for an entrance gives way to it; one inside a larger building moves out to free ground
    const L = 11, W = 6, free = [];
    for (const [x, z] of at) {
      for (const p of around(x, z, 40)) p.rings.forEach((q, k) => {
        const g = q[0];
        if (p.drop.has(k) || hyp(g[0] - x, g[1] - z) > 40 || clear(x, z, L, W, s.yaw, [], [g])) return;
        let a = 0; for (let i = 0, j = g.length - 2; i < g.length; j = i, i += 2) a += (g[j] * g[i + 1] - g[i] * g[j + 1]) / 2;
        if (Math.abs(a) > 160) return;
        p.drop.add(k); bl.splice(bl.indexOf(g), 1);
        gone.push({ id: p.head.bldIds[k], name: p.head.bldNames[k], h: r2(p.A.bldHeight[k]), m2: Math.round(Math.abs(a)), station: s.name, why: 'an entrance' });
      });
      const ring = [[x, z]];
      for (let d = 2; d <= 30; d += 2) for (let k = 0; k < 16; k++) ring.push([x + d * Math.cos((k * Math.PI) / 8), z + d * Math.sin((k * Math.PI) / 8)]);
      const spot = ring.find(([px, pz]) => clear(px, pz, L, W, s.yaw, secs, bl) && !free.some((f) => hyp(f[0] - px, f[1] - pz) < 13));
      if (spot) free.push(spot);
    }
    at = free;
    if (!at.length) for (const e of [-1, 1]) for (const d of [-1, 1]) for (let o = 9; o <= 34; o += 1) { const a = e * (s.len / 2 - 20), x = s.x + c * a - n * o * d, z = s.z + n * a + c * o * d; if (clear(x, z, 12, 5, s.yaw, secs, bl)) { at.push([x, z]); break; } }
    s.ex = at.length;
    s.out = { id: sid, ent: at.map((p) => [r2(p[0]), r2(p[1])]) };
  }
}

// changing trains: metro stations of other lines close by, and the railway's
const rail = JSON.parse(fs.readFileSync(path.join('data', 'raw', 'cities', id, 'names.json'), 'utf8')).elements.filter((e) => /^(station|halt)$/.test(e.tags.railway) && !['subway', 'monorail', 'light_rail'].includes(e.tags.station))
  .map((e) => ({ name: clean(latin(e.tags.name) ? e.tags.name : e.tags['name:en'] ?? e.tags.name), p: F.proj(e.lat, e.lon) }));
for (const s of S) {
  const metro = S.filter((k) => k !== s && k.lines && hyp(k.x - s.x, k.z - s.z) < 420 && k.lines.some((l) => !s.lines?.includes(l))).map((k) => k.out.id);
  const trains = [...new Set(rail.filter((r) => hyp(r.p[0] - s.x, r.p[1] - s.z) < 350).map((r) => r.name))];
  list.push({ id: s.out.id, name: s.name, x: r2(s.x), z: r2(s.z), rot: Math.round(s.yaw * 1e4) / 1e4, len: s.len, under: s.under ? 1 : 0, lines: s.lines ?? [], ...(!s.lines && nameLine(s.line) ? { track: nameLine(s.line) } : {}), tint: s.tint, ...(s.out.ex ? { ex: s.out.ex } : {}), ...(s.out.ent ? { ent: s.out.ent } : {}), ...(metro.length ? { metro } : {}), ...(trains.length ? { rail: trains } : {}) });
}
/** Points left out where the line stays within `tol` m. */
const thin = (p, tol) => { if (p.length < 3) return p; const a = p[0], b = p[p.length - 1], L = hyp(b[0] - a[0], b[1] - a[1]) || 1e-9; let m = 0, k = 0; for (let i = 1; i < p.length - 1; i++) { const d = Math.abs((p[i][0] - a[0]) * (b[1] - a[1]) - (p[i][1] - a[1]) * (b[0] - a[0])) / L; if (d > m) { m = d; k = i; } } return m <= tol ? [a, b] : [...thin(p.slice(0, k + 1), tol).slice(0, -1), ...thin(p.slice(k), tol)]; };
// (a line runs when the map has its train route)
const open = (l) => osm.routes.some((q) => q.tags.name.startsWith(l.name.replace('Line 2A', 'Line 2 ')));
const file = { v: 1, plans: [...plans.values()].map((g) => ({ name: g.name, status: g.status, paths: g.paths.map((q) => thin(q, 4).flatMap((v) => v.map(Math.round))) })), lines: lineList.filter((l) => l.stops.length > 1).map((l) => ({ id: l.id, name: l.name, color: l.color, open: open(l) ? 1 : 0, stops: l.stops.map((s) => s.out.id), km: l.km, pts: thin(l.pts, 3).flatMap((p) => p.map((v) => Math.round(v * 10) / 10)) })), stations: list };

// ---------------- write ----------------
if (!dry) {
  fs.writeFileSync(path.join(out, 'metro.json.gz'), zlib.gzipSync(JSON.stringify(file), { level: 9 }));
  const rf = path.join(out, 'region.json'), M = JSON.parse(fs.readFileSync(rf));
  for (const p of cache.values()) if (p?.drop.size) {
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
  M.metro = true;
  // viaducts of lines being built, curves eased (Chaikin), as the bake's own metro lines
  if (added.length) {
    const gf = path.join(out, 'global.json.gz'), GL = JSON.parse(zlib.gunzipSync(fs.readFileSync(gf))), have = new Set(GL.lines.map((l) => l.id));
    const ease = (q) => { for (let k = 0; k < 2; k++) { const o = [q[0]]; for (let i = 0; i + 1 < q.length; i++) { const a = q[i], b = q[i + 1], L = hyp(b[0] - a[0], b[1] - a[1]), c = Math.min(0.25, 15 / (L || 1)); o.push([a[0] + (b[0] - a[0]) * c, a[1] + (b[1] - a[1]) * c], [b[0] - (b[0] - a[0]) * c, b[1] - (b[1] - a[1]) * c]); } o.push(q[q.length - 1]); q = o; } return q; };
    for (const { w, pts } of added) if (!have.has('rl' + w.id)) {
      const up = yes(w.tags.bridge) || +(w.tags.layer ?? 0) > 0, tun = yes(w.tags.tunnel);
      GL.lines.push({ kind: 'line', id: 'rl' + w.id, layer: 'metro', pts: ease(pts).flatMap((q) => [r2(q[0]), r2(q[1])]), depth: tun ? 14 : up ? -9 : 0, size: 9, name: '', props: { bridge: up ? 1 : 0, tunnel: tun ? 1 : 0, service: w.tags.service ? 1 : 0 } });
    }
    fs.writeFileSync(gf, zlib.gzipSync(JSON.stringify(GL), { level: 9 }));
  }
  fs.writeFileSync(rf, JSON.stringify(M));
}
const up = S.filter((s) => !s.under);
console.log(`${id}: ${S.length} metro stations (${up.length} above ground, ${S.length - up.length} underground), ${file.lines.length} lines; ${gone.length} buildings taken out${dry ? ' (dry run)' : ''}`);
fs.mkdirSync(path.join('data', 'raw', 'rail'), { recursive: true });
// (a run on cleaned pieces finds little or nothing to take out: the earlier runs' list is kept)
const log = path.join('data', 'raw', 'rail', `${id}.json`), before = !dry && fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')).gone.filter((g) => !gone.some((q) => q.id === g.id)) : [];
if (gone.length || dry) fs.writeFileSync(path.join('data', 'raw', 'rail', `${id}${dry ? '.dry' : ''}.json`), JSON.stringify({ stations: S.map(({ at, plat, on, out: o, ...s }) => s), lines: file.lines.map((l) => [l.name, l.km]), odd, plans: file.plans.map((g) => [g.name, g.status, g.paths.length]), open: file.lines.map((l) => l.open), added: added.length, gone: [...before, ...gone], left }, null, 1));
