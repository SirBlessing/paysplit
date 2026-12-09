import { useRef, useState } from 'react';
import { ApiError, api, naira } from '../api/client.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { MoneyField } from './forms.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

/** Sandbox only: pretend the employer paid salary into the account. Runs the same path as a real Paystack webhook. */
export function SimulateSalaryModal({ defaultKobo, onClose, onDone }) {
  const [amount, setAmount] = useState(defaultKobo || null);
  const { busy, error, run } = useSubmit(async () => {
    if (!amount || amount < 10_000) throw new ApiError(400, 'Enter at least ₦100', { details: { amount: ['Enter at least ₦100'] } });
    const res = await api.post('/account/simulate-payin', { amountKobo: amount });
    onDone?.(res);
    onClose();
  });
  return (
    <Modal onClose={onClose} titleId="sim-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="sim-title" className="fm-title">Simulate salary</h2>
        <p className="fm-sub">Sandbox only. No real money moves. Your rules run on the amount straight away, exactly as they would for a real salary.</p>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <MoneyField id="sim-amount" label="Salary amount (₦)" value={amount} onChange={setAmount} error={error?.field('amount')} />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Sending" /> : 'Receive salary'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** "Run split now": split new income that has not been split yet, or an amount from the salary balance. */
export function RunSplitModal({ unsplitKobo, balanceKobo, onClose, onDone }) {
  const key = useRef(api.newKey());
  const [amount, setAmount] = useState(null);
  const hasNew = unsplitKobo > 0;

  const { busy, error, run } = useSubmit(async () => {
    if (!hasNew) {
      if (!amount || amount < 100) throw new ApiError(400, 'Enter an amount to split', { details: { amount: ['Enter an amount to split'] } });
      if (amount > balanceKobo) throw new ApiError(400, `You only have ${naira(balanceKobo)} available`, { details: { amount: [`You only have ${naira(balanceKobo)} available`] } });
    }
    const res = await api.post('/splits/run', hasNew ? {} : { amountKobo: amount }, { 'Idempotency-Key': key.current });
    onDone?.(res);
    onClose();
  });

  return (
    <Modal onClose={onClose} titleId="run-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="run-title" className="fm-title">Run split now</h2>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        {hasNew ? (
          <p className="fm-tip">You have <strong>{naira(unsplitKobo)}</strong> of new income that has not been split yet. Your active rules will be applied to it now.</p>
        ) : (
          <>
            <p className="fm-tip">There is no new income waiting. You can still split an amount from your salary balance ({naira(balanceKobo)}).</p>
            <MoneyField id="run-amount" label="Amount to split (₦)" value={amount} onChange={(v) => { key.current = api.newKey(); setAmount(v); }} error={error?.field('amount')} />
          </>
        )}
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Splitting" /> : 'Run split'}</button>
        </div>
      </form>
    </Modal>
  );
}
