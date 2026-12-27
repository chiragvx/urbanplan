# Waterfronts: the river and sea edges we build ourselves

Draft, 2026-12-27. Not approved yet.

**The ask, from the product owner:** special areas like the airport for the Pune riverfront (with the 30 m road beside it), Worli Sea Face and Marine Drive, made from shared parts that other cities can use later.

**In one line:** one waterfront kit, laid along a line at the water's edge; each place is that line, a cross-section and a few facts.

## 1. What is there now

| | Pune riverfront | Marine Drive | Worli |
|---|---|---|---|
| **Stretch** | Bund Garden to Mundhwa, south bank, about 5.3 km | Nariman Point to Girgaum Chowpatty, 3 to 3.6 km by source | Worli Sea Face, and the Coastal Road's new promenade in front of it |
| **Road** | Development Plan: 30 m, the whole stretch, passing under Aga Khan Bridge | 6 lanes, 30 m and 24 m pieces in our map. One newspaper report counts 4 each way | Khan Abdul Gaffar Khan Marg, 4 lanes, 16 to 27 m in our map |
| **Walk** | Green strip between road and river on the plan | Promenade outline in the map download (2.2 km, plus 1.3 km as a line) | Promenade in the map download as lines, 3.6 km. Reported: 7.47 km in all, 20 m wide |
| **In our 3D map** | No road, no walk, bare ground to a ragged water line | Road only. No promenade, wall or tetrapods | Loose road strips on bare ground, stepped water line, no promenade |

**Checked on Pune's plan:** the road is marked "30MTR" on both sides of Aga Khan Bridge and crosses under it about 25 m north of the small riverbank road just added there (`rfagakhanbank`). The 30 m road replaces that small one.

**Part of Pune's road is already mapped:** a "Riverfront Road" in four pieces, 3.4 km, plus stretches under construction.

**Not known yet:** the lanes and footpaths inside Pune's 30 m; the promenade's level above the river; Marine Drive's promenade width and true lane count; how much of the Worli promenade is open today. Each gets checked before it is built, and the card says what is ours.

**Status matters in Pune.** The road is being built and is before the National Green Tribunal, over its place inside the river's flood line. It is drawn as planned, not as open, and its card says so.

## 2. The shared parts

| Part | Pune | Marine Drive | Worli |
|---|---|---|---|
| Clean water edge (one smooth line, replacing the stepped one) | yes | yes | yes |
| Edge wall: stepped stone bank, sea wall, or rock slope | steps | sea wall | rock slope |
| Tetrapods | | yes | |
| Promenade: paving, width, level | yes | yes | yes |
| Parapet one can sit on, or a railing | railing | parapet | railing |
| Cycle track | yes | | yes |
| Tree row, planting strip, lawns | yes | palms | yes |
| Lamps, benches | yes | yes | yes |
| Steps and ramps to the water or road, subway entrances | yes | yes | yes |
| Beach | | Girgaum Chowpatty | |

No people, boats or stalls, as with the planes at the airport.

## 3. How it fits

- Same pattern as the airport: a script per city writes `waterfront.json.gz`, the drawing code reads it, and it runs at the end of `tools/bake-region.ts`. A new city is a new entry in the list, with no new code.
- An entry holds: name, facts for the card, the water-edge line, the road beside it, and the cross-section (which parts, how wide, how high).
- Fixed and named, opens a card, can't be edited. The road beside it stays an ordinary road, so it follows the road rules: one width, and service lanes split off it.
- **Buildings are never cut.** Where one stands in the way, the walk narrows first, then the road.
- Old footpaths, loose strips and scattered trees inside the area come out, as at the airport. The list is kept so it can be undone.
- Three levels of detail, so tetrapods and lamps cost nothing from far away.

## 4. Steps

| Step | What | Done when |
|---|---|---|
| 1 | The kit, tried on **Marine Drive** (simplest: one road, one curve, outline already mapped) | It looks right in 3D from near and far, and no slower than now |
| 2 | **Pune riverfront**: the 30 m road from the plan, joined to Aga Khan and Mundhwa bridges' roads, then the walk | The road runs under the bridges without touching them; no building touched |
| 3 | **Worli Sea Face** and the Coastal Road promenade (hardest: land that is newer than our terrain, many ramps) | Roads sit on clean ground with one smooth water line |
| 4 | Search, cards, place pages | Found by name |

Stop after step 1 for a look. Pune's north bank and the rest of the 44 km river project come later, if wanted.

## 5. To decide

1. Pune's road before it opens: drawn in full, marked "planned" on its card (suggested), or behind a switch.
2. Start with Marine Drive (suggested) or Pune.

## Sources

Pune: Development Plan 2007-2027 sheet S2-07; [Free Press Journal on the riverfront road](https://www.freepressjournal.in/pune/pune-pmc-begins-work-on-riverfront-road-linking-sangam-bridge-to-mundhwa); [Mongabay India](https://india.mongabay.com/2025/12/as-a-riverfront-plan-advances-ecologists-warn-of-damage-to-floodplains-biodiversity/). Marine Drive: [Wikipedia](https://en.wikipedia.org/wiki/Marine_Drive,_Mumbai); [Google Arts & Culture](https://artsandculture.google.com/entity/m0356yl); [Free Press Journal on the tunnel changes](https://www.freepressjournal.in/mumbai/mczma-clears-design-changes-for-marine-drive-tunnel-project-recommends-sea-side-promenade-expansion-to-centre). Worli: [Free Press Journal on the promenade](https://www.freepressjournal.in/mumbai/in-pics-mumbai-coastal-road-promenade-at-worli-gets-new-underground-parking). The news figures were read from search summaries, not the full articles. Shapes: OpenStreetMap.
