// Dojah KYC client. Sandbox base URL by default (DOJAH_BASE_URL).
// Auth: secret key in `Authorization` (no "Bearer"), plus `AppId` header.

export class ProviderError extends Error {}

async function call(path, body) {
  if (!process.env.DOJAH_SECRET_KEY || !process.env.DOJAH_APP_ID) {
    throw new ProviderError('Dojah keys are not configured');
  }
  const base = process.env.DOJAH_BASE_URL || 'https://sandbox.dojah.io';

  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: {
        Authorization: process.env.DOJAH_SECRET_KEY,
        AppId: process.env.DOJAH_APP_ID,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (err) {
    throw new ProviderError(`network error (${err.name})`);
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON body */
  }

  // Auth, billing, rate-limit and server errors are ours/provider's problem, not the user's.
  if (res.status === 401 || res.status === 402 || res.status === 429 || res.status >= 500) {
    throw new ProviderError(`HTTP ${res.status}`);
  }
  return { ok: res.ok, status: res.status, data };
}

/** Passive liveness on a single selfie (base64 JPEG, no data: prefix). */
export async function checkLiveness(image) {
  const { ok, data } = await call('/api/v1/ml/liveness', { image });
  if (!ok) {
    return { passed: false, reason: 'We could not read your photo. Please retake it.' };
  }

  const face = data?.entity?.face;
  const live = data?.entity?.liveness;

  if (!face?.face_detected) {
    return { passed: false, reason: 'No face detected. Position your face inside the oval.' };
  }
  if (face.multiface_detected) {
    return { passed: false, reason: 'More than one face detected. Make sure you are alone in the frame.' };
  }

  const probability = Number(live?.liveness_probability);
  const passed = live?.liveness_check === true && probability > 50;
  return {
    passed,
    probability,
    reason: passed ? null : 'Liveness check failed. Use good lighting and look straight at the camera.',
  };
}

/** Matches the selfie to the photo on file for a BVN or NIN (default threshold 90%). */
export async function verifySelfie(method, number, image) {
  const path = method === 'bvn' ? '/api/v1/kyc/bvn/verify' : '/api/v1/kyc/nin/verify';
  const { ok, data } = await call(path, { [method]: number, selfie_image: image });

  if (!ok) {
    return {
      found: false,
      match: false,
      reason: `We could not verify that ${method.toUpperCase()}. Check the number and try again.`,
    };
  }

  const sv = data?.entity?.selfie_verification;
  const match = sv?.match === true;
  return {
    found: true,
    match,
    confidence: sv?.confidence_value,
    reason: match ? null : 'Your selfie did not match the photo on your ID. Try again in better light.',
  };
}
