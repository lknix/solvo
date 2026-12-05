import { describe, expect, it } from 'vitest';
import { describeDetails, setupSteps, uncoveredCurrencies } from '../src/lib/setup.ts';

const eurClient = { defaultCurrency: 'EUR', paymentAccountId: null, active: true };
const fresh = {
  missingBusinessDetails: ['legalName' as const, 'addressLines' as const],
  accountantEmail: null,
  paymentAccounts: [],
  clients: [],
  google: { mode: 'dev' as const, connected: false },
};

describe('setupSteps', () => {
  it('lists everything a fresh install still needs, saying which business details are missing', () => {
    const steps = setupSteps(fresh);
    expect(steps.map((s) => [s.key, s.done])).toEqual([
      ['business', false],
      ['payment', false],
      ['accountant', false],
      ['client', false],
    ]);
    expect(steps[0]!.hint).toBe('Missing: legal name, address');
  });

  it('is all done once the details, an account, the accountant and a client are there (dev mode needs no Google)', () => {
    const steps = setupSteps({
      ...fresh,
      missingBusinessDetails: [],
      accountantEmail: 'a@b.si',
      paymentAccounts: [{ id: 'a1', currency: 'EUR' }],
      clients: [eurClient],
    });
    expect(steps.every((s) => s.done)).toBe(true);
    expect(steps[0]!.hint).toBe('Done');
    expect(steps[1]!.hint).toBe('Settings → Payment accounts');
  });

  it("keeps the payment step open while a client's currency has no account", () => {
    const step = setupSteps({ ...fresh, paymentAccounts: [{ id: 'a1', currency: 'USD' }], clients: [eurClient] })[1]!;
    expect(step).toMatchObject({ done: false, hint: 'No account for EUR yet: Settings → Payment accounts' });
  });

  it('asks for Google in real mode until it is connected', () => {
    const real = setupSteps({ ...fresh, google: { mode: 'real', connected: false } });
    expect(real.at(-1)).toMatchObject({ key: 'google', done: false });
    expect(setupSteps({ ...fresh, google: { mode: 'real', connected: true } }).at(-1)).toMatchObject({ key: 'google', done: true });
  });
});

describe('uncoveredCurrencies', () => {
  const accounts = [
    { id: 'usd', currency: 'USD' },
    { id: 'gbp', currency: 'GBP' },
  ];
  it("counts a client's own account, ignores inactive clients and lists each currency once", () => {
    expect(
      uncoveredCurrencies(
        [
          { defaultCurrency: 'CHF', paymentAccountId: 'gbp', active: true }, // its own account covers it
          { defaultCurrency: 'EUR', paymentAccountId: null, active: true },
          { defaultCurrency: 'EUR', paymentAccountId: 'gone', active: true },
          { defaultCurrency: 'CHF', paymentAccountId: null, active: false },
          { defaultCurrency: 'USD', paymentAccountId: null, active: true },
        ],
        accounts,
      ),
    ).toEqual(['EUR']);
  });
});

it('describeDetails uses the Settings labels', () => {
  expect(describeDetails(['vatId', 'registrationNo', 'signatoryName'])).toBe('VAT ID, registration no., signatory');
});
