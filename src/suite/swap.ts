// Edit and Done: the viewer and the editor are one page over the same live map (docs/plans/suite.md). Each side's
// panels are loaded the first time they're needed, so the viewer stays light; the city, the camera and the plan
// don't move. The address follows (/map/ ↔ /app/), so a reload, a link and Back all do what they say.
import type { App } from '../app/app';
import { select, toast } from '../editor/state';
import { setUI } from '../ui/ctx';
import { startTheme } from '../ui/theme';
import { editorLink, viewerLink, type Then } from './links';

type Side = 'viewer' | 'editor';
let app: App, city: string | undefined, now: Side, busy = false, behind = false, off: () => void = () => {};

const mount = async (side: Side) => (side === 'editor' ? (await import('../ui/mountEditor')).mountEditor(app) : (await import('../viewer/mountViewer')).mountViewer(app, city));
const fit = () => { app.engine.resize(); app.E.resize(); };

/** The first side of the page, once the app is up. */
export async function begin(a: App, side: Side, name?: string) {
  app = a; now = side; city = name;
  setUI({ E: app.E, doc: app.doc, C: app.C, issues: app.issues, app });
  document.body.classList.toggle('viewer', side === 'viewer');
  off = await mount(side);
  startTheme();
  // the map changes size with the window, docked panels and the side showing: keep the renderer + overlay in step
  new ResizeObserver(fit).observe(document.getElementById('overlay')!);
  fit();
  addEventListener('popstate', follow);
}

/** Back or Forward: the side the address names (once a change of sides already on its way is over). */
function follow() {
  if (busy) { behind = true; return; }
  const to: Side = /\/map\/$/.test(location.pathname) ? 'viewer' : 'editor';
  if (to !== now) void (to === 'viewer' ? toViewer(false) : toEditor(undefined, false));
}

async function swap(side: Side, ready: () => Promise<void>, url?: () => string) {
  if (busy || now === side) return false;
  busy = true;
  try {
    // (its code first: nothing on screen changes until it's here)
    await (side === 'editor' ? import('../ui/mountEditor') : import('../viewer/mountViewer'));
    await ready();
    off();
    if (url) history.pushState(null, '', url()); // (first: the bar reads which map it names)
    document.body.classList.toggle('viewer', side === 'viewer');
    off = await mount(side);
    now = side;
    fit();
    return true;
  } catch (e) {
    console.error(e);
    toast('Couldn’t switch: check your connection and try again', 'error');
    return false;
  } finally {
    busy = false;
    if (behind) { behind = false; follow(); }
  }
}

/** Edit: the tools come in over the map as it stands, with a road picked or the plot tool in hand when asked. */
export async function toEditor(then?: Then, push = true) {
  const url = editorLink(app);
  if (!(await swap('editor', () => app.beginEditing(), push ? () => url : undefined))) return;
  if (then && 'road' in then && app.doc.get(then.road)?.kind === 'road') select([{ kind: 'road', id: then.road }]);
  if (then && 'tool' in then) app.E.setTool('plot');
}

/** Done: the map is saved, the tools go, and what was changed stays on the map. */
export async function toViewer(push = true) {
  if (!(await swap('viewer', () => app.finishEditing(), push ? () => viewerLink(app) : undefined))) return;
  document.title = `${city ?? 'City'} — UrbanPlan`;
}
