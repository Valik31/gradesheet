import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };

/** Мінімальний статичний сервер для тестів. */
export function startServer(port = 0) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const path = decodeURIComponent(req.url.split('?')[0]);
      try {
        const p = join(root, path === '/' ? 'index.html' : path);
        if (!p.startsWith(root)) throw new Error();
        res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
        res.end(await readFile(p));
      } catch { res.writeHead(404); res.end(); }
    }).listen(port, () => resolve({ server, base: `http://localhost:${server.address().port}` }));
  });
}
