// The measurements box (SketchUp's VCB), shared by the view's handles: while a drag is in hand, or just after one,
// typed digits go to the box instead of the shortcuts, and Enter makes the drag exact. Mid-drag the drag ends at the
// value; after it, the value amends the drag from where it began. The last drag stays amendable until another
// building is picked, the next click, or a key that isn't for the box (docs/plans/design-drawing-tools.md step 1).
import { useEffect, useRef, useState } from 'preact/hooks';
import { parseTyped, type Typed } from './typed';

export function useVcb<K extends string, D>(o: { dragging: K | null; pid: string | null; toast: (s: string) => void }) {
  const [text, setS] = useState('');
  // (kept in a ref as well: keys typed faster than a render each build on the last)
  const tr = useRef('');
  const set = (x: string) => { tr.current = x; setS(x); };
  const [lastK, setLastK] = useState<K | null>(null);
  /** the last drag, which a typed number can still amend (from where it began) */
  const last = useRef<D | null>(null);
  /** what Enter does with a good number: the component sets it each render */
  const enter = useRef<(t: Typed) => void>(() => {});
  const forget = () => { last.current = null; setLastK(null); set(''); };
  const arm = (k: K, d: D) => { last.current = d; setLastK(k); };
  useEffect(forget, [o.pid]);
  useEffect(() => {
    if (!lastK || o.dragging) return;
    const down = () => forget();
    addEventListener('pointerdown', down, true);
    return () => removeEventListener('pointerdown', down, true);
  }, [lastK, o.dragging]);
  const keys = useRef<(ev: KeyboardEvent) => void>(() => {});
  keys.current = (ev: KeyboardEvent) => {
    const t = ev.target as HTMLElement | null;
    if (!(o.dragging ?? lastK)) return;
    const other = () => { if (!o.dragging) forget(); };
    if (ev.ctrlKey || ev.metaKey || ev.altKey || (t && t.closest?.('input, textarea, select, [contenteditable="true"], [role="combobox"]'))) { if (!['Control', 'Meta', 'Alt', 'Shift'].includes(ev.key)) other(); return; }
    const eat = () => { ev.preventDefault(); ev.stopImmediatePropagation(); };
    const s = tr.current;
    if (/^[0-9.]$/.test(ev.key) || (ev.key === '-' && !s) || (s && /^[mf°]$/i.test(ev.key))) { eat(); set(s + ev.key); return; }
    if (ev.key === 'Shift') return;
    if (!s) { other(); return; }
    if (ev.key === 'Backspace') { eat(); set(s.slice(0, -1)); return; }
    if (ev.key === 'Escape') { eat(); set(''); return; }
    if (ev.key !== 'Enter') return;
    eat();
    const val = parseTyped(s); set('');
    if (!val) { o.toast(`“${s}” isn’t a number`); return; }
    enter.current(val);
  };
  useEffect(() => {
    if (!o.dragging && !lastK) return;
    const k = (ev: KeyboardEvent) => keys.current(ev);
    addEventListener('keydown', k, true);
    return () => removeEventListener('keydown', k, true);
  }, [o.dragging, lastK]);
  return { text, lastK, last, arm, forget, enter, clear: () => set('') };
}
