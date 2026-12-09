import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import ConfirmModal from '../components/ConfirmModal.jsx';
import Icon from '../components/icons.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Pagination from '../components/Pagination.jsx';
import { EditRecipientModal } from '../components/RecipientModal.jsx';
import { StatusPill } from '../components/TransactionsTable.jsx';
import { useApi } from '../hooks/useApi.js';
import { fmtDate } from '../utils/format.js';
import { ruleValueText } from '../utils/rules.js';
import './Destinations.css';
import './Detail.css';

export default function RecipientDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi(`/beneficiaries/${id}`);
  const [page, setPage] = useState(1);
  const limit = 10;
  const hist = useApi(`/beneficiaries/${id}/transfers?page=${page}&limit=${limit}`);
  const [modal, setModal] = useState(null);
  const [copied, setCopied] = useState(false);

  if (error && !data) {
    return (
      <div className="page">
        <PageHeader title="Destinations" crumbs={[['Dashboard', '/dashboard'], ['Destinations', '/destinations?tab=beneficiary']]} />
        <p className="form-error" role="alert">{error.status === 404 ? 'We could not find that recipient.' : error.message} <Link to="/destinations?tab=beneficiary">Back to recipients</Link></p>
      </div>
    );
  }
  if (!data && loading) return <div className="page"><div className="skeleton" style={{ height: 420 }} /></div>;

  const b = data.beneficiary;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(b.accountNumber);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked */ }
  };

  return (
    <div className="page">
      <PageHeader title="Destinations" crumbs={[['Dashboard', '/dashboard'], ['Destinations', '/destinations?tab=beneficiary'], [b.accountName]]} />
      <div className="panel">
        <div className="detail-top">
          <div className="detail-title">
            <Link to="/destinations?tab=beneficiary" className="icon-btn" aria-label="Back to recipients"><Icon name="chevronRight" size={20} style={{ transform: 'rotate(180deg)' }} /></Link>
            <h2>{b.accountName}</h2>
            <span className="pill">{b.category}</span>
          </div>
          <div className="page-actions">
            <button type="button" className="btn btn-outline" onClick={() => setModal('edit')}>Edit</button>
            <button type="button" className="btn btn-outline" onClick={() => setModal('remove')}>Remove</button>
          </div>
        </div>

        <div className="recipient-grid">
          <div className="col">
            <div className="dstat"><span>Total Allocated</span><strong>{naira(b.totalSentKobo)}</strong><small>Cumulative salary split</small></div>

            <div className="dstat">
              <span>Linked Rule</span>
              {data.linkedRules.length === 0 ? (
                <>
                  <small style={{ marginTop: 6 }}>No rule pays this recipient yet.</small>
                  <button type="button" className="btn btn-outline btn-sm" style={{ marginTop: 10 }} onClick={() => navigate(`/rules?new=beneficiary:${b.id}`)}>Create a rule</button>
                </>
              ) : (
                data.linkedRules.map((r) => (
                  <div key={r.id} style={{ marginTop: 10 }}>
                    <small>Allocation Method &amp; Value{r.status === 'paused' ? ' (paused)' : ''}</small>
                    <strong style={{ display: 'block', fontSize: 22 }}>{ruleValueText(r)}</strong>
                    <button type="button" className="btn btn-outline btn-sm" style={{ margin: '8px 0 6px', width: '100%' }} onClick={() => navigate(`/rules?edit=${r.id}`)}>Reconfigure Rule</button>
                    <small>Last Modified: {fmtDate(r.updatedAt)}</small>
                  </div>
                ))
              )}
            </div>

            <div className="dstat">
              <div className="acct-line"><span>Account Number:</span>
                <button type="button" className="icon-btn" onClick={copy} aria-label={copied ? 'Copied' : 'Copy account number'}><Icon name={copied ? 'check' : 'copy'} size={18} /></button>
              </div>
              <strong style={{ fontSize: 26, letterSpacing: '0.01em' }}>{b.accountNumber}</strong>
              <dl className="kv">
                <div><dt>Account Name:</dt><dd>{b.accountName}</dd></div>
                <div><dt>Bank Name:</dt><dd>{b.bankName}</dd></div>
                <div><dt>Category:</dt><dd>{b.category}</dd></div>
                <div><dt>Narration:</dt><dd>{b.narration || '-'}</dd></div>
              </dl>
            </div>
          </div>

          <section className="card" aria-labelledby="th-title">
            <div className="card-head"><h2 id="th-title">Transfer History</h2></div>
            {hist.data && hist.data.items.length === 0 && <div className="empty"><strong>No transfers yet</strong><span>Transfers to {b.accountName} will show here.</span></div>}
            {hist.data?.items.length > 0 && (
              <div className="table-scroll">
                <table className="txn-table">
                  <caption className="sr-only">Transfers to {b.accountName}</caption>
                  <thead><tr><th scope="col">Reference</th><th scope="col" className="hide-sm">Date</th><th scope="col">Status</th><th scope="col" className="num">Amount</th></tr></thead>
                  <tbody>
                    {hist.data.items.map((t) => (
                      <tr key={t.id} style={{ cursor: 'default' }}>
                        <td><span className="mono-ref">{t.reference}</span></td>
                        <td className="hide-sm">{fmtDate(t.createdAt)}</td>
                        <td><StatusPill status={t.status === 'success' ? 'success' : t.status === 'failed' || t.status === 'reversed' ? 'failed' : 'pending'} />{t.failureReason && <small className="fail-note">{t.failureReason}</small>}</td>
                        <td className="num txn-amt tone-out">−{naira(Math.abs(t.amountKobo))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hist.data && <Pagination page={page} limit={limit} total={hist.data.total} shown={hist.data.items.length} onPage={setPage} noun="transfers" />}
          </section>
        </div>
      </div>

      {modal === 'edit' && <EditRecipientModal recipient={b} onClose={() => setModal(null)} onDone={reload} />}
      {modal === 'remove' && (
        <ConfirmModal
          danger
          title={`Remove ${b.accountName}?`}
          message="They will no longer appear in your recipients. Past transfers stay in your history. Split rules that pay this person must be changed first."
          confirmLabel="Remove"
          onConfirm={async () => { await api.del(`/beneficiaries/${b.id}`); navigate('/destinations?tab=beneficiary', { replace: true }); }}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
