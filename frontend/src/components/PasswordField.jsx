import { useState } from 'react';
import { Field, describedBy } from './forms.jsx';
import Icon from './icons.jsx';

// Same rules as the server, so people see the problem before sending.
export const passwordIssue = (p) =>
  p.length < 8 ? 'Use at least 8 characters.' : !/[A-Za-z]/.test(p) ? 'Include at least one letter.' : !/[0-9]/.test(p) ? 'Include at least one number.' : '';

/** Password input with a show/hide button. */
export default function PasswordField({ id, label, value, onChange, error, hint, autoComplete, placeholder, maxLength = 128 }) {
  const [shown, setShown] = useState(false);
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <div className="input-wrap">
        <input
          id={id}
          className="input"
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          maxLength={maxLength}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy(id, error, hint)}
        />
        <button type="button" className="icon-btn" onClick={() => setShown((s) => !s)} aria-label={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`} aria-pressed={shown}>
          <Icon name={shown ? 'eyeOff' : 'eye'} size={18} />
        </button>
      </div>
    </Field>
  );
}
