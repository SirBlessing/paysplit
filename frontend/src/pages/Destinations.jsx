import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import Icon, { categoryIcon } from '../components/icons.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Pagination from '../components/Pagination.jsx';
import RecipientModal, { EditRecipientModal } from '../components/RecipientModal.jsx';
import TransactionDrawer from '../components/TransactionDrawer.jsx';
import TransactionsTable from '../components/TransactionsTable.jsx';
import WalletModal from '../components/WalletModal.jsx';
import { toneOfWallet } from '../components/walletTones.js';
import { useApi, useDebounced } from '../hooks/useApi.js';
import { fmtDate } from '../utils/format.js';
import './Destinations.css';

function WalletCard({ w }) {
  const tone = toneOfWallet(w.color);
  return (
    <article className="wcard" style={{ background: tone.bg }}>
      <header>
        <span className="wcard-ico" style={{ background: tone.icon }}><Icon name={categoryIcon(w.category)} size={22} /></span>
        <div className="wcard-name"><strong>{w.name}</strong><small>{w.category}</small></div>
        <span className="wcard-bal">{naira(w.balanceKobo)}</span>
      </header>
      {w.targetKobo ? (
        <div className="wcard-goal">
          <div><span>Target: {naira(w.targetKobo)}</span><b>{w.progressPercent}%</b></div>
          <div className="bar" role="progressbar" aria-valuenow={w.progressPercent} aria-valuemin="0" aria-valuemax="100" aria-label={`${w.name} goal progress`}>
            <span style={{ width: `${w.progressPercent}%`, background: 'var(--ink)' }} />
          </div>
        </div>
      ) : (
        <p className="wcard-goal-none">No target set</p>
      )}
      <footer>
        <span>Created: {fmtDate(w.createdAt)}</span>
        <Link to={`/destinations/${w.id}`}>View wallet <Icon name="chevronRight" size={14} /></Link>
      </footer>
    </article>
  );
}

