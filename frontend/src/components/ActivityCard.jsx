import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useDebounced } from '../hooks/useApi.js';
import Icon from './icons.jsx';
import TransactionsTable from './TransactionsTable.jsx';

const TABS = [
  ['all', 'All Transactions'],
  ['wallet', 'Wallets'],
  ['beneficiary', 'Beneficiaries'],
];

/** "Recent Activity & Splits" card on the dashboard: 5 latest rows with search + filter tabs. */
export default function ActivityCard({ onSelect }) {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useApi(`/transactions?limit=5&filter=${filter}${dq ? `&q=${encodeURIComponent(dq)}` : ''}`);

  const items = data?.items;
  return (
    <section className="card" aria-labelledby="activity-title">
      <div className="card-head">
        <h2 id="activity-title">Recent Activity &amp; Splits</h2>
        <div className="card-tools">
          <label className="search-box">
            <Icon name="search" size={16} />
            <span className="sr-only">Search activity</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
          </label>
          <div className="seg" role="group" aria-label="Filter activity">
            {TABS.map(([key, label]) => (
              <button key={key} type="button" className={filter === key ? 'on' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && !items && (
        <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Retry</button></p>
      )}
      {loading && !items && <div className="skeleton" style={{ height: 220 }} aria-label="Loading activity" />}

      {items?.length === 0 && (
        <div className="empty">
          <strong>{dq || filter !== 'all' ? 'No matching activity' : 'No activity yet'}</strong>
          <span>{dq || filter !== 'all' ? 'Try a different search or filter.' : 'Activities will be displayed here.'}</span>
        </div>
      )}
      {items?.length > 0 && <TransactionsTable items={items} onSelect={onSelect} caption="Recent activity" />}

      <div className="card-foot">
        <span>Showing {items?.length ?? 0} of {data?.total ?? 0} activity entries</span>
        <Link to="/transactions" className="more-link">View Full Ledger <Icon name="chevronRight" size={14} /></Link>
      </div>
    </section>
  );
}
