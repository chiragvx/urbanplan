# Landmarks: the places we build ourselves

Draft, 2026-12-24. Not approved yet.

**The ask, from the product owner:** the map is an inferred city, not a 1:1 copy, so the key projects can be made by us and look good. Mumbai Airport and its terminals first, with parts that Pune Airport reuses; the grounds of airports and railway stations; the Sea Link and Atal Setu (MTHL) as far as the map reaches; later a list of prominent buildings modelled by hand. Not every building should be clickable.

**In one line:** ordinary buildings become quiet background, and a small set of fixed, named landmarks, built from shared parts, becomes what people look at and tap.

## 1. The rule

| Layer | What it is | Tap |
|---|---|---|
| **City** | Every ordinary building, as now | Nothing: no hover, no card |
| **Landmarks** | Airports, special bridges, prominent buildings. Fixed, named, made by us | Opens a card |
| **Stations** | Metro and railway, already done | Opens a card, as now |
| **Roads, drawn plots, open ground** | As now | Opens a card, as now |

- Position, outline and direction come from map data. Shape and detail are ours. Each card says so.
- Landmarks can't be edited, like stations. The editor and Pro keep their own building selection.
- A named building found by search still opens its card. Mumbai has 13,613 named buildings of 117,762, and Pune 5,990 of 292,784: too many to make each one a landmark.
- Lost by this: *Design here* on an ordinary building's card in the viewer. It stays on open ground and in the editor.

## 2. What we already have

Counted in the October 2026 OpenStreetMap download on disk. No new download is needed. Our city extract dropped most of the airport features; the regional file has them.

| | Mumbai (all airfields) | Pune (all airfields) |
|---|---|---|
| Main runways | 09/27 (60 m wide) and 14/32 (45 m) | 10/28 (45 m) |
| Taxiways | 332 pieces, 47 km | 66 pieces, 15 km |
| Aprons (aircraft parking) | 22 | 11 |
| Jet bridges | 66 | 10 |
| Hangars | 59 | 82 |
| Terminal outlines | T1, T2, General Aviation, ONGC (Juhu) | T1, T2 and three unnamed |
| Airport boundary | Yes | Yes |

| Bridge | In the map today | Real one |
|---|---|---|
| Bandra-Worli Sea Link | One flat 3.1 km deck on ordinary pillars, no cables | Two cable-stayed parts. Bandra: two 250 m spans from a tower of about 128 m. Worli: one 150 m span |
| Atal Setu | One deck, 15 km of it inside the map, cut off at the edge | About 16.5 km over the sea, no cables, steel spans up to 180 m |

Railway land is mapped as 103 outlines in Mumbai and 23 in Pune.

**Terminal 2 (done, 24 December 2026):** built from the architects' published section and plans (SOM, on ArchDaily). From the section: departures level +16 m, piers +29.6 m, main roof +36.8 m, over the aircraft parking. Column rows 64 m apart, columns 34 m. Ours, not published: the approach slope (4.5%), the roads' widths, doors, trees and car-park detail. The ground on the city side is about 5 m higher in the drawings than in our terrain, so the road stands taller there than it really does.

**Not known yet:** heights of the other terminals and the control towers, the exact position of the Sea Link towers, and whether Mumbai's Terminal 1 still stands as mapped. Each gets checked against photos and published drawings before it is modelled. Published figures already disagree on the Sea Link tower (126 to 130 m) and on which Atal Setu spans are steel.

**Out of reach:** Navi Mumbai Airport is east of the map's edge.

## 3. The shared parts

**Airport kit** (Mumbai, Pune, then any city)
- Runway: surface, centre line, threshold bars, numbers from its real name, edge lights
- Taxiway with yellow line; apron slabs; parking stands
- Jet bridge, hangar, control tower, floodlight mast
- No parked aircraft (decided 24 December 2026)
- Concrete by default; asphalt only on runways, beside them, and on taxiway shoulders
- Boundary wall with gates where roads enter

**Bridge kit**
- Long deck with its true width, box girder, piers at a set spacing
- Cable tower and fans of stay cables, set by height, span and cable count
- Toll plaza, light poles

**Ground kit** (stations and airports)
- Boundary wall or railing, gates, forecourt paving, taxi and auto stand

**Made once, by hand:** Terminal 2 (the wide roof on 30 mushroom columns, cross-shaped plan, raised departures road), Terminal 1, Pune's two passenger terminals, the Sea Link towers.

## 4. How it fits the code

- One small file per landmark: name, position, facts for the card, which buildings and roads it replaces, and its parts. A new landmark means a new file, with no change to the engine.
- One bake step per city, like `bake:stations`, writing `landmarks.json.gz`. It removes the plain buildings underneath and keeps a list of them.
- Landmarks load for the whole city, not per 2 km piece, so the Sea Link never shows half-built. Each has three levels: full, simple, and an outline shape that stays visible from far out when buildings hide.
- Bridges keep their road underneath, so search, width and lanes still work.
- A finished 3D model file can be used instead of parts, for buildings made in another tool. Its licence must allow it.
- Military areas (INS Shikra, the air force side of Pune) get plain ground only: no labels, no detail.

## 5. Steps

Each one can go live alone.

| # | Step | What you'll see | Size |
|---|---|---|---|
| **1** | **Sea Link** (next; quiet buildings are done) | The Sea Link stands with towers and cables, named and tappable | Medium |
| **2** | **Airport kit: built for Mumbai, Juhu and Pune** | Runways, taxiways, aprons, stands, crossings, holding positions, hangars, towers, jet bridges, gates, fence. Terminals are simple glass blocks on their mapped outline | Done |
| **3** | **Mumbai's terminals** | T2 and T1 modelled, with the raised road at T2 | Large |
| **4** | **Pune's terminals** | Its two terminals modelled | Medium |
| **5** | **Atal Setu** | True deck and piers; fades out at the map's edge instead of being cut | Small |
| **6** | **Station grounds** | Boundary, forecourt and gates. Large stations first: CSMT, Churchgate, Dadar, Andheri, Pune Junction | Medium |
| **7** | **Prominent buildings** | Your list, about five at a time | Ongoing |

The airport kit went first, at your request. The Sea Link is next.

## 6. Checks for every step

- Smooth on a phone: cables and lights are drawn as repeated copies of one shape.
- Nothing pokes through: no plain building, tree or road inside a landmark.
- Looks right in light and dark, 2D and 3D, near and far.
- Building the city again gives the same result.
- Compared side by side with photos before it goes live. Photos are for reference only and are not stored.

## 7. Starting list for step 7

To change freely. Mumbai: CSMT's main building, Gateway of India, the Taj Mahal Palace, Rajabai Tower, Haji Ali, Siddhivinayak, Antilia, Wankhede Stadium, Jio World Centre. Pune: Shaniwar Wada, Aga Khan Palace, Dagdusheth temple, Pune Junction's main building.
