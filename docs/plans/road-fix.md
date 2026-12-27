# Road fix plan

Final plan, 25 Dec 2026. The list of issues is closed. **Done: steps 0 to 4, release A. Next: step 5.** The steps come first, then the ten
issues with their measurements. Counts are from the live roads after the divided-road fix (commit 5a531cb).

## The steps

| Step | What | Issue | Kind of change |
|---|---|---|---|
| 0 | Safe start: divided-road fix out, backup, one measuring command | - | tools |
| 1 | Join roads still drawn as two directions | 1 | importer, trial bake |
| 2 | Remove perimeter roads | 9 | city data |
| 3 | Buildings are cut, not shrunk or removed (overruled, goes out in 5) | 8 | drawing code |
| | **Release A** (live 26 Dec 2026) | | |
| 4 | One width and lane count per road | 6 | city data |
| 5 | All roads give way to buildings | 8 | city data, drawing code |
| 6 | Lanes add up at flyovers and underpasses | 7 | city data, drawing code |
| | **Release B** (4 and the hand fix at Aga Khan Bridge went live early, 27 Dec 2026) | | |
| 7 | One-side junctions for small lanes | 3 | drawing code, editor |
| 8 | Service roads become part of the main road | 2 | city data |
| 9 | Slip lanes become part of the junction | 4 | city data |
| | **Release C** | | |
| 10 | Parallel roads run evenly | 5 | city data |
| 11 | Places left over, by hand in Fix mode | 10 | by hand |
| | **Release D** | | |

**Why this order.** Step 1 is the only one that rebuilds roads from the source map, so it goes before everything that edits
the finished city: after step 2 it would bring perimeter roads back. Roads are fitted between the
buildings (5) after the standard widths are set, or 4 would undo it.
Lanes at splits (6) are counted from the uniform lanes of 4. Junctions (7) ask which road is bigger, so they need 4. Service
roads (8) need the closed divider of 7. Slip lanes (9) name the roads they join, and 8 changes those. Swaying pairs (10) come
last, because 1 and 8 turn many of them into one road.

### The first rule (user, 26 Dec 2026): roads are variable, buildings are not
A building is never cut, shrunk or removed for a road, whatever the road's class. Where they collide the road gives way: it
narrows, moves, or passes under or over. What still collides goes on the list for step 11, with the building left whole. This
goes over anything below that says otherwise.

### Rules for every step
1. Trial on a copy (`BAKE_OUT`), both cities, one after the other for the same script.
2. Kept place by place: a place that gets worse stays as it was and goes on the list for step 11.
3. Never touched: roads fixed by hand (`fixedIds`) and signed off ones (Terminal 2).
4. Each script that edits the city is added to the end of `tools/bake-region.ts`, before the hand fixes, so a new bake gives
   the same result. Underpasses and ramps run after widths, as now.
5. Checks: `tsc`, `npm test`, `npm run build`, fault score no worse, all roads still reachable, and the step's own number
   below. `test-roads` today fails any road that got wider or vanished: each step teaches it exactly what it may change.
6. Pictures before and after at the same fixed places in both cities, looked at in 3D.
7. Each step is its own commit. A release goes live only with search, maps and place pages rebuilt from the new roads.
8. Saved maps: road ids change in 1, 2, 8 and 9. Edits are matched by place where possible; the rest are listed to the person
   by the panel that exists for it. Test with a saved map that has edits on a joined, a removed and an untouched road.

### Step 0. Safe start (done 25 Dec 2026)
- The divided-road fix is live (5a531cb). Backup: `data/raw/backup/2026-12-25-before-road-plan` (not in git).
- `npm run roads:measure` prints every number of this plan beside the starting line (`tools/roads/measure/start.json`); all
  came out as written here. About 2 minutes for both cities. `REGIONS=<folder>` measures a trial bake. The fault count comes
  from the last `npm run roads:faults` (about 8 minutes a city), so run that first.
- `python tools/roads/measure/draw.py` draws the fixed places (`places.json`, 10 a city) from above, backup beside now.

