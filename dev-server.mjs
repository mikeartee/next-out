// Zero-dependency local server: serves ./web and proxies /api/* to AT.
//   AT_API_KEY=xxxx node dev-server.mjs      real data
//   AT_MOCK=1 node dev-server.mjs             invented demo data, no key needed
// Then open http://localhost:5173 (geolocation works on localhost).
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { forward } from './proxy/core.mjs';
import { mock } from './proxy/mock.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), 'web');
const PORT = Number(process.env.PORT || 5173);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.css': 'text/css' };

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4);
      if (process.env.AT_MOCK) {
        const body = mock(path, url.search);
        res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(body || { error: 'Not in mock' }));
      }
      const r = await forward(path, url.search, process.env.AT_API_KEY);
      res.writeHead(r.status, r.headers);
      return res.end(r.body);
    }
    const file = normalize(join(ROOT, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === 'ENOENT' ? 404 : 500);
    res.end(e.code === 'ENOENT' ? 'Not found' : 'Server error');
  }
}).listen(PORT, () => console.log(`Next Out on http://localhost:${PORT}  (${process.env.AT_MOCK ? 'mock data' : 'live AT API'})`));
