import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import { TextField } from '../components/forms.jsx';
import { IncomeFields, saveIncome } from '../components/IncomeModal.jsx';
import Icon, { categoryIcon } from '../components/icons.jsx';
import Modal from '../components/Modal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import PasswordField, { passwordIssue } from '../components/PasswordField.jsx';
import { toneOfWallet } from '../components/walletTones.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useApi } from '../hooks/useApi.js';
import { useSubmit } from '../hooks/useSubmit.js';
import { fmtDate } from '../utils/format.js';
import { resizeToJpeg } from '../utils/image.js';
import Avatar from '../components/Avatar.jsx';
import './Profile.css';

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL; // set in .env to show a "Contact support" link

const monthYear = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', month: 'long', year: 'numeric' }).format(new Date(d));
const showPhone = (p) => (p ? p.replace(/^\+234(\d{3})(\d{3})(\d{4})$/, '+234 $1 $2 $3') : 'Not added yet');

function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch { /* clipboard blocked: the text is still selectable */ }
  };
  return <button type="button" className="icon-btn" onClick={copy} aria-label={done ? 'Copied' : label}><Icon name={done ? 'check' : 'copy'} size={18} /></button>;
}

/* ───────── Left column ───────── */

function IdentityCard({ data }) {
  const { user, accountRef, memberSince } = data;
  const { user: me, refresh } = useAuth(); // the signed-in user carries the latest photo version
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');

  const onPick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // lets the same file be chosen again
    if (!file) return;
    setBusy(true);
    setPhotoError('');
    try {
      await api.put('/profile/avatar', { image: await resizeToJpeg(file) });
      await refresh();
    } catch (err) {
      setPhotoError(err.message || 'We could not update your photo.');
    } finally {
      setBusy(false);
    }
  };
  const removePhoto = async () => {
    setBusy(true);
    setPhotoError('');
    try {
      await api.del('/profile/avatar');
      await refresh();
    } catch (err) {
      setPhotoError(err.message || 'We could not remove your photo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pf-hero" aria-label="Your profile">
      <div className="pf-who">
        <Avatar user={me} first={user.firstName} last={user.lastName} className="avatar pf-avatar" />
        <div>
          <h2>{user.firstName} {user.lastName}</h2>
          <small>Tier {user.kycTier || 0}{user.kycStatus !== 'verified' && <> · <Link to="/kyc">Verify identity</Link></>}</small>
        </div>
      </div>
      <dl className="pf-meta">
        <div><dt>Account ID:</dt><dd>{accountRef} <CopyButton text={accountRef} label="Copy account ID" /></dd></div>
        <div><dt>Member since:</dt><dd>{monthYear(memberSince)}</dd></div>
      </dl>
      <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={onPick} aria-label="Choose a profile photo" />
      <button type="button" className="btn btn-outline btn-block" onClick={() => fileRef.current?.click()} disabled={busy}>
        {busy ? <span className="spinner" aria-label="Saving photo" /> : 'Change profile photo'}
      </button>
      {me?.avatarVersion && !busy && <button type="button" className="link-btn pf-remove" onClick={removePhoto}>Remove photo</button>}
      {photoError && <p className="form-error" role="alert">{photoError}</p>}
    </section>
  );
}

function AccountPanel({ data }) {
  const { user, account } = data;
  const wallets = useApi('/wallets');
  const list = wallets.data?.wallets.slice(0, 4) || [];

  return (
    <section className="pf-side-card" aria-label="Account details">
      <h3>Account Details</h3>
      <div className="pf-acct">
        {account ? (
          <>
            <span className="pf-label">Account Number:</span>
            <div className="pf-acct-num"><strong>{account.accountNumber}</strong><CopyButton text={account.accountNumber} label="Copy account number" /></div>
            <span className="pf-label">Account Name:</span>
            <strong>{account.accountName}</strong>
            <span className="pf-label">Bank Name:</span>
            <strong>{account.bankName}</strong>
          </>
        ) : (
          <p className="pf-note">
            {user.kycStatus === 'verified' ? <>You don’t have an account number yet. <Link to="/rules">Create one from Split Rules.</Link></> : 'Your dedicated account number is created after you verify your identity.'}
          </p>
        )}
      </div>

      <h3>Wallets</h3>
      {wallets.error && !wallets.data && <p className="form-error" role="alert">{wallets.error.message} <button type="button" className="link-btn" onClick={wallets.reload}>Retry</button></p>}
      {wallets.loading && !wallets.data && <div className="skeleton" style={{ height: 120 }} aria-busy="true" aria-label="Loading wallets" />}
      {wallets.data && list.length === 0 && <p className="pf-note">No wallets yet. <Link to="/destinations?create=1">Create your first wallet.</Link></p>}
      {list.length > 0 && (
        <ul className="pf-wallets">
          {list.map((w) => {
            const tone = toneOfWallet(w.color);
            return (
              <li key={w.id}>
                <Link to={`/destinations/${w.id}`} className="pf-wallet" style={{ background: tone.bg }}>
                  <span className="pf-wallet-ico" style={{ background: tone.icon }}><Icon name={categoryIcon(w.category)} size={18} /></span>
                  <span className="pf-wallet-name"><strong>{w.name}</strong><small>{w.category}</small></span>
                  <span className="pf-wallet-bal">{naira(w.balanceKobo)}</span>
                  <Icon name="chevronRight" size={14} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      <h3>Here to help</h3>
      <div className="pf-help">
        <p>Questions about your account? Our support team is available around the clock.</p>
        {SUPPORT_EMAIL && <a href={`mailto:${SUPPORT_EMAIL}`}>Contact support <Icon name="chevronRight" size={12} /></a>}
      </div>
    </section>
  );
}

/* ───────── Personal details + salary source (one Save) ───────── */

function DetailsForm({ data, reload }) {
  const { user } = data;
  const { setUser, refresh } = useAuth();
  const [first, setFirst] = useState(user.firstName);
  const [last, setLast] = useState(user.lastName);
  const [income, setIncome] = useState({ employer: user.employer || '', salaryKobo: user.monthlySalaryKobo ?? null, payday: user.paydayDay || 28 });
  const [saved, setSaved] = useState(false);

  const nameChanged = first.trim() !== user.firstName || last.trim() !== user.lastName;
  const incomeChanged = income.employer.trim() !== (user.employer || '') || income.salaryKobo !== (user.monthlySalaryKobo ?? null) || income.payday !== (user.paydayDay || 28);

  const { busy, error, run } = useSubmit(async () => {
    setSaved(false);
    if (nameChanged) setUser((await api.patch('/profile', { firstName: first, lastName: last })).user);
    if (incomeChanged) await saveIncome(income);
    await refresh(); // header, dashboard and rules pick up the new name / salary
    reload();
    setSaved(true);
  });

  return (
    <form onSubmit={run} noValidate>
      <section className="pf-sec" aria-labelledby="pf-personal">
        <h2 id="pf-personal">Personal details</h2>
        <div className="pf-box pf-grid">
          <TextField id="pf-first" label="First name" value={first} onChange={(v) => { setFirst(v); setSaved(false); }} error={error?.field('firstName')} maxLength={60} autoComplete="given-name" />
          <TextField id="pf-last" label="Last name" value={last} onChange={(v) => { setLast(v); setSaved(false); }} error={error?.field('lastName')} maxLength={60} autoComplete="family-name" />
          <TextField id="pf-email" label="Email address" value={user.email} onChange={() => {}} readOnly disabled />
          <TextField id="pf-phone" label="Phone Number" value={showPhone(user.phone)} onChange={() => {}} readOnly disabled hint={user.phone ? 'Linked to your identity verification, so it can’t be changed here.' : undefined} />
        </div>
      </section>

      <section className="pf-sec" aria-labelledby="pf-income">
        <h2 id="pf-income">Salary Income Source</h2>
        <div className="pf-box pf-income">
          <IncomeFields state={income} set={(p) => { setIncome((s) => ({ ...s, ...p })); setSaved(false); }} error={error} />
        </div>
      </section>

      {error && !error.details && <p className="form-error" role="alert">{error.message}</p>}
      {saved && <p className="form-notice" role="status">Your changes were saved.</p>}
      <div className="pf-actions">
        <button type="submit" className="btn btn-primary" disabled={(!nameChanged && !incomeChanged) || busy}>{busy ? <span className="spinner" aria-label="Saving" /> : 'Save changes'}</button>
      </div>
    </form>
  );
}

/* ───────── Notifications ───────── */

const EVENTS = [
  ['split_completed', 'Split completed', 'When a salary split finishes, or part of it needs your attention.'],
  ['transfer_failed', 'Transfer failed', 'When money could not be sent to a recipient. It is returned to your salary account.'],
  ['pay_in', 'Salary received', 'When money arrives in your salary account.'],
];
const CHANNEL_TABS = [['inapp', 'In-app'], ['sms', 'SMS Alerts'], ['email', 'Email']];

function Switch({ checked, onChange, disabled, label }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="pf-switch" disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

function Notifications({ initial }) {
  const [tab, setTab] = useState('inapp');
  const [prefs, setPrefs] = useState(initial);
  const [error, setError] = useState('');

  const toggle = async (key, value) => {
    const before = prefs;
    setError('');
    setPrefs({ ...prefs, [tab]: { ...prefs[tab], [key]: value } }); // update at once, undo if the server says no
    try {
      const res = await api.patch('/profile/notifications', { [tab]: { [key]: value } });
      setPrefs(res.notificationPrefs);
    } catch (err) {
      setPrefs(before);
      setError(err.message);
    }
  };

  return (
    <section className="pf-sec" aria-labelledby="pf-notes">
      <h2 id="pf-notes">Notifications</h2>
      <div className="pf-box">
        <div className="seg" role="tablist" aria-label="Notification channel">
          {CHANNEL_TABS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>
          ))}
        </div>
        {tab === 'inapp' && <p className="pf-note">Shown in the bell menu and on your dashboard.</p>}
        {tab === 'email' && <p className="pf-note">Sent to the email address on your account.</p>}
        {tab === 'sms' && <p className="pf-note">SMS alerts are not available yet.</p>}

        <ul className="pf-toggles">
          {EVENTS.map(([key, title, desc]) => (
            <li key={key}>
              <div><strong>{title}</strong><small>{desc}</small></div>
              <Switch label={`${title} (${CHANNEL_TABS.find(([k]) => k === tab)[1]})`} checked={tab !== 'sms' && !!prefs[tab]?.[key]} disabled={tab === 'sms'} onChange={(v) => toggle(key, v)} />
            </li>
          ))}
          <li>
            <div><strong>Security and identity alerts</strong><small>Always on, so you never miss something about your account.</small></div>
            <Switch label="Security and identity alerts (always on)" checked={tab !== 'sms'} disabled onChange={() => {}} />
          </li>
        </ul>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </section>
  );
}

/* ───────── Security ───────── */

function PasswordModal({ onClose, onDone }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [local, setLocal] = useState({});

  const { busy, error, run } = useSubmit(async () => {
    const issues = {
      cur: cur ? '' : 'Enter your current password.',
      next: passwordIssue(next) || (next === cur ? 'Choose a password different from your current one.' : ''),
      again: next === again ? '' : 'The passwords don’t match.',
    };
    setLocal(issues);
    if (issues.cur || issues.next || issues.again) return;
    await api.post('/profile/change-password', { currentPassword: cur, newPassword: next });
    onDone();
    onClose();
  });

  const serverCur = error?.status === 401 ? error.message : error?.field('currentPassword');
  const serverNext = error?.field('newPassword');
  const generic = error && !serverCur && !serverNext ? error.message : '';

  return (
    <Modal onClose={onClose} titleId="pw-title">
      <form className="fm" onSubmit={run} noValidate>
        <h2 id="pw-title" className="fm-title">Change password</h2>
        <PasswordField id="pw-cur" label="Current password" value={cur} onChange={setCur} error={local.cur || serverCur} autoComplete="current-password" />
        <PasswordField id="pw-new" label="New password" value={next} onChange={setNext} error={local.next || serverNext} hint="At least 8 characters, with a letter and a number." autoComplete="new-password" />
        <PasswordField id="pw-again" label="Confirm new password" value={again} onChange={setAgain} error={local.again} autoComplete="new-password" />
        {generic && <p className="form-error" role="alert">{generic}</p>}
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <span className="spinner" aria-label="Updating" /> : 'Update password'}</button>
        </div>
      </form>
    </Modal>
  );
}

function Security({ data, reload }) {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <section className="pf-sec" aria-labelledby="pf-sec">
      <h2 id="pf-sec">Security</h2>
      <div className="pf-box pf-pw">
        <div>
          <strong>Password</strong>
          <small>{data.passwordChangedAt ? `Last updated ${fmtDate(data.passwordChangedAt)}` : 'Not changed since you signed up'}</small>
        </div>
        <button type="button" className="btn btn-outline" onClick={() => { setDone(false); setOpen(true); }}>Change password</button>
      </div>
      {done && <p className="form-notice" role="status" style={{ marginTop: 12 }}>Your password was updated.</p>}
      {open && <PasswordModal onClose={() => setOpen(false)} onDone={() => { setDone(true); reload(); }} />}
    </section>
  );
}

/* ───────── Page ───────── */

export default function Profile() {
  const { data, error, loading, reload } = useApi('/profile');

  return (
    <div className="page">
      <PageHeader title="Profile & Setting" crumbs={[['Dashboard', '/dashboard'], ['Profile & Setting']]} />
      {error && !data && <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>}
      {loading && !data && <div className="skeleton" style={{ height: 520 }} aria-busy="true" aria-label="Loading profile" />}
      {data && (
        <div className="pf-layout">
          <aside className="pf-left">
            <IdentityCard data={data} />
            <AccountPanel data={data} />
          </aside>
          <div className="pf-right">
            <DetailsForm data={data} reload={reload} />
            <Notifications initial={data.notificationPrefs} />
            <Security data={data} reload={reload} />
          </div>
        </div>
      )}
    </div>
  );
}
