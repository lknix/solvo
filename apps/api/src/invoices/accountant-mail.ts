// The email that carries an approved invoice to the accountant: a template the owner edits in Settings
// (Slovenian by default), with {placeholders} filled in per invoice.
import { formatAmount } from '@invoices/core';
import Decimal from 'decimal.js';

export const DEFAULT_ACCOUNTANT_SUBJECT = 'Račun {številka} – {podjetje}';
export const DEFAULT_ACCOUNTANT_BODY = [
  'Pozdravljeni,',
  '',
  'v prilogi vam pošiljam račun {številka} za {stranka}, izdan {datum}.',
  '',
  'Znesek: {znesek} = {znesek EUR} (referenčni tečaj ECB {tečaj} na dan {datum tečaja}).',
  '',
  'Lep pozdrav,',
  '{podpisnik}',
].join('\n');

type MailInvoice = {
  number: string | null;
  currency: string;
  total: string;
  eurTotal: string;
  issueDate: string;
  rate: { ecbRate: string; date: string } | null;
  clientSnapshot: { name: string };
};

/** 12345.67 → "12.345,67" */
const slAmount = (v: string) => formatAmount(new Decimal(v)).replace(/[,.]/g, (c) => (c === ',' ? '.' : ','));
/** 2026-10-30 → "30. 10. 2026" */
const slDate = (iso: string) => `${Number(iso.slice(8, 10))}. ${Number(iso.slice(5, 7))}. ${iso.slice(0, 4)}`;

/** Who the mail is from: the business profile. */
type Sender = { shortName: string; signatoryName: string };

export function renderAccountantMail(
  template: { subject: string; body: string },
  inv: MailInvoice,
  sender: Sender,
): { subject: string; text: string } {
  const values: Record<string, string> = {
    '{podjetje}': sender.shortName,
    '{podpisnik}': sender.signatoryName,
    '{številka}': inv.number ?? '',
    '{stranka}': inv.clientSnapshot.name,
    '{datum}': slDate(inv.issueDate),
    '{znesek}': `${inv.currency} ${slAmount(inv.total)}`,
    '{znesek EUR}': `EUR ${slAmount(inv.eurTotal)}`,
    '{tečaj}': inv.rate ? inv.rate.ecbRate.replace('.', ',') : '',
    '{datum tečaja}': inv.rate ? slDate(inv.rate.date) : '',
  };
  // A EUR invoice has no conversion: drop " = {znesek EUR} (…)" up to its closing bracket.
  const body = inv.rate ? template.body : template.body.replace(/ = \{znesek EUR\}[^\n]*?\)/g, '');
  const fill = (s: string) =>
    s.replace(/\{(?:številka|stranka|datum tečaja|datum|znesek EUR|znesek|tečaj|podjetje|podpisnik)\}/g, (p) => values[p] ?? p);
  return { subject: fill(template.subject), text: fill(body) };
}
