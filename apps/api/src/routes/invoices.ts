import { createRoute, z } from '@hono/zod-openapi';
import { addDays, todayInLjubljana } from '@invoices/core';
import { renderInvoicePdf } from '@invoices/invoice-doc/node';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { Context } from 'hono';
import { requireWeb } from '../auth.ts';
import { actorLabel, type Env } from '../context.ts';
import * as t from '../db/schema.ts';
import { ApiError, notFound } from '../errors.ts';
import { approveInvoice } from '../invoices/approve.ts';
import { composeDraft, type DraftInput, type DraftLine } from '../invoices/compose.ts';
import {
  assertDraft,
  diffInvoices,
  docDataFor,
  insertDraft,
  invoiceView,
  type LoadedInvoice,
  loadInvoice,
  logEvent,
  provisionalNumber,
  replaceDraft,
  viewOf,
} from '../invoices/repo.ts';
import { Currency, errorResponses, IdParam, IsoDate, jsonBody, jsonOk, Uuid } from '../schemas.ts';
import { router } from './util.ts';

const Line = z.object({ description: z.string().min(1), amount: z.string().openapi({ example: '10,000.00' }) });

const Invoice = z
  .object({
    id: Uuid,
    status: z.enum(['draft', 'sending', 'sent', 'failed']),
    number: z.string().nullable().openapi({ description: 'Assigned at approval, e.g. "010-2026"' }),
    provisionalNumber: z.string().nullable().openapi({ description: 'For drafts: the number it will get if approved next' }),
    clientId: Uuid,
    client: z.object({ key: z.string(), name: z.string(), addressLines: z.array(z.string()), legalNote: z.string() }),
    currency: Currency,
    issueDate: IsoDate,
    completedDate: IsoDate,
    dueDate: IsoDate,
    exchangeDate: IsoDate,
    rate: z
      .object({ currency: z.string(), date: IsoDate, ecbRate: z.string(), sourceUrl: z.string(), fetchedAt: z.string() })
      .nullable()
      .openapi({ description: 'ECB EUR/X reference rate used; null for EUR invoices' }),
    lines: z.array(z.object({ id: Uuid, description: z.string(), amount: z.string() })),
    total: z.string().openapi({ example: '10000.00' }),
    eurTotal: z.string().openapi({ example: '8806.69' }),
    origin: z.string(),
    scheduleId: Uuid.nullable(),
    period: z.string().nullable(),
    storageRef: z.string().nullable(),
    approvedAt: z.string().nullable(),
    sentAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Invoice');

const Event = z.object({ type: z.string(), actor: z.string(), at: z.string(), diff: z.record(z.string(), z.unknown()).nullable() });
const InvoiceDetail = Invoice.extend({
  events: z.array(Event),
  docData: z.record(z.string(), z.unknown()).nullable().openapi({ description: 'Pre-formatted document data used for the PDF/preview' }),
  docError: z.string().nullable(),
  recipient: z.string().nullable().openapi({ description: 'Accountant email the invoice will be sent to on approval' }),
}).openapi('InvoiceDetail');

const InvoiceCreate = z
  .object({
    clientId: Uuid,
    currency: Currency.optional(),
    issueDate: IsoDate.optional().openapi({ description: 'Defaults to today (Europe/Ljubljana)' }),
    completedDate: IsoDate.optional(),
    dueDate: IsoDate.optional(),
    exchangeDate: IsoDate.optional().openapi({ description: 'Date of the ECB rate; defaults to the issue date' }),
    lines: z.array(Line).min(1).openapi({ description: "Line items; use the client's defaultLineDescription for the usual service line" }),
  })
  .openapi('InvoiceCreate');
const InvoicePatch = InvoiceCreate.partial().openapi('InvoicePatch');

const Stats = z.object({
  sentEurTotal: z.string(),
  sentCount: z.number(),
  draftCount: z.number(),
});

type Patch = Omit<z.infer<typeof InvoicePatch>, 'lines'> & { lines?: DraftLine[] };

async function clientById(c: Context<Env>, id: string) {
  const [client] = await c.var.deps.db.select().from(t.clients).where(eq(t.clients.id, id));
  if (!client) throw notFound('Client');
  return client;
}

/** New drafts only for active clients with an address (the invoice prints it). */
function assertInvoiceable(client: typeof t.clients.$inferSelect) {
  if (!client.active) throw new ApiError('client_inactive', `${client.name} is inactive. Reactivate it in Clients first.`, 422);
  if (!client.addressLines.some((l) => l.trim())) {
    throw new ApiError('client_no_address', `${client.name} has no address. Add it in Clients first.`, 422);
  }
}

async function dueDays(c: Context<Env>) {
  const [p] = await c.var.deps.db.select({ dueDays: t.businessProfile.dueDays }).from(t.businessProfile);
  return p?.dueDays ?? 5;
}

const linesOf = (inv: LoadedInvoice) => inv.lines.map((l) => ({ id: l.id, description: l.description, amount: l.amount }));

/**
 * Apply a patch to a draft and recompose it. Dates derived from the issue date (completed, due,
 * exchange) follow a changed issue date unless they had been set to something else.
 */
async function applyPatch(c: Context<Env>, id: string, type: string, patchOf: (inv: LoadedInvoice) => Patch) {
  const { deps, actor } = c.var;
  const days = await dueDays(c);
  return deps.db.transaction(async (tx) => {
    const before = await loadInvoice(tx, id, { lock: true });
    assertDraft(before);
    const patch = patchOf(before);
    const client = await clientById(c, patch.clientId ?? before.clientId);
    if (patch.clientId && patch.clientId !== before.clientId) assertInvoiceable(client);
    const issue = patch.issueDate ?? before.issueDate;
    const input: DraftInput = {
      currency: patch.currency ?? (patch.clientId ? client.defaultCurrency : before.currency),
      issueDate: issue,
      completedDate: patch.completedDate ?? (before.completedDate === before.issueDate ? issue : before.completedDate),
      dueDate: patch.dueDate ?? (before.dueDate === addDays(before.issueDate, days) ? addDays(issue, days) : before.dueDate),
      exchangeDate: patch.exchangeDate ?? (before.exchangeDate === before.issueDate ? issue : before.exchangeDate),
      lines: patch.lines ?? linesOf(before),
    };
    const composed = await composeDraft(input, {
      client,
      dueDays: days,
      today: todayInLjubljana(deps.now()),
      ecb: deps.ecb,
      prevRate: before.rate,
    });
    await replaceDraft(tx, id, composed);
    const after = await loadInvoice(tx, id);
    await logEvent(tx, { invoiceId: id, actor: actorLabel(actor), type, diff: diffInvoices(before, after) });
    return viewOf(tx, after);
  });
}

export const invoicesRouter = router();
invoicesRouter.use('/invoices/:id/approve', requireWeb);

invoicesRouter
  .openapi(
    createRoute({
      method: 'get',
      path: '/invoices',
      tags: ['Invoices'],
      summary: 'List invoices of a year (newest first) with stats',
      request: {
        query: z.object({
          year: z.coerce.number().int().optional().openapi({ description: 'Defaults to the current year' }),
          status: z.enum(['draft', 'sending', 'sent', 'failed']).optional(),
        }),
      },
      responses: { 200: jsonOk(z.object({ invoices: z.array(Invoice), stats: Stats })), ...errorResponses },
    }),
    async (c) => {
      const { db, now } = c.var.deps;
      const q = c.req.valid('query');
      const year = q.year ?? Number(todayInLjubljana(now()).slice(0, 4));
      const inYear = and(gte(t.invoices.issueDate, `${year}-01-01`), lt(t.invoices.issueDate, `${year + 1}-01-01`));
      const rows = await db
        .select()
        .from(t.invoices)
        .where(q.status ? and(inYear, eq(t.invoices.status, q.status)) : inYear)
        .orderBy(desc(t.invoices.issueDate), desc(t.invoices.createdAt));
      const lines = rows.length
        ? await db
            .select()
            .from(t.invoiceLines)
            .where(sql`${t.invoiceLines.invoiceId} in ${rows.map((r) => r.id)}`)
            .orderBy(t.invoiceLines.position)
        : [];
      const provisional = await provisionalNumber(db, year);
      // What needs attention (drafts, failed or stuck sends) sorts first; within each group newest first.
      const open = (s: string) => Number(s !== 'sent');
      const sorted = [...rows].sort((a, b) => open(b.status) - open(a.status));
      const invoices = sorted.map((r) => {
        const inv = { ...r, lines: lines.filter((l) => l.invoiceId === r.id) };
        return invoiceView(inv, provisional);
      });
      const [agg] = await db
        .select({
          sentEurTotal: sql<string>`coalesce(sum(${t.invoices.eurTotal}) filter (where ${t.invoices.status} = 'sent'), 0)::numeric(14,2)::text`,
          sentCount: sql<number>`count(*) filter (where ${t.invoices.status} = 'sent')::int`,
          draftCount: sql<number>`count(*) filter (where ${t.invoices.status} = 'draft')::int`,
        })
        .from(t.invoices)
        .where(inYear);
      return c.json({ invoices, stats: agg! }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/invoices',
      tags: ['Invoices'],
      summary: 'Create a draft invoice (fetches the ECB rate for the exchange date)',
      request: jsonBody(InvoiceCreate),
      responses: { 201: jsonOk(Invoice, 'Created'), ...errorResponses },
    }),
    async (c) => {
      const { deps, actor } = c.var;
      const body = c.req.valid('json');
      const client = await clientById(c, body.clientId);
      assertInvoiceable(client);
      const composed = await composeDraft(body, { client, dueDays: await dueDays(c), today: todayInLjubljana(deps.now()), ecb: deps.ecb });
      const view = await deps.db.transaction(async (tx) => {
        const id = await insertDraft(tx, composed, { origin: actorLabel(actor), now: deps.now() });
        await logEvent(tx, { invoiceId: id, actor: actorLabel(actor), type: 'created' });
        return viewOf(tx, await loadInvoice(tx, id));
      });
      return c.json(view, 201);
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/invoices/{id}',
      tags: ['Invoices'],
      summary: 'Get an invoice with its event log and document data',
      request: { params: IdParam },
      responses: { 200: jsonOk(InvoiceDetail), ...errorResponses },
    }),
    async (c) => {
      const { db } = c.var.deps;
      const inv = await loadInvoice(db, c.req.valid('param').id);
      const events = await db.select().from(t.events).where(eq(t.events.invoiceId, inv.id)).orderBy(t.events.id);
      let docData = null;
      let docError = null;
      try {
        docData = await docDataFor(db, inv);
      } catch (e) {
        docError = (e as Error).message;
      }
      const [profile] = await db.select({ accountantEmail: t.businessProfile.accountantEmail }).from(t.businessProfile);
      return c.json(
        {
          ...(await viewOf(db, inv)),
          events: events.map((e) => ({ type: e.type, actor: e.actor, at: e.at.toISOString(), diff: e.diff ?? null })),
          docData,
          docError,
          recipient: profile?.accountantEmail ?? null,
        },
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/invoices/{id}',
      tags: ['Invoices'],
      summary: 'Edit a draft (refetches the rate if currency or exchange date change)',
      request: { params: IdParam, ...jsonBody(InvoicePatch) },
      responses: { 200: jsonOk(Invoice), ...errorResponses },
    }),
    async (c) => c.json(await applyPatch(c, c.req.valid('param').id, 'edited', () => c.req.valid('json')), 200),
  )
  .openapi(
    createRoute({
      method: 'delete',
      path: '/invoices/{id}',
      tags: ['Invoices'],
      summary: 'Delete a draft',
      request: { params: IdParam },
      responses: { 204: { description: 'Deleted' }, ...errorResponses },
    }),
    async (c) => {
      const { deps, actor } = c.var;
      const id = c.req.valid('param').id;
      await deps.db.transaction(async (tx) => {
        const inv = await loadInvoice(tx, id, { lock: true });
        assertDraft(inv);
        await tx.delete(t.invoices).where(eq(t.invoices.id, id));
        await logEvent(tx, {
          invoiceId: null,
          actor: actorLabel(actor),
          type: 'draft_deleted',
          diff: { id, client: inv.clientSnapshot.key, total: inv.total, scheduleId: inv.scheduleId, period: inv.period },
        });
      });
      return c.body(null, 204);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/invoices/{id}/lines',
      tags: ['Invoices'],
      summary: 'Add a line to a draft (e.g. an annual bonus)',
      request: { params: IdParam, ...jsonBody(Line) },
      responses: { 200: jsonOk(Invoice), ...errorResponses },
    }),
    async (c) => {
      const line = c.req.valid('json');
      return c.json(await applyPatch(c, c.req.valid('param').id, 'line_added', (inv) => ({ lines: [...linesOf(inv), line] })), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/invoices/{id}/lines/{lineId}',
      tags: ['Invoices'],
      summary: 'Edit one line of a draft',
      request: {
        params: IdParam.extend({ lineId: Uuid.openapi({ param: { name: 'lineId', in: 'path' } }) }),
        ...jsonBody(Line.partial()),
      },
      responses: { 200: jsonOk(Invoice), ...errorResponses },
    }),
    async (c) => {
      const { id, lineId } = c.req.valid('param');
      const change = c.req.valid('json');
      return c.json(
        await applyPatch(c, id, 'line_edited', (inv) => {
          if (!inv.lines.some((l) => l.id === lineId)) throw notFound('Line');
          return {
            lines: linesOf(inv).map((l) =>
              l.id === lineId ? { ...l, description: change.description ?? l.description, amount: change.amount ?? l.amount } : l,
            ),
          };
        }),
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: 'delete',
      path: '/invoices/{id}/lines/{lineId}',
      tags: ['Invoices'],
      summary: 'Remove one line of a draft (an invoice keeps at least one line)',
      request: { params: IdParam.extend({ lineId: Uuid.openapi({ param: { name: 'lineId', in: 'path' } }) }) },
      responses: { 200: jsonOk(Invoice), ...errorResponses },
    }),
    async (c) => {
      const { id, lineId } = c.req.valid('param');
      return c.json(
        await applyPatch(c, id, 'line_removed', (inv) => {
          if (!inv.lines.some((l) => l.id === lineId)) throw notFound('Line');
          return { lines: linesOf(inv).filter((l) => l.id !== lineId) };
        }),
        200,
      );
    },
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/invoices/{id}/pdf',
      tags: ['Invoices'],
      summary: 'Render the invoice PDF (drafts show "(draft)" and a watermark)',
      request: { params: IdParam },
      responses: {
        200: { description: 'PDF', content: { 'application/pdf': { schema: z.string().openapi({ format: 'binary' }) } } },
        ...errorResponses,
      },
    }),
    async (c) => {
      const { db } = c.var.deps;
      const inv = await loadInvoice(db, c.req.valid('param').id);
      const bytes = await renderInvoicePdf(await docDataFor(db, inv));
      const name = `invoice_${inv.clientSnapshot.key}-${inv.number ?? 'draft'}.pdf`;
      return c.body(bytes as unknown as ArrayBuffer, 200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${name}"`,
      });
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/invoices/{id}/approve',
      tags: ['Invoices'],
      summary: 'Approve and send to the accountant (signed-in user only; API tokens get 403)',
      description:
        'Assigns the next invoice number, renders the final PDF, stores it and emails it to the accountant. Safe to call again after a failure: it resumes without re-numbering or re-sending.',
      request: {
        params: IdParam,
        ...jsonBody(
          z.object({
            expectedUpdatedAt: z
              .string()
              .datetime()
              .openapi({ description: 'updatedAt of the version being approved; a changed invoice gets 409 stale' }),
            confirmResend: z
              .boolean()
              .optional()
              .openapi({ description: 'After 409 mail_outcome_unknown: resend once the Sent folder was checked' }),
          }),
        ),
      },
      responses: { 200: jsonOk(Invoice), 502: errorResponses[422], ...errorResponses },
    }),
    async (c) => c.json(await approveInvoice(c.req.valid('param').id, c.var.actor, c.var.deps, c.req.valid('json')), 200),
  )
  .openapi(
    createRoute({
      method: 'get',
      path: '/rates',
      tags: ['Invoices'],
      summary: 'Preview the ECB reference rate for a currency and date (no side effects)',
      request: { query: z.object({ currency: z.enum(['USD', 'GBP', 'CHF']), date: IsoDate }) },
      responses: {
        200: jsonOk(
          z.object({ currency: z.string(), date: z.string(), ecbRate: z.string(), sourceUrl: z.string(), fetchedAt: z.string() }),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { currency, date } = c.req.valid('query');
      return c.json(await c.var.deps.ecb(currency, date), 200);
    },
  );
