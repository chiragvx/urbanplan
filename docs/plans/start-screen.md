# The start screen, made proper

Written on 2026-11-25. This is research and a plan only; no code has changed yet. It covers the empty state a new project opens on (`EmptyState` in src/pro/start.tsx, styles in src/pro/pro.css under `.empty-v`, `.framing` and `.ways`), which was built in phase 8 of docs/plans/pro-global-ux.md (§2.10) and given the framing questions in step F of docs/plans/pro-design-freedom.md.

## 1. What's wrong with it today

Seen at `/pro/?new=blank` on 2026-11-25:

1. **Three decisions in one card, all at the same weight.** The card asks what it is (9 chips), who it's for (3 chips) and how to set the plot (4 tiles). Only the plot is needed to get going. The use changes the rules, so it does belong here, but who it's for only changes the scorecard and can wait.
2. **The chips wrap raggedly.** The 9 use chips break into rows of 4, 3 and 2, centred, so the block has no edge to read along.
3. **The second row has no label.** "To sell · For a client · For my own use" looks the same as the use chips, so "Homes" and "To sell" read as two answers to one question. Neither row says what it's asking.
4. **The defaults look like choices the user made.** "Homes" and "To sell" are filled black before anyone touches them. Nielsen Norman Group warns that an empty state showing a wrong status costs trust.
5. **The type hierarchy and copy.** There are two headings, "What are you designing?" at 20 px and "Then the plot" at 16 px. Under them, "What the rules allow on it, in 3D, with the numbers. Four ways in:" is hard to parse.
6. **Mixed alignment.** The headings and chips are centred, but the four tiles are left-aligned in a grid.
7. **Weak icons.** "Clinic or hospital" uses a plain `plus`, and "Public building" uses `people`, which is also the icon for team.
8. **A busy scene behind it.** A blank project still draws the default sample scheme. Its white wireframe runs behind and past the card's edges, and you can still orbit it. The card is 96 % opaque with a blur, which isn't enough over white lines on black.
9. **The authority is only asked inside "Type its size".** Find, Draw and Import never ask it, so the rules a new user sees depend on a default (Pune) they never chose.

## 2. What similar tools do

