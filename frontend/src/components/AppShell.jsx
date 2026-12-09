import { useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { LogoMark } from './Logo.jsx';
import AccountMenu from './AccountMenu.jsx';
import NotificationBell from './NotificationBell.jsx';
import Popover from './Popover.jsx';
import Icon from './icons.jsx';
import { ShellContext } from '../context/ShellContext.jsx';
import './AppShell.css';

const TABS = [
  ['/dashboard', 'Dashboard'],
  ['/transactions', 'Transactions'],
  ['/destinations', 'Destinations'],
  ['/rules', 'Split Rules'],
];

function SearchPopover() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <Popover
      label="Search transactions"
      width={320}
      trigger={(p) => (
        <button type="button" className="chip-btn" aria-label="Search" {...p}>
          <Icon name="search" />
        </button>
      )}
    >
      {(close) => (
        <form
          className="search-pop"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            close();
            navigate(`/transactions${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`);
            setQ('');
          }}
        >
          <label htmlFor="global-search" className="sr-only">Search transactions</label>
          <input id="global-search" className="input" placeholder="Search transactions…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <button type="submit" className="btn btn-primary btn-sm">Search</button>
        </form>
      )}
    </Popover>
  );
}

/** Signed-in layout: top bar + page. Pages render inside <Outlet />. */
export default function AppShell() {
  const [accountOpen, setAccountOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const ctx = useMemo(
    () => ({ openAccount: () => setAccountOpen(true), refreshUnread: () => setRefreshKey((k) => k + 1) }),
    []
  );

  return (
    <ShellContext.Provider value={ctx}>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="shell-header">
        <div className="shell-inner">
          <Link to="/dashboard" className="shell-logo" aria-label="PaySplit dashboard">
            <LogoMark size={28} />
            <span>Paysplit</span>
          </Link>
          <nav className="shell-tabs" aria-label="Main">
            {TABS.map(([to, label]) => (
              <NavLink key={to} to={to} className={({ isActive }) => `shell-tab${isActive ? ' active' : ''}`}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="shell-actions">
            <SearchPopover />
            <NotificationBell refreshKey={refreshKey} />
            <AccountMenu open={accountOpen} onOpenChange={setAccountOpen} />
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="shell-main">
        <Outlet />
      </main>
    </ShellContext.Provider>
  );
}
