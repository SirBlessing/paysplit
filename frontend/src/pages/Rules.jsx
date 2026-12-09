import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import Icon from '../components/icons.jsx';
import IncomeModal from '../components/IncomeModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import RuleModal from '../components/RuleModal.jsx';
import { RunSplitModal, SimulateSalaryModal } from '../components/SalaryModals.jsx';
import SplitRuns from '../components/SplitRuns.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShell } from '../context/ShellContext.jsx';
import { useApi, useDebounced } from '../hooks/useApi.js';
import { fmtDate } from '../utils/format.js';
import { ruleValueText } from '../utils/rules.js';
import './Rules.css';

const PALETTE = ['#38a9f5', '#2ad4d4', '#0b0f14', '#0b4a6f', '#1b3a9e', '#7aa7e6', '#6b4eff', '#f59e0b'];

export default function Rules() {
  const { user } = useAuth();
  const { refreshUnread } = useShell();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, error, loading, reload } = useApi(`/rules?status=${status}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`);
  const all = useApi('/rules'); // unfiltered: used for the summary and to find a rule to edit
  const acct = useApi('/account');
  const [modal, setModal] = useState(null); // { type: 'rule'|'delete'|'income'|'run'|'sim', ... }
  const [runsKey, setRunsKey] = useState(0);
  const [notice, setNotice] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);

  const refreshAll = () => { reload(); all.reload(); acct.reload(); setRunsKey((k) => k + 1); refreshUnread(); };

  // ?edit=<id> and ?new=wallet:<id> come from the wallet / recipient pages.
  useEffect(() => {
    if (!all.data) return;
    const edit = params.get('edit');
    const fresh = params.get('new');
    if (edit) {
      const rule = all.data.rules.find((r) => r.id === edit);
      if (rule) setModal({ type: 'rule', rule });
      setParams({}, { replace: true });
    } else if (fresh) {
      const [destType, destId] = fresh.split(':');
      if (['wallet', 'beneficiary'].includes(destType) && destId) setModal({ type: 'rule', preset: { destType, destId } });
      setParams({}, { replace: true });
    }
  }, [all.data, params, setParams]);

  const summary = all.data?.summary;
  // Name each slice of the bar after its rule (two rules can pay the same person).
  const segments = useMemo(() => {
    const names = Object.fromEntries((all.data?.rules || []).map((r) => [r.id, r.name]));
    return (summary?.segments || []).filter((s) => s.amountKobo > 0).map((s) => ({ ...s, name: names[s.ruleId] || s.name }));
  }, [summary, all.data]);

  if (!data && loading) return <div className="page"><div className="skeleton" style={{ height: 460 }} /></div>;
  if (!data && error) return <div className="page"><p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p></div>;

  const baseline = summary?.baselineKobo;
  const pct = summary?.percentOfSalary;
  const hasAccount = !!acct.data?.account;
  const kycOk = user.kycStatus === 'verified';

  const toggle = async (r) => {
    try {
      await api.patch(`/rules/${r.id}`, { status: r.status === 'active' ? 'paused' : 'active' });
      refreshAll();
    } catch (err) {
      setNotice(err.message);
    }
  };

  const createAccount = async () => {
    setCreatingAccount(true);
    try {
      await api.post('/account/dedicated');
      acct.reload();
    } catch (err) {
      setNotice(err.message);
    } finally {
      setCreatingAccount(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Split Rules"
        crumbs={[['Dashboard', '/dashboard'], ['Split Rules']]}
        actions={
          <>
            {acct.data?.simulationEnabled && hasAccount && (
              <button type="button" className="btn btn-outline" onClick={() => setModal({ type: 'sim' })}>Simulate salary</button>
            )}
            <button type="button" className="btn btn-outline" onClick={() => setModal({ type: 'run' })} disabled={!all.data?.rules.some((r) => r.status === 'active')}>Run split now</button>
            <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'rule' })}><Icon name="plus" size={16} /> Add New Rule</button>
          </>
        }
      />

      {notice && <p className="form-error" role="alert" style={{ marginBottom: 12 }}>{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p>}

      {!hasAccount && acct.data && (
        <div className="notice-card">
          <div>
            <strong>{kycOk ? 'Get your salary account number' : 'Verify your identity to get a salary account'}</strong>
            <p>{kycOk ? 'Your salary is paid into a dedicated account number. Splits run automatically when money arrives.' : 'Identity verification unlocks your dedicated account number and sending money to other people.'}</p>
          </div>
          {kycOk ? (
            <button type="button" className="btn btn-primary" onClick={createAccount} disabled={creatingAccount}>{creatingAccount ? <span className="spinner" aria-label="Creating" /> : 'Create account number'}</button>
          ) : (
            <Link to="/kyc" className="btn btn-primary">Verify identity</Link>
          )}
        </div>
      )}

      <div className="panel">
        <section className="alloc" aria-labelledby="alloc-title">
          <div className="alloc-top">
            <div>
              <span className="alloc-label" id="alloc-title">Monthly Salary Baseline</span>
              {baseline ? <strong className="alloc-big">{naira(baseline)}</strong> : <strong className="alloc-big muted">Not set</strong>}
              <button type="button" className="link-btn" onClick={() => setModal({ type: 'income' })}>{baseline ? 'Change salary' : 'Set your salary'}</button>
            </div>
            <div className="alloc-nums">
              <div><span>Total Allocated</span><strong>{naira(summary?.totalAllocatedKobo ?? 0)}</strong></div>
              <div><span>Spend Account Remainder</span><strong className="ok">{baseline ? naira(summary.remainderKobo) : '-'}</strong></div>
            </div>
          </div>
          {baseline && (
            <>
              <div className="alloc-meta">
                <span>Allocation Progress: <b>{pct}% of Salary</b></span>
                <span>{naira(summary.remainderKobo)} unallocated</span>
              </div>
              <div className="alloc-bar" role="img" aria-label={`${pct}% of your salary is allocated`}>
                {segments.map((s, i) => <span key={s.ruleId} style={{ width: `${(s.amountKobo / baseline) * 100}%`, background: PALETTE[i % PALETTE.length] }} title={`${s.name}: ${naira(s.amountKobo)}`} />)}
              </div>
              <ul className="alloc-legend">
                {segments.map((s, i) => <li key={s.ruleId}><i style={{ background: PALETTE[i % PALETTE.length] }} />{s.name}</li>)}
                <li><i style={{ background: '#d3d8df' }} />Spend Balance</li>
              </ul>
              {summary.overAllocatedKobo > 0 && <p className="form-error" role="alert">Your rules add up to {naira(summary.overAllocatedKobo)} more than your salary. Some will not run in full. Lower a rule or change your salary.</p>}
            </>
          )}
        </section>

        <section className="card" style={{ marginTop: 16 }} aria-labelledby="rules-title">
          <div className="card-head">
            <h2 id="rules-title">All Salary Rules</h2>
            <div className="card-tools">
              <label className="search-box"><Icon name="search" size={16} /><span className="sr-only">Search rules</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" /></label>
              <div className="seg" role="group" aria-label="Filter rules">
                {[['all', 'All'], ['active', 'Active'], ['paused', 'Paused']].map(([k, label]) => (
                  <button key={k} type="button" className={status === k ? 'on' : ''} aria-pressed={status === k} onClick={() => setStatus(k)}>{label}</button>
                ))}
              </div>
            </div>
          </div>

          {data.rules.length === 0 ? (
            <div className="empty big-empty">
              <strong>{all.data?.rules.length ? 'No matching rules' : 'No split rules yet'}</strong>
              <span>{all.data?.rules.length ? 'Try a different search or filter.' : 'A rule says how much of each salary goes where: a fixed amount or a percentage.'}</span>
              {!all.data?.rules.length && <button type="button" className="btn btn-primary" onClick={() => setModal({ type: 'rule' })}><Icon name="plus" size={16} /> Create your first rule</button>}
            </div>
          ) : (
            <div className="table-scroll">
              <table className="txn-table">
                <caption className="sr-only">Your split rules</caption>
                <thead>
                  <tr>
                    <th scope="col">Rule Name</th><th scope="col">Destination</th><th scope="col">Method</th>
                    <th scope="col" className="hide-sm">Date Created</th><th scope="col" className="num">Allocated This Month</th><th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.rules.map((r) => (
                    <tr key={r.id} style={{ cursor: 'default', opacity: r.status === 'paused' ? 0.6 : 1 }}>
                      <td><span className="txn-name">{r.name}</span>{r.status === 'paused' && <span className="pill" style={{ marginLeft: 8 }}>Paused</span>}</td>
                      <td>{r.destination.name} <small className="muted">({r.destType === 'wallet' ? 'wallet' : 'bank'})</small></td>
                      <td>{ruleValueText(r)}</td>
                      <td className="hide-sm">{fmtDate(r.createdAt)}</td>
                      <td className="num txn-amt">{naira(r.allocatedThisMonthKobo)}</td>
                      <td className="txn-go">
                        <span className="row-actions">
                          <button type="button" className="icon-btn" onClick={() => toggle(r)} aria-label={`${r.status === 'active' ? 'Pause' : 'Resume'} ${r.name}`} title={r.status === 'active' ? 'Pause' : 'Resume'}>
                            <Icon name={r.status === 'active' ? 'pulse' : 'arrowUp'} size={16} />
                          </button>
                          <button type="button" className="icon-btn" onClick={() => setModal({ type: 'rule', rule: r })} aria-label={`Edit ${r.name}`}><Icon name="book" size={16} /></button>
                          <button type="button" className="icon-btn danger" onClick={() => setModal({ type: 'delete', rule: r })} aria-label={`Delete ${r.name}`}><Icon name="close" size={16} /></button>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="card-foot"><span>Showing {data.rules.length} of {all.data?.rules.length ?? data.rules.length} rules</span></div>
        </section>

        <div style={{ marginTop: 16 }}>
          <SplitRuns refreshKey={runsKey} onChanged={refreshAll} />
        </div>
      </div>

      {modal?.type === 'rule' && (
        <RuleModal
          rule={modal.rule}
          preset={modal.preset}
          baselineKobo={baseline}
          otherAllocatedKobo={(summary?.totalAllocatedKobo ?? 0) - (modal.rule?.status === 'active' ? modal.rule.estimatedKobo ?? 0 : 0)}
          onClose={() => setModal(null)}
          onDone={refreshAll}
        />
      )}
      {modal?.type === 'delete' && (
        <ConfirmModal danger title={`Delete "${modal.rule.name}"?`} message="This rule will stop running. Past splits stay in your history." confirmLabel="Delete rule" onConfirm={async () => { await api.del(`/rules/${modal.rule.id}`); refreshAll(); }} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'income' && <IncomeModal initial={baseline ? { employer: user.employer || '', salaryKobo: baseline, payday: user.paydayDay || 28 } : undefined} onClose={() => setModal(null)} onDone={refreshAll} />}
      {modal?.type === 'sim' && <SimulateSalaryModal defaultKobo={baseline} onClose={() => setModal(null)} onDone={() => { refreshAll(); }} />}
      {modal?.type === 'run' && <RunSplitModal unsplitKobo={acct.data?.unsplitKobo ?? 0} balanceKobo={acct.data?.balanceKobo ?? 0} onClose={() => setModal(null)} onDone={() => { refreshAll(); navigate('/rules', { replace: true }); }} />}
    </div>
  );
}
