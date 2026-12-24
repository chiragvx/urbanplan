// Mumbai's Terminal 2, as the airport kit builds it (src/build/terminal.ts): what its architects' published drawings
// give, laid on the map's outline. Levels in metres over the aircraft parking, from the section (SOM): 2nd +5, 3rd +9,
// 4th +16 (departures: the way in and the road to it), pier roof +29.6, main roof +36.8, its peaks about +43. Columns
// 34 m apart in rows of 64 m, the glass front 84 m behind the roof's edge, the drop-off lanes under the roof between.
// Read off the plans, to a metre or two: the lanes, the roads into them, the garden and the car park under it.
const CX = -574.5, ROW = -2184, FRONT = ROW + 48, EDGE = ROW - 24.5;
// (half of an outline that's the same on both sides, from the middle of the front round to the middle of the back)
const both = (h) => [...h, ...h.filter((q) => q[0] > 0.01).reverse().map(([u, z]) => [-u, z])].map(([u, z]) => [CX + u, z]);
const smooth = (p, k = 6) => { const o = []; for (let i = 0; i + 1 < p.length; i++) { const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)]; for (let q = 0; q < k; q++) { const t = q / k; o.push([0, 1].map((m) => 0.5 * (2 * b[m] + (c[m] - a[m]) * t + (2 * a[m] - 5 * b[m] + 4 * c[m] - d[m]) * t * t + (3 * b[m] - a[m] - 3 * c[m] + d[m]) * t * t * t))); } } o.push(p[p.length - 1]); return o; };
const roof = both([[0, -2220.5], [103, -2220.5], ...smooth([[103, -2220.5], [122, -2217], [139, -2208], [153, -2194], [163, -2176], [169, -2158], [170, -2140], [166, -2121], [157, -2100]], 3).slice(1), ...smooth([[82, -1988], [70, -1975], [54, -1965], [30, -1957], [0, -1954]], 3)]);
// the roads into the lanes, one either side, from the raised roads the map has (where those end, in the map's place)
const arm = (s, j) => { const out = smooth([[j + s * 7.5, -2311], [j + s * 7.5, -2262], [s * 213, -2225], [s * 203, -2190], [s * 188, -2160], [s * 171, FRONT + 0.5]]), inn = smooth([[j - s * 7.5, -2311], [j - s * 7.5, -2270], [s * 194, -2240], [s * 176, -2219], [s * 152, -2210], [s * 128, EDGE]]); return { out, inn }; };
const R = arm(1, 208.4), L = arm(-1, -223.8), W = (p) => p.map(([u, z]) => [CX + u, z]), box = (u0, u1, z0, z1) => W([[u0, z0], [u1, z0], [u1, z1], [u0, z1]]);
/** How far a road has come down, d metres before the level part. */
export const down = (d) => (d <= 0 ? 0 : 0.045 * (d < 70 ? (d * d) / 140 : d - 35));
export const T2 = {
  osm: 315613914, x: CX, z: ROW, levels: [5, 9, 16], up: 16, pier: 29.6, top: 36.8, under: 31.1, peak: 42.8, front: FRONT,
  roof, cols: [[ROW, 4], [ROW + 64, 4], [ROW + 128, 3], [ROW + 192, 1]].flatMap(([z, n]) => Array.from({ length: n * 2 + 1 }, (_, i) => [CX + (i - n) * 34, z])),
  arms: [[[208.4, -2311], [208.4, -2266], [203.5, -2232], [190, -2204], [172, -2184]], [[-223.8, -2311], [-222, -2266], [-206, -2232], [-190, -2204], [-172, -2184]]].map((p) => W(smooth(p))),
  deck: W([...R.out, ...[...L.out].reverse(), ...L.inn, ...[...R.inn].reverse()]),
  garden: W([[-128, EDGE], [128, EDGE], [128, -2236], [76, -2236], [76, -2258], [-76, -2258], [-76, -2236], [-128, -2236]]),
  park: W([[-200, -2258], [200, -2258], [200, -2268], [190, -2276.4], [-190, -2276.4], [-200, -2268]]),
  hall: box(-128, 128, EDGE - 2.5, FRONT), cores: [box(-119, -78, -2250, -2236.4), box(78, 119, -2250, -2236.4)],
  // the grey strip of louvres round the shops' roof, and the lines the piers run along
  louvre: W(smooth([[-74, -1981], [-56, -1947], [-52.5, -1910], [-53, -1867], [-50.5, -1836], [-34, -1814], [-13, -1805.5], [0, -1804.5], [13, -1805.5], [34, -1814], [50.5, -1836], [53, -1867], [52.5, -1910], [56, -1947], [74, -1981]], 4)),
  axes: [[[-672, -1802], [-845, -1640]], [[-478, -1798], [-366, -1688]], [[-468, -1962], [-338, -2205]], [[-672, -1955], [-748, -2100]], [[-574.5, -1945], [-574.5, -1812]]],
  // the raised roads that come to it: the map's own as far as `cut` (north of it they're the map's, south of it one deck with
  // the lanes: no joins, widths as they flow best). Level south of `flat`, then down at this slope, eased in over `ease` m
  loop: 315613894, ends: [{ cut: -2450, ways: [436222500, 315613893] }, { cut: -2400, ways: [436222499, 1122256444] }], flat: -2325, grade: 0.045, ease: 70,
  // the map's own roads where the lanes, the garden and the car park are
  gone: [315613894, 408596502, 1164482241, 1186160057, 686084225, 585750152],
};
