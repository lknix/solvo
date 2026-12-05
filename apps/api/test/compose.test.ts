import { describe, expect, it } from 'vitest';
import { REVERSE_CHARGE_NOTE } from '../src/db/schema.ts';
import { composeDraft, legalNoteFor, resolvePaymentAccount, toDocData } from '../src/invoices/compose.ts';
import { fakeEcb } from './helpers.ts';

const client = {
  id: '00000000-0000-0000-0000-000000000001',
  key: 'acme',
  name: 'Acme, Inc.',
  addressLines: ['1 Market Street, Suite 100', 'San Francisco, CA 94105'],
  defaultCurrency: 'USD' as const,
  defaultLineDescription: 'Software engineering and consulting services',
  legalNote: REVERSE_CHARGE_NOTE,
  paymentAccountId: null,
};
const usdAccount = {
  id: 'a1',
  label: 'Wise USD',
  currency: 'USD' as const,
  intro: 'Send the above amount to the following Wise account:',
  accountHolder: 'ANA NOVAK S.P.',
  accountNumber: '000123456789',
  routingNumber: '021000021',
  bic: 'EXMPUS33',
};

describe('composeDraft', () => {
  it('applies defaults: client currency, issue = today, completed = issue, due = issue + dueDays, exchange = issue', async () => {
    const ecb = fakeEcb();
    const d = await composeDraft(
      { lines: [{ description: 'Work', amount: '10,000.00' }] },
      { client, dueDays: 5, today: '2026-09-30', ecb: ecb.fn },
    );
    expect(d).toMatchObject({
      currency: 'USD',
      issueDate: '2026-09-30',
      completedDate: '2026-09-30',
      dueDate: '2026-10-05',
      exchangeDate: '2026-09-30',
      total: '10000.00',
      eurTotal: '8806.69',
    });
    expect(d.rate?.ecbRate).toBe('1.1355');
    expect(d.lines).toEqual([{ description: 'Work', amount: '10000.00' }]);
    expect(d.clientSnapshot).toEqual({
      key: 'acme',
      name: 'Acme, Inc.',
      addressLines: client.addressLines,
      legalNote: REVERSE_CHARGE_NOTE,
    });
  });

  it('sums several lines', async () => {
    const d = await composeDraft(
      {
        issueDate: '2026-09-30',
        lines: [
          { description: 'Work', amount: '10000' },
          { description: 'Annual bonus', amount: '5,000.50' },
        ],
      },
      { client, dueDays: 5, today: '2026-10-01', ecb: fakeEcb().fn },
    );
    expect(d.total).toBe('15000.50');
    expect(d.eurTotal).toBe('13210.48'); // 15000.50 / 1.1355 = 13210.48...
  });

  it('skips the ECB for EUR invoices', async () => {
    const ecb = fakeEcb();
    const d = await composeDraft(
      { currency: 'EUR', lines: [{ description: 'Work', amount: '1000' }] },
      { client, dueDays: 5, today: '2026-10-30', ecb: ecb.fn },
    );
    expect(ecb.calls).toEqual([]);
    expect(d.rate).toBeNull();
    expect(d.eurTotal).toBe('1000.00');
  });

  it('reuses the previous rate when currency and exchange date are unchanged', async () => {
    const ecb = fakeEcb();
    const prevRate = { currency: 'USD' as const, date: '2026-09-30', ecbRate: '1.1355', sourceUrl: 'x', fetchedAt: 'y' };
    await composeDraft(
      { issueDate: '2026-09-30', lines: [{ description: 'W', amount: '1' }] },
      { client, dueDays: 5, today: '2026-09-30', ecb: ecb.fn, prevRate },
    );
    expect(ecb.calls).toEqual([]);
  });

  it('refetches when the exchange date changes', async () => {
    const ecb = fakeEcb();
    const prevRate = { currency: 'USD' as const, date: '2026-09-30', ecbRate: '1.1355', sourceUrl: 'x', fetchedAt: 'y' };
    const d = await composeDraft(
      { issueDate: '2026-09-30', exchangeDate: '2026-10-29', lines: [{ description: 'W', amount: '10000' }] },
      { client, dueDays: 5, today: '2026-09-30', ecb: ecb.fn, prevRate },
    );
    expect(ecb.calls).toEqual(['USD 2026-10-29']);
    expect(d.rate?.ecbRate).toBe('1.1400');
  });

  it('rejects an empty line list', async () => {
    await expect(composeDraft({ lines: [] }, { client, dueDays: 5, today: '2026-09-30', ecb: fakeEcb().fn })).rejects.toMatchObject({
      code: 'no_lines',
    });
  });

  it('propagates no_ecb_rate for a weekend exchange date', async () => {
    await expect(
      composeDraft(
        { issueDate: '2026-08-30', lines: [{ description: 'W', amount: '1' }] },
        { client, dueDays: 5, today: '2026-08-30', ecb: fakeEcb().fn },
      ),
    ).rejects.toMatchObject({ code: 'no_ecb_rate', status: 422 });
  });
});

