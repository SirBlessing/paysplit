import { query, withTransaction } from '../config/db.js';
import { HttpError } from '../utils/http.js';
import { creditPayIn, ensureCollectionAccount, getBalance, transferBetween } from './ledger.js';
import { computeAllocations, formatNaira } from './splitMath.js';
import { createPayoutTransfer, dispatchTransfer, flushEmails, refreshRunStatus } from './transfers.js';
import { notify } from './notify.js';

const KYC_MESSAGE = 'Identity verification is required before money can be sent to other people';

/** Run fn inside a SAVEPOINT so one failing item can't poison the whole split transaction. */
async function attempt(c, fn) {
  await c.query('SAVEPOINT item_sp');
  try {
    const value = await fn();
    await c.query('RELEASE SAVEPOINT item_sp');
    return { ok: true, value };
  } catch (err) {
    await c.query('ROLLBACK TO SAVEPOINT item_sp');
    if (err instanceof HttpError) return { ok: false, error: err };
    throw err;
  }
}

const markItem = (c, id, status, reason = null, ledgerTxnId = null) =>
  c.query('UPDATE split_items SET status = $2, failure_reason = $3, ledger_txn_id = $4 WHERE id = $1', [
    id,
    status,
    reason,
    ledgerTxnId,
  ]);

/**
 * Money arrives in the user's salary account (webhook or simulation).
 * Idempotent on `reference`: the same pay-in can never be credited twice.
 * Then, if the user has active rules, the split runs immediately.
 */
export async function processPayIn({ userId, reference, amountKobo, source = 'paystack', senderName }) {
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw new HttpError(400, 'Invalid amount');
  const outbox = [];

  const credited = await withTransaction(async (c) => {
    const user = (await c.query('SELECT id, email FROM users WHERE id = $1 FOR UPDATE', [userId])).rows[0];
    if (!user) throw new HttpError(404, 'User not found');

    const ins = await c.query(
      `INSERT INTO pay_ins (user_id, reference, amount_kobo, source, sender_name)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (reference) DO NOTHING RETURNING id`,
      [userId, reference, amountKobo, source, senderName || null]
    );
    if (!ins.rows[0]) return { duplicate: true };

    const posted = await creditPayIn(c, {
      userId,
      reference,
      amountKobo,
      description: `Transfer from ${senderName || 'sender'}`,
    });
    await c.query('UPDATE pay_ins SET ledger_txn_id = $2 WHERE id = $1', [ins.rows[0].id, posted.id]);

    const body = `${formatNaira(amountKobo)} was received in your salary account.`;
    await notify(user, { type: 'pay_in', title: 'Salary received', body }, c);
    outbox.push({ to: user.email, type: 'pay_in', title: 'Salary received', body });
    return { duplicate: false, payInId: ins.rows[0].id };
  });
  flushEmails(outbox);
  if (credited.duplicate) return { duplicate: true };

  // The money is safely recorded. A problem in the split must never undo or hide that:
  // the unsplit pay-in is picked up by the scheduled sweep or a manual run.
  let split = null;
  try {
    split = await runSplit(userId, { trigger: 'pay_in', cycleKey: `payin:${credited.payInId}` });
  } catch (err) {
    console.error(`[split] auto-run failed for pay-in ${credited.payInId}:`, err);
  }
  return { duplicate: false, payInId: credited.payInId, split };
}

/**
 * Split a user's un-split income across their active rules.
 *
 *  - base = all pay-ins not yet split (they are marked as consumed in the same transaction).
 *    A manual run with nothing pending may instead split `manualAmountKobo` of the salary balance.
 *  - cycleKey is unique per user in the database: the same cycle can never run twice, even
 *    with concurrent requests.
 *  - Wallet items are moved immediately. Beneficiary items create a transfer (money reserved
 *    in the ledger) and are sent to Paystack after the transaction commits.
 */
