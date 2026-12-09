import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, naira } from '../../api/client.js';
import Avatar from '../../components/Avatar.jsx';
import Icon, { categoryIcon } from '../../components/icons.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import Pagination from '../../components/Pagination.jsx';
import TransactionsTable from '../../components/TransactionsTable.jsx';
import { toneOfWallet } from '../../components/walletTones.js';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { fmtCalendarDate, fmtDate } from '../../utils/format.js';
import { ruleValueText } from '../../utils/rules.js';
import { PaySalaryConfirm, ordinal } from './adminBits.jsx';
import './Admin.css';

const TABS = [['transactions', 'Transactions'], ['split', 'Split'], ['wallets', 'Wallets'], ['beneficiary', 'Beneficiary'], ['profile', 'Profile & Verification']];
const ALL_OPTS = [['all', 'All'], ['wallet', 'Wallet'], ['beneficiary', 'Beneficiary']];
const FLOW_OPTS = [['', 'All'], ['in', 'Money in'], ['out', 'Money out']];
const STATUS_OPTS = [['all', 'All'], ['active', 'Active'], ['paused', 'Paused']];
const LIMIT = 10;

const has = (q, ...f) => !q || f.join(' ').toLowerCase().includes(q.toLowerCase());
const Retry = ({ error, reload }) => <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>;

function Tools({ q, setQ, options, value, onChange, label }) {
  return (
    <div className="card-tools">
      <label className="search-box"><Icon name="search" size={16} /><span className="sr-only">Search</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" /></label>
      <div className="seg" role="group" aria-label={label}>
        {options.map(([k, text]) => <button key={k} type="button" className={value === k ? 'on' : ''} aria-pressed={value === k} onClick={() => onChange(k)}>{text}</button>)}
      </div>
    </div>
  );
}

/** Paged money movements for one employee. mode 'all' filters by destination, mode 'wallet' by direction. */
function Feed({ userId, title, mode }) {
  const options = mode === 'all' ? ALL_OPTS : FLOW_OPTS;
  const [opt, setOpt] = useState(options[0][0]);
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page, limit: LIMIT });
  if (mode === 'all') qs.set('filter', opt);
  else { qs.set('filter', 'wallet'); if (opt) qs.set('flow', opt); }
  if (dq) qs.set('q', dq);
  const { data, error, loading, reload } = useApi(`/admin/users/${userId}/transactions?${qs}`);

  return (
    <section className="card" aria-labelledby={`feed-${mode}`}>
      <div className="card-head">
        <h2 id={`feed-${mode}`}>{title}</h2>
        <Tools q={q} setQ={(v) => { setQ(v); setPage(1); }} options={options} value={opt} onChange={(v) => { setOpt(v); setPage(1); }} label={`Filter ${title}`} />
      </div>
      {error && !data && <Retry error={error} reload={reload} />}
      {loading && !data && <div className="skeleton" style={{ height: 300 }} aria-busy="true" aria-label="Loading activity" />}
      {data?.items.length === 0 && <div className="empty"><strong>No activity found</strong><span>Nothing matches yet.</span></div>}
      {data?.items.length > 0 && <TransactionsTable items={data.items} showRef readOnly caption={title} />}
      {data && <Pagination page={page} limit={LIMIT} total={data.total} shown={data.items.length} onPage={setPage} noun="activity entries" />}
    </section>
  );
}

