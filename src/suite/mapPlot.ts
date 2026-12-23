// A plot going from the city map to UrbanPlan Pro and back. The map writes the plot as a Pro project (its outline,
// the road along each edge, what's built on it) and opens /pro/?new=map; Pro remembers which plot each project came
// from, so the same plot opens the same project again. Both sides keep this in the browser for now
// (docs/plans/suite.md has the account's version).
import type { CloudRef } from '../pro/cloud';
import type { PlotObj } from '../doc/types';
import type { PlotReport } from '../doc/plot';
import { DEFAULT_PROJECT, type EdgeRoad, type ProBuilding, type ProCity, type ProProject, type ProjectUse } from '../pro/project';
import type { SiteElement } from '../doc/site';

/** Where a project's plot is on the city map. */
export interface FromMap {
  /** the map's id and the plot's in it: the pair is one plot */
  map: string; plot: string;
  region: string;
  /** the outline as it came, to tell when it has been redrawn on the map since */
  sig: string;
}
export interface Handoff { project: ProProject; /** what the map had that Pro has no place for */ left: string[] }

const IN = 'urbanplan:suite:plot', KEPT = 'urbanplan:suite:plots', MOST = 12;
const read = <T>(k: string, d: T): T => { try { return (JSON.parse(localStorage.getItem(k) ?? 'null') as T) ?? d; } catch { return d; } };
const r2 = (v: number) => Math.round(v * 100) / 100;

/** The road along each edge of a ring: the nearest one running the same way beside the edge's middle. */
export function edgeRoads(ring: number[], roads: { today: number; dp?: number; pts: ArrayLike<number> }[]): (EdgeRoad | null)[] {
  const n = ring.length / 2, out: (EdgeRoad | null)[] = [];
  let close: { d: number; k: number; road: EdgeRoad } | null = null;
  for (let k = 0; k < n; k++) {
    const i = 2 * k, j = (i + 2) % ring.length, ex = ring[j] - ring[i], ez = ring[j + 1] - ring[i + 1], Le = Math.hypot(ex, ez);
    const mx = (ring[i] + ring[j]) / 2, mz = (ring[i + 1] + ring[j + 1]) / 2;
    let best: { d: number; road: EdgeRoad } | null = null;
    for (const r of roads) {
      const road = { today: r2(r.today), dp: r.dp && r.dp > r.today ? r2(r.dp) : 0 }, reach = Math.max(0, (road.dp - road.today) / 2) + 6;
      for (let s = 0; s + 3 < r.pts.length; s += 2) {
        const ax = r.pts[s], az = r.pts[s + 1], dx = r.pts[s + 2] - ax, dz = r.pts[s + 3] - az, L = Math.hypot(dx, dz);
        if (L < 0.01 || Le < 2 || Math.abs(ex * dz - ez * dx) / (Le * L) > 0.42) continue;
        const t = Math.max(0, Math.min(1, ((mx - ax) * dx + (mz - az) * dz) / (L * L)));
        const d = Math.hypot(mx - ax - dx * t, mz - az - dz * t) - r.today / 2;
        if (d < reach && (!best || d < best.d)) best = { d, road };
        if (!close || d < close.d) close = { d, k, road };
      }
    }
    out.push(best?.road ?? null);
  }
  // (a plot reached down a lane: its nearest road, on the edge that faces it)
  if (close && !out.some(Boolean)) out[close.k] = close.road;
  return out;
}

const USES: Partial<Record<string, ProjectUse>> = { residential: 'residential', commercial: 'commercial', shops: 'shops', hospital: 'hospital', school: 'school', government: 'government', none: 'none' };
const CITY: Record<PlotReport['code'], ProCity> = { udcpr: 'pune', 'dcpr-suburbs': 'mumbai-suburbs', 'dcpr-island': 'mumbai-island' };

/** A map plot as a Pro project: north up on both, so it only moves to its own middle. */
export function toProject(o: PlotObj, r: PlotReport, roads: Parameters<typeof edgeRoads>[1], where: { map: string; region: string; latLon: (x: number, z: number) => [number, number] }): Handoff {
  let cx = 0, cz = 0; const n = o.ring.length / 2;
  for (let i = 0; i < o.ring.length; i += 2) { cx += o.ring[i] / n; cz += o.ring[i + 1] / n; }
  const move = (a: number[]) => a.map((v, i) => r2(v - (i % 2 ? cz : cx)));
  const S = o.site, left: string[] = [];
  const buildings: ProBuilding[] = (S?.buildings ?? []).map(({ auto: _a, ...b }) => { void _a; return { ...b, spine: move(b.spine) }; });
  const elements: SiteElement[] = (S?.elements ?? []).map((x) => ({ ...x, spine: move(x.spine), ...(x.ring ? { ring: move(x.ring) } : {}), ...(x.nodes ? { nodes: move(x.nodes) } : {}) }));
  if (o.rules && Object.keys(o.rules).length) left.push('the rules you changed');
  if (o.basis === 'today' && r.roads.some((x) => x.dp && x.dp > x.today)) left.push('rules by today’s road width');
  if (o.options?.length) left.push('its saved options');
  const use = USES[o.use] ?? 'custom';
  return {
    left,
    project: {
      ...DEFAULT_PROJECT, name: o.name, city: o.congested && r.code === 'udcpr' ? 'pune-congested' : CITY[r.code],
      shape: 'poly', ring: move(o.ring), edgeRoads: edgeRoads(o.ring, roads), at: where.latLon(cx, cz), north: 0, use,
      ...(S ? { mix: S.mix, sizes: S.sizes } : {}),
      ...(buildings.length || elements.length ? { scheme: { buildings, elements } } : {}),
      fromMap: { map: where.map, plot: o.id, region: where.region, sig: move(o.ring).join() },
    },
  };
}

export const sendPlot = (h: Handoff) => localStorage.setItem(IN, JSON.stringify(h));
export const takePlot = (): Handoff | null => { const h = read<Handoff | null>(IN, null); localStorage.removeItem(IN); return h?.project?.fromMap ? h : null; };

interface Kept { map: string; plot: string; p: ProProject; ref: CloudRef; at: number }
export const samePlot = (a?: FromMap, b?: FromMap) => !!a && !!b && a.map === b.map && a.plot === b.plot;
/** The project a plot was last worked on in. */
export const keptPlot = (f: FromMap): Kept | null => read<Kept[]>(KEPT, []).find((k) => k.map === f.map && k.plot === f.plot) ?? null;
/** Keep a project that came from the map, for the next time its plot is opened. */
export function keepPlot(p: ProProject, ref: CloudRef) {
  const f = p.fromMap;
  if (!f) return;
  const rest = read<Kept[]>(KEPT, []).filter((k) => k.map !== f.map || k.plot !== f.plot);
  try { localStorage.setItem(KEPT, JSON.stringify([{ map: f.map, plot: f.plot, p, ref, at: Date.now() }, ...rest].slice(0, MOST))); } catch { /* storage full */ }
}
/** The map over this project's plot, in the viewer or the editor. A plot that began in Pro has only its place. */
export function mapLink(base: string, p: ProProject, side: 'map' | 'app' = 'map'): string | null {
  if (!p.at) return null;
  const f = p.fromMap, region = f?.region || (p.city.startsWith('mumbai') ? 'mumbai' : 'pune');
  const q = `region=${encodeURIComponent(region)}&at=${p.at[0].toFixed(6)},${p.at[1].toFixed(6)},18`;
  return `${base}${side}/?${q}${f ? `&local=${encodeURIComponent(f.map)}&plot=${encodeURIComponent(f.plot)}` : ''}`;
}
