// Most buildings have no height on OpenStreetMap: the bake gives those a likely one, worked out from the building's id,
// kind and size (buildingHeight in tools/osm-features.mjs). The same sum here tells the two apart, so a guess is never
// shown as a fact. The two are kept in step by tools/dev/test-search.ts.

export const FLOOR = 3.2;

function rand01(n: number) { let h = (n * 2654435761) >>> 0; h ^= h >>> 16; h = Math.imul(h, 2246822507) >>> 0; h ^= h >>> 13; h = Math.imul(h, 3266489909) >>> 0; h ^= h >>> 16; return (h >>> 0) / 4294967296; }

/** The height (m) the bake gives a building that has none. */
export function likelyHeight(osm: number, kind: number, area: number): number {
  const r = rand01(osm);
  const floors =
    kind === 6 ? 1 : kind === 4 ? 1 + Math.floor(r * 2) : kind === 5 ? 1 + Math.floor(r * 3) : kind === 2 ? 1 + Math.floor(r * 2)
      : kind === 8 ? 2 : kind === 3 ? 2 + Math.floor(r * 4) : kind === 7 ? 4 + Math.floor(r * 8)
        : area < 400 ? 3 + Math.floor(r * 3) : area < 1500 ? 4 + Math.floor(r * 6) : kind === 1 ? 4 + Math.floor(r * 8) : 7 + Math.floor(r * 10);
  return floors * FLOOR + 1;
}
