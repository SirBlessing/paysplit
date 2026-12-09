import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

const MAX_RULES = 30;
const MAX_KOBO = 1_000_000_000_000; // ₦10bn

// ── Money helpers (BigInt so base × basis-points can never lose precision) ──
const pctOf = (baseKobo, bps) => Number((BigInt(baseKobo) * BigInt(bps)) / 10_000n); // floors
const naira = (kobo) => `₦${(kobo / 100).toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

// ── Schemas ──
// API: `value` is kobo for 'fixed', or a percent like 12.5 for 'percent'. Stored: kobo / basis points.
const ruleFields = z.object({
  name: z.string().trim().min(1).max(80),
  priority: z.number().int().min(1).max(100).default(10),
  destType: z.enum(['wallet', 'beneficiary']),
  walletId: z.string().uuid().optional(),
  beneficiaryId: z.string().uuid().optional(),
  method: z.enum(['fixed', 'percent']),
  value: z.number().positive(),
});

const checkRule = (r, ctx) => {
  const bad = (path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (r.destType === 'wallet' && !r.walletId) bad('walletId', 'Choose a wallet');
  if (r.destType === 'beneficiary' && !r.beneficiaryId) bad('beneficiaryId', 'Choose a recipient');
  if (r.method === 'fixed') {
    if (!Number.isInteger(r.value) || r.value < 100) bad('value', 'Minimum fixed amount is ₦1');
    else if (r.value > MAX_KOBO) bad('value', 'Amount is too large');
  } else {
    const bps = r.value * 100;
    if (r.value < 0.01 || r.value > 100) bad('value', 'Percentage must be between 0.01 and 100');
    else if (Math.abs(bps - Math.round(bps)) > 1e-9) bad('value', 'Use at most 2 decimal places');
  }
};

const createSchema = ruleFields.superRefine(checkRule);
const statusField = z.enum(['active', 'paused']);
const updateSchema = ruleFields
  .partial()
  .extend({ status: statusField.optional() })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const incomeSchema = z.object({
  employer: z.string().trim().max(80).optional(),
  monthlySalaryKobo: z.number().int().positive().max(MAX_KOBO),
  paydayDay: z.number().int().min(1).max(28),
});

const storedValue = (method, value) => (method === 'percent' ? Math.round(value * 100) : value);
const displayValue = (method, stored) => (method === 'percent' ? stored / 100 : stored);

// ── Validation: total allocation must fit inside 100% / the monthly salary ──
function assertAllocationFits(rules, baselineKobo) {
  const percentBps = rules.filter((r) => r.method === 'percent').reduce((s, r) => s + r.value, 0);
  if (percentBps > 10_000) {
    throw new HttpError(422, `Percentage rules would add up to ${percentBps / 100}% (maximum 100%)`);
  }
  if (baselineKobo) {
    const total = rules.reduce(
      (s, r) => s + (r.method === 'fixed' ? r.value : pctOf(baselineKobo, r.value)),
      0
    );
    if (total > baselineKobo) {
      throw new HttpError(
        422,
        `These rules would allocate ${naira(total)}, which is ${naira(total - baselineKobo)} more than your monthly salary of ${naira(baselineKobo)}`
      );
    }
  }
}

async function assertDestination(c, userId, { destType, walletId, beneficiaryId }) {
  if (destType === 'wallet') {
    const r = await c.query('SELECT 1 FROM wallets WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [walletId, userId]);
    if (!r.rowCount) throw new HttpError(404, 'Wallet not found');
  } else {
    const r = await c.query('SELECT 1 FROM beneficiaries WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [beneficiaryId, userId]);
    if (!r.rowCount) throw new HttpError(404, 'Recipient not found');
  }
}

/** Active rules for the user, optionally excluding one (the one being edited). */
async function activeRules(c, userId, excludeId = null) {
  const { rows } = await c.query(
    `SELECT id, method, value FROM split_rules
      WHERE user_id = $1 AND deleted_at IS NULL AND status = 'active' AND ($2::uuid IS NULL OR id <> $2)`,
    [userId, excludeId]
  );
  return rows;
}

async function lockUser(c, userId) {
  const { rows } = await c.query('SELECT monthly_salary_kobo FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return rows[0].monthly_salary_kobo;
}

const idParam = (req) => {
  const r = z.string().uuid().safeParse(req.params.id);
  if (!r.success) throw new HttpError(404, 'Rule not found');
  return r.data;
};

const RULE_SELECT = `
  SELECT r.id, r.name, r.priority, r.dest_type, r.wallet_id, r.beneficiary_id, r.method, r.value, r.status,
         r.created_at, r.updated_at, w.name AS wallet_name, b.account_name, b.bank_name,
         COALESCE((SELECT SUM(si.amount_kobo) FROM split_items si JOIN split_runs sr ON sr.id = si.run_id
                    WHERE si.rule_id = r.id AND si.status = 'success'
                      AND sr.started_at >= date_trunc('month', now())), 0)::bigint AS allocated_month
    FROM split_rules r
    LEFT JOIN wallets w ON w.id = r.wallet_id
    LEFT JOIN beneficiaries b ON b.id = r.beneficiary_id`;

const toDto = (r, baselineKobo) => ({
  id: r.id,
  name: r.name,
  priority: r.priority,
  status: r.status,
  destType: r.dest_type,
  destination: {
    id: r.dest_type === 'wallet' ? r.wallet_id : r.beneficiary_id,
    name: r.dest_type === 'wallet' ? r.wallet_name : `${r.account_name} (${r.bank_name})`,
  },
  method: r.method,
  value: r.value, // kobo for 'fixed', basis points for 'percent' (1000 = 10%)
  estimatedKobo: r.method === 'fixed' ? r.value : baselineKobo ? pctOf(baselineKobo, r.value) : null,
  allocatedThisMonthKobo: r.allocated_month,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

async function getRule(db, userId, id) {
  const { rows } = await db.query(`${RULE_SELECT} WHERE r.id = $1 AND r.user_id = $2 AND r.deleted_at IS NULL`, [id, userId]);
  if (!rows[0]) throw new HttpError(404, 'Rule not found');
  return rows[0];
}

// ── Routes ──

const listQuery = z.object({
  status: z.enum(['all', 'active', 'paused']).default('all'),
  q: z.string().trim().max(60).optional(),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const { status, q } = parsed.data;
    const baseline = req.user.monthly_salary_kobo;

    // Summary always covers ALL active rules, whatever the list filter is.
    const { rows: all } = await query(
      `${RULE_SELECT} WHERE r.user_id = $1 AND r.deleted_at IS NULL ORDER BY r.priority, r.created_at`,
      [req.user.id]
    );
    const dtos = all.map((r) => toDto(r, baseline));
    const active = dtos.filter((r) => r.status === 'active');
    const totalKobo = active.reduce((s, r) => s + (r.estimatedKobo ?? 0), 0);

    const needle = q?.toLowerCase();
    const items = dtos.filter(
      (r) =>
        (status === 'all' || r.status === status) &&
        (!needle || r.name.toLowerCase().includes(needle) || r.destination.name.toLowerCase().includes(needle))
    );

    res.json({
      summary: {
        baselineKobo: baseline,
        totalAllocatedKobo: totalKobo,
        remainderKobo: baseline ? Math.max(0, baseline - totalKobo) : null,
        overAllocatedKobo: baseline ? Math.max(0, totalKobo - baseline) : 0,
        percentOfSalary: baseline ? Math.round((totalKobo * 100) / baseline) : null,
        segments: active.map((r) => ({ ruleId: r.id, name: r.destination.name, amountKobo: r.estimatedKobo })),
      },
      rules: items,
    });
  })
);

router.post(
  '/',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const b = req.body;
    const stored = storedValue(b.method, b.value);

    const created = await withTransaction(async (c) => {
      const baseline = await lockUser(c, req.user.id);
      const count = await c.query('SELECT count(*)::int AS n FROM split_rules WHERE user_id = $1 AND deleted_at IS NULL', [req.user.id]);
      if (count.rows[0].n >= MAX_RULES) throw new HttpError(422, `You can have up to ${MAX_RULES} rules`);

      await assertDestination(c, req.user.id, b);
      assertAllocationFits([...(await activeRules(c, req.user.id)), { method: b.method, value: stored }], baseline);

      const ins = await c.query(
        `INSERT INTO split_rules (user_id, name, priority, dest_type, wallet_id, beneficiary_id, method, value)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          req.user.id,
          b.name,
          b.priority,
          b.destType,
          b.destType === 'wallet' ? b.walletId : null,
          b.destType === 'beneficiary' ? b.beneficiaryId : null,
          b.method,
          stored,
        ]
      );
      return { row: await getRule(c, req.user.id, ins.rows[0].id), baseline };
    });
    res.status(201).json({ rule: toDto(created.row, created.baseline) });
  })
);

