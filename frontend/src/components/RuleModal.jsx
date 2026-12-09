import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, naira } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { ChoiceCards, Field, SelectField, Segmented, TextField, MoneyField, describedBy } from './forms.jsx';
import Modal from './Modal.jsx';
import './FormModal.css';

export const emptyRule = { name: '', priority: 10, destType: 'wallet', destId: '', method: 'fixed', amountKobo: null, percent: '' };

/** Turn a rule from the API back into form state. */
export const ruleToForm = (r) => ({
  name: r.name,
  priority: r.priority,
  destType: r.destType,
  destId: r.destination.id,
  method: r.method,
  amountKobo: r.method === 'fixed' ? r.value : null,
  percent: r.method === 'percent' ? String(r.value / 100) : '',
});

export const ruleToPayload = (s) => ({
  name: s.name.trim(),
  priority: Number(s.priority),
  destType: s.destType,
  ...(s.destType === 'wallet' ? { walletId: s.destId } : { beneficiaryId: s.destId }),
  method: s.method,
  value: s.method === 'fixed' ? s.amountKobo : Number(s.percent),
});

export function validateRule(s) {
  const fail = (field, msg) => new ApiError(400, msg, { details: { [field]: [msg] } });
  if (!s.name.trim()) throw fail('name', 'Give this rule a name');
  if (!s.destId) throw fail('destId', s.destType === 'wallet' ? 'Choose a wallet' : 'Choose a recipient');
  if (s.method === 'fixed' && (!s.amountKobo || s.amountKobo < 100)) throw fail('value', 'Enter an amount of at least ₦1');
  if (s.method === 'percent') {
    const p = Number(s.percent);
    if (!s.percent || Number.isNaN(p) || p <= 0 || p > 100) throw fail('value', 'Enter a percentage between 0.01 and 100');
  }
}

