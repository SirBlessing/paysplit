# Tool choices and why

Everything below is free to use for this build. Provider accounts are my own sandbox accounts (no keys were issued).

## Summary

| Area | Choice | Why in one line |
|---|---|---|
| Language | JavaScript (ES modules), Node 20+ | One language across the stack, fast to iterate in a 1-week timebox |
| Backend | Express 4 | Small, explicit, well understood. No framework magic around money code |
| Database | PostgreSQL on **Neon** | Real transactions, constraints and triggers, which the ledger relies on |
| Frontend | React 18 + Vite + React Router | Fast build, simple routing, no heavy state library needed |
| Hosting (API) | **Render** (free web service) | Free Node hosting with env vars, health checks and auto-deploy |
| Hosting (web) | **Netlify** | Free static hosting; its `/api/*` proxy keeps one origin for cookies |
| Payments | **Paystack** (test mode) | Dedicated virtual accounts, bank name lookup, transfers, signed webhooks |
| KYC | **Dojah** sandbox | Nigerian BVN/NIN lookup with selfie match, plus liveness |
| Email | **Brevo** (HTTPS API) | Free 300 emails/day, and one verified sender is enough (no domain needed) |
| Scheduling | In-process timer + **cron-job.org** | Free pinger keeps the API awake and drives payday runs |
| Auth | argon2 + JWT in httpOnly cookies | Strong password hashing; tokens that scripts cannot read |
| Validation | **zod** | One schema validates and types request data at the edge |
| Security middleware | helmet, express-rate-limit, cors | Standard, small, audited |
| PDF receipts | **pdfkit** | Generates receipts on the server, no external service |

## Why these, and what I considered

**Node + Express rather than a larger framework.** A money flow needs every step to be visible and testable. Express adds almost nothing between the request and the SQL, so the ledger and transfer state machine read directly. I weighed NestJS (more structure than a week needs) and Python/FastAPI (fine, but I wanted one language end to end).

**PostgreSQL (Neon) rather than a document store.** The accuracy requirements ("amounts always add up", "never pay twice") are best enforced *by the database*: a deferred trigger checks debits equal credits at commit, ledger rows are append-only, user balances cannot go negative, and unique constraints stop double runs and double transfers. That is hard to get from a store without transactions and constraints. Neon is free, serverless and gives a plain Postgres connection string. Trade-off: poolers on free tiers make advisory-lock job queues unreliable, which is why work here is idempotent instead of queued.

**React + Vite.** The designs are form- and table-heavy with modals and a wizard. React state and a small `useApi` hook were enough, with no Redux or query library. Vite gives quick builds and a dev proxy that keeps cookies same-origin.

**Paystack (test mode).** It covers the needed pieces in one sandbox: bank list and account-name resolution (used to verify recipients), **dedicated virtual accounts** (each user's salary collection account), transfers, and signed webhooks. I considered Flutterwave (similar) and Monnify (strong for virtual accounts). Paystack's docs and test account `1000000001` made it the quickest to verify end to end. Where a sandbox account cannot create a dedicated account or send transfers, the app falls back to a clearly labelled simulation, test keys only.

**Dojah (sandbox) for KYC.** The brief asks for Nigerian KYC (NIN/BVN plus liveness). Dojah offers BVN/NIN selfie verification and a liveness endpoint behind one sandbox, with documented test values. The raw ID number is used for one request and never stored: only a keyed hash (for duplicate detection) and the last four digits are kept. International ID is shown in the design but not built, as the brief allows for Nigerian candidates.

**Brevo for email.** I started with Resend, but its free plan only delivers to other people after you verify a domain, so reviewers signing up with their own addresses would never receive their codes. Brevo's free plan allows 300 emails a day and lets you verify a single sender address instead of a whole domain. It is used through its HTTPS API, not SMTP, because Render's free tier blocks outbound SMTP ports (25, 465, 587). The code supports both providers and picks one by which key is set; with neither, it prints codes to the log so local development never needs an email account. Trade-off: mail sent from a free-mail sender address can land in spam more often than mail from a verified domain, which is the first thing I would change with more time.

**Render + Netlify.** Both are free and deploy from Git. The key decision is the Netlify `/api/*` proxy: the browser only ever sees the Netlify origin, so login cookies stay first-party, with no CORS or third-party-cookie issues. Trade-off: Render's free service sleeps when idle, so a free pinger (cron-job.org) calls a protected tick endpoint every minute. That wakes the server and runs reconciliation and payday sweeps.

**Idempotent jobs rather than a queue.** Free hosts sleep servers and poolers break queue locks. Instead, every background step is safe to run any number of times from any instance: transfers are claimed atomically, and a pay cycle is guarded by `UNIQUE (user_id, cycle_key)`. Two overlapping ticks simply do nothing the second time.

**argon2 + httpOnly cookies.** argon2 is the current recommendation for password hashing. A JWT in a Secure, httpOnly cookie cannot be read by injected scripts. The cost is that cross-site setups need care, which the single-origin proxy removes.

## Sandboxes and accounts used

- Neon (Postgres), Render (API), Netlify (web), Brevo (email), Paystack (test mode), Dojah (sandbox), cron-job.org (pinger).
- No paid plans and no real money. Paystack keys are `sk_test_` keys only, and `npm run doctor` warns if a live key is configured.

## What I would do next

1. Automated tests for the money core (`splitMath`, ledger invariants, transfer state machine).
2. An international ID provider, and object storage for profile photos (today they are resized in the browser to a small 256px JPEG, validated on the server, and kept in Postgres, which is fine at this scale and needs no extra service).
3. A proper job runner once off the free tier.
4. Download receipts for admins and an admin audit-log viewer.
