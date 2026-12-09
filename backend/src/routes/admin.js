import { Router } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { issueSession, requireAdmin, requireAuth, toUserDto } from '../middleware/auth.js';
import { processPayIn } from '../services/engine.js';
import { queryFeed, toFeedDto } from '../services/feed.js';

const router = Router();

// ───────────── Admin sign-in (the only admin route that does not need a session) ─────────────
// Same password check as the app's login, but it only ever signs in accounts with role = 'admin',
// and a wrong email, wrong password and "not an admin" all look identical to the caller.
const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
  remember: z.boolean().optional(),
});
const DUMMY_HASH = await argon2.hash('paysplit-admin-timing-dummy'); // keeps timing the same for unknown emails

router.post(
  '/auth/login',
  rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false }),
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password, remember } = req.body;
    const { rows } = await query(
      `SELECT id, first_name, last_name, email, phone, country, email_verified, password_hash,
              kyc_status, kyc_tier, employer, monthly_salary_kobo, payday_day, onboarding_done, role, avatar_updated_at
         FROM users WHERE email = $1 AND role = 'admin'`,
      [email]
    );
    const u = rows[0];
    const ok = await argon2.verify(u?.password_hash || DUMMY_HASH, password).catch(() => false);
    if (!u || !u.password_hash || !ok) throw new HttpError(401, 'Invalid email or password');
    issueSession(res, u.id, remember === true);
    res.json({ user: toUserDto({ ...u, has_password: true }) });
  })
);

// Everything below: signed in AND an admin, on every request.
router.use(requireAuth, requireAdmin);
router.use(rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: true, legacyHeaders: false }));

// ───────────── Helpers ─────────────
const parse = (schema, input) => {
  const r = schema.safeParse(input);
  if (!r.success) throw new HttpError(400, 'Invalid query', r.error.flatten().fieldErrors);
  return r.data;
};
const employeeId = (req) => {
  const r = z.string().uuid().safeParse(req.params.id);
  if (!r.success) throw new HttpError(404, 'Employee not found');
  return r.data;
};
const getEmployee = async (id) => {
  const { rows } = await query(
    `SELECT id, first_name, last_name, email, phone, country, email_verified, kyc_status, employer,
            monthly_salary_kobo, payday_day, created_at, avatar_updated_at
       FROM users WHERE id = $1 AND role = 'user'`,
    [id]
  );
  if (!rows[0]) throw new HttpError(404, 'Employee not found');
  return rows[0];
};
const fullName = (u) => `${u.first_name} ${u.last_name}`;
const maskTail = (num, stars = 6) => (num ? `${'*'.repeat(stars)}${String(num).slice(-4)}` : null);
const maskPhone = (p) => (p ? p.replace(/^(\+\d{3})(\d{3})\d{3}(\d{4})$/, '$1 $2 ••• $3') : null);
const escapeLike = (s) => s.replace(/[\\%_]/g, '\\$&');
const LAGOS_MONTH = (col) => `to_char(${col} AT TIME ZONE 'Africa/Lagos', 'YYYY-MM')`;
const PAID_THIS_MONTH = `EXISTS (SELECT 1 FROM pay_ins p WHERE p.user_id = u.id AND ${LAGOS_MONTH('p.created_at')} = ${LAGOS_MONTH('now()')})`;

/** Next calendar date (Lagos, UTC+1) a given day-of-month falls on, as YYYY-MM-DD. */
function nextPayday(day) {
  if (!day) return null;
  const lagos = new Date(Date.now() + 3600_000);
  let month = lagos.getUTCMonth();
  if (lagos.getUTCDate() > day) month += 1;
  return new Date(Date.UTC(lagos.getUTCFullYear(), month, day)).toISOString().slice(0, 10);
}

