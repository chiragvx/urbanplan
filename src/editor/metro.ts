// The city's metro and railway over the map: their lines in their colours (dashed: being built or proposed), their stations and
// names, and what connects to what. Fixed: picked and named, never edited. Lines show in 2D and, in 3D, from a height
// where the viaducts are too thin to follow; close up the stations themselves are there and only names are written.
// (public/regions/<city>/metro.json.gz and railway.json.gz, made by tools/rail/stations.mjs and railway.mjs)
import * as THREE from 'three/webgpu';
import type { Station } from '../build/station';
import { fetchText } from '../data/region';
import { ink } from './ink';

export interface MetroLine { id: string; name: string; color: string; open: 0 | 1; /** station ids in order */ stops: string[]; /** km between one and the next */ km: number[]; pts: number[]; mode?: 'rail'; /** railway: where it runs from and to, and which of those lie past the map (1) */ ends?: [string, string]; on?: [0 | 1, 0 | 1] }
export interface MetroPlan { name: string; status: 'building' | 'proposed'; paths: number[][] }
type P2 = [number, number];
export type Box = [number, number, number, number];
const ramp = (v: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Metro {
  lines: MetroLine[] = [];
  stations: Station[] = [];
  plans: MetroPlan[] = [];
  /** shown on the map (the viewer's layers menu) */
  on = { metro: true, rail: true };
  hover: Station | null = null;
  picked: string | null = null;
  private byId = new Map<string, Station>();
  /** as last drawn: dots, names and the stations' own outlines on screen */
  private spots: { s: Station; p: P2; r: number; box?: Box; body: P2[][]; tints?: string[] }[] = [];
  private view: { to(x: number, z: number, up?: number): P2 | null; dots: number; lines: number; h: number; flat: boolean } | null = null;

  async load(base: string, has: { metro?: boolean; railway?: boolean }) {
    const get = async (n: string) => JSON.parse(await fetchText(base + n)), none = { lines: [], stations: [], plans: [] };
    const [f, r] = await Promise.all([has.metro ? get('metro.json.gz') : none, has.railway ? get('railway.json.gz') : none]);
    this.lines = [...r.lines.map((l: MetroLine) => ({ ...l, mode: 'rail' })), ...f.lines]; this.stations = [...f.stations, ...r.stations]; this.plans = f.plans;
    this.byId = new Map(this.stations.map((s) => [s.id, s]));
  }
  get(id: string) { return this.byId.get(id); }
  has(mode: 'metro' | 'rail') { return this.stations.some((s) => (s.mode ?? 'metro') === mode); }
  private shown(o: { mode?: 'rail' }) { return this.on[o.mode ?? 'metro']; }
  linesOf(s: Station) { return s.lines.map((id) => this.lines.find((l) => l.id === id)!).filter(Boolean); }
  /** The station nearest to a point, within `r` m. */
  near(x: number, z: number, r: number) {
    let best: Station | null = null, d = r;
    for (const s of this.stations) { const k = Math.hypot(s.x - x, s.z - z); if (k < d) { d = k; best = s; } }
    return best;
  }

  /** What's at a point on the overlay: a station's dot, its name, or in 3D the station itself. */
  at(x: number, y: number): Station | null {
    const inside = (r: P2[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
    const by = this.spots.filter((q) => q.r > 0 && Math.hypot(q.p[0] - x, q.p[1] - y) < q.r + 6).sort((a, b) => Math.hypot(a.p[0] - x, a.p[1] - y) - Math.hypot(b.p[0] - x, b.p[1] - y))[0]
      ?? this.spots.find((q) => q.box && x > q.box[0] && x < q.box[2] && y > q.box[1] && y < q.box[3]) ?? this.spots.find((q) => q.body.some(inside));
    return by?.s ?? null;
  }

  /**
   * Where everything goes at this view, before the districts' names are written (they keep clear of the boxes returned).
   * `height`: ground seen top to bottom (m); null: not shown.
   */
  plan(ctx: CanvasRenderingContext2D, w: number, h: number, height: number | null, flat: (x: number, z: number) => P2 | null, cam: THREE.Camera | null, ground: (x: number, z: number) => number): Box[] {
    this.spots = []; this.view = null;
    if (height === null || !this.stations.some((s) => this.shown(s))) return [];
    const M = cam ? new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements : null;
    const to = (x: number, z: number, up = 0): P2 | null => {
      if (!M) return flat(x, z);
      const y = ground(x, z) + up, q = M[3] * x + M[7] * y + M[11] * z + M[15];
      if (q < 20) return null;
      return [((M[0] * x + M[4] * y + M[8] * z + M[12]) / q + 1) / 2 * w, (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / q) / 2 * h];
    };
    const dots = ramp(height, 24000, 17000) * (M ? ramp(height, 500, 800) : 1), names = ramp(height, 9000, 7500);
    this.view = { to, dots, lines: M ? ramp(height, 700, 1100) : 1, h: height, flat: !M };
    const boxes: Box[] = [];
    const seen = this.stations.map((s) => {
      if (!this.shown(s)) return null;
      const p = to(s.x, s.z, s.under ? 0 : s.mode ? 10 : 16), e = p && to(s.x + 60, s.z), g = p && to(s.x, s.z + 60);
      return p && e && g && p[0] > -60 && p[0] < w + 60 && p[1] > -20 && p[1] < h + 20 ? { s, p, big: Math.max(Math.hypot(e[0] - p[0], e[1] - p[1]), Math.hypot(g[0] - p[0], g[1] - p[1])) } : null;
    }).filter((q): q is NonNullable<typeof q> => !!q);
    // (3D: those far behind what's looked at go without a name)
    const most = seen.reduce((a, q) => Math.max(a, q.big), 0);
    ctx.save();
    for (const { s, p, big } of seen.sort((a, b) => Number(b.s === this.hover) - Number(a.s === this.hover) || b.big - a.big)) {
      const spot: (typeof this.spots)[number] = { s, p, r: dots > 0.3 ? (s.lines.length > 1 || s.metro ? 6 : 4.5) : 0, body: [] };
      if (height < (M ? 1600 : 3000) && !s.under) for (const up of M ? [8, 16] : [0]) {
        const c = Math.cos(s.rot) * s.len / 2, n = Math.sin(s.rot) * s.len / 2, k = 11 / (s.len / 2), r = [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => to(s.x + c * a - n * k * b, s.z + n * a + c * k * b, up));
        if (r.every(Boolean)) spot.body.push(r as P2[]);
      }
      // (a railway station: its platforms as mapped)
      if (s.plats && spot.body.length) spot.body = s.plats.flatMap((q) => (M ? [2, 5] : [0]).map((up) => outline(q.s).map(([x, z]) => to(x, z, up)))).filter((r): r is P2[] => r.every(Boolean));
      if (s.plats && !M) spot.tints = s.plats.map((q) => q.c ?? s.tint);
      this.spots.push(spot);
      if (s.name && ((names > 0.1 && big > most * 0.3) || s === this.hover || s.id === this.picked)) {
        ctx.font = FONT;
        const tw = ctx.measureText(s.name).width + 22, y = p[1] - (spot.r || 4) - 12, b: Box = [p[0] - tw / 2, y - 9, p[0] + tw / 2, y + 9];
        if (s === this.hover || s.id === this.picked || !boxes.some((t) => t[0] < b[2] && t[2] > b[0] && t[1] < b[3] && t[3] > b[1])) { spot.box = b; boxes.push([b[0], b[1], b[2], p[1] + spot.r + 6]); }
      }
    }
    ctx.restore();
    return boxes;
  }

  /** Lines, dots and names, over whatever is on the overlay. */
  paint(ctx: CanvasRenderingContext2D) {
    const V = this.view;
    if (!V) return;
    /** `off`: pixels to the side, for lines that run beside another */
    const trace = (p: number[], off = 0) => {
      const Q: (P2 | null)[] = []; for (let i = 0; i < p.length; i += 2) Q.push(V.to(p[i], p[i + 1]));
      ctx.beginPath(); let up = true;
      Q.forEach((q, i) => {
        if (!q) { up = true; return; }
        let [x, y] = q;
        if (off) { const a = Q[i - 1] ?? q, b = Q[i + 1] ?? q, L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; x -= ((b[1] - a[1]) / L) * off; y += ((b[0] - a[0]) / L) * off; }
        if (up) ctx.moveTo(x, y); else ctx.lineTo(x, y); up = false;
      });
    };
    const lines = this.lines.filter((l) => this.shown(l)), off = (l: MetroLine) => (l.mode && BESIDE.has(l.id) ? 3.5 * ramp(V.h, 1500, 4000) : 0);
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const wide = V.h > 12000 ? 2.5 : 3.5;
    if (V.lines > 0) {
      if (V.h > 2200 && this.on.metro) for (const g of this.plans) for (const p of g.paths) { trace(p); ctx.globalAlpha = V.lines * (g.status === 'building' ? 0.75 : 0.45); ctx.setLineDash(g.status === 'building' ? [6, 5] : [2, 6]); ctx.lineWidth = 2; ctx.strokeStyle = ink.text; ctx.stroke(); }
      ctx.setLineDash([]);
      for (const l of lines) { trace(l.pts, off(l)); ctx.globalAlpha = V.lines * 0.8; ctx.strokeStyle = ink.halo; ctx.lineWidth = wide + 2.5; ctx.stroke(); }
      for (const l of lines) { trace(l.pts, off(l)); ctx.globalAlpha = V.lines; ctx.setLineDash(l.open ? [] : [7, 6]); ctx.strokeStyle = l.color; ctx.lineWidth = wide; ctx.stroke(); }
      ctx.setLineDash([]);
    }
    // (2D: the platforms' outline)
    if (V.flat) for (const { s, body, tints } of this.spots) for (const [k, r] of body.entries()) { ctx.beginPath(); r.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.globalAlpha = 0.85; ctx.fillStyle = '#e9eaea'; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = tints?.[k] ?? s.tint; ctx.lineWidth = 2; ctx.stroke(); }
    // where trains can be changed between two stations
    if (V.dots > 0 && V.h < 9000) for (const { s, p } of this.spots) for (const id of s.metro ?? []) { const o = this.spots.find((q) => q.s.id === id); if (!o || (!s.mode && id < s.id)) continue; ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(o.p[0], o.p[1]); ctx.globalAlpha = V.dots; ctx.strokeStyle = ink.text; ctx.lineWidth = 4; ctx.stroke(); }
    for (const { s, p, r } of this.spots) if (r > 0) {
      const on = s === this.hover || s.id === this.picked;
      const k = (V.h > 12000 ? 0.65 : 1) * r + (on ? 2 : 0);
      // (round: metro, square: railway)
      ctx.beginPath(); if (s.mode) ctx.roundRect(p[0] - k * 0.92, p[1] - k * 0.92, k * 1.84, k * 1.84, 2); else ctx.arc(p[0], p[1], k, 0, Math.PI * 2);
      ctx.globalAlpha = V.dots; ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = s.lines.length > 1 || s.metro ? '#16181b' : s.tint; ctx.stroke();
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.font = FONT;
    for (const { s, box } of this.spots) if (box) {
      const y = (box[1] + box[3]) / 2, on = s === this.hover || s.id === this.picked;
      ctx.globalAlpha = 1; ctx.fillStyle = on ? ink.text : ink.halo; ctx.beginPath(); ctx.roundRect(box[0], box[1], box[2] - box[0], box[3] - box[1], 9); ctx.fill();
      const L = s.lines.length ? [...new Set(this.linesOf(s).map((l) => l.color))] : [s.tint];
      L.slice(0, 2).forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); if (s.mode) ctx.rect(box[0] + 6 + i * 3, y - 3, 6, 6); else ctx.arc(box[0] + 9 + i * 3, y, 3.5, 0, Math.PI * 2); ctx.fill(); });
      ctx.fillStyle = on ? (ink.text === '#1f2328' ? '#fff' : '#16181b') : ink.text; ctx.fillText(s.name, box[0] + 16 + (L.length > 1 ? 2 : 0), y + 0.5);
    }
    ctx.restore();
  }
}
/** lines drawn a little to the side of the ones they run beside */
const BESIDE = new Set(['H', 'HG', 'T']);
/** A platform's outline from its sections (x, z, half width). */
function outline(s: number[]): P2[] {
  const l: P2[] = [], r: P2[] = [], n = s.length / 3;
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1) * 3, b = Math.min(n - 1, i + 1) * 3, dx = s[b] - s[a], dz = s[b + 1] - s[a + 1], L = Math.hypot(dx, dz) || 1, w = s[i * 3 + 2]; l.push([s[i * 3] + (dz / L) * w, s[i * 3 + 1] - (dx / L) * w]); r.unshift([s[i * 3] - (dz / L) * w, s[i * 3 + 1] + (dx / L) * w]); }
  return [...l, ...r];
}
const FONT = '600 11px Geist, Inter, system-ui, sans-serif';
