import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { naira } from '../../api/client.js';
import Icon from '../../components/icons.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import Pagination from '../../components/Pagination.jsx';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { fmtDateTime } from '../../utils/format.js';
import { KycCell, PaySalaryConfirm, ordinal } from './adminBits.jsx';
import './Admin.css';

const FILTERS = [['all', 'All'], ['verified', 'Verified'], ['unverified', 'Unverified']];
const LIMIT = 10;

export default function AdminUsers() {
  const [params] = useSearchParams();
  const first = params.get('filter');
  const [filter, setFilter] = useState(FILTERS.some(([k]) => k === first) ? first : 'all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const [paying, setPaying] = useState(null);
  const [notice, setNotice] = useState('');

  const overview = useApi('/admin/overview');
  const qs = new URLSearchParams({ filter, page, limit: LIMIT });
  if (dq) qs.set('q', dq);
  const { data, error, loading, reload } = useApi(`/admin/users?${qs}`);
  const t = overview.data?.totals;

  const reset = (fn) => (v) => { fn(v); setPage(1); };
  const reasonNot = (u) => (!u.salaryKobo ? 'No monthly salary set' : 'No salary account yet');

  return (
    <div className="ad-wrap">
      <PageHeader title="Users" crumbs={[['Dashboard', '/admin'], ['Manage Users']]} />

      <div className="ad-stats three">
        <div className="ad-stat"><span className="ad-stat-label">Total Users</span><strong>{t ? t.users : '–'}</strong><small>Enrolled Employees</small></div>
        <div className="ad-stat"><span className="ad-stat-label">Verified Users</span><strong>{t ? t.verified : '–'}</strong><small>{t ? `${t.verificationRate}% verification rate` : ''}</small></div>
        <div className="ad-stat"><span className="ad-stat-label">Pending Verification</span><strong>{t ? t.pending : '–'}</strong><small>Pending compliance ID review</small></div>
      </div>

      {notice && <p className="form-notice ad-notice" role="status">{notice} <button type="button" className="link-btn" onClick={() => setNotice('')}>Dismiss</button></p>}

      <div className="ad-panel">
        <section className="card" aria-labelledby="ae-title">
          <div className="card-head">
            <h2 id="ae-title">All Employee</h2>
            <div className="card-tools">
              <label className="search-box"><Icon name="search" size={16} /><span className="sr-only">Search employees</span><input value={q} onChange={(e) => reset(setQ)(e.target.value)} placeholder="Search" /></label>
              <div className="seg" role="group" aria-label="Filter employees">
                {FILTERS.map(([k, label]) => <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => reset(setFilter)(k)}>{label}</button>)}
              </div>
            </div>
          </div>

          {error && !data && <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>}
          {loading && !data && <div className="skeleton" style={{ height: 420 }} aria-busy="true" aria-label="Loading employees" />}
          {data?.items.length === 0 && (
            <div className="empty">
              <strong>{dq || filter !== 'all' ? 'No matching employees' : 'No employees yet'}</strong>
              <span>{dq || filter !== 'all' ? 'Try a different search or filter.' : 'People who sign up will appear here.'}</span>
            </div>
          )}
          {data?.items.length > 0 && (
            <div className="table-scroll">
              <table className="txn-table">
                <caption className="sr-only">All employees</caption>
                <thead>
                  <tr>
                    <th scope="col">Employee</th><th scope="col" className="hide-sm">Country</th><th scope="col" className="hide-sm">Date Joined</th>
                    <th scope="col">KYC Verification</th><th scope="col" className="hide-sm">Salary Account</th><th scope="col" className="num hide-sm">Total Amount paid</th>
                    <th scope="col" className="hide-sm">Pay date</th><th scope="col" className="num">Salary Amount</th><th scope="col"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((u) => (
                    <tr key={u.id} style={{ cursor: 'default' }}>
                      <td><span className="ad-person"><strong>{u.name}</strong><small>{u.email}</small></span></td>
                      <td className="hide-sm">{u.country || '-'}</td>
                      <td className="hide-sm txn-date">{fmtDateTime(u.joinedAt)}</td>
                      <td><KycCell status={u.kycStatus} method={u.kycMethod} /></td>
                      <td className="hide-sm">{u.salaryAccount ? <>{u.salaryAccount.bankName}<span className="ad-sub">{u.salaryAccount.masked} NGN</span></> : <span className="ad-muted">None yet</span>}</td>
                      <td className="num hide-sm">{naira(u.totalPaidKobo)}</td>
                      <td className="hide-sm">{u.paydayDay ? ordinal(u.paydayDay) : '-'}</td>
                      <td className="num">{u.salaryKobo ? naira(u.salaryKobo) : '-'}</td>
                      <td className="txn-go">
                        <span className="ad-actions">
                          {u.canPay ? (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPaying({ id: u.id, name: u.name, salaryKobo: u.salaryKobo })}>Pay salary</button>
                          ) : u.paidThisMonth ? (
                            <span className="ad-paid">Paid</span>
                          ) : (
                            <span className="ad-muted" title={reasonNot(u)}>Not ready</span>
                          )}
                          <Link to={`/admin/users/${u.id}`} className="icon-btn" aria-label={`View ${u.name}`}><Icon name="eye" size={16} /></Link>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && <Pagination page={page} limit={LIMIT} total={data.total} shown={data.items.length} onPage={setPage} noun="employees" />}
        </section>
      </div>

      {paying && (
        <PaySalaryConfirm
          employee={paying}
          onClose={() => setPaying(null)}
          onDone={() => { setNotice(`Salary paid to ${paying.name}. Their split has been processed.`); reload(); overview.reload(); }}
        />
      )}
    </div>
  );
}
