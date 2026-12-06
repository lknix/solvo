# Behaviour contract

What the app must do and must never do, written from the outside: what the owner, an agent, the accountant
and the scheduler can see. It says nothing about how the app works inside. Each scenario has an ID; the
black-box test suite names its tests after these IDs, so a failing test points at a broken promise.

**Status:** agreed with the owner on 2026-11-01.

## Who and what is involved

| Actor                   | Sees the app through                                                |
| ----------------------- | ------------------------------------------------------------------- |
| **The owner**           | the web app, on a desktop or a phone, signed in with Google         |
| **Agent** (Claude Code) | the HTTP API with an API token                                      |
| **Accountant**          | email only: one message per approved invoice, with the PDF attached |
| **Scheduler**           | a timed call to the app (hourly)                                    |
| **Drive**               | the folder where approved PDFs appear                               |
| **Anyone else**         | the public web address; they must see nothing                       |

**Devices the contract holds on:** all of them. Tested on desktop Chrome, Firefox and Safari, and phone Chrome (Android) and Safari (iPhone).
Every scenario marked 📱 must also pass on both phones.

**Where the tests run:** a local copy of the production build (the same container image that is deployed), end to end, with local mail and storage. Nothing real is sent.

**How black-box tests observe the app:** only through the browser screen, the API (as an agent with a token),
the accountant's and the owner's inboxes, the files in the Drive folder, and files downloaded from the screen.
Never the database, logs or source code.

---

## 1. Signing in and privacy

| ID        | Given / When                                                           | Then (must)                                                                  | Must not                                   |
| --------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------ |
| AUTH-1 📱 | Someone opens the app without being signed in                          | sees only the sign-in page                                                   | see any invoice, client, amount or setting |
| AUTH-2    | The owner signs in with their Google account                           | lands on the invoice list                                                    |                                            |
| AUTH-3    | Someone signs in with any other Google account                         | is refused with a clear message                                              | get in, or see any data                    |
| AUTH-4    | Anyone calls the API without a token, or with a revoked or made-up one | gets "not authenticated"                                                     | receive any data                           |
| AUTH-5    | The owner signs out                                                    | is back on the sign-in page; going back in the browser shows nothing private |                                            |
| AUTH-6    | Anyone opens the privacy page                                          | can read it without signing in                                               |                                            |

## 2. Invoice list (home)

| ID        | Given / When                             | Then (must)                                                                                                                                                                                         | Must not                   |
| --------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| LIST-1 📱 | The owner opens the app                  | sees every invoice with number, client, date, amount, EUR amount and status (Draft / Sent / Failed): first the ones needing attention (drafts, failed), then the sent ones, each group newest first |                            |
| LIST-2    | There are imported 2026 invoices 001–009 | they show as Sent with their original amounts and EUR values                                                                                                                                        | be editable or re-sendable |
| LIST-3    | The owner looks at the year summary      | the total EUR and the sent count equal the sum of the Sent rows; the next number shown is the one the next approval will get                                                                        | count drafts as income     |
| LIST-4    | A draft is waiting                       | it stands out and links to its review screen                                                                                                                                                        |                            |

## 3. Creating and editing drafts

| ID         | Given / When                                                               | Then (must)                                                                                                                   | Must not                                      |
| ---------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| DRAFT-1 📱 | The owner creates a new invoice for a client                               | a draft opens with the client's default line, currency, today's date, the due date (date + due days) and a provisional number | get a real number yet                         |
| DRAFT-2    | An agent creates a draft through the API                                   | the reply contains the total, EUR total, rate and provisional number; the draft appears in the owner's list                   |                                               |
| DRAFT-3 📱 | The owner or an agent adds, edits or removes a line                        | the total, EUR amount and preview update; the change appears in "What changed" with who made it                               |                                               |
| DRAFT-4    | An amount is typed as `10,000.00`, `10000` or `10000.5`                    | it is accepted exactly, to the cent                                                                                           | lose or round cents; use floating-point maths |
| DRAFT-5    | An amount is ambiguous, like `1.000,00`, or not a number                   | it is refused with a clear message                                                                                            | be guessed                                    |
| DRAFT-6    | The invoice date changes                                                   | the completed, due and exchange dates follow unless they were set by hand                                                     |                                               |
| DRAFT-7    | The owner deletes a draft                                                  | it disappears; no number is used up                                                                                           | leave a gap in the numbering                  |
| DRAFT-8    | Two people edit the same draft (the owner on screen, an agent via the API) | the later approval sees the latest version, or is told the draft changed                                                      | approve a version the owner didn't see        |
| DRAFT-9    | A client is inactive or has no address                                     | a draft for it is refused with a clear reason                                                                                 |                                               |

