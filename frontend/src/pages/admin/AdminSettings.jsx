import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client.js';
import ConfirmModal from '../../components/ConfirmModal.jsx';
import { TextField } from '../../components/forms.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import PasswordField, { passwordIssue } from '../../components/PasswordField.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { useSubmit } from '../../hooks/useSubmit.js';
import { fmtDate, initials } from '../../utils/format.js';
import './Admin.css';

function Details({ user }) {
  const { setUser } = useAuth();
  const [first, setFirst] = useState(user.firstName);
  const [last, setLast] = useState(user.lastName);
  const [saved, setSaved] = useState(false);
  const changed = first.trim() !== user.firstName || last.trim() !== user.lastName;
  const { busy, error, run } = useSubmit(async () => {
    setSaved(false);
    setUser((await api.patch('/profile', { firstName: first, lastName: last })).user);
    setSaved(true);
  });
  return (
    <form className="ad-sec" onSubmit={run} noValidate aria-labelledby="as-personal">
      <h2 id="as-personal">Personal details</h2>
      <div className="ad-sec-box">
        <div className="ad-grid">
          <TextField id="as-first" label="First name" value={first} onChange={(v) => { setFirst(v); setSaved(false); }} error={error?.field('firstName')} maxLength={60} autoComplete="given-name" />
          <TextField id="as-last" label="Last name" value={last} onChange={(v) => { setLast(v); setSaved(false); }} error={error?.field('lastName')} maxLength={60} autoComplete="family-name" />
          <TextField id="as-email" label="Email address" value={user.email} onChange={() => {}} readOnly disabled />
          <TextField id="as-phone" label="Phone Number" value={user.phone || 'Not added yet'} onChange={() => {}} readOnly disabled />
        </div>
        {error && !error.details && <p className="form-error" role="alert" style={{ marginTop: 12 }}>{error.message}</p>}
        {saved && <p className="form-notice" role="status" style={{ marginTop: 12 }}>Your details were saved.</p>}
        <div className="ad-row-actions">
          <button type="submit" className="btn btn-primary" disabled={!changed || busy}>{busy ? <span className="spinner" aria-label="Saving" /> : 'Save changes'}</button>
        </div>
      </div>
    </form>
  );
}

function Security({ passwordChangedAt, onChanged }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [local, setLocal] = useState({});
  const [done, setDone] = useState(false);

  const { busy, error, run } = useSubmit(async () => {
    setDone(false);
    const issues = {
      cur: cur ? '' : 'Enter your current password.',
      next: passwordIssue(next) || (next === cur ? 'Choose a password different from your current one.' : ''),
      again: next === again ? '' : 'The passwords don’t match.',
    };
    setLocal(issues);
    if (issues.cur || issues.next || issues.again) return;
    await api.post('/profile/change-password', { currentPassword: cur, newPassword: next });
    setCur(''); setNext(''); setAgain('');
    setDone(true);
    onChanged();
  });
  const serverCur = error?.status === 401 ? error.message : error?.field('currentPassword');
  const serverNext = error?.field('newPassword');
  const generic = error && !serverCur && !serverNext ? error.message : '';
  const touch = (fn) => (v) => { fn(v); setDone(false); };

  return (
    <form className="ad-sec" onSubmit={run} noValidate aria-labelledby="as-sec">
      <h2 id="as-sec">Security</h2>
      <div className="ad-sec-box">
        <div className="ad-pwhead"><strong>Password</strong><small>{passwordChangedAt ? `Last updated ${fmtDate(passwordChangedAt)}` : 'Not changed since the account was created'}</small></div>
        <div className="ad-grid">
          <div style={{ gridColumn: '1 / -1' }}><PasswordField id="as-cur" label="Current Password" placeholder="Enter current password" value={cur} onChange={touch(setCur)} error={local.cur || serverCur} autoComplete="current-password" /></div>
          <PasswordField id="as-new" label="New Password" placeholder="Enter new password" value={next} onChange={touch(setNext)} error={local.next || serverNext} hint="At least 8 characters, with a letter and a number." autoComplete="new-password" />
          <PasswordField id="as-again" label="Confirm New Password" placeholder="Re-enter new password" value={again} onChange={touch(setAgain)} error={local.again} autoComplete="new-password" />
        </div>
        {generic && <p className="form-error" role="alert" style={{ marginTop: 12 }}>{generic}</p>}
        {done && <p className="form-notice" role="status" style={{ marginTop: 12 }}>Your password was updated.</p>}
        <div className="ad-row-actions">
          <button type="submit" className="btn btn-outline" disabled={busy}>{busy ? <span className="spinner" aria-label="Updating" /> : 'Change password'}</button>
        </div>
      </div>
    </form>
  );
}

export default function AdminSettings() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const profile = useApi('/profile');
  const [confirming, setConfirming] = useState(false);

  return (
    <div className="ad-wrap">
      <PageHeader title="Setting" crumbs={[['Dashboard', '/admin'], ['Setting']]} />
      <div className="ad-settings">
        <aside className="ad-me" aria-label="Your admin account">
          <div className="ad-me-top">
            <span className="avatar avatar-lg" aria-hidden="true">{initials(user.firstName, user.lastName)}</span>
            <div><h2>{user.firstName} {user.lastName}</h2><small>Super Admin</small></div>
          </div>
          <dl>
            <div><dt>Account ID:</dt><dd>{profile.data?.accountRef || '-'}</dd></div>
            <div><dt>Created:</dt><dd>{profile.data ? fmtDate(profile.data.memberSince) : '-'}</dd></div>
          </dl>
          <button type="button" className="btn btn-outline btn-block" onClick={() => setConfirming(true)}>Sign Out</button>
        </aside>

        <div>
          <Details user={user} />
          {profile.error && !profile.data && <p className="form-error" role="alert">{profile.error.message} <button type="button" className="link-btn" onClick={profile.reload}>Try again</button></p>}
          {profile.data && <Security passwordChangedAt={profile.data.passwordChangedAt} onChanged={profile.reload} />}
        </div>
      </div>

      {confirming && (
        <ConfirmModal
          title="Sign out of PaySplit admin?"
          message="You will need to sign in again to manage employees."
          confirmLabel="Sign out"
          onConfirm={async () => { await logout(); navigate('/admin/login', { replace: true }); }}
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
}
