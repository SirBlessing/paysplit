import { Router } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../config/db.js';
import { HttpError, asyncHandler, validate } from '../utils/http.js';
import { issueOtp, verifyOtp } from '../services/otp.js';
import { sendOtpEmail } from '../services/email.js';
import { requireAuth, issueSession, clearSession, toUserDto } from '../middleware/auth.js';

const router = Router();

// Tighter limit on all auth endpoints (brute force / OTP guessing).
router.use(rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));

// ── Schemas ──
const email = z.string().trim().toLowerCase().email().max(254);
const name = z.string().trim().min(1).max(60);
const code = z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits');
const password = z
  .string()
  .min(8, 'At least 8 characters')
  .max(128)
  .regex(/[A-Za-z]/, 'Must contain a letter')
  .regex(/[0-9]/, 'Must contain a number');

const signupSchema = z.object({ firstName: name, lastName: name, email });
const emailOnlySchema = z.object({ email });
const verifySchema = z.object({ email, code });
const passwordSchema = z.object({ password });
const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  remember: z.boolean().optional(),
});
const resetSchema = z.object({ email, code, password });

// Used to keep login timing the same whether or not the email exists.
const DUMMY_HASH = await argon2.hash('paysplit-timing-dummy');

async function sendCode(emailAddr, purpose) {
  const otp = await issueOtp(emailAddr, purpose);
  try {
    await sendOtpEmail(emailAddr, otp, purpose);
  } catch (err) {
    if (process.env.NODE_ENV === 'production') {
      throw new HttpError(502, "We couldn't send the email. Please try again.");
    }
    // Local development: a broken email setup must not block sign-up. The code is printed here instead.
    console.warn(`[auth] Email could not be sent (${err.message}).`);
    console.warn(`[auth] DEV CODE for ${emailAddr}: ${otp}`);
  }
}

// ── Sign up: name + email → sends OTP ──
router.post(
  '/signup',
  validate(signupSchema),
  asyncHandler(async (req, res) => {
    const { firstName, lastName, email: addr } = req.body;

    const existing = await query('SELECT email_verified FROM users WHERE email = $1', [addr]);
    if (existing.rows[0]?.email_verified) {
      throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    }

    await query(
      `INSERT INTO users (first_name, last_name, email)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE
         SET first_name = EXCLUDED.first_name, last_name = EXCLUDED.last_name
         WHERE users.email_verified = FALSE`,
      [firstName, lastName, addr]
    );

    await sendCode(addr, 'signup');
    res.status(201).json({ message: 'Verification code sent' });
  })
);

router.post(
  '/resend-otp',
  validate(emailOnlySchema),
  asyncHandler(async (req, res) => {
    const addr = req.body.email;
    const { rows } = await query('SELECT email_verified FROM users WHERE email = $1', [addr]);
    // Only unverified accounts can request a signup code; respond the same either way.
    if (rows[0] && !rows[0].email_verified) await sendCode(addr, 'signup');
    res.json({ message: 'If the account needs verification, a code was sent' });
  })
);

// ── Verify OTP → marks email verified and signs the user in (password is set next) ──
router.post(
  '/verify-otp',
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const { email: addr, code: otp } = req.body;
    await verifyOtp(addr, 'signup', otp);

    const { rows } = await query(
      `UPDATE users SET email_verified = TRUE WHERE email = $1
       RETURNING id, first_name, last_name, email, phone, country, email_verified,
                 (password_hash IS NOT NULL) AS has_password,
                 kyc_status, kyc_tier, employer, monthly_salary_kobo, payday_day, onboarding_done`,
      [addr]
    );
    if (!rows[0]) throw new HttpError(400, 'Invalid or expired code');

    issueSession(res, rows[0].id);
    res.json({ user: toUserDto(rows[0]) });
  })
);

// ── Set password (only once, right after verification) ──
router.post(
  '/set-password',
  requireAuth,
  validate(passwordSchema),
  asyncHandler(async (req, res) => {
    if (req.user.has_password) throw new HttpError(409, 'Password already set');
    const hash = await argon2.hash(req.body.password);
    await query('UPDATE users SET password_hash = $2 WHERE id = $1 AND password_hash IS NULL', [
      req.user.id,
      hash,
    ]);
    res.json({ user: toUserDto({ ...req.user, has_password: true }) });
  })
);

// ── Login ──
router.post(
  '/login',
  validate(loginSchema),
  asyncHandler(async (req, res) => {
    const { email: addr, password: pw, remember } = req.body;
    const { rows } = await query(
      `SELECT id, first_name, last_name, email, phone, country, email_verified, password_hash,
              kyc_status, kyc_tier, employer, monthly_salary_kobo, payday_day, onboarding_done, role, avatar_updated_at
         FROM users WHERE email = $1`,
      [addr]
    );
    const u = rows[0];

    const matches = await argon2.verify(u?.password_hash || DUMMY_HASH, pw).catch(() => false);
    if (!u || !u.password_hash || !matches) {
      throw new HttpError(401, 'Invalid email or password');
    }

    issueSession(res, u.id, remember === true);
    res.json({ user: toUserDto({ ...u, has_password: true }) });
  })
);

router.post('/logout', (_req, res) => {
  clearSession(res);
  res.json({ message: 'Signed out' });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: toUserDto(req.user) });
});

// ── Forgot / reset password (same response whether or not the email exists) ──
router.post(
  '/forgot-password',
  validate(emailOnlySchema),
  asyncHandler(async (req, res) => {
    const addr = req.body.email;
    const { rows } = await query(
      'SELECT 1 FROM users WHERE email = $1 AND password_hash IS NOT NULL',
      [addr]
    );
    if (rows[0]) {
      try {
        await sendCode(addr, 'reset');
      } catch (err) {
        if (!(err instanceof HttpError) || err.status >= 500) throw err;
        // Cooldown hit: swallow so the response can't reveal the account exists.
      }
    }
    res.json({ message: 'If that email has an account, a reset code was sent' });
  })
);

router.post(
  '/reset-password',
  validate(resetSchema),
  asyncHandler(async (req, res) => {
    const { email: addr, code: otp, password: pw } = req.body;
    await verifyOtp(addr, 'reset', otp);
    const hash = await argon2.hash(pw);
    await query('UPDATE users SET password_hash = $2 WHERE email = $1', [addr, hash]);
    res.json({ message: 'Password updated. You can sign in now.' });
  })
);

export default router;