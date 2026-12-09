import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';
import { pctOf } from '../services/splitMath.js';
import { queryFeed, toFeedDto } from '../services/feed.js';

const router = Router();
router.use(requireAuth);

const lagosParts = (d = new Date()) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(d)
      .map((p) => [p.type, Number(p.value)])
  );

/** The next payday as 'YYYY-MM-DD' (today counts if it is payday). */
function nextPayday(paydayDay) {
  if (!paydayDay) return null;
  const t = lagosParts();
  let { year, month } = t;
  if (t.day > paydayDay) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(paydayDay).padStart(2, '0')}`;
}

/** Last `months` calendar months (Lagos), oldest first, as 'YYYY-MM'. */
function monthKeys(months) {
  const t = lagosParts();
  const keys = [];
  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(t.year, t.month - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/** Setup progress shown by the "Complete onboarding" banner and checklist popover. */
export async function getOnboarding(user) {
  const { rows } = await query(
    `SELECT (SELECT count(*)::int FROM wallets WHERE user_id = $1 AND archived_at IS NULL) AS wallets,
            (SELECT count(*)::int FROM beneficiaries WHERE user_id = $1 AND archived_at IS NULL) AS recipients,
            (SELECT count(*)::int FROM split_rules WHERE user_id = $1 AND deleted_at IS NULL) AS rules,
            (SELECT count(*)::int FROM dedicated_accounts WHERE user_id = $1) AS accounts`,
    [user.id]
  );
  const c = rows[0];
  const checklist = {
    income: !!(user.monthly_salary_kobo && user.payday_day),
    wallet: c.wallets > 0,
    recipient: c.recipients > 0,
    rule: c.rules > 0,
  };
  const steps = [
    { key: 'signup', label: 'Signup account', done: true },
    { key: 'kyc', label: 'Complete KYC', done: user.kyc_status === 'verified' },
    { key: 'setup', label: 'Setup checklist', done: checklist.income && checklist.rule },
  ];
  return {
    percent: Math.round((steps.filter((s) => s.done).length * 100) / steps.length),
    complete: steps.every((s) => s.done),
    steps,
    checklist,
    hasDedicatedAccount: c.accounts > 0,
  };
}

router.get(
  '/onboarding',
  asyncHandler(async (req, res) => {
    res.json(await getOnboarding(req.user));
  })
);

const chartQuery = z.object({ months: z.coerce.number().int().min(2).max(12).default(9) });

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = chartQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const months = parsed.data.months;
    const u = req.user;
    const baseline = u.monthly_salary_kobo;

    const [account, balance, unsplit, wallets, rules, flow, recent, notification, onboarding] = await Promise.all([
      query('SELECT account_number, account_name, bank_name, is_simulated FROM dedicated_accounts WHERE user_id = $1', [u.id]),
      query(`SELECT balance_kobo FROM ledger_accounts WHERE user_id = $1 AND type = 'collection'`, [u.id]),
      query('SELECT COALESCE(SUM(amount_kobo), 0)::bigint AS n FROM pay_ins WHERE user_id = $1 AND split_run_id IS NULL', [u.id]),
      query(
        `SELECT w.id, w.name, w.category, w.color, w.target_kobo, a.balance_kobo
           FROM wallets w JOIN ledger_accounts a ON a.id = w.account_id
          WHERE w.user_id = $1 AND w.archived_at IS NULL ORDER BY w.created_at`,
        [u.id]
      ),
      query(`SELECT method, value, dest_type FROM split_rules WHERE user_id = $1 AND deleted_at IS NULL AND status = 'active'`, [u.id]),
      // Money by month, from the salary account's ledger entries (Lagos months).
      query(
        `SELECT to_char(t.created_at AT TIME ZONE 'Africa/Lagos', 'YYYY-MM') AS m,
                COALESCE(SUM(e.amount_kobo) FILTER (WHERE t.kind = 'pay_in'), 0)::bigint AS salary,
                (COALESCE(SUM(e.amount_kobo) FILTER (WHERE t.kind = 'wallet_allocation'), 0)
                 - COALESCE(SUM(e.amount_kobo) FILTER (WHERE t.kind = 'wallet_move_back'), 0))::bigint AS wallets,
                (COALESCE(SUM(e.amount_kobo) FILTER (WHERE t.kind = 'beneficiary_payout'), 0)
                 - COALESCE(SUM(e.amount_kobo) FILTER (WHERE t.kind = 'payout_reversal'), 0))::bigint AS beneficiaries
           FROM ledger_transactions t
           JOIN ledger_accounts ca ON ca.user_id = $1 AND ca.type = 'collection'
           JOIN ledger_entries e ON e.txn_id = t.id AND e.account_id = ca.id
          WHERE t.user_id = $1 AND t.created_at >= (date_trunc('month', now() AT TIME ZONE 'Africa/Lagos') - make_interval(months => $2::int - 1)) AT TIME ZONE 'Africa/Lagos'
          GROUP BY 1`,
        [u.id, months]
      ),
      queryFeed(u.id, { limit: 5 }),
      query(
        `SELECT id, type, title, body, created_at FROM notifications WHERE user_id = $1 AND read_at IS NULL ORDER BY created_at DESC LIMIT 1`,
        [u.id]
      ),
      getOnboarding(u),
    ]);

    // What the active rules will allocate each month (percentages need a salary baseline).
    const est = (r) => (r.method === 'fixed' ? r.value : baseline ? pctOf(baseline, r.value) : 0);
    const walletRules = rules.rows.filter((r) => r.dest_type === 'wallet').reduce((s, r) => s + est(r), 0);
    const benRules = rules.rows.filter((r) => r.dest_type === 'beneficiary').reduce((s, r) => s + est(r), 0);
    const totalRules = walletRules + benRules;
    const balanceKobo = balance.rows[0]?.balance_kobo ?? 0;

    const byMonth = new Map(flow.rows.map((r) => [r.m, r]));
    const chart = monthKeys(months).map((m) => ({
      month: m,
      salaryKobo: byMonth.get(m)?.salary ?? 0,
      walletsKobo: byMonth.get(m)?.wallets ?? 0,
      beneficiariesKobo: byMonth.get(m)?.beneficiaries ?? 0,
    }));
    const [prev, cur] = chart.slice(-2);
    const walletTotal = wallets.rows.reduce((s, w) => s + w.balance_kobo, 0);
    const acct = account.rows[0];

    res.json({
      user: { firstName: u.first_name, lastName: u.last_name, kycStatus: u.kyc_status },
      account: acct
        ? {
            accountNumber: acct.account_number,
            masked: `****${acct.account_number.slice(-4)}`,
            accountName: acct.account_name,
            bankName: acct.bank_name,
            isSimulated: acct.is_simulated,
          }
        : null,
      salaryBalanceKobo: balanceKobo,
      unsplitKobo: unsplit.rows[0].n,
      salaryChangePercent: prev.salaryKobo > 0 ? Math.round(((cur.salaryKobo - prev.salaryKobo) * 100) / prev.salaryKobo) : null,
      splitAllocation: {
        totalKobo: totalRules,
        activeRules: rules.rowCount,
        percentOfSalary: baseline ? Math.round((totalRules * 100) / baseline) : null,
      },
      wallets: {
        totalKobo: walletTotal,
        count: wallets.rowCount,
        withTargets: wallets.rows.filter((w) => w.target_kobo).length,
        top: wallets.rows.slice(0, 3).map((w) => ({
          id: w.id,
          name: w.name,
          category: w.category,
          color: w.color,
          balanceKobo: w.balance_kobo,
          targetKobo: w.target_kobo,
          progressPercent: w.target_kobo ? Math.min(100, Math.floor((w.balance_kobo * 100) / w.target_kobo)) : null,
        })),
      },
      nextSplitRun: {
        date: nextPayday(u.payday_day),
        // 'ready' = the salary account can cover what the rules will take.
        fundStatus: rules.rowCount === 0 ? 'no_rules' : balanceKobo >= totalRules ? 'ready' : 'unavailable',
        expectedKobo: totalRules,
      },
      partition: {
        baselineKobo: baseline,
        walletsKobo: walletRules,
        beneficiariesKobo: benRules,
        remainingKobo: baseline ? Math.max(0, baseline - totalRules) : null,
        remainingPercent: baseline ? Math.max(0, Math.round(((baseline - totalRules) * 100) / baseline)) : null,
      },
      chart,
      recent: recent.rows.map(toFeedDto),
      latestNotification: notification.rows[0]
        ? { id: notification.rows[0].id, type: notification.rows[0].type, title: notification.rows[0].title, body: notification.rows[0].body, createdAt: notification.rows[0].created_at }
        : null,
      onboarding,
    });
  })
);

export default router;
