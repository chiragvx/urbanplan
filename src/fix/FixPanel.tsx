// Fix mode's panel, top left of the editor: the place being put right and what's still wrong there, the list of
// places, and the history of fixes with undo (src/fix/fix.ts).
import { h, render } from 'preact';
import { useState } from 'preact/hooks';
import type { App } from '../app/app';
import { SAY, type Kind } from '../doc/roadfaults';
import { docVersion, mode, selection } from '../editor/state';
import { COMMANDS } from '../editor/commands';
import { Icon, Seg } from '../ui/components';
import { ui } from '../ui/ctx';
import * as F from './fix';
import './fix.css';

const num = (n: number) => n.toLocaleString('en-IN');
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
const when = (t: string) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const CITIES = [{ value: 'mumbai', label: 'Mumbai' }, { value: 'pune', label: 'Pune' }];

function FixPanel() {
  void docVersion.value;
  const [tab, setTab] = useState<'place' | 'list' | 'done'>('place');
  const [small, setSmall] = useState(false);
  const p = F.at.value, L = F.list.value, C = F.counts.value, n = F.edits().length, roads = F.count(), left = F.live.value, away = F.away();
  const city = ui.app.region?.id ?? '';
  const other = (c: string) => { if (c !== city && (!n || confirm('Your unsaved edits here are kept for when you come back. Go to the other city?'))) location.href = `/app/?region=${c}&fix=1`; };
  return (
    <section class="card fix" aria-label="Fix mode" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header class="card-head">
        <b>Fix mode</b>
        <Seg small value={city} options={CITIES} onChange={other} />
        <span class="spacer" />
        <button class="icon-btn" aria-label={small ? 'Show the panel' : 'Fold the panel'} aria-expanded={!small} onClick={() => setSmall(!small)}>{small ? <Icon.arrowDown size={14} /> : <Icon.arrowUp size={14} />}</button>
      </header>
      {!small && <>
        <div class="fix-tabs"><Seg small value={tab} options={[{ value: 'place', label: 'This place' }, { value: 'list', label: `To fix ${num(L.length)}` }, { value: 'done', label: `Fixed ${num(F.fixedHere.value.length)}` }]} onChange={setTab} /></div>
        {F.failed.value && <p class="fix-note bad">Fix mode can’t reach the city’s files: {F.failed.value}. Is the dev server running? <button class="link" onClick={() => void F.refresh()}>Try again</button></p>}
        {tab === 'place' && <Here p={p} left={left} />}
        {tab === 'list' && <>
          <div class="fix-pick">
            <select class="select" aria-label="Kind of fault" value={F.kind.value} onChange={(e) => { F.kind.value = e.currentTarget.value as Kind | ''; }}>
              <option value="">All faults ({num(C[''] ?? 0)})</option>
              {(Object.keys(SAY) as Kind[]).filter((k) => C[k]).sort((a, b) => C[b]! - C[a]!).map((k) => <option key={k} value={k}>{SAY[k][0]} ({num(C[k]!)})</option>)}
            </select>
            <Seg small value={F.order.value} options={[{ value: 'worst', label: 'Worst' }, { value: 'near', label: 'Nearest' }]} onChange={F.setOrder} />
          </div>
          <div class="list fix-list">
            {L.slice(0, 200).map((q) => (
              <button key={q.rank} class={`list-item ${q === p ? 'on' : ''}`} onClick={() => { setTab('place'); void F.go(q); }}>
                <span><b>{q.name || 'Unnamed road'}</b><span class="muted small">{cap((F.kind.value && q.why?.[F.kind.value]) || q.note)}{q.n > 1 ? `, and ${q.n - 1} more` : ''}</span></span>
              </button>
            ))}
            {L.length > 200 && <p class="muted small fix-note">The first 200 of {num(L.length)}.</p>}
            {!L.length && <p class="muted fix-note">{F.made.value ? 'Nothing left to fix here.' : `No fault list yet. Run “npm run roads:faults -- ${city}” once.`}</p>}
          </div>
        </>}
        {tab === 'done' && <Done />}
      </>}
      {(n > 0 || away) && <p class="fix-left"><span class="muted small">{away ? 'Unsaved edits elsewhere' : 'Not in the main map yet'}</span>{away && away.x !== undefined && <button class="link" onClick={F.goAway}>Go there</button>}<button class="link" onClick={F.discard}>Discard</button></p>}
      <footer class="fix-foot">
        <button class="primary" disabled={!n || F.busy.value} title="Put these edits into the main map (Ctrl+S)" onClick={() => void F.save()}>{F.busy.value ? 'Saving…' : n ? `Save to main map${roads > 1 ? ` (${num(roads)} stretches)` : ''}` : 'No edits to save'}</button>
        <button aria-label="Previous place" title="Previous place" onClick={() => F.step(-1)}><Icon.back size={14} /></button>
        <button title="Next place (N)" onClick={() => F.step(1)}>Next</button>
      </footer>
    </section>
  );
}

