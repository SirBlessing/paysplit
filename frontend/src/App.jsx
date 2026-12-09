import { useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import AdminShell from './components/AdminShell.jsx';
import AppShell from './components/AppShell.jsx';
import AuthModals from './components/AuthModals.jsx';
import { useAuth } from './context/AuthContext.jsx';
import AdminLogin from './pages/admin/AdminLogin.jsx';
import AdminOverview from './pages/admin/AdminOverview.jsx';
import AdminSettings from './pages/admin/AdminSettings.jsx';
import AdminUserDetail from './pages/admin/AdminUserDetail.jsx';
import AdminUsers from './pages/admin/AdminUsers.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Destinations from './pages/Destinations.jsx';
import RecipientDetail from './pages/RecipientDetail.jsx';
import Rules from './pages/Rules.jsx';
import WalletDetail from './pages/WalletDetail.jsx';
import Kyc from './pages/Kyc.jsx';
import Landing from './pages/Landing.jsx';
import Profile from './pages/Profile.jsx';
import Transactions from './pages/Transactions.jsx';

/** Everything inside needs a signed-in user. */
function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="page-loading" role="status">
        <span className="spinner" style={{ width: 32, height: 32 }} aria-label="Loading" />
      </div>
    );
  }
  if (!user) return <Navigate to="/?auth=login" replace state={{ from: location }} />;
  if (user.role === 'admin') return <Navigate to="/admin" replace />; // admins use the admin portal
  return <Outlet />;
}

/** Everything inside needs a signed-in admin. (The server checks the role again on every request.) */
function RequireAdmin() {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="page-loading" role="status">
        <span className="spinner" style={{ width: 32, height: 32 }} aria-label="Loading" />
      </div>
    );
  }
  if (!user) return <Navigate to="/admin/login" replace state={{ from: location }} />;
  if (user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return <Outlet />;
}

export default function App() {
  const { user, openAuth, modal } = useAuth();
  const { pathname } = useLocation();

  // Someone who verified their email but left before choosing a password must finish that step.
  useEffect(() => {
    if (user && !user.hasPassword && modal !== 'password') openAuth('password');
  }, [user, modal, openAuth]);

  return (
    <>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route element={<RequireAdmin />}>
          <Route element={<AdminShell />}>
            <Route path="/admin" element={<AdminOverview />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/users/:id" element={<AdminUserDetail />} />
            <Route path="/admin/settings" element={<AdminSettings />} />
          </Route>
        </Route>
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/kyc" element={<Kyc />} />
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/destinations" element={<Destinations />} />
            <Route path="/destinations/recipients/:id" element={<RecipientDetail />} />
            <Route path="/destinations/:id" element={<WalletDetail />} />
            <Route path="/rules" element={<Rules />} />
            <Route path="/profile" element={<Profile />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {/* The employee sign-in popups never appear inside the admin portal */}
      {!pathname.startsWith('/admin') && <AuthModals />}
    </>
  );
}