import { naira } from '../api/client.js';
import { fmtDate } from '../utils/format.js';
import Icon from './icons.jsx';
import './TransactionsTable.css';

const STATUS = { success: ['pill-success', 'Success'], pending: ['pill-warn', 'Pending'], failed: ['pill-danger', 'Failed'] };

export const StatusPill = ({ status }) => {
  const [cls, label] = STATUS[status] || ['', status];
  return <span className={`pill ${cls}`}>{label}</span>;
};

/** + for money coming into the salary account, − for money leaving it (proper minus sign). */
export const signedNaira = (kobo) => `${kobo < 0 ? '−' : '+'}${naira(Math.abs(kobo))}`;

// Salary and refunds are green, wallet moves blue, bank transfers red (as in the Figma).
const TONE = { pay_in: 'in', payout_reversal: 'in', wallet_move_back: 'wallet', wallet_allocation: 'wallet', beneficiary_payout: 'out' };
export const toneOf = (kind) => TONE[kind] || 'wallet';

/** Table of transactions. `onSelect(item)` opens the detail drawer. */
export default function TransactionsTable({ items, onSelect, caption = 'Transactions', showRef = false, readOnly = false }) {
  return (
    <div className="table-scroll">
      <table className="txn-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {showRef && <th scope="col" className="hide-sm">Reference</th>}
            <th scope="col">Destination / Rule</th>
            <th scope="col" className="hide-sm">Category</th>
            <th scope="col" className="hide-sm">Date</th>
            <th scope="col">Status</th>
            <th scope="col" className="num">Amount</th>
            {!readOnly && <th scope="col"><span className="sr-only">Details</span></th>}
          </tr>
        </thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id} onClick={readOnly ? undefined : () => onSelect?.(t)} style={readOnly ? { cursor: 'default' } : undefined}>
              {showRef && <td className="hide-sm"><span className="txn-ref">{t.reference}</span></td>}
              <td>
                <span className="txn-dest">
                  <span className={`txn-icon tone-${toneOf(t.kind)}`}><Icon name="transfer" size={15} /></span>
                  <span className="txn-name">{t.destination}</span>
                </span>
              </td>
              <td className="hide-sm"><span className="txn-cat">{t.category}</span></td>
              <td className="hide-sm txn-date">{fmtDate(t.createdAt)}</td>
              <td><StatusPill status={t.status} /></td>
              <td className={`num txn-amt tone-${toneOf(t.kind)}`}>{signedNaira(t.amountKobo)}</td>
              {!readOnly && (
                <td className="txn-go">
                  <button type="button" className="icon-btn" aria-label={`View details: ${t.destination}, ${fmtDate(t.createdAt)}`} onClick={(e) => { e.stopPropagation(); onSelect?.(t); }}>
                    <Icon name="chevronRight" />
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
