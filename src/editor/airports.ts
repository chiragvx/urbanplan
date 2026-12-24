// The city's airports over the map: names on their runways, taxiways, terminals and gates, and what's at a point.
// Fixed: picked and named, never edited. Runway and taxiway letters look like the signs on an airfield (white on red,
// yellow on black). The parts themselves are drawn by src/build/airfield.ts, from the same airport.json.gz.
import * as THREE from 'three/webgpu';
import { heart, inOutline, levelOf, lineDist, type Airport, type Part } from '../build/airfield';
import { fetchText } from '../data/region';
import { ink } from './ink';
import type { Box } from './metro';

type P2 = [number, number];
export interface Spot { a: Airport; p: Part | null; x: number; z: number }
interface Tag { box: Box; text: string; look: 'name' | 'runway' | 'taxiway' | 'small'; spot: Spot }
const FONT = '600 11px Geist, Inter, system-ui, sans-serif', SIGN = '700 10px Geist, Inter, system-ui, sans-serif';
const hearts = new Map<Part, P2>();
/** Where a part is, for its label and to go to. */
export const placeOf = (p: Part): P2 => (p.x !== undefined ? [p.x, p.z!] : p.r ? hearts.get(p) ?? (hearts.set(p, heart(p.r)), hearts.get(p)!) : p.p ? (p.p.length > 4 ? [p.p[(p.p.length >> 2) * 2], p.p[(p.p.length >> 2) * 2 + 1]] : [(p.p[0] + p.p[2]) / 2, (p.p[1] + p.p[3]) / 2]) : [p.runs?.[0]?.[0] ?? 0, p.runs?.[0]?.[1] ?? 0]);

export class Airports {
  list: Airport[] = [];
  hover: Spot | null = null;
  picked: { id: string; part?: string } | null = null;
  private tags: Tag[] = [];
  private bodies: { spot: Spot; faces: P2[][] }[] = [];
  private to: ((x: number, z: number, up?: number) => P2 | null) | null = null;
  private far = false;

  async load(base: string) { this.list = (JSON.parse(await fetchText(base + 'airport.json.gz')) as { airports: Airport[] }).airports; }
  get(id: string) { return this.list.find((a) => a.id === id); }
  /** The airport whose grounds a point is on. */
  on(x: number, z: number) { return this.list.find((a) => inOutline(x, z, a.ring)) ?? null; }

