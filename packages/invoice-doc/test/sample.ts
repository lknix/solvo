import type { InvoiceDocData } from '../src/types.ts';

/** The real invoice 009-2026, as pre-formatted document data. */
export const sample009: InvoiceDocData = {
  number: '009-2026',
  provisional: false,
  business: {
    legalName: 'Programiranje in svetovanje, Ana Novak s.p.',
    shortName: 'Ana Novak s.p.',
    addressLines: ['Trubarjeva 1', '1000 Ljubljana'],
    footerAddress: 'Trubarjeva 1, Ljubljana',
    vatId: 'SI12345678',
    registrationNo: '1234567000',
    email: 'owner@example.com',
    signatoryName: 'Ana Novak',
    signatoryTitle: 'CEO',
    signaturePng: null,
  },
  client: { name: 'Acme, Inc.', addressLines: ['1 Market Street, Suite 100', 'San Francisco, CA 94105'] },
  dates: { issue: '2026/09/30', completed: '2026/09/30', due: '2026/10/05' },
  currency: 'USD',
  lines: [{ description: 'Software engineering and consulting services', amount: '10,000.00' }],
  total: '10,000.00',
  eurTotal: '8,806.69',
  legalNote:
    'Reverse Charge - VAT exempt under Article 44 Directive. The amount above equals 8,806.69 EUR based on the conversion rate provided by the ECB.',
  payment: {
    intro: 'Send the above amount to the following Wise account:',
    accountHolder: 'ANA NOVAK S.P.',
    accountNumber: '000123456789',
    routingNumber: '021000021',
    bic: 'EXMPUS33',
  },
};
