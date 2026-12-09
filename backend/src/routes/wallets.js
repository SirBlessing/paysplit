import { Router } from 'express';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';
import { createWalletAccount, ensureCollectionAccount, transferBetween } from '../services/ledger.js';

const router = Router();
router.use(requireAuth);

const CATEGORIES = ['Savings', 'Emergency', 'Vacation', 'Investment', 'Rent & Housing', 'Education', 'Health', 'Other'];
const COLORS = ['green', 'orange', 'purple', 'blue', 'black', 'red'];
const MAX_WALLETS = 20;

const kobo = z.number().int().positive().max(1_000_000_000_000); // up to ₦10bn
const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  category: z.enum(CATEGORIES).default('Savings'),
  targetKobo: kobo.nullable().default(null),
  color: z.enum(COLORS).default('green'),
});
const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    category: z.enum(CATEGORIES),
    targetKobo: kobo.nullable(),
    color: z.enum(COLORS),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const moveSchema = z.object({ direction: z.enum(['in', 'out']), amountKobo: kobo });

const toDto = (w) => ({
  id: w.id,
  name: w.name,
  category: w.category,
  color: w.color,
  targetKobo: w.target_kobo,
  balanceKobo: w.balance_kobo,
  progressPercent: w.target_kobo ? Math.min(100, Math.floor((w.balance_kobo * 100) / w.target_kobo)) : null,
  createdAt: w.created_at,
});

const WALLET_SELECT = `
  SELECT w.id, w.account_id, w.name, w.category, w.target_kobo, w.color, w.created_at, a.balance_kobo
    FROM wallets w JOIN ledger_accounts a ON a.id = w.account_id`;

async function getWallet(db, userId, id) {
  const { rows } = await db.query(
    `${WALLET_SELECT} WHERE w.id = $1 AND w.user_id = $2 AND w.archived_at IS NULL`,
    [id, userId]
  );
  if (!rows[0]) throw new HttpError(404, 'Wallet not found');
  return rows[0];
}

const uuid = z.string().uuid();
const walletId = (req) => {
  const r = uuid.safeParse(req.params.id);
  if (!r.success) throw new HttpError(404, 'Wallet not found');
  return r.data;
};

// List wallets + total across them
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${WALLET_SELECT} WHERE w.user_id = $1 AND w.archived_at IS NULL ORDER BY w.created_at`, [
      req.user.id,
    ]);
    res.json({
      wallets: rows.map(toDto),
      totalKobo: rows.reduce((sum, w) => sum + w.balance_kobo, 0),
    });
  })
);

router.post(
  '/',
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const { name, category, targetKobo, color } = req.body;
    const walletRow = await withTransaction(async (c) => {
      // Serialise per user so the limit and name checks can't race.
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const { rows } = await c.query(
        'SELECT lower(name) AS n FROM wallets WHERE user_id = $1 AND archived_at IS NULL',
        [req.user.id]
      );
      if (rows.length >= MAX_WALLETS) throw new HttpError(422, `You can have up to ${MAX_WALLETS} wallets`);
      if (rows.some((r) => r.n === name.toLowerCase())) throw new HttpError(409, 'You already have a wallet with that name');

      const accountId = await createWalletAccount(c, req.user.id);
      const ins = await c.query(
        `INSERT INTO wallets (user_id, account_id, name, category, target_kobo, color)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [req.user.id, accountId, name, category, targetKobo, color]
      );
      return getWallet(c, req.user.id, ins.rows[0].id);
    });
    res.status(201).json({ wallet: toDto(walletRow) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const w = await getWallet({ query }, req.user.id, walletId(req));

    const stats = await query(
      `SELECT
         COALESCE(SUM(e.amount_kobo) FILTER (WHERE e.direction = 'credit' AND t.kind = 'wallet_allocation'), 0)::bigint AS allocated,
         COALESCE(SUM(e.amount_kobo) FILTER (WHERE e.direction = 'debit'  AND t.kind = 'wallet_move_back'), 0)::bigint AS moved_back
       FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.txn_id
       WHERE e.account_id = $1`,
      [w.account_id]
    );
    const rules = await query(
      `SELECT id, name, method, value, status, updated_at FROM split_rules
        WHERE wallet_id = $1 AND deleted_at IS NULL ORDER BY priority, created_at`,
      [w.id]
    );

    res.json({
      wallet: toDto(w),
      totalAllocatedKobo: stats.rows[0].allocated,
      totalMovedBackKobo: stats.rows[0].moved_back,
      linkedRules: rules.rows.map((r) => ({
        id: r.id,
        name: r.name,
        method: r.method,
        value: r.value, // kobo for 'fixed', basis points for 'percent'
        status: r.status,
        updatedAt: r.updated_at,
      })),
    });
  })
);