- **TestFit:** you make a deal, then locate the site (address, coordinates or APN), lock the area, and define the boundary by parcels, drawing, metes and bounds, or KML/KMZ. The site comes first, and the product type comes later in the design. ([site creation](https://support.testfit.io/knowledge/getting-started/site-creation), [5.6](https://testfit.io/blog/testfit-5-6-more-flexible-data-centers-generative-parameters), [5.19](https://www.testfit.io/blog/testfit-5-19-a-new-generative-design-workflow))
- **Autodesk Forma:** New project → find the place (address, city or coordinates) → pan the map into the highlighted area → Confirm map area. The name sits at the top and can be edited. Context data is ordered for that area. ([Forma: create a project](https://www.autodesk.com/learn/ondemand/tutorial/create-a-project-in-forma), [Getting started](https://help.autodesk.com/cloudhelp/ENU/Forma-SD-Get-Started/files/Getting_Started_SD.html))
- **Giraffe and Arcol** both start from a site boundary too. ([Giraffe](https://intercom.help/giraffe-knowledgebase-v6/en/articles/16975877-create-a-boundary), [Arcol](https://intercom.help/arcol/en/articles/10447034-site-boundaries))
- **Empty-state guidance:** a first empty state succeeds when it drives one action, with few actions and a clear headline ([Smashing](https://smashingmagazine.com/2017/02/user-onboarding-empty-states-mobile-apps), [Toptal](https://www.toptal.com/designers/ux/empty-state-ux-design)). Ask only what's needed when it's needed ([Appcues](https://www.appcues.com/blog/user-onboarding)). Asking for a role or goal up front is fine when it changes the first session, as Asana's does ([Userpilot](https://userpilot.com/blog/progressive-disclosure/)).

**So:** the plot is the action. What it is stays on the card because it changes the rules, but as one compact line with its default shown as a default. Who it's for moves out of the way.

## 3. The design

One card, one heading, one primary decision.

```
┌──────────────────────────────────────────────────────┐
│  Start with the plot                                 │
│  Designing [⌂ Homes ▾] to sell ▾ · under [Pune ▾]     │
│                                                      │
│  ┌──────────────┐ ┌──────────────┐                   │
│  │ ⌖ Find it    │ │ ▱ Draw it    │                   │
│  │   on the map │ │              │                   │
│  └──────────────┘ └──────────────┘                   │
│  ┌──────────────┐ ┌──────────────┐                   │
│  │ ↔ Type its   │ │ ↑ Import it  │                   │
│  │   size       │ │              │                   │
│  └──────────────┘ └──────────────┘                   │
│  ─────────────────────────────────────────────────   │
│  Or look round a sample plot →                       │
└──────────────────────────────────────────────────────┘
```

1. **One heading, "Start with the plot",** left-aligned like everything else on the card. The muted line goes: the tiles say what they do.
2. **What it is, as one sentence of pickers:** "Designing [Homes ▾] to sell ▾ · under [Pune ▾]".
   - **The use picker** opens a menu: a 3 × 3 grid of the 9 uses with icons, and "Not decided yet" last. It's one menu, so the chips no longer wrap raggedly.
   - **Who it's for** is a small quiet picker in the same sentence (to sell / for a client / for my own use), with each one's sub-line in the menu. It's still asked, but it no longer competes.
   - **The authority** (`CITIES`) joins the sentence, so all four ways in use the chosen rules, not only Type its size. Type its size keeps just the road, frontage and depth.
   - **Defaults read as defaults:** the pickers look like editable fields (a dashed underline and a caret), not filled black buttons. Choosing marks them chosen.
3. **The four ways stay a 2 × 2 grid,** larger:
   - 24 px icons, a title in one line, and the sub-line kept.
   - Hover lifts the border. Keyboard focus shows a visible ring.
   - Arrow keys move between tiles, and 1–4 pick one.
4. **The sample is a footer link** under a hairline, left-aligned, with an arrow.
5. **The scene behind is quiet.** While `p.blank`, the view dims under a scrim (paper at about 55 %) and doesn't take a drag. The sample stays faintly visible, as a hint of what you'll get, but no longer cuts across the card. The scrim lifts when a way is picked.
6. **New icons:**
   - `medical`, a cross in a rounded square, for Clinic or hospital;
   - `civic`, a pediment over columns, for Public building;
   - `people` stays for team.
7. **Width:** 520 px. Below 640 px the tiles go to one column and the sentence wraps at its pickers. Phones are unchanged (view only; docs/plans/mobile-view-only.md).

**What doesn't change:**
- the four actions and what they call (`StartWays`);
- `Framing`, the chip rows used by the project panel's "What it's for" section;
- the checklist;
- `?new=blank`.

## 4. Steps

| # | What | Where | Size |
|---|---|---|---|
| 1 | The `medical` and `civic` icons; `PROJECT_USES` uses them | src/pro/ui.tsx, src/pro/project.ts | S |
| 2 | A `Picker` (a field-like button and a popover menu, with arrow keys and Escape), reusing the help corner's outside-click and Escape handling | src/pro/ui.tsx | S |
| 3 | `EmptyState` rewritten: the heading, the sentence of pickers (use, who for, authority), the tiles, the footer. `StartWays.frame` gains `city` | src/pro/start.tsx, src/pro/main.tsx (`frame` sets `city` too) | M |
| 4 | Styles: left alignment, field-like pickers, the use menu's grid, tile states, the scrim (`.view.blank`) and its pointer block | src/pro/pro.css | S |
| 5 | Keyboard: 1–4 pick a way, and focus starts on the use picker | src/pro/start.tsx | S |
| 6 | Check it: `npx tsc --noEmit -p .`, `npm test`, and the browser at 1440 × 860, 1100 × 800 and 700 × 900. Go through each way in, Esc out of each picker, change the use and check the scorecard changes, and watch for console errors. Back up and restore localStorage, as the log does | | S |
| 7 | Log it in docs/plans/pro-global-ux-log.md and mark §2.10 in docs/plans/pro-global-ux.md as revised | docs | S |

## 5. Open questions

- **Should who it's for leave the card altogether** and default to "to sell", changed in the project panel? It's lighter, but users designing for a client would see Profit and IRR until they find the setting. The plan keeps it as a quiet picker.
- **Should the sample stay faintly visible behind the scrim, or be hidden** to leave an empty plot outline only? The plan keeps it faint, because it shows what Pro makes.

## 6. Built (2026-11-25)

Built as planned, with both open questions decided as recommended: who it's for stays on the card, and the sample stays faintly visible behind the scrim. Where the build differs from the plan:

- **Three labelled fields instead of a sentence of pickers:** Designing, For and Rules. These use the existing `Select`, which now takes an `icon` on each option. A sentence read badly for "Not decided yet" ("Designing Not decided yet to sell"). The fields also line up on a grid, and their menus already handle the keyboard and the viewport.
- **No autofocus on the use field.** Focusing it when the page loads draws a focus ring before anyone has used the keyboard. Keys 1–4 still pick a way. They're listened for first, so 1 doesn't also switch to Design.
- **The scrim sits under the shelf.** The scrim's z-index is 2, so the shelf's tools stay bright and usable.

**Checked:**
- `npx tsc --noEmit -p .` passes, and `npm test` passes (ALL OK).
- In the browser at 1440 × 860, with localStorage backed up and restored:
  - the card and the scrim show;
  - the use menu shows its icons;
  - Offices changes the scorecard;
  - Rules → Mumbai suburbs changes the figures;
  - pressing 3 opens the size form, and Work it out sets a 40 × 50 m plot, lifts the scrim and closes the card;
  - no console errors.
- The narrow width (below 640 px) wasn't checked in the browser, because the window couldn't be resized.
