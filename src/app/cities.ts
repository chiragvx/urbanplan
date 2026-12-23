// The cities baked into this site, and which one a map belongs to.
export interface CityEntry {
  id: string; name: string; city: string; state: string; about: string; legacy: string[];
  counts: { sections: number; roads: number; buildings: number }; km2: number; baked: string;
}

const BASE = import.meta.env.BASE_URL;

/** The cities baked into this site (public/regions/index.json). */
export async function cities(): Promise<CityEntry[]> {
  try { const r = await fetch(`${BASE}regions/index.json`, { cache: 'no-cache' }); return r.ok ? (await r.json()).regions ?? [] : []; } catch { return []; }
}

/** The city a map was made on: its own id, or the city that took over the tile it was made on. */
export const cityOf = (list: CityEntry[], tile: string) => list.find((c) => c.id === tile || c.legacy.includes(tile));
