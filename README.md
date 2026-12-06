<img src="apps/web/public/favicon.svg" alt="" width="64" height="64">

# Solvo

[![CI](https://github.com/lknix/solvo/actions/workflows/ci.yml/badge.svg)](https://github.com/lknix/solvo/actions/workflows/ci.yml)
[![CodeQL](https://github.com/lknix/solvo/actions/workflows/codeql.yml/badge.svg)](https://github.com/lknix/solvo/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/lknix/solvo/badge)](https://scorecard.dev/viewer/?uri=github.com/lknix/solvo)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/17531/badge)](https://www.bestpractices.dev/projects/17531)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Image: distroless, scanned](https://img.shields.io/badge/image-distroless%2C%20grype--scanned-2ea44f)
![Dependencies: ≥ 10 days old](https://img.shields.io/badge/dependencies-%E2%89%A5%2010%20days%20old-2ea44f)

A small, single-owner invoicing app for a Slovenian sole proprietor (_s.p._) who invoices foreign clients.
The name: it sounds like _solo_ (one owner), and in Latin _solvo_ means "I settle a debt".

- **Monthly invoices draft themselves** on a schedule (day 30, or the ECB working day before), after the
  ECB publishes that day's rate.
- **USD/GBP/CHF → EUR** at the exact-day ECB reference rate, in decimal arithmetic, printed on the invoice.
- **Agents do the paperwork, the owner approves.** A documented HTTP API ([`AGENTS.md`](AGENTS.md)) lets
  Claude Code or any agent draft and edit invoices; only a signed-in human can approve and send.
- **Approve once** and it's numbered (gap-free `NNN-YYYY`), rendered to PDF, saved in Google Drive and
  emailed from the owner's Gmail to the accountant, safely retryable at every step.

<p align="center">
  <img src="docs/screenshots/review.png" alt="Reviewing a draft: line items, the EUR conversion with the ECB rate, and the live PDF preview" width="820" />
</p>

<details>
<summary>More screenshots (all data is fictional)</summary>

| Invoices                                                                           | Dark mode                                                                                  |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| ![The year's invoices, drafts awaiting approval on top](docs/screenshots/home.png) | ![The same list in dark mode](docs/screenshots/home-dark.png)                              |
| **A sent invoice**                                                                 | **On a phone**                                                                             |
| ![A sent invoice: final, stored and emailed](docs/screenshots/review-sent.png)     | ![Reviewing a draft on a phone](docs/screenshots/review-mobile.png)                        |
| **Schedules**                                                                      | **Settings**                                                                               |
| ![Monthly schedules per client](docs/screenshots/schedules.png)                    | ![Delivery, business profile, payment accounts, API tokens](docs/screenshots/settings.png) |

Retake them with `pnpm screenshots` (a fresh dev database with the fictional demo data).

</details>

Running your own: [`docs/self-hosting.md`](docs/self-hosting.md), from a fresh clone to a working deployment,
including whether it fits your situation (one owner, Slovenian working days, EUR at the ECB rate).
How it fits together: [`docs/architecture.md`](docs/architecture.md). What each feature must and must not
do: [`docs/behaviour-contract.md`](docs/behaviour-contract.md).

## Quick start

Prerequisites: Node 22 (see `.nvmrc`), pnpm (via Corepack or [mise](https://mise.jdx.dev)), and Docker or
Podman for the local Supabase.

```sh
pnpm install                 # refuses any package released less than 10 days ago
cp .env.example .env         # works as is for dev mode
pnpm db:start                # local Supabase; Mailpit UI at http://127.0.0.1:54324
pnpm db:migrate && pnpm seed # fictional demo data; skip `seed` to see a new install
pnpm dev                     # API on :8787 (docs at /api/docs), web on :5173
```

Sign in with the magic-link form as `owner@example.com` (the `ALLOWED_EMAIL`); the link arrives in Mailpit.
With `GOOGLE_MODE=dev` (the default) "sent" invoices go to Mailpit and PDFs to `.dev-storage/`, so nothing
leaves your machine.

Using Podman: point `DOCKER_HOST` at the Podman socket, e.g. in an untracked `mise.local.toml` (see `mise.toml`).

## Checks

| Command              | What it runs                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`         | Biome (lint + format), TypeScript (strict, incl. tests), knip, shellcheck, actionlint, zizmor, Terraform validate, gitleaks + TruffleHog, `pnpm audit --prod` |
| `pnpm test:coverage` | Unit and API tests with coverage thresholds (needs `pnpm db:start`)                                                                                           |
| `pnpm e2e`           | Dev end-to-end suite in Chromium (starts `pnpm dev` if it isn't running; resets the dev DB)                                                                   |
| `pnpm blackbox`      | The behaviour contract against the production image in five browsers (Podman or Docker)                                                                       |
| `pnpm scan:image`    | grype over the production image: fails on fixable high/critical vulnerabilities (CI: after black-box)                                                         |
| `pnpm screenshots`   | Retakes the README screenshots                                                                                                                                |
| `pnpm secrets`       | gitleaks and TruffleHog over the whole git history                                                                                                            |
| `pnpm format`        | Apply Biome formatting and safe fixes                                                                                                                         |

Git hooks (lefthook, installed by `pnpm install`) run Biome, the type check, shellcheck and gitleaks on
commit, and `pnpm check` on push. CI runs all of the above on every pull request, then scans the image the
black-box suite just tested. shellcheck, gitleaks, TruffleHog, actionlint, zizmor and grype run from their pinned
container images unless that exact version is installed. On the public repository GitHub also runs CodeQL,
dependency review (vulnerabilities and licences of new dependencies) and the OpenSSF Scorecard.

The production image is two-stage: the runtime is Google's distroless Node with only the bundled server,
its production dependencies, migrations, fonts and the web app (no shell, package manager or build tools),
running as a non-root user.

## Supply-chain rule

Every dependency must be at least 10 days past its release. `pnpm-workspace.yaml` enforces this with
`minimumReleaseAge: 14400`; Dependabot waits 10 days too; GitHub Actions are pinned to commits and the
checkers' container images to digests. Lifecycle scripts are blocked except for allow-listed packages (`allowBuilds`).

## Deploying

Follow [`docs/self-hosting.md`](docs/self-hosting.md): Supabase, the Google OAuth client, secrets,
then Terraform in `infra/` through `scripts/deploy.sh` (Cloud Run, the hourly scheduler, secret access, an optional domain, a budget alert), and the first sign-in. A
new install starts empty, and the home page lists what to set up before the first invoice.

## Google locally (real mode): Drive + Gmail

Dev mode needs none of this. For a real-Google dry run on your machine (for deploying, see the self-hosting guide):

1. In Google Cloud Console, create a project and enable the **Gmail API** and **Google Drive API**.
2. OAuth consent screen: External. Set **Publishing status: In production**. In _Testing_ mode, refresh tokens expire after 7 days and the monthly job breaks. The app stays unverified, so you'll click through Google's "unverified app" warning once; that's expected.
3. Create credentials: **OAuth client ID → Web application**. Authorised redirect URIs:
   - `http://localhost:8787/api/google/callback` (local)
   - `https://<deployed-domain>/api/google/callback` (later)
   - For Supabase Google sign-in also add `http://127.0.0.1:54321/auth/v1/callback`, and the hosted project's equivalent.
4. In `.env`: set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `TOKEN_ENC_KEY` (`openssl rand -base64 32`), `GOOGLE_MODE=real`. For a dry run, also set `DRIVE_ROOT=Invoices-dev` and your own address as the accountant email in Settings.
5. Sign-in with Google (instead of the magic link): set `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`/`_SECRET`, change `[auth.external.google] enabled = true` in `supabase/config.toml`, set `VITE_GOOGLE_ENABLED=true` and **`AUTH_REQUIRE_GOOGLE=true`** (the API then accepts only Google sign-in sessions, so an email sign-up claiming your address gets nothing), then restart Supabase. Before deploying, also disable email sign-ups in the hosted Supabase project.
6. In the app, open **Settings → Google → Connect** and consent with the account in `ALLOWED_EMAIL`. Any other account is refused.

Scopes: `drive.file` (the app only sees folders it created or that you picked in Google's Picker) and `gmail.send` (mail goes out from your own Gmail and appears in Sent).

PDFs go to `<folder>/<year>/`. Choose the folder in Settings → Drive folder (e.g. an existing folder of older invoices). If the app can't see that year's folder there, Settings asks you to choose it, so it never makes a second one; a missing year folder is created with that year's first invoice. With no folder chosen it uses its own `Invoices/<year>/`. The Picker needs a browser API key restricted to `picker.googleapis.com` and the app's URLs, plus the project number (`GOOGLE_PICKER_API_KEY` and `GOOGLE_PROJECT_NUMBER`); Terraform creates the key and sets both (`infra/`). The browser only ever gets a Drive-only access token for it.
