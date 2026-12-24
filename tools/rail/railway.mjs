// Railway stations of a baked city: real platforms and footbridges from the raw OpenStreetMap files, cut into sections
// that src/build/railstation.ts builds its bays on, with the lines that stop there, to railway.json.gz (fixed, named
// elements, not in the document). Buildings drawn over platforms and tracks are taken out of the pieces, and station
// buildings beside them that were only guessed tall are brought down.
//   node tools/rail/railway.mjs <pune|mumbai> [--dry]      (run at the end of tools/bake-region.ts, after stations.mjs; safe to run again)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { REGIONS, regionFrame } from '../region-config.mjs';
import { clear, hyp, inRing, latin, pieces, r2, readRaw, thin } from './shared.mjs';

const id = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry');
const R = REGIONS[id], F = regionFrame(R), P = R.piece;
const raw = path.join('data', 'raw', 'region', id), out = path.join(process.env.BAKE_OUT ?? path.join('public', 'regions'), id);
const gz = (f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(out, f))));
const yes = (v) => !!v && v !== 'no', foot = (t) => /^(footway|path|pedestrian)$/.test(t.highway ?? '') && yes(t.bridge);
const overRoad = (t) => yes(t.bridge) && /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|busway)/.test(t.highway ?? '');
const { pos, nodes, ways } = readRaw(raw, (t) => foot(t) || overRoad(t));
const xz = (n) => { const p = pos.get(n); return p && F.proj(p[0], p[1]); };
const osm = JSON.parse(fs.readFileSync(path.join('data', 'raw', 'rail', 'osm.json'), 'utf8'));
const inside = ([x, z]) => x > F.x0 && x < F.x1 && z > F.z0 && z < F.z1;
const STEP = 10, EDGE = 1.7; // sections along a platform; platform edge from a track's centre (m)

// Lines: the map's train routes (`osm`: one that stops everywhere; `fast`: one that doesn't), or stops by name.
const LINES = {
  mumbai: [
    { id: 'W', name: 'Western Line', color: '#dcb928', osm: 11511060, fast: 11094509, ends: ['Churchgate', 'Virar'] },
    { id: 'C', name: 'Central Line', color: '#d6453f', osm: 11491271, fast: 9953730, ends: ['Mumbai CSMT', 'Kalyan'] },
    { id: 'H', name: 'Harbour Line', color: '#5563c4', osm: 8130328, ends: ['Mumbai CSMT', 'Panvel'] },
    { id: 'HG', name: 'Harbour Line (Goregaon)', color: '#5563c4', osm: 9623798, ends: ['Mumbai CSMT', 'Goregaon'] },
    { id: 'T', name: 'Trans-Harbour Line', color: '#9560cf', osm: 11511942, ends: ['Thane', 'Panvel'] },
    { id: 'U', name: 'Uran Line', color: '#e58a35', osm: 11512075, ends: ['Nerul', 'Uran'] },
  ],
  pune: [
    { id: 'L', name: 'Pune – Lonavala local', color: '#4fa06c', osm: 2309678, ends: ['Pune Junction', 'Lonavala'] },
    { id: 'D', name: 'Pune – Daund railway', color: '#b9853f', stops: ['Pune Junction', 'Hadapsar', 'Manjari Budruk', 'Loni'], way: /Daund/, ends: ['Pune Junction', 'Daund'] },
    { id: 'M', name: 'Pune – Miraj railway', color: '#8f7ac2', stops: ['Pune Junction', 'Ghorpadi', 'Saswad Road', 'Phursungi'], way: /Miraj/, ends: ['Pune Junction', 'Miraj'] },
  ],
}[id] ?? [];
const AKA = { 'Santa Cruz': 'Santacruz', 'Vadala Road': 'Wadala Road', 'Uran City': 'Uran', 'Mahim Junction': 'Mahim', Ghorpuri: 'Ghorpadi', CSMT: 'Mumbai CSMT', 'Sasvad Road': 'Saswad Road', "King's Circle": 'King’s Circle' };
const canon = (n) => { const s = (n ?? '').replace(/\s*\(.*?\)/g, '').replace(/\s+(railway\s+)?station$/i, '').trim(); return AKA[s] ?? s; };
const nameOf = (t) => (latin(t.name ?? '') ? t.name : t['name:en'] ?? t.name ?? '');

