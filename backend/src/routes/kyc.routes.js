import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query } from '../config/db.js';
import { asyncHandler, HttpError, validate } from '../utils/http.js';
import { requireAuth, toUserDto } from '../middleware/auth.js';
import { normalizePhone, parseSelfie, runVerification } from '../services/kyc.js';

const router = Router();

router.use(requireAuth);
router.use(rateLimit({ windowMs: 15 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false }));

const profileSchema = z.object({
  country: z.literal('Nigeria', {
    errorMap: () => ({ message: 'Only Nigeria is supported right now' }),
  }),
  phone: z
    .string()
    .trim()
    .transform((v, ctx) => {
      const phone = normalizePhone(v);
      if (!phone) ctx.addIssue({ code: 'custom', message: 'Enter a valid Nigerian mobile number' });
      return phone;
    }),
});

const verifySchema = z.object({
  method: z.enum(['bvn', 'nin']),
  number: z.string().trim().regex(/^\d{11}$/, 'Must be exactly 11 digits'),
  selfie: z.string().transform((v, ctx) => {
    const image = parseSelfie(v);
    if (!image) ctx.addIssue({ code: 'custom', message: 'Invalid photo. Retake it (JPEG, under 2 MB).' });
    return image;
  }),
});

// Step 1: profile basics
router.post(
  '/profile',
  validate(profileSchema),
  asyncHandler(async (req, res) => {
    const { country, phone } = req.body;
    await query('UPDATE users SET country = $2, phone = $3 WHERE id = $1', [req.user.id, country, phone]);
    res.json({ user: toUserDto({ ...req.user, country, phone }) });
  })
);

// Steps 2+3: ID number + selfie → liveness + face match, in one call.
// The ID number is used for this request only and is never stored (only a hash + last 4 digits).
router.post(
  '/verify',
  validate(verifySchema),
  asyncHandler(async (req, res) => {
    const { method, number, selfie } = req.body;
    const result = await runVerification(req.user, { method, number, image: selfie });
    // A failed check goes through the central error handler so the client always gets { error, details }.
    // details.step tells the UI which screen to send the user back to ('identity' or 'liveness').
    if (result.status !== 'verified') throw new HttpError(422, result.message, { step: result.step });
    res.json(result);
  })
);

router.get(
  '/status',
  asyncHandler(async (req, res) => {
    const { rows } = await query(
      `SELECT method, id_last4, id_status, liveness_status, failure_reason, created_at
         FROM kyc_verifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [req.user.id]
    );
    const a = rows[0];
    res.json({
      kycStatus: req.user.kyc_status,
      kycTier: req.user.kyc_tier,
      country: req.user.country,
      phone: req.user.phone,
      lastAttempt: a
        ? {
            method: a.method,
            idLast4: a.id_last4,
            idStatus: a.id_status,
            livenessStatus: a.liveness_status,
            failureReason: a.failure_reason === 'provider_error' ? null : a.failure_reason,
            createdAt: a.created_at,
          }
        : null,
    });
  })
);

export default router;
