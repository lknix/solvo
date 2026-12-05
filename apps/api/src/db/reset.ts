// Dev/e2e only: wipe app data and re-seed. Refuses to run against anything but a local database.
import { sql } from 'drizzle-orm';
import { connect } from './client.ts';
import { seed } from './seed.ts';

const url = process.env.DATABASE_URL!;
if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error('reset only runs against a local database');
const { db, close } = connect(url);
await db.execute(sql`truncate events, invoice_lines, invoices, schedules, clients, payment_accounts,
  invoice_counters, business_profile, api_tokens restart identity cascade`);
// No signature image: the e2e suite takes the README screenshots from this data, and a real signature
// (`pnpm seed` picks one up from .dev-assets/) must never end up in them.
await seed(db, { signaturePng: null });
await db.execute(sql`update business_profile set accountant_email = 'racunovodja@example.si'`);
await close();
console.log('dev database reset');
