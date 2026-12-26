// What a tap on the map found, and what is known about it. Numbers that are worked out rather than measured say so.
import { likelyHeight, FLOOR } from '../data/heights';
import { inRing } from '../editor/hit';
import { CLASS_LABEL, type Id, type Kind } from '../doc/types';
import { describe, totalWidth } from '../doc/xsection';
import { polyArea } from '../doc/plot';
import type { Station } from '../build/station';
import type { Airport, Part } from '../build/airfield';
import { ui } from '../ui/ctx';

export type Place =
  | { kind: 'road'; id: Id; section?: Id; x: number; z: number; name?: string }
  | { kind: 'building'; id: Id; x: number; z: number; name?: string }
  | { kind: 'plot'; id: Id; x: number; z: number }
  | { kind: 'station'; id: string; x: number; z: number }
  /** an airport, or one of its parts */
  | { kind: 'airport'; id: string; part?: string; x: number; z: number }
  /** an ordinary building: background, no card */
  | { kind: 'quiet'; x: number; z: number }
  | { kind: 'ground'; x: number; z: number };

/** `to`: a station to go to */
export interface Fact { label: string; value: string; note?: string; to?: string; color?: string }
export interface Facts { what: string; title: string; facts: Fact[]; note?: string; /** what can be done with it */ act: 'road' | 'draw' | 'plot' | null }

const m = (v: number) => `${Math.round(v * 10) / 10} m`;
const area = (a: number) => (a >= 10000 ? `${(a / 10000).toFixed(2)} ha` : `${Math.round(a).toLocaleString('en-IN')} m²`);

/** The kinds a tap picks; the rest of the map is ground. */
export const canPick = (kind: Kind) => {
  if (kind !== 'section' && kind !== 'building' && kind !== 'plot') return false;
  const L = ui.doc.get<'layer'>(kind === 'section' ? 'roads' : kind === 'building' ? 'buildings' : '');
  return !L || L.visible;
};

/** What's at a point on screen; 'far' where the city isn't drawn in detail. */
export function placeAt(cx: number, cy: number): Place | 'far' {
  const { p, at: [x, z] } = ui.E.under(cx, cy);
  const S = ui.app.overviewMode ? null : ui.app.airports.partAt(x, z);
  if (ui.app.overviewMode || !ui.E.hf.covers(x, z)) return 'far';
  // (what an airport is made of comes before the map's own roads there; its service roads stay roads where they cross an apron)
  if (S?.p && !(p?.kind === 'section' && S.p.k === 'apron') && p?.kind !== 'building') return { kind: 'airport', id: S.a.id, part: S.p.id, x, z };
  if (p?.kind === 'building') return { kind: 'quiet', x, z };
  if (p?.kind === 'section') { const s = ui.doc.get<'section'>(p.id); if (s) return { kind: 'road', id: s.road, section: s.id, x, z }; }
  if (p?.kind === 'plot') return { kind: 'plot', id: p.id, x, z };
  // (its grass, and between its buildings)
  const A = ui.app.airports.on(x, z);
  if (A) return { kind: 'airport', id: A.id, x, z };
  return { kind: 'ground', x, z };
}

/** A railway station: its lines and the next stops each way, platforms, whether fast trains stop, and where to change. */
function railway(s: Station): Facts {
  const M = ui.app.metro, facts: Fact[] = [], lines = M.linesOf(s), said = new Set<string>();
  // (two services can share the way to the next stop)
  const say = (f: Fact) => { const k = f.label + f.value; if (!said.has(k)) { said.add(k); facts.push(f); } };
  for (const l of lines) {
    const i = l.stops.indexOf(s.id), last = l.stops.length - 1, [a, b] = l.ends!;
    say({ label: l.name, color: l.color, value: `${a} to ${b}` });
    const next = (j: number, end: string, past: 0 | 1, km: number) => { const o = M.get(l.stops[j]); if (o) say({ label: o.name === end ? 'Last stop' : `Towards ${end}`, value: o.name, note: `${km.toFixed(1)} km`, to: o.id }); else if (past) say({ label: `Towards ${end}`, value: 'Goes on past this map' }); };
    next(i - 1, a, l.on![0], l.km[i - 1]); next(i + 1, b, l.on![1], i < last ? l.km[i] : 0);
  }
  const express = lines.filter((l) => l.id === 'W' || l.id === 'C');
  if (express.length) { const f = express.filter((l) => s.fast?.includes(l.id)); facts.push({ label: 'Fast trains', value: f.length ? 'Stop here' : 'Don’t stop here', note: f.length && express.length > 1 ? f.map((l) => l.name).join(', ') : undefined }); }
  const n = s.plats?.length ?? 0, sides = (s.plats ?? []).reduce((q, p) => q + (p.side & 1) + (p.side >> 1), 0);
  facts.push({ label: 'Platforms', value: String(n), note: sides ? `Trains can stop along ${sides} side${sides === 1 ? '' : 's'}` : undefined });
  for (const id of s.metro ?? []) { const o = M.get(id); if (o) say({ label: 'Metro', value: o.name || 'Station with no name', note: M.linesOf(o).map((l) => l.name).join(', ') || o.track, to: id }); }
  for (const id of s.rail ?? []) { const o = M.get(id); if (o) say({ label: 'Railway beside it', value: o.name, note: [...new Set(M.linesOf(o).map((l) => l.name))].join(', ') || undefined, to: id }); }
  return { what: 'Railway station', title: s.name, facts, act: null, note: 'Platforms, footbridges and lines are placed from OpenStreetMap, October 2026. Roofs, stairs and heights are typical ones, not measured.' };
}