function SplitTab({ userId }) {
  const { data, error, loading, reload } = useApi(`/admin/users/${userId}/rules`);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const rows = (data?.rules || []).filter((r) => (status === 'all' || r.status === status) && has(q, r.name, r.destination.name));
  return (
    <section className="card" aria-labelledby="split-title">
      <div className="card-head"><h2 id="split-title">All Split Rules</h2><Tools q={q} setQ={setQ} options={STATUS_OPTS} value={status} onChange={setStatus} label="Filter rules" /></div>
      {error && !data && <Retry error={error} reload={reload} />}
      {loading && !data && <div className="skeleton" style={{ height: 200 }} aria-busy="true" aria-label="Loading rules" />}
      {data && rows.length === 0 && <div className="empty"><strong>{data.rules.length ? 'No matching rules' : 'No split rules yet'}</strong></div>}
      {rows.length > 0 && (
        <div className="table-scroll">
          <table className="txn-table">
            <caption className="sr-only">Split rules</caption>
            <thead><tr><th scope="col">Rule Name</th><th scope="col">Destination</th><th scope="col">Method</th><th scope="col" className="hide-sm">Date Created</th><th scope="col" className="num">Allocated This Month</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} style={{ cursor: 'default', opacity: r.status === 'paused' ? 0.6 : 1 }}>
                  <td><span className="txn-name">{r.name}</span>{r.status === 'paused' && <span className="pill" style={{ marginLeft: 8 }}>Paused</span>}</td>
                  <td>{r.destination.name} <small className="ad-muted">({r.destination.detail})</small></td>
                  <td>{ruleValueText(r)}</td>
                  <td className="hide-sm">{fmtDate(r.createdAt)}</td>
                  <td className="num txn-amt">{naira(r.allocatedThisMonthKobo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <div className="ad-foot"><span>Showing {rows.length} of {data.rules.length} rules</span></div>}
    </section>
  );
}

function WalletsTab({ userId }) {
  const { data, error, loading, reload } = useApi(`/admin/users/${userId}/wallets`);
  return (
    <>
      {error && !data && <Retry error={error} reload={reload} />}
      {loading && !data && <div className="ad-wgrid">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 170 }} />)}</div>}
      {data?.wallets.length === 0 && <div className="empty" style={{ marginBottom: 16 }}><strong>No wallets yet</strong><span>This employee has not created a savings wallet.</span></div>}
      {data?.wallets.length > 0 && (
        <div className="ad-wgrid">
          {data.wallets.map((w) => {
            const tone = toneOfWallet(w.color);
            return (
              <article key={w.id} className="ad-wcard" style={{ background: tone.bg }}>
                <header>
                  <span className="ad-wico" style={{ background: tone.icon }}><Icon name={categoryIcon(w.category)} size={22} /></span>
                  <div className="ad-wname"><strong>{w.name}</strong><small>{w.category}</small></div>
                  <span className="ad-wbal">{naira(w.balanceKobo)}</span>
                </header>
                {w.targetKobo ? (
                  <div>
                    <div className="ad-goal"><span>Target: {naira(w.targetKobo)}</span><b>{w.progressPercent}%</b></div>
                    <div className="ad-bar" role="progressbar" aria-valuenow={w.progressPercent} aria-valuemin="0" aria-valuemax="100" aria-label={`${w.name} goal progress`}><span style={{ width: `${w.progressPercent}%` }} /></div>
                  </div>
                ) : <small className="ad-muted">No target set</small>}
                <footer>Created: {fmtDate(w.createdAt)}</footer>
              </article>
            );
          })}
        </div>
      )}
      <Feed userId={userId} title="All Wallet Activity" mode="wallet" />
    </>
  );
}

