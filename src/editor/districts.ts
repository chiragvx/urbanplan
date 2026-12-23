// The city's districts, the areas in them and the locales in those, each at its own distance: far out a colour and a
// name per district; nearer, the areas a large one is made of; nearer still, over the streets, the names of its
// neighbourhoods. Borders are the city's; a locale it hasn't outlined is only a name. A click on any flies into it.
// (public/regions/<city>/districts.json.gz, made by tools/dp34/districts.py)
import * as THREE from 'three/webgpu';
import { fetchText } from '../data/region';
import { ink } from './ink';

/** a place on the map: where its name goes, how much room it has there (m), its outline when there is one */
export interface Spot { name: string; x: number; z: number; r: number; rings: number[][]; areas?: Spot[] }
export interface District extends Spot { km2: number; color: number }
/** `rank`: 0 a suburb, 1 a neighbourhood, 2 smaller */
interface Locale extends Spot { rank: number }

/** muted, and apart from each other in light and dark; the file gives neighbours different ones */
const FILL = ['#5b8def', '#e0935a', '#4fae8b', '#c46fa8', '#c9b14a', '#7f79d6', '#d5706b'];
/** 0 at a, 1 at b */
const ramp = (v: number, a: number, b: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** how strongly each level shows, by the view's height (m of ground, top to bottom) */
const levels = (v: number) => ({ district: ramp(v, 3200, 4400), area: ramp(v, 9500, 7500) * ramp(v, 1100, 1800), locale: ramp(v, 3300, 2700) * ramp(v, 300, 500) });

type P2 = [number, number];
type Box = [number, number, number, number];
const inside = (r: P2[], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
};

export class Districts {
  list: District[] = [];
  private locales: Locale[] = [];
  hover: Spot | null = null;
  /** how much each level shows: 0 not … 1 fully */
  show = { district: 0, area: 0, locale: 0 };
  /** as last drawn, on screen: what a click is on is what was seen there */
  private drawn: { d: District; rings: P2[][]; areas: { a: Spot; rings: P2[][] }[] }[] = [];
  private names: { l: Locale; box: Box }[] = [];

  async load(base: string) {
    const f = JSON.parse(await fetchText(base + 'districts.json.gz'));
    this.locales = (f.locales ?? []).map(([name, x, z, rank, rings]: [string, number, number, number, number[][]?]) => ({ name, x, z, rank, r: 0, rings: rings ?? [] }));
    this.list = f.districts;
  }

  /** The view's height (m of ground), when it's the viewer's; whether anything shows. */
  look(height: number | null) {
    this.show = height === null || !this.list.length ? { district: 0, area: 0, locale: 0 } : levels(height);
    return this.show.district + this.show.area + this.show.locale > 0;
  }

  /** What's at a point on the overlay: a locale's name, or while they're coloured, the area or the district there. */
  at(x: number, y: number): Spot | null {
    if (this.show.locale > 0.5) { const n = this.names.find((n) => x > n.box[0] && x < n.box[2] && y > n.box[1] && y < n.box[3]); if (n) return n.l; }
    if (this.show.district < 0.5) return null;
    const on = (rings: P2[][]) => rings.some((r) => inside(r, x, y)), s = this.drawn.find((s) => on(s.rings));
    return (this.show.area > 0.5 && s?.areas.find((a) => on(a.rings))?.a) || s?.d || null;
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, to: (x: number, z: number) => P2 | null, cam: THREE.Camera | null, height: (x: number, z: number) => number, keep: Box[] = []) {
    this.drawn = []; this.names = [];
    const S = this.show;
    const M = cam ? new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements : null;
    // 3D: cut at a plane in front of the camera, so what's behind it can't fold over the picture
    const flat = (r: number[]): P2[] => {
      if (!M) { const o: P2[] = []; for (let i = 0; i < r.length; i += 2) o.push(to(r[i], r[i + 1])!); return o; }
      const q: [number, number, number][] = [];
      for (let i = 0; i < r.length; i += 2) { const x = r[i], z = r[i + 1], y = height(x, z); q.push([M[0] * x + M[4] * y + M[8] * z + M[12], M[1] * x + M[5] * y + M[9] * z + M[13], M[3] * x + M[7] * y + M[11] * z + M[15]]); }
      const o: P2[] = [], N = 50;
      const put = (p: [number, number, number]) => o.push([((p[0] / p[2] + 1) / 2) * w, ((1 - p[1] / p[2]) / 2) * h]);
      for (let i = 0; i < q.length; i++) {
        const a = q[i], b = q[(i + 1) % q.length];
        if (a[2] >= N) put(a);
        if ((a[2] >= N) !== (b[2] >= N)) { const t = (N - a[2]) / (b[2] - a[2]); put([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, N]); }
      }
      return o;
    };
    const seen = (rings: P2[][]) => rings.some((r) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); } return x1 > 0 && x0 < w && y1 > 0 && y0 < h; });
    const flats = (rings: number[][]) => { const f = rings.map(flat).filter((r) => r.length > 2); return seen(f) ? f : []; };
    const trace = (rings: P2[][]) => { ctx.beginPath(); for (const r of rings) { r.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); } };
    ctx.save();
    ctx.lineJoin = 'round'; ctx.strokeStyle = ink.outline;
    if (S.district + S.area > 0) for (const d of this.list) {
      const rings = flats(d.rings);
      if (!rings.length) continue;
      const areas = S.area > 0 ? (d.areas ?? []).map((a) => ({ a, rings: flats(a.rings) })).filter((a) => a.rings.length) : [];
      this.drawn.push({ d, rings, areas });
      const on = d === this.hover;
      ctx.fillStyle = FILL[d.color % FILL.length];
      if (S.district > 0) { trace(rings); ctx.globalAlpha = S.district * (on ? 0.55 : 0.36); ctx.fill(); }
      for (const a of areas) {
        trace(a.rings);
        if (a.a === this.hover && S.district > 0) { ctx.globalAlpha = S.district * 0.35; ctx.fill(); }
        ctx.globalAlpha = S.area * (a.a === this.hover ? 0.9 : 0.4); ctx.lineWidth = a.a === this.hover ? 2 : 1; ctx.stroke();
      }
      const line = Math.max(S.district, S.area * 0.55);
      trace(rings); ctx.globalAlpha = line * (on ? 1 : 0.8); ctx.lineWidth = on ? 2.5 : areas.length ? 1.8 : 1; ctx.stroke();
    }
    // names: the largest places first, where there's room and none is in the way
    const taken: Box[] = [...keep]; // (what's written there already)
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const write = (name: string, c: P2, size: number, weight: number, alpha: number, room: number, must = false): Box | null => {
      if (c[0] < -80 || c[0] > w + 80 || c[1] < 0 || c[1] > h) return null;
      ctx.font = `${weight} ${size.toFixed(1)}px Geist, Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(name).width, box: Box = [c[0] - tw / 2 - 5, c[1] - size * 0.75, c[0] + tw / 2 + 5, c[1] + size * 0.75];
      if (!must && (tw > room || taken.some((t) => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1]))) return null;
      taken.push(box);
      ctx.globalAlpha = alpha; ctx.lineWidth = size > 12 ? 3.5 : 3; ctx.strokeStyle = ink.halo; ctx.fillStyle = ink.text;
      ctx.strokeText(name, c[0], c[1]); ctx.fillText(name, c[0], c[1]);
      return box;
    };
    /** on screen: where its name goes, and how wide it is there */
    const place = (d: Spot): [P2, number] | null => {
      const c = flat([d.x, d.z])[0], e = flat([d.x + d.r, d.z])[0], g = flat([d.x, d.z + d.r])[0];
      return c && e && g ? [c, 2 * Math.max(Math.hypot(e[0] - c[0], e[1] - c[1]), Math.hypot(g[0] - c[0], g[1] - c[1]))] : null;
    };
    const first = (a: Spot, b: Spot) => (b === this.hover ? 1 : 0) - (a === this.hover ? 1 : 0) || b.r - a.r;
    if (S.district > 0) for (const { d } of [...this.drawn].sort((a, b) => first(a.d, b.d))) {
      const p = place(d);
      if (p) write(d.name, p[0], Math.min(17, Math.max(11, p[1] / 7)), 600, S.district, p[1] * 1.35, d === this.hover);
    }
    if (S.area > 0) for (const { a, d } of this.drawn.flatMap((s) => s.areas.map((a) => ({ a: a.a, d: s.d }))).sort((a, b) => first(a.a, b.a))) {
      const p = place(a);
      if (p && !(a.name === d.name && S.district > 0.5)) write(a.name, p[0], Math.min(14, Math.max(10.5, p[1] / 9)), 600, S.area * 0.92, p[1] * 1.5, a === this.hover);
    }
    if (S.locale > 0) {
      // (3D: those far behind what's looked at stay out of it)
      const near: { l: Locale; c: P2; far: number }[] = [];
      for (const l of this.locales) {
        const c = flat([l.x, l.z])[0];
        if (!c || c[0] < 0 || c[0] > w || c[1] < 0 || c[1] > h) continue;
        const e = flat([l.x + 50, l.z])[0], g = flat([l.x, l.z + 50])[0];
        if (e && g) near.push({ l, c, far: Math.max(Math.hypot(e[0] - c[0], e[1] - c[1]), Math.hypot(g[0] - c[0], g[1] - c[1])) });
      }
      const mid = near.length ? near.map((n) => n.far).sort((a, b) => a - b)[near.length >> 1] : 0;
      for (const { l, far } of near) if (l.rings.length && far > mid * 0.5) { const rings = flats(l.rings); if (rings.length) { trace(rings); ctx.setLineDash([4, 3]); ctx.globalAlpha = S.locale * 0.6; ctx.strokeStyle = ink.outline; ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]); } }
      near.sort((a, b) => a.l.rank - b.l.rank || b.far - a.far);
      for (const { l, c, far } of near) if (far > mid * 0.5) { const box = write(l.name, c, l.rank ? 11 : 12.5, l.rank ? 500 : 600, S.locale * 0.9, Infinity, l === this.hover); if (box) this.names.push({ l, box }); }
    }
    ctx.restore();
  }
}
