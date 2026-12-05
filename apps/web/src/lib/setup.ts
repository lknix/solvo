// The first-run checklist on the home page: what still stands between a fresh install and the first sent invoice.
import type { Settings } from './api.ts';

export type BusinessDetail = Settings['missingBusinessDetails'][number];

/** The Settings labels of the business details approval needs. */
const BUSINESS_DETAIL_LABELS: Record<BusinessDetail, string> = {
  legalName: 'legal name',
  shortName: 'short name',
  addressLines: 'address',
  footerAddress: 'footer address',
  vatId: 'VAT ID',
  registrationNo: 'registration no.',
  email: 'email',
  signatoryName: 'signatory',
};

export const describeDetails = (missing: BusinessDetail[]) => missing.map((k) => BUSINESS_DETAIL_LABELS[k]).join(', ');

export type SetupStep = { key: string; label: string; hint: string; to: '/settings' | '/clients'; done: boolean };

type Client = { defaultCurrency: string; paymentAccountId: string | null; active: boolean };
type Account = { id: string; currency: string };

/** Currencies of active clients that no payment account can be used for (so their invoices can't be approved). */
export function uncoveredCurrencies(clients: Client[], accounts: Account[]): string[] {
  const missing = clients
    .filter((c) => c.active)
    .filter((c) => !accounts.some((a) => a.id === c.paymentAccountId) && !accounts.some((a) => a.currency === c.defaultCurrency))
    .map((c) => c.defaultCurrency);
  return [...new Set(missing)].sort();
}

export function setupSteps(input: {
  missingBusinessDetails: BusinessDetail[];
  accountantEmail: string | null;
  paymentAccounts: Account[];
  clients: Client[];
  /** Real mode needs Google connected to send; dev mode doesn't. */
  google: { mode: 'dev' | 'real'; connected: boolean };
}): SetupStep[] {
  const uncovered = uncoveredCurrencies(input.clients, input.paymentAccounts);
  const steps: SetupStep[] = [
    {
      key: 'business',
      label: 'Fill in your business details',
      hint: input.missingBusinessDetails.length ? `Missing: ${describeDetails(input.missingBusinessDetails)}` : 'Done',
      to: '/settings',
      done: input.missingBusinessDetails.length === 0,
    },
    {
      key: 'payment',
      label: 'Add the account clients pay into',
      hint: uncovered.length ? `No account for ${uncovered.join(', ')} yet: Settings → Payment accounts` : 'Settings → Payment accounts',
      to: '/settings',
      done: input.paymentAccounts.length > 0 && uncovered.length === 0,
    },
    {
      key: 'accountant',
      label: "Set your accountant's email",
      hint: 'Every approved invoice is emailed there',
      to: '/settings',
      done: Boolean(input.accountantEmail),
    },
    { key: 'client', label: 'Add your first client', hint: 'Clients → Add client', to: '/clients', done: input.clients.length > 0 },
  ];
  if (input.google.mode === 'real') {
    steps.push({
      key: 'google',
      label: 'Connect Google',
      hint: 'Gmail sends the invoices, Drive keeps the PDFs',
      to: '/settings',
      done: input.google.connected,
    });
  }
  return steps;
}
