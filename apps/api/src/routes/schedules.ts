import { createRoute, z } from '@hono/zod-openapi';
import { DomainError, parseAmount, todayInLjubljana } from '@invoices/core';
import { and, eq } from 'drizzle-orm';
import type { Context } from 'hono';
import type { Env } from '../context.ts';
import { candidatePeriods, runCron } from '../cron/run.ts';
import * as t from '../db/schema.ts';
import { ApiError, notFound } from '../errors.ts';
import { describeMissing, missingBusinessDetails } from '../invoices/profile.ts';
import { Currency, errorResponses, IdParam, IsoDate, jsonBody, jsonOk, Uuid } from '../schemas.ts';
import { router } from './util.ts';

const Line = z.object({ description: z.string().min(1), amount: z.string() });

const Schedule = z
  .object({
    id: Uuid,
    name: z.string(),
    clientId: Uuid,
    clientName: z.string(),
    currency: Currency,
    lines: z.array(Line),
    dayOfMonth: z
      .number()
      .int()
      .openapi({ description: 'Issue on this day (capped at month end), rolled back to the previous ECB business day' }),
    active: z.boolean(),
    nextIssueDate: IsoDate.nullable(),
  })
  .openapi('Schedule');

const ScheduleCreate = z
  .object({
    name: z.string().min(1),
    clientId: Uuid,
    currency: Currency,
    lines: z.array(Line).min(1),
    dayOfMonth: z.number().int().min(1).max(31).default(30),
    active: z.boolean().default(true),
  })
  .openapi('ScheduleCreate');

const normLines = (lines: { description: string; amount: string }[]) =>
  lines.map((l) => ({ description: l.description.trim(), amount: parseAmount(l.amount).toFixed(2) }));

/** Next issue date whose period has no invoice yet (this month or next). */
async function nextIssueDate(c: Context<Env>, s: typeof t.schedules.$inferSelect): Promise<string | null> {
  if (!s.active) return null;
  const today = todayInLjubljana(c.var.deps.now());
  const [, current] = candidatePeriods(today, s.dayOfMonth);
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  const next = candidatePeriods(m === 12 ? `${y + 1}-01-15` : `${y}-${String(m + 1).padStart(2, '0')}-15`, s.dayOfMonth)[1]!;
  const [exists] = await c.var.deps.db
    .select({ id: t.invoices.id })
    .from(t.invoices)
    .where(and(eq(t.invoices.scheduleId, s.id), eq(t.invoices.period, current!.period)));
  // Like the scheduler, never promise a date from before the schedule existed: that month is skipped.
  const beforeSchedule = current!.issueDate < todayInLjubljana(s.createdAt);
  return exists || beforeSchedule ? next.issueDate : current!.issueDate;
}

async function toView(c: Context<Env>, s: typeof t.schedules.$inferSelect) {
  const [client] = await c.var.deps.db.select({ name: t.clients.name }).from(t.clients).where(eq(t.clients.id, s.clientId));
  return {
    id: s.id,
    name: s.name,
    clientId: s.clientId,
    clientName: client?.name ?? '?',
    currency: s.currency,
    lines: s.lines,
    dayOfMonth: s.dayOfMonth,
    active: s.active,
    nextIssueDate: await nextIssueDate(c, s),
  };
}

export const schedulesRouter = router()
  .openapi(
    createRoute({
      method: 'get',
      path: '/schedules',
      tags: ['Schedules'],
      summary: 'List recurring invoice schedules',
      responses: { 200: jsonOk(z.object({ schedules: z.array(Schedule) })), ...errorResponses },
    }),
    async (c) => {
      const rows = await c.var.deps.db.select().from(t.schedules).orderBy(t.schedules.name);
      return c.json({ schedules: await Promise.all(rows.map((s) => toView(c, s))) }, 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/schedules',
      tags: ['Schedules'],
      summary: 'Create a recurring invoice schedule',
      request: jsonBody(ScheduleCreate),
      responses: { 201: jsonOk(Schedule, 'Created'), ...errorResponses },
    }),
    async (c) => {
      const body = c.req.valid('json');
      // A schedule mails its drafts to the business email and they can't be approved without the
      // details, so a new install fills those in first.
      const [profile] = await c.var.deps.db.select().from(t.businessProfile);
      const missing = profile ? missingBusinessDetails(profile) : [];
      if (!profile || missing.length > 0) {
        throw new DomainError(
          'profile_incomplete',
          `Fill in your business details in Settings before creating a schedule (missing: ${describeMissing(missing)})`,
        );
      }
      const [row] = await c.var.deps.db
        .insert(t.schedules)
        .values({ ...body, lines: normLines(body.lines) })
        .returning();
      return c.json(await toView(c, row!), 201);
    },
  )
  .openapi(
    createRoute({
      method: 'patch',
      path: '/schedules/{id}',
      tags: ['Schedules'],
      summary: 'Update a schedule (e.g. a new monthly amount); applies from the next draft on',
      request: { params: IdParam, ...jsonBody(ScheduleCreate.partial()) },
      responses: { 200: jsonOk(Schedule), ...errorResponses },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const [row] = await c.var.deps.db
        .update(t.schedules)
        .set({ ...body, ...(body.lines ? { lines: normLines(body.lines) } : {}), updatedAt: new Date() })
        .where(eq(t.schedules.id, c.req.valid('param').id))
        .returning();
      if (!row) throw notFound('Schedule');
      return c.json(await toView(c, row), 200);
    },
  )
  .openapi(
    createRoute({
      method: 'post',
      path: '/cron/run',
      tags: ['Schedules'],
      summary: 'Run the scheduler now (the scheduler itself, or a signed-in user). Idempotent.',
      description: 'In development and test environments only (never when deployed), an `X-Cron-Now` header sets the clock for the run.',
      responses: {
        200: jsonOk(
          z.object({
            created: z.array(z.object({ schedule: z.string(), period: z.string(), invoiceId: z.string() })),
            skipped: z.array(z.object({ schedule: z.string(), period: z.string(), reason: z.string() })),
            reminded: z.array(z.string()),
            readyMailed: z.array(z.string()),
            failed: z.array(
              z.object({
                step: z.string(),
                schedule: z.string().optional(),
                period: z.string().optional(),
                invoiceId: z.string().optional(),
                error: z.string(),
              }),
            ),
          }),
        ),
        ...errorResponses,
      },
    }),
    async (c) => {
      const { deps } = c.var;
      const at = c.req.header('X-Cron-Now');
      if (!at) return c.json(await runCron(deps), 200);
      if (deps.google?.mode === 'real') throw new ApiError('clock_override_refused', 'X-Cron-Now only works in development', 403);
      const now = new Date(at);
      if (Number.isNaN(now.getTime())) throw new ApiError('invalid_request', 'X-Cron-Now must be an ISO date-time', 400);
      return c.json(await runCron({ ...deps, now: () => now }), 200);
    },
  );
