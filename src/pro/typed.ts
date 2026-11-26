// A number typed into the measurements box (SketchUp's): a value and, if one was typed, its unit. "14" or "14f"
// floors, "42m" or "42 m" metres, "15°" or "15deg" degrees (docs/plans/design-drawing-tools.md step 1).
export type Typed = { v: number; u: 'm' | 'f' | 'deg' | null };

export function parseTyped(s: string): Typed | null {
  const m = s.trim().toLowerCase().replace(/\s+/g, '').match(/^(-?(?:\d+\.?\d*|\.\d+))(m|f|fl|floors?|°|deg)?$/);
  if (!m) return null;
  const v = parseFloat(m[1]);
  if (!Number.isFinite(v)) return null;
  return { v, u: !m[2] ? null : m[2] === 'm' ? 'm' : m[2].startsWith('f') ? 'f' : 'deg' };
}

/** The floors that come nearest a height of `v` m, from the floors' heights as they are now (bottom up): floors are
 *  added at the top floor's height, or taken off the top, as setting the floors does. A ground floor taller than the
 *  rest is why the average height won't do. `now`: the building's height as it's shown, when that's more than its
 *  floors add up to (a plinth under them): the difference stays under whatever floors it gets. */
export function floorsForHeight(hs: number[], v: number, now?: number): number {
  const n = hs.length;
  if (!n || !(v > 0)) return Math.max(1, n);
  let s = hs.reduce((a, b) => a + b, 0);
  if (now !== undefined && now > s) v -= now - s;
  const top = hs[n - 1] || 3;
  if (v >= s) return Math.min(300, n + Math.round((v - s) / top));
  let k = n;
  while (k > 1 && Math.abs(s - hs[k - 1] - v) <= Math.abs(s - v)) { s -= hs[k - 1]; k--; }
  return k;
}