### Step 1. Join roads still drawn as two directions (done 25 Dec 2026, short of its target)
- `matchOf` in `src/net/importer.ts`: under 12 m apart, join whatever the names (8 m made roads split and join again along the
  way); 12-25 m, only nearly the same names. An underpass never pairs with the road beside it, and nothing one-way may run between
  the two. The better-known name is kept, the other one still finds the road in search. 20 found places were looked at by eye
  with satellite: every pair under 12 m was one road.
- **Result:** split length Pune 14.8 to 7.7 km (-48 %), Mumbai 43.4 to 16.8 km (-61 %). The target was -80 %. The rules alone
  reach further, but 117 places in Pune and 201 in Mumbai were left as they were because joining made more faults there than it
  took away, or pulled a side road out of place. They are in `tools/roads/measure/left-step1-<city>.json`, worst first.
- Fault score: Pune 609,135 to 603,580, Mumbai 744,762 to 726,853. Width jumps rose a little (+68, +65): step 4.
- Saved maps: a name edited on one half goes over to the joined road; edits of one half's lanes or line are listed, not applied.
- **To do:** try the left places again after step 4, when roads have one width; what is still worse then goes to step 11.

### Step 2. Remove perimeter roads (done 26 Dec 2026)
- `tools/roads/measure/perimeter.py` finds them, `tools/roads/perimeter.ts` (`npm run roads:perimeter`) takes them out. They are
  kept as they were in `data/removed/<city>.json`; `--back x,z` puts a group back for good, `--back all` everything. A new bake
  takes the same ones out again.
- About 100 random places were looked at with satellite in three rounds. The first round showed what must stay, now in the rule: lane grids of
  colonies and campuses (4 loops or more, 5 with a street for an edge), a lane that carries a street on, both sides of a divided
  avenue, anything at a station or an airport. Of the last 20, 18 were right; the other two were put back.
- The rule used to cut 202 lanes and a street off, where the way in was more than one piece long. The shortest way to each now stays.
- **Result:** Pune 3,258 pieces, 271 km, 1,195 junctions; Mumbai 1,999 pieces, 157 km, 709 junctions (the plan had 357 and 214 km:
  the rest is what stays by the rules above). No road is cut off by it. Fault score Pune 603,580 to 593,731, Mumbai 726,853 to
  717,209. About 890 and 454 fewer buildings are shrunk than at the start.
- Edits on a removed road in a saved map are listed to the person (now and then one goes to the next piece of the same road).

### Step 3. Buildings are cut, not shrunk or removed (done 26 Dec 2026)
**Overruled by the first rule.** The cutting stays live only until the roads fit (steps 4 and 5), then it is taken out.

- `src/build/roadcut.ts` takes the place of `resolveConflicts`: the strip on the road comes off along the road's real edge
  (not the 2 m raster), courtyards stay, what is left keeps its size. No building is shrunk as a whole any more.
- A small road (service, residential, unclassified, living street, track, paths) whose middle gets over 2 m into a building, or
  that would split it or take over 30 %, goes under it: the building stays whole and the lane shows on both sides.
- A main road takes its strip; a building goes only when under 15 % or 10 m2 is left. One with a name never goes: if a main road
  would take over half of it, it stays whole over the road (looked at again in steps 4 and 5).
- **Result** (`npm run roads:buildings`, every building of both cities): removed Pune 8,085 to 82, Mumbai 2,524 to 24, named ones
  126 and 315 to none. A strip comes off 88,107 and 26,260; 1.5 % and 1.2 % of all built ground. 4,738 and 1,286 lose a quarter
  or more: mostly small houses on lanes drawn too wide, which step 5 narrows. CSMT's main building stands.
- **Loading:** the building step takes 0.1 to 0.2 s longer for a map area, about 3 to 4 % of a load (timed headless; page loads
  vary by 15 % from one to the next, too much to show it). Building meshes are now made in one go, which paid for part of it.
- `tools/dev/test-roadcut.ts` is in `npm test`.

### Release A. The site rebuilt from the new roads (26 Dec 2026)

