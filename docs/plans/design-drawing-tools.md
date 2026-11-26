# Drawing tools for designers

Written on 2026-11-25. This is research and a plan only; no code has changed. It follows a hands-on review of Design on 2026-11-25 (the usability findings are in the chat: typed sizes, too many handles, a 15-section inspector, two kinds of building, corners rounded, landing past the margins). The user's point: the drawing tools are limited and not what working designers expect.

## 1. What we have today (src/pro/edit.ts, masses.ts, parts.ts, formHud.tsx)

**Drawing:**
- **Footprints:** rectangle (drag it, click its corners, or type width and depth), polygon (click its corners), circle or ellipse (drag its box).
- **Shapes:** Box, Round and Wedge, each placed with one click.
- **Lines and areas in Draw:** curves made by Alt-dragging a point or double-clicking it.

**Snapping:**
- the corners and edges of the plot, the buildable line and other buildings;
- while drawing a line, 15° steps from the road (Shift: square to it);
- in line with a nearby corner, along or across the road;
- a grid of 0.5, 1 or 5 m, set by the zoom;
- a dashed guide and a word ("1 m grid") by the pointer. Alt suspends snapping.

**Typing:** while drawing a line, a length, then a comma and an angle to the road; a rectangle's width and depth.

**Editing:**
- a form's plan points dragged, with a + on each edge for a new point;
- rings for width, lean and twist;
- parts' edges dragged;
- parts moved, turned, mirrored (left for right, front for back) and copied;
- the add, cut, intersect and exclude booleans;
- arrow keys nudge (Shift: ten steps).

**Picking:** one thing at a time. A part is picked from the list or by its handles, never by clicking it.

**Underlays:** a DXF, KML, GeoJSON or list of corners can set the plot. Nothing can be traced under a building.

## 2. What designers expect

The tools architects use for massing share a small core:

