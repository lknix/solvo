// Approval: number → snapshot → render → store → mail → sent. Each step is persisted before the next,
// so a retry after a failure resumes without burning a second number, storing twice or mailing twice.
import { DomainError, formatInvoiceNumber, todayInLjubljana } from '@invoices/core';
import { renderInvoicePdf } from '@invoices/invoice-doc/node';
import { eq, sql } from 'drizzle-orm';
import { type Actor, actorLabel, type Deps } from '../context.ts';
import * as t from '../db/schema.ts';
import { conflict } from '../errors.ts';
import { renderAccountantMail } from './accountant-mail.ts';
import { describeMissing, missingBusinessDetails } from './profile.ts';
import { docDataFor, loadInvoice, logEvent, viewOf, yearOf } from './repo.ts';

/** A "sending" claim younger than this blocks a concurrent approval of the same invoice. */
const CLAIM_TTL_MS = 5 * 60_000;

const pdfFilename = (clientKey: string, number: string) => `invoice_${clientKey}-${number}.pdf`;

export type ApproveOptions = {
  /** updatedAt of the version the user reviewed; a changed draft is refused (409 stale). */
  expectedUpdatedAt: string;
  /** After an ambiguous mail failure, send again only when the user confirms they checked. */
  confirmResend?: boolean;
};

