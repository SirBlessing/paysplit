import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from './Modal.jsx';
import { LogoMark } from './Logo.jsx';
import { ApiError, api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import './AuthModals.css';

/* ───────── helpers ───────── */

/** Runs an async submit handler with busy + error state. Any thrown error becomes `error`. */
function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (e) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Something went wrong. Please try again.'));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

const EyeIcon = ({ off }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);

function TextField({ id, label, error, value, onChange, type = 'text', trailing, ...rest }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="input-wrap">
        <input
          id={id}
          className="input"
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          {...rest}
        />
        {trailing}
      </div>
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function PasswordField({ id, label, error, value, onChange, autoComplete, placeholder = 'Enter your password' }) {
  const [show, setShow] = useState(false);
  return (
    <TextField
      id={id}
      label={label}
      error={error}
      value={value}
      onChange={onChange}
      type={show ? 'text' : 'password'}
      autoComplete={autoComplete}
      placeholder={placeholder}
      trailing={
        <button type="button" className="icon-btn" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
          <EyeIcon off={show} />
        </button>
      }
    />
  );
}

const FormError = ({ error }) =>
  error && !error.details ? (
    <p className="form-error" role="alert">
      {error.message}
    </p>
  ) : null;

/** Layout shared by every auth step: mark, title, subtitle, form body, divider, footer line. */
function Step({ titleId, title, subtitle, children, footer }) {
  const ref = useRef(null);
  // Each step is a fresh screen: put the cursor in its first field.
  useEffect(() => {
    ref.current?.querySelector('input:not([type=checkbox])')?.focus();
  }, []);
  return (
    <div className="auth-step" ref={ref}>
      <div className="auth-mark">
        <LogoMark size={44} variant="dark" />
      </div>
      <h2 id={titleId} className="auth-title">
        {title}
      </h2>
      {subtitle && <p className="auth-subtitle">{subtitle}</p>}
      <div className="auth-body">{children}</div>
      {footer && <div className="auth-footer">{footer}</div>}
    </div>
  );
}

/* ───────── steps ───────── */

function LoginStep({ notice, onNotice }) {
  const { openAuth, closeAuth, setUser } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);

  const { busy, error, run } = useSubmit(async () => {
    onNotice('');
    const { user } = await api.post('/auth/login', { email, password, remember });
    setUser(user);
    closeAuth();
    navigate('/dashboard');
  });

  return (
    <Step
      titleId="auth-title"
      title="Welcome back!"
      subtitle="Please enter your details, to log in to your account"
      footer={
        <>
          Don’t have an account?{' '}
          <button type="button" className="link-btn" onClick={() => openAuth('signup')}>
            Create One
          </button>
        </>
      }
    >
      <form onSubmit={run} noValidate className="auth-form">
        {notice && <p className="form-notice" role="status">{notice}</p>}
        <FormError error={error} />
        <TextField id="login-email" label="Email" type="email" autoComplete="email" placeholder="Enter your email" value={email} onChange={setEmail} error={error?.field('email')} />
        <PasswordField id="login-password" label="Password" autoComplete="current-password" value={password} onChange={setPassword} error={error?.field('password')} />
        <div className="auth-row">
          <label className="checkbox">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Remember for 30 days
          </label>
          <button type="button" className="link-btn" onClick={() => openAuth('forgot')}>
            Forgot password
          </button>
        </div>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" aria-label="Signing in" /> : 'Confirm'}
        </button>
      </form>
    </Step>
  );
}

function SignupStep({ onPending }) {
  const { openAuth } = useAuth();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');

  const { busy, error, run } = useSubmit(async () => {
    await api.post('/auth/signup', { firstName, lastName, email });
    onPending({ email: email.trim().toLowerCase(), firstName: firstName.trim() });
    openAuth('otp');
  });

  return (
    <Step
      titleId="auth-title"
      title="Create an account"
      subtitle="Enter your email to create account"
      footer={
        <>
          Already have an account?{' '}
          <button type="button" className="link-btn" onClick={() => openAuth('login')}>
            Sign in
          </button>
        </>
      }
    >
      <form onSubmit={run} noValidate className="auth-form">
        <FormError error={error} />
        <div className="auth-two">
          <TextField id="su-first" label="First Name" autoComplete="given-name" placeholder="Enter first name" value={firstName} onChange={setFirstName} error={error?.field('firstName')} />
          <TextField id="su-last" label="Last Name" autoComplete="family-name" placeholder="Enter last name" value={lastName} onChange={setLastName} error={error?.field('lastName')} />
        </div>
        <TextField id="su-email" label="Email address" type="email" autoComplete="email" placeholder="Enter your email" value={email} onChange={setEmail} error={error?.field('email')} />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" aria-label="Creating account" /> : 'Confirm'}
        </button>
      </form>
    </Step>
  );
}

function OtpBoxes({ digits, setDigits, invalid }) {
  const refs = useRef([]);
  const fill = (start, text) => {
    const chars = text.replace(/\D/g, '').slice(0, 6 - start).split('');
    if (!chars.length) return;
    const next = [...digits];
    chars.forEach((c, i) => (next[start + i] = c));
    setDigits(next);
    refs.current[Math.min(start + chars.length, 5)]?.focus();
  };
  return (
    <div className="otp" role="group" aria-label="6-digit verification code">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          className="input otp-box"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={i === 0 ? 6 : 1}
          aria-label={`Digit ${i + 1} of 6`}
          aria-invalid={invalid ? 'true' : undefined}
          value={d}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '') setDigits(digits.map((x, j) => (j === i ? '' : x)));
            else fill(i, v);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digits[i] && i > 0) refs.current[i - 1]?.focus();
            if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
            if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus();
          }}
          onPaste={(e) => {
            e.preventDefault();
            fill(i, e.clipboardData.getData('text'));
          }}
        />
      ))}
    </div>
  );
}

