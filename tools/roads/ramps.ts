// Where flyovers come down. The bake put both ends of every bridge at full height and let the next stretch of road reach
// the ground in whatever length it had, so many ramps are far too steep and end in a step. From each such landing the
// deck is brought down to a drivable grade: no lower than now needs be, and never below the clearance of a road or
// railway it crosses. With no room for that, the ramp starts further out on its own road, before the bridge.
// Only heights change. Roads put right by hand are left alone, and so is a landing that would come out worse.
//   npm run roads:ramps -- <pune|mumbai> [--dry]
import { anchorsOf, anchorStations, insertAt, levelFlags, pruneSplits, samplePath } from '../../src/doc/ops';
import { inspect } from '../../src/doc/roadfaults';
import type { SectionObj } from '../../src/doc/types';
import { City, fixedIds, nearOf, signedOff, type Objs } from './fixes';
import { cut, openCity, width, type P2 } from './window';
/** What it was built as stays: a ramp isn't a bridge for being raised, and a small bridge over water stands level with its banks. */
const kindOf = (s: SectionObj, up: boolean) => (s.bridge === 'valley' ? { bridge: s.bridge, elevated: true } : up && s.elevated ? { bridge: s.bridge } : {});

const city = process.argv[2] ?? 'pune', dry = process.argv.includes('--dry');
/** steeper than this is redone; grades tried, gentlest first; clearance kept over a road, over a railway (m) */
const STEEP = 0.07, GRADES = [0.05, 0.06, 0.08, 0.1, 0.12, 0.16, 0.22], OVER_ROAD = 5.9, OVER_RAIL = 6.5, OUT = 160, STEP = 2;
const hyp = Math.hypot, r2 = (v: number) => Math.round(v * 100) / 100;
const { M, G, windowOf } = openCity(city), byHand = fixedIds(city), all: Objs = {}, was: Objs = {};
const mine = (s: SectionObj) => byHand.has(s.id) || signedOff(city, s);
const rails: P2[][] = G.lines.filter((l: any) => (l.layer === 'rail' || l.layer === 'metro') && l.depth === 0).map((l: any) => { const Q: P2[] = []; for (let i = 0; i < l.pts.length; i += 2) Q.push([l.pts[i], l.pts[i + 1]]); return Q; });
const tally: Record<string, number> = {}; let before = 0, after = 0;

interface Prof { s: SectionObj; len: number; pts: P2[]; u: number[]; T: number[]; z: number[] }

