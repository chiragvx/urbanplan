// What a tap on the map found, and what is known about it. Numbers that are worked out rather than measured say so.
import { likelyHeight, FLOOR } from '../data/heights';
import { inRing } from '../editor/hit';
import { CLASS_LABEL, type Id, type Kind } from '../doc/types';
import { describe, totalWidth } from '../doc/xsection';
import { polyArea } from '../doc/plot';
import { ui } from '../ui/ctx';

export type Place =
  | { kind: 'road'; id: Id; section?: Id; x: number; z: number; name?: string }
  | { kind: 'building'; id: Id; x: number; z: number; name?: string }
  | { kind: 'plot'; id: Id; x: number; z: number }
  | { kind: 'ground'; x: number; z: number };

export interface Fact { label: string; value: string; note?: string }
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
  if (ui.app.overviewMode || !ui.E.hf.covers(x, z)) return 'far';
  if (p?.kind === 'section') { const s = ui.doc.get<'section'>(p.id); if (s) return { kind: 'road', id: s.road, section: s.id, x, z }; }
  if (p?.kind === 'building' || p?.kind === 'plot') return { kind: p.kind, id: p.id, x, z };
  return { kind: 'ground', x, z };
}

export function factsOf(p: Place): Facts | null {
  const { doc, E, app } = ui, pune = (app.region?.id ?? app.tile.id) !== 'mumbai';
  if (p.kind === 'road') {
    const all = doc.sectionsOf(p.id), road = doc.get<'road'>(p.id);
    if (!all.length) return null;
    const near = (id: Id) => E.hit.sectionDist(id, p.x, p.z)?.d ?? Infinity;
    const s = all.find((x) => x.id === p.section) ?? all.reduce((a, b) => (near(b.id) < near(a.id) ? b : a));
    const w = totalWidth(s.parts), W = all.map((x) => totalWidth(x.parts)), lo = Math.min(...W), hi = Math.max(...W);
    const cls = CLASS_LABEL[s.cls] ?? 'Road', measured = s.widthSrc === 'user' || s.widthSrc === 'survey';
    const facts: Fact[] = [{ label: 'Width today', value: `${measured ? '' : 'About '}${m(w)}`, note: hi - lo > 1 ? `${m(lo)} to ${m(hi)} along this road` : undefined }];
    facts.push({ label: 'Width in the DP', value: s.reserve ? m(s.reserve) : pune ? 'Not traced here' : 'Not available for Mumbai', note: s.reserve && s.reserve > w + 0.5 ? `${m(s.reserve - w)} wider than today` : undefined });
    const lanes = describe(s.parts).split(' · ').slice(0, -1).join(', ');
    if (lanes) facts.push({ label: 'Lanes', value: lanes });
    return {
      what: /road|street|highway|expressway/i.test(cls) ? cls : `${cls} road`, title: road?.name || s.name || p.name || 'Road with no name', facts, act: 'road',
      // (where the DP width is known the map lays the road out to it, as far as the buildings leave room: src/net/importer.ts)
      note: measured ? undefined : s.widthSrc === 'dp' ? 'Today’s width is worked out from the DP width and the space between buildings, not measured.' : 'Today’s width is worked out from the road’s type and lanes, not measured.',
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