function BeneficiaryTab({ userId }) {
  const { data, error, loading, reload } = useApi(`/admin/users/${userId}/beneficiaries`);
  const [status, setStatus] = useState('all');
  const [q, setQ] = useState('');
  const rows = (data?.beneficiaries || []).filter((b) => (status === 'all' || b.status === status) && has(q, b.accountName, b.bankName, b.category));
  return (
    <section className="card" aria-labelledby="ben-title">
      <div className="card-head"><h2 id="ben-title">All Beneficiary</h2><Tools q={q} setQ={setQ} options={STATUS_OPTS} value={status} onChange={setStatus} label="Filter beneficiaries" /></div>
      {error && !data && <Retry error={error} reload={reload} />}
      {loading && !data && <div className="skeleton" style={{ height: 200 }} aria-busy="true" aria-label="Loading beneficiaries" />}
      {data && rows.length === 0 && <div className="empty"><strong>{data.beneficiaries.length ? 'No matching recipients' : 'No recipients yet'}</strong></div>}
      {rows.length > 0 && (
        <div className="table-scroll">
          <table className="txn-table">
            <caption className="sr-only">Saved recipients</caption>
            <thead><tr><th scope="col">Recipient / Entity</th><th scope="col">Bank Name</th><th scope="col">Account Number</th><th scope="col">Category</th><th scope="col">Next split</th></tr></thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} style={{ cursor: 'default' }}>
                  <td><span className="txn-name">{b.accountName}</span>{b.status === 'paused' && <span className="pill" style={{ marginLeft: 8 }}>Paused</span>}</td>
                  <td>{b.bankName}</td>
                  <td>{b.maskedAccount}</td>
                  <td><span className="txn-cat">{b.category}</span></td>
                  <td>{b.nextSplit ? fmtCalendarDate(b.nextSplit) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <div className="ad-foot"><span>Showing {rows.length} of {data.beneficiaries.length} beneficiaries</span></div>}
    </section>
  );
}

function VerificationTab({ userId }) {
  const { data, error, loading, reload } = useApi(`/admin/users/${userId}/verification`);
  const [copied, setCopied] = useState(false);
  if (error && !data) return <Retry error={error} reload={reload} />;
  if (!data) return <div className="skeleton" style={{ height: 300 }} aria-busy="true" aria-label="Loading verification" />;
  const { account, checklist, other } = data;
  const copy = async () => {
    try { await navigator.clipboard.writeText(account.accountNumber); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* clipboard blocked */ }
  };
  const pill = { Approved: 'pill-success', Pending: 'pill-warn', Rejected: 'pill-danger' };

  return (
    <div className="ad-verif">
      <section className="ad-box" aria-labelledby="acct-title">
        <h3 id="acct-title">Account Details</h3>
        {account ? (
          <dl className="ad-kv">
            <dt>Account Number:</dt>
            <dd className="ad-acct"><strong>{account.accountNumber}</strong><button type="button" className="icon-btn" onClick={copy} aria-label={copied ? 'Copied' : 'Copy account number'}><Icon name={copied ? 'check' : 'copy'} size={18} /></button></dd>
            <dt>Account Name:</dt><dd>{account.accountName}</dd>
            <dt>Bank Name:</dt><dd>{account.bankName}</dd>
          </dl>
        ) : <p className="ad-muted" style={{ fontSize: 13 }}>No salary account yet. It is created after identity verification.</p>}
        <h3 style={{ marginTop: 18 }}>Other Details</h3>
        <dl className="ad-kv">
          <dt>Salary Amount:</dt><dd>{other.salaryKobo ? naira(other.salaryKobo) : 'Not set'}</dd>
          <dt>Phone Number:</dt><dd>{other.phone || 'Not added'}</dd>
          <dt>Government ID / {other.idMethod ? other.idMethod.toUpperCase() : 'BVN / NIN'}:</dt><dd>{other.idMasked || 'Not submitted'}</dd>
        </dl>
      </section>

      <section className="ad-box" aria-labelledby="kyc-title">
        <h3 id="kyc-title">KYC Verification Checklist:</h3>
        {checklist.length === 0 && <p className="ad-muted" style={{ fontSize: 13 }}>This employee has not started identity verification.</p>}
        {checklist.map((c) => (
          <div className="ad-check" key={c.label}>
            <div><strong>{c.label}</strong><small>Submitted: {fmtDate(c.submittedAt)}</small></div>
            <div className="ad-right"><span className={`pill ${pill[c.status] || ''}`}>{c.status}</span><small style={{ display: 'block', marginTop: 4 }}>by: {c.by}</small></div>
          </div>
        ))}
      </section>
    </div>
  );
}

export default function AdminUserDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'transactions';
  const { data, error, loading, reload } = useApi(`/admin/users/${id}`);
  const [paying, setPaying] = useState(false);

  if (error && !data) {
    return (
      <div className="ad-wrap">
        <PageHeader title="Users" crumbs={[['Dashboard', '/admin'], ['Manage Users', '/admin/users']]} />
        <p className="form-error" role="alert">{error.status === 404 ? 'We could not find that employee.' : error.message} <Link to="/admin/users">Back to all employees</Link></p>
      </div>
    );
  }
  if (!data && loading) return <div className="ad-wrap"><div className="skeleton" style={{ height: 480 }} aria-busy="true" aria-label="Loading employee" /></div>;

  const { employee: e, stats, salary } = data;
  const verified = e.kycStatus === 'verified';

  return (
    <div className="ad-wrap">
      <PageHeader
        title="Users"
        crumbs={[['Dashboard', '/admin'], ['Manage Users', '/admin/users'], [e.name]]}
        actions={
          salary.canPay ? <button type="button" className="btn btn-primary" onClick={() => setPaying(true)}>Pay salary</button>
          : salary.paidThisMonth ? <span className="pill pill-success">Salary paid this month</span> : null
        }
      />

      <section className="ad-profile" aria-label="Employee">
        <Avatar className="ad-avatar" src={e.avatarVersion ? api.url(`/admin/users/${id}/avatar?v=${e.avatarVersion}`) : null} first={e.name.split(' ')[0]} last={e.name.split(' ').slice(1).join(' ')} />
        <div>
          <h2>{e.name} <span className={`pill ${verified ? 'pill-success' : ''}`}>{verified ? 'Verified' : 'Not verified'}</span></h2>
          <div className="ad-profile-meta"><span>{e.email}</span><span>Country: {e.country || '-'}</span><span>Joined: {fmtDate(e.joinedAt)}</span></div>
        </div>
      </section>

      <div className="ad-stats">
        <div className="ad-stat"><span className="ad-stat-label">Active Wallet</span><strong>{stats.wallets.count}</strong><small>Cumulative balance: {naira(stats.wallets.totalKobo)}</small></div>
        <div className="ad-stat"><span className="ad-stat-label">Saved Beneficiaries</span><strong>{stats.beneficiaries.count}</strong><small>Across {stats.beneficiaries.categories} categor{stats.beneficiaries.categories === 1 ? 'y' : 'ies'}</small></div>
        <div className="ad-stat"><span className="ad-stat-label">Active Split Rule</span><strong>{stats.activeRules}</strong><small>Rules that run on each salary</small></div>
        <div className="ad-stat"><span className="ad-stat-label">Expected Salary Date</span><strong>{stats.paydayDay ? `${ordinal(stats.paydayDay)} of month` : '-'}</strong><small>{salary.amountKobo ? `Salary: ${naira(salary.amountKobo)}` : 'No salary set'}</small></div>
      </div>

      <div className="seg ad-tabs" role="tablist" aria-label="Employee sections">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" id={`tab-${k}`} aria-selected={tab === k} aria-controls="tabpanel" className={tab === k ? 'on' : ''} onClick={() => setParams(k === 'transactions' ? {} : { tab: k }, { replace: true })}>{label}</button>
        ))}
      </div>

      <div className="ad-panel" id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'transactions' && <Feed userId={id} title="Financial Activity" mode="all" />}
        {tab === 'split' && <SplitTab userId={id} />}
        {tab === 'wallets' && <WalletsTab userId={id} />}
        {tab === 'beneficiary' && <BeneficiaryTab userId={id} />}
        {tab === 'profile' && <VerificationTab userId={id} />}
      </div>

      {paying && <PaySalaryConfirm employee={{ id, name: e.name, salaryKobo: salary.amountKobo }} onClose={() => setPaying(false)} onDone={reload} />}
    </div>
  );
}
