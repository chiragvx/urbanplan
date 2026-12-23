// Finding things by name in a city: localities, roads, buildings and bus stops, from the city's search file
// (public/regions/<city>/search.json.gz, made by tools/search/bake-search.ts). No DOM, no network: tested in
// tools/dev/test-search.ts.

export type Kind = 'area' | 'road' | 'building' | 'stop';
export const KINDS: Kind[] = ['area', 'road', 'building', 'stop'];
export const KIND_LABEL: Record<Kind, string> = { area: 'Areas', road: 'Roads', building: 'Buildings', stop: 'Stations and stops' };

export interface Item {
  kind: Kind;
  /** stable across bakes: OpenStreetMap's id for a building, the map's own for a road */
  id: string;
  name: string;
  /** other names it goes by */
  alt: string[];
  /** where it is (metres in the city's frame) */
  x: number; z: number;
  /** how much of the view it wants (m) */
  size: number;
  /** the locality it's in or by */
  near: string;
  /** a road's pieces, as road ids in the map */
  roads?: string[];
}
/** The file: `rev` is the bake of the map it was made from. A row: kind, id, name, alt, x, z, size, near, roads. */
export interface SearchFile { v: 1; city: string; rev: string; rows: [number, string, string, string[], number, number, number, string, string[]?][] }

export const unpack = (f: SearchFile): Item[] => f.rows.map(([k, id, name, alt, x, z, size, near, roads]) => ({ kind: KINDS[k], id, name, alt, x, z, size, near, roads }));

const SHORT: Record<string, string> = { rd: 'road', st: 'street', ln: 'lane', mg: 'mg', soc: 'society', hosp: 'hospital', stn: 'station', apt: 'apartment', apts: 'apartments', bldg: 'building', opp: 'opposite', sq: 'square', ngr: 'nagar' };
/** Lower case, no accents or punctuation, "M.G. Rd" → "mg road". */
export function plain(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`.]/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
    .split(' ').map((w) => SHORT[w] ?? w).join(' ');
}

/** One letter wrong, missing, extra, or two swapped. */
function close(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)) return true;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}

/** How well a name answers a query: 0 the name itself … 4 a near miss; -1 not at all. */
export function score(name: string, q: string): number {
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  const N = name.split(' ');
  let worst = 2;
  for (const w of q.split(' ')) {
    if (N.some((n) => n.startsWith(w))) continue;
    if (w.length >= 3 && name.includes(w)) { worst = Math.max(worst, 3); continue; }
    if (w.length >= 5 && N.some((n) => close(n, w) || (n.length > w.length && close(n.slice(0, w.length), w)))) { worst = 4; continue; }
    return -1;
  }
  return worst;
}

export interface Hit extends Item { d: number; s: number }
const MOST: Record<Kind, number> = { area: 4, road: 8, building: 8, stop: 4 };

/** Searches a city's items; make once, ask per keystroke. */
export function finder(items: Item[]) {
  const names = items.map((it) => [it.name, ...it.alt].map(plain));
  return (query: string, from: [number, number]): { kind: Kind; hits: Hit[] }[] => {
    const q = plain(query);
    if (q.length < 2) return [];
    const by = new Map<Kind, Hit[]>(KINDS.map((k) => [k, []]));
    items.forEach((it, i) => {
      let s = -1;
      for (const n of names[i]) { const t = score(n, q); if (t >= 0 && (s < 0 || t < s)) s = t; }
      if (s >= 0) by.get(it.kind)!.push({ ...it, s, d: Math.hypot(it.x - from[0], it.z - from[1]) });
    });
    // near misses only when nothing is spelt that way
    const exact = [...by.values()].some((l) => l.some((h) => h.s < 4));
    return KINDS.map((kind) => ({ kind, hits: by.get(kind)!.filter((h) => !exact || h.s < 4).sort((a, b) => a.s - b.s || a.d - b.d).slice(0, MOST[kind]) }))
      .filter((g) => g.hits.length)
      // the group with the best match first (then areas, roads, buildings, stops)
      .sort((a, b) => a.hits[0].s - b.hits[0].s);
  };
}

/** "18.5362, 73.8940" → latitude, longitude. */
export function latLon(q: string): [number, number] | null {
  const m = /^\s*(-?\d{1,2}\.\d+)\s*[, ]\s*(-?\d{1,3}\.\d+)\s*$/.exec(q);
  return m ? [Number(m[1]), Number(m[2])] : null;
}
export const far = (m: number) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : m < 9950 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`);