// ───────────── Overview ─────────────
router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [counts, paid, users, payments] = await Promise.all([
      query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE kyc_status = 'verified')::int AS verified,
                count(*) FILTER (WHERE kyc_status = 'pending')::int AS pending
           FROM users WHERE role = 'user'`
      ),
      query(
        `SELECT COALESCE(SUM(p.amount_kobo), 0)::bigint AS total, count(DISTINCT p.user_id)::int AS employees
           FROM pay_ins p JOIN users u ON u.id = p.user_id WHERE u.role = 'user'`
      ),
      query(
        `SELECT id, first_name, last_name, email, created_at, kyc_status, email_verified
           FROM users WHERE role = 'user' ORDER BY created_at DESC LIMIT 5`
      ),
      query(
        `SELECT p.id, p.amount_kobo, p.created_at, p.split_run_id, u.id AS user_id, u.first_name, u.last_name, u.email
           FROM pay_ins p JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 5`
      ),
    ]);
    const c = counts.rows[0];
    res.json({
      totals: {
        users: c.total,
        verified: c.verified,
        pending: c.pending,
        verificationRate: c.total ? Math.round((c.verified * 100) / c.total) : 0,
        salaryPaidKobo: paid.rows[0].total,
        employeesPaid: paid.rows[0].employees,
      },
      recentUsers: users.rows.map((u) => ({
        id: u.id,
        name: fullName(u),
        email: u.email,
        joinedAt: u.created_at,
        kycStatus: u.kyc_status,
        status: u.email_verified ? 'Active' : 'Awaiting email',
      })),
      recentPayments: payments.rows.map((p) => ({
        id: p.id,
        payId: `pay-${p.id.slice(0, 8)}`,
        userId: p.user_id,
        name: `${p.first_name} ${p.last_name}`,
        email: p.email,
        amountKobo: p.amount_kobo,
        createdAt: p.created_at,
        status: p.split_run_id ? 'Completed' : 'Received',
      })),
    });
  })
);

// ───────────── Employees ─────────────
const listQuery = z.object({
  filter: z.enum(['all', 'verified', 'unverified']).default('all'),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

router.get(
  '/users',
  asyncHandler(async (req, res) => {
    const p = parse(listQuery, req.query);
    const where = [`u.role = 'user'`];
    const params = [];
    if (p.filter === 'verified') where.push(`u.kyc_status = 'verified'`);
    if (p.filter === 'unverified') where.push(`u.kyc_status <> 'verified'`);
    if (p.q) {
      params.push(`%${escapeLike(p.q)}%`);
      where.push(`(u.first_name || ' ' || u.last_name ILIKE $${params.length} ESCAPE '\\' OR u.email ILIKE $${params.length} ESCAPE '\\')`);
    }
    const clause = where.join(' AND ');

    const total = (await query(`SELECT count(*)::int AS n FROM users u WHERE ${clause}`, params)).rows[0].n;
    const { rows } = await query(
      `SELECT u.id, u.first_name, u.last_name, u.email, u.country, u.created_at, u.kyc_status, u.monthly_salary_kobo, u.payday_day,
              d.bank_name, d.account_number,
              (SELECT k.method FROM kyc_verifications k
                WHERE k.user_id = u.id AND k.id_status = 'verified' AND k.liveness_status = 'verified'
                ORDER BY k.created_at DESC LIMIT 1) AS kyc_method,
              COALESCE((SELECT SUM(amount_kobo) FROM pay_ins p WHERE p.user_id = u.id), 0)::bigint AS total_paid,
              ${PAID_THIS_MONTH} AS paid_this_month
         FROM users u LEFT JOIN dedicated_accounts d ON d.user_id = u.id
        WHERE ${clause}
        ORDER BY u.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, p.limit, (p.page - 1) * p.limit]
    );

    res.json({
      total,
      page: p.page,
      limit: p.limit,
      items: rows.map((u) => ({
        id: u.id,
        name: fullName(u),
        email: u.email,
        country: u.country,
        joinedAt: u.created_at,
        kycStatus: u.kyc_status,
        kycMethod: u.kyc_method,
        salaryAccount: u.account_number ? { bankName: u.bank_name, masked: maskTail(u.account_number) } : null,
        totalPaidKobo: u.total_paid,
        paydayDay: u.payday_day,
        salaryKobo: u.monthly_salary_kobo,
        paidThisMonth: u.paid_this_month,
        canPay: !u.paid_this_month && !!u.monthly_salary_kobo && !!u.account_number,
      })),
    });
  })
);