function Here({ p, left }: { p: F.Place | null; left: ReturnType<typeof F.live.peek> }) {
  if (!p) return <p class="muted fix-note">Press Next to go to the worst place.</p>;
  const roads = selection.value.some((s) => s.kind === 'section' || s.kind === 'road');
  const run = (id: string) => COMMANDS.find((c) => c.id === id)?.run(ui.E);
  return (
    <div class="fix-here">
      <h3>{p.name || 'Unnamed road'}</h3>
      <p class="muted small" role="status">{left === null ? 'Loading this place…' : left.length ? `${left.length} ${left.length === 1 ? 'fault' : 'faults'} here now${F.first.value !== left.length ? `, ${F.first.value} when you opened it` : ''}` : 'No faults left here'}</p>
      {!!left?.length && <ul>{left.slice(0, 8).map((f) => <li key={`${f.kind}${f.x}${f.z}`}><button onClick={() => ui.app.flyTo(f.x, f.z, 55)} title="Go closer">{cap(f.note)}</button></li>)}{left.length > 8 && <li class="muted small">and {left.length - 8} smaller ones</li>}</ul>}
      <div class="btns">
        <button disabled={!roads} title={roads ? 'Straight between its two junctions' : 'Pick a road first'} onClick={() => run('road.straighten')}>Straighten</button>
        <button disabled={!roads} title={roads ? 'Fewer, rounder bends' : 'Pick a road first'} onClick={() => run('road.smooth')}>Smooth</button>
      </div>
      <Under />
      {!!p.rank && <button class="link fix-fine" onClick={() => void F.markFine()}>Looks fine, don’t show it again</button>}
    </div>
  );
}

/** What's under see-through roads in the 2D view: OpenStreetMap's drawing (fine to follow), or the satellite picture
 *  (to compare by eye: its terms don't allow tracing). The editor's own picture layers. */
function Under() {
  void docVersion.value; // (each part re-renders by what it reads)
  type U = 'none' | 'osm' | 'satellite';
  const get = (id: U) => ui.doc.get<'layer'>(id), on = mode.value === '2d' ? (['osm', 'satellite'] as const).find((id) => get(id)?.visible) ?? 'none' : 'none';
  const set = (u: U) => {
    if (mode.value !== '2d') ui.E.setMode('2d');
    ui.E.edit('Picture under the roads', () => {
      for (const id of ['osm', 'satellite'] as const) if (get(id) && get(id)!.visible !== (id === u)) ui.doc.set(id, 'visible', id === u);
      if (u !== 'none' && get(u)) ui.doc.update(u, { mode: 'ground', roads: 'ghost', opacity: 1 });
    });
  };
  return <div class="fix-under"><span class="muted small">Compare with</span><Seg small value={on} options={[{ value: 'none', label: 'Nothing' }, { value: 'osm', label: 'OpenStreetMap', title: 'You may follow its lines' }, { value: 'satellite', label: 'Satellite', title: 'To check by eye, not to trace' }]} onChange={set} /></div>;
}

function Done() {
  const D = [...F.fixedHere.value].reverse(), fine = [...F.fine.value].reverse();
  return (
    <div class="list fix-list">
      {D.map((f) => (
        <div key={f.id} class="fix-row">
          <button class="grow" onClick={() => F.show(f.place)}><b>{f.place.name || 'Unnamed road'}</b><span class="muted small">{when(f.at)}</span></button>
          <button disabled={F.busy.value} title="Put it back as it was before this fix" onClick={() => void F.undoFix(f)}>Undo</button>
        </div>
      ))}
      {!D.length && <p class="muted fix-note">Fixes you save are listed here, and each can be undone.</p>}
      {!!fine.length && <h4>Looks fine</h4>}
      {fine.map((f) => (
        <div key={`${f.x},${f.z}`} class="fix-row">
          <button class="grow" onClick={() => F.show(f)}><b>{f.name || 'Unnamed road'}</b><span class="muted small">{when(f.at)}</span></button>
          <button title="List it again" onClick={() => void F.notFine(f)}>List again</button>
        </div>
      ))}
    </div>
  );
}

export async function mountFix(app: App) {
  if (!app.region) return;
  const el = document.createElement('div');
  el.id = 'fix';
  document.getElementById('stage')!.append(el);
  document.body.classList.add('fixing');
  F.bind(app);
  render(h(FixPanel, {}), el);
  await F.start();
}
