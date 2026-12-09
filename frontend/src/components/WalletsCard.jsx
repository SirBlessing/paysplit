import { Link, useNavigate } from 'react-router-dom';
import { naira } from '../api/client.js';
import Icon, { categoryIcon } from './icons.jsx';
import { toneOfWallet } from './walletTones.js';

/** Right-hand "Wallets" list on the dashboard (top 3). */
export default function WalletsCard({ wallets }) {
  const navigate = useNavigate();
  return (
    <section className="card" aria-labelledby="wallets-title">
      <div className="card-head">
        <h2 id="wallets-title"><Link to="/destinations" className="plain-link">Wallets <Icon name="chevronRight" size={16} /></Link></h2>
      </div>
      {wallets.length === 0 ? (
        <div className="empty">
          <strong>No wallet to display yet</strong>
          <span>You have no wallet to display yet. Create a wallet to start saving.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/destinations?create=1')}>Create Wallet</button>
        </div>
      ) : (
        <ul className="wallet-list">
          {wallets.map((w) => {
            const tone = toneOfWallet(w.color);
            return (
              <li key={w.id}>
                <Link to={`/destinations/${w.id}`} className="wallet-row" style={{ background: tone.bg }}>
                  <span className="wallet-ico" style={{ background: tone.icon }}><Icon name={categoryIcon(w.category)} size={20} /></span>
                  <span className="wallet-meta">
                    <strong>{w.name}</strong>
                    <small>{w.category}</small>
                  </span>
                  <span className="wallet-bal">{naira(w.balanceKobo)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