  /** The part at a point on the ground, the smallest first; null off an airport and on its open grass. */
  partAt(x: number, z: number): Spot | null {
    for (const a of this.list) {
      if (Math.hypot(a.x - x, a.z - z) > 4000) continue;
      const near = (k: Part['k'], f: (p: Part) => boolean) => a.parts.find((p) => p.k === k && f(p)), by = (r: number) => (p: Part) => Math.hypot(p.x! - x, p.z! - z) < r;
      const local = (p: Part): P2 => { const c = Math.cos(p.rot!), s = Math.sin(p.rot!), dx = x - p.x!, dz = z - p.z!; return [dx * c + dz * s, dx * s - dz * c]; };
      const p = near('gate', by(9)) ?? near('sock', by(4)) ?? near('mast', by(3)) ?? near('tower', (q) => by(q.s! * 1.8)(q)) ?? near('helipad', (q) => by(q.s!)(q))
        ?? near('hold', (q) => { const [u, v] = local(q); return Math.abs(u) < 6 && Math.abs(v) < q.w! / 2 + 7; }) ?? near('crossing', (q) => { const [u, v] = local(q); return Math.abs(u) < q.len! / 2 + 3 && Math.abs(v) < q.w! / 2 + 1; })
        ?? near('bridge', (q) => lineDist(q.p!, x, z) < 3) ?? near('stand', (q) => { const [u, v] = local(q), L = q.wide ? 64 : 38; return Math.abs(u) < L / 2 + 3 && Math.abs(v) < L / 2; })
        ?? near('terminal', (q) => inOutline(x, z, q.r!) || lineDist([...q.r!, q.r![0], q.r![1]], x, z) < 1.5) ?? near('parking', (q) => inOutline(x, z, q.r!)) ?? near('forecourt', (q) => q.deck!.tiles.some((g) => inOutline(x, z, g)) || inOutline(x, z, q.deck!.garden)) ?? near('hangar', (q) => inOutline(x, z, q.r!)) ?? near('runway', (q) => lineDist(q.p!, x, z) < q.w! / 2);
      if (p) return { a, p, x, z };
      let best: Part | null = null, d = Infinity;
      for (const q of a.parts) if (q.k === 'taxiway' && !q.lead) { const l = lineDist(q.p!, x, z); if (l < q.w! / 2 && l - (q.ref ? 3 : 0) < d) { d = l - (q.ref ? 3 : 0); best = q; } }
      best ??= near('road', (q) => lineDist(q.p!, x, z) < q.w! / 2) ?? near('apron', (q) => inOutline(x, z, q.r!)) ?? null;
      if (best) return { a, p: best, x, z };
    }
    return null;
  }
  /** What's at a point on the overlay: a name, or in 3D something standing. */
  at(x: number, y: number): Spot | null {
    const t = this.tags.find((q) => x > q.box[0] && x < q.box[2] && y > q.box[1] && y < q.box[3]);
    if (t) return t.spot;
    const inside = (r: P2[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    return this.bodies.find((b) => b.faces.some(inside))?.spot ?? null;
  }

  /** Where the names go at this view, keeping clear of `keep` (the stations'); returns the boxes taken. `height`: ground seen top to bottom (m); null: not shown. */
  plan(ctx: CanvasRenderingContext2D, w: number, h: number, height: number | null, flat: (x: number, z: number) => P2 | null, cam: THREE.Camera | null, ground: (x: number, z: number) => number, keep: Box[]): Box[] {
    this.tags = []; this.bodies = []; this.to = null;
    if (height === null || !this.list.length || height > 60000) return [];
    const M = cam ? new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements : null, taken: Box[] = [];
    const project = (Y: (x: number, z: number) => number) => (x: number, z: number, up = 0): P2 | null => {
      if (!M) return flat(x, z);
      const y = Y(x, z) + up, q = M[3] * x + M[7] * y + M[11] * z + M[15];
      // (3D: those far behind what's looked at go without a name)
      if (q < 15) return null;
      return [((M[0] * x + M[4] * y + M[8] * z + M[12]) / q + 1) / 2 * w, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / q) / 2 * h];
    };
    const depth = (x: number, z: number, y: number) => (M ? M[3] * x + M[7] * y + M[11] * z + M[15] : 0);
    this.to = project(ground); this.far = height > 5000;
    ctx.save();
    for (const a of this.list) {
      const Y = levelOf(a), to = project(Y), limit = height * 1.75, c = to(a.x, a.z);
      const put = (at: P2 | null, text: string, look: Tag['look'], p: Part | null, gap = 0) => {
        if (!at || !text || at[0] < -40 || at[0] > w + 40 || at[1] < 0 || at[1] > h + 10) return;
        ctx.font = look === 'name' ? FONT : SIGN;
        const tw = ctx.measureText(text).width + (look === 'name' ? 18 : 9), th = look === 'name' ? 18 : 15, b: Box = [at[0] - tw / 2, at[1] - th / 2, at[0] + tw / 2, at[1] + th / 2];
        if ([...keep, ...taken].some((t) => t[0] - gap < b[2] && t[2] + gap > b[0] && t[1] - gap < b[3] && t[3] + gap > b[1])) return;
        taken.push(b); const at2 = p ? placeOf(p) : [a.x, a.z]; this.tags.push({ box: b, text, look, spot: { a, p, x: at2[0], z: at2[1] } });
      };
      const show = (p: Part, x: number, z: number, up: number) => (M && depth(x, z, Y(x, z)) > limit ? null : to(x, z, up));
      if (height > 1800 && height < 24000) put(c, a.name, 'name', null);
      if (height < 9000) for (const p of a.parts) if (p.k === 'runway') {
        const [ax, az, bx, bz] = p.p!, L = p.len!; p.ends!.forEach((n, i) => { const u = i ? 1 - (p.th![1] + 60) / L : (p.th![0] + 60) / L; put(to(ax + (bx - ax) * u, az + (bz - az) * u), n, 'runway', p); });
        if (height < 5000) put(show(p, (ax + bx) / 2, (az + bz) / 2, 0), p.name.replace('Runway ', ''), 'runway', p);
      }
      if (height < 4500) for (const p of a.parts) if (p.k === 'terminal' || (p.k === 'tower' && height < 1500) || ((p.k === 'parking' || p.k === 'forecourt') && height < 1000) || (p.k === 'hangar' && p.name !== 'Hangar' && height < 1300)) { const [x, z] = placeOf(p); put(show(p, x, z, p.k === 'tower' ? p.h! + 8 : p.h! + 4), p.name, 'name', p); }
      if (height < 1700) {
        // (a taxiway is mapped in many pieces: its letter again only some way on)
        const said: { r: string; p: P2 }[] = [];
        for (const p of a.parts) if (p.k === 'taxiway' && p.ref) { const [x, z] = placeOf(p), q = show(p, x, z, 0); if (!q || said.some((s) => s.r === p.ref && Math.hypot(s.p[0] - q[0], s.p[1] - q[1]) < 200)) continue; const n = this.tags.length; put(q, p.ref, 'taxiway', p); if (this.tags.length > n) said.push({ r: p.ref, p: q }); }
      }
      if (height < 650) for (const p of a.parts) if ((p.k === 'stand' && p.ref) || (p.k === 'gate' && height < 420)) put(show(p, p.x!, p.z!, p.k === 'gate' ? 7 : 11), p.k === 'gate' ? 'Gate' : `Stand ${p.ref}`, 'small', p);
      // what stands: its walls and roof on screen
      if (M && height < 1600) for (const p of a.parts) {
        const g = p.k === 'hangar' || p.k === 'terminal' || p.k === 'parking' || p.k === 'forecourt' ? p.r! : p.k === 'tower' ? [-1, -1, 1, -1, 1, 1, -1, 1].map((v, i) => (i % 2 ? p.z! : p.x!) + v * p.s! * 1.2) : null;
        if (!g) continue;
        const lo: (P2 | null)[] = [], hi: (P2 | null)[] = []; for (let i = 0; i < g.length; i += 2) { lo.push(to(g[i], g[i + 1])); hi.push(to(g[i], g[i + 1], p.h!)); }
        if ([...lo, ...hi].some((q) => !q) || !hi.some((q) => q![0] > 0 && q![0] < w && q![1] > 0 && q![1] < h)) continue;
        const [x, z] = placeOf(p); this.bodies.push({ spot: { a, p, x, z }, faces: [hi as P2[], ...lo.map((q, i): P2[] => { const j = (i + 1) % lo.length; return [q!, lo[j]!, hi[j]!, hi[i]!]; })] });
      }
    }
    ctx.restore();
    return taken;
  }

  /** Runways from far off, the picked part's outline, and the names. */
  paint(ctx: CanvasRenderingContext2D) {
    const to = this.to;
    if (!to) return;
    const line = (p: ArrayLike<number>, close = false, up3: (x: number, z: number) => number = () => 0) => { ctx.beginPath(); let up = true; for (let i = 0; i < p.length; i += 2) { const q = to(p[i], p[i + 1], up3(p[i], p[i + 1])); if (!q) { up = true; continue; } if (up) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]); up = false; } if (close) ctx.closePath(); };
    ctx.save(); ctx.lineJoin = 'round';
    if (this.far) for (const a of this.list) for (const p of a.parts) if (p.k === 'runway') { line(p.p!); ctx.globalAlpha = 0.7; ctx.strokeStyle = ink.text; ctx.lineWidth = 2.5; ctx.stroke(); }
    const one = (a: Airport, p: Part | null) => {
      ctx.globalAlpha = 1; ctx.strokeStyle = ink.text; ctx.lineWidth = 2;
      if (!p) { line(a.ring, true); ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]); return; }
      const box = (u: number, v: number) => { const c = Math.cos(p.rot!), s = Math.sin(p.rot!); line([[u, v], [u, -v], [-u, -v], [-u, v]].flatMap(([m, n]) => [p.x! + c * m + s * n, p.z! + s * m - c * n]), true); ctx.stroke(); };
      // (what stands is outlined along the edge of its roof)
      if (p.r) { const b = p.big, roof = b && [...b.roof, b.roof[0], b.roof[1]]; line(p.r, true, (x, z) => (b ? (lineDist(roof!, x, z) < 4 ? b.top : b.pier) : p.k === 'apron' ? 0 : p.h ?? 0)); ctx.stroke(); }
      else if (p.runs) for (const r of p.runs) { line(r); ctx.stroke(); }
      else if (p.p) { const g = side(p.p, (p.w ?? 5) / 2); line(g, true); ctx.stroke(); }
      else if (p.k === 'stand') box(p.wide ? 32 : 19, p.wide ? 31 : 18); else if (p.k === 'crossing') box(p.len! / 2 + 2, p.w! / 2 + 1.5); else if (p.k === 'hold') box(5, p.w! / 2 + 7); else if (p.k === 'gate') box(4, p.w! / 2 + 6);
      else { const r = p.k === 'tower' ? p.s! * 1.8 : p.s ?? 3; line(Array.from({ length: 48 }, (_, i) => (i % 2 ? p.z! + r * Math.sin(((i >> 1) / 24) * 2 * Math.PI) : p.x! + r * Math.cos(((i >> 1) / 24) * 2 * Math.PI))), true); ctx.stroke(); }
    };
    const P = this.picked && this.get(this.picked.id);
    if (P) one(P, P.parts.find((q) => q.id === this.picked!.part) ?? null);
    if (this.hover?.p && !(P && this.hover.p.id === this.picked!.part)) one(this.hover.a, this.hover.p);
    ctx.globalAlpha = 1; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const t of this.tags) {
      const [x0, y0, x1, y1] = t.box, on = this.hover?.a === t.spot.a && this.hover?.p === t.spot.p;
      ctx.font = t.look === 'name' ? FONT : SIGN;
      ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, t.look === 'name' ? 9 : 3);
      ctx.fillStyle = t.look === 'runway' ? '#b3332c' : t.look === 'taxiway' ? '#17181a' : on ? ink.text : ink.halo; ctx.fill();
      if (t.look === 'taxiway') { ctx.strokeStyle = '#e8b923'; ctx.lineWidth = on ? 2 : 1; ctx.stroke(); } else if (on && t.look === 'runway') { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
      ctx.fillStyle = t.look === 'runway' ? '#fff' : t.look === 'taxiway' ? '#f2c52e' : on ? (ink.text === '#1f2328' ? '#fff' : '#16181b') : ink.text; ctx.fillText(t.text, (x0 + x1) / 2, (y0 + y1) / 2 + 0.5);
    }
    ctx.restore();
  }
}
/** The outline of a band along a line. */
function side(p: number[], h: number): number[] {
  const l: number[] = [], r: number[] = [];
  for (let i = 0; i < p.length; i += 2) { const a = Math.max(0, i - 2), b = Math.min(p.length - 2, i + 2), dx = p[b] - p[a], dz = p[b + 1] - p[a + 1], L = Math.hypot(dx, dz) || 1; l.push(p[i] + (dz / L) * h, p[i + 1] - (dx / L) * h); r.unshift(p[i] - (dz / L) * h, p[i + 1] + (dx / L) * h); }
  return [...l, ...r];
}
