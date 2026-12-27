# Kirim

E-invoicing for small Malaysian businesses. It takes an invoice, sends it to LHDN's MyInvois and follows it until it is valid. It is built to avoid double invoices, even when a reply gets lost.

> **Status: early.** The backend works against a fake LHDN that is included here. It has not been connected to the real MyInvois sandbox yet. All companies in this repo are made up.

![An invoice that LHDN found valid, with its history next to it](docs/invoice.png)

## Try it

Needs Node 22. PostgreSQL is downloaded by npm, nothing else to install.

```sh
npm install
npm run dev          # the whole app on http://localhost:3100, the login is filled in
npm run demo         # the same story in the terminal
npm test             # rules, API, queue and database
npm run load         # speed under pressure
npm run build && npm run test:screens   # a real browser, desktop and phone size
```

## The problem it solves

LHDN can save an invoice while the reply gets lost on the way back. Trying again blindly makes a double invoice. Not trying again may mean no invoice at all.

Kirim writes down that it is about to send, before it sends. After an unclear answer or a crash, it asks LHDN whether the invoice is there, and sends again only after LHDN has said no several times. It then sends exactly the same bytes, so LHDN's own duplicate check helps too.

One test sends 100 invoices with 4 workers while LHDN fails 40% of the time. LHDN must end up with exactly those 100.

## Speed

```
Apple M1 Pro, everything on one machine
2000 invoices from 20 clients at once, then 4 workers with LHDN failing 5% of the time

Create:   1179 per second. Half within 15 ms, 95% within 28 ms, 99% within 51 ms
Send:     665 per second until valid, for the first 90%
The rest: all valid after 10 s, including those that lost their reply
At LHDN:  2000, doubles: 0, not finished: 0
```

The real limit is LHDN: it advises at most 100 submissions a minute per company. Kirim sends one invoice per submission today. Sending up to 100 together is on the plan.

## How it is built

| Part | Choice |
|---|---|
| Screens | Next.js 16, React 19, Tailwind 4. The browser never talks to the API, the login is in a cookie that scripts cannot read |
| API | NestJS, checked with Zod. Owner and staff roles, API keys for other programs |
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
| `POST /invoices/:id/cancel` | owner only, within LHDN's 72 hours |
