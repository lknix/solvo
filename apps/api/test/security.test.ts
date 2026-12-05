import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { closeDb, db } from './helpers.ts';

afterAll(closeDb);

// Supabase serves the public schema over its REST API with the publishable key that ships in the
// web bundle. The app talks to Postgres directly as the owner, so nothing else may read these tables.
describe('database exposure', () => {
  it('has row-level security on every public table', async () => {
    const rows = await db.execute<{ relname: string }>(sql`
      select relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity
      order by relname`);
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it('grants the REST API roles nothing on public tables', async () => {
    const rows = await db.execute<{ grantee: string; table_name: string; privilege_type: string }>(sql`
      select grantee, table_name, privilege_type from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated')
      order by table_name, grantee, privilege_type`);
    expect(rows.map((r) => `${r.grantee} ${r.privilege_type} ${r.table_name}`)).toEqual([]);
  });
});