- `npm run bake:pages` does it all, in order: counts and dates (`bake:stamp`), search, place pages, city maps, DP report.
- A road's width on the pages (`tools/places/width.ts`) is never that of one half of it. In Mumbai it is the whole road's width today, measured across the city's own outlines, where a quarter or more of the road was measured. A road along a bigger one doesn't take the bigger one's width (379 pieces).
- Mumbai's pages say these are today's widths, not the plan's proposals, and credit MCGM. Its open-data file stays the older one made from OpenStreetMap alone, until the licence of the city's outlines is settled.
- **For step 4:** Mumbai draws many roads far narrower than measured (Marine Drive 7.5 m halves of a 40 m road). The service road along the Western Express Highway at Kandivali ("Asha Nagar Road" on the map) is drawn 30.5 m wide, half of the highway's own width: the pieces found by `findBorrowed` must not take the measured width there either.

### Step 4. One width and lane count per road
- New `tools/roads/uniform.ts`. A road = pieces of one name and class that follow on. Width: set by hand, else its usual DP width
  rounded to a standard one, else the Pune table (issue 6). It changes only at a big junction and only for 500 m or more.
  Bridges, flyovers and underpasses keep the lanes, without footpaths.
- Mumbai roads without a DP width (about 690 of 1,713 km) use the same table.
- **Buildings first:** the standard width is the most a road gets. Where buildings stand closer, the footpath goes first, then
  the divider and lane width, then lanes. A tight stretch keeps one width along its length instead of changing at every house.
- **Trial (26 Dec 2026, before the first rule):** jumps fell to 144 and 82 with the table's sizes; 134 and 79 with trunk 24 m,
  primary 21 m and undivided tertiary 7.5 m, which also kept Pune's fault score level (593,661).
- **Trial with buildings fixed (26 Dec 2026, slimmer sizes as the most a road gets):** buildings touched by main roads
  2,147 to 777 (Pune) and 1,932 to 715 (Mumbai); jumps 2,984 to 577 and 3,128 to 639 (81 and 80 %); fault score 593,731 to
  578,569 and 717,209 to 622,581. With roads first moved to the middle of the room between the walls (worked out, not built):
  279 and 293 jumps (91 %), 62 pieces without room. About 150 and 192 km would move, half of it by under 1.5 m, a tenth by
  over 3 to 4 m. So main roads are best moved before their width is set, not in step 5.
- **Built and tried (26 Dec 2026):** `tools/roads/centre.ts`, run first (`roads:uniform -- <city> --centre`, then without). A road
  moves only as far as it must, 4 m at most, leaning 1 in 25; bridges, halves, hand-fixed and signed off roads and roads under a
  flyover stay. 3,713 and 3,834 junctions move, half by under 1.1 and 1.2 m. Buildings touched by main roads 233 and 392;
  jumps 358 and 438 (88 and 86 %); fault score 583,700 and 634,467. Weak spot: Dange Chowk Road (Pune), for Fix mode.
- **Public numbers:** the place pages, the road width map and the open data file are made from these roads. They must show DP
  widths as such and never a standard size as if it were measured. Done: see below.
- **In both cities (26 Dec 2026):** same files as the trial, to the byte. Part of `tools/bake-region.ts`, after the perimeter roads and
  before hand fixes. A second run on top still changes a few pieces (363 in Pune), so run it once, on the roads before it. Backup:
  `data/raw/backup/2026-12-26-before-step4`.
- **What the pages go by:** `public/regions/<city>/today.json.gz` keeps the widths and lanes each piece had before (the estimate for
  today). `tools/places/region.ts` reads it, so page numbers, the FSI map and the DP report's widening warnings stay as they are
  live. Later steps that join or split roads must carry it along. The viewer's card says "Width on the map", not "today", for these.
- **Saved maps:** a road reshaped in one goes along with a junction that moved (`meet` in `src/doc/doc.ts`, in `npm test`).
- **Short of the goal:** 88 and 86 % fewer jumps, not 90. In Mumbai Senapati Bapat Marg still changes (18 to 30 m) as its DP width does.
- **Done when:** jumps of over 1 m on main roads fall by 90 % (2,984 and 3,128 today), and Senapati Bapat Marg has one width
  between big junctions in both cities.

### Step 5. All roads give way to buildings
- Any road that touches a building narrows (a lane to 3 m at least) or moves off. Main roads too: what step 4 could not fit is
  moved here. A lane whose middle runs through a building passes under it.
- Then the cutting of step 3 is taken out of the drawing code (`clearOfRoads`), and `roads:buildings` counts collisions instead.
- **Done when:** no building is cut, shrunk or removed in either city, and every collision left is on the list for step 11.

