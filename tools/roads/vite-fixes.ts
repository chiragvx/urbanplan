// The dev server's side of Fix mode (src/fix): the fault list, and saving into the city's files (tools/roads/fixes.ts).
// Only on this computer: the published site has none of this.
//   GET  /fix                    opens Fix mode
//   GET  /__fix/list?city=       places with faults (npm run roads:faults), and what was fixed or found fine
//   POST /__fix/save|undo|fine?city=
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import type { Plugin } from 'vite';
import * as F from './fixes';

const body = (req: IncomingMessage) => new Promise<any>((res, rej) => {
  let s = ''; req.on('data', (c) => { s += c; if (s.length > 20e6) rej(new Error('too large')); });
  req.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); req.on('error', rej);
});
const own = (a?: string) => a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';

export function fixesPlugin(): Plugin {
  return {
    name: 'urbanplan-fixes', apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => { if (!/^\/fix\/?(\?|$)/.test(req.url ?? '')) return next(); const c = new URL(req.url!, 'http://x').searchParams.get('city'); res.statusCode = 302; res.setHeader('location', `/app/?region=${F.isCity(c) ? c : 'mumbai'}&fix=1`); res.end(); });
      server.middlewares.use('/__fix', async (req, res) => {
        const send = (code: number, v: unknown) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(v)); };
        try {
          // (it writes files: only for a page of this server, opened on this computer)
          const o = req.headers.origin;
          if (!own(req.socket.remoteAddress) || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host ?? '') || (o && new URL(o).host !== req.headers.host)) return send(403, { error: 'not from here' });
          const u = new URL(req.url ?? '/', 'http://x'), city = u.searchParams.get('city');
          if (!F.isCity(city)) return send(400, { error: 'no such city' });
          if (u.pathname === '/list' && req.method === 'GET') {
            const f = path.join('data', 'raw', 'faults', `${city}-list.json`), S = F.store(city);
            const L = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { made: null, places: [] };
            return send(200, { ...L, fine: S.fine, fixes: S.fixes.map((x) => ({ id: x.id, at: x.at, undone: x.undone, place: x.place, n: Object.keys(x.after).length })) });
          }
          if (req.method !== 'POST' || !(req.headers['content-type'] ?? '').startsWith('application/json')) return send(405, { error: 'POST only' });
          const b = await body(req);
          if (u.pathname === '/save') { const { fix, written } = F.save(city, b); return send(200, { ...written, id: fix.id }); }
          if (u.pathname === '/undo') return send(200, F.undo(city, String(b.id)));
          if (u.pathname === '/fine') { F.fine(city, b, !!b.off); return send(200, {}); }
          send(404, { error: 'unknown' });
        } catch (e) { send(500, { error: (e as Error).message }); }
      });
    },
  };
}