function OtpStep({ pending }) {
  const { openAuth, setUser } = useAuth();
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [cooldown, setCooldown] = useState(60);
  const [resent, setResent] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const { busy, error, run, setError } = useSubmit(async () => {
    const code = digits.join('');
    if (code.length < 6) throw new ApiError(400, 'Enter the 6-digit code from your email');
    const { user } = await api.post('/auth/verify-otp', { email: pending.email, code });
    setUser(user);
    openAuth('password');
  });

  const resend = async () => {
    setError(null);
    try {
      await api.post('/auth/resend-otp', { email: pending.email });
      setResent(true);
      setCooldown(60);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, 'Could not resend the code'));
    }
  };

  return (
    <Step titleId="auth-title" title="Please check your email" subtitle={`We’ve sent a code to ${pending.email}`}>
      <form onSubmit={run} noValidate className="auth-form">
        <FormError error={error} />
        {resent && !error && <p className="form-notice" role="status">A new code is on its way.</p>}
        <OtpBoxes digits={digits} setDigits={setDigits} invalid={!!error} />
        <p className="auth-hint">
          Didn’t get a code?{' '}
          {cooldown > 0 ? (
            <span>Resend in {cooldown}s</span>
          ) : (
            <button type="button" className="link-btn" onClick={resend}>
              Click to resend.
            </button>
          )}
        </p>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" aria-label="Verifying" /> : 'Verify email'}
        </button>
      </form>
    </Step>
  );
}

function PasswordStep() {
  const { openAuth, setUser } = useAuth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const checks = [
    ['At least 8 characters', password.length >= 8],
    ['Contains a letter', /[A-Za-z]/.test(password)],
    ['Contains a number', /[0-9]/.test(password)],
  ];

  const { busy, error, run } = useSubmit(async () => {
    if (password !== confirm) throw new ApiError(400, 'Passwords do not match', { details: { confirm: ['Passwords do not match'] } });
    const { user } = await api.post('/auth/set-password', { password });
    setUser(user);
    openAuth('welcome');
  });

  return (
    <Step titleId="auth-title" title="Create a password" subtitle="You’ll use it to sign in to PaySplit">
      <form onSubmit={run} noValidate className="auth-form">
        <FormError error={error} />
        <PasswordField id="pw-new" label="Password" autoComplete="new-password" placeholder="Create a password" value={password} onChange={setPassword} error={error?.field('password')} />
        <PasswordField id="pw-confirm" label="Confirm password" autoComplete="new-password" placeholder="Repeat your password" value={confirm} onChange={setConfirm} error={error?.field('confirm')} />
        <ul className="pw-checks" aria-label="Password requirements">
          {checks.map(([text, ok]) => (
            <li key={text} className={ok ? 'ok' : ''}>
              <span aria-hidden="true">{ok ? '✓' : '○'}</span> {text}
              <span className="sr-only">{ok ? ' (met)' : ' (not met)'}</span>
            </li>
          ))}
        </ul>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy || checks.some(([, ok]) => !ok)}>
          {busy ? <span className="spinner" aria-label="Saving" /> : 'Continue'}
        </button>
      </form>
    </Step>
  );
}

