// Creates a ready-to-use demo user so you can test without Dojah or Resend.
//
//   npm run seed                 create the demo user, wallets, recipient and rules
//   npm run seed -- --payin      also simulate a ₦850,000 salary so the split runs
//   npm run seed -- --history    also add 5 earlier months of salary + splits (for charts and demos)
//
// Log in with the email/password printed at the end.
// Ledger rows can never be deleted, so to start over use a new email: DEMO_EMAIL=demo2@paysplit.test npm run seed

import crypto from 'node:crypto';
import argon2 from 'argon2';
import { pool, withTransaction, migrate } from '../src/config/db.js';
import { createWalletAccount, ensureCollectionAccount } from '../src/services/ledger.js';
import { processPayIn } from '../src/services/engine.js';
import { computeAllocations } from '../src/services/splitMath.js';

const EMAIL = (process.env.DEMO_EMAIL || 'demo@paysplit.test').toLowerCase();
const PASSWORD = 'Demo1234!';
const SALARY_KOBO = 85_000_000; // ₦850,000


/**
 * Backdated salary + splits for the previous 5 months, written straight into the ledger,
 * so the dashboard chart and transaction history look lived-in. Safe to run more than once.
 */
async function addHistory(userId) {
  const system = (await pool.query(`SELECT id FROM ledger_accounts WHERE code = 'SYSTEM_EXTERNAL'`)).rows[0].id;
  const collection = (await pool.query(`SELECT id FROM ledger_accounts WHERE user_id = $1 AND type = 'collection'`, [userId])).rows[0].id;
  const rules = (
    await pool.query(
      `SELECT r.id, r.priority, r.created_at, r.method, r.value, r.dest_type, r.beneficiary_id, w.account_id AS wallet_account, b.account_name
         FROM split_rules r LEFT JOIN wallets w ON w.id = r.wallet_id LEFT JOIN beneficiaries b ON b.id = r.beneficiary_id
        WHERE r.user_id = $1 AND r.deleted_at IS NULL AND r.status = 'active'`,
      [userId]
    )
  ).rows;
  const factors = [1.0, 0.96, 1.05, 1.0, 0.92]; // salary varies a little month to month

  for (let i = 5; i >= 1; i--) {
    const key = `hist_${userId}_${i}`;
    if ((await pool.query('SELECT 1 FROM pay_ins WHERE reference = $1', [key])).rowCount) continue;
    const base = Math.round((SALARY_KOBO * factors[5 - i]) / 100) * 100;

    await withTransaction(async (c) => {
      const ago = (sql, ...params) => c.query(sql.replace(/\$AGO/g, `make_interval(months => ${i})`), params);
      const ledger = async (kind, reference, description, from, to, amount) => {
        const t = await ago(
          `INSERT INTO ledger_transactions (user_id, kind, reference, description, created_at)
           VALUES ($1, $2, $3, $4, now() - $AGO) RETURNING id`,
          userId, kind, reference, description
        );
        await ago(
          `INSERT INTO ledger_entries (txn_id, account_id, direction, amount_kobo, created_at)
           VALUES ($1, $2, 'debit', $4, now() - $AGO), ($1, $3, 'credit', $4, now() - $AGO)`,
          t.rows[0].id, from, to, amount
        );
        return t.rows[0].id;
      };

      const run = await ago(
        `INSERT INTO split_runs (user_id, cycle_key, trigger, base_kobo, status, started_at, completed_at)
         VALUES ($1, $2, 'auto', $3, 'completed', now() - $AGO, now() - $AGO) RETURNING id`,
        userId, `hist:${i}`, base
      );
      const payTxn = await ledger('pay_in', `payin:${key}`, 'Transfer from Talent Nation (demo)', system, collection, base);
      await ago(
        `INSERT INTO pay_ins (user_id, reference, amount_kobo, source, sender_name, ledger_txn_id, split_run_id, created_at)
         VALUES ($1, $2, $3, 'simulated', 'Talent Nation (demo)', $4, $5, now() - $AGO)`,
        userId, key, base, payTxn, run.rows[0].id
      );

      let allocated = 0;
      for (const it of computeAllocations(base, rules).items.filter((x) => x.ok)) {
        const r = it.rule;
        const item = await ago(
          `INSERT INTO split_items (run_id, rule_id, dest_type, amount_kobo, status, created_at)
           VALUES ($1, $2, $3, $4, 'success', now() - $AGO) RETURNING id`,
          run.rows[0].id, r.id, r.dest_type, it.amountKobo
        );
        let txn;
        if (r.dest_type === 'wallet') {
          txn = await ledger('wallet_allocation', `split:${item.rows[0].id}`, 'Split', collection, r.wallet_account, it.amountKobo);
        } else {
          const ref = `ps_hist_${crypto.randomUUID()}`;
          txn = await ledger('beneficiary_payout', `payout:${ref}`, `Transfer to ${r.account_name}`, collection, system, it.amountKobo);
          await ago(
            `INSERT INTO transfers (user_id, beneficiary_id, split_item_id, amount_kobo, reference, status, debit_txn_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, 'success', $6, now() - $AGO, now() - $AGO)`,
            userId, r.beneficiary_id, item.rows[0].id, it.amountKobo, ref, txn
          );
        }
        await c.query('UPDATE split_items SET ledger_txn_id = $2 WHERE id = $1', [item.rows[0].id, txn]);
        allocated += it.amountKobo;
      }
      await c.query('UPDATE split_runs SET allocated_kobo = $2 WHERE id = $1', [run.rows[0].id, allocated]);
    });
  }
  console.log('Added 5 months of history.');
}