### Step 6. Lanes add up at flyovers and underpasses
- Data: for each direction, lanes before = lanes on the flyover + lanes on the ground, at least 1 a side on the ground. Too few
  before: it widens ahead of the split. Mapped counts win over defaults. The same where they come together.
- Drawing (`src/net/generate.ts`): a split is a new kind of place: lanes run on, a painted nose between them, no stop line or zebra.
- `roads:faults` gets a check that lanes add up, so it cannot come back unseen.
- **Done when:** every one of the 148 and 203 splits adds up or is on a list with the reason (such as a service road that
  really starts there), and -7608,2647 (Pune) and -955,-19515 (Mumbai) look right.

- **The rule (user, 27 Dec 2026):** before a flyover or bridge the road is one road with all the lanes. It splits without a
  junction or taper: the middle lanes go up, the outer ones become the service lanes, which run parallel to the ramp at one
  distance from it. Service lanes are never added as a new road.
- **Done by hand (27 Dec 2026):** Aga Khan Bridge, Pune: 8 lanes = 6 on the bridge + 1 service lane a side, as a hand fix. The
  drawing code does such a split wherever the lanes add up: no taper, service lanes at one distance from the ramp for 150 m.
- **For all roads: written, not applied.** `tools/roads/uniform.ts` has `--bridges` (a bridge with a name of its own takes the lanes
  of the road it carries; it was skipped before, as it has no ground piece) and `--splits` (lanes before a split add up, back
  to a junction). Tried on a copy of Pune: 9 bridge pieces and 29 of 39 splits; fault score 0.25 % higher. It looks wrong where the
  ramp isn't on the middle of the road under it: the service lanes bulge (-2559,-1896 Ganeshkhind Road; -8728,1428 Paud
  Road). **Next:** put the road below on the ramp's line first, then run it. Mumbai's trial (40 of 55) was not measured.
- **Not covered yet:** service roads drawn beside a road where nothing goes up (step 8), and bridges whose two ends differ.

### Step 7. One-side junctions for small lanes
- `src/net/generate.ts`: the main road and its divider run through; only the near kerb opens. Decided in this order: set by hand;
  signal or roundabout = full; gap in the divider on the source map = open; a bigger road joins = full; else one side.
- Editor and Fix mode: Auto / One side / Full on the junction, kept in saved maps. Files without it mean Auto.
- **Done when:** small-only junctions no longer cross the divider, and every one with a signal or mapped gap still does.

### Step 8. Service roads become part of the main road
- Strips under 10 m apart become one road with service roads in its cross-section (the `R` parts). Openings stay where they are.
- The riskiest step: starts with 5 places a city, shown to the user, before the rest of the 17 and 21 km.
- **Done when:** every trip possible before is possible after; places that fail are left alone.

### Step 9. Slip lanes become part of the junction
- The simple ones (1,176 and 694) become the junction's own `slips`, which the drawing code has already. The rest stay roads.
- **Done when:** these roads are gone, every left turn still works, and the kerb is within 1 m of where it was.

### Step 10. Parallel roads run evenly
- Measure again first. The steadier road guides, the other is redrawn at an even distance, moved by 2 m at most. A lasting shift
  is real and stays.
- **Done when:** pairs that sway are down by 80 % from the new count, and no building is newly touched.

### Step 11. By hand
- Airport New Road underpass; the 351 places left by the divided-road fix; what steps 1-10 left; the perimeter loops with a street
  in them (2,190 and 3,582), worst first. All listed in Fix mode, sorted by how bad they are. Not all have to be done.

### Not in this plan
Roads 25 m or more apart that may be one (about 30 km a city), lining up the other 15 Pune plan sheets, real lane counts.

## Issues

### 1. One road drawn as two, one for each direction
- **Spot it:** opposite one-way roads, each with the other on its right, a steady gap, 80 m or more, same level, no road between.
- **Size:** likely about 12 km in Pune and 42 km in Mumbai (1,495 km are joined already). Not checked by eye.
- **Cause:** the importer joins two sides only if their names are the same, letter for letter (`matchOf` in `src/net/importer.ts`).
- **Fix:** under about 8 m apart, join whatever the names; 8-25 m, only if the names are nearly the same. Keep both names in search.
- **Leave:** 25 m+ apart (about 30 km in each city, to be looked at), different levels, temporary diversions.