// ---------------- tracks as the map draws them ----------------
const CELL = 40, grid = { rail: new Map(), metro: new Map() };
for (const l of gz('global.json.gz').lines) if (l.kind === 'line' && grid[l.layer] && (l.layer === 'rail' || l.depth <= 3)) { // (Churchgate's tracks run under its building, mapped as a tunnel)
  const main = !l.props.service, up = l.props.bridge === 1;
  for (let i = 0; i + 3 < l.pts.length; i += 2) {
    const s = [l.pts[i], l.pts[i + 1], l.pts[i + 2], l.pts[i + 3], main, up], n = Math.max(1, Math.ceil(hyp(s[2] - s[0], s[3] - s[1]) / 20)), seen = new Set();
    for (let k = 0; k <= n; k++) { const q = `${Math.floor((s[0] + ((s[2] - s[0]) * k) / n) / CELL)},${Math.floor((s[1] + ((s[3] - s[1]) * k) / n) / CELL)}`; if (!seen.has(q)) { seen.add(q); (grid[l.layer].get(q) ?? grid[l.layer].set(q, []).get(q)).push(s); } }
  }
}
const segs = (layer, x, z, r) => { const o = new Set(); for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) for (const s of grid[layer].get(`${i},${j}`) ?? []) o.add(s); return [...o]; };
const onTrack = (x, z, layer = 'rail', max = 60, main = false) => {
  let best = null;
  for (const s of segs(layer, x, z, max)) { if (main && !s[4]) continue; const dx = s[2] - s[0], dz = s[3] - s[1], u = Math.max(0, Math.min(1, ((x - s[0]) * dx + (z - s[1]) * dz) / (dx * dx + dz * dz || 1e-9))), qx = s[0] + dx * u, qz = s[1] + dz * u, d = hyp(qx - x, qz - z); if (d < max && (!best || d < best.d)) best = { d, x: qx, z: qz, yaw: Math.atan2(dz, dx) }; }
  return best;
};
/** Where tracks cross a line through a point, along (nx, nz), within r m. */
const crossings = (x, z, nx, nz, r, main = false, up = null) => {
  const o = [];
  for (const s of segs('rail', x, z, r)) {
    if ((main && !s[4]) || (up !== null && s[5] !== up)) continue;
    const a = (s[0] - x) * -nz + (s[1] - z) * nx, b = (s[2] - x) * -nz + (s[3] - z) * nx;
    if (a > 0 === b > 0) continue;
    const u = a / (a - b), q = (s[0] + (s[2] - s[0]) * u - x) * nx + (s[1] + (s[3] - s[1]) * u - z) * nz;
    if (Math.abs(q) <= r) o.push(q);
  }
  return o.sort((p, q) => p - q);
};

