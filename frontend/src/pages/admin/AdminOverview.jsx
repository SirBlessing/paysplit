import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { naira } from '../../api/client.js';
import Icon from '../../components/icons.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { fmtDate, fmtLongDate, greeting } from '../../utils/format.js';
import { KycCell } from './adminBits.jsx';
import './Admin.css';

const matches = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase());

export default function AdminOverview() {
  const { user } = useAuth();
  const { data, error, loading, reload } = useApi('/admin/overview');
  const [uq, setUq] = useState('');
  const [pq, setPq] = useState('');

  const users = useMemo(() => (data?.recentUsers || []).filter((u) => matches(uq, u.name, u.email)), [data, uq]);
  const payments = useMemo(() => (data?.recentPayments || []).filter((p) => matches(pq, p.name, p.email, p.payId)), [data, pq]);

  if (!data && loading) return <div className="ad-wrap"><div className="skeleton" style={{ height: 520 }} aria-busy="true" aria-label="Loading overview" /></div>;
  if (!data && error) return <div className="ad-wrap"><p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p></div>;

  const t = data.totals;
  return (
    <div className="ad-wrap">
      <div className="ad-greet">
        <h1>{greeting()}, {user.firstName}!</h1>
        <p>{fmtLongDate()}</p>
      </div>

      <div className="ad-stats">
        <div className="ad-stat">
          <span className="ad-stat-label">Total Users</span>
          <strong>{t.users}</strong>
          <small>Enrolled Employees <Link to="/admin/users">Browse/view all</Link></small>
        </div>
        <Link to="/admin/users?filter=verified" className="ad-stat">
          <span className="ad-stat-label">Verified Users <Icon name="chevronRight" size={16} /></span>
          <strong>{t.verified}</strong>
          <small>{t.verificationRate}% verification rate</small>
        </Link>
        <Link to="/admin/users?filter=unverified" className="ad-stat">
          <span className="ad-stat-label">Pending Verification <Icon name="chevronRight" size={16} /></span>
          <strong>{t.pending}</strong>
          <small>Pending compliance ID review</small>
        </Link>
        <div className="ad-stat">
          <span className="ad-stat-label">Total Salary Paid</span>
          <strong>{naira(t.salaryPaidKobo)}</strong>
          <small>disbursed to {t.employeesPaid} employee{t.employeesPaid === 1 ? '' : 's'}</small>
        </div>
      </div>

      <div className="ad-panel">
        <div className="ad-cols">
          <section className="card" aria-labelledby="ru-title">
            <div className="card-head">
              <h2 id="ru-title">Recent Users</h2>
              <label className="search-box"><Icon name="search" size={16} /><span className="sr-only">Search recent users</span><input value={uq} onChange={(e) => setUq(e.target.value)} placeholder="Search" /></label>
            </div>
            {data.recentUsers.length === 0 && <div className="empty"><strong>No employees yet</strong><span>People who sign up will appear here.</span></div>}
            {data.recentUsers.length > 0 && users.length === 0 && <div className="empty"><strong>No matches</strong></div>}
            {users.length > 0 && (
              <div className="table-scroll">
                <table className="txn-table">
                  <caption className="sr-only">Recently joined employees</caption>
                  <thead><tr><th scope="col">Employee</th><th scope="col" className="hide-sm">Joined</th><th scope="col">Verification</th><th scope="col">Status</th><th scope="col"><span className="sr-only">View</span></th></tr></thead>
                  <tbody>
                    {users.map((u) => (
                      <tr key={u.id} style={{ cursor: 'default' }}>
                        <td><span className="ad-person"><strong>{u.name}</strong><small>{u.email}</small></span></td>
                        <td className="hide-sm">{fmtDate(u.joinedAt)}</td>
                        <td><KycCell status={u.kycStatus} /></td>
                        <td><span className={`pill ${u.status === 'Active' ? 'pill-success' : 'pill-warn'}`}>{u.status}</span></td>
                        <td className="txn-go"><Link to={`/admin/users/${u.id}`} className="icon-btn" aria-label={`View ${u.name}`}><Icon name="eye" size={16} /></Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="ad-foot"><span>Showing {data.recentUsers.length} of {t.users} employees</span><Link to="/admin/users">View Full List</Link></div>
          </section>

          <section className="card" aria-labelledby="rp-title">
            <div className="card-head">
              <h2 id="rp-title">Recent Salary payment</h2>
              <label className="search-box"><Icon name="search" size={16} /><span className="sr-only">Search salary payments</span><input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Search" /></label>
            </div>
            {data.recentPayments.length === 0 && <div className="empty"><strong>No salary payments yet</strong><span>Use “Pay salary” on the Manage Users page.</span></div>}
            {data.recentPayments.length > 0 && payments.length === 0 && <div className="empty"><strong>No matches</strong></div>}
            {payments.length > 0 && (
              <div className="table-scroll">
                <table className="txn-table">
                  <caption className="sr-only">Recent salary payments</caption>
                  <thead><tr><th scope="col">Employee</th><th scope="col" className="hide-sm">Pay ID</th><th scope="col">Status</th><th scope="col" className="num">Amount</th><th scope="col"><span className="sr-only">View</span></th></tr></thead>
                  <tbody>
                    {payments.map((p) => (
                      <tr key={p.id} style={{ cursor: 'default' }}>
                        <td><span className="ad-person"><strong>{p.name}</strong><small>{p.email}</small></span></td>
                        <td className="hide-sm"><span className="txn-ref">{p.payId}</span></td>
                        <td><span className={`pill ${p.status === 'Completed' ? 'pill-success' : 'pill-warn'}`}>{p.status}</span></td>
                        <td className="num ad-amt">+{naira(p.amountKobo)}</td>
                        <td className="txn-go"><Link to={`/admin/users/${p.userId}`} className="icon-btn" aria-label={`View ${p.name}`}><Icon name="eye" size={16} /></Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="ad-foot"><span>Showing {data.recentPayments.length} most recent payments</span></div>
          </section>
        </div>
      </div>
    </div>
  );
}
