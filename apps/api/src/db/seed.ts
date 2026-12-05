// Idempotent demo seed (fictional data): the business, a USD payment account, clients, the Acme schedule,
// the 2026 counter (last issued 009-2026) and the nine 2026 invoices as legacy records.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { connect, type Db } from './client.ts';
import * as t from './schema.ts';

const LINE = 'Software engineering and consulting services';

export async function seed(db: Db, opts: { signaturePng: string | null }): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(t.businessProfile)
      .values({
        id: 1,
        legalName: 'Programiranje in svetovanje, Ana Novak s.p.',
        shortName: 'Ana Novak s.p.',
        addressLines: ['Trubarjeva 1', '1000 Ljubljana'],
        footerAddress: 'Trubarjeva 1, Ljubljana',
        vatId: 'SI12345678',
        registrationNo: '1234567000',
        email: 'owner@example.com',
        signatoryName: 'Ana Novak',
        signatoryTitle: 'CEO',
        signaturePng: opts.signaturePng,
        // Two addresses: the approval mail goes to both.
        accountantEmail: 'office@accountant.example, bookkeeper@accountant.example',
      })
      // A migrated database starts with an empty profile: fill that in, but never touch one in use.
      .onConflictDoUpdate({
        target: t.businessProfile.id,
        set: {
          legalName: sql`excluded.legal_name`,
          shortName: sql`excluded.short_name`,
          addressLines: sql`excluded.address_lines`,
          footerAddress: sql`excluded.footer_address`,
          vatId: sql`excluded.vat_id`,
          registrationNo: sql`excluded.registration_no`,
          email: sql`excluded.email`,
          signatoryName: sql`excluded.signatory_name`,
          signatoryTitle: sql`excluded.signatory_title`,
          signaturePng: sql`excluded.signature_png`,
          accountantEmail: sql`excluded.accountant_email`,
        },
        // only a profile nobody has started filling in
        setWhere: sql`${t.businessProfile.legalName} = '' and ${t.businessProfile.shortName} = '' and ${t.businessProfile.email} = '' and ${t.businessProfile.accountantEmail} is null`,
      });

    const existingAcct = await tx.select().from(t.paymentAccounts).limit(1);
    if (existingAcct.length === 0) {
      await tx.insert(t.paymentAccounts).values({
        label: 'Wise USD',
        currency: 'USD',
        intro: 'Send the above amount to the following Wise account:',
        accountHolder: 'ANA NOVAK S.P.',
        accountNumber: '000123456789',
        routingNumber: '021000021',
        bic: 'EXMPUS33',
      });
    }

    await tx
      .insert(t.clients)
      .values([
        {
          key: 'acme',
          name: 'Acme, Inc.',
          addressLines: ['1 Market Street, Suite 100', 'San Francisco, CA 94105'],
          defaultCurrency: 'USD',
          defaultLineDescription: LINE,
        },
        // Inactive, without an address: the owner fills these in under Clients before invoicing them.
        { key: 'globex', name: 'Globex', addressLines: [], defaultCurrency: 'USD', defaultLineDescription: LINE, active: false },
        { key: 'initech', name: 'initech', addressLines: [], defaultCurrency: 'USD', defaultLineDescription: LINE, active: false },
      ])
      .onConflictDoNothing({ target: t.clients.key });

    const [acme] = await tx.select().from(t.clients).where(sql`${t.clients.key} = 'acme'`);
    const snapshot: t.ClientSnapshot = {
      key: acme!.key,
      name: acme!.name,
      addressLines: acme!.addressLines,
      legalNote: acme!.legalNote,
    };

    const existingSchedule = await tx.select().from(t.schedules).limit(1);
    if (existingSchedule.length === 0) {
      await tx.insert(t.schedules).values({
        name: 'Acme monthly',
        clientId: acme!.id,
        currency: 'USD',
        lines: [{ description: LINE, amount: '6500.00' }],
        dayOfMonth: 30,
      });
    }

    await tx.insert(t.invoiceCounters).values({ year: 2026, last: 9 }).onConflictDoNothing();

    // Fictional invoices issued before the app (origin "legacy"), at the real ECB rates for their dates; 006 and 007 keep a
    // due date before the issue date, as old documents sometimes have. `sent` = mailed to the accountant.
    const legacy = [
      {
        number: '001-2026',
        date: '2026-01-30',
        due: '2026-02-04',
        amount: '6500.00',
        rate: '1.1919',
        eur: '5453.48',
        sent: '2026-04-20',
      },
      {
        number: '002-2026',
        date: '2026-02-27',
        due: '2026-03-04',
        amount: '6500.00',
        rate: '1.1805',
        eur: '5506.14',
        sent: '2026-04-20',
      },
      {
        number: '003-2026',
        date: '2026-03-31',
        due: '2026-04-05',
        amount: '9750.00',
        rate: '1.1498',
        eur: '8479.74',
        sent: '2026-04-20',
      },
      {
        number: '004-2026',
        date: '2026-04-30',
        due: '2026-05-06',
        amount: '6500.00',
        rate: '1.1702',
        eur: '5554.61',
        sent: '2026-07-30',
      },
      {
        number: '005-2026',
        date: '2026-05-29',
        due: '2026-06-05',
        amount: '6500.00',
        rate: '1.1644',
        eur: '5582.27',
        sent: '2026-07-30',
      },
      {
        number: '006-2026',
        date: '2026-06-30',
        due: '2026-06-05',
        amount: '6500.00',
        rate: '1.1394',
        eur: '5704.76',
        sent: '2026-07-30',
      },
      {
        number: '007-2026',
        date: '2026-07-29',
        due: '2026-07-05',
        amount: '6500.00',
        rate: '1.138',
        eur: '5711.78',
        sent: '2026-07-30',
      },
      {
        number: '008-2026',
        date: '2026-08-28',
        due: '2026-09-02',
        amount: '6500.00',
        rate: '1.1643',
        eur: '5582.75',
        sent: '2026-10-26',
      },
      {
        number: '009-2026',
        date: '2026-09-30',
        due: '2026-10-05',
        amount: '6500.00',
        rate: '1.1355',
        eur: '5724.35',
        sent: '2026-10-26',
      },
    ];
    for (const l of legacy) {
      const [inv] = await tx
        .insert(t.invoices)
        .values({
          status: 'sent',
          clientId: acme!.id,
          clientSnapshot: snapshot,
          currency: 'USD',
          issueDate: l.date,
          completedDate: l.date,
          dueDate: l.due,
          exchangeDate: l.date,
          rate: {
            currency: 'USD',
            date: l.date,
            ecbRate: l.rate,
            sourceUrl: `https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?startPeriod=${l.date}&endPeriod=${l.date}&detail=dataonly`,
            fetchedAt: `${l.date}T16:00:00.000Z`,
          },
          total: l.amount,
          eurTotal: l.eur,
          number: l.number,
          origin: 'legacy',
          sentAt: new Date(`${l.sent}T12:00:00Z`),
        })
        .onConflictDoNothing({ target: t.invoices.number })
        .returning();
      if (inv) {
        await tx.insert(t.invoiceLines).values({ invoiceId: inv.id, position: 1, description: LINE, amount: l.amount });
        await tx.insert(t.events).values({ invoiceId: inv.id, actor: 'seed', type: 'imported', diff: { doc: `invoice_acme-${l.number}` } });
      }
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sigPath = fileURLToPath(new URL('../../../../.dev-assets/signature.png', import.meta.url));
  // SEED_SIGNATURE=none: test environments never pick up a local signature image.
  const useSig = process.env.SEED_SIGNATURE !== 'none' && existsSync(sigPath);
  const signaturePng = useSig ? `data:image/png;base64,${readFileSync(sigPath).toString('base64')}` : null;
  const url = process.env.DATABASE_URL!;
  // Demo data takes invoice numbers and fills the profile: never against a deployed database.
  if (!/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error('the demo seed only runs against a local database');
  const { db, close } = connect(url);
  await seed(db, { signaturePng });
  await close();
  console.log(`seeded${signaturePng ? ' (with signature)' : ' (no signature found)'}`);
}
