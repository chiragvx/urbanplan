// UrbanPlan's viewer: the city in 3D and 2D for anyone, on a computer or a phone, with nothing to edit
// (docs/plans/suite.md). Search, the two views, what's laid over the plan, share; a tap on anything opens its card.
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { cities, type CityEntry } from '../app/cities';
import { docVersion, dpRegionsOn, hover, mode, modeGoal, selection, select, toast } from '../editor/state';
import type { Item } from '../search/find';
import { isPhone } from '../device';
import { BarStart } from '../suite/Bar';
import { editorLink } from '../suite/links';
import { toEditor } from '../suite/swap';
import { Dither } from '../theme/Dither';
import { AccountButton } from '../ui/account';
import { Icon } from '../ui/components';
import { ui } from '../ui/ctx';
import { dark, toggleTheme } from '../ui/theme';
import { Card } from './Card';
import { planHands } from './hands';
import { canPick, placeAt, type Place } from './place';
import { Dot, Pin, Search } from './Search';
import './viewer.css';

const BASE = import.meta.env.BASE_URL;
const HINTED = 'urbanplan:phone-hint';
/** the city last looked at: /map/ opens on it */
export const CITY = 'urbanplan:viewer-city';
const touch = matchMedia('(pointer: coarse)').matches;
const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');

