// Pure draft composition: defaults, rate lookup, totals, and the document view of an invoice.
import { addDays, type Currency, DomainError, formatAmount, formatDocDate, parseAmount, type RateSnapshot, toEur } from '@invoices/core';
import type { InvoiceDocData } from '@invoices/invoice-doc';
import Decimal from 'decimal.js';
import type { Deps } from '../context.ts';
import type { ClientSnapshot, LineItem } from '../db/schema.ts';

/** A line being composed; `id` is kept so existing lines keep their identity across edits. */
export type DraftLine = LineItem & { id?: string };

export type DraftInput = {
  currency?: Currency;
  issueDate?: string;
  completedDate?: string;
  dueDate?: string;
  exchangeDate?: string;
  lines: DraftLine[];
};

export type ClientLike = {
  id: string;
  key: string;
  name: string;
  addressLines: string[];
  defaultCurrency: Currency;
  defaultLineDescription: string;
  legalNote: string;
  paymentAccountId: string | null;
};

export type ComposedDraft = {
  clientId: string;
  clientSnapshot: ClientSnapshot;
  currency: Currency;
  issueDate: string;
  completedDate: string;
  dueDate: string;
  exchangeDate: string;
  rate: RateSnapshot | null;
  /** "10000.00" */
  total: string;
  eurTotal: string;
  lines: DraftLine[];
};

/**
 * The client's legal note with "{eur}" filled in. A EUR invoice has no conversion, so the sentence
 * that states the EUR equivalent is left out.
 */
export function legalNoteFor(template: string, currency: string, eur: string): string {
  if (currency !== 'EUR') return template.replaceAll('{eur}', eur);
  return (template.match(/[^.!?]+[.!?]*/g) ?? [])
    .filter((sentence) => !sentence.includes('{eur}'))
    .join('')
    .trim();
}

export async function composeDraft(
  input: DraftInput,
  ctx: { client: ClientLike; dueDays: number; today: string; ecb: Deps['ecb']; prevRate?: RateSnapshot | null },
): Promise<ComposedDraft> {
  if (input.lines.length === 0) throw new DomainError('no_lines', 'An invoice needs at least one line');
  const lines = input.lines.map((l) => {
    if (!l.description.trim()) throw new DomainError('invalid_line', 'Line description cannot be empty');
    return { ...(l.id ? { id: l.id } : {}), description: l.description.trim(), amount: parseAmount(l.amount).toFixed(2) };
  });
  const total = lines.reduce((sum, l) => sum.plus(l.amount), new Decimal(0));

  const currency = input.currency ?? ctx.client.defaultCurrency;
  const issueDate = input.issueDate ?? ctx.today;
  const exchangeDate = input.exchangeDate ?? issueDate;

  let rate: RateSnapshot | null = null;
  if (currency !== 'EUR') {
    const prev = ctx.prevRate;
    rate = prev && prev.currency === currency && prev.date === exchangeDate ? prev : await ctx.ecb(currency, exchangeDate);
  }

  return {
    clientId: ctx.client.id,
    clientSnapshot: {
      key: ctx.client.key,
      name: ctx.client.name,
      addressLines: ctx.client.addressLines,
      legalNote: ctx.client.legalNote,
    },
    currency,
    issueDate,
    completedDate: input.completedDate ?? issueDate,
    dueDate: input.dueDate ?? addDays(issueDate, ctx.dueDays),
    exchangeDate,
    rate,
    total: total.toFixed(2),
    eurTotal: (rate ? toEur(total, new Decimal(rate.ecbRate)) : total).toFixed(2),
    lines,
  };
}

export type PaymentAccountLike = {
  id: string;
  currency: Currency;
  intro: string;
  accountHolder: string;
  accountNumber: string;
  routingNumber: string | null;
  bic: string | null;
};

export function resolvePaymentAccount<T extends PaymentAccountLike>(
  client: { paymentAccountId: string | null },
  currency: Currency,
  accounts: T[],
): T {
  const found =
    (client.paymentAccountId && accounts.find((a) => a.id === client.paymentAccountId)) || accounts.find((a) => a.currency === currency);
  if (!found) {
    throw new DomainError('no_payment_account', `No payment account for ${currency}: add one in Settings first`);
  }
  return found;
}

export type ProfileLike = Omit<InvoiceDocData['business'], never>;

export function toDocData(
  inv: {
    currency: Currency;
    issueDate: string;
    completedDate: string;
    dueDate: string;
    total: string;
    eurTotal: string;
    clientSnapshot: ClientSnapshot;
    lines: LineItem[];
  },
  profile: ProfileLike,
  payment: PaymentAccountLike,
  num: { number: string; provisional: boolean },
): InvoiceDocData {
  const eur = formatAmount(new Decimal(inv.eurTotal));
  return {
    number: num.number,
    provisional: num.provisional,
    business: profile,
    client: { name: inv.clientSnapshot.name, addressLines: inv.clientSnapshot.addressLines },
    dates: {
      issue: formatDocDate(inv.issueDate),
      completed: formatDocDate(inv.completedDate),
      due: formatDocDate(inv.dueDate),
    },
    currency: inv.currency,
    lines: inv.lines.map((l) => ({ description: l.description, amount: formatAmount(new Decimal(l.amount)) })),
    total: formatAmount(new Decimal(inv.total)),
    eurTotal: inv.currency === 'EUR' ? null : eur,
    legalNote: legalNoteFor(inv.clientSnapshot.legalNote, inv.currency, eur),
    payment: {
      intro: payment.intro,
      accountHolder: payment.accountHolder,
      accountNumber: payment.accountNumber,
      routingNumber: payment.routingNumber,
      bic: payment.bic,
    },
  };
}
