# UrbanPlan as one suite

Written and approved 2026-12-23, with the recommended choices in section 7. Steps 0 and 1 are built, not published.

**The order of the products, from the product owner:** the 2D/3D viewer is the main offering, the city editor is second, UrbanPlan Pro (plots and buildings) is third, and more products will follow.

**The recommendation in one line:** one map everybody starts on, one *place* that every product can open, and one thin bar shared by all of them.

## 1. What stands in the way today

| Today | Why it hurts |
|---|---|
| The website's main button starts a Pro project | The third product is the front door, and the viewer has no door of its own |
| `/app/` opens the editor, with every tool showing | A visitor who only wants to look at the city meets an editor |
| Logos lead to different places: the dashboard from Pro, a file menu in the editor, the city list on a phone | There's no "home", so the products feel like separate sites |
| A plot on the map and a project in Pro are two copies | Change one and the other doesn't know |
| Pro shows its plot in an empty scene | The city around it, our best asset, is missing where it would help most |
| Pro has the better building tools, the map has Site Studio | Two building editors to maintain |

## 2. The products

| | Viewer | City editor | Pro | Later products |
|---|---|---|---|---|
| **For** | Anyone | Planners, students, activists | Architects, developers | One clear audience each |
| **Job** | See and understand the city | Change its roads and public space | Work out what a plot can hold | One job each |
| **Address** | `/map/` (new) | `/app/` (kept) | `/pro/` (kept) | One each |
| **Account** | Never needed | To save across devices | To save and share | As needed |
| **Phone** | Full | Viewing only | Viewing only | Decided per product |
| **Hands on to** | Editor, Pro | Viewer, Pro | Viewer | Viewer, at least |

The rule for each new product: it opens from a place on the map, and it can send its result back to the map. Candidates that fit the data we have: DP and FSI reports, land screening, and before-and-after presentations. None is committed to here.

## 3. How it feels to use

**The viewer.** It opens on the city in 3D, with a search box at the top and 2D/3D, layers and share. No tools. Tap anything for a card:
- **Road:** width today and in the DP, then *Edit this road*.
- **Building:** name, height and floors if known, then *Design here*. (Most heights on the map are guesses: the card says so.)
- **Open ground or a drawn plot:** area, the DP zone where we have it, then *Design here*: the plot's outline is drawn in the editor first, since we don't have plot boundaries.

The card is the only place the other products are offered: about the thing you tapped, never as an advert.

**The editor.** The same map and camera with the tools added. *Edit* and *Done* switch in place with no page change, because both already use the same map.

**Pro.** Opens from *Design here*. The real city stands around the plot as quiet grey context (on or off). *Map* goes back to the same view. The scheme then shows on the map in place of what stands there, for anyone the user shares it with.

**The shared bar.** One 52 px bar in every product, in the same order: mark (home) · product switcher · name of the work and its save state · *the product's own controls* · search · share · account. The switcher lists the three products and keeps your place: switching from the editor to Pro opens the selected plot.

**Shared behaviour:** the same search, camera gestures, keys (Ctrl K, Tab, Esc), theme, units, share dialog and save wording everywhere.

## 4. One project underneath

Today's `projects` table already stores maps and Pro schemes. Build on it:

- **A project is a place with work in it.** It holds at most one map (the edits) and any number of Pro schemes, each tied to a plot on that map.
- **Every link names a place the same way:** city, latitude, longitude, zoom, and the thing picked. `?at=` already does the first four.
- **Who owns what:** the map owns the plot's outline and roads. Pro owns the buildings. Neither overwrites the other. If the outline changes on the map, Pro asks before using it (built in step 0).

New columns, all optional so nothing saved today changes:

| Column on `projects` | What for |
|---|---|
| `product` | `map`, `pro`, and later ones |
| `parent` | The map a scheme belongs to |
| `place` | City, latitude, longitude, plot id |

**What doesn't go in the database:** the city itself (roads, buildings, names, search). It changes only when we rebuild it, so files are faster and cost nothing per use. Each file carries the city's version. When people can correct a name or a road width, those corrections go in a table keyed by the same ids and are laid over the files.

## 5. Steps

Each step can ship alone, and nothing saved is lost at any point.

| # | Step | What you'll see | Size |
|---|---|---|---|
| **0** | **Plot handover** (built, not published) | *Design in UrbanPlan Pro* on a plot, *Map* back; the same plot reopens the same project | Done |
| **1** | **The viewer** (built, not published) | `/map/` on computers, with search and tap cards; the phone view is the same product | Done |
| **2** | **The shared bar** | One bar and switcher in the viewer, editor and Pro; *Edit* / *Done* in place | Medium |
| **3** | **The front door** | The website leads with the viewer: *Open the map* first, *Design a plot* second; city pages open the viewer at their place | Small |
| **4** | **One project** | Maps and their schemes together on the dashboard; the handover works across devices | Medium, needs a database change |
| **5** | **The city in Pro, the scheme on the map** | Real surroundings in Pro; designs standing in the 3D city | Large |
| **6** | **Retire Site Studio** | Its old plots open in Pro; its code removed | Small |

Order matters: 1 gives the suite its centre, 2 and 3 make it visible, 4 and 5 make it one product.

## 6. Risks

- **Search traffic.** Google already sends people to the city pages. Their addresses, titles and text stay as they are; only the button's target changes. `/map/` starts out of search results until it has its own text.
- **Loading.** The viewer must open faster than the editor does. So far it downloads about 15 % less code (574 kB against 673 kB); the city's own data is most of the wait, and the same for both. Loading the account code only when needed would save about 100 kB more.
- **Different numbers.** The map and Pro use the same rules engine, but rules changed by hand on a map plot don't carry over yet. Step 0 says so when it happens; step 4 should carry them.
- **Browser-only work.** Until step 4, the link between a plot and its project lives in one browser (the last 12 plots). Signed-in projects are safe in the account either way.

## 7. Decisions (all taken as recommended)

1. **Is the viewer free, with no account, for good?** Recommended: yes. It's how people find the rest.
2. **Its address:** `/map/` (recommended), or make it the home page itself.
3. **Names.** Recommended: *UrbanPlan* (the viewer), *UrbanPlan Editor*, *UrbanPlan Pro*. The main product takes the plain name.