router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const id = idParam(req);

    const result = await withTransaction(async (c) => {
      const baseline = await lockUser(c, req.user.id);
      const current = await getRule(c, req.user.id, id);

      // Merge the change onto the current rule, then validate the whole thing again.
      const merged = {
        name: current.name,
        priority: current.priority,
        destType: current.dest_type,
        walletId: current.wallet_id ?? undefined,
        beneficiaryId: current.beneficiary_id ?? undefined,
        method: current.method,
        value: displayValue(current.method, current.value),
        ...req.body,
      };
      if (merged.destType === 'wallet') merged.beneficiaryId = undefined;
      else merged.walletId = undefined;

      const { status: newStatus, ...fields } = merged;
      const parsed = createSchema.safeParse(fields);
      if (!parsed.success) throw new HttpError(400, 'Validation failed', parsed.error.flatten().fieldErrors);
      const r = parsed.data;
      const stored = storedValue(r.method, r.value);
      const status = newStatus ?? current.status;

      await assertDestination(c, req.user.id, r);
      if (status === 'active') {
        assertAllocationFits([...(await activeRules(c, req.user.id, id)), { method: r.method, value: stored }], baseline);
      }

      await c.query(
        `UPDATE split_rules
            SET name = $3, priority = $4, dest_type = $5, wallet_id = $6, beneficiary_id = $7,
                method = $8, value = $9, status = $10, updated_at = now()
          WHERE id = $1 AND user_id = $2`,
        [
          id,
          req.user.id,
          r.name,
          r.priority,
          r.destType,
          r.destType === 'wallet' ? r.walletId : null,
          r.destType === 'beneficiary' ? r.beneficiaryId : null,
          r.method,
          stored,
          status,
        ]
      );
      return { row: await getRule(c, req.user.id, id), baseline };
    });
    res.json({ rule: toDto(result.row, result.baseline) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await withTransaction(async (c) => {
      await lockUser(c, req.user.id);
      await getRule(c, req.user.id, id);
      // Soft delete: past split runs keep referencing the rule for history and receipts.
      await c.query('UPDATE split_rules SET deleted_at = now(), updated_at = now() WHERE id = $1', [id]);
    });
    res.json({ message: 'Rule deleted' });
  })
);

// Onboarding "Income" step: the salary baseline that percentages and the allocation bar use.
router.put(
  '/income',
  validate(incomeSchema),
  asyncHandler(async (req, res) => {
    const { employer, monthlySalaryKobo, paydayDay } = req.body;
    await query(
      'UPDATE users SET employer = $2, monthly_salary_kobo = $3, payday_day = $4 WHERE id = $1',
      [req.user.id, employer || null, monthlySalaryKobo, paydayDay]
    );
    res.json({ employer: employer || null, monthlySalaryKobo, paydayDay });
  })
);

export default router;