## 4. Exchange rate (EUR)

| ID        | Given / When                                  | Then (must)                                                                                                                                 | Must not                              |
| --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| RATE-1 📱 | A USD invoice is on screen                    | the green box shows the EUR amount, the ECB rate, its date, the calculation (amount ÷ rate = EUR, rounded half-up) and a link to the source |                                       |
| RATE-2    | The exchange date is a weekend or ECB holiday | a clear "no ECB rate for that day" error                                                                                                    | silently use another day's rate       |
| RATE-3    | The invoice is in EUR                         | no conversion is shown or printed                                                                                                           |                                       |
| RATE-4    | The PDF's legal note                          | states the same EUR amount as the screen                                                                                                    | differ from the screen by even a cent |

## 5. PDF preview and the invoice document

| ID       | Given / When                  | Then (must)                                                                                                                                    | Must not                                               |
| -------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| PDF-1 📱 | The owner opens a draft       | the preview shows the invoice exactly as it will be sent: one US Letter page, the "(draft)" marker and watermark                               | show an error, a blank box, or ask to install anything |
| PDF-2 📱 | The draft changes             | the preview updates within a few seconds                                                                                                       | show the old version                                   |
| PDF-3 📱 | The owner taps "Download PDF" | a valid PDF file downloads                                                                                                                     |                                                        |
| PDF-4    | An invoice is sent            | its PDF has the real number and no draft marker or watermark                                                                                   |                                                        |
| PDF-5    | Any invoice                   | the document has the business details, client block, dates (YYYY/MM/DD), lines, total, payment account, legal note with EUR, signature, footer |                                                        |

> **Known broken (2026-11-01):** PDF-1 and PDF-2 fail on the owner's phone: "Preview failed (Setting up fake worker failed: Failed to fetch dynamically imported module …)".

## 6. Approving and sending

| ID        | Given / When                                               | Then (must)                                                                                                                                                                                                                                             | Must not                                      |
| --------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| SEND-1 📱 | The owner taps "Approve & send" and confirms               | the invoice gets the next number (e.g. 010-2026), becomes Sent, and the screen says where it went                                                                                                                                                       |                                               |
| SEND-2    | …at the same time                                          | every accountant address gets one email with the PDF attached, in Slovenian by default (subject `Račun <number> – Ana Novak s.p.`, amounts like `USD 12.345,67 = EUR 11.050,55`, dates like `30. 10. 2026`); the owner is in CC when that setting is on |                                               |
| SEND-3    | …at the same time                                          | the PDF appears in Drive under `<folder>/<year>/invoice_<client>-<number>.pdf`                                                                                                                                                                          |                                               |
| SEND-4    | The owner cancels the confirmation                         | nothing happens                                                                                                                                                                                                                                         | number, send or store anything                |
| SEND-5    | An agent tries to approve                                  | it is refused                                                                                                                                                                                                                                           | send anything, ever (the most important rule) |
| SEND-6    | The owner approves twice (double click, two tabs)          | exactly one email, one PDF, one number                                                                                                                                                                                                                  | send twice                                    |
| SEND-7    | Two drafts are approved at the same moment                 | they get consecutive numbers                                                                                                                                                                                                                            | share a number or skip one                    |
| SEND-8    | Sending the email fails                                    | the invoice shows Failed, keeps its number, and offers retry                                                                                                                                                                                            | lose the number or store the PDF twice        |
| SEND-9    | Retrying after a failure where the email may have gone out | The owner is asked to check their Sent folder first                                                                                                                                                                                                     | resend without their confirmation             |
| SEND-10   | No accountant email is set                                 | approval is refused with a clear reason                                                                                                                                                                                                                 | number the invoice                            |
| SEND-11   | No payment account matches the currency                    | approval is refused with a clear reason                                                                                                                                                                                                                 |                                               |
| SEND-12   | Google isn't connected (deployed app)                      | approval is refused before it gets a number, with a link to Settings                                                                                                                                                                                    | number it, or store or send anything          |
| SEND-13   | An invoice is Sent                                         | it can't be edited, deleted or re-approved, by the owner or an agent                                                                                                                                                                                    | change a sent invoice                         |
| SEND-14   | The owner's review screen                                  | shows, before approving, exactly who receives the email and where the PDF goes                                                                                                                                                                          |                                               |

