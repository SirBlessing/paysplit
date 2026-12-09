import crypto from 'node:crypto';
import { query, withTransaction } from '../config/db.js';
import { getSystemAccountId, ensureCollectionAccount, transferBetween } from './ledger.js';
import { createRecipient, initiateTransfer, isTestMode, verifyTransfer } from './paystack.js';
import { emailAllowed, notify } from './notify.js';
import { sendNotificationEmail } from './email.js';
import { formatNaira } from './splitMath.js';

/*
 * Transfer state machine
 *
 *   pending ──dispatch──▶ processing ──▶ success
 *      │                      │            │
 *      └──────────┬───────────┘            │ (bank later reverses it)
 *                 ▼                        ▼
 *               failed                  reversed
 *
 * - Money is debited from the user's salary account (collection → SYSTEM_EXTERNAL) the moment the
 *   transfer row is created, so it can't be spent twice while the payout is in flight.
 * - failed / reversed post ONE reversal entry (SYSTEM_EXTERNAL → collection). The reversal has a
 *   unique ledger reference, so duplicate webhooks or retries can never refund twice.
 * - The Paystack `reference` is our idempotency key. Re-sending it can never pay twice.
 */

export const newTransferReference = () => `ps_${crypto.randomUUID()}`; // lowercase, 39 chars (Paystack: 16-50)

export function flushEmails(outbox) {
  for (const m of outbox) {
    // Respect the user's email notification switches (Profile → Notifications).
    emailAllowed(m.to, m.type)
      .then((ok) => ok && sendNotificationEmail(m.to, m.title, m.body))
      .catch((err) => console.error('[email] failed:', err.message));
  }
}

/**
 * Inside a DB transaction: record a pending transfer and take the money out of the
 * salary account. Throws HttpError(422, 'Insufficient balance') if there isn't enough.
 */