export function Viewer(p: { city?: string }) {
  void docVersion.value;
  const [hint, setHint] = useState(() => { try { return !localStorage.getItem(HINTED); } catch { return true; } });
  const [searching, setSearching] = useState(false);
  const [found, setFound] = useState<Item | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const m = ui.doc.meta, at = new URLSearchParams(location.search), name = at.has('map') ? m.name : p.city ?? 'City';
  const mine = !at.has('map') && (at.has('local') || at.has('project')) && ui.doc.editCount > 0;

  // (its ring on the map goes with the card)
  useEffect(() => { ui.app.metro.picked = place?.kind === 'station' ? place.id : null; ui.app.airports.picked = place?.kind === 'airport' ? place : null; ui.E.overlayDirty = true; }, [place]);
  const toStation = (id: string) => { const s = ui.app.metro.get(id); if (!s) return; setFound(null); ui.app.forget(); ui.app.flyTo(s.x, s.z, 520); setPlace({ kind: 'station', id, x: s.x, z: s.z }); };
  const clear = () => { setFound(null); setPlace(null); ui.app.forget(); };
  const pick = (it: Item) => {
    setSearching(false); setPlace(null); setFound(it); setHint(false);
    const st = it.kind === 'stop' ? ui.app.metro.get(it.id) : null;
    if (st) { toStation(st.id); return; }
    const [aid, part] = it.id.startsWith('air:') ? it.id.slice(4).split('/') : [], air = aid ? ui.app.airports.get(aid) : null;
    if (air) { setFound(null); ui.app.forget(); ui.app.flyTo(it.x, it.z, part ? 700 : 3200); setPlace({ kind: 'airport', id: air.id, part, x: it.x, z: it.z }); return; }
    void ui.app.visit(it).then((s) => { if (s) setPlace({ ...s, x: it.x, z: it.z, name: it.name }); });
  };
  // (the outline follows what's picked, also while the view stands still)
  useEffect(() => selection.subscribe(() => { ui.E.overlayDirty = true; }), []);
  useEffect(() => {
    if (!hint) return;
    const t = setTimeout(() => { setHint(false); try { localStorage.setItem(HINTED, '1'); } catch { /* storage off */ } }, 6000);
    return () => clearTimeout(t);
  }, [hint]);
  useEffect(() => {
    const { E, app } = ui, c = app.controls, was = { pick: E.canPick, click: c.onClick, hover: c.onHover };
    E.canPick = canPick;
    let last = { t: 0, x: 0, y: 0 };
    const districtAt = (x: number, y: number) => { const r = app.engine.canvas.getBoundingClientRect(); return app.districts.at(x - r.left, y - r.top); };
    /** far out the districts are what the pointer is on; true: nothing else is */
    const overDistrict = (x: number, y: number) => {
      const d = districtAt(x, y);
      if (d !== app.districts.hover) { app.districts.hover = d; E.overlayDirty = true; }
      if (d) { app.engine.canvas.style.cursor = 'pointer'; if (hover.value) { hover.value = null; E.overlayDirty = true; } }
      return !!d;
    };
    const overStation = (x: number, y: number) => {
      const r = app.engine.canvas.getBoundingClientRect(), s = app.metro.at(x - r.left, y - r.top);
      if (s !== app.metro.hover) { app.metro.hover = s; E.overlayDirty = true; }
      if (s) { app.engine.canvas.style.cursor = 'pointer'; if (hover.value) { hover.value = null; E.overlayDirty = true; } if (app.districts.hover) app.districts.hover = null; }
      return !!s;
    };
    /** an airport's name, sign or building; `ground`: also what's painted or laid on the ground there */
    const overAirport = (x: number, y: number, ground = false) => {
      const r = app.engine.canvas.getBoundingClientRect();
      let s = app.airports.at(x - r.left, y - r.top);
      if (!s && ground) { const at = placeAt(x, y); if (at !== 'far' && at.kind === 'airport' && at.part) { const a = app.airports.get(at.id)!; s = { a, p: a.parts.find((p) => p.id === at.part)!, x: at.x, z: at.z }; } }
      const was = app.airports.hover;
      if (s?.p !== was?.p || s?.a !== was?.a) { app.airports.hover = s; E.overlayDirty = true; }
      if (s) { app.engine.canvas.style.cursor = 'pointer'; if (hover.value) { hover.value = null; E.overlayDirty = true; } if (app.districts.hover) app.districts.hover = null; }
      return !!s;
    };
    const planHover = (e: PointerEvent) => { if (mode.value === '2d' && !touch && !e.buttons && !overStation(e.clientX, e.clientY) && !overAirport(e.clientX, e.clientY, true) && !overDistrict(e.clientX, e.clientY)) app.engine.canvas.style.cursor = ''; };
    app.engine.canvas.addEventListener('pointermove', planHover);
    const tap = (x: number, y: number) => {
      const t = performance.now();
      // twice: closer
      if (t - last.t < 350 && Math.hypot(x - last.x, y - last.y) < 30) {
        last.t = 0;
        if (mode.value === '3d') { c.zoomAt(x, y, 0.45); return; }
        const V = E.view, r = app.engine.canvas.getBoundingClientRect(), [wx, wz] = V.toWorld(x - r.left, y - r.top), s = Math.min(V.maxScale, V.scale * 2);
        V.goTo(wx - (x - r.left - V.w / 2) / s, wz - (y - r.top - V.h / 2) / s, s, 250);
        return;
      }
      last = { t, x, y };
      setHint(false);
      const r = app.engine.canvas.getBoundingClientRect(), S = app.metro.at(x - r.left, y - r.top);
      if (S) { setFound(null); app.forget(); if (app.viewHeight > 2600) app.flyTo(S.x, S.z, 520); setPlace({ kind: 'station', id: S.id, x: S.x, z: S.z }); return; }
      const V = app.airports.at(x - r.left, y - r.top);
      if (V) { setFound(null); app.forget(); select([]); if (app.viewHeight > 4500) app.flyTo(V.x, V.z, V.p ? 900 : 3200); setPlace({ kind: 'airport', id: V.a.id, part: V.p?.id, x: V.x, z: V.z }); return; }
      const D = districtAt(x, y);
      if (D) { setFound(null); app.forget(); setPlace(null); app.enter(D); return; }
      const at = placeAt(x, y);
      setFound(null); app.forget();
      if (at === 'far') { setPlace(null); toast('Zoom in to pick a road or a place', 'info'); return; }
      if (at.kind === 'quiet') { setPlace(null); select([]); return; }
      setPlace(at);
      if (at.kind === 'airport') { select([]); return; }
      if (at.kind !== 'ground' && at.kind !== 'station') select([{ kind: at.kind, id: at.id }]);
    };
    c.onClick = (x, y) => { if (mode.value === '3d') tap(x, y); };
    c.onHover = (x, y) => {
      if (touch || c.flying) return;
      if (overStation(x, y) || overAirport(x, y) || overDistrict(x, y)) return;
      if (overAirport(x, y, true)) return;
      const at = placeAt(x, y), h = at === 'far' || at.kind === 'ground' || at.kind === 'station' || at.kind === 'airport' || at.kind === 'quiet' ? null : { kind: at.kind, id: at.id };
      app.engine.canvas.style.cursor = h ? 'pointer' : 'grab';
      if (h?.id !== hover.value?.id) { hover.value = h; E.overlayDirty = true; }
    };
    const leave = () => { app.metro.hover = null; app.airports.hover = null; if (app.districts.hover) { app.districts.hover = null; E.overlayDirty = true; } if (hover.value) { hover.value = null; E.overlayDirty = true; } };
    app.engine.canvas.addEventListener('pointerleave', leave);
    const letGo = planHands(app, tap);
    // (the link named a plot)
    const id = new URLSearchParams(location.search).get('plot'), o = id ? ui.doc.get<'plot'>(id) : null;
    if (o?.kind === 'plot') { setPlace({ kind: 'plot', id: o.id, x: o.ring[0], z: o.ring[1] }); select([{ kind: 'plot', id: o.id }]); }
    // (Edit: the map's own hands come back)
    return () => {
      letGo(); leave();
      app.engine.canvas.removeEventListener('pointerleave', leave);
      app.engine.canvas.removeEventListener('pointermove', planHover);
      app.engine.canvas.style.cursor = '';
      E.canPick = was.pick; c.onClick = was.click; c.onHover = was.hover;
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching(true); return; }
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const V = ui.E.view, zoom = (f: number) => { if (mode.value === '3d') ui.app.controls.zoomBy(1 / f); else V.goTo(V.cx, V.cz, Math.min(V.maxScale, Math.max(V.minScale, V.scale * f)), 200); };
      // (Tab swaps the views, as in the editor, unless it's moving between the buttons)
      if (e.key === 'Tab' && !e.shiftKey && document.activeElement === document.body) { e.preventDefault(); ui.E.setMode(modeGoal.value === '2d' ? '3d' : '2d'); }
      else if (e.key === '/') { e.preventDefault(); setSearching(true); }
      else if (e.key === 'Escape') clear();
      else if (e.key === '=' || e.key === '+') zoom(1.5);
      else if (e.key === '-') zoom(1 / 1.5);
      else if (mode.value === '2d' && e.key.startsWith('Arrow')) V.goTo(V.cx + (e.key === 'ArrowRight' ? 120 : e.key === 'ArrowLeft' ? -120 : 0) / V.scale, V.cz + (e.key === 'ArrowDown' ? 120 : e.key === 'ArrowUp' ? -120 : 0) / V.scale, V.scale, 200);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);

  const goal = modeGoal.value;
  return (
    <>
      {createPortal(
        <header class="sb">
          <BarStart here="viewer" ways={{ ...(isPhone() ? {} : { editor: { href: editorLink(ui.app), go: () => void toEditor() } }), pro: { href: `${BASE}pro/`, go: place?.kind === 'plot' && !isPhone() ? () => void ui.E.openPro(place.id) : undefined } }} />
          <span class="sb-rule" />
          <a class="sb-btn pv-city-btn" href={`${BASE}map/?cities`} title="Another city"><span class="clip">{name}</span></a>
          {mine && <span class="sb-saved" title={`This map has your changes on it: ${ui.doc.editSummary}`}><i />With your changes</span>}
          <span class="sb-gap" />
          <Layers />
          {!isPhone() && <a class="sb-btn line" href={editorLink(ui.app)} title="Change this map’s roads and public space" onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); void toEditor(); }}>Edit</a>}
          <div class="pv-finder">
            <button class="sb-btn find" aria-label="Search" onClick={() => { setHint(false); setSearching(true); }}><Icon.search size={17} /><span>Roads, buildings, places</span><kbd>Ctrl K</kbd></button>
            {searching && <Search close={() => setSearching(false)} pick={pick} />}
          </div>
          <button class="sb-btn icon" aria-label="Share this view" title="Share this view" onClick={() => ui.app.shareView(`${name} on UrbanPlan`)}><Icon.share size={17} /></button>
          <AccountButton />
        </header>, document.getElementById('bar')!)}
      <div class="pv-side">
        {mode.value === '3d' && goal === '3d' && <button class="pv-btn" aria-label="Turn to north" title="Turn to north" onClick={() => ui.app.controls.faceNorth()}>N</button>}
        <div class="pv-views" role="group" aria-label="View">
          {(['2d', '3d'] as const).map((k) => <button key={k} class={goal === k ? 'on' : ''} aria-pressed={goal === k} onClick={() => ui.E.setMode(k)}>{k.toUpperCase()}</button>)}
        </div>
      </div>
      {found && <Pin it={found} close={clear} />}
      {place?.kind === 'ground' && <Dot x={place.x} z={place.z} />}
      {place && <Card at={place} close={clear} go={toStation} />}
      {hint && !place && <p class="pv-hint" role="status">{touch ? 'Drag to move · pinch to zoom and turn · two fingers up or down to tilt · tap for details' : 'Drag to move · right-drag to turn · scroll to zoom · click anything for details'}</p>}
      <Credits />
    </>
  );
}

