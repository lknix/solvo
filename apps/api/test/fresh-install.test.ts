import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { businessProfile } from '../src/db/schema.ts';
import { seed } from '../src/db/seed.ts';
import { closeDb, db, makeApp, resetDb, webHeaders } from './helpers.ts';

beforeEach(resetDb);
afterAll(closeDb);

const profileRowMigration = readFileSync(new URL('../drizzle/0007_business_profile_row.sql', import.meta.url), 'utf8');

/** The database as `pnpm db:migrate` leaves it on a new install: no data, one empty business profile. */
async function freshInstall() {
  await db.execute(sql`truncate events, invoice_lines, invoices, schedules, clients, payment_accounts,
    invoice_counters, business_profile, api_tokens, google_connection restart identity cascade`);
  await db.execute(sql.raw(profileRowMigration));
}

describe('a fresh install', () => {
  it('starts with an empty business profile that Settings can show and fill in', async () => {
    await freshInstall();
    const { app } = makeApp();
    const headers = await webHeaders();
    const before = await (await app.request('/api/settings', { headers })).json();
    expect(before).toMatchObject({
      legalName: '',
      addressLines: [],
      accountantEmail: null,
      missingBusinessDetails: [
        'legalName',
        'shortName',
        'addressLines',
        'footerAddress',
        'vatId',
        'registrationNo',
        'email',
        'signatoryName',
      ],
    });

    const res = await app.request('/api/settings', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ legalName: 'Example d.o.o.', addressLines: ['Street 1', '1000 City'] }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ legalName: 'Example d.o.o.', addressLines: ['Street 1', '1000 City'] });
  });

  it('the profile migration leaves an existing profile alone', async () => {
    await db.execute(sql.raw(profileRowMigration));
    const [p] = await db.select().from(businessProfile);
    expect(p!.legalName).toBe('Programiranje in svetovanje, Ana Novak s.p.');
  });

  it('the demo seed fills an empty profile, but never overwrites a real one', async () => {
    await freshInstall();
    await seed(db, { signaturePng: null });
    expect((await db.select().from(businessProfile))[0]!.shortName).toBe('Ana Novak s.p.');

    await db.update(businessProfile).set({ shortName: 'Real Business s.p.' });
    await seed(db, { signaturePng: null });
    expect((await db.select().from(businessProfile))[0]!.shortName).toBe('Real Business s.p.');
  });

  it('the demo seed leaves a profile alone once it is being filled in, even without a legal name', async () => {
    await freshInstall();
    await db.update(businessProfile).set({ email: 'me@example.si', accountantEmail: 'books@example.si' });
    await seed(db, { signaturePng: null });
    expect((await db.select().from(businessProfile))[0]).toMatchObject({ legalName: '', email: 'me@example.si' });
  });

  it('refuses to create a schedule until the business details are filled in (its drafts mail the business email)', async () => {
    await freshInstall();
    const { app } = makeApp();
    await seed(db, { signaturePng: null }); // clients etc. exist, but the profile below is emptied again
    await db.update(businessProfile).set({ email: '', vatId: '' });
    const headers = await webHeaders();
    const [client] = (await (await app.request('/api/clients', { headers })).json()).clients;
    const res = await app.request('/api/schedules', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Monthly', clientId: client.id, currency: 'USD', lines: [{ description: 'Work', amount: '100' }] }),
    });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatchObject({ code: 'profile_incomplete', message: expect.stringContaining('VAT ID, email') });
  });
});
