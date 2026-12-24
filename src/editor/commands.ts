// Every action in one registry: menus, the command palette (Ctrl+K) and keyboard shortcuts all use it.
import { isPhone } from '../device';
import type { Editor } from './editor';
import { isTyping } from './editor';
import * as ops from '../doc/ops';
import * as xs from '../doc/xsection';
import {
  accuracyView, anchorSel, buildAsset, buildOpen, dialog, dpRegionsOn, terrainView, leftOpen, leftTab, mode, paletteOpen, penLift, placeRot, profileOpen, readOnly, saveSettings, select, selection, settings, status, toast, tool, xray,
  type RoadMode,
} from './state';
import { MODE_LABEL } from './roadtool';
import { stepTile, revealAsset } from '../ui/BuildPalette';
import { getAsset } from '../assets';
import { tourHere } from '../ui/tour';
import { TERRAIN_OPS } from './terraintool';
import { SURVEY_LABEL, type Id, type SectionObj } from '../doc/types';
import type { Part } from '../net/model';
import * as bulk from './bulk';
import { everythingInView, selectSimilar, startRoute, wholeStreet, cancelRoute, routePick } from './smartsel';
import { boxKinds, fixHooks, fixing, modeGoal, viewing } from './state';

export interface Command {
  id: string;
  label: string;
  group: 'File' | 'Edit' | 'Road' | 'Junction' | 'View' | 'Tools' | 'Review' | 'Help';
  keys?: string;
  /** shown greyed out / skipped when false */
  enabled?: (E: Editor) => boolean;
  run: (E: Editor) => void;
}

const sel1 = () => selection.value.length === 1 ? selection.value[0] : null;
const regionSel = () => selection.value.filter((s) => s.kind === 'region').map((s) => s.id);
const hasRoads = (E: Editor) => E.selectedSections().length > 0;
const editable = () => !readOnly.value;

/**
 * Apply a cross-section change to the selection: road-level for selected roads, section-level for sections. Each
 * object is changed from its own value (] widens each and keeps their differences). Changes to 2+ roads preview first.
 */
export function editParts(E: Editor, label: string, f: (p: Part[], s: SectionObj) => Part[], sel = selection.value) {
  bulk.change(E, label, () => {
    for (const s of sel) {
      if (s.kind === 'road') {
        const secs = E.doc.sectionsOf(s.id);
        if (!secs.length) continue;
        // road level: the longest section's cross-section, changed, for the whole road
        const lead = secs.reduce((a, b) => ((E.C.geo(a.id)?.len ?? 0) >= (E.C.geo(b.id)?.len ?? 0) ? a : b));
        E.doc.set(s.id, 'parts', f(lead.parts, lead));
      } else if (s.kind === 'section') {
        const o = E.doc.get<'section'>(s.id);
        if (o) E.doc.set(s.id, 'parts', f(o.parts, o));
      }
    }
  });
}

function eachSection(E: Editor, label: string, f: (s: SectionObj) => void) {
  const ids = E.selectedSections().map((s) => s.id);
  if (!ids.length) return;
  // the sections as they are when the change runs (a preview may have changed them first)
  bulk.change(E, label, () => { for (const id of ids) { const s = E.doc.get<'section'>(id); if (s) f(s); } });
}

function junctionsSel(E: Editor): Id[] {
  return selection.value.filter((s) => s.kind === 'junction').map((s) => s.id).filter((id) => E.doc.get(id));
}

// ---------------- levels (PageUp / PageDown, as in Cities: Skylines) ----------------

const r2 = (v: number) => Math.round(v * 100) / 100;
const ELEV_STEPS = [10, 5, 2.5, 1.25, 0.5];
/** Heights are taken as asked (rules flag, never block): a 60 m deep tunnel is built as drawn; only rounded. */
const clampLift = (v: number) => r2(v);


function penStatus(lift: number) {
  if (lift >= ops.FLYOVER_DECK - 0.01) return `Drawing ${lift} m above the ground — clears roads below`;
  if (lift > 0) return `Drawing ${lift} m above the ground`;
  if (lift <= ops.TUNNEL_DEPTH + 0.01) return `Drawing ${-lift} m below ground — a covered tunnel under the roads above`;
  if (lift < 0) return `Drawing ${-lift} m below ground — an open cut (deeper than ${-ops.TUNNEL_DEPTH - 1.5} m is covered)`;
  return 'Drawing at ground level';
}

function levelToast(r: ops.LevelResult) {
  const bits = [r.deck < 0 ? `Tunnel ${-r.deck} m deep` : `Flyover at ${r.deck} m`];
  if (r.ramp) bits.push(`ramps ${r.ramp} m at ${(r.grade * 100).toFixed(1)} %`);
  toast(bits.join(' · ') + (r.lowered ? (r.deck < 0 ? ' — shallower to fit the road\'s length' : ' — lowered to fit the road\'s length') : r.steep ? ' — steep: the road is short' : ''), r.lowered || r.steep ? 'warn' : 'ok');
}