// ---------------- platforms: sections [x, z, half width] and the sides trains stop at ----------------
/** Sections kept clear of the tracks and brought up to those beside them; the longest run that has room. */
function fit(S, up = null) {
  const runs = [[]], side = [0, 0];
  S.forEach((s, i) => {
    const a = S[Math.max(0, i - 1)], b = S[Math.min(S.length - 1, i + 1)], L = hyp(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L;
    let lo = -s[2], hi = s[2], l = 0, r = 0;
    for (const o of crossings(s[0], s[1], nx, nz, s[2] + 5, false, up)) { if (o < 0 && o + EDGE > lo - 2.6) { lo = Math.max(o + EDGE, Math.min(lo, o + EDGE)); l = 1; } if (o >= 0 && o - EDGE < hi + 2.6 && !r) { hi = o - EDGE; r = 1; } }
    if (hi - lo < 2) { runs.push([]); return; }
    const m = (lo + hi) / 2;
    runs[runs.length - 1].push([s[0] + nx * m, s[1] + nz * m, (hi - lo) / 2, l, r]);
  });
  const best = runs.sort((a, b) => b.length - a.length)[0];
  // (a width that jumps from one section to the next is evened out)
  for (let k = 0; k < 2; k++) for (let i = 1; i + 1 < best.length; i++) best[i][2] = Math.min(best[i][2], (best[i - 1][2] + best[i + 1][2]) / 2 + 0.6);
  // (and a kink: its ends let go, else the middle eased over)
  const turn = (i) => { const a = best[i - 1], b = best[i], c = best[i + 1], p = Math.atan2(b[1] - a[1], b[0] - a[0]), q = Math.atan2(c[1] - b[1], c[0] - b[0]); return Math.abs(((q - p + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); };
  while (best.length > 6 && turn(1) > 0.25) best.shift();
  while (best.length > 6 && turn(best.length - 2) > 0.25) best.pop();
  for (let k = 0; k < 6; k++) for (let i = 1; i + 1 < best.length; i++) if (turn(i) > 0.2) { const a = best[i - 1], b = best[i + 1]; best[i][0] = (a[0] + b[0]) / 2; best[i][1] = (a[1] + b[1]) / 2; best[i][2] = Math.min(best[i][2], a[2], b[2]); }
  for (const s of best) { side[0] += s[3]; side[1] += s[4]; }
  return best.length < 5 ? null : { secs: best.map((s) => s.slice(0, 3)), side: (side[0] > best.length * 0.4 ? 1 : 0) | (side[1] > best.length * 0.4 ? 2 : 0) };
}
/** Tracks on a viaduct beside or under a platform. */
const crossUp = (S) => S.some((s) => segs('rail', s[0], s[1], 12).some((k) => k[5]));
const plats = [], skipped = [];
for (const w of ways.values()) {
  const t = w.tags;
  if (!(t.railway === 'platform' || (t.public_transport === 'platform' && t.train === 'yes')) || yes(t.subway) || yes(t.monorail) || t.construction) continue;
  let g = w.nds.map(xz).filter(Boolean);
  if (g.length < 2) continue;
  const closed = w.nds[0] === w.nds[w.nds.length - 1] && g.length > 3;
  let far = [0, 0, 0];
  for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) { const d = hyp(g[i][0] - g[j][0], g[i][1] - g[j][1]); if (d > far[0]) far = [d, i, j]; }
  const len = far[0], A = g[far[1]], c = (g[far[2]][0] - A[0]) / len, n = (g[far[2]][1] - A[1]) / len, mid = [A[0] + c * len / 2, A[1] + n * len / 2];
  if (len < 60 || !inside(mid)) continue;
  const near = g.map((q) => onTrack(q[0], q[1], 'rail', 14)).filter(Boolean), m = onTrack(mid[0], mid[1], 'metro', 14), r = onTrack(mid[0], mid[1], 'rail', 25);
  if (near.length < g.length * 0.4 || (m && (!r || m.d < r.d))) { skipped.push([w.id, nameOf(t), Math.round(len)]); continue; }
  const N = Math.max(5, Math.round(len / STEP)), S = [];
  if (!closed) { // drawn as a line: 6 m wide, or what the tracks leave
    const cum = [0]; for (let i = 1; i < g.length; i++) cum.push(cum[i - 1] + hyp(g[i][0] - g[i - 1][0], g[i][1] - g[i - 1][1]));
    for (let k = 0; k <= N; k++) { const d = (cum[cum.length - 1] * k) / N; let i = 1; while (i < g.length - 1 && cum[i] < d) i++; const u = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); S.push([g[i - 1][0] + (g[i][0] - g[i - 1][0]) * u, g[i - 1][1] + (g[i][1] - g[i - 1][1]) * u, 3]); }
  } else {
    let was = null;
    for (let k = 0; k <= N; k++) {
      const a = Math.min(len - 0.6, Math.max(0.6, (len * k) / N)), o = [];
      for (let i = 0; i + 1 < g.length; i++) { const p = (g[i][0] - A[0]) * c + (g[i][1] - A[1]) * n, q = (g[i + 1][0] - A[0]) * c + (g[i + 1][1] - A[1]) * n; if (p > a === q > a) continue; const u = (a - p) / (q - p), x = g[i][0] + (g[i + 1][0] - g[i][0]) * u, z = g[i][1] + (g[i + 1][1] - g[i][1]) * u; o.push(-(x - A[0]) * n + (z - A[1]) * c); }
      o.sort((p, q) => p - q);
      const iv = []; for (let i = 0; i + 1 < o.length; i += 2) { const l = iv[iv.length - 1]; if (l && o[i] - l[1] < 3) l[1] = o[i + 1]; else iv.push([o[i], o[i + 1]]); }
      const b = iv.sort((p, q) => (q[1] - q[0] - (was === null ? 0 : Math.abs((q[0] + q[1]) / 2 - was) * 2)) - (p[1] - p[0] - (was === null ? 0 : Math.abs((p[0] + p[1]) / 2 - was) * 2)))[0];
      if (!b) continue;
      was = (b[0] + b[1]) / 2; S.push([A[0] + c * a - n * was, A[1] + n * a + c * was, Math.max(1, (b[1] - b[0]) / 2)]);
    }
  }
  // (over other tracks: only those on its own level count)
  const high = +(t.layer ?? 0) > 0 || yes(t.bridge), ups = crossUp(S), up = high && ups ? true : ups ? false : null, p = S.length > 4 && fit(S, up);
  if (p && Math.max(...p.secs.map((q) => q[2])) > 16) skipped.push([w.id, nameOf(t), Math.round(len), 'a concourse']);
  else if (p) plats.push({ ...p, up: up === true, name: nameOf(t), ref: t.ref ?? '', id: w.id }); else skipped.push([w.id, nameOf(t), Math.round(len), 'no room']);
}

// ---------------- stations: the map's names, and the platforms at each ----------------
const S = [];
const seed = (p, name) => {
  const n = canon(name);
  if (!n || !latin(n) || !inside(p) || !onTrack(p[0], p[1], 'rail', 70)) return;
  let s = S.find((q) => q.name === n && q.at.some((k) => hyp(k[0] - p[0], k[1] - p[1]) < 900));
  if (!s) S.push(s = { name: n, at: [], plats: [], alt: new Set() });
  s.at.push(p); if (name !== n) s.alt.add(name);
};
for (const e of JSON.parse(fs.readFileSync(path.join('data', 'raw', 'cities', id, 'names.json'), 'utf8')).elements) if (/^(station|halt)$/.test(e.tags.railway) && !/subway|monorail|light_rail/.test(e.tags.station ?? '') && e.lat !== undefined) seed(F.proj(e.lat, e.lon), nameOf(e.tags));
for (const n of nodes.values()) if (n.tags.railway === 'stop' && !yes(n.tags.subway) && !yes(n.tags.monorail) && nameOf(n.tags)) { const p = xz(n.id); if (p && (onTrack(p[0], p[1], 'rail', 3)) && !/metro|platform/i.test(nameOf(n.tags))) seed(p, nameOf(n.tags)); }
for (const p of plats) if (/terminus/i.test(p.name)) seed(p.secs[Math.floor(p.secs.length / 2)].slice(0, 2), p.name);
const gap = (s, x, z) => Math.min(...s.at.map((k) => hyp(k[0] - x, k[1] - z)));
const loose = [];
for (const p of plats) {
  const own = /terminus/i.test(p.name) && S.find((s) => s.name === canon(p.name));
  const b = own || S.map((s) => ({ s, d: Math.min(...p.secs.map((q) => gap(s, q[0], q[1]))) })).sort((a, b) => a.d - b.d)[0];
  const called = !own && S.find((s) => s.name === canon(p.name) && gap(s, ...p.secs[0].slice(0, 2)) < 1200);
  if (own || called) (own || called).plats.push(p); else if (b && b.d < 260) b.s.plats.push(p); else loose.push([p.id, p.name, ...p.secs[0].map(Math.round)]);
}
// a station whose platforms aren't mapped: between its tracks where they stand apart, else either side of them
const made = [];
for (const s of S) if (!s.plats.length && !S.some((o) => o !== s && o.name === s.name && o.plats.length)) {
  const x = s.at.reduce((a, q) => a + q[0], 0) / s.at.length, z = s.at.reduce((a, q) => a + q[1], 0) / s.at.length, t = onTrack(x, z, 'rail', 70, true) ?? onTrack(x, z, 'rail', 70);
  if (!t) continue;
  const nx = -Math.sin(t.yaw), nz = Math.cos(t.yaw), o = crossings(t.x, t.z, nx, nz, 16, true), at = [];
  for (let i = 0; i + 1 < o.length; i++) if (o[i + 1] - o[i] > 7) at.push([(o[i] + o[i + 1]) / 2, Math.min(5, (o[i + 1] - o[i]) / 2 - EDGE)]);
  if (!at.length) at.push([(o[0] ?? 0) - EDGE - 3, 3], [(o[o.length - 1] ?? 0) + EDGE + 3, 3]);
  for (const [q, w] of at) {
    const line = [];
    for (const d of [-1, 1]) { let px = t.x, pz = t.z, yaw = t.yaw; for (let k = d < 0 ? 1 : 0; k <= 13; k++) { if (k) { px += Math.cos(yaw) * STEP * d; pz += Math.sin(yaw) * STEP * d; const e = onTrack(px, pz, 'rail', 6, true); if (e) { px = e.x; pz = e.z; if (Math.cos(e.yaw - yaw) > 0.9) yaw = e.yaw; else if (Math.cos(e.yaw - yaw) < -0.9) yaw = e.yaw + Math.PI; } } const v = [px - Math.sin(yaw) * q, pz + Math.cos(yaw) * q, w]; if (d < 0) line.unshift(v); else line.push(v); } }
    const p = fit(line); if (p) s.plats.push({ ...p, name: '', ref: '', id: 0 });
  }
  if (s.plats.length) made.push(s.name);
}
const none = S.filter((s) => !s.plats.length).map((s) => s.name), ST = S.filter((s) => s.plats.length);
for (const s of ST) {
  const big = s.plats.reduce((a, p) => (p.secs.length > a.secs.length ? p : a)), a = big.secs[0], b = big.secs[big.secs.length - 1], all = s.plats.flatMap((p) => p.secs);
  s.yaw = Math.atan2(b[1] - a[1], b[0] - a[0]); if (Math.cos(s.yaw) < 0) s.yaw += s.yaw > 0 ? -Math.PI : Math.PI;
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw), U = all.map((q) => q[0] * c + q[1] * n), V = all.map((q) => -q[0] * n + q[1] * c), lim = (v, h) => [Math.min(...v.map((k, i) => k - h(i))), Math.max(...v.map((k, i) => k + h(i)))];
  s.u = lim(U, () => 0); s.v = lim(V, (i) => all[i][2]);
  // (its middle: the platforms', not that of their ends)
  const u = U.reduce((p, q) => p + q, 0) / U.length, v = V.reduce((p, q) => p + q, 0) / V.length;
  s.x = u * c - v * n; s.z = u * n + v * c; s.len = Math.round(s.u[1] - s.u[0]); s.sid = `rs${Math.round(s.x)}_${Math.round(s.z)}`.replace(/-/g, 'm');
}
ST.sort((a, b) => a.x - b.x || a.z - b.z);

