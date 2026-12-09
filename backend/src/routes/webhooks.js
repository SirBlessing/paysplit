import crypto from 'node:crypto';
import { Router } from 'express';
import { query } from '../config/db.js';
import { asyncHandler } from '../utils/http.js';
import { processPayIn } from '../services/engine.js';
import { settleTransfer } from '../services/transfers.js';

const router = Router();

function validSignature(req) {
  const sig = req.get('x-paystack-signature');
  if (!sig || !req.rawBody || !process.env.PAYSTACK_SECRET_KEY) return false;
  const expected = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(req.rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// A bank transfer into a user's dedicated account.
async function handleChargeSuccess(data) {
  const channel = data.channel || data.authorization?.channel;
  if (channel !== 'dedicated_nuban') return 'ignored: not a dedicated-account payment';
  if (data.status !== 'success' || data.currency !== 'NGN' || !Number.isSafeInteger(data.amount) || data.amount <= 0) {
    return 'ignored: not a successful NGN payment';
  }

  const accountNumber =
    data.authorization?.receiver_bank_account_number ||
    data.metadata?.receiver_account_number ||
    data.dedicated_account?.account_number ||
    null;
  const customerCode = data.customer?.customer_code || null;

  const { rows } = await query(
    `SELECT user_id FROM dedicated_accounts
      WHERE ($1::text IS NOT NULL AND account_number = $1) OR ($2::text IS NOT NULL AND provider_ref = $2)
      LIMIT 1`,
    [accountNumber, customerCode]
  );
  if (!rows[0]) {
    // Keep the event (it is stored in webhook_events) and make it loud: a human must reconcile this.
    console.error(`[ALERT] Unmatched dedicated-account credit ref=${data.reference} amount=${data.amount}`);
    return 'unmatched';
  }

  const res = await processPayIn({
    userId: rows[0].user_id,
    reference: String(data.reference),
    amountKobo: data.amount,
    source: 'paystack',
    senderName: data.authorization?.sender_name || null,
  });
  return res.duplicate ? 'duplicate pay-in' : 'pay-in credited';
}

router.post(
  '/paystack',
  asyncHandler(async (req, res) => {
    if (!validSignature(req)) return res.status(401).json({ error: 'Invalid signature' });

    const event = req.body?.event;
    const data = req.body?.data || {};
    const key = `${event}:${data.reference ?? data.id ?? 'none'}`;

    // Store each event once. A replay of an already-processed event is acknowledged and ignored;
    // an event we stored but crashed on is processed again.
    await query(
      `INSERT INTO webhook_events (provider, event_key, payload) VALUES ('paystack', $1, $2)
       ON CONFLICT (provider, event_key) DO NOTHING`,
      [key, req.body]
    );
    const stored = (
      await query(`SELECT id, processed_at FROM webhook_events WHERE provider = 'paystack' AND event_key = $1`, [key])
    ).rows[0];
    if (stored.processed_at) return res.json({ received: true, duplicate: true });

    let note = 'ignored';
    if (event === 'charge.success') {
      note = await handleChargeSuccess(data);
    } else if (event === 'transfer.success') {
      await settleTransfer(String(data.reference), 'success');
      note = 'transfer settled';
    } else if (event === 'transfer.failed' || event === 'transfer.reversed') {
      await settleTransfer(String(data.reference), event === 'transfer.reversed' ? 'reversed' : 'failed', {
        reason: 'The transfer was not completed by the bank',
      });
      note = 'transfer settled';
    }

    await query('UPDATE webhook_events SET processed_at = now() WHERE id = $1', [stored.id]);
    res.json({ received: true, note });
  })
);

export default router;
