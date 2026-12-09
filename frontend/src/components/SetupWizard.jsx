import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useApi } from '../hooks/useApi.js';
import { useSubmit } from '../hooks/useSubmit.js';
import Icon from './icons.jsx';
import { IncomeFields, saveIncome } from './IncomeModal.jsx';
import Modal from './Modal.jsx';
import { RecipientFields, emptyRecipient } from './RecipientModal.jsx';
import { RuleFields, emptyRule, ruleToPayload, validateRule } from './RuleModal.jsx';
import { WalletFields, emptyWallet, walletPayload } from './WalletModal.jsx';
import './FormModal.css';
import './SetupWizard.css';

const STEPS = [
  ['Income', 'Salary Info', 'bag'],
  ['Wallets', 'Savings Pocket', 'wallet'],
  ['Recipients', 'Beneficiary', 'people'],
  ['Rules', 'Split Strategy', 'transfer'],
];
const TITLES = ['Salary Income Source', 'Create First Wallet', 'Create First Recipient/Beneficiary', 'Create First Split Rule'];

const fail = (field, msg) => new ApiError(400, msg, { details: { [field]: [msg] } });

/**
 * The "Setup checklist": income → wallet → recipient → first split rule.
 * Opened from the dashboard with /dashboard?setup=1. Every step saves to the server as you go, so closing
 * the wizard never loses work, and re-opening it starts at the first step that is still missing.
 */
