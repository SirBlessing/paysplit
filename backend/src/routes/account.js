import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, withTransaction } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth, requireKyc } from '../middleware/auth.js';
import { ensureCollectionAccount, getBalance } from '../services/ledger.js';
import { createCustomer, createDedicatedAccount, isTestMode } from '../services/paystack.js';
import { processPayIn } from '../services/engine.js';

const router = Router();
router.use(requireAuth);

// Simulating salary is only for sandbox demos. It is refused for live Paystack keys.
const simulationEnabled = () => isTestMode() && process.env.ALLOW_SIMULATION !== 'false';

const dto = (a) =>
  a && {
    accountNumber: a.account_number,
    accountName: a.account_name,
    bankName: a.bank_name,
    isSimulated: a.is_simulated,
  };

// Salary account: dedicated account details + balances.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const acct = (await query('SELECT * FROM dedicated_accounts WHERE user_id = $1', [req.user.id])).rows[0];
    const bal = await query(
      `SELECT a.balance_kobo FROM ledger_accounts a WHERE a.user_id = $1 AND a.type = 'collection'`,
      [req.user.id]
    );
    const unsplit = await query(
      'SELECT COALESCE(SUM(amount_kobo), 0)::bigint AS n FROM pay_ins WHERE user_id = $1 AND split_run_id IS NULL',
      [req.user.id]
    );
    res.json({
      account: dto(acct) || null,
      balanceKobo: bal.rows[0]?.balance_kobo ?? 0,
      unsplitKobo: unsplit.rows[0].n,
      kycStatus: req.user.kyc_status,
      simulationEnabled: simulationEnabled(),
    });
  })
);

const randomAccountNumber = () => `9${String(crypto.randomInt(0, 1_000_000_000)).padStart(9, '0')}`;

// Create the user's dedicated collection account (once). Needs verified identity.
router.post(
  '/dedicated',
  requireKyc,
  asyncHandler(async (req, res) => {
    const u = req.user;
    const account = await withTransaction(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [u.id]);
      const existing = (await c.query('SELECT * FROM dedicated_accounts WHERE user_id = $1', [u.id])).rows[0];
      if (existing) return existing;

      await ensureCollectionAccount(c, u.id);

      let details;
      try {
        const customerCode = await createCustomer({
          email: u.email,
          firstName: u.first_name,
          lastName: u.last_name,
          phone: u.phone,
        });
        details = { ...(await createDedicatedAccount(customerCode)), simulated: false };
      } catch (err) {
        if (!isTestMode()) throw err;
        // Sandbox accounts can't always create dedicated accounts. Fall back to a clearly-labelled
        // simulated account so the rest of the product still works.
        console.error(`[account] Paystack dedicated account failed (${err.message}); using simulated account`);
        details = {
          accountNumber: randomAccountNumber(),
          accountName: `${u.first_name} ${u.last_name}`,
          bankName: 'PaySplit Test Bank',
          providerRef: null,
          simulated: true,
        };
      }

      const ins = await c.query(
        `INSERT INTO dedicated_accounts (user_id, account_number, account_name, bank_name, provider, provider_ref, is_simulated)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          u.id,
          details.accountNumber,
          details.accountName,
          details.bankName,
          details.simulated ? 'simulated' : 'paystack',
          details.providerRef,
          details.simulated,
        ]
      );
      return ins.rows[0];
    });
    res.status(201).json({ account: dto(account) });
  })
);

// Sandbox only: pretend the employer paid the salary into the dedicated account.
// Goes through exactly the same code path as a real Paystack webhook.
const simulateSchema = z.object({ amountKobo: z.number().int().min(10_000).max(1_000_000_000) }); // ₦100 – ₦10m

router.post(
  '/simulate-payin',
  rateLimit({ windowMs: 10 * 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }),
  validate(simulateSchema),
  asyncHandler(async (req, res) => {
    if (!simulationEnabled()) throw new HttpError(403, 'Simulated pay-ins are disabled');
    const acct = (await query('SELECT 1 FROM dedicated_accounts WHERE user_id = $1', [req.user.id])).rows[0];
    if (!acct) throw new HttpError(409, 'Create your dedicated account first');

    const result = await processPayIn({
      userId: req.user.id,
      reference: `sim_${crypto.randomUUID()}`,
      amountKobo: req.body.amountKobo,
      source: 'simulated',
      senderName: req.user.employer || 'Your employer (simulated)',
    });
    const collection = await query(`SELECT id FROM ledger_accounts WHERE user_id = $1 AND type = 'collection'`, [req.user.id]);
    res.status(201).json({
      payInId: result.payInId,
      split: result.split,
      balanceKobo: await getBalance({ query }, collection.rows[0].id),
    });
  })
);

export default router;
