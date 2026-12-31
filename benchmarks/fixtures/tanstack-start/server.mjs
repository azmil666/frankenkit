import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const portArgIdx = process.argv.indexOf('--port');
const port =
  portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : Number(process.env['PORT'] ?? 3000);
const root = import.meta.dirname;
const clientDir = path.join(root, 'dist/client');

const MIME = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

const mod = await import(pathToFileURL(path.join(root, 'dist/server/server.js')).href);
const handler = mod.default;

const server = http.createServer((req, res) => {
  void (async () => {
    try {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${String(port)}`);
      if (url.pathname.startsWith('/assets/')) {
        const filePath = path.join(clientDir, url.pathname.slice(1));
        const buf = await readFile(filePath);
        const ext = path.extname(filePath);
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
        res.end(buf);
        return;
      }

      const headers = new Headers();
      for (const [key, val] of Object.entries(req.headers)) {
        if (Array.isArray(val)) {
          for (const v of val) headers.append(key, v);
        } else if (val !== undefined) {
          headers.set(key, val);
        }
      }

      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      let body = undefined;
      if (hasBody) {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        body = Buffer.concat(chunks);
      }

      const webRes = await handler.fetch(
        new Request(url.href, {
          method: req.method ?? 'GET',
          headers,
          ...(body !== undefined ? { body } : {}),
        }),
      );
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const resBuf = Buffer.from(await webRes.arrayBuffer());
      res.end(resBuf);
    } catch (err) {
      res.statusCode = 500;
      res.end(err instanceof Error ? err.message : String(err));
    }
  })();
});

server.listen(port, '127.0.0.1', () => {
  console.log(`tanstack-start prod server listening -> http://127.0.0.1:${String(port)}/`);
});