/** Set the selected roads' level: deck height > 0 (flyover), depth < 0 (underpass / tunnel), near 0 = ground. */
export function setDeck(E: Editor, deck: number, merge?: string) {
  const ids = E.selectedSections().map((s) => s.id);
  if (!ids.length) return;
  // several roads (or a preview already open): through the preview bar, one undo step on Apply
  const roads = new Set(E.selectedSections().map((s) => s.road));
  if (roads.size >= 2 || bulk.pending.value) {
    if (Math.abs(deck) < 0.75) bulk.change(E, 'To ground', () => { ops.toGround(E.doc, ids); });
    else { const g = settings.value.grade, d = clampLift(deck); bulk.change(E, deck > 0 ? 'Flyover' : 'Tunnel', () => { ops.elevate(E.doc, ids, d, g); }); }
    return;
  }
  if (Math.abs(deck) < 0.75) { E.edit('To ground', () => ops.toGround(E.doc, ids), merge); toast('Back on the ground', 'ok'); return; }
  const r = E.edit(deck > 0 ? 'Flyover' : 'Tunnel', () => ops.elevate(E.doc, ids, clampLift(deck), settings.value.grade), merge);
  if (r) levelToast(r);
}

/** PageUp / PageDown: the road tool's drawing height, a point or junction's height, or the selection's deck. */
function levelBy(E: Editor, dir: 1 | -1) {
  const step = settings.value.elevStep;
  if (tool.value === 'route') {
    penLift.value = clampLift(penLift.value + dir * step);
    status.value = penLift.value > 0 ? `${penLift.value} m up` : penLift.value < 0 ? `${-penLift.value} m below ground` : 'At ground level';
    E.at.refresh();
    return;
  }
  if (tool.value === 'pen') {
    penLift.value = clampLift(penLift.value + dir * step);
    status.value = penStatus(penLift.value);
    E.road.refresh();
    E.overlayDirty = true;
    return;
  }
  if (readOnly.value) return;
  const a = anchorSel.value;
  if (a && tool.value === 'direct') {
    const o = E.doc.get(a.owner);
    if (o?.kind !== 'section') return;
    const last = o.path.length - 1;
    if (a.k === 0 || a.k === last) { const j = a.k === 0 ? o.a : o.b; E.edit('Height', () => E.doc.set(j, 'lift', clampLift(E.doc.get<'junction'>(j)!.lift + dir * step)), 'lift'); return; }
    const path = o.path.map((p, i) => (i === a.k ? { ...p, lift: clampLift(p.lift + dir * step) } : p));
    const P = ops.anchorsOf(E.doc, { ...o, path });
    const f = ops.levelFlags(P.map((p) => p.lift));
    E.edit('Height', () => E.doc.update(o.id, { path, ...f, bridge: f.bridge === 'none' ? 'none' : o.bridge === 'none' ? 'overpass' : o.bridge }), 'lift');
    return;
  }
  const juncs = junctionsSel(E);
  if (juncs.length) {
    const f = () => { for (const id of juncs) E.doc.set(id, 'lift', clampLift(E.doc.get<'junction'>(id)!.lift + dir * step)); };
    if (juncs.length >= 2 || bulk.pending.value) bulk.change(E, 'Height', f); else E.edit('Height', f, 'lift');
    return;
  }
  const ids = E.selectedSections().map((s) => s.id);
  if (!ids.length) { toast('Select a road (or pick the road tool) to change its height', 'info'); return; }
  setDeck(E, r2(bulk.peek(E, () => ops.deckOf(E.doc, ids)) + dir * step), 'lift');
}

function setRoadMode(E: Editor, m: RoadMode) {
  saveSettings({ roadMode: m });
  if (tool.value === 'route') { E.at.cancel(); status.value = E.at.hint(); E.overlayDirty = true; return; }
  E.cancelPen();
  E.road.cancel();
  if (tool.value !== 'pen') E.setTool('pen');
  status.value = E.road.hint();
  E.overlayDirty = true;
}

const ROAD_MODES: RoadMode[] = ['straight', 'curve', 'complex', 'continuous', 'freeform', 'replace'];

function rotatePlace(E: Editor, deg: number) {
  placeRot.value = (((placeRot.value + deg) % 360) + 360) % 360;
  status.value = `Rotation ${placeRot.value}° (snapping onto a line overrides it)`;
  E.overlayDirty = true;
}
const BRUSH_SIZES = [10, 20, 40, 80, 160, 320];
/** [ ] in the terrain tool: brush size (Shift: strength) */
function brushBy(E: Editor, dir: 1 | -1, strength: boolean) {
  const st = settings.value;
  if (strength) saveSettings({ brushStrength: Math.max(0.05, Math.min(1, Math.round((st.brushStrength + dir * 0.1) * 100) / 100)) });
  else { const i = BRUSH_SIZES.findIndex((s) => s >= st.brushRadius); saveSettings({ brushRadius: BRUSH_SIZES[Math.max(0, Math.min(BRUSH_SIZES.length - 1, (i < 0 ? BRUSH_SIZES.length - 1 : i) + dir))] }); }
  status.value = `Brush ${settings.value.brushRadius} m · strength ${Math.round(settings.value.brushStrength * 100)} %`;
  E.overlayDirty = true;
}
const terrainTool = () => tool.value === 'terrain';

