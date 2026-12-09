import { useRef, useState } from 'react';
import { ApiError, api, naira } from '../api/client.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { MoneyField, Segmented } from './forms.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

/**
 * Move money between the salary account and one wallet.
 * A fresh Idempotency-Key is made whenever the form changes, so retrying the SAME submit
 * (double click, flaky network) can never move the money twice.
 */
export default function MoveModal({ wallet, salaryBalanceKobo, onClose, onDone }) {
  const [direction, setDirection] = useState('in');
  const [amount, setAmount] = useState(null);
  const key = useRef(api.newKey());
  const change = (fn) => (v) => {
    key.current = api.newKey();
    fn(v);
  };

  const max = direction === 'in' ? salaryBalanceKobo : wallet.balanceKobo;
  const { busy, error, run } = useSubmit(async () => {
    if (!amount || amount < 100) throw new ApiError(400, 'Enter an amount of at least ₦1', { details: { amount: ['Enter an amount of at least ₦1'] } });
    if (amount > max) throw new ApiError(400, `You only have ${naira(max)} available`, { details: { amount: [`You only have ${naira(max)} available`] } });
    const res = await api.post(`/wallets/${wallet.id}/move`, { direction, amountKobo: amount }, { 'Idempotency-Key': key.current });
    onDone?.(res.wallet);
    onClose();
  });

  return (
    <Modal onClose={onClose} titleId="move-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="move-title" className="fm-title">Move money</h2>
        <p className="fm-sub">{wallet.name}</p>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <div style={{ display: 'grid', placeItems: 'center' }}>
          <Segmented
            label="Direction"
            value={direction}
            onChange={change(setDirection)}
            options={[['in', 'Add to wallet'], ['out', 'Move back to salary account']]}
          />
        </div>
        <div className="fm-info">
          <span>Salary account<strong>{naira(salaryBalanceKobo)}</strong></span>
          <span>{wallet.name}<strong>{naira(wallet.balanceKobo)}</strong></span>
        </div>
        <MoneyField id="mv-amount" label="Amount (₦)" value={amount} onChange={change(setAmount)} error={error?.field('amount')} hint={`Up to ${naira(max)}`} />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Moving" /> : 'Move'}</button>
        </div>
      </form>
    </Modal>
  );
}
