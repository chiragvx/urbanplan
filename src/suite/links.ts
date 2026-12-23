// Links between the products that keep the place: the same city, the same map and the same view (docs/plans/suite.md).
import type { App } from '../app/app';
import { mode } from '../editor/state';

const BASE = import.meta.env.BASE_URL;
/** What the editor should have ready: a road picked, or the plot tool in hand. */
export type Then = { road: string } | { tool: 'plot' };

function here(app: App, keep: string[]) {
  const q = new URLSearchParams(), now = new URLSearchParams(location.search);
  if (app.region) q.set('region', app.region.id); else q.set('tile', app.tile.id);
  for (const k of keep) { const v = now.get(k); if (v) q.set(k, v); }
  q.set('at', app.at);
  return q;
}

/** The editor, where the view is, on the same map (the one the link named, so an edit goes on from what was on screen). */
export function editorLink(app: App, then?: Then): string {
  const q = here(app, ['map', 'local', 'project']);
  for (const [k, v] of Object.entries(then ?? {})) q.set(k, v);
  return `${BASE}app/?${q}`;
}

/** The viewer, where the view is, on the map being edited when it has edits. */
export function viewerLink(app: App): string {
  const q = here(app, ['map']);
  if (!q.has('map') && app.doc.editCount) q.set('local', app.doc.meta.id);
  if (mode.value === '2d') q.set('view', '2d');
  return `${BASE}map/?${q}`;
}