for (const [pi, pj] of M.pieces.map((p: number[]) => [p[0], p[1]])) {
  const X0 = pi * M.piece, Z0 = pj * M.piece, mine = (x: number, z: number) => x >= X0 && x < X0 + M.piece && z >= Z0 && z < Z0 + M.piece;
  let W: ReturnType<typeof windowOf>; try { W = windowOf(pi, pj, [X0 - 900, Z0 - 900, X0 + M.piece + 900, Z0 + M.piece + 900]); } catch (e) { console.log(`${pi}_${pj}: ${(e as Error).message}`); continue; }
  const { doc, C, hf } = W;
  const prior = Object.entries(all).filter(([id, o]) => o && doc.get(id)); if (prior.length) { doc.absorb(Object.fromEntries(prior) as never); C.full(); }
  const J = (id: string) => doc.get<'junction'>(id)!, arms = (j: string) => doc.sectionsAt(j), up = (s: SectionObj) => !!s.elevated && !s.tunnel;
  const trimOf = (j: string, id: string) => ((C.mesher as any).ends.get(j) ?? []).find((q: any) => q.g.s.owner === id)?.trim ?? 0;
  /** a section's line and its height as it is now */
  const cache = new Map<string, Prof>();
  const profile = (s: SectionObj): Prof => {
    let p = cache.get(s.id); if (p) return p;
    const P = anchorsOf(doc, s), S = samplePath(P, 24), at = anchorStations(P), A = P.map((a) => hf.sample(a.x, a.z) + a.lift), n = Math.max(2, Math.ceil(S.len / STEP)); p = { s, len: S.len, pts: [], u: [], T: [], z: [] };
    const k = (at[at.length - 1] || 1) / (S.len || 1);
    for (let i = 0; i <= n; i++) {
      const u = (S.len * i) / n; let q = 1; while (q < S.s.length - 1 && S.s[q] < u) q++; const f = (u - S.s[q - 1]) / (S.s[q] - S.s[q - 1] || 1), x = S.pts[q - 1][0] + (S.pts[q][0] - S.pts[q - 1][0]) * f, z = S.pts[q - 1][1] + (S.pts[q][1] - S.pts[q - 1][1]) * f, T = hf.sample(x, z);
      let a = 1; while (a < at.length - 1 && at[a] < u * k) a++; const g = Math.max(0, Math.min(1, (u * k - at[a - 1]) / (at[a] - at[a - 1] || 1)));
      p.pts.push([x, z]); p.u.push(u); p.T.push(T); p.z.push(up(s) ? A[a - 1] + (A[a] - A[a - 1]) * g : T);
    }
    cache.set(s.id, p); return p;
  };
  /** the steepest 10 m of a section, within the road drawn */
  const steepest = (s: SectionObj) => { const p = profile(s), a = trimOf(s.a, s.id), b = trimOf(s.b, s.id), rise = Math.abs(p.z[p.z.length - 1] - p.z[0]); let g = rise / Math.max(2, p.len - a - b), k = Math.max(1, Math.round(10 / (p.u[1] || 1))); if (s.path.length < 3) return g; g = 0; for (let i = k; i < p.u.length; i++) g = Math.max(g, Math.abs(p.z[i] - p.z[i - k]) / (p.u[i] - p.u[i - k])); return g; };

  const ends = doc.all('junction').filter((j) => mine(j.x, j.z) && Math.abs(j.lift) < 0.25).map((j) => ({ j: j.id, g: Math.max(0, ...arms(j.id).filter(up).map(steepest)) })).filter((e) => e.g > STEEP).sort((a, b) => b.g - a.g);
  for (const { j: J0, g: g0 } of ends) {
    if (!(Math.max(0, ...arms(J0).filter(up).map(steepest)) > STEEP)) { tally['with another'] = (tally['with another'] ?? 0) + 1; continue; }
    // the road further out, while nothing joins it
    const out: { p: Prof; fwd: boolean }[] = []; let room = 0;
    if (arms(J0).length === 2) for (let j = J0, from = arms(J0).find(up)!.id; room < OUT; ) {
      const A = arms(j), n = A.find((q) => q.id !== from); if (A.length !== 2 || !n || n.elevated || n.tunnel || n.bridge !== 'none' || mine(n) || out.some((o) => o.p.s.id === n.id)) break;
      const fwd = n.a === j, p = profile(n); out.push({ p, fwd }); room += p.len; from = n.id; j = fwd ? n.b : n.a; if (arms(j).length !== 2) { room -= trimOf(j, n.id) + 2; break; }
    }
    /** heights with the ramp starting x metres out, at grade g; null: it would come down on something it crosses */
let why = ''; const no = (t: string) => { why = t; return null; };
    const solve = (g: number, x: number): Map<string, { p: Prof; z: number[] }> | null => {
      const res = new Map<string, { p: Prof; z: number[] }>(), node = new Map<string, number>();
      let base = hf.sample(J(J0).x, J(J0).z);
      if (x > 0) { // the part before the bridge, up off the ground
        const run = out.flatMap((o) => { const st = out.slice(0, out.indexOf(o)).reduce((a, q) => a + q.p.len, 0); return o.p.u.map((u, i) => ({ o, i, d: st + (o.fwd ? u : o.p.len - u) })); }), start = run.reduce((a, b) => (Math.abs(b.d - x) < Math.abs(a.d - x) ? b : a)), T0 = start.o.p.T[start.i];
        for (const o of out) { const mineOf = run.filter((r) => r.o === o); if (mineOf[0].d > x && mineOf[mineOf.length - 1].d > x) continue; res.set(o.p.s.id, { p: o.p, z: mineOf.map((r) => (r.d >= x ? o.p.T[r.i] : Math.max(o.p.T[r.i], T0 + g * (x - r.d)))) }); }
        base = Math.max(base, T0 + g * x);
      }
      node.set(J0, base);
      const todo = [J0], seen = new Set<string>();
      while (todo.length) {
        todo.sort((a, b) => node.get(a)! - node.get(b)!); const j = todo.shift()!; if (seen.has(j)) continue; seen.add(j);
        for (const s of arms(j)) {
          if (!up(s)) { if (j !== J0 && !out.some((o) => o.p.s.id === s.id) && node.get(j)! < J(j).lift + hf.sample(J(j).x, J(j).z) - 0.05) return no('a ground road joins higher up'); continue; }
          if (mine(s)) return no('by hand');
          const p = profile(s), atA = s.a === j, o = atA ? s.b : s.a, start = j === J0 && x === 0 ? Math.min(trimOf(j, s.id), p.len / 3) : 0, n = p.u.length - 1, far = atA ? n : 0;
          const old = res.get(s.id)?.z ?? p.z, z = old.map((v, i) => Math.max(p.T[i], Math.min(v, node.get(j)! + g * Math.max(0, (atA ? p.u[i] : p.len - p.u[i]) - start))));
          if (j === J0) z[atA ? 0 : n] = node.get(j)!;
          if (z.some((v, i) => v < old[i] - 0.03 || (x > 0 && Math.abs(v - old[i]) > 0.03))) res.set(s.id, { p, z });
          if (z[far] < p.z[far] - 0.05 && z[far] < (node.get(o) ?? Infinity) - 0.01) { if (Math.abs(J(o).lift) < 0.25) z[far] = p.z[far]; else { node.set(o, z[far]); seen.delete(o); todo.push(o); } }
          if (res.size > 60) return no('too many roads');
        }
      }
      // every arm of a junction at its height
      for (const [j, v] of node) for (const s of arms(j)) if (up(s)) { let r = res.get(s.id); if (!r) { r = { p: profile(s), z: [...profile(s).z] }; res.set(s.id, r); } r.z[s.a === j ? 0 : r.z.length - 1] = v; }
      // clear of what it crosses
      for (const { p, z } of res.values()) {
        const bx = [Math.min(...p.pts.map((q) => q[0])) - 5, Math.min(...p.pts.map((q) => q[1])) - 5, Math.max(...p.pts.map((q) => q[0])) + 5, Math.max(...p.pts.map((q) => q[1])) + 5];
        const over = (Q: P2[], top: (k: number) => number, gap: number, shares: P2[]) => {
          for (let k = 1; k < Q.length; k++) { if (Math.max(Q[k][0], Q[k - 1][0]) < bx[0] || Math.min(Q[k][0], Q[k - 1][0]) > bx[2] || Math.max(Q[k][1], Q[k - 1][1]) < bx[1] || Math.min(Q[k][1], Q[k - 1][1]) > bx[3]) continue;
            for (let i = 1; i < p.pts.length; i++) { if (Math.abs(z[i] - p.z[i]) < 0.05 && Math.abs(z[i - 1] - p.z[i - 1]) < 0.05) continue; if (cut(p.pts[i - 1], p.pts[i], Q[k - 1], Q[k]) === null || shares.some((q) => hyp(q[0] - p.pts[i][0], q[1] - p.pts[i][1]) < 8)) continue;
              const t = top(k), now = p.z[i] - t, will = z[i] - t; if (now < -1 && up(p.s) === true) { if (will > now + 0.05) return false; continue; } if (will < Math.min(up(p.s) ? now : Infinity, gap) - 0.05) return false; } }
          return true;
        };
        for (const q of doc.all('section')) {
          if (q.id === p.s.id || q.tunnel || res.has(q.id) && [q.a, q.b].some((j) => j === p.s.a || j === p.s.b)) continue;
          const b = q.path; if (Math.max(...b.map((a) => a.x)) < bx[0] - 30 || Math.min(...b.map((a) => a.x)) > bx[2] + 30 || Math.max(...b.map((a) => a.z)) < bx[1] - 30 || Math.min(...b.map((a) => a.z)) > bx[3] + 30) continue;
          const Q = profile(q), shares = [q.a, q.b].filter((j) => j === p.s.a || j === p.s.b).map((j): P2 => [J(j).x, J(j).z]);
          if (!over(Q.pts, (k) => res.get(q.id)?.z[k] ?? Q.z[k], OVER_ROAD, shares)) return no(`${p.s.name || p.s.cls} over ${q.name || q.cls} ${q.id}`);
        }
        for (const Q of rails) if (!over(Q, (k) => hf.sample(Q[k][0], Q[k][1]), OVER_RAIL, [])) return no(`${p.s.name || p.s.cls} over railway`);
      }
      return res;
    };
    // each grade it could come down at, starting no further out than it must
    const ways: { g: number; x: number; res: NonNullable<ReturnType<typeof solve>> }[] = [];
    for (const g of GRADES) { if (g > g0 * 0.8 || (g > 0.12 && ways.length)) break; for (let x = 0; x <= Math.max(0, room); x += 15) { const res = solve(g, x); if (res) { ways.push({ g, x, res }); break; } if (g < 0.06) break; } }
    if (!ways.length) { tally['no room'] = (tally['no room'] ?? 0) + 1; if (process.env.WHY) console.log(`no room  ${J0} ${(g0 * 100).toFixed(0)}% ${why} @${J(J0).x},${J(J0).z}`); continue; }
    /** what's wrong there: its faults, and the ramp being steep */
    const cost = (score: number, g: number) => score + 150 * Math.min(1.5, g);
    let done = false, first = '';
    for (const best of ways) {
    const P = [...best.res.values()].flatMap((r) => r.p.pts), rect = [Math.min(...P.map((q) => q[0])) - 30, Math.min(...P.map((q) => q[1])) - 30, Math.max(...P.map((q) => q[0])) + 30, Math.max(...P.map((q) => q[1])) + 30];
    const count = () => inspect(C, doc, rect, false).faults.filter((f) => f.kind !== 'squeezed').reduce((a, f) => a + f.score, 0);
    const b0 = count(), ids = new Set<string>();
    doc.transact('Ramp', () => {
      for (const { p, z } of best.res.values()) {
        const n = z.length - 1, keep = new Set([0, n]), low = (i: number) => z[i] < p.T[i] + 0.05;
        for (let i = 1; i <= n; i++) if (low(i) !== low(i - 1)) keep.add(low(i) ? i : i - 1);
        const more = (a: number, b: number) => { let m = -1, d = 0.12; for (let k = a + 1; k < b; k++) { const e = Math.abs(z[a] + ((z[b] - z[a]) * (k - a)) / (b - a) - z[k]); if (!low(k) && e > d) { d = e; m = k; } } if (m > 0) { keep.add(m); more(a, m); more(m, b); } };
        { const K = [...keep].sort((a, b) => a - b); for (let i = 1; i < K.length; i++) more(K[i - 1], K[i]); }
        const s = doc.get<'section'>(p.s.id)!; let A = pruneSplits(anchorsOf(doc, s));
        for (const k of [...keep].sort((a, b) => a - b)) { const l = p.u[k]; if (l < 2 || l > p.len - 2 || anchorStations(A).some((v) => Math.abs(v - l) < 1.5)) continue; A = insertAt(A, l); }
        const at = anchorStations(A), end = at[at.length - 1] || 1;
        const path = A.map((a, k) => { const v = (at[k] / end) * n, i = Math.min(n - 1, Math.floor(v)), d = r2(z[i] + (z[i + 1] - z[i]) * (v - i) - hf.sample(a.x, a.z)); return { ...a, lift: d < 0.05 ? 0 : d }; });
        const F = levelFlags(path.map((a) => a.lift)); doc.update(s.id, { path, ...F, ...kindOf(s, F.elevated) }); ids.add(s.id);
      }
      for (const id of [...ids]) { const s = doc.get<'section'>(id)!; for (const [j, l] of [[s.a, s.path[0].lift], [s.b, s.path[s.path.length - 1].lift]] as [string, number][]) if (Math.abs(J(j).lift - l) > 0.004) { doc.set(j, 'lift', l); ids.add(j); } }
    });
    C.update([...ids]); const b1 = count(), ok = cost(b1, best.g) < cost(b0, g0) - 1;
    first ||= `${(g0 * 100).toFixed(0)}% → ${(best.g * 100).toFixed(0)}% out ${best.x} m, ${best.res.size} roads, ${b0.toFixed(0)} → ${b1.toFixed(0)}`;
    if (!ok) { doc.undo(); C.update([...ids]); continue; }
    done = true; if (process.env.WHY) console.log(`eased    ${J0} ${(g0 * 100).toFixed(0)}% → ${(best.g * 100).toFixed(0)}% out ${best.x} m, ${best.res.size} roads, ${b0.toFixed(0)} → ${b1.toFixed(0)} @${J(J0).x},${J(J0).z}`);
    before += b0; after += b1; cache.clear();
    for (const id of ids) { was[id] ??= JSON.parse(JSON.stringify(doc.base.get(id))); all[id] = JSON.parse(JSON.stringify(doc.get(id))); }
    break;
    }
    tally[done ? 'eased' : 'worse'] = (tally[done ? 'eased' : 'worse'] ?? 0) + 1; if (!done && process.env.WHY) console.log(`worse    ${J0} ${first} @${J(J0).x},${J(J0).z}`);
  }
}
console.log(`${city}: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ')}; faults there ${before.toFixed(0)} → ${after.toFixed(0)}`);
if (!dry && Object.keys(all).length) { const Cy = new City(city), W = Cy.change(all, nearOf(Cy, was, all)); Cy.write(); console.log(`${Object.keys(all).length} roads and junctions written into ${Object.keys(W.pieces).length} pieces`); }
