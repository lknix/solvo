# Agent guide: using the Solvo API

This app keeps one business's invoices. Agents (Claude Code and others) do the paperwork through the HTTP API. **The owner approves; agents never do.** The API enforces this: an API token gets `403` on approve, settings and token management.

## Connect

|          | Local dev                                                          | Deployed               |
| -------- | ------------------------------------------------------------------ | ---------------------- |
| Base URL | `http://localhost:8787/api`                                        | `https://<domain>/api` |
| Token    | Settings → API tokens → _Create token_ (shown once)                | same                   |
| Spec     | `GET /api/openapi.json` (no auth); interactive docs at `/api/docs` | same                   |

```sh
export INV=http://localhost:8787/api
export INV_TOKEN=inv_…   # from Settings → API tokens
alias inv='curl -sS -H "Authorization: Bearer $INV_TOKEN" -H "Content-Type: application/json"'
```

Read the OpenAPI spec before your first call. Every write returns the resulting resource, including `total`, `eurTotal`, `rate` and `provisionalNumber`. Tell the owner exactly what changed, quoting those numbers.

## Rules

1. **Never approve or send.** There is no way to do it with a token. Finish with "draft ready: <link>" and let the owner approve in the app (`http://localhost:5173/invoices/<id>`).
2. **Money is decimal strings.** Send amounts as `"10,000.00"` or `"10000"`. Ambiguous formats like `"1.000,00"` are rejected (`422 invalid_amount`).
3. **Rates are exact-day ECB rates.** The EUR amount uses the ECB reference rate of the invoice's _exchange date_ (default: the issue date). Weekends and TARGET holidays have no rate, so you get `422 no_ecb_rate`. Never pick another day yourself: ask the owner which date he wants.
4. **Sent invoices are immutable** (`409 invoice_locked`). Corrections are new invoices, and the owner decides on them.
5. **Numbers are assigned at approval.** Drafts only show a `provisionalNumber`.
6. Everything you do is logged with your token's name and shown to the owner on the review screen.

## Recipes

### What's waiting for approval?

```sh
inv "$INV/invoices?status=draft"
```

### Add an annual bonus to this month's Acme draft

```sh
DRAFT=$(inv "$INV/invoices?status=draft" | jq -r '.invoices[] | select(.client.key=="acme") | .id' | head -1)
inv -X POST "$INV/invoices/$DRAFT/lines" -d '{"description":"Annual bonus","amount":"5,000.00"}' \
  | jq '{number: .provisionalNumber, total, eurTotal, rate: .rate.ecbRate}'
```

### One-off invoice for another client

```sh
GLOBEX=$(inv "$INV/clients" | jq -r '.clients[] | select(.key=="globex") | .id')
inv -X POST "$INV/invoices" -d "{\"clientId\":\"$GLOBEX\",\"issueDate\":\"2026-11-13\",\"lines\":[{\"description\":\"Consulting, 3 days\",\"amount\":\"2,400\"}]}"
```
If the client is inactive or has no address, fix it first with `PATCH /clients/{id}` (address lines, `"active": true`).

### Change the Acme monthly amount from the next run

```sh
SCHED=$(inv "$INV/schedules" | jq -r '.schedules[] | select(.name=="Acme monthly") | .id')
inv -X PATCH "$INV/schedules/$SCHED" -d '{"lines":[{"description":"Software engineering and consulting services","amount":"11,000"}]}'
```
This doesn't touch drafts that already exist. Ask whether the current draft should change too.

### Fix a draft's date or exchange date

```sh
inv -X PATCH "$INV/invoices/$DRAFT" -d '{"issueDate":"2026-10-29"}'      # completed/due/exchange dates follow
inv -X PATCH "$INV/invoices/$DRAFT" -d '{"exchangeDate":"2026-10-28"}'   # only the rate date
```

### Check a rate without changing anything

```sh
inv "$INV/rates?currency=USD&date=2026-10-23"
```

### Look at the PDF

```sh
inv "$INV/invoices/$DRAFT/pdf" -o draft.pdf
```

## Errors

Errors are always `{"error":{"code","message"}}`. The common codes are: `invalid_request` (400), `unauthenticated` (401), `forbidden` (403), `not_found` (404), `invoice_locked` / `duplicate_key` (409), `no_ecb_rate` / `invalid_amount` / `no_lines` / `no_payment_account` (422), `ecb_unavailable` (502).