export const COMMANDS: Command[] = [
  // ---- File ----
  { id: 'file.home', label: 'Main menu (cities, your maps)', group: 'File', run: (E) => void E.app.home() },
  { id: 'file.new', label: 'New map (start from the base map)', group: 'File', run: (E) => E.app.newMap() },
  { id: 'file.open', label: 'Open…', group: 'File', keys: 'Ctrl+O', run: () => { dialog.value = 'open'; } },
  { id: 'file.save', label: 'Save', group: 'File', keys: 'Ctrl+S', run: (E) => void E.app.save() },
  { id: 'file.saveas', label: 'Save a copy…', group: 'File', keys: 'Ctrl+Shift+S', run: (E) => void E.app.save(true) },
  { id: 'file.download', label: 'Download map file', group: 'File', run: (E) => E.app.download() },
  { id: 'file.versions', label: 'Versions (saved in your account)…', group: 'File', run: () => { dialog.value = 'versions'; } },
  { id: 'file.export', label: 'Export (GeoJSON, network)…', group: 'File', run: () => { dialog.value = 'export'; } },
  { id: 'file.publish', label: 'Publish…', group: 'File', run: () => { dialog.value = 'publish'; } },
  { id: 'file.fork', label: 'Edit a copy of this map', group: 'File', enabled: () => readOnly.value && !isPhone(), run: (E) => E.app.fork() },
  { id: 'file.settings', label: 'Settings…', group: 'File', run: () => { dialog.value = 'settings'; } },

  // ---- Edit ----
  { id: 'edit.undo', label: 'Undo', group: 'Edit', keys: 'Ctrl+Z', enabled: (E) => E.doc.canUndo, run: (E) => E.doc.undo() },
  { id: 'edit.redo', label: 'Redo', group: 'Edit', keys: 'Ctrl+Shift+Z', enabled: (E) => E.doc.canRedo, run: (E) => E.doc.redo() },
  { id: 'edit.redo2', label: 'Redo', group: 'Edit', keys: 'Ctrl+Y', enabled: (E) => E.doc.canRedo, run: (E) => E.doc.redo() },
  {
    id: 'edit.delete', label: 'Delete', group: 'Edit', keys: 'Delete', enabled: () => selection.value.length > 0 || !!anchorSel.value,
    run: (E) => {
      if (anchorSel.value && (tool.value === 'direct' || E.doc.get(anchorSel.value.owner)?.kind === 'plot') && E.deleteAnchor()) return; // (a plot's corner: in either tool)
      const sel = selection.value;
      bulk.change(E, 'Delete', () => {
        for (const s of sel) {
          if (!E.doc.get(s.id)) continue;
          if (s.kind === 'road') ops.deleteRoad(E.doc, s.id);
          else if (s.kind === 'section') ops.deleteSections(E.doc, [s.id]);
          else if (s.kind === 'junction') ops.deleteJunction(E.doc, s.id);
          else if (s.kind === 'line' || s.kind === 'building' || s.kind === 'earthwork' || s.kind === 'plot' || s.kind === 'region') E.doc.remove(s.id);
        }
      });
      if (!bulk.pending.value) select([]);
    },
  },
  { id: 'edit.delete2', label: 'Delete', group: 'Edit', keys: 'Backspace', enabled: (E) => selection.value.length > 0 || !!anchorSel.value || (tool.value === 'plot' && E.plot.pts.length > 0), run: (E) => { if (tool.value === 'plot' && E.plot.pts.length) { E.plot.back(); E.overlayDirty = true; return; } COMMANDS.find((c) => c.id === 'edit.delete')!.run(E); } },
  { id: 'edit.selectview', label: 'Select everything in view (what box select picks up)', group: 'Edit', keys: 'Ctrl+A', run: (E) => everythingInView(E) },
  { id: 'select.similar', label: 'Select similar (same type and width)', group: 'Edit', keys: 'Shift+S', enabled: () => selection.value.length > 0, run: (E) => selectSimilar(E) },
  { id: 'select.street', label: 'Select the whole street (by name, across junctions)', group: 'Edit', keys: 'Shift+W', enabled: (E) => E.selectedSections().length > 0, run: (E) => wholeStreet(E) },
  { id: 'select.route', label: 'Select along a route (shortest path between two clicks)', group: 'Edit', keys: 'Shift+R', run: (E) => { if (tool.value !== 'select' && tool.value !== 'direct') E.setTool('select'); startRoute(E); } },
  ...(['roads', 'junctions', 'assets', 'plots'] as const).map((k) => ({
    id: `select.box.${k}`, label: `Box select picks up ${k} (on / off)`, group: 'Edit' as const,
    run: () => { boxKinds.value = { ...boxKinds.value, [k]: !boxKinds.value[k] }; toast(`Box select ${boxKinds.value[k] ? 'picks up' : 'skips'} ${k}`, 'info', undefined, 1500); },
  })),
  { id: 'edit.apply', label: 'Apply the previewed change', group: 'Edit', enabled: () => !!bulk.pending.value, run: (E) => bulk.apply(E) },
  { id: 'edit.cancelPreview', label: 'Cancel the previewed change', group: 'Edit', enabled: () => !!bulk.pending.value, run: (E) => bulk.cancel(E) },
  {
    id: 'edit.escape', label: 'Deselect / step out', group: 'Edit', keys: 'Escape',
    run: (E) => {
      if (bulk.pending.value) { bulk.cancel(E); return; }
      if (routePick.on) { cancelRoute(); status.value = ''; E.overlayDirty = true; return; }
      if (E.pen.pts.length || E.linePts.length) { if (tool.value === 'pen' && E.pen.pts.length >= 2) E.finishPen(); else E.cancelPen(); return; }
      if (E.road.active) { E.road.cancel(); status.value = E.road.hint(); return; }
      if (E.at.active) { E.at.cancel(); status.value = E.at.hint(); return; }
      if (buildOpen.value && tool.value === 'select') { buildOpen.value = false; return; }
      if (tool.value === 'terrain' && E.terra.pts.length) { E.terra.cancel(); status.value = E.terra.hint(); E.overlayDirty = true; return; }
      if (tool.value === 'plot' && E.plot.pts.length) { E.plot.cancel(); status.value = E.plot.hint(); E.overlayDirty = true; return; }
      // leaving a build tool closes the catalogue with it: one Esc back to plain editing
      if (tool.value !== 'select') { if (['pen', 'route', 'place', 'area'].includes(tool.value)) buildOpen.value = false; E.setTool('select'); return; }
      const s = sel1();
      if (s?.kind === 'section') { const o = E.doc.get<'section'>(s.id); if (o) { select([{ kind: 'road', id: o.road }]); return; } }
      select([]);
    },
  },
  {
    id: 'edit.enter', label: 'Finish drawing / step into road', group: 'Edit', keys: 'Enter',
    run: (E) => {
      if (bulk.pending.value) { bulk.apply(E); return; }
      if (tool.value === 'pen') { if (E.road.active) { E.road.cancel(); status.value = E.road.hint(); } else E.finishPen(); return; }
      if (tool.value === 'terrain') { E.terra.finish(); return; }
      if (tool.value === 'plot') { E.plot.finish(); E.overlayDirty = true; return; }
      if (tool.value === 'line') { E.finishLine(); return; }
      if (tool.value === 'route' || tool.value === 'area') { E.at.finish(); return; }
      const s = sel1();
      if (s?.kind === 'road') select(E.doc.sectionsOf(s.id).map((x) => ({ kind: 'section' as const, id: x.id })));
    },
  },
  ...([['ArrowLeft', -1, 0], ['ArrowRight', 1, 0], ['ArrowUp', 0, -1], ['ArrowDown', 0, 1]] as const).flatMap(([k, dx, dz]) => [
    { id: `edit.nudge.${k}`, label: `Nudge ${k.replace('Arrow', '').toLowerCase()} 0.1 m`, group: 'Edit' as const, keys: k, enabled: () => selection.value.length > 0 && editable(), run: (E: Editor) => E.edit('Nudge', () => ops.translate(E.doc, selection.value.map((s) => s.id), dx * 0.1, dz * 0.1), 'nudge') },
    { id: `edit.nudge.${k}.big`, label: `Nudge ${k.replace('Arrow', '').toLowerCase()} 1 m`, group: 'Edit' as const, keys: `Shift+${k}`, enabled: () => selection.value.length > 0 && editable(), run: (E: Editor) => E.edit('Nudge', () => ops.translate(E.doc, selection.value.map((s) => s.id), dx, dz), 'nudge') },
  ]),

  // ---- Road ----
  { id: 'road.widen', label: 'Widen by 0.5 m', group: 'Road', keys: ']', enabled: (E) => tool.value === 'place' || terrainTool() || hasRoads(E), run: (E) => { if (tool.value === 'place') { rotatePlace(E, 15); return; } if (terrainTool()) { brushBy(E, 1, false); return; } editParts(E, 'Widen', (p) => xs.setTotalWidth(p, xs.totalWidth(p) + 0.5)); } },
  { id: 'road.narrow', label: 'Narrow by 0.5 m', group: 'Road', keys: '[', enabled: (E) => tool.value === 'place' || terrainTool() || hasRoads(E), run: (E) => { if (tool.value === 'place') { rotatePlace(E, -15); return; } if (terrainTool()) { brushBy(E, -1, false); return; } editParts(E, 'Narrow', (p) => xs.setTotalWidth(p, Math.max(3, xs.totalWidth(p) - 0.5))); } },
  { id: 'road.widen.big', label: 'Widen by 3 m', group: 'Road', keys: 'Shift+]', enabled: (E) => terrainTool() || hasRoads(E), run: (E) => { if (terrainTool()) { brushBy(E, 1, true); return; } editParts(E, 'Widen', (p) => xs.setTotalWidth(p, xs.totalWidth(p) + 3)); } },
  { id: 'road.narrow.big', label: 'Narrow by 3 m', group: 'Road', keys: 'Shift+[', enabled: (E) => terrainTool() || hasRoads(E), run: (E) => { if (terrainTool()) { brushBy(E, -1, true); return; } editParts(E, 'Narrow', (p) => xs.setTotalWidth(p, Math.max(3, xs.totalWidth(p) - 3))); } },
  { id: 'road.lane.add', label: 'Add a lane each way', group: 'Road', keys: 'Alt+]', enabled: hasRoads, run: (E) => editParts(E, 'Add lane', (p) => { const n = xs.laneCount(p); return xs.isOneway(p) ? xs.setLanes(p, n.f + 1, 0) : xs.setLanes(p, n.f + 1, n.b + 1); }) },
  { id: 'road.lane.remove', label: 'Remove a lane each way', group: 'Road', keys: 'Alt+[', enabled: hasRoads, run: (E) => editParts(E, 'Remove lane', (p) => { const n = xs.laneCount(p); return xs.isOneway(p) ? xs.setLanes(p, Math.max(1, n.f - 1), 0) : xs.setLanes(p, Math.max(1, n.f - 1), Math.max(n.f > 1 ? 1 : 0, n.b - 1)); }) },
  { id: 'road.oneway', label: 'Toggle one-way', group: 'Road', enabled: hasRoads, run: (E) => editParts(E, 'One-way', (p) => xs.makeOneway(p, !xs.isOneway(p))) },
  { id: 'road.median', label: 'Toggle median', group: 'Road', enabled: hasRoads, run: (E) => editParts(E, 'Median', (p) => xs.setMedian(p, xs.hasMedian(p) ? 0 : 1.2)) },
  { id: 'road.footpaths', label: 'Footpaths 2 m both sides', group: 'Road', enabled: hasRoads, run: (E) => editParts(E, 'Footpaths', (p) => xs.setFootpath(xs.setFootpath(p, 'L', 2), 'R', 2)) },
  {
    id: 'road.dp', label: 'Use the Development Plan width', group: 'Road', enabled: (E) => E.selectedSections().some((s) => s.reserve),
    run: (E) => editParts(E, 'DP width', (p, s) => (s.reserve ? xs.setTotalWidth(p, s.reserve) : p)),
  },
  { id: 'road.straighten', label: 'Straighten', group: 'Road', enabled: hasRoads, run: (E) => eachSection(E, 'Straighten', (s) => ops.straighten(E.doc, s.id)) },
  { id: 'road.smooth', label: 'Smooth curve', group: 'Road', enabled: hasRoads, run: (E) => eachSection(E, 'Smooth', (s) => ops.smoothSection(E.doc, s.id)) },
  {
    id: 'road.arc', label: 'Make a circular arc…', group: 'Road', enabled: hasRoads,
    run: (E) => { const r = Number(prompt('Arc radius (m)', '60')); if (r > 0) eachSection(E, 'Arc', (s) => ops.arcSection(E.doc, s.id, r)); },
  },
  { id: 'road.reverse', label: 'Reverse direction', group: 'Road', keys: 'Alt+R', enabled: hasRoads, run: (E) => eachSection(E, 'Reverse', (s) => ops.reverseSection(E.doc, s.id)) },
  {
    id: 'road.verify', label: 'Mark as verified (a region: matches the plan)', group: 'Review', keys: 'Y', enabled: (E) => hasRoads(E) || regionSel().length > 0,
    run: (E) => {
      if (regionSel().length) { E.app.setSurvey(regionSel(), 'matches'); E.app.surveyNext(); return; } const secs = E.selectedSections(); const on = !secs.every((s) => s.verified); bulk.change(E, on ? 'Verified' : 'Unverified', () => { for (const s of secs) E.doc.set(s.id, 'verified', on); }); },
  },
  {
    id: 'road.separate', label: 'Make selected sections a separate road', group: 'Road', enabled: (E) => selection.value.some((s) => s.kind === 'section'),
    run: (E) => { const ids = selection.value.filter((s) => s.kind === 'section').map((s) => s.id); const rid = E.edit('Separate road', () => ops.regroup(E.doc, ids)); if (rid) select([{ kind: 'road', id: rid }]); },
  },
  {
    id: 'road.reset', label: 'Reset to the imported road', group: 'Road', enabled: (E) => E.selectedSections().some((s) => E.doc.patch.has(s.id)) || selection.value.some((s) => s.kind === 'road' && E.doc.patch.get(s.id)?.set),
    run: (E) => { const sel = selection.value, secs = E.selectedSections(); bulk.change(E, 'Reset', () => { for (const s of sel) E.doc.reset(s.id); for (const s of secs) if (E.doc.base.has(s.id)) E.doc.reset(s.id); }); },
  },

  // ---- Level ----
  { id: 'level.up', label: 'Raise (road tool height / selection) by the step', group: 'Road', keys: 'PageUp', run: (E) => levelBy(E, 1) },
  { id: 'level.down', label: 'Lower (road tool height / selection) by the step', group: 'Road', keys: 'PageDown', run: (E) => levelBy(E, -1) },
  {
    id: 'level.flyover', label: `Make a flyover (${ops.FLYOVER_DECK} m deck, graded ramps)`, group: 'Road', keys: 'Shift+PageUp',
    run: (E) => { if (tool.value === 'pen') { penLift.value = ops.FLYOVER_DECK; E.road.refresh(); status.value = `Drawing at flyover height (${ops.FLYOVER_DECK} m)`; return; } if (hasRoads(E) && editable()) setDeck(E, ops.FLYOVER_DECK); },
  },
  {
    id: 'level.tunnel', label: `Make an underpass / tunnel (${-ops.TUNNEL_DEPTH} m deep, graded ramps)`, group: 'Road', keys: 'Shift+PageDown',
    run: (E) => { if (tool.value === 'pen') { penLift.value = ops.TUNNEL_DEPTH; E.road.refresh(); status.value = penStatus(penLift.value); return; } if (hasRoads(E) && editable()) setDeck(E, ops.TUNNEL_DEPTH); },
  },
  {
    id: 'level.ground', label: 'Back to ground level', group: 'Road', keys: 'Home',
    run: (E) => { if (tool.value === 'pen') { penLift.value = 0; E.road.refresh(); status.value = 'Drawing at ground level'; return; } if (hasRoads(E) && editable()) setDeck(E, 0); },
  },
  {
    id: 'level.step', label: 'Elevation step (cycle 10 / 5 / 2.5 / 1.25 / 0.5 m)', group: 'Tools', keys: 'Alt+PageUp',
    run: () => { const i = ELEV_STEPS.indexOf(settings.value.elevStep); saveSettings({ elevStep: ELEV_STEPS[(i + 1) % ELEV_STEPS.length] }); toast(`Elevation step ${settings.value.elevStep} m`, 'info', undefined, 1500); },
  },

  // ---- Junction ----
  {
    id: 'junction.signals', label: 'Toggle traffic signals', group: 'Junction', enabled: (E) => junctionsSel(E).length > 0,
    // all on unless they all have them already (mixed → on)
    run: (E) => { const js = junctionsSel(E); const on = !js.every((id) => E.doc.get<'junction'>(id)?.signals); bulk.change(E, on ? 'Signals on' : 'Signals off', () => { for (const id of js) E.doc.set(id, 'signals', on); }); },
  },
  {
    id: 'junction.roundabout', label: 'Make / remove roundabout', group: 'Junction', enabled: (E) => junctionsSel(E).length > 0,
    run: (E) => { const js = junctionsSel(E); const on = !js.every((id) => E.doc.get<'junction'>(id)?.R); bulk.change(E, on ? 'Roundabouts' : 'No roundabouts', () => { for (const id of js) { if (on && !E.doc.get<'junction'>(id)!.R) E.doc.update(id, { R: 14, ringLanes: 1 }); if (!on) E.doc.update(id, { R: undefined, ringLanes: undefined }); } }); },
  },
  {
    id: 'junction.dissolve', label: 'Dissolve junction (join its two sections)', group: 'Junction', enabled: (E) => junctionsSel(E).some((id) => E.doc.sectionsAt(id).length === 2),
    run: (E) => { for (const id of junctionsSel(E)) { const s = E.edit('Join', () => ops.joinAt(E.doc, id)); if (s) select([{ kind: 'section', id: s }]); } },
  },

  // ---- Tools ----
  { id: 'tool.select', label: 'Select tool', group: 'Tools', keys: 'V', run: (E) => E.setTool('select') },
  { id: 'tool.direct', label: 'Edit points tool', group: 'Tools', keys: 'A', run: (E) => E.setTool('direct') },
  { id: 'tool.pen', label: 'Draw road tool', group: 'Tools', keys: 'P', enabled: editable, run: (E) => E.setTool('pen') },
  { id: 'tool.knife', label: 'Split / join tool', group: 'Tools', keys: 'K', enabled: editable, run: (E) => E.setTool('knife') },
  { id: 'tool.multi', label: 'Road tools: junctions, intersect, lock, arrange, slope, loop, connection, parallel, curve', group: 'Tools', keys: 'J', enabled: editable, run: (E) => E.setTool('multi') },
  { id: 'tool.line', label: 'Draw utility / rail line tool', group: 'Tools', keys: 'L', enabled: editable, run: (E) => E.setTool('line') },
  { id: 'tool.measure', label: 'Measure tool', group: 'Tools', keys: 'M', run: (E) => E.setTool('measure') },
  { id: 'tool.hand', label: 'Hand (pan) tool', group: 'Tools', keys: 'H', run: (E) => E.setTool('hand') },
  { id: 'tool.bulldoze', label: 'Bulldozer', group: 'Tools', keys: 'B', enabled: editable, run: (E) => E.setTool('bulldoze') },
  {
    id: 'tool.terrain', label: 'Terrain tool (raise, level, soften, slope, restore, pad, embankment, pond)', group: 'Tools', keys: 'T', enabled: editable,
    run: (E) => { E.setTool('terrain'); E.overlayDirty = true; },
  },
  { id: 'tool.plot', label: 'Plot sandbox: draw a plot, see the DP road and what you can build', group: 'Tools', keys: 'F', enabled: editable, run: (E) => { E.setTool('plot'); E.overlayDirty = true; } },
  { id: 'tool.paint', label: "Paint a road type onto existing roads (drag; Alt takes a road's type)", group: 'Tools', keys: 'U', enabled: editable, run: (E) => { E.setTool('paint'); E.overlayDirty = true; } },
  { id: 'tool.wand', label: 'Fill tool: trace a plot on the DP sheet as a survey region', group: 'Tools', keys: 'W', enabled: editable, run: (E) => E.setTool('wand') },
  ...[7, 8].map((k) => ({
    id: `terrain.op.${k}`, label: `Terrain tool: ${TERRAIN_OPS[k - 1].label}`, group: 'Tools' as const, keys: String(k), enabled: terrainTool,
    run: (E: Editor) => { const t = TERRAIN_OPS[k - 1]; E.terra.cancel(); saveSettings({ terrainOp: t.op }); status.value = t.hint; E.overlayDirty = true; },
  })),
  ...ROAD_MODES.map((m, i) => ({
    id: `road.mode.${m}`, label: `Road tool: ${MODE_LABEL[m]}`, group: 'Tools' as const, keys: String(i + 1),
    enabled: editable, run: (E: Editor) => {
      if (tool.value === 'terrain') { const t = TERRAIN_OPS[i]; if (t) { E.terra.cancel(); saveSettings({ terrainOp: t.op }); status.value = t.hint; E.overlayDirty = true; } return; }
      setRoadMode(E, m);
    },
  })),
  {
    id: 'snap.toggle', label: 'Snapping on / off (hold Ctrl to skip it once)', group: 'Tools', keys: 'S',
    run: (E) => { saveSettings({ snap: !settings.value.snap }); toast(settings.value.snap ? 'Snapping on' : 'Snapping off', 'info', undefined, 1500); E.overlayDirty = true; },
  },

  // ---- View ----
  { id: 'view.toggle3d', label: 'Switch 2D / 3D', group: 'View', keys: 'Tab', run: (E) => E.setMode(modeGoal.value === '2d' ? '3d' : '2d') },
  { id: 'view.xray', label: 'X-ray (see underground)', group: 'View', keys: 'X', run: (E) => { E.setXray(!xray.value); if (xray.value && mode.value === '2d') E.setMode('3d'); } },
  { id: 'view.dp', label: 'Development Plan sheets', group: 'View', keys: 'D', run: (E) => E.app.toggleLayer('dp') },
  { id: 'view.graphics', label: '3D graphics: simple (fast) / high', group: 'View', run: (E) => E.app.setGraphics(settings.value.graphics === 'simple' ? 'high' : 'simple') },
  { id: 'view.perf', label: 'Performance panel (frame time, draw calls, memory)', group: 'View', keys: 'Ctrl+Shift+P', run: (E) => E.app.togglePerf() },
  {
    id: 'view.terrain', label: 'Terrain view (heights, contours, cut & fill; height exaggeration in 3D)', group: 'View', keys: 'Shift+T',
    run: (E) => { terrainView.value = !terrainView.value; E.applyExaggeration(); E.overlayDirty = true; },
  },
  {
    id: 'road.grade', label: 'Grade roads (fixed profile, 96 m stations; the ground is cut / filled to it)', group: 'Road', keys: 'G', enabled: (E) => hasRoads(E) && editable(),
    run: (E) => { const ids = E.selectedSections().map((s) => s.id); E.edit('Grade', () => ops.gradeSections(E.doc, ids, (x, z) => E.hf.sample(x, z) + E.hf.base)); toast(`${ids.length} section${ids.length > 1 ? 's' : ''} graded — stations every ≤ ${ops.GRADE_STEP} m`, 'ok'); },
  },
  {
    id: 'road.ungrade', label: 'Roads follow the terrain again', group: 'Road', keys: 'Shift+G', enabled: (E) => E.selectedSections().some((s) => s.grade) && editable(),
    run: (E) => { const ids = E.selectedSections().map((s) => s.id); E.edit('Follow terrain', () => ops.ungradeSections(E.doc, ids)); toast('Following the terrain', 'ok'); },
  },
  {
    id: 'view.dpregions', label: 'DP regions (land use and reserved sites from the DP sheets)', group: 'View', keys: 'Shift+D',
    run: (E) => { dpRegionsOn.value = !dpRegionsOn.value; if (dpRegionsOn.value) { E.dpr.load(); if (E.dpr.missing) toast('No DP regions for this map yet (tools/dp/regions.py)', 'warn'); } E.dpHover = null; E.overlayDirty = true; },
  },
  { id: 'view.accuracy', label: 'Accuracy view (where widths come from)', group: 'View', keys: 'Shift+A', run: (E) => { accuracyView.value = !accuracyView.value; E.overlayDirty = true; } },
  { id: 'view.fit', label: 'Zoom to the whole map', group: 'View', keys: 'Shift+1', run: (E) => { const b = E.app.region?.bounds; const h = E.world.tile.half; E.zoomTo(b ?? [-h, -h, h, h]); } },
  { id: 'view.sel', label: 'Zoom to selection', group: 'View', keys: 'Shift+2', enabled: () => selection.value.length > 0, run: (E) => E.zoomToSelection() },
  { id: 'view.focus', label: 'Focus the selection', group: 'View', enabled: () => selection.value.length > 0, run: (E) => E.zoomToSelection() },
  { id: 'view.zoomin', label: 'Zoom in', group: 'View', keys: '=', run: (E) => { if (mode.value === '3d') { E.controls.zoomBy(1 / 1.5); return; } E.view.zoomAt(E.view.w / 2, E.view.h / 2, 1.5); E.world.needsRender = true; } },
  { id: 'view.zoomout', label: 'Zoom out', group: 'View', keys: '-', run: (E) => { if (mode.value === '3d') { E.controls.zoomBy(1.5); return; } E.view.zoomAt(E.view.w / 2, E.view.h / 2, 1 / 1.5); E.world.needsRender = true; } },
  { id: 'view.profile', label: 'Height profile panel', group: 'View', keys: 'Shift+P', run: () => { profileOpen.value = !profileOpen.value; } },
  { id: 'view.layers', label: 'Show layers', group: 'View', run: () => { leftTab.value = 'layers'; leftOpen.value = true; } },
  { id: 'view.issues', label: 'Show issues', group: 'View', keys: 'I', run: () => { leftTab.value = 'issues'; leftOpen.value = true; } },
  { id: 'view.palette', label: 'Command palette', group: 'View', keys: 'Ctrl+K', run: () => { paletteOpen.value = true; } },
  { id: 'view.palette2', label: 'Command palette', group: 'View', keys: 'Ctrl+/', run: () => { paletteOpen.value = true; } },

  // ---- Review ----
  { id: 'review.next', label: 'Next road to review (next region in the Survey tab)', group: 'Review', keys: 'N', run: (E) => (fixing ? fixHooks.next?.() : leftTab.value === 'survey' || selection.value.some((s) => s.kind === 'region') ? E.app.surveyNext() : E.app.reviewNext()) },
  { id: 'survey.open', label: 'Survey DP regions (reserved sites first)', group: 'Review', run: (E) => { leftTab.value = 'survey'; leftOpen.value = true; if (!dpRegionsOn.value) { dpRegionsOn.value = true; E.overlayDirty = true; } E.dpr.load(); } },
  ...(['matches', 'differs', 'built', 'unclear', 'unsurveyed'] as const).map((st) => ({
    id: `survey.${st}`, label: `Survey: ${SURVEY_LABEL[st]}`, group: 'Review' as const, enabled: () => editable() && regionSel().length > 0,
    run: (E: Editor) => { E.app.setSurvey(regionSel(), st); },
  })),
  { id: 'review.open', label: 'Open the review queue', group: 'Review', run: () => { leftTab.value = 'review'; leftOpen.value = true; } },

  // ---- Build (asset palette) ----
  { id: 'build.open', label: 'Build palette: roads, transit, rail, water, drainage, utilities, power', group: 'Tools', keys: 'O', enabled: editable, run: (E) => { buildOpen.value = !buildOpen.value; if (buildAsset.value) revealAsset(buildAsset.value); E.overlayDirty = true; } },
  { id: 'build.next', label: 'Build: next item in the tab', group: 'Tools', keys: '.', enabled: editable, run: () => stepTile(1) },
  { id: 'build.prev', label: 'Build: previous item in the tab', group: 'Tools', keys: ',', enabled: editable, run: () => stepTile(-1) },
  { id: 'build.nextTab', label: 'Build: next tab', group: 'Tools', keys: 'Shift+.', enabled: editable, run: () => stepTile(1, true) },
  { id: 'build.prevTab', label: 'Build: previous tab', group: 'Tools', keys: 'Shift+,', enabled: editable, run: () => stepTile(-1, true) },
  { id: 'build.again', label: 'Build the last asset again', group: 'Tools', enabled: () => editable() && !!getAsset(buildAsset.value), run: (E) => E.useAsset(buildAsset.value) },

  // ---- Help ----
  { id: 'help.keys', label: 'Keyboard shortcuts & help', group: 'Help', keys: '?', run: () => { dialog.value = 'help'; } },
  { id: 'help.about', label: 'About & data sources', group: 'Help', run: () => { dialog.value = 'about'; } },
  { id: 'help.tour', label: 'Take the tour', group: 'Help', run: () => tourHere() },
];

