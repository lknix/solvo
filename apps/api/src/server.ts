import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { migrateDb } from './db/migrate.ts';
import { buildDeps } from './deps.ts';
import { loadEnv } from './env.ts';
import { withWeb } from './web.ts';

const env = loadEnv();
// Deployed: apply pending migrations before taking traffic (single instance, so no race).
if (process.env.MIGRATE_ON_START === 'true') {
  await migrateDb(env.databaseUrl);
  console.log('migrations applied');
}
const api = createApp(buildDeps(env));
// Deployed: also serve the built web app from the same origin (WEB_DIST=apps/web/dist).
const app = process.env.WEB_DIST ? withWeb(api, process.env.WEB_DIST) : api;
const server = serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`invoices API on http://localhost:${info.port}/api (docs: /api/docs, mode: ${env.googleMode})`);
});
// In the container Node is PID 1, which gets no default signal handling: stop on SIGTERM (Cloud Run,
// `docker stop`) once in-flight requests finish, instead of being killed after the grace period.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