const historyQuery = z.object({
  filter: z.enum(['all', 'allocated', 'moved']).default('all'),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

router.get(
  '/:id/transactions',
  asyncHandler(async (req, res) => {
    const w = await getWallet({ query }, req.user.id, walletId(req));
    const parsed = historyQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const { filter, q, page, limit } = parsed.data;
    const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;

    const where = `e.account_id = $1
      AND ($2 = 'all' OR ($2 = 'allocated' AND e.direction = 'credit') OR ($2 = 'moved' AND e.direction = 'debit'))
      AND ($3::text IS NULL OR t.reference ILIKE $3 OR t.description ILIKE $3)`;

    const [total, rows] = await Promise.all([
      query(
        `SELECT count(*)::int AS n FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.txn_id WHERE ${where}`,
        [w.account_id, filter, like]
      ),
      query(
        `SELECT t.id, t.reference, t.kind, t.description, t.created_at, e.direction, e.amount_kobo,
                'PAY-' || to_char(t.created_at AT TIME ZONE 'Africa/Lagos', 'YYYYMMDD') || '-' || upper(substr(md5(t.reference), 1, 4)) AS display_ref
           FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.txn_id
          WHERE ${where}
          ORDER BY t.created_at DESC, e.id DESC LIMIT $4 OFFSET $5`,
        [w.account_id, filter, like, limit, (page - 1) * limit]
      ),
    ]);

    res.json({
      total: total.rows[0].n,
      page,
      limit,
      items: rows.rows.map((r) => ({
        id: r.id,
        reference: r.display_ref,
        kind: r.kind,
        description: r.description,
        status: 'success',
        amountKobo: r.direction === 'credit' ? r.amount_kobo : -r.amount_kobo,
        createdAt: r.created_at,
      })),
    });
  })
);

router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const id = walletId(req);
    const updated = await withTransaction(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      await getWallet(c, req.user.id, id);

      if (req.body.name) {
        const dup = await c.query(
          `SELECT 1 FROM wallets WHERE user_id = $1 AND archived_at IS NULL AND id <> $2 AND lower(name) = lower($3)`,
          [req.user.id, id, req.body.name]
        );
        if (dup.rowCount) throw new HttpError(409, 'You already have a wallet with that name');
      }

      const cols = { name: 'name', category: 'category', targetKobo: 'target_kobo', color: 'color' };
      const sets = [];
      const params = [id, req.user.id];
      for (const [key, col] of Object.entries(cols)) {
        if (key in req.body) {
          params.push(req.body[key]);
          sets.push(`${col} = $${params.length}`);
        }
      }
      await c.query(`UPDATE wallets SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2`, params);
      return getWallet(c, req.user.id, id);
    });
    res.json({ wallet: toDto(updated) });
  })
);

// Move money between the salary (collection) account and a wallet.
// Requires an Idempotency-Key header (a fresh UUID per attempt) so a double-click or retry can't move money twice.
router.post(
  '/:id/move',
  validate(moveSchema),
  asyncHandler(async (req, res) => {
    const id = walletId(req);
    const key = req.get('Idempotency-Key');
    if (!key || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) {
      throw new HttpError(400, 'Idempotency-Key header is required (8-64 chars)');
    }
    const { direction, amountKobo } = req.body;

    const result = await withTransaction(async (c) => {
      const w = await getWallet(c, req.user.id, id);
      const collectionId = await ensureCollectionAccount(c, req.user.id);
      const into = direction === 'in';
      const posted = await transferBetween(c, {
        userId: req.user.id,
        kind: into ? 'wallet_allocation' : 'wallet_move_back',
        reference: `move:${req.user.id}:${key}`,
        description: into ? `Moved to ${w.name}` : `Moved from ${w.name} to salary account`,
        fromAccountId: into ? collectionId : w.account_id,
        toAccountId: into ? w.account_id : collectionId,
        amountKobo,
      });
      return { duplicate: posted.duplicate, wallet: await getWallet(c, req.user.id, id) };
    });

    res.json({ duplicate: result.duplicate, wallet: toDto(result.wallet) });
  })
);

// Archive a wallet (must be empty and not used by any rule).
router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = walletId(req);
    await withTransaction(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
      const w = await getWallet(c, req.user.id, id);
      if (w.balance_kobo > 0) throw new HttpError(409, 'Move the remaining balance out before deleting this wallet');
      const rules = await c.query('SELECT 1 FROM split_rules WHERE wallet_id = $1 AND deleted_at IS NULL LIMIT 1', [id]);
      if (rules.rowCount) throw new HttpError(409, 'Delete or change the split rules that use this wallet first');
      await c.query('UPDATE wallets SET archived_at = now() WHERE id = $1', [id]);
    });
    res.json({ message: 'Wallet deleted' });
  })
);

export default router;