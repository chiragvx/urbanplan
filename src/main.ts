// UrbanPlan — map editor: 2D plan editing with an instant 3D view, on top of the baked city.
import { render, h } from 'preact';
import { inject } from '@vercel/analytics';
import { App } from './app/app';
import { Home } from './ui/Home';
import { cities, cityOf } from './app/cities';
import { parse } from './doc/format';
import { firstTime } from './ui/tour';
import { begin } from './suite/swap';
import { isPhone } from './device';

// Vercel Web Analytics (page views; a no-op off Vercel)
inject();

const $ = (id: string) => document.getElementById(id)!;
// a city (a region streamed in pieces), a single tile (?tile=kp), or a published map (?map=…, on its own city);
// with none of them, the start menu
const Q = new URLSearchParams(location.search);

/** The city a published map opens on: the one it was made on. */
async function sourceOf(): Promise<{ tile?: string; region?: string }> {
  if (Q.get('tile')) return { tile: Q.get('tile')! };
  if (Q.get('region')) return { region: Q.get('region')! };
  const list = await cities();
  try {
    const r = await fetch(Q.get('map')!);
    const c = r.ok ? cityOf(list, parse(await r.text()).meta.tile) : undefined;
    if (c) return { region: c.id };
  } catch { /* opened below, with its own error */ }
  return { region: list[0]?.id ?? 'pune' };
}

async function boot() {
  const progress = (f: number, msg: string) => { $('load-bar').style.width = `${Math.round(f * 100)}%`; $('load-msg').textContent = msg; };
  const app = new App();
  let city: string | undefined;
  try {
    const src = await sourceOf();
    if (src.region) {
      const c = (await cities()).find((x) => x.id === src.region);
      city = c?.name;
      if (c) $('load-sub').textContent = `Edit the city in 2D, see it in 3D — ${c.name}`;
    }
    await app.boot(src, progress);
  } catch (e) {
    console.error(e);
    $('load-msg').textContent = `Could not start: ${(e as Error).message}`;
    return;
  }
  await begin(app, 'editor', city);
  if (import.meta.env.DEV && Q.has('fix')) await import('./fix/FixPanel').then((m) => m.mountFix(app));
  $('loading').hidden = true;
  // (not for someone sent here to do one thing: a road to edit, a plot to draw)
  if (!['road', 'tool', 'plot', 'fix'].some((k) => Q.has(k))) firstTime('editor', 900);
  if (import.meta.env.DEV) Object.assign(window, { __app: app });
}

// film mode (dev only): renders a "What If" episode on the film set, no UI (src/film, tools/film/README.md)
if (import.meta.env.DEV && Q.has('film')) void import('./film/boot').then((m) => m.bootFilm(Q));
// a phone gets the viewer (docs/plans/suite.md), on the same city, place and map
else if (isPhone()) location.replace(`${import.meta.env.BASE_URL}map/${location.search}${location.hash}`);
else if (Q.has('region') || Q.has('tile') || Q.has('map')) boot();
else {
  $('loading').hidden = true;
  $('shell').hidden = true;
  render(h(Home, {}), $('home'));
}
