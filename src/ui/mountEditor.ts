// The editor's panels over the map: put up by its page (src/main.ts), or by Edit in the viewer (src/suite/swap.ts).
import { render, h } from 'preact';
import type { App } from '../app/app';
import { bindShortcuts } from '../editor/commands';
import { CursorHint, Dock, MapCorners, Palette, ReadOnlyBanner, Attribution } from './chrome';
import { EditorBar } from './EditorBar';
import { Toasts } from './Toasts';
import { LeftPanel } from './panels';
import { ToolPanel } from './ToolPanel';
import { Studio } from './Studio';
import { Dialogs, Profile } from './dialogs';
import { BuildPalette } from './BuildPalette';
import { Tour } from './tour';
import { LiveLongSection } from './LongSection';

let bound = false;

export function mountEditor(app: App): () => void {
  if (!bound) { bound = true; bindShortcuts(app.E); }
  const $ = (id: string) => document.getElementById(id)!;
  // the info panels (layers, roads, issues, review) on the right; the tool options / inspector bottom left
  const parts: [string, preact.VNode][] = [
    ['bar', h(EditorBar, {})],
    ['right', h(LeftPanel, {})],
    ['left', h(ToolPanel, {})],
    ['dock', h(Dock, {})],
    ['studio', h(Studio, {})],
    ['stage-ui', h('div', {}, h(MapCorners, {}), h(ReadOnlyBanner, {}), h(Attribution, {}), h(BuildPalette, {}), h(LiveLongSection, {}), h(Toasts, {}), h(Profile, {}), h(CursorHint, {}))],
    ['modals', h('div', {}, h(Palette, {}), h(Dialogs, {}), h(Tour, {}))],
  ];
  for (const [id, v] of parts) render(v, $(id));
  return () => { for (const [id] of parts) render(null, $(id)); };
}