// ---------------- lines: stops in order, and their way along the tracks ----------------
const E = new Map(), railWays = [...ways.values()].filter((w) => w.tags.railway === 'rail');
for (const w of railWays) { const n = w.nds.filter((q) => pos.has(q)); for (let i = 0; i + 1 < n.length; i++) { const a = xz(n[i]), b = xz(n[i + 1]), d = hyp(a[0] - b[0], a[1] - b[1]); for (const [p, q] of [[n[i], n[i + 1]], [n[i + 1], n[i]]]) (E.get(p) ?? E.set(p, []).get(p)).push([q, d, w]); } }
function route(from, to, own) {
  const D = new Map([[from, 0]]), prev = new Map(), done = new Set(), H = [[0, from]];
  const push = (e) => { let i = H.push(e) - 1; while (i) { const p = (i - 1) >> 1; if (H[p][0] <= H[i][0]) break; [H[p], H[i]] = [H[i], H[p]]; i = p; } };
  const pop = () => { const t = H[0], e = H.pop(); if (H.length) { H[0] = e; let i = 0; for (;;) { let k = 2 * i + 1; if (k >= H.length) break; if (k + 1 < H.length && H[k + 1][0] < H[k][0]) k++; if (H[i][0] <= H[k][0]) break; [H[k], H[i]] = [H[i], H[k]]; i = k; } } return t; };
  while (H.length) {
    const [d, k] = pop();
    if (done.has(k)) continue;
    done.add(k);
    if (k === to) { const o = []; for (let q = k; q; q = prev.get(q)) o.push(xz(q)); return o.reverse(); }
    for (const [q, w, way] of E.get(k) ?? []) { const v = d + w * (own(way) ? 1 : way.tags.service ? 6 : 3); if (v < (D.get(q) ?? Infinity)) { D.set(q, v); prev.set(q, k); push([v, q]); } }
  }
  return null;
}
const dist = (s, p) => Math.min(...s.plats.flatMap((q) => q.secs.map((k) => hyp(k[0] - p[0], k[1] - p[1]))));
const at = (p, max = 220) => ST.map((s) => ({ s, d: dist(s, p) })).filter((q) => q.d < max).sort((a, b) => a.d - b.d)[0]?.s;
const lines = [], odd = [];
for (const L of LINES) {
  const rel = L.osm && osm.routes.find((r) => r.id === L.osm), mem = rel && new Set(rel.members.filter((m) => m[0] === 1).map((m) => String(m[1]))), own = rel ? (w) => mem.has(w.id) : (w) => L.way.test(w.tags.name ?? '');
  const ownNodes = railWays.filter(own).flatMap((w) => w.nds).filter((n) => pos.has(n));
  let stops = [];
  if (rel) for (const m of rel.members.filter((q) => q[0] === 0)) { const n = osm.nodes[m[1]], p = n && F.proj(n[0], n[1]); if (!p || !inside(p)) { stops.push(null); continue; } const s = n[2] && ST.find((q) => q.name === canon(n[2]) && dist(q, p) < 900) || at(p); if (!s) { odd.push(`${L.name}: no station for ${n[2] ?? m[1]}`); continue; } if (!stops.some((q) => q?.s === s)) stops.push({ s, n: E.has(String(m[1])) ? String(m[1]) : null }); }
  else for (const n of L.stops) { const s = ST.find((q) => q.name === n); if (s) stops.push({ s, n: null }); else odd.push(`${L.name}: no ${n}`); }
  const head = stops[0] === null, tail = stops[stops.length - 1] === null || !!L.stops; stops = stops.filter(Boolean);
  if (stops.length < 2 && !(head || tail)) { odd.push(`${L.name}: ${stops.length} stops`); continue; }
  // (two stops the wrong way round in the map's list: Chembur and Tilak Nagar)
  const D = (i, j) => hyp(stops[i].s.x - stops[j].s.x, stops[i].s.z - stops[j].s.z);
  for (let i = 1; i + 2 < stops.length; i++) if (D(i - 1, i + 1) + D(i, i + 2) < D(i - 1, i) + D(i + 1, i + 2) - 500) { odd.push(`${L.name}: ${stops[i + 1].s.name} before ${stops[i].s.name}`); [stops[i], stops[i + 1]] = [stops[i + 1], stops[i]]; }
  for (const q of stops) q.n ??= ownNodes.reduce((b, n) => { const p = xz(n), d = hyp(p[0] - q.s.x, p[1] - q.s.z); return d < b[0] ? [d, n] : b; }, [Infinity, null])[1];
  const pts = [], km = [];
  // (a line that goes on past the city is drawn to its edge)
  const on = (last, before) => { const p = xz(last.n), b = before && xz(before.n); let best = [0, null]; for (const n of ownNodes) { const q = xz(n), d = hyp(q[0] - p[0], q[1] - p[1]); if (inside(q) && d > best[0] && (!b || d < hyp(q[0] - b[0], q[1] - b[1]))) best = [d, n]; } return best[0] > 150 ? route(last.n, best[1], own) : null; };
  if (head) { const w = on(stops[0], stops[1]); if (w) pts.push(...w.reverse()); }
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1], w = route(a.n, b.n, own) ?? (odd.push(`${L.name}: no track ${a.s.name} - ${b.s.name}`), [xz(a.n), xz(b.n)]), d = w.reduce((q, p, k) => q + (k ? hyp(p[0] - w[k - 1][0], p[1] - w[k - 1][1]) : 0), 0), s = hyp(a.s.x - b.s.x, a.s.z - b.s.z);
    if (d > s * 1.4 + 300) odd.push(`${L.name}: ${a.s.name} - ${b.s.name} ${Math.round(s)} m, ${Math.round(d)} m by track`);
    km.push(Math.round(d / 10) / 100); pts.push(...(pts.length ? w.slice(1) : w));
  }
  if (tail) { const w = on(stops[stops.length - 1], stops[stops.length - 2]); if (w) pts.push(...(pts.length ? w.slice(1) : w)); }
  for (const q of stops) (q.s.lines ??= []).push(L.id);
  const f = L.fast && osm.routes.find((r) => r.id === L.fast);
  if (f) for (const m of f.members.filter((q) => q[0] === 0)) { const n = osm.nodes[m[1]], p = n && F.proj(n[0], n[1]), s = p && inside(p) && (ST.find((q) => q.name === canon(n[2]) && dist(q, p) < 900) ?? at(p)); if (s) (s.fast ??= new Set()).add(L.id); }
  lines.push({ id: L.id, name: L.name, color: L.color, open: 1, ends: L.ends, on: [head ? 1 : 0, tail ? 1 : 0], stops: stops.map((q) => q.s.sid), km, pts: thin(pts.filter(inside), 3).flatMap((p) => p.map((v) => Math.round(v * 10) / 10)) });
}

