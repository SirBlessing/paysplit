import { HttpError } from '../utils/http.js';

// All amounts are integer kobo. Balance convention: credits - debits.
// Every function takes `db`: a pg client inside a transaction (or the pool for reads).

/** Collection account for a user (created on first use). */
export async function ensureCollectionAccount(db, userId) {
  const inserted = await db.query(
    `INSERT INTO ledger_accounts (user_id, type) VALUES ($1, 'collection')
     ON CONFLICT (user_id) WHERE type = 'collection' DO NOTHING
     RETURNING id`,
    [userId]
  );
  if (inserted.rows[0]) return inserted.rows[0].id;
  const existing = await db.query(
    `SELECT id FROM ledger_accounts WHERE user_id = $1 AND type = 'collection'`,
    [userId]
  );
  return existing.rows[0].id;
}

export async function getSystemAccountId(db) {
  const { rows } = await db.query(
    `SELECT id FROM ledger_accounts WHERE code = 'SYSTEM_EXTERNAL'`
  );
  if (!rows[0]) throw new Error('System ledger account missing. Run migrations.');
  return rows[0].id;
}

export async function createWalletAccount(db, userId) {
  const { rows } = await db.query(
    `INSERT INTO ledger_accounts (user_id, type) VALUES ($1, 'wallet') RETURNING id`,
    [userId]
  );
  return rows[0].id;
}

export async function getBalance(db, accountId) {
  const { rows } = await db.query('SELECT balance_kobo FROM ledger_accounts WHERE id = $1', [
    accountId,
  ]);
  return rows[0]?.balance_kobo ?? 0;
}

const isKobo = (n) => Number.isSafeInteger(n) && n > 0;

/**
 * Post one balanced transaction.
 *
 * entries: [{ accountId, direction: 'debit' | 'credit', amountKobo }]
 *
 * - Idempotent: if `reference` was already posted, nothing is written and
 *   { id, duplicate: true } is returned.
 * - Locks the accounts involved (in id order, so concurrent posts can't deadlock)
 *   and refuses to overdraw a user account.
 * - The database also enforces debits = credits at COMMIT, as a backstop.
 */
export async function postTransaction(db, { userId, kind, reference, description, entries }) {
  if (!reference) throw new Error('reference is required');
  if (!Array.isArray(entries) || entries.length < 2) throw new Error('A transaction needs 2+ entries');

  let debits = 0;
  let credits = 0;
  const debitByAccount = new Map();
  for (const e of entries) {
    if (!isKobo(e.amountKobo)) throw new Error('Entry amounts must be positive integer kobo');
    if (e.direction === 'debit') {
      debits += e.amountKobo;
      debitByAccount.set(e.accountId, (debitByAccount.get(e.accountId) || 0) + e.amountKobo);
    } else if (e.direction === 'credit') {
      credits += e.amountKobo;
    } else {
      throw new Error('Invalid entry direction');
    }
  }
  if (debits !== credits) throw new Error(`Unbalanced transaction (debit ${debits}, credit ${credits})`);

  // Create the transaction header first. A repeat reference inserts nothing.
  const header = await db.query(
    `INSERT INTO ledger_transactions (user_id, kind, reference, description)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (reference) DO NOTHING
     RETURNING id`,
    [userId, kind, reference, description || null]
  );
  if (!header.rows[0]) {
    const existing = await db.query('SELECT id FROM ledger_transactions WHERE reference = $1', [
      reference,
    ]);
    return { id: existing.rows[0].id, duplicate: true };
  }
  const txnId = header.rows[0].id;

  // Lock every account touched, in a stable order, then check funds.
  const accountIds = [...new Set(entries.map((e) => e.accountId))].sort();
  const locked = await db.query(
    `SELECT id, balance_kobo, allow_negative FROM ledger_accounts
      WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`,
    [accountIds]
  );
  if (locked.rowCount !== accountIds.length) throw new Error('Unknown ledger account');
  for (const acc of locked.rows) {
    const out = debitByAccount.get(acc.id) || 0;
    if (out > 0 && !acc.allow_negative && acc.balance_kobo < out) {
      throw new HttpError(422, 'Insufficient balance');
    }
  }

  const values = [];
  const params = [];
  entries.forEach((e, i) => {
    params.push(txnId, e.accountId, e.direction, e.amountKobo);
    values.push(`($${i * 4 + 1}, $${i * 4 + 2}, $${i * 4 + 3}, $${i * 4 + 4})`);
  });
  await db.query(
    `INSERT INTO ledger_entries (txn_id, account_id, direction, amount_kobo) VALUES ${values.join(', ')}`,
    params
  );

  return { id: txnId, duplicate: false };
}

/** Move money between two accounts (debit `from`, credit `to`). */
export function transferBetween(db, { userId, kind, reference, description, fromAccountId, toAccountId, amountKobo }) {
  return postTransaction(db, {
    userId,
    kind,
    reference,
    description,
    entries: [
      { accountId: fromAccountId, direction: 'debit', amountKobo },
      { accountId: toAccountId, direction: 'credit', amountKobo },
    ],
  });
}

/** Salary arrives: system → user's collection account. */
export async function creditPayIn(db, { userId, reference, amountKobo, description }) {
  const [systemId, collectionId] = [await getSystemAccountId(db), await ensureCollectionAccount(db, userId)];
  return transferBetween(db, {
    userId,
    kind: 'pay_in',
    reference: `payin:${reference}`,
    description,
    fromAccountId: systemId,
    toAccountId: collectionId,
    amountKobo,
  });
}