router.get(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    const u = await getEmployee(id);
    const [wallets, bens, rules, acct, paid] = await Promise.all([
      query(
        `SELECT count(*)::int AS n, COALESCE(SUM(a.balance_kobo), 0)::bigint AS total
           FROM wallets w JOIN ledger_accounts a ON a.id = w.account_id WHERE w.user_id = $1 AND w.archived_at IS NULL`,
        [id]
      ),
      query(`SELECT count(*)::int AS n, count(DISTINCT category)::int AS categories FROM beneficiaries WHERE user_id = $1 AND archived_at IS NULL`, [id]),
      query(`SELECT count(*)::int AS n FROM split_rules WHERE user_id = $1 AND deleted_at IS NULL AND status = 'active'`, [id]),
      query('SELECT 1 FROM dedicated_accounts WHERE user_id = $1', [id]),
      query(`SELECT ${PAID_THIS_MONTH} AS paid FROM users u WHERE u.id = $1`, [id]),
    ]);
    const paidThisMonth = paid.rows[0].paid;
    res.json({
      employee: {
        id: u.id,
        name: fullName(u),
        email: u.email,
        country: u.country,
        joinedAt: u.created_at,
        kycStatus: u.kyc_status,
        employer: u.employer,
        avatarVersion: u.avatar_updated_at ? new Date(u.avatar_updated_at).getTime() : null,
      },
      stats: {
        wallets: { count: wallets.rows[0].n, totalKobo: wallets.rows[0].total },
        beneficiaries: { count: bens.rows[0].n, categories: bens.rows[0].categories },
        activeRules: rules.rows[0].n,
        paydayDay: u.payday_day,
      },
      salary: {
        amountKobo: u.monthly_salary_kobo,
        paidThisMonth,
        hasAccount: acct.rowCount > 0,
        canPay: !paidThisMonth && !!u.monthly_salary_kobo && acct.rowCount > 0,
      },
    });
  })
);

// Employee photo for the detail header (admins only).
router.get(
  '/users/:id/avatar',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    await getEmployee(id);
    const { rows } = await query('SELECT avatar FROM users WHERE id = $1', [id]);
    if (!rows[0]?.avatar) throw new HttpError(404, 'No profile photo');
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
    res.send(rows[0].avatar);
  })
);

// ── Per-employee tabs (read only) ──
const feedQuery = z.object({
  filter: z.enum(['all', 'salary', 'wallet', 'beneficiary']).default('all'),
  flow: z.enum(['in', 'out']).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

router.get(
  '/users/:id/transactions',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    await getEmployee(id);
    const p = parse(feedQuery, req.query);
    const { total, rows } = await queryFeed(id, { ...p, offset: (p.page - 1) * p.limit });
    res.json({ total, page: p.page, limit: p.limit, items: rows.map(toFeedDto) });
  })
);

router.get(
  '/users/:id/rules',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    await getEmployee(id);
    const { rows } = await query(
      `SELECT r.id, r.name, r.priority, r.dest_type, r.method, r.value, r.status, r.created_at,
              w.name AS wallet_name, b.account_name, b.bank_name,
              COALESCE((SELECT SUM(si.amount_kobo) FROM split_items si JOIN split_runs sr ON sr.id = si.run_id
                         WHERE si.rule_id = r.id AND si.status = 'success'
                           AND sr.started_at >= date_trunc('month', now())), 0)::bigint AS allocated_month
         FROM split_rules r
         LEFT JOIN wallets w ON w.id = r.wallet_id
         LEFT JOIN beneficiaries b ON b.id = r.beneficiary_id
        WHERE r.user_id = $1 AND r.deleted_at IS NULL
        ORDER BY r.priority, r.created_at LIMIT 100`,
      [id]
    );
    res.json({
      rules: rows.map((r) => ({
        id: r.id,
        name: r.name,
        status: r.status,
        destType: r.dest_type,
        destination: {
          name: r.dest_type === 'wallet' ? r.wallet_name : r.account_name,
          detail: r.dest_type === 'wallet' ? 'wallet' : r.bank_name,
        },
        method: r.method,
        value: r.value, // kobo for 'fixed', basis points for 'percent'
        allocatedThisMonthKobo: r.allocated_month,
        createdAt: r.created_at,
      })),
    });
  })
);

router.get(
  '/users/:id/wallets',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    await getEmployee(id);
    const { rows } = await query(
      `SELECT w.id, w.name, w.category, w.color, w.target_kobo, w.created_at, a.balance_kobo
         FROM wallets w JOIN ledger_accounts a ON a.id = w.account_id
        WHERE w.user_id = $1 AND w.archived_at IS NULL ORDER BY w.created_at LIMIT 100`,
      [id]
    );
    res.json({
      wallets: rows.map((w) => ({
        id: w.id,
        name: w.name,
        category: w.category,
        color: w.color,
        balanceKobo: w.balance_kobo,
        targetKobo: w.target_kobo,
        progressPercent: w.target_kobo ? Math.min(100, Math.floor((Number(w.balance_kobo) * 100) / Number(w.target_kobo))) : null,
        createdAt: w.created_at,
      })),
    });
  })
);