// ---------------- the pieces: what stands on platforms and tracks ----------------
const { around, roadsNear, save } = pieces(out, P);
const isStation = (t) => /train_station|station|transportation|roof|concourse|platform/.test(t.building ?? '') && !/bus|fire|metro/i.test(`${t.building} ${t.name ?? ''} ${t.amenity ?? ''}`) && !yes(t.subway) && !yes(t.monorail) && !/subway|monorail/.test(t.station ?? '');
const gone = [], lower = [], kept = [];
/** The part of an outline where a·x + b·z > d, and its area. */
const half = (p, a, b, d) => { const o = [], f = (q) => q[0] * a + q[1] * b - d; p.forEach((q, i) => { const k = p[(i + 1) % p.length], u = f(q), v = f(k); if (u >= 0) o.push(q); if (u >= 0 !== v >= 0) o.push([q[0] + ((k[0] - q[0]) * u) / (u - v), q[1] + ((k[1] - q[1]) * u) / (u - v)]); }); return o; };
const area = (p) => Math.abs(p.reduce((a, q, i) => { const k = p[(i + 1) % p.length]; return a + q[0] * k[1] - k[0] * q[1]; }, 0)) / 2;
for (const s of ST) {
  const secs = s.plats.flatMap((p) => p.secs), r = s.len / 2 + 60;
  const onPlat = (x, z) => secs.some((q) => { const d = hyp(q[0] - x, q[1] - z); return d < q[2] + 0.5 || (d < 7 && Math.abs(-(x - q[0]) * Math.sin(s.yaw) + (z - q[1]) * Math.cos(s.yaw)) < q[2]); });
  for (const p of around(s.x, s.z, r)) p.rings.forEach((R0, q) => {
    const g = R0[0];
    if (p.drop.has(q) || hyp(g[0] - s.x, g[1] - s.z) > r + 100) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < g.length; i += 2) { x0 = Math.min(x0, g[i]); x1 = Math.max(x1, g[i]); z0 = Math.min(z0, g[i + 1]); z1 = Math.max(z1, g[i + 1]); }
    if (!secs.some((k) => k[0] > x0 - 60 && k[0] < x1 + 60 && k[1] > z0 - 60 && k[1] < z1 + 60)) return;
    const st = Math.max(1, Math.min(x1 - x0, z1 - z0) / 12);
    let all = 0, pl = 0, tr = 0;
    for (let x = x0 + st / 2; x < x1; x += st) for (let z = z0 + st / 2; z < z1; z += st) if (inRing(x, z, g)) { all++; if (onPlat(x, z)) pl++; else if (onTrack(x, z, 'rail', 2, true)) tr++; }
    const oid = p.head.bldIds[q], w = ways.get(String(Math.abs(oid))), t = w?.tags ?? {}, m2 = Math.round(all * st * st), h = p.A.bldHeight[q], levels = +(t['building:levels'] ?? 0), share = all ? (pl + tr) / all : 0;
    const rec = { id: oid, name: p.head.bldNames[q], h: r2(h), m2, station: s.name, share: r2(share), levels };
    if (share > 0.35 || (pl * st * st > 60 && share > 0.12 && (isStation(t) || !p.head.bldNames[q]))) {
      // a building of several floors over the tracks is really there (Vashi, Churchgate)
      if (levels >= 4 && isStation(t)) { kept.push(rec); return; }
      // a terminus drawn in one with its train shed keeps the part past the platforms' ends or beside them (CSMT)
      if (m2 > 2500) {
        const c = Math.cos(s.yaw), n = Math.sin(s.yaw), pts = []; for (let i = 0; i < g.length; i += 2) pts.push([g[i], g[i + 1]]);
        const In = secs.filter((k) => inRing(k[0], k[1], g)), U = In.map((k) => k[0] * c + k[1] * n), V0 = In.map((k) => -k[0] * n + k[1] * c - k[2]), V1 = In.map((k) => -k[0] * n + k[1] * c + k[2]);
        const cuts = [[c, n, Math.max(...U) + 6], [-c, -n, -Math.min(...U) + 6], [-n, c, Math.max(...V1) + 4], [n, -c, -Math.min(...V0) + 4]].map(([a, b, d]) => half(pts, a, b, d)).map((k) => [area(k), k]).sort((a, b) => b[0] - a[0])[0];
        if (cuts[0] > 900) { p.rings[q] = [new Float32Array(cuts[1].flat())]; p.A.bldHeight[q] = 14; p.touched = true; kept.push({ ...rec, cut: Math.round(cuts[0]) }); return; }
      }
      p.drop.add(q); gone.push(rec); return;
    }
    if (isStation(t) && !t.height) { const cap = levels ? levels * 3.6 + 0.8 : m2 > 1800 ? 12 : 6; if (h > cap + 0.1 && p.A.bldMinHeight[q] < 1) { p.A.bldHeight[q] = cap; p.touched = true; lower.push({ ...rec, to: r2(cap) }); } }
  });
}