/** "Ctrl+Shift+Z" style key name for an event. */
export function keyName(e: KeyboardEvent): string {
  const mods = [];
  if (e.ctrlKey || e.metaKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  let k = e.key;
  if (k === ' ') k = 'Space';
  if (k.length === 1) {
    // letters by code so Shift / Alt don't change them; symbols as typed except shifted brackets / digits
    if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
    else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
    else if (e.code === 'BracketLeft') k = '[';
    else if (e.code === 'BracketRight') k = ']';
    else if (e.code === 'Equal') k = '=';
    else if (e.code === 'Minus') k = '-';
    else if (e.code === 'Slash') k = e.shiftKey ? '?' : '/';
    else if (e.code === 'Comma') k = ',';
    else if (e.code === 'Period') k = '.';
  }
  if (e.shiftKey && k !== '?') mods.push('Shift');
  return [...mods.sort((a, b) => ['Ctrl', 'Alt', 'Shift'].indexOf(a) - ['Ctrl', 'Alt', 'Shift'].indexOf(b)), k].join('+');
}

export function bindShortcuts(E: Editor) {
  window.addEventListener('keydown', (e) => {
    if (viewing.value || isTyping(e) || paletteOpen.value || dialog.value) return;
    const name = keyName(e);
    // the 3D camera flies with W A S D Q E R F
    if (mode.value === '3d' && /^[WASDQERF]$/.test(name)) return;
    // the road tools take their own keys first (modes, = / −, Z, Enter, Esc …)
    if (tool.value === 'multi' && E.mt.key(name)) { e.preventDefault(); return; }
    const cmd = COMMANDS.find((c) => c.keys === name);
    if (!cmd) return;
    e.preventDefault();
    if (cmd.enabled && !cmd.enabled(E)) return;
    cmd.run(E);
  });
}