export async function createPayoutTransfer(c, { userId, beneficiary, amountKobo, splitItemId }) {
  const reference = newTransferReference();
  const collectionId = await ensureCollectionAccount(c, userId);
  const systemId = await getSystemAccountId(c);

  const { rows } = await c.query(
    `INSERT INTO transfers (user_id, beneficiary_id, split_item_id, amount_kobo, reference)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, beneficiary.id, splitItemId, amountKobo, reference]
  );
  const posted = await transferBetween(c, {
    userId,
    kind: 'beneficiary_payout',
    reference: `payout:${reference}`,
    description: `Transfer to ${beneficiary.account_name}`,
    fromAccountId: collectionId,
    toAccountId: systemId,
    amountKobo,
  });
  await c.query('UPDATE transfers SET debit_txn_id = $2 WHERE id = $1', [rows[0].id, posted.id]);
  return { id: rows[0].id, reference };
}

/**
 * Recompute a split run's status from its items. When the run first becomes final,
 * tell the user. Call inside a transaction.
 */
export async function refreshRunStatus(c, runId, outbox) {
  const run = (
    await c.query(
      `SELECT r.id, r.status, r.base_kobo, u.id AS user_id, u.email
         FROM split_runs r JOIN users u ON u.id = r.user_id WHERE r.id = $1 FOR UPDATE OF r`,
      [runId]
    )
  ).rows[0];
  const counts = (
    await c.query('SELECT status, count(*)::int AS n FROM split_items WHERE run_id = $1 GROUP BY status', [runId])
  ).rows;
  const m = Object.fromEntries(counts.map((r) => [r.status, r.n]));

  let status;
  if (m.pending) status = 'running';
  else if (m.success && (m.failed || m.skipped)) status = 'partial';
  else if (m.success) status = 'completed';
  else if (m.failed) status = 'failed';
  else status = 'skipped';

  const sums = (
    await c.query(
      `SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE status IN ('success','pending')), 0)::bigint AS moved
         FROM split_items WHERE run_id = $1`,
      [runId]
    )
  ).rows[0];

  await c.query(
    `UPDATE split_runs
        SET status = $2, allocated_kobo = $3,
            completed_at = CASE WHEN $2 = 'running' THEN NULL ELSE COALESCE(completed_at, now()) END
      WHERE id = $1`,
    [runId, status, sums.moved]
  );

  if (run.status === 'running' && status !== 'running') {
    const text = {
      completed: [`Split completed`, `Your ${formatNaira(run.base_kobo)} was split successfully. ${formatNaira(sums.moved)} was allocated.`],
      partial: [`Split partly completed`, `Some parts of your ${formatNaira(run.base_kobo)} split could not be completed. Open the split to see which and retry.`],
      failed: [`Split failed`, `Your ${formatNaira(run.base_kobo)} split could not be completed. Your money is safe in your salary account.`],
      skipped: [`Split skipped`, `Nothing was moved in this split.`],
    }[status];
    await notify({ id: run.user_id, email: run.email }, { type: `split_${status}`, title: text[0], body: text[1] }, c);
    outbox.push({ to: run.email, type: `split_${status}`, title: text[0], body: text[1] });
  }
  return status;
}

/**
 * Apply a final outcome from Paystack (webhook, verify call, or direct API response).
 * Safe to call any number of times with the same outcome.
 *   outcome: 'success' | 'failed' | 'reversed'
 */
export async function settleTransfer(reference, outcome, { reason } = {}) {
  const outbox = [];
  const result = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT t.id, t.user_id, t.status, t.amount_kobo, t.split_item_id,
              b.account_name, u.email
         FROM transfers t
         JOIN beneficiaries b ON b.id = t.beneficiary_id
         JOIN users u ON u.id = t.user_id
        WHERE t.reference = $1 FOR UPDATE OF t`,
      [reference]
    );
    const t = rows[0];
    if (!t) return { found: false };

    const user = { id: t.user_id, email: t.email };
    const amount = formatNaira(t.amount_kobo);

    if (outcome === 'success') {
      if (t.status === 'failed' || t.status === 'reversed') {
        // We already refunded this. Never auto-fix: a human must look at it.
        console.error(`[ALERT] Paystack reports success for transfer ${reference} that we marked ${t.status}`);
        return { found: true, status: t.status, changed: false };
      }
      if (t.status === 'success') return { found: true, status: 'success', changed: false };

      await c.query(`UPDATE transfers SET status = 'success', updated_at = now() WHERE id = $1`, [t.id]);
      if (t.split_item_id) {
        const item = await c.query(
          `UPDATE split_items SET status = 'success', failure_reason = NULL WHERE id = $1 RETURNING run_id`,
          [t.split_item_id]
        );
        if (item.rows[0]) await refreshRunStatus(c, item.rows[0].run_id, outbox);
      }
      const body = `${amount} was sent to ${t.account_name}.`;
      await notify(user, { type: 'transfer_success', title: 'Transfer completed', body }, c);
      outbox.push({ to: t.email, type: 'transfer_success', title: 'Transfer completed', body });
      return { found: true, status: 'success', changed: true };
    }

    // failed | reversed
    if (t.status === 'failed' || t.status === 'reversed') {
      return { found: true, status: t.status, changed: false };
    }
    const why = reason || 'The transfer could not be completed';
    await c.query(
      `UPDATE transfers SET status = $2, failure_reason = $3, updated_at = now() WHERE id = $1`,
      [t.id, outcome, why]
    );

    // Give the money back, exactly once (unique ledger reference).
    const collectionId = await ensureCollectionAccount(c, t.user_id);
    const systemId = await getSystemAccountId(c);
    await transferBetween(c, {
      userId: t.user_id,
      kind: 'payout_reversal',
      reference: `payoutrev:${reference}`,
      description: `Reversal: transfer to ${t.account_name}`,
      fromAccountId: systemId,
      toAccountId: collectionId,
      amountKobo: t.amount_kobo,
    });

    if (t.split_item_id) {
      const item = await c.query(
        `UPDATE split_items SET status = 'failed', failure_reason = $2 WHERE id = $1 RETURNING run_id`,
        [t.split_item_id, why]
      );
      if (item.rows[0]) await refreshRunStatus(c, item.rows[0].run_id, outbox);
    }
    const body = `${amount} to ${t.account_name} did not go through. The money was returned to your salary account.`;
    await notify(user, { type: 'transfer_failed', title: 'Transfer failed', body }, c);
    outbox.push({ to: t.email, type: 'transfer_failed', title: 'Transfer failed', body });
    return { found: true, status: outcome, changed: true };
  });

  flushEmails(outbox); // only after the transaction committed
  return result;
}

/** Turn Paystack's own record of a transfer into our state. Returns null while it is still in flight. */
async function applyRemoteStatus(reference, remote) {
  if (remote.status === 'success') return settleTransfer(reference, 'success');
  if (['failed', 'reversed', 'abandoned', 'blocked', 'rejected'].includes(remote.status)) {
    return settleTransfer(reference, remote.status === 'reversed' ? 'reversed' : 'failed', {
      reason: 'The transfer was not completed by the bank',
    });
  }
  return null; // pending / otp / received / queued
}

/**
 * Send one pending transfer to Paystack. Safe to call repeatedly and concurrently:
 * only one caller can claim a 'pending' transfer, and the reference makes a re-send harmless.
 */