export async function runSplit(userId, { trigger, cycleKey, manualAmountKobo = null }) {
  const outbox = [];
  const toDispatch = [];

  const outcome = await withTransaction(async (c) => {
    const user = (
      await c.query('SELECT id, email, kyc_status FROM users WHERE id = $1 FOR UPDATE', [userId])
    ).rows[0];

    const existing = await c.query('SELECT id, status FROM split_runs WHERE user_id = $1 AND cycle_key = $2', [
      userId,
      cycleKey,
    ]);
    if (existing.rows[0]) return { duplicate: true, runId: existing.rows[0].id, status: existing.rows[0].status };

    const rules = (
      await c.query(
        `SELECT id, name, priority, dest_type, wallet_id, beneficiary_id, method, value, created_at
           FROM split_rules WHERE user_id = $1 AND deleted_at IS NULL AND status = 'active'`,
        [userId]
      )
    ).rows;
    if (!rules.length) return { skipped: 'NO_RULES' };

    const payIns = (
      await c.query(
        'SELECT id, amount_kobo FROM pay_ins WHERE user_id = $1 AND split_run_id IS NULL ORDER BY created_at, id FOR UPDATE',
        [userId]
      )
    ).rows;
    const collectionId = await ensureCollectionAccount(c, userId);

    let base = payIns.reduce((s, p) => s + p.amount_kobo, 0);
    if (base === 0 && manualAmountKobo) {
      if ((await getBalance(c, collectionId)) < manualAmountKobo) throw new HttpError(422, 'Insufficient balance');
      base = manualAmountKobo;
    }
    if (base === 0) return { skipped: 'NO_INCOME' };

    const run = (
      await c.query(
        `INSERT INTO split_runs (user_id, cycle_key, trigger, base_kobo) VALUES ($1, $2, $3, $4) RETURNING id`,
        [userId, cycleKey, trigger, base]
      )
    ).rows[0];
    if (payIns.length) {
      await c.query('UPDATE pay_ins SET split_run_id = $2 WHERE id = ANY($1::uuid[])', [
        payIns.map((p) => p.id),
        run.id,
      ]);
    }

    const { items } = computeAllocations(base, rules);
    for (const it of items) {
      const r = it.rule;
      const item = (
        await c.query(
          `INSERT INTO split_items (run_id, rule_id, dest_type, amount_kobo) VALUES ($1, $2, $3, $4) RETURNING id`,
          [run.id, r.id, r.dest_type, it.amountKobo]
        )
      ).rows[0];

      if (!it.ok) {
        await markItem(c, item.id, 'failed', it.reason);
        continue;
      }

      if (r.dest_type === 'wallet') {
        const res = await attempt(c, async () => {
          const w = (
            await c.query('SELECT account_id FROM wallets WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [
              r.wallet_id,
              userId,
            ])
          ).rows[0];
          if (!w) throw new HttpError(404, 'Wallet no longer exists');
          return transferBetween(c, {
            userId,
            kind: 'wallet_allocation',
            reference: `split:${item.id}`,
            description: `Split: ${r.name}`,
            fromAccountId: collectionId,
            toAccountId: w.account_id,
            amountKobo: it.amountKobo,
          });
        });
        if (res.ok) await markItem(c, item.id, 'success', null, res.value.id);
        else await markItem(c, item.id, 'failed', res.error.message);
        continue;
      }

      // beneficiary
      if (user.kyc_status !== 'verified') {
        await markItem(c, item.id, 'skipped', KYC_MESSAGE);
        continue;
      }
      const ben = (
        await c.query('SELECT * FROM beneficiaries WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [
          r.beneficiary_id,
          userId,
        ])
      ).rows[0];
      if (!ben) {
        await markItem(c, item.id, 'failed', 'Recipient no longer exists');
        continue;
      }
      const res = await attempt(c, () =>
        createPayoutTransfer(c, { userId, beneficiary: ben, amountKobo: it.amountKobo, splitItemId: item.id })
      );
      if (res.ok) {
        toDispatch.push(res.value.id);
        await markItem(c, item.id, 'pending'); // final status arrives with the transfer result
      } else {
        await markItem(c, item.id, 'failed', res.error.message);
      }
    }

    const status = await refreshRunStatus(c, run.id, outbox);
    return { duplicate: false, runId: run.id, status, baseKobo: base };
  });

  flushEmails(outbox);
  // Outside the DB transaction: never hold locks while calling the payment provider.
  for (const id of toDispatch) {
    try {
      await dispatchTransfer(id);
    } catch (err) {
      console.error(`[split] dispatch failed for transfer ${id}:`, err);
    }
  }
  // Transfers may have settled instantly (e.g. sandbox), so report the run's current status.
  if (toDispatch.length && outcome.runId) {
    const cur = await query('SELECT status FROM split_runs WHERE id = $1', [outcome.runId]);
    outcome.status = cur.rows[0].status;
  }
  return outcome;
}

