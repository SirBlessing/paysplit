# PaySplit

PaySplit automatically splits a person's salary into savings wallets and transfers to other people (family, rent, school), based on rules they set once. Each pay cycle the money goes where they said, and every movement is recorded in a ledger they can see.

> Built for the Talent Nation Full Stack Engineer assessment. **Everything runs against provider sandboxes in test mode. No real money moves.**

## Deliverables

| Deliverable | Where |
|---|---|
| Public code repository | This repository |
| README: setup, how to run, overview of the approach | This file: [Overview of the approach](#overview-of-the-approach) and [Setup and run locally](#setup-and-run-locally) |
| Working deployment on a free host | **Live app:** [paysplitfin.netlify.app](https://paysplitfin.netlify.app) (admin: [/admin/login](https://paysplitfin.netlify.app/admin/login)). **API:** [paysplit-smwv.onrender.com](https://paysplit-smwv.onrender.com/health). Hosted on Netlify, Render and Neon free tiers |
| Demo video (3-5 minutes) | [Watch the demo on Google Drive](https://drive.google.com/file/d/1kQE79RDrsEIDnTxaDX4pf9vhzLCgbGoM/view?usp=drive_link) [https://drive.google.com/file/d/1kQE79RDrsEIDnTxaDX4pf9vhzLCgbGoM/view?usp=drive_link] |
| Tool-choice write-up (required) | [`docs/TOOLS.md`](docs/TOOLS.md), summarised in [Tech stack and why](#tech-stack-and-why) below |

## Overview of the approach

**The problem.** People who are paid monthly still move their salary by hand: some to savings, some to family, some to rent or school fees. PaySplit does it for them, from rules they set once.

**How it works, end to end**
1. A user signs up and completes **KYC** (BVN or NIN plus a selfie liveness check, Dojah sandbox). Only then can money be sent.
2. They get a **dedicated salary account number** (Paystack dedicated virtual account). Salary is paid into it. The user's own bank account is never debited.
3. When salary arrives (a signed Paystack webhook, or "Pay salary" from the admin portal in the sandbox), the **split engine** applies the user's rules in priority order. Rules are a fixed amount or a percentage, going to a savings wallet or to a recipient's bank account.
4. Every movement is a balanced entry in a **double-entry ledger**. The user sees balances, history, receipts, statements and notifications.

**Design priorities, in this order:** correct money, then safe retries, then security, then breadth of features.
- **Correct money:** integer kobo only, a ledger whose debits equal credits (enforced by the database), and `allocated + remainder = income` on every split. Details in [How it handles money](#how-it-handles-money).
- **Safe retries:** every transfer, pay-in and pay cycle has a unique key in the database, so a retry, a duplicate webhook or two overlapping jobs can never pay twice.
- **Provider failures are handled, not hidden:** an unknown outcome (timeout, 5xx) is reconciled later instead of being guessed, and only a definite failure refunds the user.
- **A smaller, correct slice over a large, broken one:** there is no job queue (free hosts sleep and poolers break queue locks). Every background step is safe to run any number of times.
- **Real integrations:** sign-in, KYC, payments and email use real provider sandboxes. The one simulated step is salary *arrival*, because the Paystack sandbox cannot receive a real bank transfer. It runs through the same code as a real webhook.

## Tech stack and why

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 18 + Vite, hosted on **Netlify** | Fast to build forms, tables and a wizard. Netlify's free `/api` proxy keeps one origin, so login cookies stay first-party |
| Backend | Node 20 + Express, hosted on **Render** | One language end to end, and explicit code around money. Free web service with health checks |
| Database | PostgreSQL on **Neon** | Real transactions, constraints and triggers do the heavy lifting for ledger accuracy. Free tier |
| Payments | **Paystack** (test mode) | Dedicated virtual accounts, bank name check, transfers and signed webhooks in one sandbox |
| KYC | **Dojah** (sandbox) | Nigerian BVN/NIN with selfie match, plus liveness |
| Email | **Brevo** (HTTPS API) | Free 300 emails a day, and one verified sender is enough (no domain needed) |
| Scheduling | In-process timer + **cron-job.org** | A free pinger wakes the sleeping API and runs payday and reconcile sweeps |
| Security | argon2, JWT in httpOnly cookies, zod, helmet, rate limits | Standard, small and well understood |

The full write-up, with alternatives considered and trade-offs, is in [`docs/TOOLS.md`](docs/TOOLS.md).

## What it does

**For an employee**
- Sign up with email and a one-time code, then sign in securely.
- **KYC before sending money:** profile basics, BVN or NIN, and a selfie liveness check, against the Dojah sandbox. Unverified users can set everything up but cannot send money.
- A **dedicated salary account number** (Paystack dedicated virtual account). Salary lands there, and that arrival triggers the split. The user's own bank account is never debited.
- **Savings wallets** with optional targets, **recipients** (bank account name is verified before saving), and **split rules** by fixed amount and/or percentage.
- The split runs **automatically** on payday and can be **run manually**.
- Dashboard, transaction history with search and filters, per-transaction receipts (PDF), CSV statements, in-app and email notifications (with per-event switches), and profile and settings (including a profile photo).
- A guided **setup checklist** that walks a new user from salary details to their first rule.

**For an admin (employer side)**
- Separate sign-in at `/admin/login`.
- Overview, a searchable employee list, and a detail page per employee (transactions, rules, wallets, recipients, verification).
- **Pay salary** credits an employee's monthly salary into their salary account, which triggers their split. Once per employee per month, and every payment is written to an audit log.
- Admins see recipient bank accounts, phone numbers and ID numbers **masked** (last digits only). The salary account number is shown in full, since it is a receiving account.

## How it handles money

| Concern | Approach |
|---|---|
| Accuracy | All amounts are **integer kobo** (never floats). Percentages are **basis points** and are rounded **down**. `allocated + remainder = income` is an invariant: nothing is lost or created, and rounding leftovers stay in the user's balance. |
| Auditable record | A **double-entry ledger**. Every transaction has debits equal to credits, enforced by a database trigger at commit. Ledger rows are append-only (update and delete are blocked). Account balances are kept in sync by trigger, and user accounts can never go negative. |
| No double payment | Each transfer has a unique reference used as the provider's idempotency key. A split item can have only **one live transfer** at a time (partial unique index). A definitive failure posts **one** reversal with its own unique reference, so duplicate webhooks cannot refund twice. |
| No double run | `UNIQUE (user_id, cycle_key)`: a pay cycle can run only once per user per month, no matter how many servers or ticks run. Pay-ins are unique by provider reference, so a replayed webhook cannot credit twice. |
| Provider delays and failures | A timeout or 5xx is treated as **unknown, not failed**. The transfer stays open and a reconciler re-checks it with the provider. Only a definitive failure refunds the user. |
| Webhooks | Verified with an HMAC-SHA512 signature over the raw body (constant-time compare). Events are stored by `(provider, event_key)`, so replays are ignored. |

Rule order is by priority, then oldest first. A rule that needs more than what is left gets nothing, with no partial payments, and later smaller rules can still fit.

## Security

- Passwords hashed with **argon2**. Sessions are **JWTs in httpOnly, Secure cookies** (not readable by JavaScript).
- OTP codes and ID numbers are never stored in plain text: codes as HMAC hashes, BVN/NIN as a keyed hash plus last 4 digits only. A BVN/NIN can verify only one account with live Dojah keys. The Dojah sandbox has just one test NIN and one test BVN, so this rule is switched off in sandbox mode and every tester can verify with the same test values.
- **zod** validation on inputs, **helmet**, CORS locked to the app origin, `Cache-Control: no-store` on API responses, and rate limits (global, plus stricter on login, OTP, KYC and password change).
- Authorization is enforced on the server for every request. Admin routes check the role each time, and the UI is never the only guard.
- Secrets only in environment variables. KYC photos are not stored.

## Architecture

```
Browser (React SPA, Netlify)
   │  /api/*  (Netlify proxy keeps one origin, so cookies work)
   ▼
Node + Express API (Render) ───────────► Neon PostgreSQL (ledger, users, rules, runs)
   │   ▲                                   
   │   └── Paystack webhooks (signed)      
   ├──► Paystack  (bank list/name check, dedicated accounts, transfers)
   ├──► Dojah     (BVN/NIN + selfie match, liveness)
   └──► Brevo     (verification codes, notifications, over its HTTPS API)

Scheduler: a timer inside the API + an external pinger (cron-job.org) calling POST /api/internal/tick
```

Free hosts sleep idle servers and poolers break queue locks, so there is no job queue. Every step (claiming transfers, payday sweeps, reconciling) is **safe to run any number of times from any instance**, because the database guards decide whether work happens.

## Setup and run locally

**Requirements:** Node 20+, a PostgreSQL database (a free [Neon](https://neon.tech) project works), and optionally the sandbox accounts below.

```bash
# 1. Backend
cd backend
cp .env.example .env          # then fill it in (see the table below)
npm install
npm run migrate               # creates the schema (safe to re-run)
npm run doctor                # checks your setup and says exactly what to fix
npm run seed                  # optional demo employee (add -- --payin --history for data)
npm run dev                   # http://localhost:4000

# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                   # http://localhost:5173
```

**Create an admin** (password comes from the environment, never from code):

```bash
cd backend
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='Choose-A-Strong-1' npm run seed:admin
```

Then sign in at `http://localhost:5173/admin/login`.

**No email provider?** Leave `BREVO_API_KEY` and `RESEND_API_KEY` empty: verification codes print in the backend terminal (`[email:dev]`).
**No sandbox keys at all?** `npm run seed` creates a ready-to-use verified demo user (`demo@paysplit.test` / `Demo1234!`) so you can try rules, splits and history without Dojah or Paystack.

### Environment variables (backend)

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `JWT_SECRET` | yes (32+ chars) | Signs sessions, hashes OTP codes |
| `CLIENT_URL` | yes in prod | Exact frontend origin (CORS) |
| `NODE_ENV` | prod | `production` turns on Secure cookies and strict checks |
| `RUN_MIGRATIONS` | prod | `true` applies the schema on boot |
| `BREVO_API_KEY`, `EMAIL_FROM` | for email | Transactional email via Brevo. `EMAIL_FROM` must be the sender address verified in Brevo, e.g. `PaySplit <you@gmail.com>` |
| `RESEND_API_KEY` | optional | Alternative provider (only sends to other people after a domain is verified). Brevo wins if both are set |
| `PAYSTACK_SECRET_KEY` | for payments | Must be an `sk_test_...` key |
| `PAYOUTS_MODE` | optional | `simulated` settles bank payouts inside PaySplit (test keys only), for accounts that cannot send Paystack transfers |
| `DOJAH_APP_ID`, `DOJAH_SECRET_KEY`, `DOJAH_BASE_URL` | for KYC | Dojah sandbox (`https://sandbox.dojah.io`) |
| `CRON_SECRET` | prod | Protects `POST /api/internal/tick` |
| `ID_HASH_SECRET` | recommended | Separate key for hashing BVN/NIN |
| `ALLOW_SIMULATION` | optional | `false` hides "Simulate salary" (test mode only) |
| `SCHEDULER`, `API_RATE_LIMIT`, `PAYSTACK_DVA_BANK`, `OTP_TTL_MINUTES`, `JWT_EXPIRES_IN` | optional | Tuning |

The frontend needs no variables in production: it calls `/api` and Netlify forwards it to the backend.

### Sandbox test values

- **Dojah sandbox:** use the documented test values, not real ones. NIN `70123456789`, BVN `22222222222`. Any number of test accounts can use them, and use a clear photo of a face for the selfie.
- **Paystack recipient (test):** Zenith Bank (`057`), account `1000000001`.
- **Sandbox limit:** Paystack test mode allows only 3 live bank-name checks per day for the whole account. PaySplit reuses names it already knows, and once the daily limit is hit it shows a clearly labelled `Sandbox account ••••1234` name so the rest of the flow still works. With live keys this fallback never applies.
- Without Dojah or Paystack set up, the seed script covers most flows.

## Using the app (a quick tour)

1. Sign up, enter the emailed code, and choose a password.
2. **Complete onboarding → Start KYC** (country, phone, BVN/NIN, selfie).
3. **Setup checklist:** salary details, first wallet, first recipient, first rule.
4. As the admin, open **Manage Users → Pay salary** for that employee, or use **Simulate salary** on the Split Rules page.
5. Watch the split appear in **Transactions**, open a row for the receipt, and check the bell for notifications.

## Test accounts

Reviewer logins (an employee and an admin) are provided in the **submission notes**, not in this public repository. You can also create your own employee account: sign-up codes are emailed through Brevo, so check the spam folder if one is slow. These are sandbox accounts with no real money or data.

## Deployment

The app runs entirely on free tiers: **Netlify** (web), **Render** (API), **Neon** (database), with **cron-job.org** waking the API and running scheduled jobs. The step-by-step guide, environment variables and troubleshooting are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). The API sleeps when idle, so the first request after a long pause can take about a minute.

## Project layout

```
backend/
  db/schema.sql          Idempotent schema (ledger, triggers, constraints)
  src/routes/            auth, kyc, wallets, beneficiaries, rules, splits, account,
                         transactions, notifications, profile, dashboard, webhooks, admin
  src/services/          ledger, engine (pay-in + split), transfers (state machine),
                         splitMath (pure), scheduler, paystack, dojah, email, otp, notify, receipt (PDF)
  scripts/               seed-demo, seed-admin, doctor
frontend/
  src/pages/             Landing, Dashboard, Transactions, Destinations, Rules, Profile, Kyc, admin/*
  src/components/        shell, modals, forms, setup wizard, tables
  public/_redirects      Netlify: proxy /api to the backend + SPA fallback
```

## Choices and trade-offs

- **A smaller, correct slice.** The money core (ledger, idempotency, reconciliation) is the priority. Several nice-to-haves were deliberately left out (below).
- **One origin in production.** The Netlify proxy keeps cookies first-party and removes CORS and third-party-cookie problems.
- **Simulated sandbox payins.** Paystack sandbox cannot receive a real bank transfer, so salary arrival is simulated (admin "Pay salary" or "Simulate salary"). It flows through the same code as a real webhook, including idempotency.
- **Sandbox payouts.** If your Paystack account cannot send transfers (Starter Business), `PAYOUTS_MODE=simulated` settles payouts internally. It only works with test keys.
- **Admin accounts** are created with a script, not a signup page, so nobody can make themselves an admin.

## Known limitations

- International ID verification and SMS alerts are shown as "coming soon". The backend is Nigeria-only, as the brief allows.
- Admin transaction rows are read-only (the detail drawer shows the signed-in user's own data).
- Automated tests are limited. The money logic (`splitMath.js`) is pure and easy to test, and is the best place to add them next.
- Free-tier hosting: the API sleeps when idle. The pinger in the deployment guide wakes it. The first request after a long idle can take about a minute.