### 2. One road drawn as three or four strips (main lanes and service roads)
- **Size:** at least 17 km in Pune and 21 km in Mumbai (only strips under 10 m apart were counted).
- **Fix:** one road with its service roads in the cross-section (`R` parts exist in the catalogue).
- **Needs:** 1 and 3 first. Every trip possible before must be possible after, or the place is skipped.

### 3. Small lanes make a full crossing on a big road
- **Size:** only small lanes join at 7,173 of 8,662 main road junctions in Pune, 6,654 of 9,152 in Mumbai.
- **Fix:** one-side junctions: the main road and its divider run through, only the near kerb opens.
- **Order of rules:** set by hand; signal or roundabout = full; gap in the divider on the source map = open; a bigger road joins = full; else one side.
- **Manual choice:** Auto / One side / Full on the junction, and in Fix mode. Drawn differently only: road ids don't change.

### 4. Slip lanes are roads of their own
- **Size:** 1,739 free-left lanes in Pune and 1,305 in Mumbai; 1,176 and 694 are simple (nothing else joins at their ends).
- **Fix:** the junction's own `slips` setting, which the importer never uses.

### 5. Parallel roads that sway against each other
- **Spot it:** the gap wobbles by over 0.6 m and sways 3 times or more over 100 m. One lasting shift is real: leave it.
- **Size:** up to 1,204 pairs in Pune and 764 in Mumbai (some false alarms; 1 and 2 will remove some).
- **Fix:** the steadier road is the guide, the other is redrawn at an even distance.

### 6. A road's width changes from piece to piece
- **Example:** Senapati Bapat Marg. Pune: about 2.1 km, 19.5 to 27.5 m, always 6 lanes. Mumbai: 11.5 to 38 m, 2 to 8 lanes.
- **Size:** named main roads of 500 m+: 2,984 jumps of over 1 m in Pune (1,005 km), 3,128 in Mumbai (944 km).
- **Decided (user):** uniform rather than realistic; from the Development Plan (DP); captured widths not used.
- **DP on hand:** 1,025 of 1,713 km of main roads in Mumbai, 48 of 1,826 km in Pune.
- **Cause:** each piece is fitted to the buildings and roads beside it. The DP widths differ from piece to piece too.
- **Proposed:** one lane count, divider and footpath for the whole road, from its usual DP width rounded to a standard
  width. It changes only at a big junction, and only if the new width lasts 500 m or more. A tight spot takes from the
  footpath only. Bridges, flyovers and underpasses keep the same lanes without footpaths. Hand-set widths win.
- **Pune:** 21 plan sheets are in `data/raw/dp` but only 6 (S2-05 to S2-10) are lined up with the map. They are pictures
  without readable text, so widths are measured off the drawn road (`tools/dp`). The rest can be tried the same way.
- **Decided (user):** in Pune, one standard width per road type (where a DP width is known, it still comes first).
  Proposed sizes, kerb to kerb with footpaths; "today" is the middle value and the widest tenth starts at the second:

  | Road type (OSM class) | Divided | Today | Not divided | Today |
  |---|---|---|---|---|
  | Highway (trunk) | 27 m, 6 lanes | 21.3 / 27.0 | - | |
  | Main road (primary) | 24 m, 4 or 6 lanes | 19.2 / 25.1 | 12 m, 2 lanes | 11.0 / 11.0 |
  | Secondary | 18 m, 4 lanes | 18.6 / 24.5 | 12 m, 2 lanes | 9.6 / 9.6 |
  | Collector (tertiary) | 15 m, 2 or 4 lanes | 12.4 / 17.6 | 9 m, 2 lanes | 6.4 / 6.4 |
  | Residential, unclassified | 12 m, 2 lanes | 12.0 / 12.8 | 6 m, 2 lanes | 6 / 6 |
  | Service lane | - | | 4 m, 1 lane | 4 / 4 |

  The lane count is one per road: its usual mapped count, else the smaller one here. One-way halves that stay apart get
  half the divided width. The trial must show how many buildings the wider ones touch before these sizes are final.

