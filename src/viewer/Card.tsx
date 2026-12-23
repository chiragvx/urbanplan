// The card for what was tapped: what it is, what's known about it, and the one next step that fits it. It's the only
// place the viewer offers the other products (docs/plans/suite.md).
import { useEffect, useRef } from 'preact/hooks';
import { docVersion } from '../editor/state';
import { isPhone } from '../device';
import { editorLink } from '../suite/links';
import { toEditor } from '../suite/swap';
import { Icon } from '../ui/components';
import { ui } from '../ui/ctx';
import { factsOf, type Place } from './place';

export function Card(p: { at: Place; close: () => void; go: (station: string) => void }) {
  void docVersion.value;
  const el = useRef<HTMLElement>(null);
  useEffect(() => { if (p.at.kind === 'ground') ui.E.dpr.load(); }, [p.at]);
  const f = factsOf(p.at);
  if (!f) return null;
  const next = isPhone() ? null : f.act === 'road' && p.at.kind === 'road' ? { label: 'Edit this road', hint: 'The tools come in over this map', then: { road: p.at.id } }
    : f.act === 'draw' ? { label: 'Design here', hint: 'Draw the plot’s outline, then plan it in UrbanPlan Pro', then: { tool: 'plot' as const } } : null;
  return (
    <aside ref={el} class="pv-card" aria-label={f.title}>
      <header>
        <div><p>{f.what}</p><h2>{f.title}</h2></div>
        <button class="pv-close" aria-label="Close" onClick={p.close}><Icon.close size={16} /></button>
      </header>
      <dl>{f.facts.map((x) => <div key={x.label + x.value}><dt>{x.color && <i class="pv-line" style={{ background: x.color }} />}{x.label}</dt><dd>{x.to ? <button class="pv-stop" onClick={() => p.go(x.to!)}>{x.value}</button> : x.value}{x.note && <small>{x.note}</small>}</dd></div>)}</dl>
      {f.note && <p class="pv-note">{f.note}</p>}
      {next && <footer><a class="pv-act" href={editorLink(ui.app, next.then)} onClick={(e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); void toEditor(next.then); }}>{next.label}</a><small>{next.hint}</small></footer>}
      {!isPhone() && f.act === 'plot' && <footer><button class="pv-act" onClick={() => void ui.E.openPro(p.at.kind === 'plot' ? p.at.id : '')}>Design in UrbanPlan Pro</button></footer>}
    </aside>
  );
}
