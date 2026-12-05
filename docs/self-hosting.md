# Self-hosting

From a fresh clone to your own deployment: Google Cloud Run for the app, Supabase for the database and
sign-in, Gmail and Drive for sending and storing invoices. Allow an hour or two the first time. Most of
it is clicking through the Google and Supabase consoles.

## Is it for you?

The app is built for one person, a Slovenian sole proprietor (_s.p._) who invoices foreign clients:

- **One owner.** Exactly one Google account (`ALLOWED_EMAIL`) can sign in and approve. Agents work through
  API tokens and can never approve.
- **Slovenia.** Times are Europe/Ljubljana. Reminders skip Slovenian public holidays. The email to the
  accountant is in Slovenian; you can edit it in Settings.
- **EUR at the ECB rate.** Invoices in USD, GBP or CHF show the EUR equivalent at the ECB reference rate
  of the issue date. EUR invoices need no rate.
- **Numbers** are `NNN-YYYY`, gap-free and restarting each year.

If you need several users, VAT calculation or another country's rules, it's a starting point rather than
a fit.

## What you need

- A Google account and a Google Cloud billing account. One instance that scales to zero plus an hourly
  job usually stays within Cloud Run's free tier. Terraform sets a budget alert if you ask it to.
- A Supabase account. The free plan is enough; check its rules on pausing inactive projects.
- The [gcloud CLI](https://cloud.google.com/sdk/docs/install), signed in (`gcloud auth login`). Terraform
  uses that login; there are no service account keys to manage.
- Terraform 1.17 (`mise install` sets up the pinned version), Node 22 and pnpm. Run the app locally
  first (see the README quick start). Docker isn't needed for deploying: Cloud Build builds the image.
- Optional: a domain for a nicer address than `*.run.app`.

The Google Cloud side lives in Terraform, in [`infra/`](../infra): the APIs, the app's service account,
the secrets and who can read them, the Cloud Run service, the hourly scheduler, the domain mapping, the
Picker key and the budget. `scripts/deploy.sh` wraps it. A few things stay manual, and this guide walks
through them: the Supabase project, the OAuth consent screen and client (Terraform can't create them),
the secret values and DNS.

## 0. The settings files

Create them now; later steps fill them in. All are gitignored.

```sh
cp infra/terraform.tfvars.example infra/terraform.tfvars   # the deployment's settings
cp infra/backend.hcl.example infra/backend.hcl             # where Terraform keeps its state
cp .env.production.example .env.production                 # public web config, baked into the image
touch .env.deploy && chmod 600 .env.deploy                 # the secrets, only read by `deploy.sh secrets`
```

The secrets you'll put in `.env.deploy`:

| Secret                 | What                                                                 | Where it comes from                                                        |
| ---------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `DATABASE_URL`         | the app's Postgres connection                                        | Supabase → Connect → **Session pooler** (port 5432; Cloud Run has no IPv6) |
| `SUPABASE_JWT_SECRET`  | checks older (HS256) session tokens; newer ones use the project JWKS | Supabase → Project Settings → JWT Keys → legacy JWT secret                 |
| `GOOGLE_CLIENT_SECRET` | the app's Google OAuth client                                        | step 3                                                                     |
| `TOKEN_ENC_KEY`        | encrypts the Google refresh token in the database                    | `openssl rand -base64 32` (keep it: changing it means reconnecting Google) |

## 1. Google Cloud project, and the app's address

```sh
gcloud projects create my-invoices              # or reuse a project
gcloud billing projects link my-invoices --billing-account <ACCOUNT_ID>
# infra/terraform.tfvars: project_id, region, allowed_email (the rest comes in later steps);
#   `service` (default invoices) is part of the address, so choose it now
# infra/backend.hcl: bucket = "<project>-tfstate" (setup creates it)
scripts/deploy.sh setup
```

`setup` creates Terraform's state bucket (private and versioned), then applies the groundwork: APIs,
the app's service account, empty secrets, the image repository and the build permission. It prints the
app's address, `https://<service>-<project number>.<region>.run.app`. Cloud Run assigns that address
deterministically, so you know it before the first deploy.

That is the app's address, `APP_URL` in the steps below. If you'll map your own domain (step 6), set
`domain` in `infra/terraform.tfvars` now, and `APP_URL` is `https://<domain>` instead. If it changes
later, redo the URL settings in steps 2 and 3, then deploy again.

## 2. Supabase

1. Create a project in the region closest to your Cloud Run region (e.g. Frankfurt for `europe-west1`).
2. Put the **Project URL** (`https://<ref>.supabase.co`) in `infra/terraform.tfvars` as `supabase_url` and
   in `.env.production` as `VITE_SUPABASE_URL`. Put the **publishable key** (Project Settings → API Keys,
   `sb_publishable_…`) in `.env.production` as `VITE_SUPABASE_ANON_KEY`. Both are public.
3. Connect → **Session pooler**: copy the connection string, with your database password, into
   `.env.deploy` as `DATABASE_URL`. If the password has characters such as `@`, `:` or `/`, URL-encode them.
4. Project Settings → JWT Keys: copy the legacy JWT secret into `.env.deploy` as `SUPABASE_JWT_SECRET`.
5. Authentication → URL Configuration: set **Site URL** to `APP_URL`, and add `<APP_URL>/**` to the
   redirect URLs.
6. Authentication → Sign In / Providers: **turn off Email**. The deployed app accepts only Google sign-in.
   You enable Google in step 3.

You don't create tables by hand: the app applies its migrations every time it starts. Migration 0003
locks Supabase's public REST API out of every table, because the app is the only client.

## 3. Google sign-in, Gmail and Drive (one OAuth client)

In the Cloud console of the same project:

1. **OAuth consent screen:** External, with your email as the contact. Add the scopes `gmail.send` and
   `drive.file`. Set **Publishing status: In production**: in _Testing_ the refresh token expires after
   7 days and the monthly job stops sending. The app stays unverified, so you'll click through Google's
   warning once. Google's checks open the privacy page at `<APP_URL>/privacy.html`; fill in the
   `VITE_OPERATOR_*` details for it in `.env.production`.
2. **Credentials → OAuth client ID → Web application**, with these authorised redirect URIs:
   - `<APP_URL>/api/google/callback` (connecting Gmail and Drive in Settings)
   - `https://<ref>.supabase.co/auth/v1/callback` (signing in)
3. Put the client ID in `infra/terraform.tfvars` as `google_client_id`, and the client secret in
   `.env.deploy` as `GOOGLE_CLIENT_SECRET`.
4. Supabase → Authentication → Providers → **Google**: enable it with the same client ID and secret.

Terraform creates the Google Picker's browser key, for choosing a Drive folder in Settings. The key is
restricted to the Picker and Drive APIs and to the app's pages. Set `picker_key_name = null` to go
without it; PDFs then go to the app's own `Invoices/<year>` folder.

## 4. Secrets

Add `TOKEN_ENC_KEY` to `.env.deploy` (generate it as shown in step 0). It should now hold all four
secrets. Then:

```sh
(set -a; source .env.deploy; scripts/deploy.sh secrets)
```

This adds each secret that's set as a new version in Secret Manager. Terraform already lets the app read
them. To rotate one later, leave only that one in the file and run the command again. Secret values never
go through Terraform, and its state holds none of them.

The hourly scheduler needs no secret: it calls the app with a token Google signs for its own service
account (`invoices-scheduler`), and the app accepts that account's token and nothing else.

## 5. Deploy, and check it

```sh
scripts/deploy.sh deploy
curl -s <APP_URL>/api/openapi.json | head -c 80
```

`deploy` builds the image from your checkout with Cloud Build, then shows the Terraform plan and asks
before applying it. Applying creates or updates the Cloud Run service (scaling to zero, one instance at
most) and the hourly Cloud Scheduler job, which calls `/api/cron/run` with its Google-signed token. The app runs
pending migrations as it starts. The build fails if the `VITE_OPERATOR_*` privacy details are missing.

To check the scheduler, run it once by hand: `gcloud scheduler jobs run invoices-cron --location <region>`.
The run should show as successful under Cloud Scheduler.

## 6. Your domain (optional)

Verify the domain in Google Search Console first, and add its DNS record: a CNAME from your subdomain
to `ghs.googlehosted.com` (with Cloudflare, DNS-only, not proxied). Then set `domain` in
`infra/terraform.tfvars` and run `scripts/deploy.sh deploy`. Terraform creates the domain mapping;
Google issues the certificate within about an hour (`terraform -chdir=infra output domain_dns_records`
shows the records it expects). If the app's address changed, update the URLs from steps 2.5 and 3.2 too.

## 7. First sign-in

1. Open `APP_URL` and sign in with Google as `ALLOWED_EMAIL`. Any other account is refused.
2. The home page shows **Getting started**, and the app won't approve an invoice or create a schedule
   until it's done. The steps:
   - your business details: everything an invoice prints (names, addresses, VAT ID, registration no.,
     email and signatory)
   - an account clients pay into, for each client's currency
   - your accountant's email
   - your first client
3. Settings → Google → **Connect**, with the same account. Optionally choose a Drive folder.
4. Schedules → **+ New schedule** for a recurring monthly invoice, or **+ New invoice** for a one-off.
5. For an agent such as Claude Code: Settings → API tokens, then see [`AGENTS.md`](../AGENTS.md).

Every approval on the deployed app uses a real number, and numbers can't be withdrawn. So don't approve a
test invoice there. To try the real Gmail and Drive flow first, run the app locally in real mode (README,
"Google locally") with your own address as the accountant and `DRIVE_ROOT=Invoices-dev`.

## Running it

- **Update:** `git pull`, then `scripts/deploy.sh deploy`. Migrations apply on start.
- **What would change:** `scripts/deploy.sh plan` shows Terraform's plan for the image that's running.
  It should say "No changes" unless you've edited `infra/` or its settings.
- **Logs:** `gcloud run services logs read <service> --region <region>`.
- **Scheduler:** the `invoices-cron` job runs hourly. On a schedule's day, after 16:30 Ljubljana time
  once the ECB rate is out, it creates the draft and emails you to approve it.
- **Upgrading from a `CRON_SECRET` version:** the scheduler now signs in with a Google token instead.
  The next `deploy` stops managing the secret (it doesn't delete it) and switches the job over. Check it
  with `gcloud scheduler jobs run invoices-cron --location <region>`, then delete the old secret:
  `gcloud secrets delete CRON_SECRET`. Whoever deploys needs to be able to act as the
  `invoices-scheduler` service account (a project Owner can).
- **Backups:** your Supabase plan's database backups. Sent PDFs are also in Drive and in the
  accountant's inbox.

## Coming from a gcloud deployment

If you deployed with an older version of `scripts/deploy.sh` (gcloud only), fill in
`infra/terraform.tfvars` to match what's running, then run `scripts/deploy.sh adopt`. It imports the
existing resources into Terraform's state and changes nothing in Google Cloud. If you made the Picker key
in the console, set `picker_key_name` to its ID (`gcloud services api-keys list`); `adopt` tells you. `scripts/deploy.sh plan`
should then show no changes. If it shows some, adjust the settings until it doesn't, before you deploy.
