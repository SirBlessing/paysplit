import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth } from '../middleware/auth.js';
import { findBank, isTestMode, listBanks, resolveAccount } from '../services/paystack.js';

const router = Router();
router.use(requireAuth);

const CATEGORIES = ['Family Support', 'Food & Drinks', 'Emergency', 'Rent & Housing', 'Education', 'Health', 'Utilities', 'Other'];
const MAX_BENEFICIARIES = 50;

const account = {
  bankCode: z.string().trim().regex(/^\d{2,6}$/, 'Invalid bank'),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'Account number must be 10 digits'),
};
const resolveSchema = z.object(account);
const createSchema = z.object({
  ...account,
  category: z.enum(CATEGORIES).default('Family Support'),
  narration: z.string().trim().max(80).optional().default(''),
});
const updateSchema = z
  .object({ category: z.enum(CATEGORIES), narration: z.string().trim().max(80) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

// Resolving costs a provider call: keep it from being used to enumerate accounts.
const resolveLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });

const toDto = (b) => ({
  id: b.id,
  bankCode: b.bank_code,
  bankName: b.bank_name,
  accountNumber: b.account_number,
  accountName: b.account_name,
  category: b.category,
  narration: b.narration,
  totalSentKobo: b.total_sent_kobo ?? 0,
  createdAt: b.created_at,
});

const SELECT = `
  SELECT b.id, b.bank_code, b.bank_name, b.account_number, b.account_name, b.category, b.narration, b.created_at,
         COALESCE((SELECT SUM(t.amount_kobo) FROM transfers t
                    WHERE t.beneficiary_id = b.id AND t.status = 'success'), 0)::bigint AS total_sent_kobo
    FROM beneficiaries b`;

const idParam = (req) => {
  const r = z.string().uuid().safeParse(req.params.id);
  if (!r.success) throw new HttpError(404, 'Beneficiary not found');
  return r.data;
};

async function getBeneficiary(userId, id) {
  const { rows } = await query(`${SELECT} WHERE b.id = $1 AND b.user_id = $2 AND b.archived_at IS NULL`, [id, userId]);
  if (!rows[0]) throw new HttpError(404, 'Beneficiary not found');
  return rows[0];
}

router.get(
  '/banks',
  asyncHandler(async (_req, res) => {
    // `sandbox` lets the form show the Paystack test-account tip.
    res.json({ banks: await listBanks(), sandbox: isTestMode() });
  })
);

// Live name lookup for the "Add recipient" form (shows the green name under the account number).
router.post(
  '/resolve',
  resolveLimiter,
  validate(resolveSchema),
  asyncHandler(async (req, res) => {
    const { accountNumber, bankCode } = req.body;
    if (!(await findBank(bankCode))) throw new HttpError(400, 'Unsupported bank');
    res.json({ accountName: await resolveAccount(accountNumber, bankCode) });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { rows } = await query(`${SELECT} WHERE b.user_id = $1 AND b.archived_at IS NULL ORDER BY b.created_at DESC`, [
      req.user.id,
    ]);
    res.json({ beneficiaries: rows.map(toDto) });
  })
);

// The account name is always re-resolved server-side. We never trust a name sent by the client.
router.post(
  '/',
  resolveLimiter,
  validate(createSchema),
  asyncHandler(async (req, res) => {
    const { bankCode, accountNumber, category, narration } = req.body;

    const bank = await findBank(bankCode);
    if (!bank) throw new HttpError(400, 'Unsupported bank');

    const count = await query(
      'SELECT count(*)::int AS n FROM beneficiaries WHERE user_id = $1 AND archived_at IS NULL',
      [req.user.id]
    );
    if (count.rows[0].n >= MAX_BENEFICIARIES) {
      throw new HttpError(422, `You can save up to ${MAX_BENEFICIARIES} recipients`);
    }

    const accountName = await resolveAccount(accountNumber, bankCode);

    const ins = await query(
        `INSERT INTO beneficiaries (user_id, bank_code, bank_name, account_number, account_name, category, narration)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id, bank_code, account_number)
         DO UPDATE SET archived_at = NULL, account_name = EXCLUDED.account_name,
                       category = EXCLUDED.category, narration = EXCLUDED.narration
           WHERE beneficiaries.archived_at IS NOT NULL
         RETURNING id`,
        [req.user.id, bank.code, bank.name, accountNumber, accountName, category, narration || null]
    );
    const id = ins.rows[0]?.id;
    // No row returned: an active beneficiary with this account already exists.
    if (!id) throw new HttpError(409, 'This recipient is already saved');

    res.status(201).json({ beneficiary: toDto(await getBeneficiary(req.user.id, id)) });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const b = await getBeneficiary(req.user.id, idParam(req));
    const rules = await query(
      `SELECT id, name, method, value, status, updated_at FROM split_rules
        WHERE beneficiary_id = $1 AND deleted_at IS NULL ORDER BY priority, created_at`,
      [b.id]
    );
    res.json({
      beneficiary: toDto(b),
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
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

router.get(
  '/:id/transfers',
  asyncHandler(async (req, res) => {
    const b = await getBeneficiary(req.user.id, idParam(req));
    const parsed = historyQuery.safeParse(req.query);
    if (!parsed.success) throw new HttpError(400, 'Invalid query', parsed.error.flatten().fieldErrors);
    const { q, page, limit } = parsed.data;
    const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null;

    const [total, rows] = await Promise.all([
      query(`SELECT count(*)::int AS n FROM transfers WHERE beneficiary_id = $1 AND ($2::text IS NULL OR reference ILIKE $2)`, [
        b.id,
        like,
      ]),
      query(
        `SELECT id, reference, amount_kobo, status, failure_reason, created_at FROM transfers
          WHERE beneficiary_id = $1 AND ($2::text IS NULL OR reference ILIKE $2)
          ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
        [b.id, like, limit, (page - 1) * limit]
      ),
    ]);
    res.json({
      total: total.rows[0].n,
      page,
      limit,
      items: rows.rows.map((t) => ({
        id: t.id,
        reference: t.reference,
        amountKobo: -t.amount_kobo,
        status: t.status,
        failureReason: t.failure_reason,
        createdAt: t.created_at,
      })),
    });
  })
);

router.patch(
  '/:id',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await getBeneficiary(req.user.id, id);
    const sets = [];
    const params = [id, req.user.id];
    for (const key of ['category', 'narration']) {
      if (key in req.body) {
        params.push(req.body[key] || null);
        sets.push(`${key} = $${params.length}`);
      }
    }
    await query(`UPDATE beneficiaries SET ${sets.join(', ')} WHERE id = $1 AND user_id = $2`, params);
    res.json({ beneficiary: toDto(await getBeneficiary(req.user.id, id)) });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = idParam(req);
    await getBeneficiary(req.user.id, id);
    const rules = await query('SELECT 1 FROM split_rules WHERE beneficiary_id = $1 AND deleted_at IS NULL LIMIT 1', [id]);
    if (rules.rowCount) throw new HttpError(409, 'Delete or change the split rules that pay this recipient first');
    // Soft delete: past transfers keep pointing at this row for receipts and statements.
    await query('UPDATE beneficiaries SET archived_at = now() WHERE id = $1 AND user_id = $2', [id, req.user.id]);
    res.json({ message: 'Recipient removed' });
  })
);

export default router;