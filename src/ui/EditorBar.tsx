// The editor's shared bar (docs/plans/suite.md): the map's menu, name and save state, undo, help, Done, search, share
// and the account. The tools stay in the bar along the bottom (./chrome.tsx).
import { useState } from 'preact/hooks';
import { cloudOn, cloudState } from '../app/cloud';
import { COMMANDS } from '../editor/commands';
import { dialog, docVersion, fixing, paletteOpen, readOnly, selection } from '../editor/state';
import { BarStart } from '../suite/Bar';
import { viewerLink } from '../suite/links';
import { toViewer } from '../suite/swap';
import { AccountButton } from './account';
import { Icon, Menu, prettyKeys } from './components';
import { ui } from './ctx';
import { dark, toggleTheme } from './theme';

const item = (id: string) => { const c = COMMANDS.find((x) => x.id === id)!; return { label: c.label, keys: c.keys, run: () => c.run(ui.E), disabled: c.enabled ? !c.enabled(ui.E) : false }; };

export function EditorBar() {
  void docVersion.value;
  const d = ui.doc, ro = readOnly.value, cs = cloudState.value;
  const [name, setName] = useState<string | null>(null);
  const plot = selection.value.find((s) => s.kind === 'plot');
  const leave = (url: string) => void ui.app.leaveTo(url);
  const [saved, why, bad] = ro ? ['View only', 'Someone else’s map: make a copy to change it', false]
    : cs.s === 'saving' ? ['Saving…', 'Saving to your account', false]
    : cs.s === 'offline' ? ['Offline', 'Saved in this browser, and to your account when back online', true]
    : cs.s === 'error' ? ['Not saved', `Not saved to your account: ${cs.msg ?? ''} (it is saved in this browser)`, true]
    : cs.s === 'saved' ? ['Saved', `Saved to your account${cs.at ? ` ${new Date(cs.at).toLocaleTimeString()}` : ''}`, false]
    : fixing ? ([...d.patch.keys()].some((id) => d.get(id)?.kind !== 'layer') ? ['Not in the main map yet', 'Save to main map puts your edits in the city; until then they’re kept in this browser', true] : ['Main map', 'No edits waiting', false])
    : ['Saved', 'Kept in this browser. Sign in to keep it in your account.', false];
  return (
    <header class="sb">
      <BarStart here="editor" leave={leave} ways={{ viewer: { href: viewerLink(ui.app), go: () => void toViewer() }, pro: { href: `${import.meta.env.BASE_URL}pro/`, go: plot ? () => void ui.E.openPro(plot.id) : undefined } }} />
      <span class="sb-rule" />
      <input class="sb-title" value={name ?? d.meta.name} disabled={ro} aria-label="Map name"
        onInput={(e) => setName(e.currentTarget.value)}
        onBlur={() => { if (name !== null) { ui.app.rename(name.trim() || 'Untitled map'); setName(null); } }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      <Menu class="sb-file" title="Map: new, open, save, export, publish" label={<><Icon.menu size={16} /><span class="sr">Map menu</span></>} items={[
        item('file.home'), 'sep', item('file.new'), item('file.open'), 'sep', item('file.save'), item('file.saveas'), item('file.download'), ...(cloudOn() ? [item('file.versions')] : []), 'sep', item('file.export'), item('file.publish'), 'sep', item('file.settings'), item('help.tour'), item('help.keys'), item('help.about'),
      ]} />
      <span class={`sb-saved ${bad ? 'off' : ''}`} role="status" title={`${why}. ${d.editSummary}.`}><i />{saved}</span>
      <span class="sb-gap" />
      <button class="sb-btn icon" aria-label="Undo" title={`Undo ${d.undoLabel ?? ''} (${prettyKeys('Ctrl+Z')})`} disabled={!d.canUndo || ro} onClick={() => d.undo()}><Icon.undo size={17} /></button>
      <button class="sb-btn icon" aria-label="Redo" title={`Redo ${d.redoLabel ?? ''} (${prettyKeys('Ctrl+Shift+Z')})`} disabled={!d.canRedo || ro} onClick={() => d.redo()}><Icon.redo size={17} /></button>
      <span class="sb-rule" />
      <button class="sb-btn icon" aria-label={dark.value ? 'Light theme' : 'Dark theme'} title={`${dark.value ? 'Light' : 'Dark'} theme`} onClick={toggleTheme}>{dark.value ? <Icon.sun size={17} /> : <Icon.moon size={17} />}</button>
      <button class="sb-btn icon" aria-label="Help" title="Help and keyboard shortcuts (?)" onClick={() => { dialog.value = 'help'; }}><Icon.help size={17} /></button>
      <button class="sb-btn icon" aria-label="Settings" title="Settings" onClick={() => { dialog.value = 'settings'; }}><Icon.gear size={17} /></button>
      <button class="sb-btn main sb-done" title="Put the tools away and look at the map" onClick={() => void toViewer()}><Icon.check size={16} />Done</button>
      <button class="sb-btn find" aria-label="Search and commands" title="Search roads, places, things to build, commands (Ctrl+K)" onClick={() => { paletteOpen.value = true; }}><Icon.search size={16} /><span>Search</span><kbd>Ctrl K</kbd></button>
      {ro
        ? <button class="sb-btn line" onClick={() => ui.app.fork()}>Edit a copy</button>
        : <button class="sb-btn line fold" aria-label="Share" title="Share: publish the map as a link or in the gallery" onClick={() => { dialog.value = 'publish'; }}><Icon.share size={16} /><span>Share</span></button>}
      <AccountButton leave={leave} />
    </header>
  );
}
