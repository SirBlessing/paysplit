import jwt from 'jsonwebtoken';
import { query } from '../config/db.js';
import { HttpError, asyncHandler } from '../utils/http.js';

export const COOKIE_NAME = 'ps_token';
const isProd = process.env.NODE_ENV === 'production';

// Frontend (Netlify) and API (Render) are on different domains in production,
// so the cookie must be SameSite=None; Secure. CORS is locked to CLIENT_URL.
const baseCookie = {
  httpOnly: true,
  secure: isProd,
  sameSite: isProd ? 'none' : 'lax',
  path: '/',
};

export function issueSession(res, userId, remember = false) {
  const days = remember ? 30 : 7;
  const token = jwt.sign({ sub: userId }, process.env.JWT_SECRET, { expiresIn: `${days}d` });
  res.cookie(COOKIE_NAME, token, { ...baseCookie, maxAge: days * 24 * 60 * 60 * 1000 });
}

export function clearSession(res) {
  res.clearCookie(COOKIE_NAME, baseCookie);
}

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) throw new HttpError(401, 'Not signed in');

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    throw new HttpError(401, 'Session expired. Please sign in again.');
  }

  const { rows } = await query(
    `SELECT id, first_name, last_name, email, phone, country, email_verified,
            (password_hash IS NOT NULL) AS has_password,
            kyc_status, kyc_tier, employer, monthly_salary_kobo, payday_day, onboarding_done, role, created_at, avatar_updated_at
       FROM users WHERE id = $1`,
    [payload.sub]
  );
  if (!rows[0]) throw new HttpError(401, 'Account not found');

  req.user = rows[0];
  next();
});

// Gate for anything that moves money out. Enforced on the server, not just in the UI.
export const requireKyc = (req, _res, next) => {
  if (req.user?.kyc_status !== 'verified') {
    const err = new HttpError(403, 'Complete identity verification to do this');
    err.code = 'KYC_REQUIRED';
    return next(err);
  }
  next();
};

// Admin-only routes. Checked on the server on every request: hiding the admin pages in the UI is not security.
export const requireAdmin = (req, _res, next) => {
  if (req.user?.role !== 'admin') return next(new HttpError(403, 'Admin access only'));
  next();
};

export const toUserDto = (u) => ({
  id: u.id,
  role: u.role || 'user',
  firstName: u.first_name,
  lastName: u.last_name,
  email: u.email,
  phone: u.phone,
  country: u.country,
  emailVerified: u.email_verified,
  hasPassword: u.has_password,
  kycStatus: u.kyc_status,
  kycTier: u.kyc_tier,
  employer: u.employer,
  monthlySalaryKobo: u.monthly_salary_kobo,
  paydayDay: u.payday_day,
  onboardingDone: u.onboarding_done,
  // changes whenever the photo changes; the app uses it to build /api/profile/avatar?v=... (null = no photo)
  avatarVersion: u.avatar_updated_at ? new Date(u.avatar_updated_at).getTime() : null,
});