/**
 * Retry one failed/skipped item (e.g. after the user verifies their identity or tops up).
 * A failed beneficiary item gets a brand-new transfer; the unique index guarantees it can never
 * have two live transfers at once.
 */
export async function retryItem(userId, itemId) {
  const outbox = [];
  let transferId = null;

  const result = await withTransaction(async (c) => {
    const user = (
      await c.query('SELECT id, email, kyc_status FROM users WHERE id = $1 FOR UPDATE', [userId])
    ).rows[0];

    const { rows } = await c.query(
      `SELECT i.id, i.run_id, i.status, i.amount_kobo, i.rule_id, i.dest_type,
              r.name, r.wallet_id, r.beneficiary_id, r.deleted_at, r.status AS rule_status
         FROM split_items i
         JOIN split_runs sr ON sr.id = i.run_id
         JOIN split_rules r ON r.id = i.rule_id
        WHERE i.id = $1 AND sr.user_id = $2 FOR UPDATE OF i`,
      [itemId, userId]
    );
    const it = rows[0];
    if (!it) throw new HttpError(404, 'Item not found');
    if (!['failed', 'skipped'].includes(it.status)) throw new HttpError(409, 'This item does not need a retry');
    if (it.deleted_at || it.rule_status !== 'active') throw new HttpError(409, 'The rule for this item is no longer active');

    const collectionId = await ensureCollectionAccount(c, userId);

    if (it.dest_type === 'wallet') {
      const w = (
        await c.query('SELECT account_id FROM wallets WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [it.wallet_id, userId])
      ).rows[0];
      if (!w) throw new HttpError(409, 'The wallet no longer exists');
      // Same reference as the original attempt: if it somehow already posted, this is a no-op.
      const posted = await transferBetween(c, {
        userId,
        kind: 'wallet_allocation',
        reference: `split:${it.id}`,
        description: `Split: ${it.name}`,
        fromAccountId: collectionId,
        toAccountId: w.account_id,
        amountKobo: it.amount_kobo,
      });
      await markItem(c, it.id, 'success', null, posted.id);
    } else {
      if (user.kyc_status !== 'verified') throw new HttpError(403, KYC_MESSAGE);
      const ben = (
        await c.query('SELECT * FROM beneficiaries WHERE id = $1 AND user_id = $2 AND archived_at IS NULL', [it.beneficiary_id, userId])
      ).rows[0];
      if (!ben) throw new HttpError(409, 'The recipient no longer exists');
      const t = await createPayoutTransfer(c, {
        userId,
        beneficiary: ben,
        amountKobo: it.amount_kobo,
        splitItemId: it.id,
      });
      transferId = t.id;
      await markItem(c, it.id, 'pending');
    }

    const status = await refreshRunStatus(c, it.run_id, outbox);
    return { runId: it.run_id, runStatus: status };
  });

  flushEmails(outbox);
  if (transferId) await dispatchTransfer(transferId);
  return result;
}
