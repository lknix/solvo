# Contributing

Thanks for looking. This is a small app built for one business, so please open an issue before a large
change to check it fits.

## Setup

Follow the quick start in the [README](README.md). `pnpm install` also installs the git hooks. `pnpm check`
also needs Terraform: `mise install` sets up the pinned version (`mise.toml`).

## Making a change

1. Write down the behaviour first: add or change a row in [`docs/behaviour-contract.md`](docs/behaviour-contract.md)
   (what the feature must do, and what it must not).
2. Add the scenario to `blackbox/specs/`, written only in terms of what a user sees (labels, buttons, text,
   emails, files), plus unit/API tests for the logic.
3. Keep the rules in [`docs/architecture.md`](docs/architecture.md): exact decimal money, exact-day ECB rates,
   human-only approval, immutable sent invoices.
4. Run the checks:

   ```sh
   pnpm check            # lint, format, types, dead code, shell scripts, workflows, Terraform, secrets
   pnpm test:coverage    # unit + API, with coverage thresholds
   pnpm e2e              # dev end-to-end
   pnpm blackbox         # behaviour contract on the production image, five browsers
   ```

## Database migrations

Change `apps/api/src/db/schema.ts`, then `pnpm --filter @invoices/api exec drizzle-kit generate`. Never edit a
migration that has been applied anywhere; add a new one. (0005's default text was rewritten once, before the
code was published, and 0006 brings existing databases to the same defaults.)

## Dependencies

New dependencies must be at least 10 days past their release; pnpm enforces it, so don't add exclusions.
Prefer the standard library or an existing dependency over a new one.

## Commits and pull requests

Small, focused commits with a message that says why. CI must be green before review.
