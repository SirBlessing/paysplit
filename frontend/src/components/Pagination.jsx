import Icon from './icons.jsx';
import './Pagination.css';

/** "Showing 10 of 2,045 entries" + page buttons (1 2 3 … 10). */
export default function Pagination({ page, limit, total, shown, onPage, noun = 'entries' }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  const nums = [];
  const add = (n) => nums.push(n);
  if (pages <= 7) for (let i = 1; i <= pages; i++) add(i);
  else {
    add(1);
    if (page > 3) add('…');
    for (let i = Math.max(2, page - 1); i <= Math.min(pages - 1, page + 1); i++) add(i);
    if (page < pages - 2) add('…');
    add(pages);
  }
  return (
    <div className="pager">
      <span>Showing {shown} of {total.toLocaleString('en-NG')} {noun}</span>
      {pages > 1 && (
        <nav aria-label="Pagination" className="pager-nav">
          <button type="button" className="pager-btn" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
            <Icon name="chevronRight" size={16} style={{ transform: 'rotate(180deg)' }} />
          </button>
          {nums.map((n, i) =>
            n === '…' ? (
              <span key={`gap${i}`} className="pager-gap">…</span>
            ) : (
              <button key={n} type="button" className={`pager-btn${n === page ? ' on' : ''}`} onClick={() => onPage(n)} aria-current={n === page ? 'page' : undefined} aria-label={`Page ${n}`}>
                {n}
              </button>
            )
          )}
          <button type="button" className="pager-btn" onClick={() => onPage(page + 1)} disabled={page >= pages} aria-label="Next page">
            <Icon name="chevronRight" size={16} />
          </button>
        </nav>
      )}
    </div>
  );
}
