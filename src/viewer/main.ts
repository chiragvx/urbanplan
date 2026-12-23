// UrbanPlan's viewer at /map/: the same city and engine as the editor, without its panels (docs/plans/suite.md).
//   ?region=pune          a city; with none, the one last looked at, else the list of cities (?cities: always the list)
//   ?at=lat,lon,zoom      where; &view=2d for the plan
//   ?map=… / ?local=… / ?project=…   a published map, one of this browser's, or one of the account's, over its city
import { h, render } from 'preact';
import { inject } from '@vercel/analytics';
import { App } from '../app/app';
import { cities, cityOf } from '../app/cities';
import { local } from '../app/storage';
import { parse } from '../doc/format';
import { isPhone } from '../device';
import { viewing } from '../editor/state';
import { setUI } from '../ui/ctx';
import { startTheme } from '../ui/theme';
import { Toasts } from '../ui/Toasts';
import { Cities, CITY, Viewer } from './Viewer';

inject();

const $ = (id: string) => document.getElementById(id)!;
const Q = new URLSearchParams(location.search);
const store = { get: () => { try { return localStorage.getItem(CITY); } catch { return null; } }, set: (v: string) => { try { localStorage.setItem(CITY, v); } catch { /* storage off */ } } };

/** The city to open: the link's, the one its map was made on, or the last one. Null: ask. */
async function source(): Promise<{ tile?: string; region?: string } | null> {
  if (Q.get('tile')) return { tile: Q.get('tile')! };
  if (Q.has('cities')) return null;
  const list = await cities();
  if (Q.get('region')) return { region: Q.get('region')! };
  try {
    const text = Q.get('map') ? await fetch(Q.get('map')!).then((r) => (r.ok ? r.text() : null)) : Q.get('local') ? (await local.get(Q.get('local')!))?.text : null;
    const c = text ? cityOf(list, parse(text).meta.tile) : undefined;
    if (c) return { region: c.id };
  } catch { /* the map says so itself when it's opened */ }
  if (Q.get('map')) return { region: list[0]?.id ?? 'pune' };
  const last = list.find((c) => c.id === store.get());
  return last ? { region: last.id } : null;
}

async function start() {
  const src = await source();
  if (!src) {
    $('loading').hidden = true; $('shell').hidden = true;
    render(h(Cities, {}), $('home'));
    return;
  }
  viewing.value = true;
  document.body.classList.toggle('phone', isPhone());
  const c = (await cities()).find((x) => x.id === src.region);
  if (c) { $('load-sub').textContent = `${c.name} in 2D and 3D`; document.title = `${c.name} — UrbanPlan`; }
  if (src.region && !Q.has('region')) { const u = new URL(location.href); u.searchParams.set('region', src.region); history.replaceState(null, '', u); }
  const app = new App();
  try {
    await app.boot(src, (f, msg) => { $('load-bar').style.width = `${Math.round(f * 100)}%`; $('load-msg').textContent = msg; });
  } catch (e) {
    console.error(e);
    $('load-msg').textContent = `Could not start: ${(e as Error).message}`;
    return;
  }
  if (c) store.set(c.id);
  setUI({ E: app.E, doc: app.doc, C: app.C, issues: app.issues, app });
  app.engine.resize(); app.E.resize();
  app.lookRound();
  render(h('div', {}, h(Viewer, { city: c?.name }), h(Toasts, {})), $('stage-ui'));
  startTheme();
  new ResizeObserver(() => { app.engine.resize(); app.E.resize(); }).observe($('overlay'));
  $('loading').hidden = true;
  if (import.meta.env.DEV) Object.assign(window, { __app: app });
}
void start();
