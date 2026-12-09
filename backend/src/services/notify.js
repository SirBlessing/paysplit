import { query } from '../config/db.js';
import { sendNotificationEmail } from './email.js';

// Events a user can switch on or off, per channel. Anything not listed here (identity and security
// alerts) is always delivered.
export const NOTIFICATION_EVENTS = ['split_completed', 'transfer_failed', 'pay_in'];
const CHANNELS = ['inapp', 'email'];

// Which switch controls which notification type.
const PREF_KEY = {
  pay_in: 'pay_in',
  split_completed: 'split_completed',
  split_partial: 'split_completed',
  split_skipped: 'split_completed',
  transfer_success: 'split_completed',
  split_failed: 'transfer_failed',
  transfer_failed: 'transfer_failed',
};

/** Fill in defaults: a switch nobody has touched is ON. */
export function resolvePrefs(raw) {
  const out = {};
  for (const ch of CHANNELS) {
    out[ch] = Object.fromEntries(NOTIFICATION_EVENTS.map((k) => [k, raw?.[ch]?.[k] !== false]));
  }
  return out;
}

const allowed = (raw, channel, type) => {
  const key = PREF_KEY[type];
  return !key || resolvePrefs(raw)[channel][key];
};

/** Used when sending emails after a transaction commits (the outbox in transfers.js / engine.js). */
export async function emailAllowed(email, type) {
  if (!PREF_KEY[type]) return true;
  const { rows } = await query('SELECT notification_prefs FROM users WHERE email = $1', [email]);
  return allowed(rows[0]?.notification_prefs, 'email', type);
}

/**
 * Create an in-app notification (unless the user switched that event off) and (optionally) email it.
 * Email is best-effort: a failed email never breaks the calling flow.
 * `user` needs { id, email }.
 */
export async function notify(user, { type, title, body, email = false }, db = { query }) {
  let raw = {};
  if (PREF_KEY[type]) {
    raw = (await db.query('SELECT notification_prefs FROM users WHERE id = $1', [user.id])).rows[0]?.notification_prefs;
  }
  if (allowed(raw, 'inapp', type)) {
    await db.query('INSERT INTO notifications (user_id, type, title, body) VALUES ($1, $2, $3, $4)', [user.id, type, title, body]);
  }
  if (email && allowed(raw, 'email', type)) {
    sendNotificationEmail(user.email, title, body).catch((err) => console.error('[notify] email failed:', err.message));
  }
}
