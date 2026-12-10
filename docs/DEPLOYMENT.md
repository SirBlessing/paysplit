# Deploying PaySplit (free tier)

Order matters: **database → email → Paystack → Dojah → backend (Render) → frontend (Netlify) → webhook + pinger → first admin**.
Allow about an hour the first time.

## 0. Before you push to GitHub

- Make sure **no secrets are committed**. Use the `.gitignore` in this repo, and make sure `backend/.env` is never added. (If a real key was ever committed, rotate it.)
- Rename `frontend/gitignore` to `frontend/.gitignore` if it lost its dot, and delete `frontend/env.development` (a stray duplicate of `.env.development`).
- Only `*.env.example` files belong in the repo.

## 1. Database (Neon)

1. Create a project at neon.tech. Copy the **connection string** (`postgresql://...`).
2. For production, use a **separate project or branch** from your local development database.
3. You do not need to run SQL by hand: the backend applies `db/schema.sql` on boot when `RUN_MIGRATIONS=true`.

## 2. Email (Brevo)

1. Create a free account at brevo.com (300 emails a day, no card).
2. **SMTP & API → API Keys:** generate a key. This is `BREVO_API_KEY`.
3. **Senders:** add a sender address you can open (for example your Gmail) and click the link Brevo emails you to verify it. `EMAIL_FROM` must be exactly that address, e.g. `PaySplit <you@gmail.com>`.
4. Brevo may review a new account before it sends. Mail from a free-mail sender can land in spam, so tell testers to check there.
5. Use Brevo's HTTPS API (this app does), not SMTP: Render's free tier blocks SMTP ports. Resend is also supported (`RESEND_API_KEY`), but it only sends to others after a domain is verified.

## 3. Paystack (test mode)

1. In **test mode**, copy the **secret key** (`sk_test_...`). Never use a live key.
2. If your test account cannot send transfers ("Starter Business"), set `PAYOUTS_MODE=simulated` on the backend.
3. Test recipient: Zenith Bank (`057`), account `1000000001`.
4. The **webhook URL** is set after the backend is live (step 6).

## 4. Dojah (sandbox)

1. Create an app. Copy the **App ID** and **secret key**.
2. Base URL: `https://sandbox.dojah.io`. In the sandbox use test values: NIN `70123456789`, BVN `22222222222`.

## 5. Backend on Render

1. **New → Web Service**, connect the repo.
2. Settings:
   - **Root directory:** `backend`
   - **Build command:** `npm install`
   - **Start command:** `npm start`
   - **Health check path:** `/health`
   - **Instance type:** Free
   (Or use `render.yaml` in this repo as a Blueprint.)
3. **Environment variables:**

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | your Neon connection string |
   | `JWT_SECRET` | a long random string, e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
   | `ID_HASH_SECRET` | a different long random string |
   | `CRON_SECRET` | another random string (you will give this to the pinger) |
   | `CLIENT_URL` | your Netlify URL, exactly, no trailing slash (step 7) |
   | `RUN_MIGRATIONS` | `true` |
   | `BREVO_API_KEY`, `EMAIL_FROM` | from step 2 (the sender must match the one verified in Brevo) |
   | `PAYSTACK_SECRET_KEY` | `sk_test_...` |
   | `PAYOUTS_MODE` | `simulated` (only if transfers are blocked) |
   | `DOJAH_APP_ID`, `DOJAH_SECRET_KEY` | from step 4 |
   | `DOJAH_BASE_URL` | `https://sandbox.dojah.io` |
   | `ALLOW_SIMULATION` | `true` (keeps "Simulate salary" for demos) |

4. Deploy. When it is live, open `https://paysplit-smwv.onrender.com/health`. It should return `{"ok":true}`.
   The first deploy creates the tables. You can switch `RUN_MIGRATIONS` off afterwards, or leave it on (the schema is safe to re-run).

## 6. Paystack webhook

In Paystack (test mode) → Settings → API Keys & Webhooks, set the **Test Webhook URL** to:

```
https://paysplit-smwv.onrender.com/api/webhooks/paystack
```

Use the Render URL directly. The signature is checked against the exact request body.

## 7. Frontend on Netlify

1. Edit `frontend/public/_redirects` and replace the placeholder with your Render URL. Keep the SPA fallback last:
   ```
   /api/*  https://paysplit-smwv.onrender.com/api/:splat  200
   /*      /index.html                                   200
   ```
2. **Add new site → Import from Git.** Settings (or let `netlify.toml` provide them):
   - **Base directory:** `frontend`
   - **Build command:** `npm run build`
   - **Publish directory:** `frontend/dist`
3. No environment variables are needed. Do **not** set `VITE_API_URL` in production.
4. Deploy, then copy the site URL into `CLIENT_URL` on Render and redeploy the backend.

## 8. Keep the server awake and run payday jobs

Render's free service sleeps after about 15 minutes idle. Use **cron-job.org** (free):

- URL: `https://paysplit-smwv.onrender.com/api/internal/tick`
- Method: `POST`
- Header: `x-cron-secret: <your CRON_SECRET>`
- Schedule: every minute

This wakes the server and runs the reconcile and payday sweeps. Overlapping ticks are safe.

## 9. First admin

The admin is created with a script, using the same database as production. From your machine, in `backend/`, with `DATABASE_URL` pointing at the **production** database:

```bash
ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='Choose-A-Strong-1' npm run seed:admin
```

Then sign in at `https://paysplitfin.netlify.app/admin/login`. (Do not commit the password anywhere.)

## 10. Smoke test (do this before you submit)

1. Sign up with a real email you can read, and finish the code step.
2. Complete KYC with the Dojah test values. The status should become Verified.
3. Run the setup checklist: salary, wallet, recipient (Zenith `1000000001`), rule.
4. Sign in as admin → Manage Users → **Pay salary**. Check the employee's dashboard and Transactions.
5. Confirm a notification appears, plus the email if enabled.
6. Click **Pay salary** again: it must refuse ("already paid this month").

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Login works but you are signed out on refresh | Frontend is calling the API on a different origin. Remove `VITE_API_URL`, and check `_redirects` has your real Render URL |
| First request is very slow | The free API was asleep. Check the cron-job.org pinger |
| `CORS` errors | `CLIENT_URL` does not exactly match the site origin |
| No emails / "We couldn't send the email" | Check Render logs for `[email] Brevo send failed`. Usual causes: `EMAIL_FROM` is not the sender verified in Brevo, a wrong API key, or the Brevo account is not yet approved. Also check the spam folder |
| KYC says it could not verify the number | In the sandbox, use the test NIN/BVN above |
| `Payments are not configured` | `PAYSTACK_SECRET_KEY` missing on Render |
| Build fails on `argon2` | Set the Node version to 20+ (`NODE_VERSION=20` in Render) |
| `npm run migrate` fails with "env file not found" | It reads a local `.env`. On Render use `RUN_MIGRATIONS=true` instead |