# Kirim

E-invoicing for small Malaysian businesses. It takes an invoice, sends it to LHDN's MyInvois and follows it until it is valid, without ever sending it twice.

> **Status: early.** The backend works against a fake LHDN that is included here. It has not been connected to the real MyInvois sandbox yet. All companies in this repo are made up.

## Try it

Needs Node 22. PostgreSQL is downloaded by npm, nothing else to install.

```sh
npm install
npm run demo    # three invoices, one of them loses its reply on purpose
npm test
```

## The problem it solves

LHDN can save an invoice while the reply gets lost on the way back. Trying again blindly makes a double invoice. Not trying again may mean no invoice at all.

Kirim writes down that it is about to send, before it sends. After an unclear answer or a crash, it asks LHDN whether the invoice is there, and sends again only after LHDN has said no several times. It then sends exactly the same bytes, so LHDN's own duplicate check helps too.

One test sends 100 invoices with 4 workers while LHDN fails 40% of the time. LHDN must end up with exactly those 100.

## How it is built

| Part | Choice |
|---|---|
| API | NestJS, checked with Zod, one API key per company |
| Data | PostgreSQL with row level security: the database hides other companies' rows |
| Queue | a PostgreSQL table, saved in the same transaction as the invoice |
| Money | whole sen in BigInt, never floats |
| LHDN | `apps/fake-lhdn` follows the public API docs and can fail on purpose |

The reasons are in [docs/decisions.md](docs/decisions.md). What comes next is in [docs/plan.md](docs/plan.md).

## API

| | |
|---|---|
| `POST /invoices` | create and queue. Needs an `Idempotency-Key`, so a double click makes one invoice |
| `GET /invoices` | the newest 100 |
| `GET /invoices/:id` | one invoice with its full history |
| `POST /invoices/:id/retry` | continue one that gave up |