/** Where the picture comes from. */
function Credits() {
  const sat = mode.value === '2d' ? ui.doc.get<'layer'>('satellite') : null;
  const over = !!sat?.visible && !!sat.source;
  return <p class={`pv-credits ${over ? 'over' : ''}`}>© OpenStreetMap contributors{ui.app.region?.districts ? ' · Development Plan 2034 © MCGM' : ''}{over ? ` · ${sat!.source}` : ''}</p>;
}

const OVER = [
  { id: 'none', label: 'Map only' },
  { id: 'satellite', label: 'Satellite' },
  { id: 'zones', label: 'DP zones and reservations', dp: true },
  { id: 'dp', label: 'DP sheets', dp: true },
];

/** What's laid over the plan, one at a time, and the theme. */
function Layers() {
  void docVersion.value;
  const [open, setOpen] = useState(false), [dp, setDp] = useState(false), [lines, setLines] = useState({ ...ui.app.metro.on });
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    void fetch(`${ui.app.basePath}dp/index.json`).then((r) => r.json()).then(() => setDp(true), () => setDp(false));
    const out = (e: Event) => { if (!el.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    addEventListener('pointerdown', out, true); addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', out, true); removeEventListener('keydown', esc, true); };
  }, [open]);
  const vis = (id: string) => !!ui.doc.get<'layer'>(id)?.visible;
  const now = dpRegionsOn.value ? 'zones' : vis('dp') ? 'dp' : vis('satellite') ? 'satellite' : 'none';
  const set = (id: string) => {
    for (const k of ['dp', 'satellite']) if (vis(k) !== (k === id)) ui.app.toggleLayer(k);
    dpRegionsOn.value = id === 'zones';
    if (id === 'zones') ui.E.dpr.load();
    ui.E.overlayDirty = true;
    // (they lie on the plan)
    if (id !== 'none') ui.E.setMode('2d');
  };
  return (
    <div class="pv-layers" ref={el}>
      <button class={`sb-btn icon ${now !== 'none' ? 'on' : ''}`} aria-label="Layers and theme" title="Layers and theme" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.layers size={18} /></button>
      {open && (
        <div class="pv-menu">
          <fieldset>
            <legend>On the 2D map</legend>
            {OVER.filter((o) => !o.dp || dp).map((o) => <label key={o.id}><input type="radio" name="over" checked={now === o.id} onChange={() => set(o.id)} />{o.label}</label>)}
          </fieldset>
          {(['rail', 'metro'] as const).filter((k) => ui.app.metro.has(k)).map((k) => <label key={k}><input type="checkbox" checked={lines[k]} onChange={() => { const on = { ...lines, [k]: !lines[k] }; ui.app.metro.on = on; setLines(on); ui.E.overlayDirty = true; }} />{k === 'rail' ? 'Railway' : 'Metro'} lines and stations</label>)}
          <button onClick={toggleTheme}>{dark.value ? <Icon.sun size={16} /> : <Icon.moon size={16} />}{dark.value ? 'Light theme' : 'Dark theme'}</button>
        </div>
      )}
    </div>
  );
}

/** No city picked yet: which one to look round. */
export function Cities() {
  const [list, setList] = useState<CityEntry[] | null>(null);
  useEffect(() => { void cities().then(setList); }, []);
  return (
    <main class="pv-home">
      <a class="logo" href={BASE}><Dither field="mark" cell={2} class="mark" />UrbanPlan</a>
      <h1>See your city in 2D and 3D</h1>
      <p class="muted">Search for a road, a building or a place, and tap it to see what it is.</p>
      {list === null ? <p class="muted">Loading…</p> : !list.length ? <p class="muted">The cities couldn’t be loaded. Check your connection and reload.</p>
        : list.map((c) => <a key={c.id} class="pv-city" href={`${BASE}map/?region=${encodeURIComponent(c.id)}`}><b>{c.name}</b><span class="muted">{c.state}</span></a>)}
      <a class="pv-link" href={`${BASE}dashboard/`}>Your projects</a>
    </main>
  );
}
