import { describe, expect, it } from 'vitest';
import { DEFAULT_ACCOUNTANT_BODY, DEFAULT_ACCOUNTANT_SUBJECT, renderAccountantMail } from '../src/invoices/accountant-mail.ts';

const october = {
  number: '010-2026',
  currency: 'USD',
  total: '12345.67',
  eurTotal: '11050.55',
  issueDate: '2026-10-30',
  rate: { ecbRate: '1.1172', date: '2026-10-30' },
  clientSnapshot: { name: 'Acme, Inc.' },
};
const defaults = { subject: DEFAULT_ACCOUNTANT_SUBJECT, body: DEFAULT_ACCOUNTANT_BODY };
const sender = { shortName: 'Ana Novak s.p.', signatoryName: 'Ana Novak' };

describe('renderAccountantMail', () => {
  it('fills the Slovenian default with Slovenian numbers and dates', () => {
    const mail = renderAccountantMail(defaults, october, sender);
    expect(mail.subject).toBe('Račun 010-2026 – Ana Novak s.p.');
    expect(mail.text).toBe(
      [
        'Pozdravljeni,',
        '',
        'v prilogi vam pošiljam račun 010-2026 za Acme, Inc., izdan 30. 10. 2026.',
        '',
        'Znesek: USD 12.345,67 = EUR 11.050,55 (referenčni tečaj ECB 1,1172 na dan 30. 10. 2026).',
        '',
        'Lep pozdrav,',
        'Ana Novak',
      ].join('\n'),
    );
  });

  it('leaves out the conversion for a EUR invoice', () => {
    const mail = renderAccountantMail(defaults, { ...october, currency: 'EUR', total: '1000', eurTotal: '1000', rate: null }, sender);
    expect(mail.text).toContain('Znesek: EUR 1.000,00.');
    expect(mail.text).not.toMatch(/tečaj|=/);
  });

  it("uses the owner's own wording when they change the template", () => {
    const mail = renderAccountantMail(
      { subject: 'Račun {številka}', body: 'Živjo, račun {številka} ({znesek}) je v prilogi.' },
      october,
      sender,
    );
    expect(mail).toEqual({ subject: 'Račun 010-2026', text: 'Živjo, račun 010-2026 (USD 12.345,67) je v prilogi.' });
  });

  it('fills the business name and signatory from the business profile', () => {
    const mail = renderAccountantMail({ subject: '{podjetje}: {številka}', body: '{podpisnik}, {podjetje}' }, october, {
      shortName: 'Other s.p.',
      signatoryName: 'Someone Else',
    });
    expect(mail).toEqual({ subject: 'Other s.p.: 010-2026', text: 'Someone Else, Other s.p.' });
  });
});
