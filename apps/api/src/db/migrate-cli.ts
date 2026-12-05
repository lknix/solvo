// `pnpm db:migrate`: applies pending migrations to DATABASE_URL.
import { migrateDb } from './migrate.ts';

await migrateDb(process.env.DATABASE_URL!);
console.log('migrations applied');
