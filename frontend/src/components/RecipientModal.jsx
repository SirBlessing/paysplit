import { useEffect, useState } from 'react';
import { ApiError, api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { SelectField, TextField } from './forms.jsx';
import Icon from './icons.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

export const RECIPIENT_CATEGORIES = ['Family Support', 'Food & Drinks', 'Emergency', 'Rent & Housing', 'Education', 'Health', 'Utilities', 'Other'];
export const emptyRecipient = { bankCode: '', accountNumber: '', category: 'Family Support', narration: '' };

/**
 * Bank + account number + live name check. The name shown comes from the bank (Paystack),
 * and the server checks it again when saving.
 */
export function RecipientFields({ state, set, error, onResolved }) {
  const { data } = useApi('/beneficiaries/banks');
  const banks = data?.banks || [];
  const [check, setCheck] = useState({ status: 'idle', name: '', message: '' });

  useEffect(() => {
    onResolved?.(null);
    if (!state.bankCode || !/^\d{10}$/.test(state.accountNumber)) {
      setCheck({ status: 'idle', name: '', message: '' });
      return undefined;
    }
    let cancelled = false;
    setCheck({ status: 'loading', name: '', message: '' });
    api
      .post('/beneficiaries/resolve', { bankCode: state.bankCode, accountNumber: state.accountNumber })
      .then(({ accountName }) => {
        if (cancelled) return;
        setCheck({ status: 'ok', name: accountName, message: '' });
        onResolved?.(accountName);
      })
      .catch((err) => !cancelled && setCheck({ status: 'error', name: '', message: err.message }));
    return () => {
      cancelled = true;
    };
  }, [state.bankCode, state.accountNumber]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <SelectField id="r-bank" label="Bank Name *" value={state.bankCode} onChange={(v) => set({ bankCode: v })} error={error?.field('bankCode')}>
        <option value="">{data ? 'Select a bank' : 'Loading banks…'}</option>
        {banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}
      </SelectField>
      <div className="fm-two">
        <div>
          <TextField
            id="r-acct"
            label="Account Number (10 Digits)"
            inputMode="numeric"
            maxLength={10}
            placeholder="e.g 1234567898"
            value={state.accountNumber}
            onChange={(v) => set({ accountNumber: v.replace(/\D/g, '') })}
            error={error?.field('accountNumber') || (check.status === 'error' ? check.message : null)}
            autoComplete="off"
          />
          {check.status === 'loading' && <p className="field-hint" role="status" style={{ marginTop: 6 }}>Checking account…</p>}
          {check.status === 'ok' && <p className="fm-name-ok" role="status" style={{ marginTop: 6 }}>{check.name} <Icon name="check" size={14} /></p>}
        </div>
        <SelectField id="r-cat" label="Select Category" value={state.category} onChange={(v) => set({ category: v })}>
          {RECIPIENT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </SelectField>
      </div>
      <TextField id="r-note" label="Payment Narration / Reference Note (optional)" maxLength={80} placeholder="e.g., payment for rent" value={state.narration} onChange={(v) => set({ narration: v })} autoComplete="off" />
      {data?.sandbox && (
        <p className="fm-tip">
          Sandbox tip: Paystack’s test account is <strong>Zenith Bank</strong>, account <strong>1000000001</strong>. Other numbers may not verify in test mode.
        </p>
      )}
    </>
  );
}

/** Add a new recipient (beneficiary). onDone(recipient) runs after saving. */
export default function RecipientModal({ onClose, onDone }) {
  const [state, setState] = useState(emptyRecipient);
  const [resolved, setResolved] = useState(null);
  const set = (patch) => setState((s) => ({ ...s, ...patch }));

  const { busy, error, run } = useSubmit(async () => {
    if (!state.bankCode) throw new ApiError(400, 'Choose a bank', { details: { bankCode: ['Choose a bank'] } });
    if (!/^\d{10}$/.test(state.accountNumber)) throw new ApiError(400, 'Enter a 10-digit account number', { details: { accountNumber: ['Enter a 10-digit account number'] } });
    const { beneficiary } = await api.post('/beneficiaries', { ...state, narration: state.narration.trim() });
    onDone?.(beneficiary);
    onClose();
  });

  return (
    <Modal onClose={onClose} titleId="recipient-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="recipient-title" className="fm-title">Add Recipient/Beneficiary</h2>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <RecipientFields state={state} set={set} error={error} onResolved={setResolved} />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy || !resolved}>
            {busy ? <span className="spinner" aria-label="Saving" /> : 'Add Recipient'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Change a recipient's category or narration (bank details can't be edited: add a new recipient instead). */
export function EditRecipientModal({ recipient, onClose, onDone }) {
  const [category, setCategory] = useState(recipient.category);
  const [narration, setNarration] = useState(recipient.narration || '');
  const { busy, error, run } = useSubmit(async () => {
    const { beneficiary } = await api.patch(`/beneficiaries/${recipient.id}`, { category, narration: narration.trim() });
    onDone?.(beneficiary);
    onClose();
  });
  return (
    <Modal onClose={onClose} titleId="edit-recipient-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="edit-recipient-title" className="fm-title">Edit Recipient</h2>
        <p className="fm-sub">{recipient.accountName} · {recipient.bankName} · {recipient.accountNumber}</p>
        {error && <p className="form-error" role="alert">{error.message}</p>}
        <SelectField id="er-cat" label="Category" value={category} onChange={setCategory}>
          {RECIPIENT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </SelectField>
        <TextField id="er-note" label="Payment Narration / Reference Note (optional)" maxLength={80} value={narration} onChange={setNarration} autoComplete="off" />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Saving" /> : 'Save changes'}</button>
        </div>
      </form>
    </Modal>
  );
}
