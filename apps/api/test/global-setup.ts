import postgres from 'postgres';
import { migrateDb } from '../src/db/migrate.ts';

/** (Re)create the invoices_test database and apply migrations once per run. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/invoices_test');
  const dbName = url.pathname.slice(1);
  const admin = postgres({ ...parse(url), database: 'postgres', onnotice: () => {} });
  await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  await admin.end();
  await migrateDb(url.toString());
}

function parse(url: URL) {
  return { host: url.hostname, port: Number(url.port), username: url.username, password: url.password };
}
