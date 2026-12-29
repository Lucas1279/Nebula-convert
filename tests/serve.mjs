// Minimal static file server for the NebulaConvert v2 site (used by browser tests).
// Serves with correct MIME types so ES modules and the Mediabunny WASM engine load.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('../docs/', import.meta.url).pathname;
const PORT = Number(process.env.PORT || 0); // 0 => OS assigns a free port

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
};

export async function startServer() {
  const server = http.createServer(async (req, res) => {
    try {
      let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      if (urlPath === '/') urlPath = '/index.html';
      const filePath = normalize(join(ROOT, urlPath));
      if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end('forbidden'); return; }
      const info = await stat(filePath).catch(() => null);
      if (!info || !info.isFile()) { res.writeHead(404); res.end('not found'); return; }
      const body = await readFile(filePath);
      const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const addr = server.address();
  return { server, port: addr.port, url: `http://127.0.0.1:${addr.port}/` };
}

// When run directly: `node tests/serve.mjs [port]` → keep a server alive.
if (import.meta.url === `file://${process.argv[1]}`) {
  const { url, port } = await startServer();
  console.log(`NebulaConvert test server on ${url} (port ${port})`);
}
