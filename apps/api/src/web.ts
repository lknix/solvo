// Deployed: one origin serves the API under /api and the built web app (apps/web/dist) everywhere else.
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { Hono, type Env as HonoEnv, type Schema } from 'hono';
import { errorBody } from './errors.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', // pdf.js worker; browsers refuse modules sent as octet-stream
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webmanifest': 'application/manifest+json',
};

async function tryRead(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

export function withWeb<E extends HonoEnv, S extends Schema, B extends string>(api: Hono<E, S, B>, distDir: string) {
  const root = normalize(distDir) + sep;
  const app = new Hono();
  app.route('/', api);
  app.get('*', async (c) => {
    const path = c.req.path;
    if (path === '/api' || path.startsWith('/api/')) return c.json(errorBody('not_found', `No route ${path}`), 404);
    const file = normalize(join(root, decodeURIComponent(path)));
    if (file.startsWith(root) && extname(file)) {
      const body = await tryRead(file);
      if (body) {
        const immutable = path.startsWith('/assets/');
        return c.body(new Uint8Array(body), 200, {
          'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
          'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        });
      }
      if (path.startsWith('/assets/')) return c.text('Not found', 404);
    }
    const shell = await tryRead(join(root, 'index.html'));
    if (!shell) return c.text('Web app not built', 500);
    return c.body(new Uint8Array(shell), 200, { 'Content-Type': TYPES['.html']!, 'Cache-Control': 'no-cache' });
  });
  return app;
}