// ---------------- footbridges: the map's own across the platforms, else one in the middle ----------------
const bridges = [...ways.values()].filter((w) => foot(w.tags)).map((w) => w.nds.map(xz).filter(Boolean)).filter((p) => p.length > 1);
const roadBridges = [...ways.values()].filter((w) => overRoad(w.tags)).map((w) => w.nds.map(xz).filter(Boolean));
/** Runs along a road's bridge (its pavement, drawn with the road). */
const pavement = ([a, b]) => { const L = hyp(b[0] - a[0], b[1] - a[1]) || 1, x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2; return roadBridges.some((p) => p.some((q, i) => { if (!i) return false; const k = p[i - 1], dx = q[0] - k[0], dz = q[1] - k[1], l = hyp(dx, dz) || 1, u = Math.max(0, Math.min(1, ((x - k[0]) * dx + (z - k[1]) * dz) / (l * l))); return hyp(k[0] + dx * u - x, k[1] + dz * u - z) < 18 && Math.abs((dx * (b[0] - a[0]) + dz * (b[1] - a[1])) / (l * L)) > 0.8; })); };
let mapped = 0;
for (const s of ST) {
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw), loc = (p) => [p[0] * c + p[1] * n, -p[0] * n + p[1] * c], G = [];
  const pl = s.plats.flatMap((p) => p.secs.map((q) => [...loc(q), q[2]]));
  /** across the platforms there are around a place along them */
  const span = (u) => { let a = Infinity, b = -Infinity; for (const [k, v, w] of pl) if (Math.abs(k - u) < 25) { a = Math.min(a, v - w); b = Math.max(b, v + w); } return [a - 6, b + 6]; };
  for (const b of bridges) {
    if (!b.some((p) => hyp(p[0] - s.x, p[1] - s.z) < s.len / 2 + 60)) continue;
    // (walked every 2 m, within the platforms' width)
    const q = []; for (let i = 0; i + 1 < b.length; i++) { const A = loc(b[i]), B = loc(b[i + 1]), k = Math.max(1, Math.ceil(hyp(A[0] - B[0], A[1] - B[1]) / 2)); for (let j = 0; j <= k; j++) { const u = A[0] + ((B[0] - A[0]) * j) / k, v = A[1] + ((B[1] - A[1]) * j) / k; const [lo, hi] = span(u); if (v >= lo && v <= hi) q.push([u, v]); } }
    if (q.length < 3) continue;
    const vs = q.map((k) => k[1]), a = Math.min(...vs), z = Math.max(...vs);
    if (z - a < 5) continue; // (runs along the tracks)
    const u = q.reduce((t, k) => t + k[0], 0) / q.length, g = G.find((k) => Math.abs(k.u / k.q.length - u) < 16);
    if (g) { g.q.push(...q); g.u += u * q.length; } else G.push({ u: u * q.length, q });
  }
  const wide = (u) => { const [a, b] = span(u); return b - a - 12; }, F0 = G.map((g) => { const a = g.q.reduce((p, q) => (q[1] < p[1] ? q : p)), b = g.q.reduce((p, q) => (q[1] > p[1] ? q : p)); return [a, b]; }).filter(([a, b]) => b[1] - a[1] > Math.min(9, wide(a[0]) * 0.5) && Math.abs(a[0] - b[0]) < (b[1] - a[1]) * 0.7).sort((p, q) => q[1][1] - q[0][1] - (p[1][1] - p[0][1]));
  const world = (f) => f.map((p) => [p[0] * c - p[1] * n, p[0] * n + p[1] * c]);
  let list = [];
  for (const f of F0) if (list.length < 5 && !pavement(world(f)) && list.every((k) => Math.abs((k[0][0] + k[1][0]) / 2 - (f[0][0] + f[1][0]) / 2) > 24)) list.push(f);
  mapped += list.length;
  if (!list.length && !(s.plats.length < 2 && s.plats[0].side !== 3)) { const u = pl.map((k) => k[0]).sort((a, b) => a - b)[pl.length >> 1], [lo, hi] = span(u); list = [[[u, lo], [u, hi]]].filter((f) => !pavement(world(f))); }
  const secs = roadsNear(s, s.len / 2 + 20), bl = around(s.x, s.z, s.len / 2 + 40).flatMap((p) => p.rings.filter((_, q) => !p.drop.has(q)).map((r) => r[0]).filter((g) => hyp(g[0] - s.x, g[1] - s.z) < s.len / 2 + 120));
  s.fob = list.map((f) => {
    const e = world(f);
    // stairs down at either end, where there's room beside it (1, -1: which way along the track)
    const st = e.map(([x, z]) => { for (const d of [1, -1]) if (clear(x + c * d * 9, z + n * d * 9, 18, 4, s.yaw, secs, bl.filter((g) => hyp(g[0] - x, g[1] - z) < 200)) && crossings(x + c * d * 9, z + n * d * 9, -n, c, 4).length === 0 && !s.plats.some((p) => p.secs.some((q) => hyp(q[0] - x - c * d * 9, q[1] - z - n * d * 9) < q[2] + 4))) return d; return 0; });
    return [...e.flat().map(r2), ...st];
  });
}

