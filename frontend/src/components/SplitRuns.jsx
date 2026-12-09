import { useEffect, useState } from 'react';
import { api, naira } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { fmtDateTime } from '../utils/format.js';
import Icon from './icons.jsx';
import Pagination from './Pagination.jsx';
import './SplitRuns.css';

const RUN = {
  completed: ['pill-success', 'Completed'],
  partial: ['pill-warn', 'Partly done'],
  failed: ['pill-danger', 'Failed'],
  running: ['pill-warn', 'In progress'],
  skipped: ['', 'Skipped'],
};
const ITEM = { success: ['pill-success', 'Success'], pending: ['pill-warn', 'Sending'], failed: ['pill-danger', 'Failed'], skipped: ['', 'Skipped'] };
const TRIGGER = { pay_in: 'Salary received', auto: 'Pay day', manual: 'Run manually' };

function Pill({ map, k }) {
  const [cls, label] = map[k] || ['', k];
  return <span className={`pill ${cls}`}>{label}</span>;
}

function RunDetail({ id, onChanged }) {
  const { data, loading, error, reload } = useApi(`/splits/${id}`);
  const [retrying, setRetrying] = useState(null);
  const [retryError, setRetryError] = useState(null);

  const retry = async (itemId) => {
    setRetrying(itemId);
    setRetryError(null);
    try {
      await api.post(`/splits/items/${itemId}/retry`);
      reload();
      onChanged();
    } catch (err) {
      setRetryError({ id: itemId, message: err.message, kyc: err.code === 'KYC_REQUIRED' });
    } finally {
      setRetrying(null);
    }
  };

  if (loading && !data) return <div className="skeleton" style={{ height: 90, margin: '8px 0 4px' }} />;
  if (error && !data) return <p className="form-error" role="alert">{error.message}</p>;

  return (
    <div className="run-detail">
      <table className="run-items">
        <caption className="sr-only">What each rule did in this split</caption>
        <thead><tr><th scope="col">Rule</th><th scope="col">Destination</th><th scope="col" className="num">Amount</th><th scope="col">Result</th></tr></thead>
        <tbody>
          {data.items.map((i) => (
            <tr key={i.id}>
              <td>{i.ruleName}</td>
              <td>{i.destination}</td>
              <td className="num">{naira(i.amountKobo)}</td>
              <td>
                <Pill map={ITEM} k={i.status} />
                {i.failureReason && <small className="fail-note">{i.failureReason}</small>}
                {i.canRetry && (
                  <button type="button" className="btn btn-outline btn-sm retry-btn" onClick={() => retry(i.id)} disabled={retrying === i.id}>
                    {retrying === i.id ? <span className="spinner" aria-label="Retrying" /> : 'Retry'}
                  </button>
                )}
                {retryError?.id === i.id && <small className="fail-note" role="alert">{retryError.message}</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** History of every split: when, why it ran, how much, and what each rule did (with Retry for failures). */
export default function SplitRuns({ refreshKey = 0, onChanged }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const limit = 5;
  const { data, loading, error, reload } = useApi(`/splits?page=${page}&limit=${limit}&k=${refreshKey}`);

  // While a split is still sending money, check again every few seconds.
  const running = data?.runs.some((r) => r.status === 'running');
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [running, reload]);

  return (
    <section className="card" aria-labelledby="runs-title">
      <div className="card-head">
        <h2 id="runs-title">Split History</h2>
        {data?.paydayDay && <span className="runs-next">Pay day: {data.paydayDay}th of each month</span>}
      </div>
      {error && !data && <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Retry</button></p>}
      {loading && !data && <div className="skeleton" style={{ height: 120 }} />}
      {data?.runs.length === 0 && <div className="empty"><strong>No splits yet</strong><span>When your salary arrives, or when you run a split, it will be listed here.</span></div>}
      {data?.runs.length > 0 && (
        <ul className="runs">
          {data.runs.map((r) => (
            <li key={r.id} className={open === r.id ? 'open' : ''}>
              <button type="button" className="run-head" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <span className="run-main">
                  <strong>{TRIGGER[r.trigger] || 'Split'}</strong>
                  <small>{fmtDateTime(r.startedAt)}</small>
                </span>
                <span className="run-amt"><strong>{naira(r.baseKobo)}</strong><small>{naira(r.allocatedKobo)} split · {naira(r.remainderKobo)} kept</small></span>
                <span className="run-status"><Pill map={RUN} k={r.status} />{r.problemCount > 0 && <small className="fail-note">{r.problemCount} need attention</small>}</span>
                <Icon name="chevronDown" size={16} style={{ transform: open === r.id ? 'rotate(180deg)' : 'none' }} />
              </button>
              {open === r.id && <RunDetail id={r.id} onChanged={() => { reload(); onChanged?.(); }} />}
            </li>
          ))}
        </ul>
      )}
      {data && <Pagination page={page} limit={limit} total={data.total} shown={data.runs.length} onPage={setPage} noun="splits" />}
    </section>
  );
}
