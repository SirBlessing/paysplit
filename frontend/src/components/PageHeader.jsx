import { Link } from 'react-router-dom';
import './PageHeader.css';

/** Page title + breadcrumbs (left) and the page's main actions (right). */
export default function PageHeader({ title, crumbs = [], actions }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        <nav aria-label="Breadcrumb">
          <ol className="crumbs">
            {crumbs.map(([label, to], i) => (
              <li key={label} aria-current={i === crumbs.length - 1 ? 'page' : undefined}>
                {to ? <Link to={to}>{label}</Link> : <span>{label}</span>}
              </li>
            ))}
          </ol>
        </nav>
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}
