// The city's districts, for when the view is far out: official outlines, a colour and a name each, drawn over the
// simplified city. A click on one flies into it. (public/regions/<city>/districts.json.gz, made by tools/dp34/districts.py)
import * as THREE from 'three/webgpu';
import { fetchText } from '../data/region';
import { ink } from './ink';

export interface District { name: string; km2: number; /** where its name goes, and how much room it has there (m) */ x: number; z: number; r: number; color: number; rings: number[][] }

/** muted, and apart from each other in light and dark; the file gives neighbours different ones */
const FILL = ['#5b8def', '#e0935a', '#4fae8b', '#c46fa8', '#c9b14a', '#7f79d6', '#d5706b'];
/** view height (m of ground, top to bottom) where districts start to show, and are fully there */
const FROM = 3200, FULL = 4400;

type P2 = [number, number];
const inside = (r: P2[], x: number, y: number) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
};
export const districtShow = (viewHeight: number) => { const t = Math.min(1, Math.max(0, (viewHeight - FROM) / (FULL - FROM))); return t * t * (3 - 2 * t); };

export class Districts {
  list: District[] = [];
  hover: District | null = null;
  /** 0 not showing … 1 fully */
  show = 0;
  /** as last drawn, on screen: what a click is on is what was seen there */
  private drawn: { d: District; rings: P2[][] }[] = [];

  async load(base: string) { this.list = JSON.parse(await fetchText(base + 'districts.json.gz')).districts; }

  /** The district at a point on the overlay, while they show well enough to be aimed at. */
  at(x: number, y: number): District | null {
    if (this.show < 0.5) return null;
    return this.drawn.find((s) => s.rings.some((r) => inside(r, x, y)))?.d ?? null;
  }

  draw(ctx: CanvasRenderingContext2D, w: number, h: number, to: (x: number, z: number) => P2 | null, cam: THREE.Camera | null, height: (x: number, z: number) => number) {
    this.drawn = [];
    if (this.show <= 0 || !this.list.length) return;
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
    ctx.save();
    ctx.lineJoin = 'round';
    for (const d of this.list) {
      const rings = d.rings.map(flat).filter((r) => r.length > 2);
      if (!rings.length) continue;
      this.drawn.push({ d, rings });
      ctx.beginPath();
      for (const r of rings) { r.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); }
      const on = d === this.hover;
      ctx.fillStyle = FILL[d.color % FILL.length];
      ctx.globalAlpha = this.show * (on ? 0.55 : 0.36); ctx.fill();
      ctx.globalAlpha = this.show * (on ? 1 : 0.8); ctx.strokeStyle = ink.outline; ctx.lineWidth = on ? 2.5 : 1; ctx.stroke();
    }
    // names, the largest first, where there's room and none is in the way
    const taken: [number, number, number, number][] = [];
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const { d } of [...this.drawn].sort((a, b) => (b.d === this.hover ? 1 : 0) - (a.d === this.hover ? 1 : 0) || b.d.r - a.d.r)) {
      const c = flat([d.x, d.z])[0], e = flat([d.x + d.r, d.z])[0], g = flat([d.x, d.z + d.r])[0];
      if (!c || !e || !g) continue;
      const room = 2 * Math.max(Math.hypot(e[0] - c[0], e[1] - c[1]), Math.hypot(g[0] - c[0], g[1] - c[1])), size = Math.min(17, Math.max(11, room / 7));
      ctx.font = `600 ${size.toFixed(1)}px Geist, Inter, system-ui, sans-serif`;
      const tw = ctx.measureText(d.name).width, box: [number, number, number, number] = [c[0] - tw / 2 - 4, c[1] - size * 0.7, c[0] + tw / 2 + 4, c[1] + size * 0.7];
      if (d !== this.hover && (tw > room * 1.35 || taken.some((t) => t[0] < box[2] && t[2] > box[0] && t[1] < box[3] && t[3] > box[1]))) continue;
      taken.push(box);
      ctx.globalAlpha = this.show; ctx.lineWidth = 3.5; ctx.strokeStyle = ink.halo; ctx.fillStyle = ink.text;
      ctx.strokeText(d.name, c[0], c[1]); ctx.fillText(d.name, c[0], c[1]);
    }
    ctx.restore();
  }
}
