import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const isDev = process.argv.includes('--dev');
const portArgIdx = process.argv.indexOf('--port');
const port =
  portArgIdx !== -1 ? Number(process.argv[portArgIdx + 1]) : Number(process.env['PORT'] ?? 3000);
const root = import.meta.dirname;

const MIME = {
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
};

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function resolveRouteProps(req, pathname) {
  if (pathname.startsWith('/users/')) {
    const id = pathname.slice('/users/'.length) || 'unknown';
    return {
      status: 200,
      props: { pathname, user: { id, name: `User ${id}`, role: 'engineer' } },
    };
  }
  if (pathname === '/contact' && req.method === 'POST') {
    const raw = await readBody(req);
    const params = new URLSearchParams(raw);
    const name = (params.get('name') ?? '').trim();
    const message = (params.get('message') ?? '').trim();
    if (!name || !message) {
      return {
        status: 422,
        props: {
          pathname,
          contactResult: { ok: false, error: 'Name and message are required.' },
        },
      };
    }
    return {
      status: 200,
      props: {
        pathname,
        contactResult: { ok: true, submittedName: name },
      },
    };
  }
  if (pathname === '/' || pathname === '/contact') {
    return { status: 200, props: { pathname } };
  }
  return { status: 404, props: { pathname } };
}

if (isDev) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom',
  });
  const server = http.createServer((req, res) => {
    vite.middlewares(req, res, () => {
      void (async () => {
        try {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const { status, props } = await resolveRouteProps(req, url.pathname);
          let template = await readFile(path.join(root, 'index.html'), 'utf8');
          template = await vite.transformIndexHtml(url.pathname, template);
          const { render } = await vite.ssrLoadModule('/src/entry-server.tsx');
          const appHtml = await render(props);
          const dataScript = `<script>window.__INITIAL_DATA__=${JSON.stringify(props)};</script>`;
          const html = template
            .replace('<!--app-head-->', '')
            .replace('<!--app-html-->', appHtml)
            .replace('<!--app-data-->', dataScript);
          res.statusCode = status;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(html);
        } catch (err) {
          vite.ssrFixStacktrace(err);
          res.statusCode = 500;
          res.end(err instanceof Error ? err.message : String(err));
        }
      })();
    });
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`vite-minimal dev server listening -> http://127.0.0.1:${String(port)}/`);
  });
} else {
  const clientDir = path.join(root, 'dist/client');
  const template = await readFile(path.join(clientDir, 'index.html'), 'utf8');
  const { render } = await import(
    pathToFileURL(path.join(root, 'dist/server/entry-server.js')).href
  );

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (url.pathname.startsWith('/assets/')) {
          const filePath = path.join(clientDir, url.pathname.slice(1));
          const buf = await readFile(filePath);
          const ext = path.extname(filePath);
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
          res.end(buf);
          return;
        }
        const { status, props } = await resolveRouteProps(req, url.pathname);
        const appHtml = await render(props);
        const dataScript = `<script>window.__INITIAL_DATA__=${JSON.stringify(props)};</script>`;
        const html = template
          .replace('<!--app-head-->', '')
          .replace('<!--app-html-->', appHtml)
          .replace('<!--app-data-->', dataScript);
        res.statusCode = status;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(html);
      } catch (err) {
        res.statusCode = 500;
        res.end(err instanceof Error ? err.message : String(err));
      }
    })();
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`vite-minimal prod server listening -> http://127.0.0.1:${String(port)}/`);
  });
}
