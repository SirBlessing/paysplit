import { useState } from 'react';
import { ApiError } from '../api/client.js';

/** Runs an async submit handler with `busy` + `error` state. Anything thrown becomes `error`. */
export function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (e) => {
    e?.preventDefault?.();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}
