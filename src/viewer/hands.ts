// Pointer, wheel and fingers in the viewer. The 3D camera has its own (src/render/controls.ts), on the same canvas;
// these take over while the plan is showing: drag to move, pinch or wheel to zoom, a click that stays put taps.
import { mode, zoomScale } from '../editor/state';
import type { App } from '../app/app';

export function planHands(app: App, tap: (x: number, y: number) => void): () => void {
  const stop = new AbortController(), opt = { capture: true, signal: stop.signal };
  const el = app.engine.canvas, { E, controls } = app, on = new Map<number, { x: number; y: number }>();
  let from = { x: 0, y: 0 }, still = false, last = { x: 0, y: 0, d: 0 };
  const plan = () => mode.value === '2d';
  const at = () => { const P = [...on.values()], n = P.length; return { x: P.reduce((a, p) => a + p.x, 0) / n, y: P.reduce((a, p) => a + p.y, 0) / n, d: n > 1 ? Math.max(20, Math.hypot(P[1].x - P[0].x, P[1].y - P[0].y)) : 0 }; };
  const drawn = () => { zoomScale.value = E.view.scale; app.world.needsRender = true; E.overlayDirty = true; };
  el.addEventListener('pointerdown', (e) => {
    if (!plan() || controls.flying) return;
    e.stopImmediatePropagation();
    el.setPointerCapture(e.pointerId);
    on.set(e.pointerId, { x: e.clientX, y: e.clientY });
    still = on.size === 1 && e.button === 0;
    from = { x: e.clientX, y: e.clientY };
    last = at();
  }, opt);
  el.addEventListener('pointermove', (e) => {
    const p = on.get(e.pointerId);
    if (!p) return;
    e.stopImmediatePropagation();
    p.x = e.clientX; p.y = e.clientY;
    if (still && Math.hypot(p.x - from.x, p.y - from.y) < 5) return;
    still = false;
    if (!plan()) return;
    const now = at(), r = el.getBoundingClientRect();
    E.view.pan(now.x - last.x, now.y - last.y);
    if (now.d && last.d) E.view.zoomAt(now.x - r.left, now.y - r.top, now.d / last.d);
    last = now;
    drawn();
  }, opt);
  const end = (e: PointerEvent) => {
    if (!on.delete(e.pointerId)) return;
    e.stopImmediatePropagation();
    if (on.size) { last = at(); return; }
    if (still && plan() && e.type === 'pointerup') tap(e.clientX, e.clientY);
    still = false;
  };
  el.addEventListener('pointerup', end, opt);
  el.addEventListener('pointercancel', end, opt);
  // (the editor's wheel knows both views, and a trackpad's two fingers from a mouse)
  el.addEventListener('wheel', (e) => { e.stopImmediatePropagation(); E.wheel(e); }, { ...opt, passive: false });
  return () => stop.abort();
}