router.get(
  '/users/:id/beneficiaries',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    const u = await getEmployee(id);
    const { rows } = await query(
      `SELECT b.id, b.account_name, b.bank_name, b.account_number, b.category,
              EXISTS (SELECT 1 FROM split_rules r WHERE r.beneficiary_id = b.id AND r.deleted_at IS NULL AND r.status = 'active') AS active
         FROM beneficiaries b WHERE b.user_id = $1 AND b.archived_at IS NULL ORDER BY b.created_at DESC LIMIT 100`,
      [id]
    );
    const next = nextPayday(u.payday_day);
    res.json({
      beneficiaries: rows.map((b) => ({
        id: b.id,
        accountName: b.account_name,
        bankName: b.bank_name,
        maskedAccount: maskTail(b.account_number, 5), // admins never see full account numbers
        category: b.category,
        status: b.active ? 'active' : 'paused',
        nextSplit: b.active ? next : null,
      })),
    });
  })
);

router.get(
  '/users/:id/verification',
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    const u = await getEmployee(id);
    const [acct, kyc] = await Promise.all([
      query('SELECT account_number, account_name, bank_name FROM dedicated_accounts WHERE user_id = $1', [id]),
      query(
        `SELECT method, id_last4, id_status, liveness_status, created_at
           FROM kyc_verifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [id]
      ),
    ]);
    const a = acct.rows[0];
    const k = kyc.rows[0];
    const label = { verified: 'Approved', failed: 'Rejected', pending: 'Pending' };
    res.json({
      account: a ? { accountNumber: a.account_number, accountName: a.account_name, bankName: a.bank_name } : null,
      checklist: k
        ? [
            { label: 'Biometric Selfie', status: label[k.liveness_status], submittedAt: k.created_at, by: 'Automated Liveness AI' },
            { label: k.method === 'nin' ? 'NIN' : 'BVN', status: label[k.id_status], submittedAt: k.created_at, by: 'Identity provider' },
          ]
        : [],
      other: {
        salaryKobo: u.monthly_salary_kobo,
        phone: maskPhone(u.phone),
        idMethod: k?.method || null,
        idMasked: k ? maskTail(k.id_last4, 6) : null,
      },
    });
  })
);

// ───────────── Pay salary ─────────────
// The employer-side action: credits the employee's salary account with their monthly salary, which triggers
// their split rules exactly like a real bank transfer would. Safe against double clicks and retries: one payment
// per employee per Lagos calendar month, enforced by a unique reference in the database.
router.post(
  '/users/:id/pay-salary',
  rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }),
  asyncHandler(async (req, res) => {
    const id = employeeId(req);
    const u = await getEmployee(id);
    if (!u.monthly_salary_kobo) throw new HttpError(422, `${u.first_name} has not set a monthly salary yet`);

    const acct = await query('SELECT 1 FROM dedicated_accounts WHERE user_id = $1', [id]);
    if (!acct.rowCount) throw new HttpError(422, `${u.first_name} does not have a salary account yet`);

    const { rows } = await query(
      `SELECT ${LAGOS_MONTH('now()')} AS month, ${PAID_THIS_MONTH} AS paid FROM users u WHERE u.id = $1`,
      [id]
    );
    if (rows[0].paid) throw new HttpError(409, `${u.first_name} has already been paid this month`);

    const reference = `admin_salary:${id}:${rows[0].month}`;
    const result = await processPayIn({
      userId: id,
      reference,
      amountKobo: Number(u.monthly_salary_kobo),
      source: 'admin',
      senderName: u.employer || 'Employer',
    });
    if (result.duplicate) throw new HttpError(409, `${u.first_name} has already been paid this month`);

    await query(`INSERT INTO admin_audit_log (admin_id, action, target_user_id, details) VALUES ($1, 'pay_salary', $2, $3::jsonb)`, [
      req.user.id,
      id,
      JSON.stringify({ reference, amountKobo: Number(u.monthly_salary_kobo), month: rows[0].month }),
    ]).catch((err) => console.error('[admin] audit log failed:', err.message)); // never hide a payment that went through

    res.status(201).json({ paid: true, amountKobo: Number(u.monthly_salary_kobo), splitStatus: result.split?.status ?? null });
  })
);

export default router;
