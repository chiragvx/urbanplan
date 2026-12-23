// Links between the products that keep the place: the same city, the same map and the same view (docs/plans/suite.md).
import type { App } from '../app/app';

const BASE = import.meta.env.BASE_URL;

/** The editor, where the viewer is, on the same map. `then`: a road to pick, or a plot to draw. */
export function editorLink(app: App, then: { road: string } | { tool: 'plot' }): string {
  const q = new URLSearchParams(), here = new URLSearchParams(location.search);
  if (app.region) q.set('region', app.region.id); else q.set('tile', app.tile.id);
  // (the map its link named, so an edit goes on from what was on screen)
  for (const k of ['map', 'local', 'project']) { const v = here.get(k); if (v) q.set(k, v); }
  q.set('at', app.at);
  for (const [k, v] of Object.entries(then)) q.set(k, v);
  return `${BASE}app/?${q}`;
}
