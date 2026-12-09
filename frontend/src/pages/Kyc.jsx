import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { Field, Segmented, SelectField, describedBy } from '../components/forms.jsx';
import Icon from '../components/icons.jsx';
import Modal from '../components/Modal.jsx';
import PageHeader from '../components/PageHeader.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import './Kyc.css';

const STEPS = ['Profile Basics', 'Identity Verification', 'Biometrics Liveness'];
const SIDE_NOTE = [
  'We’ll use this number for verification and messages about your account.',
  'Your ID number is encrypted in transit and is never stored in full or logged.',
  'Your photo is checked against the photo on your ID. We do not keep it.',
];

// Local part of a Nigerian number (no +234, no leading 0), which is what the field shows.
const localPhone = (p = '') => String(p).replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '').slice(0, 10);
const groupPhone = (d) => [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join(' ');

export default function Kyc() {
  const navigate = useNavigate();
  const { refresh } = useAuth();

  const [step, setStep] = useState(0);
  const [booting, setBooting] = useState(true);
  const [approved, setApproved] = useState(false);

  const [country, setCountry] = useState('Nigeria');
  const [phone, setPhone] = useState('');
  const [method, setMethod] = useState('bvn');
  const [idNumber, setIdNumber] = useState(''); // memory only: never written to storage
  const [touched, setTouched] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); // form-level message
  const [fieldErr, setFieldErr] = useState({}); // server field errors

  // Resume where the user left off (and skip straight to "approved" if already verified).
  useEffect(() => {
    let alive = true;
    api
      .get('/kyc/status')
      .then((s) => {
        if (!alive) return;
        if (s.kycStatus === 'verified') return setApproved(true);
        if (s.country) setCountry(s.country);
        if (s.phone) {
          setPhone(localPhone(s.phone));
          setStep(1); // profile already saved
        }
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setBooting(false));
    return () => { alive = false; };
  }, []);

  const phoneOk = /^[789]\d{9}$/.test(phone);
  const idOk = /^\d{11}$/.test(idNumber);

  const saveProfile = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (!phoneOk || busy) return;
    setBusy(true);
    setError('');
    setFieldErr({});
    try {
      await api.post('/kyc/profile', { country, phone: `+234${phone}` });
      setTouched(false);
      setStep(1);
    } catch (err) {
      setFieldErr({ phone: err.field?.('phone') });
      setError(err.field?.('phone') || err.field?.('country') ? '' : err.message);
    } finally {
      setBusy(false);
    }
  };

  const continueIdentity = (e) => {
    e.preventDefault();
    setTouched(true);
    if (!idOk) return;
    setTouched(false);
    setError('');
    setStep(2);
  };

  const submitSelfie = useCallback(
    async (selfie) => {
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        await api.post('/kyc/verify', { method, number: idNumber, selfie });
        setIdNumber(''); // no longer needed in memory
        await refresh(); // so user.kycStatus becomes 'verified' everywhere
        setApproved(true);
      } catch (err) {
        setError(err.field?.('selfie') || err.field?.('number') || err.message);
        // The photo did not match the ID: send them back to re-check the number.
        if (err.details?.step === 'identity') setStep(1);
      } finally {
        setBusy(false);
      }
    },
    [busy, method, idNumber, refresh]
  );

  const goBack = () => { setError(''); setTouched(false); setStep((s) => Math.max(0, s - 1)); };

  if (booting) return <div className="page"><div className="skeleton" style={{ height: 460 }} aria-busy="true" aria-label="Loading verification" /></div>;

  const note = SIDE_NOTE[approved ? 2 : step];

  return (
    <div className="page">
      <PageHeader title="Complete KYC" crumbs={[['Dashboard', '/dashboard'], ['Onboarding']]} />

      <div className="kyc-shell">
        <aside className="kyc-side" aria-label="Verification progress">
          <div className="kyc-badge" aria-hidden="true"><Icon name="user" size={40} /></div>
          <ol className="kyc-steps">
            {STEPS.map((label, i) => {
              const state = approved || i < step ? 'done' : i === step ? 'current' : 'todo';
              return (
                <li key={label} className={`kyc-step is-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
                  <span className="kyc-dot" aria-hidden="true">{state !== 'todo' && <Icon name="check" size={14} />}</span>
                  {label}
                  <span className="sr-only">{state === 'done' ? ' (completed)' : state === 'current' ? ' (current step)' : ''}</span>
                </li>
              );
            })}
          </ol>
          <p className="kyc-side-note">{note}</p>
        </aside>

        <section className="kyc-main">
          <div className="kyc-nav">
            <button type="button" className="kyc-nav-btn" onClick={goBack} disabled={step === 0 || busy}>
              <Icon name="chevronRight" size={14} style={{ transform: 'rotate(180deg)' }} /> Previous
            </button>
            <button type="button" className="kyc-nav-btn kyc-skip" onClick={() => navigate('/dashboard')} disabled={busy}>
              Skip step <Icon name="chevronRight" size={14} />
            </button>
          </div>

          <div className="kyc-card">
            {step === 0 && (
              <form onSubmit={saveProfile} noValidate>
                <h2>Profile Basics</h2>
                <p className="kyc-sub">Select your operating region and default currency for salary processing.</p>
                <div className="kyc-fields">
                  <SelectField id="kyc-country" label="Country" value={country} onChange={setCountry}>
                    <option value="Nigeria">Nigeria</option>
                  </SelectField>
                  <Field id="kyc-phone" label="Mobile Phone Number" error={fieldErr.phone || (touched && !phoneOk ? 'Enter a valid Nigerian mobile number, e.g. 803 456 7890.' : '')}>
                    <div className="kyc-phone">
                      <span className="kyc-prefix" aria-hidden="true">+234</span>
                      <input
                        id="kyc-phone"
                        className="input"
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        placeholder="803 456 7890"
                        value={groupPhone(phone)}
                        onChange={(e) => { setPhone(localPhone(e.target.value)); setFieldErr({}); }}
                        aria-invalid={(touched && !phoneOk) || fieldErr.phone ? 'true' : undefined}
                        aria-describedby={describedBy('kyc-phone', touched && !phoneOk)}
                      />
                    </div>
                  </Field>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary btn-block kyc-cta" disabled={busy}>
                  {busy ? <span className="spinner" aria-label="Saving" /> : 'Continue'}
                </button>
              </form>
            )}

            {step === 1 && (
              <form onSubmit={continueIdentity} noValidate>
                <h2>Select Verification Region</h2>
                <p className="kyc-sub">Provide government identification credentials corresponding to your country.</p>

                <div className="kyc-regions">
                  <label className="kyc-region is-on">
                    <span><strong>Nigeria Identity</strong><small>BVN + NIN</small></span>
                    <input type="radio" name="region" checked readOnly />
                  </label>
                  <label className="kyc-region is-off">
                    <span><strong>International ID</strong><small>Coming soon</small></span>
                    <input type="radio" name="region" disabled />
                  </label>
                </div>

                <div className="kyc-fields">
                  <div className="field">
                    <span className="field-label" id="kyc-method-label">Select Identity Verification Method *</span>
                    <Segmented label="Identity verification method" value={method} onChange={(m) => { setMethod(m); setTouched(false); }} options={[['bvn', 'Bank Verification Number (BVN)'], ['nin', 'National ID (NIN)']]} />
                  </div>
                  <Field
                    id="kyc-id"
                    label={`${method.toUpperCase()} number`}
                    error={touched && !idOk ? `${method.toUpperCase()} must be exactly 11 digits.` : ''}
                    hint={`${method === 'bvn' ? 'Dial *565*0# on your registered mobile number to check your BVN. ' : ''}Your identifier is encrypted in transit and is never logged in plaintext.`}
                  >
                    <input
                      id="kyc-id"
                      className="input"
                      inputMode="numeric"
                      autoComplete="off"
                      spellCheck="false"
                      maxLength={11}
                      placeholder={method === 'bvn' ? 'e.g., 22234918239' : 'e.g., 12345678901'}
                      value={idNumber}
                      onChange={(e) => setIdNumber(e.target.value.replace(/\D/g, '').slice(0, 11))}
                      aria-invalid={touched && !idOk ? 'true' : undefined}
                      aria-describedby={describedBy('kyc-id', touched && !idOk, true)}
                    />
                  </Field>
                </div>
                {error && <p className="form-error" role="alert">{error}</p>}
                <button type="submit" className="btn btn-primary btn-block kyc-cta">Continue</button>
              </form>
            )}

            {step === 2 && <LivenessStep busy={busy} error={error} onCapture={submitSelfie} onClearError={() => setError('')} />}
          </div>
        </section>
      </div>

      {approved && (
        <Modal size="sm" dismissable={false} titleId="kyc-ok-title">
          <div className="kyc-modal">
            <div className="kyc-modal-badge" aria-hidden="true"><Icon name="check" size={34} /></div>
            <h2 id="kyc-ok-title">Identity Approved</h2>
            <p>Your {method.toUpperCase()} and liveness check have been authenticated by the provider.</p>
            <button type="button" className="btn btn-primary btn-block" onClick={() => navigate('/dashboard', { replace: true })}>
              Continue to Setup Checklist
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ───────── Step 3: camera + capture ───────── */

function LivenessStep({ busy, error, onCapture, onClearError }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [cam, setCam] = useState('starting'); // starting | live | denied | unsupported | error

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const start = useCallback(async () => {
    stop();
    if (!navigator.mediaDevices?.getUserMedia) return setCam('unsupported');
    setCam('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } }, audio: false });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCam('live');
    } catch (err) {
      setCam(err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'denied' : 'error');
    }
  }, [stop]);

  useEffect(() => {
    start();
    return stop; // always release the camera when leaving the step
  }, [start, stop]);

  const takeShot = () => {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    // Centre-square crop capped at 640px keeps the JPEG well under the server's 2 MB limit.
    const side = Math.min(v.videoWidth, v.videoHeight);
    const out = Math.min(side, 640);
    const c = document.createElement('canvas');
    c.width = c.height = out;
    c.getContext('2d').drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, out, out);
    onClearError();
    onCapture(c.toDataURL('image/jpeg', 0.85)); // backend strips the data: prefix
  };

  const problem = {
    denied: 'Camera access is blocked. Allow the camera in your browser’s site settings, then try again.',
    unsupported: 'This browser can’t access a camera. Use an up-to-date browser over HTTPS.',
    error: 'We couldn’t start your camera. Make sure no other app is using it.',
  }[cam];

  return (
    <div>
      <h2>Biometric Liveness Verification</h2>
      <p className="kyc-sub">Ensure you are in good lighting. Look directly into the camera frame.</p>

      <div className="kyc-stage">
        <video ref={videoRef} className="kyc-video" playsInline muted aria-label="Live camera preview" />
        <div className={`kyc-oval${error ? ' is-error' : ''}`} aria-hidden="true" />
        {(cam === 'starting' || busy) && (
          <div className="kyc-overlay" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>{busy ? 'Verifying your identity…' : 'Starting camera…'}</span>
          </div>
        )}
      </div>
      <p className="kyc-caption">Position your face inside the oval</p>

      {problem && <p className="form-error" role="alert">{problem} <button type="button" className="link-btn" onClick={start}>Try again</button></p>}
      {error && <p className="form-error" role="alert">{error}</p>}

      <button type="button" className="btn btn-primary btn-block kyc-cta" onClick={takeShot} disabled={cam !== 'live' || busy}>
        {error ? 'Retake shot' : 'Take shot'}
      </button>
    </div>
  );
}