function WelcomeStep({ firstName }) {
  const { closeAuth } = useAuth();
  const navigate = useNavigate();
  const go = (path) => {
    closeAuth();
    navigate(path);
  };
  return (
    <div className="welcome">
      <div className="welcome-hero" aria-hidden="true">
        <div className="welcome-rays" />
        <div className="welcome-check">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </div>
      </div>
      <div className="welcome-body">
        <h2 id="auth-title" className="auth-title">Welcome to PaySplit{firstName ? `, ${firstName}` : ''}</h2>
        <p className="auth-subtitle">
          Your account and security credentials are confirmed. Let’s personalise your profile and set up your salary partitions in under 3 minutes.
        </p>
        <div className="welcome-steps">
          <div className="welcome-step">
            <span className="pill">★ Step 1</span>
            <strong>Profile &amp; Identity Verification</strong>
            <span>Biometric liveness</span>
          </div>
          <div className="welcome-step">
            <span className="pill">★ Step 2</span>
            <strong>Setup Checklist</strong>
            <span>Income, vaults &amp; rules</span>
          </div>
        </div>
      </div>
      <div className="welcome-actions">
        <button type="button" className="btn btn-outline" onClick={() => go('/dashboard')}>Go to Dashboard</button>
        <button type="button" className="btn btn-primary" onClick={() => go('/kyc')}>Continue to KYC</button>
      </div>
    </div>
  );
}

function ForgotStep({ onPending }) {
  const { openAuth } = useAuth();
  const [email, setEmail] = useState('');
  const { busy, error, run } = useSubmit(async () => {
    await api.post('/auth/forgot-password', { email });
    onPending({ email: email.trim().toLowerCase(), firstName: '' });
    openAuth('reset');
  });
  return (
    <Step
      titleId="auth-title"
      title="Forgot password?"
      subtitle="Enter your email and we’ll send you a code to reset it"
      footer={<button type="button" className="link-btn" onClick={() => openAuth('login')}>Back to sign in</button>}
    >
      <form onSubmit={run} noValidate className="auth-form">
        <FormError error={error} />
        <TextField id="fp-email" label="Email" type="email" autoComplete="email" placeholder="Enter your email" value={email} onChange={setEmail} error={error?.field('email')} />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" aria-label="Sending" /> : 'Send code'}
        </button>
      </form>
    </Step>
  );
}

function ResetStep({ pending, onNotice }) {
  const { openAuth } = useAuth();
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [password, setPassword] = useState('');
  const { busy, error, run } = useSubmit(async () => {
    const code = digits.join('');
    if (code.length < 6) throw new ApiError(400, 'Enter the 6-digit code from your email');
    await api.post('/auth/reset-password', { email: pending.email, code, password });
    onNotice('Password updated. Sign in with your new password.');
    openAuth('login');
  });
  return (
    <Step
      titleId="auth-title"
      title="Reset your password"
      subtitle={`Enter the code we sent to ${pending.email} and choose a new password`}
      footer={<button type="button" className="link-btn" onClick={() => openAuth('login')}>Back to sign in</button>}
    >
      <form onSubmit={run} noValidate className="auth-form">
        <FormError error={error} />
        <OtpBoxes digits={digits} setDigits={setDigits} invalid={!!error && !error.details} />
        <PasswordField id="rp-new" label="New password" autoComplete="new-password" placeholder="At least 8 characters, a letter and a number" value={password} onChange={setPassword} error={error?.field('password')} />
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? <span className="spinner" aria-label="Saving" /> : 'Update password'}
        </button>
      </form>
    </Step>
  );
}

/* ───────── controller ───────── */

export default function AuthModals() {
  const { modal, closeAuth } = useAuth();
  const [pending, setPending] = useState({ email: '', firstName: '' });
  const [notice, setNotice] = useState('');
  const { user } = useAuth();

  if (!modal) return null;

  // Setting a password and the welcome screen can't be dismissed half-way.
  const dismissable = modal !== 'password';
  const wide = modal === 'welcome';
  const firstName = pending.firstName || user?.firstName || '';

  return (
    <Modal onClose={closeAuth} titleId="auth-title" wide={wide} dismissable={dismissable}>
      {/* key: a new step gets fresh form state and a small enter animation, without re-creating the overlay */}
      <div key={modal} className="auth-swap">
        {modal === 'login' && <LoginStep notice={notice} onNotice={setNotice} />}
        {modal === 'signup' && <SignupStep onPending={setPending} />}
        {modal === 'otp' && <OtpStep pending={pending} />}
        {modal === 'password' && <PasswordStep />}
        {modal === 'welcome' && <WelcomeStep firstName={firstName} />}
        {modal === 'forgot' && <ForgotStep onPending={setPending} />}
        {modal === 'reset' && <ResetStep pending={pending} onNotice={setNotice} />}
      </div>
    </Modal>
  );
}
