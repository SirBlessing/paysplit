import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import './Landing.css';

const Arrow = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

/** A small, static picture of the product (not a screenshot, so it stays sharp on every screen). */
function DeviceMock() {
  return (
    <div className="device" aria-hidden="true">
      <div className="device-screen">
        <div className="mock-nav">
          <span className="mock-logo" />
          <span className="mock-tabs">
            <i className="on" />
            <i />
            <i />
            <i />
          </span>
          <span className="mock-user" />
        </div>
        <div className="mock-hero">
          <b>Good Afternoon, Paul!</b>
          <small>Saturday, December 5th, 2026</small>
        </div>
        <div className="mock-row">
          <div className="mock-balance">
            <small>Salary Account Balance</small>
            <b>₦850,000</b>
          </div>
          <div className="mock-card"><small>Split Allocation</small><b>₦612,500</b></div>
          <div className="mock-card"><small>Total in Wallets</small><b>₦1,610,000</b></div>
        </div>
        <div className="mock-chart">
          {[40, 62, 35, 74, 48, 58, 30, 66].map((h, i) => (
            <span key={i} style={{ height: `${h}%` }} className={i % 3 === 0 ? 'dark' : ''} />
          ))}
        </div>
      </div>
      <div className="device-base" />
    </div>
  );
}

const STEPS = [
  { n: '1', title: 'Receive your salary', text: 'Get a dedicated PaySplit account number. Your salary lands there and the split starts automatically.' },
  { n: '2', title: 'Set your rules', text: 'Send a fixed amount or a percentage to savings wallets and to the people who depend on you.' },
  { n: '3', title: 'We do the splitting', text: 'Every pay cycle, each naira goes where you said, with a clear record of every movement.' },
];

export default function Landing() {
  const { user, loading, openAuth } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  // Links like /?auth=login (used when a protected page needs sign-in) open the matching modal.
  useEffect(() => {
    const mode = params.get('auth');
    if (mode && !user && !loading && ['login', 'signup', 'forgot'].includes(mode)) {
      openAuth(mode);
      setParams({}, { replace: true });
    }
  }, [params, user, loading, openAuth, setParams]);

  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-container l-nav-inner">
          <Link to="/" aria-label="PaySplit home">
            <Logo light />
          </Link>
          <nav className="l-links" aria-label="Main">
            <a href="#how">About PaySplit</a>
            <a href="#how">Blog</a>
            <a href="#contact">Contact</a>
          </nav>
          <div className="l-actions">
            {user ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate('/dashboard')}>
                Go to Dashboard <Arrow />
              </button>
            ) : (
              <>
                <button type="button" className="l-login" onClick={() => openAuth('login')}>
                  Login <Arrow />
                </button>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => openAuth('signup')}>
                  Get Started <Arrow />
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        <section className="l-hero">
          <div className="l-container l-hero-inner">
            <div className="l-copy">
              <h1>
                We automate salary partitions that ignite financial clarity.
              </h1>
              <p>Set your rules once. PaySplit sends your savings and your family’s share every pay cycle, and keeps a clean record of it all.</p>
              <div className="l-stores">
                <button type="button" className="store" disabled aria-label="App Store (coming soon)">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9s-1.8-.8-3-.8C6.9 7.4 5.4 8.3 4.6 9.7c-1.7 2.9-.4 7.2 1.2 9.6.8 1.2 1.800 2.500 3 2.400 1.200 0 1.700-.8 3.100-.8s1.900.8 3.100.7c1.300 0 2.100-1.200 2.900-2.300.9-1.300 1.300-2.600 1.300-2.700-.1 0-2.800-1.100-2.800-4Zm-2.300-6.900c.6-.8 1.100-1.900.9-3-1 0-2.100.6-2.800 1.400-.6.700-1.100 1.800-1 2.900 1.100.100 2.200-.5 2.900-1.300Z"/></svg>
                  <span><small>Download on the</small>App Store</span>
                </button>
                <button type="button" className="store" disabled aria-label="Google Play (coming soon)">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M4 3.500v17c0 .5.500.8.900.5L20 12 4.900 3c-.4-.3-.9 0-.9.500Z"/></svg>
                  <span><small>Get it on</small>Google Play</span>
                </button>
              </div>
            </div>
            <DeviceMock />
          </div>
        </section>

        <section id="how" className="l-how">
          <div className="l-container">
            <h2>How PaySplit works</h2>
            <ol className="l-steps">
              {STEPS.map((s) => (
                <li key={s.n}>
                  <span className="l-step-n">{s.n}</span>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>
      </main>

      <footer id="contact" className="l-footer">
        <div className="l-container">
          <Logo light size={24} />
          <p>© {new Date().getFullYear()} PaySplit. Built for salary earners in Nigeria. Sandbox demo: no real money moves.</p>
        </div>
      </footer>
    </div>
  );
}
