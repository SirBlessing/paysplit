import { Router } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { requireAuth, toUserDto } from '../middleware/auth.js';
import { resolvePrefs } from '../services/notify.js';

const router = Router();
router.use(requireAuth);

const name = z.string().trim().min(1).max(60);
const updateSchema = z.object({ firstName: name, lastName: name }).partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');
const passwordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z
    .string()
    .min(8, 'At least 8 characters')
    .max(128)
    .regex(/[A-Za-z]/, 'Must contain a letter')
    .regex(/[0-9]/, 'Must contain a number'),
});
const channel = z.object({ split_completed: z.boolean(), transfer_failed: z.boolean(), pay_in: z.boolean() }).partial().strict();
const prefsSchema = z
  .object({ inapp: channel.optional(), email: channel.optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [kyc, account, extra] = await Promise.all([
      query(
        `SELECT method, id_last4, created_at FROM kyc_verifications
          WHERE user_id = $1 AND id_status = 'verified' AND liveness_status = 'verified'
          ORDER BY created_at DESC LIMIT 1`,
        [req.user.id]
      ),
      query('SELECT account_number, account_name, bank_name FROM dedicated_accounts WHERE user_id = $1', [req.user.id]),
      query('SELECT created_at, password_changed_at, notification_prefs FROM users WHERE id = $1', [req.user.id]),
    ]);
    const k = kyc.rows[0];
    const a = account.rows[0];
    const x = extra.rows[0];
    res.json({
      user: toUserDto(req.user),
      // Only the last 4 digits of the BVN/NIN are ever stored.
      verifiedId: k ? { method: k.method, last4: k.id_last4, verifiedAt: k.created_at } : null,
      account: a ? { accountNumber: a.account_number, accountName: a.account_name, bankName: a.bank_name } : null,
      // A short display reference (the first part of the user id), not a secret.
      accountRef: `USER-${req.user.id.slice(0, 8).toUpperCase()}`,
      memberSince: x.created_at,
      passwordChangedAt: x.password_changed_at,
      notificationPrefs: resolvePrefs(x.notification_prefs),
    });
  })
);

// Phone and country are tied to KYC, so only the display name can be changed here.
// Salary and payday are saved through PUT /api/rules/income.
router.patch(
  '/',
  validate(updateSchema),
  asyncHandler(async (req, res) => {
    const firstName = req.body.firstName ?? req.user.first_name;
    const lastName = req.body.lastName ?? req.user.last_name;
    await query('UPDATE users SET first_name = $2, last_name = $3 WHERE id = $1', [req.user.id, firstName, lastName]);
    res.json({ user: toUserDto({ ...req.user, first_name: firstName, last_name: lastName }) });
  })
);

// Switch notification events on/off per channel. Only the keys sent are changed.
router.patch(
  '/notifications',
  validate(prefsSchema),
  asyncHandler(async (req, res) => {
    const { rows } = await query('SELECT notification_prefs FROM users WHERE id = $1', [req.user.id]);
    const cur = resolvePrefs(rows[0]?.notification_prefs);
    const next = { inapp: { ...cur.inapp, ...req.body.inapp }, email: { ...cur.email, ...req.body.email } };
    await query('UPDATE users SET notification_prefs = $2::jsonb WHERE id = $1', [req.user.id, JSON.stringify(next)]);
    res.json({ notificationPrefs: next });
  })
);

router.post(
  '/change-password',
  rateLimit({ windowMs: 15 * 60_000, limit: 10, standardHeaders: true, legacyHeaders: false }),
  validate(passwordSchema),
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    const hash = rows[0]?.password_hash;
    if (!hash || !(await argon2.verify(hash, currentPassword).catch(() => false))) {
      throw new HttpError(401, 'Current password is incorrect');
    }
    if (currentPassword === newPassword) throw new HttpError(400, 'Choose a different password');
    await query('UPDATE users SET password_hash = $2, password_changed_at = now() WHERE id = $1', [req.user.id, await argon2.hash(newPassword)]);
    res.json({ message: 'Password updated', passwordChangedAt: new Date().toISOString() });
  })
);

export default router;
