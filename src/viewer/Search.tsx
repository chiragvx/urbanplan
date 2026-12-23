// Search in the viewer: localities, roads, buildings, stations and stops of the whole city (src/search/find.ts), by type
// with the best and the closest first. Picking one flies there and marks it.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { far, finder, KIND_LABEL, latLon, unpack, type Item, type Kind, type SearchFile } from '../search/find';
import { fetchText } from '../data/region';
import { Icon } from '../ui/components';
import { ui } from '../ui/ctx';

const RECENT = 'urbanplan:phone-recent';
const ONE: Record<Kind, string> = { area: 'Area', road: 'Road', building: 'Building', stop: 'Station or stop' };
let loaded: Promise<{ items: Item[]; whole: boolean }> | null = null;

/** The city's names; without its file (a single tile, or offline), the ones on the map around you. */
function load() {
  return (loaded ??= (async () => {
    try { return { items: unpack(JSON.parse(await fetchText(`${ui.app.basePath}search.json.gz`)) as SearchFile), whole: true }; } catch { loaded = null; }
    const items: Item[] = [];
    for (const b of ui.doc.all('building')) if (b.name) items.push({ kind: 'building', id: b.id, name: b.name, alt: [], x: b.outer[0], z: b.outer[1], size: 50, near: '' });
    const seen = new Set<string>();
    for (const s of ui.doc.all('section')) if (s.name && !seen.has(s.name)) { seen.add(s.name); const p = s.path[0]; items.push({ kind: 'road', id: s.road ?? s.id, name: s.name, alt: [], x: p.x, z: p.z, size: 400, near: '', roads: s.road ? [s.road] : [] }); }
    return { items, whole: false };
  })());
}
const recent = (): Item[] => { try { return (JSON.parse(localStorage.getItem(RECENT) ?? '{}')[ui.doc.meta.tile] ?? []) as Item[]; } catch { return []; } };
function remember(it: Item) {
  try {
    const all = JSON.parse(localStorage.getItem(RECENT) ?? '{}');
    all[ui.doc.meta.tile] = [it, ...recent().filter((r) => r.id !== it.id)].slice(0, 5);
    localStorage.setItem(RECENT, JSON.stringify(all));
  } catch { /* storage off */ }
}

export function Search(p: { close: () => void; pick: (it: Item) => void }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState<{ items: Item[]; whole: boolean } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const from = useMemo(() => { return ui.E.centre; }, []);
  useEffect(() => { input.current?.focus(); void load().then(setData); }, []);
  const find = useMemo(() => data && finder(data.items), [data]);
  const at = latLon(q), typed = q.trim().length > 1;
  const groups = useMemo(() => (find && typed ? find(q, from) : []), [find, q]);
  const d = (it: Item) => Math.hypot(it.x - from[0], it.z - from[1]);
  const start = useMemo(() => {
    const areas = (data?.items ?? []).filter((i) => i.kind === 'area').sort((a, b) => d(a) - d(b)).slice(0, 6), r = recent();
    return [...(r.length ? [{ label: 'Recent', hits: r }] : []), ...(areas.length ? [{ label: 'Around here', hits: areas }] : [])];
  }, [data]);
  const go = (it: Item) => { remember(it); p.pick(it); };
  const show = typed ? groups.map((g) => ({ label: KIND_LABEL[g.kind], hits: g.hits as Item[] })) : start;
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); p.close(); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const box = e.currentTarget as HTMLElement, all = [box.querySelector('input')!, ...box.querySelectorAll<HTMLElement>('.pv-hit')];
    all[Math.min(all.length - 1, Math.max(0, all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  let place: Item | null = null;
  if (at) {
    const [x, z] = ui.app.fromLatLon(at[0], at[1]);
    if (ui.app.inCity(x, z)) place = { kind: 'area', id: `at:${x}`, name: `${at[0]}, ${at[1]}`, alt: [], x, z, size: 150, near: '' };
  }
  return (
    <>
    <div class="pv-away" onClick={p.close} />
    <div class="pv-search" role="dialog" aria-label="Search the city" onKeyDown={keys}>
      <form class="pv-box" onSubmit={(e) => { e.preventDefault(); const it = place ?? (typed ? show[0]?.hits[0] : null); if (it) go(it); }}>
        <Icon.search size={17} />
        <input ref={input} type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck={false} aria-label="Search roads, buildings and places" placeholder="Roads, buildings, places" value={q} onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} />
        <button type="button" onClick={p.close}>Cancel</button>
      </form>
      <div class="pv-results" aria-live="polite">
        {!data && <p class="muted">Loading the city’s names…</p>}
        {data && !data.whole && <p class="muted">Only the part of the city on screen can be searched right now.</p>}
        {place && <button class="pv-hit" onClick={() => go(place!)}><span><b>{place.name}</b><small>Coordinates</small></span></button>}
        {show.map((g) => (
          <section key={g.label}>
            <h2>{g.label}</h2>
            {g.hits.map((it) => (
              <button key={it.id} class="pv-hit" onClick={() => go(it)}>
                <span><b>{it.name}</b><small>{[typed ? it.alt[0] : ONE[it.kind], it.near && it.near !== it.name ? it.near : ''].filter(Boolean).join(' · ')}</small></span>
                <em>{far(d(it))}</em>
              </button>
            ))}
          </section>
        ))}
        {data && typed && !show.length && !place && <p class="muted">Nothing called “{q.trim()}” in {ui.app.region?.city ?? 'this map'}. Many buildings have no name on the map: try the road or area instead.</p>}
        {data && at && !place && <p class="muted">That point is outside this city.</p>}
      </div>
    </div>
    </>
  );
}

/** The point on the ground that was tapped. */
export function Dot(p: { x: number; z: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useStand(el, p.x, p.z, () => 0, 'translate(-50%, -50%)');
  return <span ref={el} class="pv-dot" />;
}

/** Keep an element over a point of the city as the view moves. */
function useStand(el: { current: HTMLElement | null }, x: number, z: number, lift: () => number, by: string) {
  useEffect(() => {
    let id = 0;
    const tick = () => {
      const b = el.current, s = ui.E.project(x, z, lift());
      if (b) { b.style.visibility = s ? 'visible' : 'hidden'; if (s) b.style.transform = `translate(${s[0]}px, ${s[1]}px) ${by}`; }
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [x, z]);
}

/** The place found, named where it stands. */
export function Pin(p: { it: Item; close: () => void }) {
  const el = useRef<HTMLButtonElement>(null);
  useStand(el, p.it.x, p.it.z, () => ui.app.foundHeight + 4, 'translate(-50%, -100%)');
  return <button ref={el} class="pv-pin" aria-label={`${p.it.name}: remove the marker`} onClick={p.close}><span>{p.it.name}</span><Icon.close size={12} /></button>;
}
