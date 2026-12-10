import crypto from 'node:crypto';
import { query, withTransaction } from '../config/db.js';
import { HttpError } from '../utils/http.js';
import { checkLiveness, verifySelfie, ProviderError } from './dojah.js';
import { notify } from './notify.js';
import { sendNotificationEmail } from './email.js';

const MAX_ATTEMPTS_PER_DAY = 5;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

// ── Input helpers ──

/** Accepts 0803..., 803..., 234803..., +234803... → "+2348034567890", or null if invalid. */
export function normalizePhone(input) {
  let d = String(input).replace(/\D/g, '');
  if (d.startsWith('234') && d.length === 13) {
    /* already international */
  } else if (d.startsWith('0') && d.length === 11) {
    d = `234${d.slice(1)}`;
  } else if (d.length === 10) {
    d = `234${d}`;
  } else {
    return null;
  }
  return /^234[789][01]\d{8}$/.test(d) ? `+${d}` : null;
}

/** Strips the data: prefix and checks it is a real JPEG under 2 MB. Returns raw base64 or null. */
export function parseSelfie(input) {
  const b64 = String(input).replace(/^data:image\/jpe?g;base64,/, '').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 5_000 || buf.length > MAX_IMAGE_BYTES) return null;
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null; // JPEG magic bytes
  return b64;
}

// The Dojah sandbox knows only ONE test NIN and ONE test BVN, so every tester would look like "the same person"
// and the one-account-per-ID rule would lock everyone out after the first. In sandbox mode the hash is salted with
// the user id, which switches that rule off for test data. With real (production) Dojah keys it is enforced.
const SANDBOX = /sandbox/i.test(process.env.DOJAH_BASE_URL || '');

// Never store the raw BVN/NIN: keep a keyed hash (for duplicate detection) and the last 4 digits.
const hashId = (method, number, userId) =>
  crypto
    .createHmac('sha256', process.env.ID_HASH_SECRET || process.env.JWT_SECRET)
    .update(SANDBOX ? `${method}:${number}:${userId}` : `${method}:${number}`)
    .digest('hex');

// ── Verification flow ──

export async function runVerification(user, { method, number, image }) {
  if (user.kyc_status === 'verified') throw new HttpError(409, 'Identity already verified');
  if (!user.phone) throw new HttpError(400, 'Add your phone number first');

  const recent = await query(
    `SELECT count(*)::int AS n FROM kyc_verifications
      WHERE user_id = $1 AND created_at > now() - interval '24 hours'
        AND failure_reason IS DISTINCT FROM 'provider_error'`,
    [user.id]
  );
  if (recent.rows[0].n >= MAX_ATTEMPTS_PER_DAY) {
    throw new HttpError(429, 'Too many verification attempts. Please try again tomorrow.');
  }

  const idHash = hashId(method, number, user.id);
  const dup = await query(
    `SELECT 1 FROM kyc_verifications
      WHERE id_hash = $1 AND id_status = 'verified' AND liveness_status = 'verified'
        AND user_id <> $2 LIMIT 1`,
    [idHash, user.id]
  );
  if (dup.rowCount) throw new HttpError(409, 'This ID is already linked to another account');

  const ins = await query(
    `INSERT INTO kyc_verifications (user_id, method, id_hash, id_last4)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [user.id, method, idHash, number.slice(-4)]
  );
  const vid = ins.rows[0].id;
  await query(`UPDATE users SET kyc_status = 'pending' WHERE id = $1`, [user.id]);

  const record = (idStatus, livenessStatus, reason) =>
    query(
      `UPDATE kyc_verifications
          SET id_status = $2, liveness_status = $3, failure_reason = $4, updated_at = now()
        WHERE id = $1`,
      [vid, idStatus, livenessStatus, reason]
    );

  const fail = async (step, idStatus, livenessStatus, message) => {
    await record(idStatus, livenessStatus, message);
    await query(`UPDATE users SET kyc_status = 'failed' WHERE id = $1`, [user.id]);
    return { status: 'failed', step, message };
  };

  try {
    const live = await checkLiveness(image);
    if (!live.passed) return fail('liveness', 'pending', 'failed', live.reason);

    const match = await verifySelfie(method, number, image);
    if (!match.found || !match.match) return fail('identity', 'failed', 'verified', match.reason);
  } catch (err) {
    if (err instanceof ProviderError) {
      console.error('[kyc] provider error:', err.message);
      await record('pending', 'pending', 'provider_error');
      await query(`UPDATE users SET kyc_status = 'none' WHERE id = $1`, [user.id]);
      throw new HttpError(502, 'Verification service is unavailable. Please try again shortly.');
    }
    throw err;
  }

  try {
    await withTransaction(async (c) => {
      await c.query(
        `UPDATE kyc_verifications
            SET id_status = 'verified', liveness_status = 'verified',
                failure_reason = NULL, updated_at = now()
          WHERE id = $1`,
        [vid]
      );
      await c.query(`UPDATE users SET kyc_status = 'verified', kyc_tier = 1 WHERE id = $1`, [user.id]);
      await notify(
        user,
        {
          type: 'kyc_verified',
          title: 'Identity verified',
          body: 'Your identity has been verified. You can now send money from PaySplit.',
        },
        c
      );
    });
    // Email only after the transaction has committed.
    sendNotificationEmail(
      user.email,
      'Identity verified',
      'Your identity has been verified. You can now send money from PaySplit.'
    ).catch((e) => console.error('[kyc] email failed:', e.message));
  } catch (err) {
    // Unique index: this ID was verified by someone else in the meantime.
    if (err.code === '23505') throw new HttpError(409, 'This ID is already linked to another account');
    throw err;
  }

  return { status: 'verified' };
}