// Fix mode: walk through the places the fault finder listed (npm run roads:faults), put the roads right with the
// editor's own tools, and save into the city's files. Runs only on this computer (tools/roads/vite-fixes.ts); how it
// was before each save is kept, so it can be undone, and scripts leave what was fixed alone.
import { computed, signal } from '@preact/signals';
import type { App } from '../app/app';
import type { Id, Obj, SectionObj } from '../doc/types';
import { anchorsOf } from '../doc/ops';
import { parse, serialize } from '../doc/format';
import { inspect, type Fault, type Kind } from '../doc/roadfaults';
import { docVersion, fixHooks, select, toast } from '../editor/state';

export interface Place { x: number; z: number; score: number; quiet?: boolean; kinds: Kind[]; /** the worst of each kind */ why?: Partial<Record<Kind, string>>; name: string; cls: string; note: string; n: number; rank: number }
export interface Done { id: string; at: string; undone?: string; place: { x: number; z: number; name: string }; n: number }

const R = 45; // how far round a place it's checked (m)
const HERE = 30; // what counts as this place's own
const NEAR = 22; // (as the finder groups faults into places)
let app: App;
const city = () => app.region!.id;

export const places = signal<Place[]>([]);
export const made = signal<string | null>(null);
export const fixes = signal<Done[]>([]);
export const fine = signal<{ x: number; z: number; name: string; at: string }[]>([]);
export const kind = signal<Kind | ''>('');
export const order = signal<'worst' | 'near'>('worst');
export const at = signal<Place | null>(null);
/** what's wrong at the place now (null: not looked at yet) */
export const live = signal<Fault[] | null>(null);
/** what was wrong when it was opened */
export const first = signal(0);
export const busy = signal(false);
export const failed = signal('');

const close = (a: { x: number; z: number }, b: { x: number; z: number }, d = NEAR) => Math.hypot(a.x - b.x, a.z - b.z) < d;
/** Still to do: not found fine, not fixed since the list was made. */
const open = computed(() => {
  const gone = [...fine.value, ...fixes.value.filter((f) => !f.undone && f.at > (made.value ?? '')).map((f) => f.place)];
  return places.value.filter((p) => !gone.some((g) => close(g, p)));
});
export const counts = computed(() => { const n: Partial<Record<Kind | '', number>> = {}; for (const p of open.value) { if (!p.quiet) n[''] = (n[''] ?? 0) + 1; for (const k of p.kinds) n[k] = (n[k] ?? 0) + 1; } return n; });
const from = signal<{ x: number; z: number }>({ x: 0, z: 0 });
export const list = computed(() => {
  const k = kind.value, L = open.value.filter((p) => (k ? p.kinds.includes(k) : !p.quiet));
  if (order.value === 'worst') return L;
  const o = from.value, d = (p: Place) => Math.hypot(p.x - o.x, p.z - o.z);
  return [...L].sort((a, b) => d(a) - d(b));
});
export const fixedHere = computed(() => fixes.value.filter((f) => !f.undone));
export const setOrder = (o: 'worst' | 'near') => { const [x, z] = app.E.centre; from.value = { x, z }; order.value = o; };

