import { query } from '../config/db.js';

/*
 * One "feed" of everything that moved on the user's salary account, built from the ledger.
 * Amounts are from the SALARY ACCOUNT's point of view:
 *   salary in (+), wallet allocation (−), wallet move-back (+), bank transfer out (−), refund (+).
 * Used by: transactions list/detail/CSV/receipt, wallet activity, dashboard recent activity.
 */

const KINDS = {
  all: ['pay_in', 'wallet_allocation', 'wallet_move_back', 'beneficiary_payout', 'payout_reversal'],
  salary: ['pay_in'],
  wallet: ['wallet_allocation', 'wallet_move_back'],
  beneficiary: ['beneficiary_payout', 'payout_reversal'],
};

const FEED = `
  SELECT t.id, t.kind, t.created_at, t.reference AS ledger_reference,
         'PAY-' || to_char(t.created_at AT TIME ZONE 'Africa/Lagos', 'YYYYMMDD') || '-' || upper(substr(md5(t.reference), 1, 4)) AS display_ref,
         CASE e.direction WHEN 'credit' THEN e.amount_kobo ELSE -e.amount_kobo END AS amount_kobo,
         CASE t.kind
           WHEN 'pay_in' THEN 'Transfer from ' || COALESCE(p.sender_name, 'sender')
           WHEN 'wallet_allocation' THEN COALESCE(w.name, 'Wallet') || ' Wallet'
           WHEN 'wallet_move_back' THEN COALESCE(w.name, 'Wallet') || ' Wallet'
           WHEN 'beneficiary_payout' THEN 'Transfer to ' || COALESCE(b.account_name, 'recipient')
           ELSE 'Refund from ' || COALESCE(b.account_name, 'recipient')
         END AS destination,
         CASE t.kind
           WHEN 'pay_in' THEN 'Salary'
           WHEN 'beneficiary_payout' THEN COALESCE(b.category, 'Other')
           WHEN 'payout_reversal' THEN 'Refund'
           ELSE COALESCE(w.category, 'Savings')
         END AS category,
         CASE WHEN t.kind = 'pay_in' THEN 'salary'
              WHEN t.kind IN ('wallet_allocation', 'wallet_move_back') THEN 'wallet'
              ELSE 'beneficiary' END AS dest_type,
         CASE WHEN t.kind = 'beneficiary_payout'
              THEN CASE tr.status WHEN 'success' THEN 'success' WHEN 'failed' THEN 'failed'
                                  WHEN 'reversed' THEN 'failed' ELSE 'pending' END
              ELSE 'success' END AS status,
         tr.failure_reason, tr.reference AS transfer_reference, tr.paystack_transfer_code, tr.split_item_id
    FROM ledger_transactions t
    JOIN ledger_accounts ca ON ca.user_id = $1 AND ca.type = 'collection'
    JOIN ledger_entries e ON e.txn_id = t.id AND e.account_id = ca.id
    LEFT JOIN pay_ins p ON t.reference = 'payin:' || p.reference
    LEFT JOIN LATERAL (
      SELECT w2.name, w2.category FROM ledger_entries e2
        JOIN wallets w2 ON w2.account_id = e2.account_id WHERE e2.txn_id = t.id LIMIT 1
    ) w ON TRUE
    LEFT JOIN transfers tr ON tr.reference = regexp_replace(t.reference, '^(payout|payoutrev):', '')
                          AND t.kind IN ('beneficiary_payout', 'payout_reversal')
    LEFT JOIN beneficiaries b ON b.id = tr.beneficiary_id
   WHERE t.user_id = $1 AND t.kind = ANY($2::text[])`;

const likeOf = (q) => (q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null);

/** Lagos is UTC+1 all year, so a calendar day is [00:00+01:00, next 00:00+01:00). */
export const lagosDayStart = (yyyyMmDd) => new Date(`${yyyyMmDd}T00:00:00+01:00`);
export const lagosDayAfter = (yyyyMmDd) => new Date(lagosDayStart(yyyyMmDd).getTime() + 24 * 3600 * 1000);

export function toFeedDto(r) {
  return {
    id: r.id,
    reference: r.display_ref,
    kind: r.kind,
    destination: r.destination,
    category: r.category,
    destType: r.dest_type, // 'salary' | 'wallet' | 'beneficiary'
    status: r.status, // 'success' | 'pending' | 'failed'
    amountKobo: r.amount_kobo, // + into the salary account, − out of it
    failureReason: r.status === 'failed' ? r.failure_reason : null,
    createdAt: r.created_at,
  };
}

/**
 * filter: all | salary | wallet | beneficiary.  flow (wallet filter only): in | out
 * from/to: 'YYYY-MM-DD' (Lagos days, inclusive).
 */
export async function queryFeed(userId, { filter = 'all', flow, q, from, to, limit = 10, offset = 0 } = {}) {
  let kinds = KINDS[filter] || KINDS.all;
  if (filter === 'wallet' && flow === 'in') kinds = ['wallet_allocation'];
  if (filter === 'wallet' && flow === 'out') kinds = ['wallet_move_back'];

  const params = [
    userId,
    kinds,
    from ? lagosDayStart(from) : null,
    to ? lagosDayAfter(to) : null,
    likeOf(q),
  ];
  const where = `
    ($3::timestamptz IS NULL OR created_at >= $3) AND ($4::timestamptz IS NULL OR created_at < $4)
    AND ($5::text IS NULL OR destination ILIKE $5 OR display_ref ILIKE $5 OR category ILIKE $5)`;

  const [total, rows] = await Promise.all([
    query(`SELECT count(*)::int AS n FROM (${FEED}) f WHERE ${where}`, params),
    query(`SELECT * FROM (${FEED}) f WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT $6 OFFSET $7`, [
      ...params,
      limit,
      offset,
    ]),
  ]);
  return { total: total.rows[0].n, rows: rows.rows };
}

/** One transaction, plus the rule that caused it (when there is one). */
export async function getFeedItem(userId, txnId) {
  const { rows } = await query(`SELECT * FROM (${FEED}) f WHERE id = $3`, [userId, KINDS.all, txnId]);
  const r = rows[0];
  if (!r) return null;

  // wallet allocations are posted as `split:<item id>`; payouts link through their transfer
  let itemId = r.split_item_id || null;
  if (!itemId && r.ledger_reference.startsWith('split:')) itemId = r.ledger_reference.slice(6);
  let ruleName = null;
  if (itemId) {
    const rule = await query(
      `SELECT r.name FROM split_items i JOIN split_rules r ON r.id = i.rule_id WHERE i.id = $1::uuid`,
      [itemId]
    );
    ruleName = rule.rows[0]?.name ?? null;
  }
  return { row: r, ruleName };
}
