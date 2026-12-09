import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import { TextField } from '../../components/forms.jsx';
import { LogoMark } from '../../components/Logo.jsx';
import PasswordField from '../../components/PasswordField.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useSubmit } from '../../hooks/useSubmit.js';
import './Admin.css';

/** Admin sign-in. A separate page and a separate API route from the employee login. */
export default function AdminLogin() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [local, setLocal] = useState({});

  const { busy, error, run } = useSubmit(async () => {
    const issues = { email: /^\S+@\S+\.\S+$/.test(email.trim()) ? '' : 'Enter your email address.', password: password ? '' : 'Enter your password.' };
    setLocal(issues);
    if (issues.email || issues.password) return;
    const res = await api.post('/admin/auth/login', { email: email.trim(), password, remember });
    setUser(res.user);
    navigate(location.state?.from?.pathname?.startsWith('/admin') ? location.state.from.pathname : '/admin', { replace: true });
  });

  if (user?.role === 'admin') return <Navigate to="/admin" replace />;

  return (
    <div className="ad-login-page">
      <header className="ad-login-top">
        <Link to="/" className="shell-logo" aria-label="PaySplit home"><LogoMark size={28} /><span>Paysplit</span></Link>
      </header>

      <main className="ad-login-main">
        <form className="ad-login-form" onSubmit={run} noValidate>
          <h1>Welcome back!</h1>
          <p>Please enter your details, to log in to your account</p>

          <TextField id="al-email" label="Email" type="email" placeholder="Enter your email" autoComplete="username" value={email} onChange={setEmail} error={local.email} />
          <PasswordField id="al-pass" label="Password" placeholder="Enter your password" autoComplete="current-password" value={password} onChange={setPassword} error={local.password} />

          <div className="ad-login-row">
            <label><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember for 30 days</label>
            <Link to="/?auth=forgot">Forgot password</Link>
          </div>
          {error && <p className="form-error" role="alert">{error.message}</p>}
          <hr />
          <button type="submit" className="btn btn-primary btn-block" style={{ minHeight: 48 }} disabled={busy}>
            {busy ? <span className="spinner" aria-label="Signing in" /> : 'Confirm'}
          </button>
        </form>
      </main>

      <footer className="ad-login-foot">
        <span>Paysplit {new Date().getFullYear()}</span>
        <span>English · United States</span>
      </footer>
    </div>
  );
}