describe('legalNoteFor', () => {
  const note =
    'Reverse Charge - VAT exempt under Article 44 Directive. The amount above equals {eur} EUR based on the conversion rate provided by the ECB.';
  it('fills in the EUR equivalent for a foreign-currency invoice', () => {
    expect(legalNoteFor(note, 'USD', '8,844.08')).toBe(note.replace('{eur}', '8,844.08'));
  });
  it('leaves out the conversion sentence on a EUR invoice', () => {
    expect(legalNoteFor(note, 'EUR', '1,000.00')).toBe('Reverse Charge - VAT exempt under Article 44 Directive.');
  });
});

describe('resolvePaymentAccount', () => {
  it('uses the client override, else the account for the currency', () => {
    const eur = { ...usdAccount, id: 'a2', currency: 'EUR' as const };
    expect(resolvePaymentAccount({ ...client, paymentAccountId: 'a2' }, 'USD', [usdAccount, eur]).id).toBe('a2');
    expect(resolvePaymentAccount(client, 'USD', [usdAccount, eur]).id).toBe('a1');
  });
  it('throws no_payment_account when nothing matches', () => {
    expect(() => resolvePaymentAccount(client, 'GBP', [usdAccount])).toThrow(expect.objectContaining({ code: 'no_payment_account' }));
  });
});

describe('toDocData', () => {
  it('formats everything for the document and substitutes {eur}', () => {
    const doc = toDocData(
      {
        currency: 'USD',
        issueDate: '2026-09-30',
        completedDate: '2026-09-30',
        dueDate: '2026-10-05',
        total: '10000.00',
        eurTotal: '8806.69',
        clientSnapshot: { key: 'acme', name: 'Acme, Inc.', addressLines: client.addressLines, legalNote: REVERSE_CHARGE_NOTE },
        lines: [{ description: 'Work', amount: '10000.00' }],
      },
      {
        legalName: 'L',
        shortName: 'S',
        addressLines: ['a'],
        footerAddress: 'f',
        vatId: 'SI12345678',
        registrationNo: 'r',
        email: 'e',
        signatoryName: 'n',
        signatoryTitle: 't',
        signaturePng: null,
      },
      usdAccount,
      { number: '010-2026', provisional: true },
    );
    expect(doc.number).toBe('010-2026');
    expect(doc.provisional).toBe(true);
    expect(doc.dates).toEqual({ issue: '2026/09/30', completed: '2026/09/30', due: '2026/10/05' });
    expect(doc.total).toBe('10,000.00');
    expect(doc.lines[0]!.amount).toBe('10,000.00');
    expect(doc.legalNote).toContain('equals 8,806.69 EUR');
    expect(doc.payment.routingNumber).toBe('021000021');
  });
});
