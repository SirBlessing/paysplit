// Checks that this machine is set up correctly and says exactly what to fix.
//   npm run doctor
import dns from 'node:dns/promises';
import pg from 'pg';

const results = [];
const icon = { ok: '✓', warn: '!', fail: '✗' };
const line = (status, name, msg = '') => {
  results.push(status);
  console.log(`  ${icon[status]} ${name}${msg ? `  ${msg}` : ''}`);
};
const section = (t) => console.log(`\n${t}`);
const env = (k) => (process.env[k] || '').trim();
const ms = (t0) => `${Date.now() - t0}ms`;

async function safe(name, fn) {
  try {
    await fn();
  } catch (err) {
    line('fail', name, err.message);
  }
}

// ── 1. Basics ──
section('Environment');
const major = Number(process.versions.node.split('.')[0]);
line(major >= 20 ? 'ok' : 'fail', `Node ${process.versions.node}`, major >= 20 ? '' : 'Install Node 20 or newer from nodejs.org');

line(env('DATABASE_URL') ? 'ok' : 'fail', 'DATABASE_URL', env('DATABASE_URL') ? '' : 'missing in .env (copy it from Neon → Connect)');
line(env('JWT_SECRET').length >= 32 ? 'ok' : 'fail', 'JWT_SECRET', env('JWT_SECRET').length >= 32 ? '' : 'missing or shorter than 32 characters');
line(env('CLIENT_URL') ? 'ok' : 'warn', 'CLIENT_URL', env('CLIENT_URL') ? env('CLIENT_URL') : 'not set (defaults to http://localhost:5173)');
line(env('CRON_SECRET') ? 'ok' : 'warn', 'CRON_SECRET', env('CRON_SECRET') ? '' : 'not set: only needed once deployed');

// ── 2. Database ──
section('Database (Neon)');
if (env('DATABASE_URL')) {
  let host = '';
  try {
    host = new URL(env('DATABASE_URL')).hostname;
  } catch {
    line('fail', 'DATABASE_URL format', 'not a valid URL. It must start with postgresql://');
  }
  if (host) {
    await safe('DNS lookup', async () => {
      const t0 = Date.now();
      try {
        await dns.lookup(host);
        line(Date.now() - t0 > 2000 ? 'warn' : 'ok', 'DNS lookup', `${host} (${ms(t0)})${Date.now() - t0 > 2000 ? ' slow: your network DNS is struggling. Try 8.8.8.8 or a phone hotspot' : ''}`);
      } catch (err) {
        line('fail', 'DNS lookup', `${err.code}: your network cannot find ${host}. Switch network (phone hotspot) or set DNS to 8.8.8.8 / 1.1.1.1`);
        throw Object.assign(new Error('skip'), { skip: true });
      }
    }).catch(() => {});

    const client = new pg.Client({ connectionString: env('DATABASE_URL'), connectionTimeoutMillis: 30_000 });
    try {
      const t0 = Date.now();
      await client.connect();
      await client.query('SELECT 1');
      line('ok', 'Connect + query', ms(t0));

      const tables = (await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)).rows.map((r) => r.table_name);
      const need = ['users', 'email_otps', 'kyc_verifications', 'ledger_accounts', 'ledger_transactions', 'ledger_entries', 'dedicated_accounts', 'wallets', 'beneficiaries', 'split_rules', 'pay_ins', 'split_runs', 'split_items', 'transfers', 'webhook_events', 'notifications'];
      const missing = need.filter((t) => !tables.includes(t));
      line(missing.length ? 'fail' : 'ok', 'Tables', missing.length ? `missing: ${missing.join(', ')}. Run: npm run migrate` : `${need.length} present`);

      const col = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'pay_ins' AND column_name = 'split_run_id'`);
      line(col.rowCount ? 'ok' : 'fail', 'Schema is up to date', col.rowCount ? '' : 'old schema. Run: npm run migrate');
      const sys = await client.query(`SELECT 1 FROM ledger_accounts WHERE code = 'SYSTEM_EXTERNAL'`).catch(() => ({ rowCount: 0 }));
      line(sys.rowCount ? 'ok' : 'fail', 'System ledger account', sys.rowCount ? '' : 'missing. Run: npm run migrate');
      const users = await client.query('SELECT count(*)::int AS n FROM users').catch(() => null);
      if (users) line('ok', 'Users in database', String(users.rows[0].n));
    } catch (err) {
      line('fail', 'Connect + query', `${err.message}${/timeout|ENOTFOUND|EAI_AGAIN/i.test(err.message) ? ' (network/DNS problem: try a phone hotspot)' : ''}`);
    } finally {
      await client.end().catch(() => {});
    }
  }
}

// ── 3. Email ──
section('Email');
if (env('BREVO_API_KEY')) {
  line('ok', 'BREVO_API_KEY', 'set (Brevo is used for email)');
  line(env('EMAIL_FROM') ? 'ok' : 'fail', 'EMAIL_FROM', env('EMAIL_FROM') ? env('EMAIL_FROM') : 'missing. Use the sender address you verified in Brevo, e.g. PaySplit <you@gmail.com>');
  line('warn', 'Brevo sender', 'EMAIL_FROM must be a sender you verified in Brevo (Senders, Domains & Dedicated IPs → Senders)');
} else if (!env('RESEND_API_KEY')) {
  line('warn', 'RESEND_API_KEY', 'not set. That is fine for local testing: verification codes print in the backend terminal');
} else {
  line(env('RESEND_API_KEY').startsWith('re_') ? 'ok' : 'warn', 'RESEND_API_KEY', env('RESEND_API_KEY').startsWith('re_') ? 'set' : 'does not look like a Resend key (should start with re_)');
  line(env('EMAIL_FROM') ? 'ok' : 'fail', 'EMAIL_FROM', env('EMAIL_FROM') ? env('EMAIL_FROM') : 'missing. Resend rejects every email without a sender');
  if (/@(gmail|yahoo|outlook|hotmail)\./i.test(env('EMAIL_FROM'))) {
    line('fail', 'EMAIL_FROM', 'a Gmail/Yahoo/Outlook address cannot be used as sender (Resend: "domain is not verified"). Use: PaySplit <onboarding@resend.dev>');
  }
  if (/resend\.dev/.test(env('EMAIL_FROM'))) {
    line('warn', 'Sender onboarding@resend.dev', 'Resend only delivers this sender to the email you signed up to Resend with. Other addresses will NOT receive codes');
  }
}

// ── 4. Paystack ──
section('Paystack');
if (!env('PAYSTACK_SECRET_KEY')) {
  line('warn', 'PAYSTACK_SECRET_KEY', 'not set. Bank lookups, dedicated accounts and transfers will not work');
} else {
  line(env('PAYSTACK_SECRET_KEY').startsWith('sk_test_') ? 'ok' : 'warn', 'Key mode', env('PAYSTACK_SECRET_KEY').startsWith('sk_test_') ? 'test (correct for this assessment)' : 'not a TEST key. Use sk_test_... so no real money can move');
  await safe('Paystack API', async () => {
    const t0 = Date.now();
    const base = env('PAYSTACK_BASE_URL') || 'https://api.paystack.co';
    const res = await fetch(`${base}/bank?country=nigeria&currency=NGN&perPage=1`, {
      headers: { Authorization: `Bearer ${env('PAYSTACK_SECRET_KEY')}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401) line('fail', 'Paystack API', 'key rejected (401). Re-copy the secret key from Paystack → Settings → API Keys');
    else line(res.ok ? 'ok' : 'fail', 'Paystack API', `HTTP ${res.status} (${ms(t0)})`);
  });
}

