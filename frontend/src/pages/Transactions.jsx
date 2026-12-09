import { useState } from 'react';
import { api } from '../api/client.js';
import Icon from '../components/icons.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Pagination from '../components/Pagination.jsx';
import TransactionDrawer from '../components/TransactionDrawer.jsx';
import TransactionsTable from '../components/TransactionsTable.jsx';
import { useApi, useDebounced } from '../hooks/useApi.js';
import './Transactions.css';

const TABS = [
  ['all', 'All'],
  ['wallet', 'Wallet'],
  ['beneficiary', 'Beneficiary'],
];
const LIMIT = 10;

export default function Transactions() {
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState(null);

  const rangeBad = !!from && !!to && from > to;
  const filtering = filter !== 'all' || !!dq || !!from || !!to;

  // The same filters feed the table and the CSV statement, so the export always matches what is on screen.
  const filterQs = () => {
    const p = new URLSearchParams({ filter });
    if (dq) p.set('q', dq);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    return p.toString();
  };
  const path = rangeBad ? null : `/transactions?${filterQs()}&page=${page}&limit=${LIMIT}`;
  const { data, error, loading, reload } = useApi(path);
  const items = data?.items;

  const reset = (fn) => (v) => { fn(v); setPage(1); };
  const clearFilters = () => { setFilter('all'); setQ(''); setFrom(''); setTo(''); setPage(1); };

  return (
    <div className="page">
      <PageHeader
        title="Transactions"
        crumbs={[['Dashboard', '/dashboard'], ['Transactions']]}
        actions={
          <a className="btn btn-primary" href={api.url(`/transactions/export.csv?${filterQs()}`)} download>
            <Icon name="export" size={16} /> Export Statement CSV
          </a>
        }
      />

      <div className="panel">
        <section className="card" aria-labelledby="txn-hist-title">
          <div className="card-head">
            <h2 id="txn-hist-title">Transaction &amp; Splits History</h2>
            <div className="card-tools">
              <label className="search-box">
                <Icon name="search" size={16} />
                <span className="sr-only">Search transactions</span>
                <input value={q} onChange={(e) => reset(setQ)(e.target.value)} placeholder="Search" />
              </label>
              <div className="seg" role="group" aria-label="Filter transactions">
                {TABS.map(([key, label]) => (
                  <button key={key} type="button" className={filter === key ? 'on' : ''} aria-pressed={filter === key} onClick={() => reset(setFilter)(key)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="txn-range">
            <label>
              <span>From</span>
              <input type="date" className="input" value={from} max={to || undefined} onChange={(e) => reset(setFrom)(e.target.value)} />
            </label>
            <label>
              <span>To</span>
              <input type="date" className="input" value={to} min={from || undefined} onChange={(e) => reset(setTo)(e.target.value)} />
            </label>
            {filtering && <button type="button" className="link-btn" onClick={clearFilters}>Clear filters</button>}
          </div>
          {rangeBad && <p className="form-error" role="alert">The start date must be on or before the end date.</p>}

          {error && !items && (
            <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>
          )}
          {loading && !items && <div className="skeleton" style={{ height: 420 }} aria-busy="true" aria-label="Loading transactions" />}

          {items?.length === 0 && (
            <div className="empty big-empty">
              <strong>{filtering ? 'No matching transactions' : 'No transactions yet'}</strong>
              <span>{filtering ? 'Try a different search, filter or date range.' : 'Your salary, splits and transfers will be listed here once money moves.'}</span>
              {filtering && <button type="button" className="btn btn-outline" onClick={clearFilters}>Clear filters</button>}
            </div>
          )}
          {items?.length > 0 && <TransactionsTable items={items} showRef onSelect={(t) => setOpenId(t.id)} caption="Transaction and splits history" />}
          {data && <Pagination page={page} limit={LIMIT} total={data.total} shown={items.length} onPage={setPage} noun="activity entries" />}
        </section>
      </div>

      {openId && <TransactionDrawer id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
