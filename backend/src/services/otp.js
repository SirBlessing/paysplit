import crypto from 'node:crypto';
import { query } from '../config/db.js';
import { HttpError } from '../utils/http.js';

const TTL_MINUTES = Number(process.env.OTP_TTL_MINUTES) || 10;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_SECONDS = 60;

// Codes are stored as HMAC hashes, never in plaintext.
const hashCode = (email, code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${email}:${code}`).digest('hex');

const invalid = () => new HttpError(400, 'Invalid or expired code');

export async function issueOtp(email, purpose) {
  const last = await query(
    `SELECT created_at FROM email_otps
      WHERE email = $1 AND purpose = $2
      ORDER BY created_at DESC LIMIT 1`,
    [email, purpose]
  );
  if (last.rows[0]) {
    const ageMs = Date.now() - new Date(last.rows[0].created_at).getTime();
    if (ageMs < RESEND_COOLDOWN_SECONDS * 1000) {
      throw new HttpError(429, 'Please wait a minute before requesting another code');
    }
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

  // Invalidate any earlier unused codes, then store the new one.
  await query(
    `UPDATE email_otps SET consumed_at = now()
      WHERE email = $1 AND purpose = $2 AND consumed_at IS NULL`,
    [email, purpose]
  );
  await query(
    `INSERT INTO email_otps (email, purpose, code_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [email, purpose, hashCode(email, code), TTL_MINUTES]
  );
  return code;
}

export async function verifyOtp(email, purpose, code) {
  const { rows } = await query(
    `SELECT id, code_hash, attempts FROM email_otps
      WHERE email = $1 AND purpose = $2
        AND consumed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [email, purpose]
  );
  const row = rows[0];
  if (!row) throw invalid();
  if (row.attempts >= MAX_ATTEMPTS) {
    throw new HttpError(429, 'Too many attempts. Request a new code.');
  }

  const expected = Buffer.from(row.code_hash);
  const given = Buffer.from(hashCode(email, code));
  const ok = expected.length === given.length && crypto.timingSafeEqual(expected, given);

  if (!ok) {
    await query('UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1', [row.id]);
    throw invalid();
  }

  // Single-use: consume atomically so a code can't be replayed.
  const used = await query(
    'UPDATE email_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL RETURNING id',
    [row.id]
  );
  if (!used.rowCount) throw invalid();
}
