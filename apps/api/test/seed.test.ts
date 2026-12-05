import { count, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '../src/db/client.ts';
import * as t from '../src/db/schema.ts';
import { seed } from '../src/db/seed.ts';

const { db, close } = connect(process.env.TEST_DATABASE_URL!);
afterAll(close);

describe('seed', () => {
  it('is idempotent and loads the business, clients, schedule, counter and legacy invoices', async () => {
    await seed(db, { signaturePng: null });
    await seed(db, { signaturePng: null });

    const [clients] = await db.select({ n: count() }).from(t.clients);
    expect(clients!.n).toBe(3);
    const [counter] = await db.select().from(t.invoiceCounters).where(eq(t.invoiceCounters.year, 2026));
    expect(counter!.last).toBe(9);
    const legacy = await db.select().from(t.invoices).orderBy(t.invoices.number);
    expect(legacy.map((i) => [i.number, i.issueDate, i.total, i.eurTotal, i.status, i.origin])).toEqual([
      ['001-2026', '2026-01-30', '6500.00', '5453.48', 'sent', 'legacy'],
      ['002-2026', '2026-02-27', '6500.00', '5506.14', 'sent', 'legacy'],
      ['003-2026', '2026-03-31', '9750.00', '8479.74', 'sent', 'legacy'],
      ['004-2026', '2026-04-30', '6500.00', '5554.61', 'sent', 'legacy'],
      ['005-2026', '2026-05-29', '6500.00', '5582.27', 'sent', 'legacy'],
      ['006-2026', '2026-06-30', '6500.00', '5704.76', 'sent', 'legacy'],
      ['007-2026', '2026-07-29', '6500.00', '5711.78', 'sent', 'legacy'],
      ['008-2026', '2026-08-28', '6500.00', '5582.75', 'sent', 'legacy'],
      ['009-2026', '2026-09-30', '6500.00', '5724.35', 'sent', 'legacy'],
    ]);
    const lines = await db.select().from(t.invoiceLines);
    expect(lines).toHaveLength(9);
    const [schedule] = await db.select().from(t.schedules);
    expect(schedule!.dayOfMonth).toBe(30);
    expect(schedule!.lines).toEqual([{ description: 'Software engineering and consulting services', amount: '6500.00' }]);
    const [profile] = await db.select().from(t.businessProfile);
    expect(profile!.vatId).toBe('SI12345678');
    expect(profile!.accountantEmail).toBe('office@accountant.example, bookkeeper@accountant.example');
    const [acct] = await db.select().from(t.paymentAccounts);
    expect(acct!.currency).toBe('USD');
  });
});
