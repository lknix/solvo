# invoices

- Using the app's API as an agent: read `AGENTS.md`. Agents never approve or send invoices.
- Developing the app: read `README.md`, `docs/architecture.md` and `docs/behaviour-contract.md`.
- Every behaviour change gets a scenario in the contract and in `blackbox/specs/` (black-box: labels, buttons and text only).
- Before pushing: `pnpm check` and `pnpm test:coverage` (needs `pnpm db:start`); `pnpm e2e` and `pnpm blackbox` for UI or flow changes.
- Supply-chain rule: every dependency must be at least 10 days old (pnpm `minimumReleaseAge`). Never bypass it.
- Money is decimal strings; EUR = amount / ECB rate, rounded half-up. Never use floats for money.
- Don't apply Biome's unsafe fixes blindly: they once removed a hook dependency that triggered a refetch, and logging the CLI needs.