## 7. Monthly schedule (automatic drafts)

| ID       | Given / When                                                                                                                                  | Then (must)                                                                                                                                           | Must not                                                                                       |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| SCHED-1  | Acme monthly, day 30                                                                                                                          | on the 30th (or the month's last day, moved back to the previous ECB working day) after 16:30 Ljubljana time, one draft is created at that day's rate | before the rate is published                                                                   |
| SCHED-2  | …at the same time                                                                                                                             | The owner gets an "Invoice ready for approval" email with the amount, EUR and a link to the draft                                                     |                                                                                                |
| SCHED-3  | The scheduler runs many times that day                                                                                                        | still only one draft and one email                                                                                                                    |                                                                                                |
| SCHED-4  | The app was down on the day                                                                                                                   | the missed draft is created on the next run (up to a month late)                                                                                      |                                                                                                |
| SCHED-5  | A draft is still waiting after 3 working days (Mon–Fri, not counting Slovenian public holidays; e.g. created Fri 30 Oct → reminder Wed 4 Nov) | The owner gets one reminder, on a working day, during the working day (08:00–18:00 Ljubljana)                                                         | arrive on a weekend or public holiday; repeat; arrive after they approved or deleted the draft |
| SCHED-6  | The owner changes the schedule's amount                                                                                                       | the next draft uses it; existing drafts don't change                                                                                                  |                                                                                                |
| SCHED-7  | A schedule is paused                                                                                                                          | it creates nothing                                                                                                                                    |                                                                                                |
| SCHED-8  | The scheduler is called without its secret                                                                                                    | it is refused                                                                                                                                         | create anything                                                                                |
| SCHED-9  | The scheduler never sends to the accountant                                                                                                   |                                                                                                                                                       | approve or send anything                                                                       |
| SCHED-10 | The owner creates a schedule in the app (name, client, line, amount, currency, day)                                                           | it appears with its amount and next issue date; the client's currency and default line are filled in                                                  |                                                                                                |
| SCHED-11 | The owner gives a schedule several lines, or removes one                                                                                      | its drafts carry every line and their total; a removed line is left out from the next draft                                                           | leave a schedule with no lines                                                                 |

## 8. Clients

| ID       | Given / When                                   | Then (must)                                                                        | Must not                     |
| -------- | ---------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------- |
| CLIENT-1 | The owner or an agent adds a client            | it appears with its key, name, address, currency and default line                  | accept a duplicate key       |
| CLIENT-2 | A client's address changes                     | new drafts use the new address                                                     | change already-sent invoices |
| CLIENT-3 | A client is deactivated                        | it can't get new drafts; its old invoices stay                                     |                              |
| CLIENT-4 | The owner picks a payment account for a client | that client's invoices print it; other clients keep the account for their currency |                              |

## 9. Settings

| ID     | Given / When                                                            | Then (must)                                                                                   | Must not                      |
| ------ | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- |
| SET-1  | The owner sets one or more accountant addresses (comma-separated)       | they are saved and each gets invoices                                                         | accept a mistyped address     |
| SET-2  | The owner turns "CC me" on or off                                       | the next email follows it                                                                     |                               |
| SET-3  | The owner connects Google                                               | Settings shows "Connected as owner@example.com"                                               |                               |
| SET-4  | Someone connects a different Google account                             | it is refused                                                                                 |                               |
| SET-5  | The owner chooses a Drive folder (e.g. SP)                              | PDFs go to `SP/<year>`; Settings shows where                                                  |                               |
| SET-6  | The app can't see this year's folder in it                              | Settings says so and lets the owner choose it                                                 | create a second `2026` folder |
| SET-7  | The owner picks a year folder, or a non-year folder, in the wrong place | it is refused with a clear reason                                                             |                               |
| SET-8  | The owner goes back to the app's own folder                             | PDFs go to `Invoices/<year>` again                                                            |                               |
| SET-9  | The owner creates an API token                                          | it is shown once, works right away, and never shown again                                     |                               |
| SET-10 | The owner revokes a token                                               | it stops working immediately                                                                  |                               |
| SET-11 | An agent tries to change settings, Drive folder or tokens               | it is refused                                                                                 |                               |
| SET-13 | The owner edits the email subject and message in Settings               | the next invoice email uses their wording with the invoice's details filled in                | send an empty email           |
| SET-12 | Payment accounts                                                        | can be added and edited; invoices use the client's own account, else the one for the currency |                               |

## 10. Agents (API)

| ID    | Given / When                       | Then (must)                                                                      | Must not                             |
| ----- | ---------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------ |
| API-1 | An agent reads the API description | it is available without a token and enough to work with                          |                                      |
| API-2 | Every agent write                  | returns the resulting invoice with total, EUR total, rate and provisional number |                                      |
| API-3 | Every agent action                 | is shown on the review screen with the token's name                              |                                      |
| API-4 | Errors                             | come back as a code plus a human-readable message                                | expose internals (stack traces, SQL) |

## 11. Whole app, every device

| ID      | Then (must)                                                                                 | Must not                  |
| ------- | ------------------------------------------------------------------------------------------- | ------------------------- |
| UX-1 📱 | Every page is usable at phone width: menu reachable, nothing cut off, no sideways scrolling |                           |
| UX-2    | Light and dark mode both readable                                                           |                           |
| UX-3    | Every error shown to the owner says what happened and what to do                            | show raw technical errors |
| UX-4    | Reloading any page keeps you where you were                                                 |                           |
| UX-5 📱 | Pages load in under 3 seconds on a phone connection                                         |                           |
| UX-6    | The privacy page (Google checks it) names the operator, their address and contact email     | show placeholders         |
| UX-7    | The browser tab and home-screen bookmarks show the Solvo icon; the logo leads home          | show a broken image       |

---

## 12. A new install

Someone deploys the app for their own business: the same image, an empty database.

| ID      | Given / When                                                                                                                                                           | Then (must)                                                                                                                   | Must not                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| SETUP-1 | The owner signs in to a new install                                                                                                                                    | the home page lists what to set up (business details, payment account, accountant, a client), each linking to where it's done | show demo data or anyone else's business |
| SETUP-2 | The owner approves, or creates a schedule, before every business detail the invoice prints is filled in (names, addresses, VAT ID, registration no., email, signatory) | it is refused, naming what is missing                                                                                         | number, store or send the invoice        |
| SETUP-3 | Everything is set up                                                                                                                                                   | the checklist goes away, and the first approved invoice of the year is 001                                                    |                                          |

## Decisions (2026-11-01)

- Every system: Android, iPhone and desktop browsers.
- Black-box tests run end to end against a local copy of the production build.
- SCHED-1 date rule (day 30, moved back to the previous working day) stays.
- SCHED-5: the reminder counts working days, not calendar days.
- Paid-bills batches (`racun_26-…`) are not in scope yet.