### 7. Lanes don't add up where a flyover or underpass splits off
- **Rule (user):** lanes before the split = lanes on the flyover + lanes on the ground beside it. 6 → 4 + 1 + 1.
- **Size:** real splits (ground road beside the flyover): Pune 148, of which 46 add up, 24 lose lanes, 78 gain some.
  Mumbai 203: 41, 45, 117. Counted 40 m before and up to 70 m after; some gains can be real (a service road starting there).
- **Examples:** Katraj - Dehu Road Bypass at -7608,2647 (Pune): 6 → 4 + 1, one side has no service road. Western Express
  Highway at -955,-19515 (Mumbai): 10 → 4 + 3.
- **Cause:** each piece gets its lanes by itself. Only about half of the main roads have a mapped lane count; the rest get a
  default by kind of road (a trunk flyover 2 each way), or as many as fit the DP width. Nothing checks the sum.
- **Drawing:** a split is drawn as a full junction, with stop lines and zebras across a highway.
- **Proposed:** per direction, the approach sets the total. The flyover keeps its lanes, the ground takes the rest, at least
  1 a side. Too few on the approach: it widens before the split. Lanes run straight through, with a painted nose between
  them; no stop line or zebra. The same in reverse where they come together. Mapped counts win over defaults.

### 8. Small roads round buildings shrink or remove the buildings
- **Size:** Pune 8,103 of 292,353 buildings removed and 79,287 shrunk; Mumbai 2,546 of 117,513 and 23,041. Worked out the way
  the app does it; the app's own count round CSMT agrees in kind (159 removed, 1,772 shrunk of 6,467).
- **Named ones missing:** CSMT's main building (seen in 3D), JW Marriott, EON Free Zone, BARC Hospital, Lodha World Towers,
  Amanora Future Towers; 131 named in Pune, 317 in Mumbai.
- **Who does it:** small roads in over 90% of cases. Mostly only the road's edge touches, by under 2 m (82% in Pune, 73% in
  Mumbai); the middle of the road runs through 2,271 and 1,138 buildings.
- **Cause:** `resolveConflicts` (`src/build/buildings.ts`) shrinks the whole building towards its middle, by up to about half,
  and removes it if that doesn't clear the road. Long, L- and U-shaped ones never clear it.
- **Mostly ordinary streets, not perimeter roads:** the first road touched is a street for 77,753 of 87,390 damaged buildings
  in Pune and 20,811 of 25,587 in Mumbai; a perimeter road for 1,251 and 676.
- **Proposed:**
  1. The building wins over a small road: the lane narrows (3 m at least) or moves off by up to 2 m.
  2. Still touching: only the touched strip is cut off the building. Never shrunk, never removed for that.
  3. A lane through a building (a gate, porch or arch) passes under it: the building stays.
  4. Perimeter roads are removed: see 9.
  5. ~~Main roads win over buildings only by the touched strip.~~ Overruled: no road wins over a building (the first rule).
- **Matters for 6:** wider roads would remove more buildings, so 1-3 go in before the widths.

### 9. Perimeter roads: remove them
- **Decided (user):** removed, not repaired.
- **What counts** (`perimeter.py`; all must hold): a closed loop of 150-25,000 m2 round 1-3 buildings, which fill a quarter of
  it or more; only unnamed service lanes; at most 1 building outside depends on it; not beside a main road; taking it out cuts
  no street, and no 150 m of other lanes, off. Short unnamed lanes (under 80 m) left ending nowhere go too.
- **Size:** Pune 1,474 loops, 357 km, 5,064 pieces, 2,568 junctions; Mumbai 924 loops, 214 km, 3,175 pieces, 1,508 junctions.
  1,233 and 665 damaged buildings come back whole.
- **Not removed by script:** loops with a street in them (2,190 and 3,582; the Spine Road ones are of this kind). Checked by
  eye, the rule cut through roads there (Pune 9922,4300). To be looked at, or done in Fix mode.
- **Never:** roads fixed by hand or signed off, airports, stations' own approach roads that people edit. Removed ids are kept
  in a list so it can be undone; saved maps with edits on them must be told.

### 10. Left over from earlier
- Airport New Road underpass (Pune): 28 m of room for its ramp, needs a rebuild by hand.
- 351 places the divided-road fix made worse and left as they were.
