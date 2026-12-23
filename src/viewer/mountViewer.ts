// The viewer's few buttons over the map: put up by its page (./main.ts), or by Done in the editor (src/suite/swap.ts).
import { render, h } from 'preact';
import type { App } from '../app/app';
import { Toasts } from '../ui/Toasts';
import { Viewer } from './Viewer';

export function mountViewer(app: App, city?: string): () => void {
  const at = document.getElementById('stage-ui')!;
  void app;
  render(h('div', {}, h(Viewer, { city }), h(Toasts, {})), at);
  return () => render(null, at);
}
