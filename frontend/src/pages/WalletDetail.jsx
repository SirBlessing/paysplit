import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import Icon from '../components/icons.jsx';
import MoveModal from '../components/MoveModal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Pagination from '../components/Pagination.jsx';
import TransactionDrawer from '../components/TransactionDrawer.jsx';
import TransactionsTable from '../components/TransactionsTable.jsx';
import WalletModal from '../components/WalletModal.jsx';
import { useApi, useDebounced } from '../hooks/useApi.js';
import { fmtDate } from '../utils/format.js';
import { ruleValueText } from '../utils/rules.js';
import './Destinations.css';
import './Detail.css';

export default function WalletDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi(`/wallets/${id}`);
  const acct = useApi('/account');
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  const limit = 10;
  const hist = useApi(`/wallets/${id}/transactions?filter=${filter}${dq ? `&q=${encodeURIComponent(dq)}` : ''}&page=${page}&limit=${limit}`);
  const [modal, setModal] = useState(null); // 'edit' | 'move' | 'delete'
  const [openTxn, setOpenTxn] = useState(null);

  if (error && !data) {
    return (
      <div className="page">
        <PageHeader title="Destinations" crumbs={[['Dashboard', '/dashboard'], ['Destinations', '/destinations']]} />
        <p className="form-error" role="alert">{error.status === 404 ? 'We could not find that wallet.' : error.message} <Link to="/destinations">Back to destinations</Link></p>
      </div>
    );
  }
  if (!data && loading) return <div className="page"><div className="skeleton" style={{ height: 420 }} /></div>;

  const w = data.wallet;
  const refresh = () => { reload(); hist.reload(); acct.reload(); };
  // From the wallet's point of view: money in is green, money out is red.
  const rows = (hist.data?.items || []).map((i) => ({
    id: i.id,
    kind: i.amountKobo > 0 ? 'pay_in' : 'beneficiary_payout',
    destination: i.amountKobo > 0 ? (i.description?.startsWith('Split') ? 'Split from Salary' : 'Moved from Salary account') : 'Moved back to Salary account',
    category: w.category,
    createdAt: i.createdAt,
    status: i.status,
    amountKobo: i.amountKobo,
  }));

  return (
    <div className="page">
      <PageHeader title="Destinations" crumbs={[['Dashboard', '/dashboard'], ['Destinations', '/destinations'], [w.name]]} />
      <div className="panel">
        <div className="detail-top">
          <div className="detail-title">
            <Link to="/destinations" className="icon-btn" aria-label="Back to destinations"><Icon name="chevronRight" size={20} style={{ transform: 'rotate(180deg)' }} /></Link>
            <h2>{w.name}</h2>
            <span className="pill">{w.category}</span>
          </div>
          <div className="page-actions">
            <button type="button" className="btn btn-outline" onClick={() => setModal('edit')}>Edit Wallet</button>
            <button type="button" className="btn btn-outline" onClick={() => setModal('delete')}>Delete</button>
            <button type="button" className="btn btn-primary" onClick={() => setModal('move')}><Icon name="transfer" size={16} /> Move</button>
          </div>
        </div>

        <div className="detail-stats">
          <div className="dstat"><span>Available Balance</span><strong>{naira(w.balanceKobo)}</strong><small>Available in wallet</small></div>
          <div className="dstat"><span>Total Allocated</span><strong>{naira(data.totalAllocatedKobo)}</strong><small>Cumulative salary split</small></div>
          <div className="dstat"><span>Total Moved back</span><strong>{naira(data.totalMovedBackKobo)}</strong><small>Transferred to main salary</small></div>
          <div className="dstat">
            <span>Goal Progress Target</span>
            {w.targetKobo ? (
              <>
                <div className="dstat-goal"><small>Target: {naira(w.targetKobo)}</small><b>{w.progressPercent}%</b></div>
                <div className="bar" role="progressbar" aria-valuenow={w.progressPercent} aria-valuemin="0" aria-valuemax="100" aria-label="Goal progress"><span style={{ width: `${w.progressPercent}%`, background: 'var(--ink)' }} /></div>
              </>
            ) : <small style={{ marginTop: 8 }}>No target set. Edit the wallet to add one.</small>}
          </div>
        </div>

        <h3 className="detail-h">Linked Rule</h3>
        {data.linkedRules.length === 0 ? (
          <div className="rule-row">
            <div><small>No rule sends money here yet</small><strong>Create a rule to fill this wallet automatically</strong></div>
            <button type="button" className="btn btn-outline" onClick={() => navigate(`/rules?new=wallet:${w.id}`)}>Create a rule</button>
          </div>
        ) : (
          data.linkedRules.map((r) => (
            <div className="rule-row" key={r.id}>
              <div><small>Allocation Method/Value{r.status === 'paused' ? ' (paused)' : ''}</small><strong>{ruleValueText(r)}</strong></div>
              <div className="rule-row-right">
                <span>Last Modified: {fmtDate(r.updatedAt)}</span>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate(`/rules?edit=${r.id}`)}>Reconfigure Rule</button>
              </div>
            </div>
          ))
        )}

        <section className="card" style={{ marginTop: 18 }} aria-labelledby="wh-title">
          <div className="card-head">
            <h2 id="wh-title">Wallet Transaction History</h2>
            <div className="card-tools">
              <label className="search-box">
                <Icon name="search" size={16} /><span className="sr-only">Search history</span>
                <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search" />
              </label>
              <div className="seg" role="group" aria-label="Filter history">
                {[['all', 'All'], ['allocated', 'Allocated'], ['moved', 'Moved']].map(([k, label]) => (
                  <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => { setFilter(k); setPage(1); }}>{label}</button>
                ))}
              </div>
            </div>
          </div>
          {hist.data && rows.length === 0 && <div className="empty"><strong>No transactions yet</strong><span>Money you add to or move out of this wallet will show here.</span></div>}
          {rows.length > 0 && <TransactionsTable items={rows} onSelect={(t) => setOpenTxn(t.id)} caption={`${w.name} history`} />}
          {hist.data && <Pagination page={page} limit={limit} total={hist.data.total} shown={rows.length} onPage={setPage} noun="activity entries" />}
        </section>
      </div>

      {modal === 'edit' && <WalletModal wallet={w} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'move' && <MoveModal wallet={w} salaryBalanceKobo={acct.data?.balanceKobo ?? 0} onClose={() => setModal(null)} onDone={refresh} />}
      {modal === 'delete' && (
        <ConfirmModal
          danger
          title={`Delete ${w.name}?`}
          message="A wallet can only be deleted when it is empty and no split rule uses it."
          confirmLabel="Delete wallet"
          onConfirm={async () => { await api.del(`/wallets/${w.id}`); navigate('/destinations', { replace: true }); }}
          onClose={() => setModal(null)}
        />
      )}
      {openTxn && <TransactionDrawer id={openTxn} onClose={() => setOpenTxn(null)} />}
    </div>
  );
}
