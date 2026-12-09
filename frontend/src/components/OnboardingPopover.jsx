import { useNavigate } from 'react-router-dom';
import Icon from './icons.jsx';
import Popover from './Popover.jsx';

function Ring({ percent }) {
  const R = 30;
  const C = 2 * Math.PI * R;
  return (
    <div className="ob-ring" role="img" aria-label={`${percent}% complete`}>
      <svg viewBox="0 0 80 80" width="76" height="76">
        <circle cx="40" cy="40" r={R} fill="none" stroke="#e8edf3" strokeWidth="9" />
        <circle cx="40" cy="40" r={R} fill="none" stroke="#38a9f5" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(percent / 100) * C} ${C}`} transform="rotate(-90 40 40)" />
      </svg>
      <span>{percent}%</span>
    </div>
  );
}

const PATH = { kyc: '/kyc', setup: '/dashboard?setup=1' };
const LABEL = { signup: 'Signup Account', kyc: 'Complete KYC', setup: 'Setup Checklist' };

/** "Complete Onboarding" button + the checklist card that opens from it. */
export default function OnboardingPopover({ onboarding }) {
  const navigate = useNavigate();
  return (
    <Popover
      label="Complete onboarding"
      width={380}
      trigger={(p) => (
        <button type="button" className="btn btn-primary" {...p}>Complete Onboarding</button>
      )}
    >
      {(close) => (
        <div className="ob">
          <div className="ob-head">
            <div>
              <strong>Complete your account setup</strong>
              <p>Verify your account to upgrade to Tier 2. Unlock splitting and get a dedicated account number.</p>
            </div>
            <Ring percent={onboarding.percent} />
          </div>
          <ul className="ob-steps">
            {onboarding.steps.map((s) => (
              <li key={s.key}>
                <div>
                  <strong>{LABEL[s.key] || s.label}</strong>
                  <small>{{ signup: 'Create your PaySplit account', kyc: 'Verify with a government-issued ID', setup: 'Add salary source and set your first rule' }[s.key]}</small>
                </div>
                {s.done ? (
                  <span className="pill pill-success"><Icon name="check" size={12} /> Done</span>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => { close(); navigate(PATH[s.key]); }}>Start</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Popover>
  );
}
