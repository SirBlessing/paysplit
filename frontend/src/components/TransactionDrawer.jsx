import { api, naira } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { fmtDateTime } from '../utils/format.js';
import Icon from './icons.jsx';
import Modal from './Modal.jsx';
import { StatusPill } from './TransactionsTable.jsx';
import './TransactionDrawer.css';

const TYPE = { salary: 'Salary', wallet: 'Wallet', beneficiary: 'Beneficiary' };

/** Right-hand sheet with the full detail of one transaction + a PDF receipt. */
export default function TransactionDrawer({ id, onClose }) {
  const { data, error, loading, reload } = useApi(`/transactions/${id}`);
  const t = data?.transaction;

  return (
    <Modal variant="drawer" titleId="txn-title" onClose={onClose} closeLabel="Close details">
      <div className="drawer">
        <h2 id="txn-title" className="drawer-title">Transaction Details</h2>

        {loading && !t && <p className="drawer-muted">Loading…</p>}
        {error && !t && (
          <p className="form-error" role="alert">
            {error.message} <button type="button" className="link-btn" onClick={reload}>Retry</button>
          </p>
        )}

        {t && (
          <>
            <div className="drawer-amount">
              <small>{t.amountKobo < 0 ? 'Total Disbursed Amount' : 'Total Received Amount'}</small>
              <strong>{naira(Math.abs(t.amountKobo))}</strong>
              <StatusPill status={t.status} />
              {t.failureReason && <p className="drawer-fail">{t.failureReason}</p>}
            </div>

            <dl className="drawer-list">
              <div><dt>Recipient / Destination</dt><dd>{t.destination}</dd></div>
              <div><dt>Destination Type</dt><dd>{TYPE[t.destType] || t.destType}</dd></div>
              <div><dt>Category</dt><dd>{t.category}</dd></div>
              {t.ruleName && <div><dt>Split Rule</dt><dd>{t.ruleName}</dd></div>}
              <div><dt>Timestamp</dt><dd>{fmtDateTime(t.createdAt)}</dd></div>
              <div><dt>Settlement Reference</dt><dd className="mono">Ref: {t.reference}</dd></div>
              {t.settlementReference?.startsWith('ps_') && <div><dt>Provider Reference</dt><dd className="mono wrap">{t.settlementReference}</dd></div>}
            </dl>

            <a className="btn btn-outline drawer-export" href={api.url(`/transactions/${t.id}/receipt.pdf`)} download>
              <Icon name="export" size={16} /> Export receipt (PDF)
            </a>
          </>
        )}
      </div>
    </Modal>
  );
}