/** The rule form (used in the modal and in the setup wizard). */
export function RuleFields({ state, set, error, wallets, recipients, baselineKobo, otherAllocatedKobo = 0, onNeedDestination }) {
  const list = state.destType === 'wallet' ? wallets : recipients;
  const percent = Number(state.percent);
  const estimate = state.method === 'fixed' ? state.amountKobo : baselineKobo && percent > 0 ? Math.floor((baselineKobo * percent) / 100) : null;
  const over = baselineKobo && estimate && otherAllocatedKobo + estimate > baselineKobo;

  return (
    <>
      <div className="fm-two">
        <TextField id="rl-name" label="Rule Name *" placeholder="e.g. Payment for gbese" maxLength={80} value={state.name} onChange={(v) => set({ name: v })} error={error?.field('name')} autoComplete="off" />
        <SelectField id="rl-prio" label="Priority" value={String(state.priority)} onChange={(v) => set({ priority: Number(v) })} hint="Lower numbers run first">
          {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
        </SelectField>
      </div>

      <div className="field">
        <span className="field-label">Destination Type *</span>
        <ChoiceCards
          label="Destination type"
          value={state.destType}
          onChange={(v) => set({ destType: v, destId: '' })}
          options={[['wallet', 'Move to Wallet', 'Internal budget, savings account', 'wallet'], ['beneficiary', 'Send to Beneficiary', 'External bank payout', 'people']]}
        />
      </div>

      <SelectField id="rl-dest" label={state.destType === 'wallet' ? 'Select Wallet *' : 'Select Recipient *'} value={state.destId} onChange={(v) => set({ destId: v })} error={error?.field('destId') || error?.field('walletId') || error?.field('beneficiaryId')}>
        <option value="">{list ? (list.length ? 'Choose…' : state.destType === 'wallet' ? 'No wallets yet' : 'No recipients yet') : 'Loading…'}</option>
        {list?.map((d) =>
          state.destType === 'wallet' ? (
            <option key={d.id} value={d.id}>{d.name} (current bal: {naira(d.balanceKobo)})</option>
          ) : (
            <option key={d.id} value={d.id}>{d.accountName} · {d.bankName}</option>
          )
        )}
      </SelectField>
      {list && list.length === 0 && (
        <p className="fm-tip">
          You need {state.destType === 'wallet' ? 'a wallet' : 'a recipient'} first.{' '}
          <button type="button" className="link-btn" onClick={() => onNeedDestination?.(state.destType)}>
            {state.destType === 'wallet' ? 'Create a wallet' : 'Add a recipient'}
          </button>
        </p>
      )}

      <div className="field">
        <span className="field-label">Allocation Method &amp; Value *</span>
        <Segmented label="Allocation method" value={state.method} onChange={(v) => set({ method: v })} options={[['fixed', 'Fix Amount (₦)'], ['percent', 'Percentage (%)']]} />
      </div>
      {state.method === 'fixed' ? (
        <MoneyField id="rl-amount" label="Amount" placeholder="e.g. 30,000" value={state.amountKobo} onChange={(v) => set({ amountKobo: v })} error={error?.field('value')} />
      ) : (
        <Field id="rl-percent" label="Percentage" error={error?.field('value')}>
          <div className="money-wrap">
            <input id="rl-percent" className="input" inputMode="decimal" placeholder="e.g. 10" value={state.percent} onChange={(e) => set({ percent: e.target.value.replace(/[^\d.]/g, '').slice(0, 6) })} aria-invalid={error?.field('value') ? 'true' : undefined} aria-describedby={describedBy('rl-percent', error?.field('value'))} style={{ paddingRight: 34 }} autoComplete="off" />
            <span className="money-sign" style={{ left: 'auto', right: 14 }} aria-hidden="true">%</span>
          </div>
        </Field>
      )}
      {estimate > 0 && (
        <p className={over ? 'form-error' : 'fm-tip'} role="status">
          {over
            ? `This would allocate more than your ${naira(baselineKobo)} salary. Lower the amount or change another rule.`
            : baselineKobo
              ? `About ${naira(estimate)} each pay cycle (${Math.round((estimate * 100) / baselineKobo)}% of your ${naira(baselineKobo)} salary).`
              : `About ${naira(estimate)} each pay cycle.`}
        </p>
      )}
      {state.method === 'percent' && !baselineKobo && <p className="fm-tip">Set your monthly salary to see what a percentage comes to.</p>}
    </>
  );
}

/** Create a rule, or edit one (pass `rule`). `preset` pre-selects a destination: { destType, destId }. */
export default function RuleModal({ rule, preset, baselineKobo, otherAllocatedKobo = 0, onClose, onDone }) {
  const navigate = useNavigate();
  const wallets = useApi('/wallets');
  const recipients = useApi('/beneficiaries');
  const editing = !!rule;
  const [state, setState] = useState(editing ? ruleToForm(rule) : { ...emptyRule, ...(preset || {}) });
  const set = (p) => setState((s) => ({ ...s, ...p }));

  const { busy, error, run } = useSubmit(async () => {
    validateRule(state);
    const body = ruleToPayload(state);
    const res = editing ? await api.patch(`/rules/${rule.id}`, body) : await api.post('/rules', body);
    onDone?.(res.rule);
    onClose();
  });

  return (
    <Modal onClose={onClose} titleId="rule-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="rule-title" className="fm-title">{editing ? 'Edit Split Rule' : 'Create Split Rule'}</h2>
        <p className="fm-sub">Configure automatic distribution of incoming funds</p>
        {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
        <RuleFields
          state={state}
          set={set}
          error={error}
          wallets={wallets.data?.wallets}
          recipients={recipients.data?.beneficiaries}
          baselineKobo={baselineKobo}
          otherAllocatedKobo={otherAllocatedKobo}
          onNeedDestination={(t) => { onClose(); navigate(t === 'wallet' ? '/destinations?create=1' : '/destinations?tab=beneficiary'); }}
        />
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Saving" /> : editing ? 'Save Rule' : 'Activate Split Rule'}</button>
        </div>
      </form>
    </Modal>
  );
}