async function seed() {
  await migrate();

  const existing = await pool.query('SELECT id FROM users WHERE email = $1', [EMAIL]);
  let userId = existing.rows[0]?.id;

  if (!userId) {
    userId = await withTransaction(async (c) => {
      const u = await c.query(
        `INSERT INTO users (first_name, last_name, email, email_verified, password_hash, phone, country,
                            kyc_status, kyc_tier, employer, monthly_salary_kobo, payday_day, onboarding_done)
         VALUES ('Paul', 'Clarke', $1, TRUE, $2, '+2348034567890', 'Nigeria', 'verified', 1,
                 'Talent Nation', $3, 28, TRUE) RETURNING id`,
        [EMAIL, await argon2.hash(PASSWORD), SALARY_KOBO]
      );
      const id = u.rows[0].id;
      await ensureCollectionAccount(c, id);

      await c.query(
        `INSERT INTO dedicated_accounts (user_id, account_number, account_name, bank_name, provider, is_simulated)
         VALUES ($1, $2, 'Paul Clarke', 'PaySplit Test Bank', 'simulated', TRUE)`,
        [id, `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`]
      );

      const wallets = {};
      for (const [name, category, color, target] of [
        ['Dec Trip Fund', 'Vacation', 'green', 150_000_000],
        ['Emergency Buffer', 'Emergency', 'orange', 150_000_000],
        ['Wealth Pocket', 'Investment', 'purple', 150_000_000],
      ]) {
        const accountId = await createWalletAccount(c, id);
        const w = await c.query(
          `INSERT INTO wallets (user_id, account_id, name, category, target_kobo, color)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [id, accountId, name, category, target, color]
        );
        wallets[name] = w.rows[0].id;
      }

      // Demo recipient (inserted directly: no live bank lookup needed). 1000000001 at Zenith Bank (057)
      // is Paystack's official TEST account, so sandbox transfers to it succeed instantly.
      const ben = await c.query(
        `INSERT INTO beneficiaries (user_id, bank_code, bank_name, account_number, account_name, category, narration)
         VALUES ($1, '057', 'Zenith Bank', '1000000001', 'Funke Adebayo', 'Family Support', 'Monthly allowance')
         RETURNING id`,
        [id]
      );

      const rule = (name, priority, destType, walletId, benId, method, value) =>
        c.query(
          `INSERT INTO split_rules (user_id, name, priority, dest_type, wallet_id, beneficiary_id, method, value)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, name, priority, destType, walletId, benId, method, value]
        );
      await rule('Emergency Fund', 1, 'wallet', wallets['Emergency Buffer'], null, 'percent', 1000); // 10%
      await rule('Annual trip', 2, 'wallet', wallets['Dec Trip Fund'], null, 'percent', 1500); // 15%
      await rule('Wealth building', 3, 'wallet', wallets['Wealth Pocket'], null, 'percent', 500); // 5%
      await rule("Mother's Monthly Allowance", 4, 'beneficiary', null, ben.rows[0].id, 'fixed', 5_000_000); // ₦50,000
      return id;
    });
    console.log('Created demo user.');
  } else {
    console.log('Demo user already exists.');
  }

  if (process.argv.includes('--history')) await addHistory(userId);

  if (process.argv.includes('--payin')) {
    const r = await processPayIn({
      userId,
      reference: `seed_${Date.now()}`,
      amountKobo: SALARY_KOBO,
      source: 'simulated',
      senderName: 'Talent Nation (demo)',
    });
    console.log('Simulated ₦850,000 salary. Split status:', r.split?.status ?? 'not run');
  }

  console.log(`\nLog in with:\n  email:    ${EMAIL}\n  password: ${PASSWORD}\n`);
}

seed()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
