import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, naira } from '../api/client.js';
import ActivityCard from '../components/ActivityCard.jsx';
import CashFlowChart from '../components/CashFlowChart.jsx';
import Icon from '../components/icons.jsx';
import OnboardingPopover from '../components/OnboardingPopover.jsx';
import SalaryDonut from '../components/SalaryDonut.jsx';
import SetupWizard from '../components/SetupWizard.jsx';
import TransactionDrawer from '../components/TransactionDrawer.jsx';
import WalletsCard from '../components/WalletsCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShell } from '../context/ShellContext.jsx';
import { useApi } from '../hooks/useApi.js';
import { fmtCalendarDate, fmtLongDate, greeting } from '../utils/format.js';
import './Dashboard.css';

const FUND = {
  ready: ['pill-success', 'Ready'],
  unavailable: ['pill-danger', 'Unavailable'],
  no_rules: ['', 'No rules yet'],
};

const NOTE_PATH = { pay_in: '/transactions', transfer_success: '/transactions', transfer_failed: '/transactions', split_completed: '/transactions', split_partial: '/transactions', split_failed: '/transactions' };

// Remember whether the balance was hidden (private mode can block storage, so guard it).
const readHidden = () => {
  try {
    return localStorage.getItem('ps_hide_balance') === '1';
  } catch {
    return false;
  }
};