// ---------------- write ----------------
const metro = fs.existsSync(path.join(out, 'metro.json.gz')) ? gz('metro.json.gz').stations : [];
/** The colour of the line running nearest to a platform's middle, of those that stop at its station. */
const tintOf = (s, p) => {
  const [x, z] = p.secs[p.secs.length >> 1]; let best = [80, null];
  for (const l of lines) if (s.lines?.includes(l.id)) for (let i = 0; i + 3 < l.pts.length; i += 2) { const ax = l.pts[i], az = l.pts[i + 1], dx = l.pts[i + 2] - ax, dz = l.pts[i + 3] - az, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1e-9))), d = hyp(ax + dx * u - x, az + dz * u - z); if (d < best[0]) best = [d, l.color]; }
  return best[1];
};
const list = ST.map((s) => {
  const lid = [...new Set(s.lines ?? [])], M = metro.filter((m) => dist(s, [m.x, m.z]) < 330).map((m) => m.id), near = ST.filter((o) => o !== s && !(o.lines ?? []).some((l) => lid.includes(l)) && Math.min(...o.plats.flatMap((p) => p.secs.map((q) => dist(s, q)))) < 220).map((o) => o.sid);
  return { id: s.sid, name: s.name, mode: 'rail', x: r2(s.x), z: r2(s.z), rot: Math.round(s.yaw * 1e4) / 1e4, len: s.len, under: 0, lines: lid, tint: lines.find((l) => l.id === lid[0])?.color ?? '#8a94a0', plats: s.plats.map((p) => ({ s: p.secs.flatMap((q) => q.map(r2)), side: p.side, ...((c) => (c && c !== lines.find((l) => l.id === lid[0])?.color ? { c } : {}))(tintOf(s, p)), ...(p.up ? { up: 1 } : {}) })), fob: s.fob, ...(s.fast ? { fast: [...s.fast] } : {}), ...(M.length ? { metro: M } : {}), ...(near.length ? { rail: near } : {}), ...(s.alt.size ? { alt: [...s.alt] } : {}) };
});
const file = { v: 1, lines, stations: list };
if (!dry) {
  fs.writeFileSync(path.join(out, 'railway.json.gz'), zlib.gzipSync(JSON.stringify(file), { level: 9 }));
  const rf = path.join(out, 'region.json'), M = JSON.parse(fs.readFileSync(rf)); save(M); M.railway = true; fs.writeFileSync(rf, JSON.stringify(M));
}
const nP = ST.reduce((a, s) => a + s.plats.length, 0);
console.log(`${id}: ${ST.length} railway stations, ${nP} platforms, ${ST.reduce((a, s) => a + s.fob.length, 0)} footbridges (${mapped} mapped), ${lines.length} lines; ${gone.length} buildings taken out, ${lower.length} lowered${dry ? ' (dry run)' : ''}`);
const log = path.join('data', 'raw', 'rail', `${id}-railway.json`), was = !dry && fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : { gone: [], lower: [] }, join = (a, b) => [...a.filter((g) => !b.some((q) => q.id === g.id)), ...b];
fs.writeFileSync(dry ? log.replace('.json', '.dry.json') : log, JSON.stringify({ made, none, odd, loose, skipped, kept, stations: ST.map((s) => [s.name, s.plats.length, s.len, s.fob.length, (s.lines ?? []).join(' ')]), lines: lines.map((l) => [l.name, l.stops.length, l.km]), gone: join(was.gone, gone), lower: join(was.lower, lower) }, null, 1));
