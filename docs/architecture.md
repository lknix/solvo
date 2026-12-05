# Architecture

Solvo is a single-owner invoicing app for a Slovenian sole proprietor (_s.p._) who bills foreign
clients in USD, GBP or CHF and must show the EUR equivalent at the ECB reference rate of the issue date.
A schedule drafts the monthly invoice, agents can prepare one-offs through the API, and nothing reaches
the accountant until the owner clicks **Approve**.

The behaviour every feature must (and must not) have is written down in
[`behaviour-contract.md`](behaviour-contract.md); the black-box suite in `blackbox/` tests exactly that.

## Principles

- **Approval is human.** API tokens can do everything except approve/send, change settings or manage
  tokens; those need a signed-in web session. The API enforces it, not the UI.
- **Money is exact.** Amounts are decimal strings end to end; `EUR = amount ÷ ECB rate`, rounded half-up to
  the cent. Never floating point.
- **Rates are exact-day.** Weekends and TARGET holidays have no ECB rate; the API says so
  (`422 no_ecb_rate`) and never silently uses another day.
- **Numbers are gap-free.** `NNN-YYYY`, assigned atomically at approval from a per-year counter, so deleted
  drafts never burn a number.
- **Sent is final.** A sent invoice is immutable for everyone; corrections are new invoices.
- **Every step is idempotent.** Approval is number → snapshot → render → store → mail → sent, each step
  persisted before the next, so a retry after a crash never mails twice or uses a second number.
- **Supply chain:** every dependency, action and image is at least 10 days old when adopted
  (`minimumReleaseAge` in `pnpm-workspace.yaml`, Dependabot cooldown, pinned digests).

## Components

| Path                   | What                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `packages/core`        | Pure domain logic: money parsing and conversion, ECB client, business-day calendars, numbering         |
| `packages/invoice-doc` | The invoice layout (react-pdf, US Letter, one page), rendered to PDF on the server                     |
| `apps/api`             | Hono + zod-openapi + Drizzle. The only component that touches the database, Gmail or Drive             |
| `apps/web`             | React SPA (Vite, TanStack Router/Query, Tailwind). Talks only to the API; previews the PDF with pdf.js |
| `supabase/`            | Local Supabase (Postgres, Auth, Mailpit) for development and tests                                     |

In production one Node process (`Dockerfile`) serves the API under `/api` and the built web app for
everything else, on Google Cloud Run with a Supabase Postgres database. Cloud Scheduler calls
`POST /api/cron/run` hourly.

## Data

- **Business profile** (one row, created empty by a migration and filled in from Settings): what every
  invoice prints about the issuer, the accountant's address(es), the accountant email template. Approval
  refuses while the essentials (name, address, email, signatory) are missing.
- **Clients**, **payment accounts** (per currency, or overridden per client), **schedules**
  (day _D_ of each month, capped at month end, rolled back to the previous ECB working day).
- **Invoices** with their lines, a client snapshot and a rate snapshot (so later edits never change an
  issued invoice), plus an append-only **event log** of who changed what (web user, `agent:<token>`, cron).
- **API tokens** (hashed) and the **Google connection** (refresh token encrypted at rest).

## Flows

**Scheduler (hourly).** From 16:30 Ljubljana time (after the ECB publishes) it creates each active
schedule's draft for the current period, and any missed earlier period since the schedule existed, then
emails the owner an "Invoice ready" link. A draft still waiting after 3 Slovenian working days gets one
reminder, sent on a working day between 08:00 and 18:00.

**Approval.** The review screen shows exactly who will receive the invoice and where the PDF will be
stored. Approve checks the version the owner saw (`expectedUpdatedAt`), assigns the number, renders the
PDF, stores it in Drive under `<folder>/<year>/`, mails it from the owner's Gmail to the accountant
(optionally CC the owner), and marks it sent.

**Transports.** Mail and storage are interfaces. `GOOGLE_MODE=dev` uses Mailpit and a local folder, so
nothing leaves the machine; `GOOGLE_MODE=real` uses the Gmail API (`gmail.send`) and Drive (`drive.file`:
the app only sees what it created or what the owner picked in Google's Picker).

## Tests

| Suite                          | Runs against                                                                                              | Command              |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- | -------------------- |
| Unit + API (coverage gated)    | Pure code and the API on a throwaway Postgres DB                                                          | `pnpm test:coverage` |
| Dev end-to-end                 | The dev servers, real ECB, Chromium                                                                       | `pnpm e2e`           |
| Black-box (behaviour contract) | The production image with stand-in ECB, Mailpit and Drive; desktop Chrome/Firefox/Safari, Android, iPhone | `pnpm blackbox`      |
