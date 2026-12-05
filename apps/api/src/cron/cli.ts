// Run the scheduler locally: `pnpm cron`. CRON_NOW=2026-10-30T16:00:00Z overrides the clock (dev only).
import { buildDeps } from '../deps.ts';
import { loadEnv } from '../env.ts';
import { runCron } from './run.ts';

const env = loadEnv();
const deps = buildDeps(env);
const fixed = process.env.CRON_NOW;
if (fixed && env.googleMode !== 'dev') throw new Error('CRON_NOW is only allowed with GOOGLE_MODE=dev');
const result = await runCron(fixed ? { ...deps, now: () => new Date(fixed) } : deps);
console.log(JSON.stringify(result, null, 2));
process.exit(0);