function WalletsTab({ onCreate }) {
  const { data, loading, error, reload } = useApi('/wallets');
  const [flow, setFlow] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const limit = 10;
  const act = useApi(`/transactions?filter=wallet${flow ? `&flow=${flow}` : ''}${dq ? `&q=${encodeURIComponent(dq)}` : ''}&page=${page}&limit=${limit}`);

  return (
    <>
      {error && !data && <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Retry</button></p>}
      {loading && !data && <div className="wgrid">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 190 }} />)}</div>}
      {data?.wallets.length === 0 && (
        <div className="empty big-empty">
          <strong>No wallets yet</strong>
          <span>Wallets are savings pockets for goals like rent, travel or emergencies.</span>
          <button type="button" className="btn btn-primary" onClick={onCreate}><Icon name="plus" size={16} /> Create your first wallet</button>
        </div>
      )}
      {data?.wallets.length > 0 && <div className="wgrid">{data.wallets.map((w) => <WalletCard key={w.id} w={w} />)}</div>}

      <section className="card" aria-labelledby="wa-title" style={{ marginTop: 18 }}>
        <div className="card-head">
          <h2 id="wa-title">All Wallet Activity</h2>
          <div className="card-tools">
            <label className="search-box">
              <Icon name="search" size={16} /><span className="sr-only">Search wallet activity</span>
              <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search" />
            </label>
            <div className="seg" role="group" aria-label="Filter wallet activity">
              {[['', 'All'], ['in', 'Money in'], ['out', 'Money out']].map(([k, label]) => (
                <button key={k} type="button" className={flow === k ? 'on' : ''} aria-pressed={flow === k} onClick={() => { setFlow(k); setPage(1); }}>{label}</button>
              ))}
            </div>
          </div>
        </div>
        {act.data?.items.length === 0 && <div className="empty"><strong>No wallet activity</strong><span>Money moved in or out of your wallets will show here.</span></div>}
        {act.data?.items.length > 0 && <TransactionsTable items={act.data.items} onSelect={(t) => setOpen(t.id)} caption="Wallet activity" />}
        {act.data && <Pagination page={page} limit={limit} total={act.data.total} shown={act.data.items.length} onPage={setPage} noun="activity entries" />}
      </section>
      {open && <TransactionDrawer id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function RecipientsTab({ onAdd, refreshKey }) {
  const { data, loading, error, reload } = useApi(`/beneficiaries?k=${refreshKey}`);
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);

  const rows = (data?.beneficiaries || []).filter((b) => !q || `${b.accountName} ${b.bankName} ${b.accountNumber} ${b.category}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <section className="card" aria-labelledby="ben-title">
      <div className="card-head">
        <h2 id="ben-title">All Beneficiary</h2>
        <label className="search-box">
          <Icon name="search" size={16} /><span className="sr-only">Search recipients</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
        </label>
      </div>
      {error && !data && <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Retry</button></p>}
      {loading && !data && <div className="skeleton" style={{ height: 200 }} />}
      {data && data.beneficiaries.length === 0 && (
        <div className="empty big-empty">
          <strong>No recipients yet</strong>
          <span>Add the people you send money to, like family, landlord or a school.</span>
          <button type="button" className="btn btn-primary" onClick={onAdd}><Icon name="plus" size={16} /> Add Recipient</button>
        </div>
      )}
      {rows.length > 0 && (
        <div className="table-scroll">
          <table className="txn-table">
            <caption className="sr-only">Saved recipients</caption>
            <thead>
              <tr>
                <th scope="col">Recipient Name</th>
                <th scope="col" className="hide-sm">Bank</th>
                <th scope="col" className="hide-sm">Account Number</th>
                <th scope="col">Category</th>
                <th scope="col" className="num">Total Sent</th>
                <th scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} onClick={() => navigate(`/destinations/recipients/${b.id}`)}>
                  <td><span className="txn-dest"><span className="txn-icon tone-out"><Icon name="people" size={14} /></span><span className="txn-name">{b.accountName}</span></span></td>
                  <td className="hide-sm">{b.bankName}</td>
                  <td className="hide-sm">{b.accountNumber}</td>
                  <td><span className="txn-cat">{b.category}</span></td>
                  <td className="num txn-amt">{naira(b.totalSentKobo)}</td>
                  <td className="txn-go">
                    <span className="row-actions">
                      <button type="button" className="icon-btn" aria-label={`Edit ${b.accountName}`} onClick={(e) => { e.stopPropagation(); setEditing(b); }}><Icon name="user" size={16} /></button>
                      <button type="button" className="icon-btn danger" aria-label={`Remove ${b.accountName}`} onClick={(e) => { e.stopPropagation(); setRemoving(b); }}><Icon name="close" size={16} /></button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <div className="card-foot"><span>Showing {rows.length} of {data.beneficiaries.length} beneficiaries</span></div>}
      {editing && <EditRecipientModal recipient={editing} onClose={() => setEditing(null)} onDone={reload} />}
      {removing && (
        <ConfirmModal
          danger
          title={`Remove ${removing.accountName}?`}
          message="They will no longer appear in your recipients. Past transfers stay in your history. Split rules that pay this person must be changed first."
          confirmLabel="Remove"
          onConfirm={async () => { await api.del(`/beneficiaries/${removing.id}`); reload(); }}
          onClose={() => setRemoving(null)}
        />
      )}
    </section>
  );
}

export default function Destinations() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'beneficiary' ? 'beneficiary' : 'wallets';
  const [creating, setCreating] = useState(params.get('create') === '1');
  const [adding, setAdding] = useState(false);
  const [key, setKey] = useState(0);
  const navigate = useNavigate();

  const setTab = (t) => setParams(t === 'beneficiary' ? { tab: 'beneficiary' } : {}, { replace: true });
  const closeCreate = () => {
    setCreating(false);
    if (params.get('create')) setParams(tab === 'beneficiary' ? { tab } : {}, { replace: true });
  };

  return (
    <div className="page">
      <PageHeader title="Destinations" crumbs={[['Dashboard', '/dashboard'], ['Destinations']]} />
      <div className="panel">
        <div className="dest-top">
          <div className="seg" role="tablist" aria-label="Destination type">
            <button type="button" role="tab" aria-selected={tab === 'wallets'} className={tab === 'wallets' ? 'on' : ''} onClick={() => setTab('wallets')}>Wallets</button>
            <button type="button" role="tab" aria-selected={tab === 'beneficiary'} className={tab === 'beneficiary' ? 'on' : ''} onClick={() => setTab('beneficiary')}>Beneficiary</button>
          </div>
          {tab === 'wallets' ? (
            <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} /> Create Wallet</button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={16} /> Add Recipient</button>
          )}
        </div>
        {tab === 'wallets' ? <WalletsTab key={key} onCreate={() => setCreating(true)} /> : <RecipientsTab onAdd={() => setAdding(true)} refreshKey={key} />}
      </div>

      {creating && <WalletModal onClose={closeCreate} onDone={(w) => { setKey((k) => k + 1); navigate(`/destinations/${w.id}`); }} />}
      {adding && <RecipientModal onClose={() => setAdding(false)} onDone={() => setKey((k) => k + 1)} />}
    </div>
  );
}
