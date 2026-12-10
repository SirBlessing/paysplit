import { query } from '../config/db.js';
import { HttpError } from '../utils/http.js';

const BASE = process.env.PAYSTACK_BASE_URL || 'https://api.paystack.co';

/**
 * Low-level Paystack call. Throws HttpError with a safe message.
 *
 * err.indeterminate === true means "we don't know if Paystack processed this"
 * (network error, timeout, 5xx, 429). Money-moving callers must NOT treat that
 * as a failure: they leave the operation open and verify it later.
 */
async function paystack(method, path, { query, body } = {}) {
  if (!process.env.PAYSTACK_SECRET_KEY) {
    throw new HttpError(503, 'Payments are not configured');
  }
  const url = new URL(`${BASE}${path}`);
  if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));

  let res;
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error('[paystack] network error:', err.name);
    const e = new HttpError(502, 'Payment provider is unreachable. Please try again.');
    e.indeterminate = true;
    throw e;
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }

  if (!res.ok || data?.status === false) {
    const status = res.status;
    console.error(`[paystack] ${method} ${path} -> ${status}: ${data?.message}`);
    // Paystack test mode only allows 3 live bank-name checks per day. Not a glitch, so say what it is (and don't retry).
    if (status === 429 && /daily limit/i.test(data?.message || '')) {
      const e = new HttpError(429, 'Paystack’s daily limit for sandbox bank-name checks has been reached. Please try again tomorrow.');
      e.dailyLimit = true;
      throw e;
    }
    if (status >= 500 || status === 429) {
      const e = new HttpError(502, 'Payment provider error. Please try again shortly.');
      e.indeterminate = true;
      throw e;
    }
    if (status === 401) throw new HttpError(502, 'Payment provider rejected our credentials');
    const err = new HttpError(422, data?.message || 'Payment provider rejected the request');
    err.providerStatus = status;
    throw err;
  }
  return data.data;
}

export { paystack };

export const isTestMode = () => String(process.env.PAYSTACK_SECRET_KEY || '').startsWith('sk_test_');

// ── Banks (cached 6h; the list rarely changes) ──
let bankCache = { at: 0, banks: [] };
const BANK_TTL_MS = 6 * 60 * 60 * 1000;

export async function listBanks() {
  if (bankCache.banks.length && Date.now() - bankCache.at < BANK_TTL_MS) return bankCache.banks;

  const byCode = new Map();
  for (let page = 1; page <= 10; page++) {
    const rows = await paystack('GET', '/bank', {
      query: { country: 'nigeria', currency: 'NGN', perPage: 100, page },
    });
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const b of rows) {
      if (b.active === false || !b.code) continue;
      if (!byCode.has(b.code)) byCode.set(b.code, { name: b.name, code: b.code });
    }
    if (rows.length < 100) break;
  }

  const banks = [...byCode.values()].sort((a, b) => a.name.localeCompare(b.name));
  if (banks.length) bankCache = { at: Date.now(), banks };
  return banks;
}

export async function findBank(code) {
  const banks = await listBanks();
  return banks.find((b) => b.code === code) || null;
}

/** Returns the account holder's name, or throws a 422 the UI can show. */
export async function resolveAccount(accountNumber, bankCode) {
  // A name we already know for this exact account (saved earlier) is reused without calling Paystack.
  // Test mode allows only 3 live bank-name checks a day, so this keeps repeat tries and demos from using them up.
  const known = await query(
    `SELECT account_name FROM beneficiaries
      WHERE account_number = $1 AND bank_code = $2 AND archived_at IS NULL
      ORDER BY created_at DESC LIMIT 1`,
    [accountNumber, bankCode]
  );
  if (known.rows[0]?.account_name) return known.rows[0].account_name;

  try {
    const data = await paystack('GET', '/bank/resolve', {
      query: { account_number: accountNumber, bank_code: bankCode },
    });
    if (!data?.account_name) throw new HttpError(422, 'Could not verify this account');
    return data.account_name;
  } catch (err) {
    if (err instanceof HttpError && err.status === 422) {
      throw new HttpError(422, 'Could not verify this account. Check the number and bank.');
    }
    // Sandbox only: once Paystack's daily test limit is used up, carry on with a clearly labelled placeholder name
    // so the rest of the flow (recipients, rules, splits) can still be tried. Never happens with live keys.
    if (err.dailyLimit && isTestMode()) return `Sandbox account ••••${String(accountNumber).slice(-4)}`;
    throw err;
  }
}

// ── Customers & dedicated (collection) accounts ──

export async function createCustomer({ email, firstName, lastName, phone }) {
  try {
    const c = await paystack('POST', '/customer', {
      body: { email, first_name: firstName, last_name: lastName, phone },
    });
    return c.customer_code;
  } catch (err) {
    if (err.indeterminate) throw err;
    // Already exists? Fetch the existing customer instead.
    const c = await paystack('GET', `/customer/${encodeURIComponent(email)}`);
    return c.customer_code;
  }
}

export async function createDedicatedAccount(customerCode) {
  const d = await paystack('POST', '/dedicated_account', {
    body: { customer: customerCode, preferred_bank: process.env.PAYSTACK_DVA_BANK || 'test-bank' },
  });
  return {
    accountNumber: d.account_number,
    accountName: d.account_name,
    bankName: d.bank?.name || 'Paystack',
    providerRef: customerCode,
  };
}

// ── Transfers (payouts) ──

export async function createRecipient({ accountName, accountNumber, bankCode }) {
  const r = await paystack('POST', '/transferrecipient', {
    body: { type: 'nuban', name: accountName, account_number: accountNumber, bank_code: bankCode, currency: 'NGN' },
  });
  return r.recipient_code;
}

/**
 * Start a transfer. `reference` is our idempotency key: sending the same reference again
 * never creates a second transfer at Paystack, so retrying after a timeout is safe.
 */
export async function initiateTransfer({ reference, amountKobo, recipientCode, reason }) {
  return paystack('POST', '/transfer', {
    body: {
      source: 'balance',
      amount: amountKobo,
      recipient: recipientCode,
      reference,
      reason: reason || 'PaySplit',
      currency: 'NGN',
    },
  });
}

/** Returns Paystack's record of the transfer, or null if Paystack has never seen this reference. */
export async function verifyTransfer(reference) {
  try {
    return await paystack('GET', `/transfer/verify/${encodeURIComponent(reference)}`);
  } catch (err) {
    if (err.providerStatus === 404) return null;
    throw err;
  }
}