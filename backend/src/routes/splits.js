import { Router } from 'express';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';
import { retryItem, runSplit } from '../services/engine.js';

const router = Router();
router.use(requireAuth);

const uuid = (v, what) => {
  const r = z.string().uuid().safeParse(v);
  if (!r.success) throw new HttpError(404, `${what} not found`);
  return r.data;
};

const runDto = (r) => ({
  id: r.id,
  trigger: r.trigger,
  status: r.status,
  baseKobo: r.base_kobo,
  allocatedKobo: r.allocated_kobo,
  remainderKobo: Math.max(0, r.base_kobo - r.allocated_kobo),
  startedAt: r.started_at,
  completedAt: r.completed_at,
});

async function runDetail(userId, runId) {
  const run = (
    await query(
      `SELECT id, trigger, status, base_kobo, allocated_kobo, started_at, completed_at
         FROM split_runs WHERE id = $1 AND user_id = $2`,
      [runId, userId]
    )
  ).rows[0];
  if (!run) throw new HttpError(404, 'Split not found');

  const items = (
    await query(
      `SELECT i.id, i.status, i.amount_kobo, i.failure_reason, i.dest_type,
              r.id AS rule_id, r.name AS rule_name, w.name AS wallet_name, b.account_name, b.bank_name,
              t.reference AS transfer_reference, t.status AS transfer_status
         FROM split_items i
         JOIN split_rules r ON r.id = i.rule_id
         LEFT JOIN wallets w ON w.id = r.wallet_id
         LEFT JOIN beneficiaries b ON b.id = r.beneficiary_id
         LEFT JOIN LATERAL (
           SELECT reference, status FROM transfers WHERE split_item_id = i.id ORDER BY created_at DESC LIMIT 1
         ) t ON TRUE
        WHERE i.run_id = $1
        ORDER BY r.priority, i.created_at`,
      [runId]
    )
  ).rows;

  return {
    run: runDto(run),
    items: items.map((i) => ({
      id: i.id,
      ruleId: i.rule_id,
      ruleName: i.rule_name,
      destType: i.dest_type,
      destination: i.dest_type === 'wallet' ? i.wallet_name : `${i.account_name} (${i.bank_name})`,
      amountKobo: i.amount_kobo,
      status: i.status,
      failureReason: i.failure_reason,
      transferReference: i.transfer_reference,
      transferStatus: i.transfer_status,
      canRetry: i.status === 'failed' || i.status === 'skipped',
    })),
  };
}

// Manual "Run split now". Requires an Idempotency-Key header so a double-click can never run it twice.
const runSchema = z.object({ amountKobo: z.number().int().positive().max(1_000_000_000_000).optional() });

router.post(
  '/run',
  validate(runSchema),
  asyncHandler(async (req, res) => {
    const key = req.get('Idempotency-Key');
    if (!key || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) {
      throw new HttpError(400, 'Idempotency-Key header is required (8-64 chars)');
    }
    const result = await runSplit(req.user.id, {
      trigger: 'manual',
      cycleKey: `manual:${key}`,
      manualAmountKobo: req.body.amountKobo ?? null,
    });

    if (result.skipped === 'NO_RULES') throw new HttpError(422, 'Create at least one active split rule first');
    if (result.skipped === 'NO_INCOME') {
      throw new HttpError(422, 'There is no new income to split. Receive a pay-in first, or choose an amount from your balance.');
    }
    const detail = await runDetail(req.user.id, result.runId);
    res.status(result.duplicate ? 200 : 201).json({ duplicate: !!result.duplicate, ...detail });
  })
);

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const { page, limit } = parsed.data;

    const [total, rows, next] = await Promise.all([
      query('SELECT count(*)::int AS n FROM split_runs WHERE user_id = $1', [req.user.id]),
      query(
        `SELECT r.id, r.trigger, r.status, r.base_kobo, r.allocated_kobo, r.started_at, r.completed_at,
                (SELECT count(*)::int FROM split_items i WHERE i.run_id = r.id) AS item_count,
                (SELECT count(*)::int FROM split_items i WHERE i.run_id = r.id AND i.status IN ('failed','skipped')) AS problem_count
           FROM split_runs r WHERE r.user_id = $1 ORDER BY r.started_at DESC LIMIT $2 OFFSET $3`,
        [req.user.id, limit, (page - 1) * limit]
      ),
      // Next scheduled payday, for the "Expected next split run" card.
      query('SELECT payday_day FROM users WHERE id = $1', [req.user.id]),
    ]);

    res.json({
      total: total.rows[0].n,
      page,
      limit,
      paydayDay: next.rows[0].payday_day,
      runs: rows.rows.map((r) => ({ ...runDto(r), itemCount: r.item_count, problemCount: r.problem_count })),
    });
  })
);

router.post(
  '/items/:id/retry',
  asyncHandler(async (req, res) => {
    const result = await retryItem(req.user.id, uuid(req.params.id, 'Item'));
    res.json(await runDetail(req.user.id, result.runId));
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await runDetail(req.user.id, uuid(req.params.id, 'Split')));
  })
);

export default router;
