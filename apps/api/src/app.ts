import { createHash, timingSafeEqual } from 'node:crypto';
import { swaggerUI } from '@hono/swagger-ui';
import { authenticate, isSchedulerToken } from './auth.ts';
import type { Deps } from './context.ts';
import { onError } from './errors.ts';
import { clientsRouter } from './routes/clients.ts';
import { driveRouter } from './routes/drive.ts';
import { googleCallback, googleRouter } from './routes/google.ts';
import { invoicesRouter } from './routes/invoices.ts';
import { schedulesRouter } from './routes/schedules.ts';
import { settingsRouter } from './routes/settings.ts';
import { router } from './routes/util.ts';

export type { Deps } from './context.ts';

export function createApp(deps: Deps) {
  const app = router().basePath('/api');
  app.onError(onError);
  app.use('*', async (c, next) => {
    c.set('deps', deps);
    return next();
  });

  app.doc31('/openapi.json', {
    openapi: '3.1.0',
    info: {
      title: 'Solvo API',
      version: '1.0.0',
      description:
        'The invoicing API. Authenticate with `Authorization: Bearer <token>` (an `inv_…` API token for agents, or a Supabase session JWT for the web app). Agents can create and edit drafts but can never approve or send.',
    },
  });
  app.openAPIRegistry.registerComponent('securitySchemes', 'bearer', { type: 'http', scheme: 'bearer' });
  app.get('/docs', swaggerUI({ url: '/api/openapi.json' }));

  // Everything below requires authentication (the cron route first checks for the scheduler).
  app.use('*', async (c, next) => {
    const path = c.req.path;
    if (path === '/api/openapi.json' || path === '/api/docs' || path === '/api/google/callback') return next();
    if (
      path === '/api/cron/run' &&
      (sameSecret(c.req.header('X-Cron-Secret'), deps.config.cronSecret) ||
        (await isSchedulerToken(c.req.header('Authorization'), deps.config)))
    ) {
      c.set('actor', { kind: 'cron', name: 'cron' });
      return next();
    }
    return authenticate(c, next);
  });

  app.get('/me', (c) => c.json({ actor: c.var.actor }));
  app.route('/', clientsRouter);
  app.route('/', settingsRouter);
  app.route('/', invoicesRouter);
  app.route('/', schedulesRouter);
  app.route('/', googleRouter);
  app.route('/', driveRouter);
  app.get('/google/callback', googleCallback);

  return app;
}

// Constant-time comparison (hashing first makes the lengths equal).
function sameSecret(given: string | undefined, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(given), digest(expected));
}
