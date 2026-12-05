import type { RateSnapshot } from '@invoices/core';
import type { InvoiceDocData } from '@invoices/invoice-doc';
import { sql } from 'drizzle-orm';
import { boolean, date, integer, jsonb, numeric, pgEnum, pgTable, serial, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { DEFAULT_ACCOUNTANT_BODY, DEFAULT_ACCOUNTANT_SUBJECT } from '../invoices/accountant-mail.ts';

export const currencyEnum = pgEnum('currency', ['USD', 'GBP', 'CHF', 'EUR']);
export const invoiceStatus = pgEnum('invoice_status', ['draft', 'sending', 'sent', 'failed']);

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
};

/** Exactly one row (id = 1): the owner's s.p. details printed on every invoice. */
export const businessProfile = pgTable('business_profile', {
  id: integer('id').primaryKey().default(1),
  legalName: text('legal_name').notNull(),
  shortName: text('short_name').notNull(),
  addressLines: jsonb('address_lines').$type<string[]>().notNull(),
  footerAddress: text('footer_address').notNull(),
  vatId: text('vat_id').notNull(),
  registrationNo: text('registration_no').notNull(),
  email: text('email').notNull(),
  signatoryName: text('signatory_name').notNull(),
  signatoryTitle: text('signatory_title').notNull(),
  /** data:image/png;base64,… — never committed to git, uploaded via Settings or seeded from .dev-assets. */
  signaturePng: text('signature_png'),
  dueDays: integer('due_days').notNull().default(5),
  accountantEmail: text('accountant_email'),
  ccSelf: boolean('cc_self').notNull().default(true),
  /** The email that carries each approved invoice; {placeholders} are filled in (see invoices/accountant-mail.ts). */
  accountantMailSubject: text('accountant_mail_subject').notNull().default(DEFAULT_ACCOUNTANT_SUBJECT),
  accountantMailBody: text('accountant_mail_body').notNull().default(DEFAULT_ACCOUNTANT_BODY),
  /** Drive folder chosen in Settings (e.g. "SP"); PDFs go to <folder>/<year>. Null: the app's own "Invoices" folder. */
  driveFolderId: text('drive_folder_id'),
  driveFolderName: text('drive_folder_name'),
  /** Year folders inside it, by year ("2026" → folder id): found, chosen, or created by the app. */
  driveYearFolders: jsonb('drive_year_folders').$type<Record<string, string>>().notNull().default({}),
  ...timestamps,
});

export const paymentAccounts = pgTable('payment_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  label: text('label').notNull(),
  currency: currencyEnum('currency').notNull(),
  intro: text('intro').notNull(),
  accountHolder: text('account_holder').notNull(),
  accountNumber: text('account_number').notNull(),
  routingNumber: text('routing_number'),
  bic: text('bic'),
  ...timestamps,
});

export const REVERSE_CHARGE_NOTE =
  'Reverse Charge - VAT exempt under Article 44 Directive. The amount above equals {eur} EUR based on the conversion rate provided by the ECB.';

export const clients = pgTable('clients', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  addressLines: jsonb('address_lines').$type<string[]>().notNull(),
  defaultCurrency: currencyEnum('default_currency').notNull().default('USD'),
  defaultLineDescription: text('default_line_description').notNull(),
  legalNote: text('legal_note').notNull().default(REVERSE_CHARGE_NOTE),
  paymentAccountId: uuid('payment_account_id').references(() => paymentAccounts.id),
  active: boolean('active').notNull().default(true),
  ...timestamps,
});

export type ClientSnapshot = { key: string; name: string; addressLines: string[]; legalNote: string };
export type LineItem = { description: string; amount: string };

export const schedules = pgTable('schedules', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  clientId: uuid('client_id')
    .notNull()
    .references(() => clients.id),
  currency: currencyEnum('currency').notNull(),
  lines: jsonb('lines').$type<LineItem[]>().notNull(),
  dayOfMonth: integer('day_of_month').notNull().default(30),
  active: boolean('active').notNull().default(true),
  autoSend: boolean('auto_send').notNull().default(false),
  ...timestamps,
});

export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    status: invoiceStatus('status').notNull().default('draft'),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    clientSnapshot: jsonb('client_snapshot').$type<ClientSnapshot>().notNull(),
    currency: currencyEnum('currency').notNull(),
    issueDate: date('issue_date').notNull(),
    completedDate: date('completed_date').notNull(),
    dueDate: date('due_date').notNull(),
    exchangeDate: date('exchange_date').notNull(),
    /** null only for EUR invoices */
    rate: jsonb('rate').$type<RateSnapshot>(),
    total: numeric('total', { precision: 14, scale: 2 }).notNull(),
    eurTotal: numeric('eur_total', { precision: 14, scale: 2 }).notNull(),
    /** "010-2026"; assigned at approval only */
    number: text('number').unique(),
    origin: text('origin').notNull(),
    scheduleId: uuid('schedule_id').references(() => schedules.id),
    /** "YYYY-MM" — the schedule period this draft belongs to */
    period: text('period'),
    storageRef: text('storage_ref'),
    mailMessageId: text('mail_message_id'),
    /** set just before the accountant mail is handed to the transport; with no messageId the outcome is unknown */
    mailAttemptedAt: timestamp('mail_attempted_at', { withTimezone: true }),
    /** the exact document data issued at approval; sent invoices always render from this */
    docSnapshot: jsonb('doc_snapshot').$type<InvoiceDocData>(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
    /** set while an approval is delivering; a recent value blocks a concurrent second approval */
    sendingSince: timestamp('sending_since', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('invoices_schedule_period').on(t.scheduleId, t.period).where(sql`${t.scheduleId} is not null`)],
);

export const invoiceLines = pgTable('invoice_lines', {
  id: uuid('id').primaryKey().defaultRandom(),
  invoiceId: uuid('invoice_id')
    .notNull()
    .references(() => invoices.id, { onDelete: 'cascade' }),
  position: integer('position').notNull(),
  description: text('description').notNull(),
  amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
});

export const invoiceCounters = pgTable('invoice_counters', {
  year: integer('year').primaryKey(),
  last: integer('last').notNull(),
});

/** Append-only audit log. */
export const events = pgTable('events', {
  id: serial('id').primaryKey(),
  invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
  actor: text('actor').notNull(),
  type: text('type').notNull(),
  diff: jsonb('diff').$type<Record<string, unknown>>(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

export const apiTokens = pgTable('api_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  hash: text('hash').notNull().unique(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Exactly one row (id = 1) once Google is connected. */
export const googleConnection = pgTable('google_connection', {
  id: integer('id').primaryKey().default(1),
  email: text('email').notNull(),
  scopes: text('scopes').notNull(),
  refreshTokenEnc: text('refresh_token_enc').notNull(),
  connectedAt: timestamp('connected_at', { withTimezone: true }).notNull().defaultNow(),
});