export async function dispatchTransfer(id) {
  const claimed = await query(
    `UPDATE transfers SET status = 'processing', attempts = attempts + 1, updated_at = now()
      WHERE id = $1 AND status = 'pending'
      RETURNING id, reference, amount_kobo, beneficiary_id`,
    [id]
  );
  const t = claimed.rows[0];
  if (!t) return { skipped: true };

  const ben = (await query('SELECT * FROM beneficiaries WHERE id = $1', [t.beneficiary_id])).rows[0];

  // Sandbox fallback. Paystack "Starter Business" accounts are not allowed to use the Transfers API,
  // even with test keys. PAYOUTS_MODE=simulated settles payouts inside PaySplit (test keys only),
  // while collections, bank lookups and webhooks still use the real Paystack sandbox.
  // Every other part of the flow is unchanged: the ledger debit, the refund-on-failure and the notifications.
  if (process.env.PAYOUTS_MODE === 'simulated' && isTestMode()) {
    if (ben.account_number === '0000000000') {
      // A reserved "bad account" so the failure + refund flow can be demonstrated on demand.
      return settleTransfer(t.reference, 'failed', { reason: 'The recipient bank rejected this transfer (simulated)' });
    }
    return settleTransfer(t.reference, 'success');
  }

  try {
    let recipientCode = ben.paystack_recipient_code;
    if (!recipientCode) {
      recipientCode = await createRecipient({
        accountName: ben.account_name,
        accountNumber: ben.account_number,
        bankCode: ben.bank_code,
      });
      await query('UPDATE beneficiaries SET paystack_recipient_code = $2 WHERE id = $1', [ben.id, recipientCode]);
    }

    const data = await initiateTransfer({
      reference: t.reference,
      amountKobo: t.amount_kobo,
      recipientCode,
      reason: ben.narration,
    });

    if (data?.status === 'success') return settleTransfer(t.reference, 'success');
    // pending / otp / received: Paystack will tell us the final result by webhook (or we verify later).
    if (data?.transfer_code) {
      await query('UPDATE transfers SET paystack_transfer_code = $2, updated_at = now() WHERE id = $1', [
        t.id,
        data.transfer_code,
      ]);
    }
    return { status: 'processing' };
  } catch (err) {
    if (err.indeterminate) {
      // We don't know whether Paystack got it. Leave it 'processing'; reconcile() will verify.
      console.error(`[transfer] outcome unknown for ${t.reference}: ${err.message}`);
      return { status: 'processing', unknown: true };
    }
    // Paystack said no. Before refunding, make sure it really never accepted this reference
    // (e.g. a "duplicate reference" error would mean the first send DID go through).
    let remote;
    try {
      remote = await verifyTransfer(t.reference);
    } catch {
      remote = undefined; // can't tell
    }
    if (remote === undefined) {
      console.error(`[transfer] rejected but unverifiable ${t.reference}: ${err.message}`);
      return { status: 'processing', unknown: true };
    }
    if (remote) return (await applyRemoteStatus(t.reference, remote)) || { status: 'processing' };

    console.error(`[transfer] rejected ${t.reference}: ${err.message}`);
    return settleTransfer(t.reference, 'failed', { reason: 'The payment provider could not process this transfer' });
  }
}

const MAX_ATTEMPTS = 5;

/**
 * Safety net, run every minute:
 *  1. pending transfers nobody dispatched (crash after commit) → dispatch.
 *  2. 'processing' transfers with no webhook yet → ask Paystack what really happened.
 */
export async function reconcileTransfers() {
  const stats = { dispatched: 0, verified: 0, settled: 0, requeued: 0 };

  const pending = await query(
    `SELECT id FROM transfers WHERE status = 'pending' AND updated_at < now() - interval '30 seconds'
      ORDER BY created_at LIMIT 25`
  );
  for (const row of pending.rows) {
    await dispatchTransfer(row.id);
    stats.dispatched++;
  }

  const stuck = await query(
    `SELECT id, reference, attempts FROM transfers
      WHERE status = 'processing' AND updated_at < now() - interval '2 minutes'
      ORDER BY updated_at LIMIT 25`
  );
  for (const t of stuck.rows) {
    let remote;
    try {
      remote = await verifyTransfer(t.reference);
    } catch (err) {
      console.error(`[reconcile] verify failed for ${t.reference}: ${err.message}`);
      continue; // can't tell: keep waiting, never guess
    }
    stats.verified++;

    if (!remote) {
      // Paystack has never seen this reference, so nothing was sent.
      if (t.attempts >= MAX_ATTEMPTS) {
        await settleTransfer(t.reference, 'failed', { reason: 'The payment provider could not be reached' });
        stats.settled++;
      } else {
        await query(`UPDATE transfers SET status = 'pending', updated_at = now() WHERE id = $1 AND status = 'processing'`, [t.id]);
        stats.requeued++;
      }
      continue;
    }
    if (await applyRemoteStatus(t.reference, remote)) stats.settled++;
    // otherwise still in flight (pending / otp / received / queued)
  }
  return stats;
}