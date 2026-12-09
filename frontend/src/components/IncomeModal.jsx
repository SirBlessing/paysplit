import { useState } from 'react';
import { ApiError, api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useSubmit } from '../hooks/useSubmit.js';
import { MoneyField, SelectField, TextField } from './forms.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][n % 10 > 3 || Math.floor(n / 10) === 1 ? 0 : n % 10] || 'th'}`;
export const PAYDAYS = Array.from({ length: 28 }, (_, i) => i + 1);

/** Employer, monthly salary and payday: the baseline every percentage rule is calculated from. */
export function IncomeFields({ state, set, error }) {
  return (
    <>
      <TextField id="inc-emp" label="Employer" placeholder="e.g. Talent Nation" maxLength={80} value={state.employer} onChange={(v) => set({ employer: v })} error={error?.field('employer')} autoComplete="organization" />
      <div className="fm-two">
        <MoneyField id="inc-salary" label="Monthly Salary Amount" placeholder="e.g. 850,000" value={state.salaryKobo} onChange={(v) => set({ salaryKobo: v })} error={error?.field('monthlySalaryKobo')} />
        <SelectField id="inc-day" label="Expected Payday Day of Month" value={String(state.payday)} onChange={(v) => set({ payday: Number(v) })} error={error?.field('paydayDay')}>
          {PAYDAYS.map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
        </SelectField>
      </div>
    </>
  );
}

export const emptyIncome = { employer: '', salaryKobo: null, payday: 28 };

export async function saveIncome(state) {
  if (!state.salaryKobo || state.salaryKobo < 100) {
    throw new ApiError(400, 'Enter your monthly salary', { details: { monthlySalaryKobo: ['Enter your monthly salary'] } });
  }
  return api.put('/rules/income', { employer: state.employer.trim() || undefined, monthlySalaryKobo: state.salaryKobo, paydayDay: state.payday });
}

export default function IncomeModal({ initial, onClose, onDone }) {
  const { refresh } = useAuth();
  const [state, setState] = useState(initial || emptyIncome);
  const set = (p) => setState((s) => ({ ...s, ...p }));
  const { busy, error, run } = useSubmit(async () => {
    await saveIncome(state);
    await refresh();
    onDone?.();
    onClose();
  });
  return (
    <Modal onClose={onClose} titleId="income-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="income-title" className="fm-title">Salary Income Source</h2>
        <p className="fm-sub">Percentage rules are worked out from this salary.</p>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <IncomeFields state={state} set={set} error={error} />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Saving" /> : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
