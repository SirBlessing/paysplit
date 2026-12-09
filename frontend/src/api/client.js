// Thin fetch wrapper. All calls go to /api (same origin: Vite proxy in dev, Netlify redirect in production).
const BASE = import.meta.env.VITE_API_URL || '/api';

export class ApiError extends Error {
  constructor(status, message, { details, code } = {}) {
    super(message);
    this.status = status;
    this.details = details || null; // field errors: { email: ['Invalid email'] }
    this.code = code || null; // e.g. 'KYC_REQUIRED'
  }
  /** First message for a form field, if the server sent one. */
  field(name) {
    return this.details?.[name]?.[0] || null;
  }
}

let onUnauthorized = null;
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

// These answer 401 for "wrong password" or "not signed in yet", which is not a lost session.
const isAuthAttempt = (path) => /^\/auth\/(login|signup|verify-otp|reset-password|forgot-password|me)|^\/profile\/change-password|^\/admin\/auth\/login/.test(path);

async function request(method, path, { body, headers } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.');
  }

  const type = res.headers.get('content-type') || '';
  if (!res.ok) {
    let data = null;
    try {
      data = type.includes('json') ? await res.json() : null;
    } catch {
      /* ignore */
    }
    if (res.status === 401 && !isAuthAttempt(path) && onUnauthorized) onUnauthorized();
    // No JSON body from a 5xx usually means the backend is down (the dev proxy answers instead).
    const fallback = res.status === 429 ? 'Too many requests. Please wait a moment and try again.' : res.status >= 500 ? 'The server is not responding. Make sure the backend is running, then try again.' : 'Something went wrong. Please try again.';
    throw new ApiError(res.status, data?.error || fallback, {
      details: data?.details,
      code: data?.code,
    });
  }
  if (type.includes('json')) return res.json();
  return res; // files (CSV, PDF)
}

export const api = {
  get: (path) => request('GET', path),
  post: (path, body, headers) => request('POST', path, { body: body ?? {}, headers }),
  put: (path, body) => request('PUT', path, { body }),
  patch: (path, body) => request('PATCH', path, { body }),
  del: (path) => request('DELETE', path),
  /** A fresh key per user action: retries/double-clicks with the same key can never move money twice. */
  newKey: () => crypto.randomUUID(),
  /** For file downloads (use as an <a href>). */
  url: (path) => `${BASE}${path}`,
};

/** Naira formatting. Amounts from the API are integer kobo. */
export const naira = (kobo, { decimals = 'auto' } = {}) => {
  const value = (kobo || 0) / 100;
  const frac = decimals === 'auto' ? (Number.isInteger(value) ? 0 : 2) : decimals;
  return `₦${value.toLocaleString('en-NG', { minimumFractionDigits: frac, maximumFractionDigits: frac })}`;
};