if (env('PAYSTACK_SECRET_KEY')) {
  if (env('PAYOUTS_MODE') === 'simulated') {
    line('warn', 'Payouts', 'PAYOUTS_MODE=simulated: bank transfers are settled inside PaySplit (sandbox only), not by Paystack');
  } else {
    await safe('Paystack Transfers', async () => {
      const base = env('PAYSTACK_BASE_URL') || 'https://api.paystack.co';
      const res = await fetch(`${base}/transfer?perPage=1`, { headers: { Authorization: `Bearer ${env('PAYSTACK_SECRET_KEY')}` }, signal: AbortSignal.timeout(20_000) });
      const body = await res.json().catch(() => ({}));
      if (res.ok) line('ok', 'Paystack Transfers', 'enabled for this account');
      else if (/starter business|not have access|transfers/i.test(body.message || '')) {
        line('fail', 'Paystack Transfers', `blocked: "${body.message}". Starter Business accounts cannot send transfers. Use a Registered Business test account, or set PAYOUTS_MODE=simulated in .env`);
      } else line('warn', 'Paystack Transfers', `HTTP ${res.status}: ${body.message || 'unknown'}`);
    });
  }
}

// ── 5. Dojah ──
section('Dojah (identity check)');
const dojah = env('DOJAH_APP_ID') && env('DOJAH_SECRET_KEY');
line(dojah ? 'ok' : 'warn', 'Dojah keys', dojah ? 'set' : 'not set. Identity verification (KYC) will not work until you add DOJAH_APP_ID and DOJAH_SECRET_KEY');

// ── 6. Running servers ──
section('Servers');
const port = env('PORT') || '4000';
await safe('Backend', async () => {
  try {
    const res = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(4000) });
    line(res.ok ? 'ok' : 'fail', `Backend on :${port}`, res.ok ? 'running' : `answered ${res.status} (database problem?)`);
  } catch {
    line('warn', `Backend on :${port}`, 'not running. Start it with: npm run dev');
  }
});
await safe('Frontend', async () => {
  try {
    const res = await fetch('http://localhost:5173/api/../health', { signal: AbortSignal.timeout(3000) }).catch(() => null);
    const home = await fetch('http://localhost:5173/', { signal: AbortSignal.timeout(3000) });
    line(home.ok ? 'ok' : 'warn', 'Frontend on :5173', home.ok ? 'running' : `answered ${home.status}`);
    const proxied = await fetch('http://localhost:5173/api/auth/me', { signal: AbortSignal.timeout(4000) });
    line(proxied.status === 401 ? 'ok' : 'warn', 'Frontend → backend link', proxied.status === 401 ? 'working (the 401 is expected when signed out)' : `unexpected answer ${proxied.status}. Is the backend running?`);
    void res;
  } catch {
    line('warn', 'Frontend on :5173', 'not running. Start it in the frontend folder with: npm run dev');
  }
});

const fails = results.filter((r) => r === 'fail').length;
const warns = results.filter((r) => r === 'warn').length;
console.log(`\n${fails ? `✗ ${fails} problem${fails > 1 ? 's' : ''} to fix` : '✓ Nothing is broken'}${warns ? `, ${warns} note${warns > 1 ? 's' : ''}` : ''}.\n`);
process.exit(fails ? 1 : 0);