export async function approveInvoice(id: string, actor: Actor, deps: Deps, opts: ApproveOptions) {
  const { db } = deps;
  const by = actorLabel(actor);
  const [profile] = await db.select().from(t.businessProfile);
  if (!profile?.accountantEmail) {
    throw new DomainError('no_recipient', "Set the accountant's email in Settings before approving");
  }

  // 1. Claim the invoice, assign its number and freeze the document (atomically, once).
  await db.transaction(async (tx) => {
    const inv = await loadInvoice(tx, id, { lock: true });
    if (inv.status === 'sent') throw conflict('already_sent', `Invoice ${inv.number} was already sent`);
    if (inv.updatedAt.toISOString() !== new Date(opts.expectedUpdatedAt).toISOString()) {
      throw conflict('stale', 'This invoice changed since you loaded it. Review the current version and approve again.');
    }
    const now = deps.now().getTime();
    if (inv.status === 'sending' && inv.sendingSince && now - inv.sendingSince.getTime() < CLAIM_TTL_MS) {
      throw conflict('approval_in_progress', 'This invoice is being sent right now');
    }
    if (inv.status === 'draft') {
      const year = yearOf(inv.issueDate);
      const [existing] = await tx.select().from(t.invoiceCounters).where(eq(t.invoiceCounters.year, year));
      if (!existing && year < Number(todayInLjubljana(deps.now()).slice(0, 4))) {
        // Earlier years were numbered outside the app; starting at 001 would duplicate a real number.
        throw new DomainError(
          'no_counter_for_year',
          `This invoice is dated ${inv.issueDate}, but the app has no ${year} numbering. Fix the date, or ask for the ${year} sequence to be set up.`,
        );
      }
      // Only before numbering: a retry of an already numbered invoice renders from its frozen snapshot.
      const missing = missingBusinessDetails(profile);
      if (missing.length > 0) {
        throw new DomainError(
          'profile_incomplete',
          `Fill in your business details in Settings before approving (missing: ${describeMissing(missing)})`,
        );
      }
      // Deployed, the PDF goes to Drive and the email through Gmail: without Google it would stop half-sent.
      if (deps.google?.mode === 'real') {
        const [connected] = await tx.select({ id: t.googleConnection.id }).from(t.googleConnection);
        if (!connected) {
          throw new DomainError(
            'google_not_connected',
            'Connect Google in Settings before approving: invoices are saved to Drive and sent from Gmail',
          );
        }
      }
      // ensure the document can be built (e.g. a payment account exists) before burning a number
      await docDataFor(tx, inv);
      if (!existing) await tx.insert(t.invoiceCounters).values({ year, last: 0 }).onConflictDoNothing();
      const [counter] = await tx
        .update(t.invoiceCounters)
        .set({ last: sql`${t.invoiceCounters.last} + 1` })
        .where(eq(t.invoiceCounters.year, year))
        .returning();
      const number = formatInvoiceNumber(counter!.last, year);
      const docSnapshot = await docDataFor(tx, { ...inv, number, status: 'sending' });
      await tx
        .update(t.invoices)
        .set({ status: 'sending', number, docSnapshot, approvedAt: deps.now(), sendingSince: deps.now(), updatedAt: deps.now() })
        .where(eq(t.invoices.id, id));
      await logEvent(tx, { invoiceId: id, actor: by, type: 'approved', diff: { number } });
    } else {
      await tx.update(t.invoices).set({ status: 'sending', sendingSince: deps.now() }).where(eq(t.invoices.id, id));
      await logEvent(tx, { invoiceId: id, actor: by, type: opts.confirmResend ? 'retry_confirmed' : 'retry' });
    }
  });

  try {
    let inv = await loadInvoice(db, id);
    const filename = pdfFilename(inv.clientSnapshot.key, inv.number!);
    const pdf = await renderInvoicePdf(await docDataFor(db, inv)); // from the snapshot

    // 2. Store (once).
    if (!inv.storageRef) {
      const year = String(yearOf(inv.issueDate));
      const place = profile.driveFolderId ? { folderId: profile.driveFolderId, yearFolders: profile.driveYearFolders } : undefined;
      const { ref, yearFolderId } = await deps.storage.put(Number(year), filename, pdf, place);
      if (place && yearFolderId && place.yearFolders[year] !== yearFolderId) {
        // remember the year folder (found or created), unless a different folder was chosen meanwhile
        await db
          .update(t.businessProfile)
          .set({ driveYearFolders: sql`${t.businessProfile.driveYearFolders} || jsonb_build_object(${year}::text, ${yearFolderId}::text)` })
          .where(eq(t.businessProfile.driveFolderId, place.folderId));
      }
      await db.update(t.invoices).set({ storageRef: ref }).where(eq(t.invoices.id, id));
      await logEvent(db, { invoiceId: id, actor: by, type: 'stored', diff: { ref } });
    }

    // 3. Mail (once). If a previous attempt may have gone out, never resend without confirmation.
    inv = await loadInvoice(db, id);
    if (!inv.mailMessageId) {
      if (inv.mailAttemptedAt && !opts.confirmResend) {
        throw conflict(
          'mail_outcome_unknown',
          `A previous attempt to email ${inv.number} may have gone out. Check your Sent folder; resend only if it isn't there.`,
        );
      }
      await db.update(t.invoices).set({ mailAttemptedAt: deps.now() }).where(eq(t.invoices.id, id));
      const { messageId } = await deps.mail.send({
        to: profile.accountantEmail,
        cc: profile.ccSelf ? profile.email : undefined,
        ...renderAccountantMail({ subject: profile.accountantMailSubject, body: profile.accountantMailBody }, inv, profile),
        attachments: [{ filename, content: pdf, contentType: 'application/pdf' }],
      });
      await db.update(t.invoices).set({ mailMessageId: messageId }).where(eq(t.invoices.id, id));
    }

    // 4. Done.
    await db
      .update(t.invoices)
      .set({ status: 'sent', sentAt: deps.now(), sendingSince: null, updatedAt: deps.now() })
      .where(eq(t.invoices.id, id));
    await logEvent(db, { invoiceId: id, actor: by, type: 'sent', diff: { to: profile.accountantEmail } });
  } catch (e) {
    await db.update(t.invoices).set({ status: 'failed', sendingSince: null }).where(eq(t.invoices.id, id));
    await logEvent(db, { invoiceId: id, actor: by, type: 'send_failed', diff: { error: (e as Error).message } });
    if (e instanceof DomainError) throw e;
    throw new DomainError('send_failed', `Sending failed: ${(e as Error).message}. Approve again to retry.`, 502);
  }

  return viewOf(db, await loadInvoice(db, id));
}
