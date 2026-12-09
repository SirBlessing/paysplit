import { useState } from 'react';
import { ApiError, api } from '../api/client.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { MoneyField, SelectField, TextField } from './forms.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

export const WALLET_CATEGORIES = ['Savings', 'Emergency', 'Vacation', 'Investment', 'Rent & Housing', 'Education', 'Health', 'Other'];
export const WALLET_COLORS = [
  ['green', 'Green', '#1fa35a'],
  ['orange', 'Orange', '#f25a2a'],
  ['purple', 'Purple', '#7c4dff'],
  ['blue', 'Blue', '#1877c3'],
  ['black', 'Black', '#0b0f14'],
  ['red', 'Red', '#d92d20'],
];

/** The fields of a wallet, reused by the Create/Edit modal and by the setup wizard. */
export function WalletFields({ state, set, error }) {
  const dot = WALLET_COLORS.find(([k]) => k === state.color)?.[2];
  return (
    <>
      <TextField id="w-name" label="Wallet Name *" placeholder="e.g. Children school fees" maxLength={40} value={state.name} onChange={(v) => set({ name: v })} error={error?.field('name')} autoComplete="off" />
      <div className="fm-two">
        <SelectField id="w-cat" label="Select Category" value={state.category} onChange={(v) => set({ category: v })} error={error?.field('category')}>
          {WALLET_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </SelectField>
        <div className="field">
          <label htmlFor="w-color">Accent Color</label>
          <span className="select-field color-select">
            <span className="color-dot" style={{ background: dot }} aria-hidden="true" />
            <select id="w-color" className="input" value={state.color} onChange={(e) => set({ color: e.target.value })}>
              {WALLET_COLORS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </span>
        </div>
      </div>
      <MoneyField id="w-target" label="Budget Target Amount (₦)" placeholder="e.g. 1,500,000" value={state.targetKobo} onChange={(v) => set({ targetKobo: v })} disabled={state.noTarget} error={error?.field('targetKobo')} />
      <label className="checkbox">
        <input type="checkbox" checked={state.noTarget} onChange={(e) => set({ noTarget: e.target.checked, targetKobo: e.target.checked ? null : state.targetKobo })} />
        No Targeted Amount
      </label>
    </>
  );
}

export const emptyWallet = { name: '', category: 'Savings', color: 'green', targetKobo: null, noTarget: false };
export const walletPayload = (s) => ({ name: s.name.trim(), category: s.category, color: s.color, targetKobo: s.noTarget ? null : s.targetKobo });

/** Create a wallet, or edit one when `wallet` is passed. onDone(savedWallet) runs after success. */
export default function WalletModal({ wallet, onClose, onDone }) {
  const editing = !!wallet;
  const [state, setState] = useState(
    editing ? { name: wallet.name, category: wallet.category, color: wallet.color, targetKobo: wallet.targetKobo, noTarget: !wallet.targetKobo } : emptyWallet
  );
  const set = (patch) => setState((s) => ({ ...s, ...patch }));

  const { busy, error, run } = useSubmit(async () => {
    if (!state.name.trim()) throw new ApiError(400, 'Give your wallet a name', { details: { name: ['Give your wallet a name'] } });
    // A target is optional: an empty box simply means "no target".
    const body = walletPayload(state);
    const res = editing ? await api.patch(`/wallets/${wallet.id}`, body) : await api.post('/wallets', body);
    // Close first: closing can rewrite the URL (?create=1), and onDone may navigate to the new wallet.
    onClose();
    onDone?.(res.wallet);
  });

  return (
    <Modal onClose={onClose} titleId="wallet-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="wallet-title" className="fm-title">{editing ? 'Edit Wallet' : 'Create New Wallet'}</h2>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <WalletFields state={state} set={set} error={error} />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <span className="spinner" aria-label="Saving" /> : editing ? 'Save changes' : 'Create Wallet'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
