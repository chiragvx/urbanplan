// The start of the bar every product shares: the mark (home) and the switcher, which keeps your place
// (docs/plans/suite.md). What follows is each product's own, in one order: the work's name and its save state,
// the product's controls, search, share, the account. Styled here alone, as Pro and the map have their own buttons.
import { useEffect, useRef, useState } from 'preact/hooks';
import { SITE_NAME } from '../site/brand';
import { Dither } from '../theme/Dither';
import { PRODUCTS, type Product } from './products';
import './bar.css';

const BASE = import.meta.env.BASE_URL;
/** Where a product opens from here; `go`: how to get there without leaving the page (a new tab still takes the link). */
export interface Way { href: string; go?: () => void }

export function BarStart({ here, ways, leave }: { here: Product; ways: Partial<Record<Product, Way>>; /** how to leave the page (the editor saves the map first) */ leave?: (url: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null), btn = useRef<HTMLButtonElement>(null);
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', out, true);
    return () => removeEventListener('pointerdown', out, true);
  }, [open]);
  const keys = (e: KeyboardEvent) => {
    if (!open) return;
    const l = items(), i = l.indexOf(document.activeElement as HTMLElement);
    const k = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: l.length - 1 }[e.key];
    if (k !== undefined) l[(k + l.length) % l.length]?.focus();
    else if (e.key === 'Escape') { setOpen(false); btn.current?.focus(); }
    else { if (e.key === 'Tab') setOpen(false); return; }
    e.preventDefault(); e.stopPropagation();
  };
  const plain = (e: MouseEvent) => !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
  const follow = (e: MouseEvent, w: Way) => {
    setOpen(false);
    if (!plain(e) || (!w.go && !leave)) return;
    e.preventDefault();
    if (w.go) w.go(); else leave!(w.href);
  };
  const me = PRODUCTS.find((p) => p.id === here)!;
  return (
    <div class="sb-start" ref={box} onKeyDown={keys}>
      <a class="sb-mark" href={BASE} aria-label={`${SITE_NAME} home`} title="Home" onClick={(e) => follow(e, { href: BASE })}><Dither field="mark" cell={2} class="mark" /></a>
      <button ref={btn} type="button" class="sb-name" aria-haspopup="menu" aria-expanded={open} aria-label={`${me.name}: switch product`} onClick={() => setOpen(!open)}>
        <span>{SITE_NAME}</span>{me.tag && <b>{me.tag}</b>}
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8l4 4 4-4" /></svg>
      </button>
      {open && (
        <div class="sb-menu" role="menu" aria-label="Products">
          {PRODUCTS.map((p) => {
            const w = ways[p.id], inner = <><b>{p.name}</b><small>{p.job}</small></>;
            if (p.id === here) return <a key={p.id} role="menuitem" tabIndex={-1} class="on" aria-current="page" href={location.href} onClick={(e) => { if (plain(e)) { e.preventDefault(); setOpen(false); } }}>{inner}</a>;
            return w ? <a key={p.id} role="menuitem" tabIndex={-1} href={w.href} onClick={(e) => follow(e, w)}>{inner}</a> : null;
          })}
          <hr />
          <a role="menuitem" tabIndex={-1} href={`${BASE}dashboard/`} onClick={(e) => follow(e, { href: `${BASE}dashboard/` })}><b>Your projects</b></a>
        </div>
      )}
    </div>
  );
}
