// The scheduler's job, safe to call any number of times (hourly in production).
import { DomainError, formatAmount, reminderDue, scheduledIssueDate, timeInLjubljana, todayInLjubljana } from '@invoices/core';
import Decimal from 'decimal.js';
import { and, eq, like, sql } from 'drizzle-orm';
import type { Deps } from '../context.ts';
import * as t from '../db/schema.ts';
import { composeDraft } from '../invoices/compose.ts';
import { insertDraft, logEvent } from '../invoices/repo.ts';
import { isUniqueViolation } from '../routes/util.ts';

/** ECB reference rates are published around 16:00 CET; don't try before this local time. */
const RATE_READY_AFTER = '16:30';

type Period = { period: string; issueDate: string };

/** This month's and last month's scheduled issue dates (last month = catch-up after downtime). */
export function candidatePeriods(today: string, dayOfMonth: number): Period[] {
  const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const prev = m === 1 ? [y - 1, 12] : [y, m - 1];
  return [prev, [y, m]].map(([yy, mm]) => ({
    period: `${yy}-${String(mm).padStart(2, '0')}`,
    issueDate: scheduledIssueDate(yy!, mm!, dayOfMonth),
  }));
}

export type CronResult = {
  created: { schedule: string; period: string; invoiceId: string }[];
  skipped: { schedule: string; period: string; reason: string }[];
  reminded: string[];
  readyMailed: string[];
  /** Failures are reported, never fatal for the rest of the run; the next run retries. */
  failed: { step: 'create' | 'ready_mail' | 'reminder'; schedule?: string; period?: string; invoiceId?: string; error: string }[];
};

export async function runCron(deps: Deps): Promise<CronResult> {
  const { db } = deps;
  const now = deps.now();
  const today = todayInLjubljana(now);
  const time = timeInLjubljana(now);
  const result: CronResult = { created: [], skipped: [], reminded: [], readyMailed: [], failed: [] };
  const [profile] = await db.select().from(t.businessProfile);
  if (!profile) return result;

  const active = await db
    .select({ s: t.schedules, c: t.clients })
    .from(t.schedules)
    .innerJoin(t.clients, eq(t.clients.id, t.schedules.clientId))
    .where(eq(t.schedules.active, true));

  // 1. Create due drafts.
  for (const { s, c } of active) {
    for (const { period, issueDate } of candidatePeriods(today, s.dayOfMonth)) {
      if (issueDate > today || (issueDate === today && time < RATE_READY_AFTER)) continue;
      // A schedule never back-fills periods from before it existed (those were invoiced elsewhere).
      if (issueDate < todayInLjubljana(s.createdAt)) continue;
      if (await periodHandled(deps, s.id, period)) continue;
      try {
        const draft = await composeDraft(
          { currency: s.currency, issueDate, lines: s.lines },
          { client: c, dueDays: profile.dueDays, today, ecb: deps.ecb },
        );
        const id = await db.transaction(async (tx) => {
          const newId = await insertDraft(tx, draft, { origin: `schedule:${s.id}`, now, scheduleId: s.id, period });
          await logEvent(tx, { invoiceId: newId, actor: 'cron', type: 'created', diff: { schedule: s.name, period } });
          return newId;
        });
        result.created.push({ schedule: s.name, period, invoiceId: id });
      } catch (e) {
        if (isUniqueViolation(e)) continue; // another run created it concurrently
        if (e instanceof DomainError && e.code === 'no_ecb_rate') {
          result.skipped.push({ schedule: s.name, period, reason: 'no_ecb_rate' });
          continue;
        }
        result.failed.push({ step: 'create', schedule: s.name, period, error: (e as Error).message });
      }
    }
  }

  // 2. "Ready for approval" mail for every scheduled draft that hasn't had one (retried each run).
  const unannounced = await db
    .select()
    .from(t.invoices)
    .where(
      and(
        eq(t.invoices.status, 'draft'),
        like(t.invoices.origin, 'schedule:%'),
        sql`not exists (select 1 from ${t.events} e where e.invoice_id = ${t.invoices.id} and e.type = 'ready_mailed')`,
      ),
    );
  for (const inv of unannounced) {
    try {
      await deps.mail.send({
        to: profile.email,
        subject: `Invoice ready for approval: ${inv.clientSnapshot.name} – ${money(inv.currency, inv.total)}${inv.rate ? ` = ${money('EUR', inv.eurTotal)}` : ''}`,
        text: readyText(deps.config.appUrl, inv.id, inv.clientSnapshot.name, inv),
        attachments: [],
      });
      await logEvent(db, { invoiceId: inv.id, actor: 'cron', type: 'ready_mailed' });
      result.readyMailed.push(inv.id);
    } catch (e) {
      result.failed.push({ step: 'ready_mail', invoiceId: inv.id, error: (e as Error).message });
    }
  }

  // 3. One reminder for scheduled drafts still waiting after 3 working days (sent on a working day, in working hours).
  const waiting = await db
    .select()
    .from(t.invoices)
    .where(
      and(
        eq(t.invoices.status, 'draft'),
        like(t.invoices.origin, 'schedule:%'),
        sql`not exists (select 1 from ${t.events} e where e.invoice_id = ${t.invoices.id} and e.type = 'reminded')`,
      ),
    );
  for (const inv of waiting.filter((i) => reminderDue(i.createdAt, now))) {
    try {
      await deps.mail.send({
        to: profile.email,
        subject: `Reminder: invoice for ${inv.clientSnapshot.name} is waiting for approval`,
        text: `The ${money(inv.currency, inv.total)} invoice for ${inv.clientSnapshot.name} dated ${inv.issueDate} is still a draft.\n\nReview and approve: ${deps.config.appUrl}/invoices/${inv.id}\n`,
        attachments: [],
      });
      await logEvent(db, { invoiceId: inv.id, actor: 'cron', type: 'reminded' });
      result.reminded.push(inv.id);
    } catch (e) {
      result.failed.push({ step: 'reminder', invoiceId: inv.id, error: (e as Error).message });
    }
  }
  return result;
}

/** A period is handled once a draft exists for it, or a draft for it was deliberately deleted. */
async function periodHandled(deps: Deps, scheduleId: string, period: string): Promise<boolean> {
  const [inv] = await deps.db
    .select({ id: t.invoices.id })
    .from(t.invoices)
    .where(and(eq(t.invoices.scheduleId, scheduleId), eq(t.invoices.period, period)));
  if (inv) return true;
  const [deleted] = await deps.db
    .select({ id: t.events.id })
    .from(t.events)
    .where(
      and(
        eq(t.events.type, 'draft_deleted'),
        sql`${t.events.diff}->>'scheduleId' = ${scheduleId}`,
        sql`${t.events.diff}->>'period' = ${period}`,
      ),
    );
  return Boolean(deleted);
}

const money = (ccy: string, amount: string) => `${ccy} ${formatAmount(new Decimal(amount))}`;

function readyText(
  appUrl: string,
  id: string,
  client: string,
  d: { currency: string; total: string; eurTotal: string; issueDate: string; rate: { ecbRate: string } | null },
) {
  return [
    `A new invoice for ${client} is ready for your approval.`,
    '',
    `Date: ${d.issueDate}`,
    `Total: ${money(d.currency, d.total)}${d.rate ? ` = ${money('EUR', d.eurTotal)} (ECB ${d.rate.ecbRate})` : ''}`,
    '',
    `Review and approve: ${appUrl}/invoices/${id}`,
    '',
  ].join('\n');
}
