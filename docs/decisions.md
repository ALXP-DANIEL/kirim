# Why it works this way

Each part answers a question an interviewer could ask.

**How do you stop double invoices?**
Three layers. A double click: the `Idempotency-Key` gives the first invoice back. Two workers: `FOR UPDATE SKIP LOCKED` never gives the same job to both. A lost reply: `sent_at` is saved before sending, so the next try knows it must ask LHDN first. See `apps/api/src/worker.ts`.

**Is that a full guarantee?**
No. No system can promise "exactly once" over a network. If LHDN's search missed an invoice for longer than we keep asking, and its own duplicate check (10 minutes) had also ended, a double would be possible. We make that very unlikely, we do not make it impossible.

**What if a worker dies halfway?**
Its hold on the job runs out and another worker takes over. If the first one was only slow, its late write is refused, because its lock token is no longer the current one.

**Why is the queue in PostgreSQL and not in Redis?**
The invoice and its job are saved in one transaction. With Redis, a crash between the two saves could leave an invoice that is never sent. The price: at very high volume a table is slower than Redis. A small business sends far less than that.

**How do you keep companies apart?**
Row level security. Each transaction says which company it is, and PostgreSQL hides the rest. If a developer forgets a `WHERE`, nothing leaks. There are two small exceptions, both database functions: finding the company of an API key, and taking the next job.

**Why whole sen?**
`0.1 + 0.2` is not `0.3` in floating point. Lines are rounded first and then added, so the printed lines always add up to the printed total.

**Why numbers like `INV2026000001`, without a dash?**
We find lost invoices with LHDN's search, and it does not accept special characters.

**Where are the secrets?**
API keys are stored only as a hash. LHDN secrets are encrypted (AES-256-GCM) and tied to their company.