function Skeleton() {
  return (
    <div className="dash-wrap" aria-busy="true" aria-label="Loading dashboard">
      <div className="skeleton" style={{ height: 96 }} />
      <div className="summary">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 112 }} />)}</div>
      <div className="main-grid">
        <div className="skeleton" style={{ height: 420 }} />
        <div className="skeleton" style={{ height: 420 }} />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { openAccount, refreshUnread } = useShell();
  const navigate = useNavigate();
  // The setup checklist opens from /dashboard?setup=1 (the onboarding popover links here).
  const [params, setParams] = useSearchParams();
  const setupOpen = params.get('setup') === '1';
  const [months, setMonths] = useState(9);
  const [hidden, setHidden] = useState(readHidden);
  const [openTxn, setOpenTxn] = useState(null);
  const { data: d, error, loading, reload } = useApi(`/dashboard?months=${months}`);

  const closeSetup = () => {
    setParams({}, { replace: true });
    reload();
    refreshUnread();
  };

  const toggleHidden = () =>
    setHidden((h) => {
      try {
        localStorage.setItem('ps_hide_balance', h ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !h;
    });

  if (!d && loading) return <Skeleton />;
  if (!d && error) {
    return (
      <div className="dash-wrap">
        <p className="form-error" role="alert">{error.message} <button type="button" className="link-btn" onClick={reload}>Try again</button></p>
      </div>
    );
  }

  const note = d.latestNotification;
  const cur = d.chart[d.chart.length - 1];
  const [fundCls, fundLabel] = FUND[d.nextSplitRun.fundStatus];
  const money = (kobo) => (hidden ? '₦ ••••••' : naira(kobo, { decimals: 'auto' }));

  const viewNote = async () => {
    if (note) {
      api.post(`/notifications/${note.id}/read`).then(refreshUnread).catch(() => {});
      navigate(NOTE_PATH[note.type] || '/dashboard');
    }
  };

  return (
    <>
      <section className="hero" aria-label="Welcome">
        <div className="hero-inner">
          <div className="hero-note" role="status">
            <div className="hero-note-top">
              <span><Icon name="bell" size={14} /> Notification</span>
              {note && <button type="button" className="link-btn" onClick={viewNote}>View <Icon name="chevronRight" size={12} /></button>}
            </div>
            <p>
              {note
                ? `${note.title}: ${note.body}`
                : d.onboarding.complete
                  ? 'You’re all set. Your salary will be split automatically on payday.'
                  : 'Welcome to PaySplit. Your next step is to complete onboarding.'}
            </p>
            <span className="hero-dots" aria-hidden="true"><i /></span>
          </div>
          <div className="hero-greet">
            <h1>{greeting()}, {user.firstName}!</h1>
            <p>{fmtLongDate()}</p>
          </div>
          <div className="hero-actions">
            <a className="btn btn-ghost-light" href={api.url('/transactions/export.csv')} download>Export <Icon name="export" size={16} /></a>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/destinations?create=1')}><Icon name="plus" size={16} /> Create Wallet</button>
          </div>
        </div>
      </section>

      <div className="dash-wrap">
        {!d.onboarding.complete && (
          <section className="banner" aria-label="Complete onboarding">
            <span className="banner-ico"><Icon name="user" size={20} /></span>
            <div className="banner-text">
              <strong>Complete Onboarding</strong>
              <p>Verify your account to unlock splitting and get a dedicated account number.</p>
            </div>
            <OnboardingPopover onboarding={d.onboarding} />
          </section>
        )}

        <div className="summary">
          <div className="balance">
            <span className="balance-label">Salary Account Balance</span>
            <div className="balance-row">
              <strong>{money(d.salaryBalanceKobo)}</strong>
              <button type="button" className="icon-btn" onClick={toggleHidden} aria-label={hidden ? 'Show balance' : 'Hide balance'} aria-pressed={hidden}>
                <Icon name={hidden ? 'eyeOff' : 'eye'} size={20} />
              </button>
            </div>
            <span className="balance-sub">
              {d.account ? `${d.account.masked} ${d.account.accountName}` : 'No account number yet'}{' '}
              <button type="button" className="link-btn" onClick={openAccount}>View Account Details</button>
            </span>
          </div>

          <Link to="/rules" className="stat">
            <span className="stat-label">Split Allocation <Icon name="chevronRight" size={16} /></span>
            <strong>{money(d.splitAllocation.totalKobo)}</strong>
            <span className="stat-sub">
              {d.splitAllocation.activeRules ? `${d.splitAllocation.activeRules} Split running` : 'No set rule'}
              {d.splitAllocation.percentOfSalary !== null && d.splitAllocation.activeRules > 0 && <b className="up"><Icon name="arrowUp" size={12} /> {d.splitAllocation.percentOfSalary}% of Salary</b>}
            </span>
          </Link>
          <Link to="/destinations" className="stat">
            <span className="stat-label">Total in Wallets <Icon name="chevronRight" size={16} /></span>
            <strong>{money(d.wallets.totalKobo)}</strong>
            <span className="stat-sub">
              {d.wallets.count ? `${d.wallets.count} Active wallet${d.wallets.count === 1 ? '' : 's'}` : 'No wallet created'}
              {d.wallets.withTargets > 0 && <span>{d.wallets.withTargets} Target wallet{d.wallets.withTargets === 1 ? '' : 's'}</span>}
            </span>
          </Link>
          <Link to="/rules" className="stat">
            <span className="stat-label">Expected Next Split Run <Icon name="chevronRight" size={16} /></span>
            <strong>{d.nextSplitRun.date ? fmtCalendarDate(d.nextSplitRun.date) : '-'}</strong>
            <span className="stat-sub">Fund Status: <span className={`pill ${fundCls}`}>{fundLabel}</span></span>
          </Link>
        </div>

        <div className="main-grid">
          <div className="col">
            <section className="card" aria-labelledby="flow-title">
              <div className="card-head">
                <h2 id="flow-title">Salary Allocation &amp; Split Cash Flow</h2>
                <div className="card-tools">
                  <span className="legend"><i className="dot dot-blue" /> Wallets</span>
                  <span className="legend"><i className="dot dot-ink" /> Beneficiaries</span>
                  <label className="select-wrap">
                    <span className="sr-only">Time range</span>
                    <select className="select" value={months} onChange={(e) => setMonths(Number(e.target.value))}>
                      <option value={6}>Last 6 months</option>
                      <option value={9}>Last 9 months</option>
                      <option value={12}>Last 12 months</option>
                    </select>
                    <Icon name="chevronDown" size={14} />
                  </label>
                </div>
              </div>
              <div className="flow-total">
                <strong>{money(cur.salaryKobo)}</strong>
                {d.salaryChangePercent !== null && (
                  <span className={`delta ${d.salaryChangePercent >= 0 ? 'pos' : 'neg'}`}>{d.salaryChangePercent >= 0 ? '+' : ''}{d.salaryChangePercent}%</span>
                )}
                <small>{d.salaryChangePercent !== null ? 'from last month' : 'received this month'}</small>
              </div>
              <CashFlowChart data={d.chart} />
            </section>

            <ActivityCard onSelect={(t) => setOpenTxn(t.id)} />
          </div>

          <div className="col">
            <section className="card" aria-labelledby="part-title">
              <div className="card-head">
                <h2 id="part-title">Salary Partition</h2>
                <Link to="/rules" className="more-link">See rules <Icon name="chevronRight" size={14} /></Link>
              </div>
              <SalaryDonut
                baselineKobo={d.partition.baselineKobo}
                walletsKobo={d.partition.walletsKobo}
                beneficiariesKobo={d.partition.beneficiariesKobo}
                remainingKobo={d.partition.remainingKobo}
                remainingPercent={d.partition.remainingPercent}
              />
              {!d.partition.baselineKobo && (
                <p className="empty-note">Set your monthly salary in the setup checklist to see how it is divided.</p>
              )}
              <div className="part-stats">
                <Link to="/destinations" className="part-stat part-blue">
                  <strong>{money(d.partition.walletsKobo)}</strong><small>Wallets</small><Icon name="chevronRight" size={16} />
                </Link>
                <Link to="/destinations" className="part-stat part-ink">
                  <strong>{money(d.partition.beneficiariesKobo)}</strong><small>Beneficiaries</small><Icon name="chevronRight" size={16} />
                </Link>
              </div>
            </section>
            <WalletsCard wallets={d.wallets.top} />
          </div>
        </div>
      </div>

      {setupOpen && <SetupWizard onClose={closeSetup} />}
      {openTxn && <TransactionDrawer id={openTxn} onClose={() => setOpenTxn(null)} />}
    </>
  );
}
