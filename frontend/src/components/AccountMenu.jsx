import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useApi } from '../hooks/useApi.js';
import { initials } from '../utils/format.js';
import Icon from './icons.jsx';
import Modal from './Modal.jsx';
import Popover from './Popover.jsx';
import './AccountMenu.css';

function CopyButton({ text }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1800);
    } catch {
      /* clipboard blocked: the number is still selectable */
    }
  };
  return (
    <button type="button" className="icon-btn acct-copy" onClick={copy} aria-label={done ? 'Copied' : 'Copy account number'}>
      <Icon name={done ? 'check' : 'copy'} size={18} />
    </button>
  );
}

/** Avatar chip in the header. Opens the account details card (account number, log out, profile). */
export default function AccountMenu({ open, onOpenChange }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const { data, loading } = useApi(open ? '/account' : null);
  const acct = data?.account;

  const signOut = async () => {
    await logout();
    setConfirming(false);
    navigate('/');
  };

  return (
    <>
      <Popover
        label="Account details"
        width={340}
        open={open}
        onOpenChange={onOpenChange}
        trigger={(p) => (
          <button type="button" className="user-chip" {...p} aria-label={`Account menu for ${user.firstName}`}>
            <span className="avatar" aria-hidden="true">{initials(user.firstName, user.lastName)}</span>
            <span className="user-chip-name">{user.firstName}</span>
          </button>
        )}
      >
        {(close) => (
          <div className="acct">
            <div className="acct-head">
              <span className="avatar avatar-lg" aria-hidden="true">{initials(user.firstName, user.lastName)}</span>
              <div>
                <strong>{user.firstName} {user.lastName}</strong>
                <small>Tier {user.kycTier || 0}</small>
              </div>
              <button type="button" className="icon-btn acct-close" onClick={close} aria-label="Close"><Icon name="close" /></button>
            </div>
            <div className="acct-body">
              {loading && !data ? (
                <p className="acct-muted">Loading…</p>
              ) : acct ? (
                <>
                  <span className="acct-label">Account Number:</span>
                  <div className="acct-number">
                    <strong>{acct.accountNumber}</strong>
                    <CopyButton text={acct.accountNumber} />
                  </div>
                  <span className="acct-label">Account Name:</span>
                  <strong>{acct.accountName}</strong>
                  <span className="acct-label">Bank Name:</span>
                  <strong>{acct.bankName}{acct.isSimulated ? ' (simulated)' : ''}</strong>
                </>
              ) : (
                <p className="acct-muted">
                  {user.kycStatus === 'verified'
                    ? 'Your dedicated account number is not created yet.'
                    : 'Verify your identity to get a dedicated account number for your salary.'}
                </p>
              )}
            </div>
            <div className="acct-actions">
              <button type="button" className="btn btn-outline" onClick={() => { close(); setConfirming(true); }}>Log Out</button>
              <button type="button" className="btn btn-primary" onClick={() => { close(); navigate('/profile'); }}>View Profile</button>
            </div>
          </div>
        )}
      </Popover>

      {confirming && (
        <Modal size="sm" titleId="signout-title" onClose={() => setConfirming(false)}>
          <div className="signout">
            <h2 id="signout-title">Sign out of PaySplit?</h2>
            <p>If you sign out you’ll need to sign in again to access your account.</p>
            <div className="signout-actions">
              <button type="button" className="btn btn-outline" onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={signOut}>Sign out</button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