const KIND: Record<Part['k'], string> = { runway: 'Runway', taxiway: 'Taxiway', apron: 'Aircraft parking area', stand: 'Aircraft stand', bridge: 'Jet bridge', hangar: 'Hangar', tower: 'Control tower', terminal: 'Terminal', hold: 'Holding position', crossing: 'Vehicle crossing', gate: 'Airport gate', road: 'Service road', fence: 'Fence', mast: 'Floodlights', sock: 'Wind sock', helipad: 'Helipad', forecourt: 'Departures drop-off', parking: 'Car park' };
const ABOUT: Partial<Record<Part['k'], string>> = {
  taxiway: 'Aircraft use it between the runway and their stands.', apron: 'Aircraft are parked, loaded and refuelled here.', hold: 'Aircraft stop here until the tower clears them onto the runway.',
  forecourt: 'Cars and buses stop here, level with the check-in hall, under the terminal’s roof.', parking: 'Cars park below, with a garden on its roof.',
  road: 'For airport vehicles only.', crossing: 'Airport vehicles cross the taxiway here and give way to aircraft.', bridge: 'Passengers walk through it between the terminal and the aircraft.', sock: 'Shows pilots which way the wind blows, and how hard.',
};
/** An airport, or a part of one. */
function airport(a: Airport, part?: string): Facts {
  const p = a.parts.find((q) => q.id === part), n = (k: Part['k']) => a.parts.filter((q) => q.k === k).length, facts: Fact[] = [], src = 'Its place and outline are from OpenStreetMap, October 2026.';
  const say = (label: string, value: string | number | undefined, note?: string) => { if (value) facts.push({ label, value: String(value), note }); };
  if (!p) {
    say('Codes', [a.iata, a.icao].filter(Boolean).join(' · '));
    for (const r of a.parts) if (r.k === 'runway') say(r.name, `${(r.pub ?? r.len!).toLocaleString('en-IN')} m long`, `${r.w} m wide`);
    say('Terminals', a.parts.filter((q) => q.k === 'terminal').map((q) => q.name).join(', '));
    say('Jet bridges', n('bridge')); say('Hangars', n('hangar')); say('Helipads', n('helipad')); say('Grounds', area(a.area));
    return { what: 'Airport', title: a.full, facts, act: null, note: `Runways, taxiways and buildings are placed from OpenStreetMap, October 2026. Markings, stands, lights and heights are typical ones, not measured.${a.military ? ' It shares its runway with an Air Force base, which is left plain.' : ''}` };
  }
  if (p.k === 'runway') { say('Length', `${(p.pub ?? p.len!).toLocaleString('en-IN')} m`); say('Width', `${p.w} m`); say('Surface', p.surf && p.surf[0].toUpperCase() + p.surf.slice(1)); say('Numbers', p.ends!.join(' and '), 'The direction it’s flown, in tens of degrees'); }
  if (p.k === 'hold') { say('Guards', p.rw); say('On', p.tx && `Taxiway ${p.tx}`); }
  if (p.k === 'crossing') say('Crosses', p.tx ? `Taxiway ${p.tx}` : 'Taxiway');
  if (p.k === 'stand') say('Fits', p.wide ? 'Wide-body aircraft' : 'Single-aisle aircraft');
  if (p.k === 'terminal' || p.k === 'hangar' || p.k === 'apron') say('Footprint', area(p.area!));
  if (p.big) { say('Height', `${p.big.top} m`, 'To the top of the main roof'); say('Piers', `${p.big.pier} m`); say('Way in', `${p.big.up} m up`, 'The 4th level, reached by the raised road'); }
  if (p.k === 'forecourt') say('Road level', `${p.h} m`, 'Over the aircraft parking');
  if (p.k === 'gate') say('Position', p.mapped ? 'As mapped' : 'Where a road passes the fence');
  say('Part of', a.name);
  const typical = p.big || p.k === 'forecourt' || p.k === 'parking' ? 'Its levels, roof and columns follow the architects’ published drawings (SOM); smaller details are simplified.' : p.k === 'hold' || p.k === 'mast' || p.k === 'sock' || p.k === 'stand' ? 'Placed by the usual rules for airports, not surveyed.' : p.k === 'hangar' || p.k === 'tower' ? `${src} Its height and shape are typical ones.` : src;
  return { what: p.id.startsWith('cargo') ? 'Cargo building' : KIND[p.k], title: p.name, facts, act: null, note: [ABOUT[p.k], typical].filter(Boolean).join(' ') };
}

