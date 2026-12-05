// Loading, saving and presenting invoices. Routes, approval and cron all go through here.
import { formatInvoiceNumber } from '@invoices/core';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import * as t from '../db/schema.ts';
import { conflict, notFound } from '../errors.ts';
import { type ComposedDraft, resolvePaymentAccount, toDocData } from './compose.ts';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DbLike = Db | Tx;

export type InvoiceRow = typeof t.invoices.$inferSelect;
type LineRow = typeof t.invoiceLines.$inferSelect;
export type LoadedInvoice = InvoiceRow & { lines: LineRow[] };

export async function loadInvoice(db: DbLike, id: string, opts: { lock?: boolean } = {}): Promise<LoadedInvoice> {
  const q = db.select().from(t.invoices).where(eq(t.invoices.id, id));
  const [inv] = opts.lock ? await q.for('update') : await q;
  if (!inv) throw notFound('Invoice');
  const lines = await db.select().from(t.invoiceLines).where(eq(t.invoiceLines.invoiceId, id)).orderBy(asc(t.invoiceLines.position));
  return { ...inv, lines };
}

export function assertDraft(inv: InvoiceRow): void {
  if (inv.status !== 'draft') {
    throw conflict('invoice_locked', `Invoice ${inv.number ?? inv.id} is ${inv.status} and can no longer be changed`);
  }
}

/** Number the next approved invoice of `year` would get (shown on drafts as provisional). */
export async function provisionalNumber(db: DbLike, year: number): Promise<string> {
  const [c] = await db.select().from(t.invoiceCounters).where(eq(t.invoiceCounters.year, year));
  return formatInvoiceNumber((c?.last ?? 0) + 1, year);
}

export const yearOf = (iso: string) => Number(iso.slice(0, 4));

/** Insert a draft (with its lines) from a composed draft. */
export async function insertDraft(
  db: DbLike,
  d: ComposedDraft,
  meta: { origin: string; now: Date; scheduleId?: string; period?: string },
): Promise<string> {
  const { lines, ...fields } = d;
  const [row] = await db
    .insert(t.invoices)
    .values({
      ...fields,
      status: 'draft',
      origin: meta.origin,
      scheduleId: meta.scheduleId,
      period: meta.period,
      createdAt: meta.now,
      updatedAt: meta.now,
    })
    .returning({ id: t.invoices.id });
  await db.insert(t.invoiceLines).values(lines.map((l, i) => ({ invoiceId: row!.id, position: i + 1, ...l })));
  return row!.id;
}

/** Replace a draft's fields and lines with a freshly composed version. */
export async function replaceDraft(db: DbLike, id: string, d: ComposedDraft): Promise<void> {
  const { lines, ...fields } = d;
  await db
    .update(t.invoices)
    .set({ ...fields, updatedAt: new Date() })
    .where(eq(t.invoices.id, id));
  // Lines are rewritten in order; existing lines keep their ids so clients can keep addressing them.
  await db.delete(t.invoiceLines).where(eq(t.invoiceLines.invoiceId, id));
  await db.insert(t.invoiceLines).values(lines.map((l, i) => ({ ...l, invoiceId: id, position: i + 1 })));
}

export async function logEvent(
  db: DbLike,
  e: { invoiceId: string | null; actor: string; type: string; diff?: Record<string, unknown> },
): Promise<void> {
  await db.insert(t.events).values(e);
}

const TRACKED = ['clientId', 'currency', 'issueDate', 'completedDate', 'dueDate', 'exchangeDate', 'total', 'eurTotal'] as const;

/** Field-level diff for the event log: { field: { from, to } }; lines compared as "desc: amount" strings. */
export function diffInvoices(before: LoadedInvoice, after: LoadedInvoice): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of TRACKED) if (before[k] !== after[k]) out[k] = { from: before[k], to: after[k] };
  if (before.rate?.ecbRate !== after.rate?.ecbRate) out.rate = { from: before.rate?.ecbRate ?? null, to: after.rate?.ecbRate ?? null };
  const fmt = (ls: LineRow[]) => ls.map((l) => `${l.description}: ${l.amount}`);
  if (JSON.stringify(fmt(before.lines)) !== JSON.stringify(fmt(after.lines))) {
    out.lines = { from: fmt(before.lines), to: fmt(after.lines) };
  }
  return out;
}

export function invoiceView(inv: LoadedInvoice, provisional: string | null) {
  return {
    id: inv.id,
    status: inv.status,
    number: inv.number,
    provisionalNumber: inv.status === 'draft' ? provisional : null,
    clientId: inv.clientId,
    client: inv.clientSnapshot,
    currency: inv.currency,
    issueDate: inv.issueDate,
    completedDate: inv.completedDate,
    dueDate: inv.dueDate,
    exchangeDate: inv.exchangeDate,
    rate: inv.rate ?? null,
    lines: inv.lines.map((l) => ({ id: l.id, description: l.description, amount: l.amount })),
    total: inv.total,
    eurTotal: inv.eurTotal,
    origin: inv.origin,
    scheduleId: inv.scheduleId,
    period: inv.period,
    storageRef: inv.storageRef,
    approvedAt: inv.approvedAt?.toISOString() ?? null,
    sentAt: inv.sentAt?.toISOString() ?? null,
    createdAt: inv.createdAt.toISOString(),
    updatedAt: inv.updatedAt.toISOString(),
  };
}

export type InvoiceView = ReturnType<typeof invoiceView>;

export async function viewOf(db: DbLike, inv: LoadedInvoice): Promise<InvoiceView> {
  return invoiceView(inv, inv.status === 'draft' ? await provisionalNumber(db, yearOf(inv.issueDate)) : null);
}

/** Everything needed to render the document for an invoice (provisional number for drafts). */
export async function docDataFor(db: DbLike, inv: LoadedInvoice) {
  // Issued invoices render exactly as issued, whatever the settings say today.
  if (inv.docSnapshot) return inv.docSnapshot;
  const [profile] = await db.select().from(t.businessProfile);
  if (!profile) throw notFound('Business profile');
  const [client] = await db.select().from(t.clients).where(eq(t.clients.id, inv.clientId));
  const accounts = await db.select().from(t.paymentAccounts);
  const payment = resolvePaymentAccount(client ?? { paymentAccountId: null }, inv.currency, accounts);
  const number = inv.number ?? (await provisionalNumber(db, yearOf(inv.issueDate)));
  return toDocData(
    { ...inv, lines: inv.lines.map((l) => ({ description: l.description, amount: l.amount })) },
    {
      legalName: profile.legalName,
      shortName: profile.shortName,
      addressLines: profile.addressLines,
      footerAddress: profile.footerAddress,
      vatId: profile.vatId,
      registrationNo: profile.registrationNo,
      email: profile.email,
      signatoryName: profile.signatoryName,
      signatoryTitle: profile.signatoryTitle,
      signaturePng: profile.signaturePng,
    },
    payment,
    { number, provisional: inv.status === 'draft' },
  );
}