async function call<T>(what: string, body?: unknown): Promise<T> {
  const r = await fetch(`/__fix/${what}?city=${city()}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const v = await r.json().catch(() => ({ error: `${r.status}` }));
  if (!r.ok) throw new Error(v.error ?? String(r.status));
  return v as T;
}

/** The list and the history, from the city's files. */
export async function refresh() {
  try {
    const v = await call<{ made: string | null; places: Omit<Place, 'rank'>[]; fine: typeof fine.value; fixes: Done[] }>('list');
    places.value = v.places.map((p, i) => ({ ...p, rank: i + 1 })); made.value = v.made; fine.value = v.fine; fixes.value = v.fixes; failed.value = '';
  } catch (e) { failed.value = (e as Error).message; }
}

// ---------------- the place being worked on ----------------

let checking = 0, visit = 0;
/** (its pieces of the city are built: the rest of the view may still be coming) */
const ready = (p: Place) => { const S = app.stream; return !!S && app.hf.covers(p.x, p.z) && [[-R, -R], [R, -R], [-R, R], [R, R]].every(([a, b]) => S.ready.has(S.key(...S.pieceOf(p.x + a, p.z + b)))); };

/** What's wrong there as it stands, unsaved edits and all. */
function check() {
  const p = at.value;
  if (!p || !ready(p)) return;
  const F = inspect(app.C, app.doc, [p.x - R, p.z - R, p.x + R, p.z + R], false).faults.sort((a, b) => b.score - a.score);
  const own = F.filter((f) => close(f, p, HERE));
  if (live.value === null) first.value = own.length;
  live.value = own;
  app.E.markers = F.map((f) => ({ x: f.x, z: f.z, sev: f.score > 40 ? ('error' as const) : ('warn' as const) }));
  app.E.overlayDirty = true;
}
/** (after a change: once the hand is still) */
const recheck = () => { clearTimeout(checking); checking = window.setTimeout(() => { if (app.E.drag) recheck(); else check(); }, 350); };

export async function go(p: Place) {
  if (at.value && at.value !== p && !(await leave())) return;
  const n = ++visit;
  at.value = p; live.value = null; app.E.markers = []; app.E.overlayDirty = true;
  select([]);
  app.flyTo(p.x, p.z, kind.value === 'wavy' ? 190 : 95); // (a weave shows from further off)
  // (its piece of the city may still be on its way)
  for (let k = 0; k < 120 && n === visit; k++) { await new Promise((r) => setTimeout(r, 250)); if (n === visit && ready(p)) { check(); return; } }
}
export function step(d: 1 | -1) {
  const L = list.value, p = at.value; if (!L.length) return;
  let i = p ? L.indexOf(p) : -1;
  // (the one before may have just left the list: on from where it was)
  if (p && i < 0) { i = order.value === 'worst' ? L.findIndex((q) => q.rank > p.rank) : 0; if (i < 0) i = L.length; if (d > 0) i--; }
  void go(L[(i + d + L.length) % L.length]);
}
/** Before going somewhere else: edits not saved yet go into the main map first, or you stay. */
async function leave() {
  if (!edits().length) return true;
  if (!confirm('Save your edits into the main map and move on?\n\nCancel to stay here (Discard throws them away).')) return false;
  await save();
  return !edits().length;
}

export async function markFine() {
  const p = at.value; if (!p) return;
  try { await call('fine', { x: p.x, z: p.z, name: p.name }); } catch (e) { toast(`Couldn’t mark it: ${(e as Error).message}`, 'error'); return; }
  fine.value = [...fine.value, { x: p.x, z: p.z, name: p.name, at: new Date().toISOString() }];
  step(1);
}
export async function notFine(p: { x: number; z: number; name: string }) {
  try { await call('fine', { x: p.x, z: p.z, name: p.name, off: true }); fine.value = fine.value.filter((q) => !close(q, p, 1)); } catch (e) { toast((e as Error).message, 'error'); }
}

// ---------------- saving into the city ----------------

const ROADS = ['section', 'junction', 'road'];
const kindOf = (id: Id) => (app.doc.get(id) ?? app.doc.base.get(id))?.kind;
/** Roads and junctions edited and not saved yet. */
export const edits = () => [...app.doc.patch.keys()].filter((id) => ROADS.includes(kindOf(id) ?? ''));
/** Edits in a part of the city that isn't loaded now: where the first is. */
export const away = () => {
  const L = [...app.doc.patch].filter(([id]) => !kindOf(id)), l = L.find(([, e]) => e.loc)?.[1].loc;
  return L.length ? { n: L.length, x: l?.x, z: l?.z } : null;
};
export const goAway = () => { const a = away(); if (a?.x !== undefined && a.z !== undefined) { at.value = null; live.value = null; app.E.markers = []; app.flyTo(a.x, a.z, 120); } };
/** Other things edited: they don't go into the city. */
export const others = () => [...app.doc.patch.keys()].filter((id) => { const k = kindOf(id); return !!k && k !== 'layer' && !ROADS.includes(k); });

const round = (v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, round(x)])) : v);

/** Each edited object as it is now, with whatever its change carries along (roads at a moved junction, a road's own stretches). */
function collect(): { was: Record<Id, Obj | null>; now: Record<Id, Obj | null> } {
  const D = app.doc, ids = new Set(edits());
  for (const id of [...ids]) {
    const k = kindOf(id);
    if (k === 'junction' && D.get(id)) for (const s of D.sectionsAt(id)) ids.add(s.id);
    if (k === 'road') for (const s of D.sectionsOf(id)) ids.add(s.id);
  }
  // (both ends of a road travel with it)
  for (const id of [...ids]) { const s = D.get<'section'>(id); if (s?.kind === 'section') for (const j of [s.a, s.b]) if (D.patch.has(j)) ids.add(j); }
  const was: Record<Id, Obj | null> = {}, now: Record<Id, Obj | null> = {};
  for (const id of ids) {
    const o = D.get(id) ?? null, b = D.base.get(id) ?? null;
    if (!o && !b) continue;
    was[id] = b;
    if (!o) { now[id] = null; continue; }
    const c = { ...o } as Record<string, unknown>;
    delete c.own;
    if (o.kind === 'section') { c.path = anchorsOf(D, o as SectionObj); c.verified = true; }
    now[id] = round(c) as Obj;
  }
  return { was, now };
}

interface Written { pieces: Record<string, Id[]>; objs: Record<Id, Obj | null> }
const absorb = (w: Written) => { app.doc.absorb(app.stream!.replaced(w.objs, w.pieces)); draft(); };

/** How many roads the edits touch: said on the button, so a change to a whole street isn't a surprise. */
export const count = () => edits().filter((id) => kindOf(id) === 'section').length;

export async function save(thenNext = false) {
  if (busy.value) return;
  const { was, now } = collect(), ids = Object.keys(now);
  if (!ids.length) { toast('Nothing to save: no roads or junctions were changed', 'info'); return; }
  // where: the place open, or if the edits are elsewhere, there
  let x = 0, z = 0, n = 0, name = '';
  for (const id of edits()) { const o = now[id] ?? was[id]; if (!o) continue; const q = o.kind === 'junction' ? o : o.kind === 'section' ? o.path[o.path.length >> 1] : null; if (q) { x += q.x; z += q.z; n++; } if (!name && 'name' in o && o.name) name = o.name; }
  const p = at.value, c = { x: Math.round((x / (n || 1)) * 10) / 10, z: Math.round((z / (n || 1)) * 10) / 10, name };
  const place = p && (!n || close(p, c, 150)) ? { x: p.x, z: p.z, name: p.name || name } : c;
  busy.value = true;
  const v = app.doc.version;
  try {
    const w = await call<Written & { id: string }>('save', { was, now, place });
    if (app.doc.version !== v) { toast('Saved, but you changed something meanwhile: reload the page to go on', 'warn', { label: 'Reload', run: () => location.reload() }, 60000); return; }
    absorb(w);
    const left = others().length;
    toast(left ? `Saved into the main map. ${left} other ${left === 1 ? 'edit isn’t a road and stays' : 'edits aren’t roads and stay'} out of it.` : 'Saved into the main map', 'ok');
    await refresh();
    if (thenNext) step(1);
  } catch (e) { toast(`Not saved: ${(e as Error).message}`, 'error', undefined, 12000); } finally { busy.value = false; }
}

/** Drop everything not saved yet. */
export function discard() {
  if (!confirm('Throw away every edit you haven’t saved into the main map? This can’t be undone.')) return;
  select([]); app.doc.load(new Map(), { ...app.doc.meta }); draft(); recheck();
}

export async function undoFix(f: Done) {
  if (busy.value) return;
  if (edits().length || away()) { toast('Save or discard your current edits first', 'warn'); return; }
  busy.value = true;
  try { absorb(await call<Written>('undo', { id: f.id })); toast(`Undone: ${f.place.name || 'unnamed road'} is as it was before`, 'ok'); await refresh(); } catch (e) { toast((e as Error).message, 'error', undefined, 12000); } finally { busy.value = false; }
}

/** Look at a saved fix. */
export const show = (p: { x: number; z: number; name: string }) => void go({ ...p, score: 0, kinds: [], cls: '', note: '', n: 0, rank: 0 });

// ---------------- unsaved work, kept through a reload ----------------

const KEY = () => `urbanplan:fix:${city()}`;
function draft() { try { if (app.doc.patch.size) localStorage.setItem(KEY(), serialize(app.doc)); else localStorage.removeItem(KEY()); } catch { /* storage off */ } }
async function takeDraft() {
  let text: string | null = null; try { text = localStorage.getItem(KEY()); } catch { /* storage off */ }
  if (!text) return;
  try { const f = parse(text); app.doc.load(new Map(Object.entries(f.objects)), { ...app.doc.meta }); if (edits().length || away()) toast('Your unsaved edits are back', 'info'); } catch (e) { console.warn('draft', e); }
}

export function bind(a: App) {
  app = a;
  if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__fix = { at, live, list, places, fixes, fine, go, step, save, undoFix, markFine, notFine, edits, collect, refresh };
  fixHooks.save = () => void save(); fixHooks.next = () => step(1); fixHooks.draft = draft;
  a.doc.on(recheck);
  let v = docVersion.value; docVersion.subscribe((x) => { if (x !== v) { v = x; recheck(); } });
}
export async function start() {
  await takeDraft();
  await refresh();
  // a link to a place opens there; else the worst one
  // (unsaved edits first)
  if (new URLSearchParams(location.search).has('at')) return;
  if (away()) goAway(); else if (list.value.length && !edits().length) void go(list.value[0]);
}
