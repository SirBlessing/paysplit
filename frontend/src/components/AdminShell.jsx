import { Link, NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { initials } from '../utils/format.js';
import { LogoMark } from './Logo.jsx';
import './AppShell.css';

const TABS = [
  ['/admin', 'Overview', true],
  ['/admin/users', 'Manage Users', false],
  ['/admin/settings', 'Settings', false],
];

/** Admin layout: same top bar as the app, with the admin navigation. Pages render inside <Outlet />. */
export default function AdminShell() {
  const { user } = useAuth();
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="shell-header">
        <div className="shell-inner">
          <Link to="/admin" className="shell-logo" aria-label="PaySplit admin home">
            <LogoMark size={28} />
            <span>Paysplit</span>
          </Link>
          <nav className="shell-tabs" aria-label="Admin">
            {TABS.map(([to, label, end]) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `shell-tab${isActive ? ' active' : ''}`}>
                {label}
              </NavLink>
            ))}
          </nav>
          <div className="shell-actions">
            <Link to="/admin/settings" className="user-chip" aria-label={`Admin settings for ${user.firstName}`}>
              <span className="avatar" aria-hidden="true">{initials(user.firstName, user.lastName)}</span>
              <span className="user-chip-name">{user.firstName}</span>
            </Link>
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="shell-main">
        <Outlet />
      </main>
    </>
  );
}