| Habit | Where it comes from | What it means |
|---|---|---|
| **Type the number, anytime** | SketchUp's Measurements box: type straight after a gesture without clicking into a box; a rectangle takes "length, width" ([SketchUp](https://help.sketchup.com/en/article/3000086), [QRC](https://download.sketchup.com/QRC2026/HC-QRC2026-en-SU-mac.pdf)). Forma: drag a face up or enter the height ([Forma course](https://autodesk.com/learn/ondemand/course/conceptual-design-with-autodesk-forma/unit/6frulgpRUIszTxHOsNGww9)) | Every drag (height, a move, a turn, a push) takes a typed exact value. A dimension shown on the view can be clicked and typed into |
| **Push/pull a face** | SketchUp's Push/Pull turns faces into solids and cuts notches ([SketchUp](https://help.sketchup.com/en/article/3000086)); Forma 3D Sketch extrudes a selected face ([Forma blog](https://blogs.autodesk.com/forma/2026/04/21/how-to-create-a-3d-sketch-building-in-forma-site-design/)); Snaptrude pushes a face or edge and aligns it to another ([Snaptrude 3.22](https://www.snaptrude.com/product-releases/3-22-1)); Arcol has push/pull, extrude, loft, sweep and booleans ([AEC Magazine](https://aecmag.com/bim/arcol-unleashed-bim-2-0/)) | You point at a wall or a roof and move it. This is the main gesture, not a handle floating beside the mass |
| **Inference: snaps that read geometry** | SketchUp says when a line is parallel or perpendicular, and finds midpoints ([SketchUp](https://help.sketchup.com/en/article/3000086)); AutoCAD's object snap tracking and polar tracking ([Autodesk](https://help.autodesk.com/cloudhelp/2024/ENU/AutoCAD-LT/files/GUID-665DC37F-8C3E-414A-9369-72A13C0BE07A.htm), [polar](https://help.autodesk.com/cloudhelp/2021/ENU/AutoCAD-LT/files/GUID-7EC3C63D-EA4E-4E65-A676-C3A3627E3F19.htm)); Rhino's SmartTrack draws temporary reference lines from points nearby ([McNeel](https://docs.mcneel.com/rhino/8/help/en-us/options/modeling_aids_smarttrack.htm)); Forma: hold Shift to lock to an axis ([Forma blog](https://blogs.autodesk.com/forma/?p=1101)) | Midpoints, perpendicular and parallel to any edge (not only the road), the extension of an edge, intersections, and a coloured cue naming the snap |
| **Pieces you can pick and edit** | Forma stopped imported geometry merging so pieces can be picked and edited, and its 3D Sketch button edits what's picked ([Autodesk forum](https://forums.autodesk.com/t5/community-blog-aec-english/a-roundup-of-recent-forma-3d-sketch-improvements/ba-p/13258765), [spring update](https://forums.autodesk.com/t5/community-blog-aec-english/spring-sketching-recent-forma-enhancements/ba-p/13415530)) | Click a part to pick it; Shift-click and drag a box to pick several; pick a corner or an edge itself |
| **Trace a reference** | Giraffe places DXF, DWG or a vector PDF on the map and traces it with a snap key ([Giraffe](https://intercom.help/giraffe-knowledgebase/en/articles/14902979-cad-import)); Archicad uses a DWG as a trace reference ([Graphisoft](https://helpcenter.graphisoft.com/tips/teamwork/dwg/tips-to-import-dwg-files-as-trace-reference/)); Snaptrude imports CAD ([Snaptrude](https://help.snaptrude.com/en/articles/9477494-importing-cad-files)) | A survey, a client's sketch or an old plan goes under the view, scaled, and its lines can be snapped to |
| **Exact drafting aids** | Snaptrude: custom dimensions, snapping grids and modifiers ([Snaptrude blog](https://www.snaptrude.com/blog/snaptrude-for-conceptual-design---from-sketch-to-bim-in-minutes)); the Line and Arc tools ([v2](https://www.snaptrude.com/product-releases/v2)) | Arcs; offset (a setback or a balcony line); fillet and chamfer; array; align and distribute; rotate about a chosen point by a typed angle |

## 3. Where we fall short

| # | Gap | Today | Size of the gap |
|---|---|---|---|
| G1 | **Typing after a gesture** | Only when drawing a line or a rectangle. Height, a move, a turn, a part's push and the rings are drag-only, and the inspector has no width or depth for a form | Large. It's the first thing an architect reaches for |
| G2 | **Push/pull on the mass itself** | Handles float beside the mass, and part edges can be dragged. You can't point at a wall or the roof and move it | Large. It's the core gesture of SketchUp, Forma and Snaptrude |
| G3 | **Inference snaps** | Corners, edges, road angles, the grid, and in line with a corner | Medium. Midpoints, perpendicular and parallel to any edge, extensions, intersections and distances are missing |
| G4 | **Picking** | One thing at a time; parts not clickable; no corner or edge picking | Medium–large |
| G5 | **Edit operations** | Move, turn, mirror, copy (parts) | Medium. Offset, fillet and chamfer, array, align and distribute, rotate about a point and scale are missing |
| G6 | **References to trace** | Plot import only | Medium. Designers often start from a survey PDF or DWG |
| G7 | **Measuring as you go** | A length while drawing; "floors up to N within the margins" | Medium. No live distance to the margin or the next building while moving, and no dimensions kept in plan |
| G8 | **Drawing at a level** | Everything is drawn on the ground; a part's floors are set in the inspector | Medium. A setback, a podium or a sky garden should be drawn on floor N |
| G9 | **Arcs and curved footprints** | Curves exist in Draw (roads, areas), not for footprints or parts | Small–medium. The model is there (src/doc/curves.ts) |
| G10 | **A drafting plan** | Shaded plan is a picture; wireframe plan shows margins but no dimensions | Medium. Designers judge a plan by its linework and its numbers |

What we have that the others don't put first: snapping to the **buildable line** and the rules answering live ("floors up to 7 within the margins"). Every new tool should carry that: snap to the margin, say the distance to it, and say what the rules allow as you drag.

## 4. The plan

**Direction (agreed 2026-11-25): a SketchUp for form, in how it works and how it feels, not in how it stores the model.** Users build form only; detail (cores, stairs, flats, parking, drawings) is generated. So Design takes SketchUp's gestures, inference, measurements box and keys. The model stays closed solids (a form's plan, parts and floors), because floors, uses, FSI, checks and money are cut from it; SketchUp's loose faces and edges would break all of that. Push/pull at launch moves vertical walls and flat roofs only; sloped faces wait for true 3D solids (docs/plans/pro-design-freedom.md step 11). The rules stay in every gesture: snap to the margin, show the distance to it, and say what's allowed while dragging.

**Keys, SketchUp's:** Space select, L line, R rectangle, C circle, A arc, P push/pull, M move, Q rotate, S scale, F offset, T tape measure, E erase. Today's F (frame what's picked) moves to Shift+Z, SketchUp's zoom extents. Ctrl while pushing makes a new part, as SketchUp's Ctrl push/pull does (this answers §6's first question).

Ordered so the habits designers bring (type, push/pull, snap, pick) come first. Sizes: S is days, M is one to two weeks, L is more.

| Step | What | Size |
|---|---|---|
| **1. Type after any gesture** | One measurements box for every drag: start a drag (or pick something) and type. Height in metres or floors ("42", "14f"), a move ("6" along the drag, or "6,3"), a turn ("15°"), a push. Dimension labels on the view (the "32.3 m", the "16 m deep", the "10 floors · 33 m") open in place when clicked. Width, depth and height for forms come back in the inspector's Size | M |
| **2. Push/pull faces** | Hover a mass: the wall or roof under the pointer lights up. Drag it: a wall moves its plan edge out or in (square to itself), the roof sets the height, snapped to whole floors. Ctrl while dragging makes a new part (an addition out, a cut in), as SketchUp's Ctrl push/pull does. Typed distances as in step 1. Most of today's floating handles then go: keep move, turn and the floors arrow only | M–L |
| **3. Inference snaps** | Add midpoints, perpendicular and parallel to any edge, extensions, intersections, and distances from an edge (offset guides at the margin's distance). The cue names the snap in a colour per kind (as SketchUp's do), and Shift locks the current direction. Snaps reach other buildings' walls in 3D as well as the plan | M |
| **4. Picking** | Click a part on the view to pick it (the known gap). Shift-click adds to what's picked; a drag on empty ground draws a pick box. In a picked form, click a corner or an edge to pick it alone: Delete removes a corner, and an edge can be pushed. Move, copy and delete work on everything picked | M |
| **5. Live distances** | While moving or pushing, the distances to the margins and the nearest building show as dimension lines with numbers, red when short of a rule. Click one to type the distance wanted (step 1) | S–M |
| **6. Edit operations** | On the picked footprint or part: Offset (in or out by a typed distance, kept as a part or replacing the outline), Fillet and Chamfer on a corner (radius or length), Array (n copies at a spacing, along a line or a grid: row houses and tower rows), Align and Distribute (several buildings), Rotate about a chosen point by a typed angle | M |
| **7. Draw at a level** | In plan, a floor stepper (with X-ray) sets the level drawn on. A footprint or shape drawn there becomes a part from that floor up (Add) or a cut from it (Cut), so a setback, a podium or a sky garden is drawn where it is. This reuses parts' floor ranges (`lo`, `hi`) | M |
| **8. Underlays** | Import DXF, DWG (via a conversion), PDF or an image as an underlay. Place it by two points and a typed length (scale), set its opacity, lock it, and snap to its lines and ends (DXF and vector PDF) | M–L |
| **9. Arcs and curved footprints** | An Arc tool (three points, or tangent from the last line), and curves on footprints and parts with the same nodes and handles as Draw (src/doc/curves.ts), sampled for the engine | M |
| **10. A drafting plan** | Plan in Wireframe becomes a drafting plan: walls in solid lines, the margins dashed, the overall and key dimensions, and the stray diagonal across the plot gone. Shaded plan stays a picture | S–M |

**What carries from the usability review:** one kind of building (every building a form, the plain building upgraded on first edit) and the inspector cut down to Form, Floors and Inside go before or alongside steps 1 and 2. Push/pull is what lets most of the floating handles go.

**Keys:** each tool gets a letter: R rectangle, P polygon, C circle, A arc, L line, O offset, M move, Q rotate, F frame (kept), Space for select. "Repeat the last tool" is Enter on an empty pick. The palette (Ctrl K) lists them all.

## 5. Risks

- **Two systems of handles.** Push/pull must replace the floating handles, not add to them. Keep three on a picked building: move, turn, floors.
- **Touch and the simple editor.** Phones are view only (docs/plans/mobile-view-only.md), so the keyboard-first parts are fine. The simple editor (/app/) is unaffected.
- **Snap noise.** More snap kinds mean more false pulls. Rank them (a corner or the buildable line first, then midpoints, then inferences, then the grid), show one cue at a time, and test with tools/dev in the same way as the booleans stress test.
- **Booleans on many small parts.** Ctrl push/pull and Offset make parts quickly. The "one part's handles at a time" rule (log, 2026-11-24) and the memo in lay.ts keep it fast. Watch the stress test.
- **DWG.** No good browser DWG reader is free. Start with DXF and PDF; take DWG through a server-side conversion only if users ask.

## 6. Open questions

- Should push/pull make a new part by default (non-destructive, every move kept as a part), or move the outline (simpler model, fewer parts)? The plan above moves the outline and makes a part with Ctrl.
- Are underlays worth doing before push/pull, if the first users start from survey drawings?

## 7. Status

- **Step 1, typing after a gesture (2026-11-25): first part built.**
  - **The measurements box** (src/pro/hud.tsx, src/pro/typed.ts): while dragging a building's height, move, turn, length or depth handle, a box by the handle shows what the drag measures ("13 floors · 42 m", "6 m", "15°"). Type a number and Enter, and the drag ends at that value. Straight after letting go, a typed number and Enter amend the drag from where it began, as SketchUp's does, until the next click, a key that isn't for the box, or another pick.
  - **What it reads:** height in floors, or metres with "m" ("45m"); metres moved, along the way the drag went; degrees turned; metres long or deep. Backspace edits; Escape clears the box, and a second Escape cancels a drag in hand.
  - **A designed building's width and depth** are on the view ("24 m wide", "20 m deep"): click one and type. They stretch the form about its middle, with its parts, spaces, hand-drawn units and key floors' shifts (`resizedForm` in src/pro/masses.ts).
  - **The inspector's Size** shows Width, Depth and Height (m) for a designed building. The fields are wider, so a value like 32.3 m no longer shows as "3".
  - **Checked:** `npx tsc`, `npm test` (with new checks in tools/dev/test-design.ts for the resize and the parsing). In the browser, on the sample with a Box placed: the width typed as 24 made the plan 24 m and cleared the rules; a height drag then "45m" + Enter gave 14 floors at 45 m; a move drag then "5" + Enter moved it 5 m. No console errors.
  - **Still to do in step 1:** the rings' and parts' drags (src/pro/formHud.tsx) use the box too; a move typed as "along, across" the road; a turn about a chosen point.
  - **Tested again (2026-11-25), and fixed:**
    - Keys typed faster than a render dropped all but the last ("30" read as "0"). The typed text is now kept in a ref as well, so each key builds on the last.
    - A height typed in metres used the average floor height, so 30 m on a 7-floor, 24 m building gave 10 floors and 33 m. It now uses each floor's own height, adding or taking floors at the top, and leaves the plinth under them out of the count (`floorsForHeight` in src/pro/typed.ts, with tests). 30 m now gives 9 floors and 30 m.
    - **Passed:** on the start screen, 2 picks Draw it. On the sample's plain tower, the Length and Depth fields show 32.3 and 16 in full, and the length label typed as 40 gave exactly 40.00 m. A length drag, then 35 and 38 typed, gave 35 then 38, and undo steps back 38 → 35 → the drag → 40. A turn typed mid-drag as 30 gave exactly 30° (90° → 120°), and letting go afterwards didn't change it. "5mm" says it isn't a number and doesn't reach Measure; Escape clears the box and keeps the pick; after a click, M opens Measure as usual. On a Box in wireframe, the inspector's Width typed as 28 gave 28 m wide. No console errors.
    - A number typed after a drag now changes that drag in its own undo step (`Tx.amend`), as SketchUp does: one undo goes back to before the drag, however many times it was corrected.
  - **The box on a designed building's handles (2026-11-25).** The box now lives in one hook, `useVcb` (src/pro/vcb.ts), used by both the plain building's handles (hud.tsx) and the designed building's (formHud.tsx). On a designed building it measures, and takes a typed value for:
    - a key floor's ring: width in m;
    - a lean: metres along the way it was dragged;
    - the twist: degrees from where it began;
    - a part's or space's edge: metres out (negative: in);
    - a part's move: metres along the drag;
    - a part's start or end: a floor number.
    - **Tested in the browser:** twist 25° live → 30 typed mid-drag → 45 amended → one undo back to 0°; the top ring typed 24 m on a 30 m box gave 80%; a lean typed 5 gave exactly 5.00 m along the drag; a part's edge typed 3 then amended to −2 moved it from −5 to −8, then to −3; a part's move typed 4 gave 4 m along the drag. The plain tower's length still takes 40, and M still opens Measure after a click. A part's start or end typed as a floor wasn't tried (the test building had 2 floors).

## 8. Drawing tools and a calmer view (2026-11-26)

- **R, L, C, as SketchUp's.** R Rectangle, L Line (a footprint corner by corner), C Circle. Turning the picked building moved from R to Q (SketchUp's rotate), and comments from C to Shift+C. The keys list in the app says so.
- **Rectangle:**
  - Before, after one click it drew a line, as the Polygon tool does. Now the rectangle follows the pointer from the first click and is done on the second; a drag still works.
  - It is square to the road, or to the building when drawn into one as a part. Before, a drag was square to the world's axes.
  - Its sizes show by the pointer. Typing "30,20" and Enter gives those sizes exactly.
  - A snap that would fold a side flat (in line with the first corner, say) keeps the pointer's side instead (`keepOpen` in src/pro/edit.ts).
- **Circle:** click its middle, then its edge, or drag out from the middle. Its radius shows by the pointer. Typing a radius and Enter gives that size. Before, it was a drag-out box only.
- **Line:** unchanged, and its typed lengths work (25, then 15, gave sides of 25.00 and 15.00).
- **Picked, then shaped.** This works as SketchUp opens a group.
  - **One click** picks a building and shows only the height arrow, the move handle and the three size labels (each still takes a typed value).
  - **Opening it for shaping** shows its corners and the + on each edge, the rings, the lean and twist handles, its parts and spaces, and the uses strip. For a plain building it also shows the turn, end and side handles. It opens with a double-click on it, the Shape button on its toolbar, or the pencil in the inspector's header.
  - **Esc** closes it; Esc again lets go of the building. Drawing a part into a building opens it, so its handles are there to size the part. F frames a building, as before (a double-click used to).
- **Tested in the browser:**
  - R, a click, then "30,20" gave a 30 × 20 m building.
  - C, a click, then "10" gave a circle 20 m across (19.9 one way: a 21-sided outline).
  - L with "25" and "15" typed gave those sides.
  - Picked, Building B showed 2 handles; a double-click showed the rest; Esc, then Esc, gave 2 handles, then none.
  - Q turned the picked building, and did nothing with nothing picked.
  - No console errors.

## 9. Push/pull on walls, and typed corners (2026-11-26)

- **Walls.** A building open for shaping has a handle halfway up each of its own walls, when its plan has 12 corners or fewer (a circle's many don't get one each).
  - Dragging a wall pushes it out or pulls it in square to itself. Both its corners move together, and the walls either side stretch to meet it, as SketchUp's push/pull does on a box.
  - The measurements box shows the distance (+ out, − in) as you drag. A number typed mid-drag or just after makes it exact; a correction stays in the drag's undo step.
  - The arrow keys push it 0.5 m at a time (Shift: 2 m).
  - The code is `pushedIn` in src/pro/formHud.tsx, shared with parts' and spaces' edges.
- **Corners.** A corner just dragged takes a typed distance: it moves exactly that far from where it started, along the way it went. The distance shows by the pointer while dragging. The next click, or another key, forgets it. Unlike the box elsewhere, the typed move is its own undo step: the canvas has no transaction to amend.
- **Fixed on the way:** Ctrl+Z and Ctrl+Y did nothing while focus was anywhere in the inspector, because the inspector stops keys from reaching the view's shortcuts so its fields can be typed in. Those two now pass; a field's own undo still works, as the shortcut skips fields.
- **Tested in the browser:**
  - On a 30 × 20 m building, a wall dragged out showed +4 m live, took 5 typed (25 m deep), then −2 (18 m deep, the wall 2 m in from where it began). One undo went back to 20 m.
  - Ctrl+Z with the inspector's pencil focused undid a wall push.
  - A real mouse drag on a corner, then 7 typed, put it 7.00 m from where it started, along the drag.
  - After a click elsewhere, M opened Measure.
  - No console errors.

## 10. Corners kept square, and drawing on roofs (2026-11-26)

- **Corners kept square.** Dragging a formed building's corner now lines it up with the corners either side, along the building's own two ways, within the snap's reach (10 px). Its walls stay square as it moves, even when the building is turned from the road; before, the snap only knew the road's ways. The readout says "square with the next corner" or "square with both corners", and dashed guides run from those corners. A corner or an edge of something else still comes first, and Alt turns it off. Both ways onto the same neighbour would fold a wall flat, so only the nearer holds.
- **Drawing on a roof.**
  - R, C or L begun on a formed building's roof draws at the roof's height, square to that building. The preview, snapping and typed sizes all work up there.
  - The shape becomes a cut of the top floor (a terrace or a court), and the building opens for shaping, so the part's lower handle can pull it deeper. Parts can make it an Add.
  - A cut is the default because an add inside the building's own outline wouldn't show.
  - The roof is the laid floors' top. The height the building shows can include a plinth taller than that.
- **Tested in the browser:**
  - On a 30 × 20 m building turned 30°, a corner dragged to (−18, 10.3) landed on (−18, 10), and one dragged to (−15.3, 13) on (−15, 13).
  - On that building's roof (30 m), R, a click, then "12,8" made a 12 × 8 m cut of floor 10 only. Homes went from 50 to 40.
  - No console errors.
  - Alt, tested with synthetic pointer events that carry it: the corner landed exactly where it was dropped, (−20, 10.4). The same drag without Alt squared it to (−21, 10). That test caught a stale label: with Alt held, the snap returned early and left the last drag's "square with …" showing. It now clears the label, and that fixes every Alt drag.
  - A 4 m circle drawn on the roof made a cut of floor 10 only, centred where it was clicked; homes went from 50 to 48. One Ctrl+Z took it away.