export default function SetupWizard({ onClose }) {
  const { user, refresh } = useAuth();
  const wallets = useApi('/wallets');
  const recipients = useApi('/beneficiaries');
  const rules = useApi('/rules');
  const loadError = wallets.error || recipients.error || rules.error;
  const ready = !!(wallets.data && recipients.data && rules.data);
  const walletList = wallets.data?.wallets;
  const recipientList = recipients.data?.beneficiaries;
  const hasWallets = (walletList?.length || 0) > 0;
  const hasRecipients = (recipientList?.length || 0) > 0;

  const [step, setStep] = useState(0);
  const [income, setIncome] = useState({ employer: user.employer || '', salaryKobo: user.monthlySalaryKobo ?? null, payday: user.paydayDay || 28 });
  const [wallet, setWallet] = useState(emptyWallet);
  const [recipient, setRecipient] = useState(emptyRecipient);
  const [resolved, setResolved] = useState(null);
  const [rule, setRule] = useState(emptyRule);
  // What this session already created, so going Back and forward never creates a duplicate.
  const [created, setCreated] = useState({ wallet: null, recipient: null });

  const patch = (setter) => (p) => setter((s) => ({ ...s, ...p }));
  const headRef = useRef(null);
  const started = useRef(false);

  // Start at the first step that is still missing.
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const incomeSet = !!(user.monthlySalaryKobo && user.paydayDay);
    setStep(!incomeSet ? 0 : !hasWallets ? 1 : !hasRecipients ? 2 : rules.data.rules.length === 0 ? 3 : 0);
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keyboard and screen-reader users land on the new step's heading.
  useEffect(() => {
    if (started.current) headRef.current?.focus();
  }, [step]);

  // Pre-select a destination for the rule once we reach that step.
  useEffect(() => {
    if (step !== 3 || rule.destId) return;
    const w = created.wallet || walletList?.[0];
    const r = created.recipient || recipientList?.[0];
    if (w) setRule((s) => ({ ...s, destType: 'wallet', destId: w.id }));
    else if (r) setRule((s) => ({ ...s, destType: 'beneficiary', destId: r.id }));
  }, [step, walletList, recipientList]); // eslint-disable-line react-hooks/exhaustive-deps

  const incomeChanged =
    income.employer.trim() !== (user.employer || '') || income.salaryKobo !== (user.monthlySalaryKobo ?? null) || income.payday !== (user.paydayDay || 28);
  const recipientBlank = !recipient.bankCode && !recipient.accountNumber;
  const recipientReady = !!created.recipient || (recipientBlank ? hasRecipients : !!resolved);

  const { busy, error, run, setError } = useSubmit(async () => {
    if (step === 0) {
      if (incomeChanged || !user.monthlySalaryKobo) {
        await saveIncome(income);
        await refresh(); // the rule step needs the new salary to show percentages
      }
      return go(1);
    }

    if (step === 1) {
      if (!created.wallet) {
        if (!wallet.name.trim()) {
          if (hasWallets) return go(2); // already has wallets: nothing more to add
          throw fail('name', 'Give your wallet a name');
        }
        const { wallet: w } = await api.post('/wallets', walletPayload(wallet));
        setCreated((c) => ({ ...c, wallet: w }));
        wallets.reload();
      }
      return go(2);
    }

    if (step === 2) {
      if (!created.recipient) {
        if (recipientBlank && hasRecipients) return go(3);
        if (!recipient.bankCode) throw fail('bankCode', 'Choose a bank');
        if (!/^\d{10}$/.test(recipient.accountNumber)) throw fail('accountNumber', 'Enter a 10-digit account number');
        const { beneficiary } = await api.post('/beneficiaries', { ...recipient, narration: recipient.narration.trim() });
        setCreated((c) => ({ ...c, recipient: beneficiary }));
        recipients.reload();
      }
      return go(3);
    }

    // step 3: create the rule and finish
    validateRule(rule);
    await api.post('/rules', ruleToPayload(rule));
    await refresh();
    onClose();
  });

  function go(n) {
    setError(null);
    setStep(n);
  }

  const goBack = () => go(Math.max(0, step - 1));
  const noRule = !!(error && !error.details);

  return (
    <Modal onClose={onClose} titleId="sw-title" wide>
      <div className="sw">
        <header className="sw-head">
          <h2 id="sw-title">Configure your Salary Partitions</h2>
          <p>Complete 4 steps to activate automated payroll distribution.</p>
          <ol className="sw-steps" aria-label="Setup progress">
            {STEPS.map(([label, sub, icon], i) => {
              const state = i < step ? 'done' : i === step ? 'current' : 'todo';
              return (
                <li key={label} className={`sw-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className="sw-ico" aria-hidden="true"><Icon name={state === 'done' ? 'check' : icon} size={18} /></span>
                  <strong>{label}</strong>
                  <small>{sub}</small>
                  <span className="sr-only">{state === 'done' ? ' (completed)' : state === 'current' ? ' (current step)' : ''}</span>
                </li>
              );
            })}
          </ol>
        </header>

        {loadError && !ready && (
          <div className="fm">
            <p className="form-error" role="alert">
              {loadError.message}{' '}
              <button type="button" className="link-btn" onClick={() => { wallets.reload(); recipients.reload(); rules.reload(); }}>Try again</button>
            </p>
          </div>
        )}
        {!ready && !loadError && <div className="fm"><div className="skeleton" style={{ height: 240 }} aria-busy="true" aria-label="Loading setup" /></div>}

        {ready && (
          <form className="fm sw-body" onSubmit={run} noValidate>
            <h3 className="sw-title" ref={headRef} tabIndex={-1}>{TITLES[step]}</h3>
            {noRule && <p className="form-error" role="alert">{error.message}</p>}

            {step === 0 && <IncomeFields state={income} set={patch(setIncome)} error={error} />}

            {step === 1 &&
              (created.wallet ? (
                <p className="sw-done" role="status"><Icon name="check" size={16} /> “{created.wallet.name}” is ready. Press Next to continue.</p>
              ) : (
                <>
                  {hasWallets && <p className="fm-tip">You already have {walletList.length} wallet{walletList.length === 1 ? '' : 's'}. Fill this in to add another, or press Next to continue.</p>}
                  <WalletFields state={wallet} set={patch(setWallet)} error={error} />
                </>
              ))}

            {step === 2 &&
              (created.recipient ? (
                <p className="sw-done" role="status"><Icon name="check" size={16} /> {created.recipient.accountName} was added. Press the button below to continue.</p>
              ) : (
                <>
                  {hasRecipients && <p className="fm-tip">You already have {recipientList.length} recipient{recipientList.length === 1 ? '' : 's'}. Fill this in to add another, or continue.</p>}
                  <RecipientFields state={recipient} set={patch(setRecipient)} error={error} onResolved={setResolved} />
                </>
              ))}

            {step === 3 && (
              <RuleFields
                state={rule}
                set={patch(setRule)}
                error={error}
                wallets={walletList}
                recipients={recipientList}
                baselineKobo={user.monthlySalaryKobo}
                otherAllocatedKobo={rules.data?.summary?.totalAllocatedKobo ?? 0}
                onNeedDestination={(t) => go(t === 'wallet' ? 1 : 2)}
              />
            )}

            <div className={`fm-actions${step === 3 ? ' sw-actions-last' : ''}`}>
              {step === 0 ? (
                <button type="button" className="btn btn-outline" onClick={() => go(1)} disabled={busy}>Skip</button>
              ) : (
                <button type="button" className="btn btn-outline" onClick={goBack} disabled={busy}>Go Back</button>
              )}
              <button type="submit" className="btn btn-primary" disabled={busy || (step === 2 && !recipientReady)}>
                {busy ? <span className="spinner" aria-label="Saving" /> : step === 2 ? 'Create Split Rule' : step === 3 ? 'Complete Setup & Launch Dashboard' : 'Next'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