export function factsOf(p: Place): Facts | null {
  const { doc, E, app } = ui, pune = (app.region?.id ?? app.tile.id) !== 'mumbai';
  if (p.kind === 'quiet') return null;
  if (p.kind === 'airport') { const a = app.airports.get(p.id); return a ? airport(a, p.part) : null; }
  if (p.kind === 'station') {
    const M = app.metro, s = M.get(p.id);
    if (!s) return null;
    const facts: Fact[] = [], lines = M.linesOf(s), name = (id: string) => M.get(id)?.name ?? '';
    if (s.mode === 'rail') return railway(s);
    for (const l of lines) {
      const i = l.stops.indexOf(s.id), last = l.stops.length - 1;
      facts.push({ label: l.name, color: l.color, value: l.open ? `${name(l.stops[0])} to ${name(l.stops[last])}` : 'Being built', note: `Stop ${i + 1} of ${l.stops.length}` });
      if (i > 0) facts.push({ label: i === 1 ? 'Last stop' : `Towards ${name(l.stops[0])}`, value: name(l.stops[i - 1]), note: `${l.km[i - 1].toFixed(1)} km`, to: l.stops[i - 1] });
      if (i < last) facts.push({ label: i === last - 1 ? 'Last stop' : `Towards ${name(l.stops[last])}`, value: name(l.stops[i + 1]), note: `${l.km[i].toFixed(1)} km`, to: l.stops[i + 1] });
    }
    if (!lines.length) facts.push({ label: s.track || 'Line', color: s.tint, value: 'Being built' });
    for (const id of s.metro ?? []) { const o = M.get(id); if (o) facts.push({ label: 'Change to', value: M.linesOf(o).map((l) => l.name).join(', '), note: `${o.name}, ${Math.round(Math.hypot(o.x - s.x, o.z - s.z) / 10) * 10} m away`, to: id }); }
    const trains = M.stations.filter((o) => o.mode === 'rail' && o.metro?.includes(s.id));
    for (const o of trains) facts.push({ label: 'Railway', value: o.name, note: [...new Set(M.linesOf(o).map((l) => l.name))].join(', '), to: o.id });
    if (!trains.length && s.rail?.length) facts.push({ label: 'Railway', value: s.rail.join(', ') });
    facts.push({ label: 'Station', value: s.under ? 'Underground' : 'Above ground' });
    return { what: 'Metro station', title: s.name || 'Station with no name', facts, act: null, note: 'Lines and stops are from OpenStreetMap, October 2026. The station’s shape is a typical one, not measured.' };
  }
  if (p.kind === 'road') {
    const all = doc.sectionsOf(p.id), road = doc.get<'road'>(p.id);
    if (!all.length) return null;
    const near = (id: Id) => E.hit.sectionDist(id, p.x, p.z)?.d ?? Infinity;
    const s = all.find((x) => x.id === p.section) ?? all.reduce((a, b) => (near(b.id) < near(a.id) ? b : a));
    const w = totalWidth(s.parts), W = all.map((x) => totalWidth(x.parts)), lo = Math.min(...W), hi = Math.max(...W);
    const cls = CLASS_LABEL[s.cls] ?? 'Road', measured = s.widthSrc === 'user' || s.widthSrc === 'survey';
    const drawn = !!app.region && !doc.patch.has(s.id) && (s.widthSrc === 'default' || s.widthSrc === 'dp') && ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'].includes(s.cls);
    // (main roads are drawn one width all along, tools/roads/uniform.ts: that isn't how wide they are today)
    const facts: Fact[] = [{ label: drawn ? 'Width on the map' : 'Width today', value: `${measured ? '' : 'About '}${m(w)}`, note: hi - lo > 1 ? `${m(lo)} to ${m(hi)} along this road` : undefined }];
    // (Mumbai's `reserve` is measured across the city's outlines of the roads there are, not a planned width)
    if (!pune && s.reserve) facts.push({ label: 'Road space today', value: `About ${m(s.reserve)}`, note: 'from the city’s outlines of its roads' });
    else facts.push({ label: 'Width in the DP', value: s.reserve ? m(s.reserve) : pune ? 'Not traced here' : 'Not available for Mumbai', note: s.reserve && !drawn && s.reserve > w + 0.5 ? `${m(s.reserve - w)} wider than today` : undefined });
    const lanes = describe(s.parts).split(' · ').slice(0, -1).join(', ');
    if (lanes) facts.push({ label: 'Lanes', value: lanes });
    return {
      what: /road|street|highway|expressway/i.test(cls) ? cls : `${cls} road`, title: road?.name || s.name || p.name || 'Road with no name', facts, act: 'road',
      // (where the DP width is known the map lays the road out to it, as far as the buildings leave room: src/net/importer.ts)
      note: measured ? undefined : drawn ? (s.widthSrc === 'dp' ? `Drawn at a standard width close to ${pune ? 'its DP width' : 'the city’s outline of it'}, or less where buildings stand closer. Not its measured width today.` : 'Drawn at the standard width for this type of road, or less where buildings stand closer. Not its measured width today.') : s.widthSrc === 'dp' ? 'Today’s width is worked out from the DP width and the space between buildings, not measured.' : 'Today’s width is worked out from the road’s type and lanes, not measured.',
    };
  }
  if (p.kind === 'building') {
    const b = doc.get<'building'>(p.id);
    if (!b) return null;
    const a = Math.abs(polyArea(b.outer)), guess = likelyHeight(b.src, b.bk ?? 0, a), known = !!app.region && Math.abs(guess - b.h) > 0.06;
    const floors = Math.max(1, Math.round((b.h - 1) / FLOOR));
    return {
      what: 'Building', title: b.name || p.name || 'Building with no name', act: 'draw',
      facts: [
        { label: 'Height', value: known ? m(b.h) : 'Not known', note: known ? `About ${floors} floor${floors === 1 ? '' : 's'}` : `Drawn at ${m(b.h)}, a guess from its size` },
        { label: 'Footprint', value: area(a) },
      ],
    };
  }
  if (p.kind === 'plot') {
    const o = doc.get<'plot'>(p.id);
    if (!o) return null;
    return { what: 'Plot on this map', title: o.name, facts: [{ label: 'Area', value: area(Math.abs(polyArea(o.ring))) }], act: 'plot' };
  }
  const water = app.tile.waters.some((w) => inRing(w.outer, p.x, p.z) && !w.holes.some((h) => inRing(h, p.x, p.z)));
  const [lat, lon] = app.toLatLon(p.x, p.z), D = E.dpr, r = D.ready ? D.at(p.x, p.z) : null, facts: Fact[] = [];
  if (D.missing) facts.push({ label: 'DP zone', value: pune ? 'Couldn’t be loaded' : 'Not available for Mumbai' });
  else if (!D.ready) facts.push({ label: 'DP zone', value: 'Looking it up…' });
  else facts.push({ label: 'DP zone', value: r ? D.label(r) : 'None read here', note: r ? `${r.reserved ? 'Reserved for a public purpose, ' : ''}${area(r.area)} in all` : undefined });
  if (!water) facts.push({ label: 'Ground level', value: `About ${Math.round(E.hf.sample(p.x, p.z) + E.hf.base)} m above the sea` });
  facts.push({ label: 'Position', value: `${lat.toFixed(5)}, ${lon.toFixed(5)}` });
  return { what: water ? 'Water' : 'Ground', title: water ? 'River or lake' : r?.reserved ? 'Reserved land' : 'Open ground', facts, act: water ? null : 'draw', note: r ? 'Read off the scanned DP sheets. Check with the municipal corporation before relying on it.' : undefined };
}
