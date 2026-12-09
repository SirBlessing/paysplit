import { useEffect, useState } from 'react';
import Icon from './icons.jsx';
import './forms.css';

/** Label + control + error, wired for screen readers. `children` is the control (use `id` on it). */
export function Field({ id, label, error, hint, children }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && !error && <p className="field-hint" id={`${id}-hint`}>{hint}</p>}
      {error && <p className="field-error" id={`${id}-error`} role="alert">{error}</p>}
    </div>
  );
}

export const describedBy = (id, error, hint) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined);

export function TextField({ id, label, error, hint, value, onChange, ...rest }) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <input id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, hint)} {...rest} />
    </Field>
  );
}

export function SelectField({ id, label, error, hint, value, onChange, children, ...rest }) {
  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <span className="select-field">
        <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy(id, error, hint)} {...rest}>
          {children}
        </select>
        <Icon name="chevronDown" size={16} />
      </span>
    </Field>
  );
}

/** "1,500,000.50" -> 150000050 kobo. Returns null for empty/invalid. Uses string maths (no float errors). */
export function parseNairaToKobo(text) {
  const clean = String(text).replace(/[,\s₦]/g, '');
  if (!/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0') || 0);
}

/** Keep only what a naira amount can contain: digits, commas, and one decimal point with at most 2 decimals. */
export function cleanMoneyInput(raw) {
  const t = String(raw).replace(/[^\d.,]/g, '');
  const dot = t.indexOf('.');
  if (dot === -1) return t.replace(/,/g, '').slice(0, 12); // whole naira only
  const whole = t.slice(0, dot).replace(/,/g, '').slice(0, 12) || '0'; // ".5" becomes "0.5"
  const frac = t.slice(dot + 1).replace(/[^\d]/g, '').slice(0, 2);
  return `${whole}.${frac}`;
}

/** Naira amount input. `value` and `onChange` use integer kobo (null when empty or invalid). */
export function MoneyField({ id, label, error, hint, value, onChange, placeholder = 'e.g. 30,000', disabled }) {
  const [text, setText] = useState(value ? String(value / 100) : '');
  // keep the box in sync when the parent resets the value (e.g. a "no target" checkbox)
  useEffect(() => {
    if (value === null && text !== '' && parseNairaToKobo(text) !== null) setText('');
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Field id={id} label={label} error={error} hint={hint}>
      <div className="money-wrap">
        <span className="money-sign" aria-hidden="true">₦</span>
        <input
          id={id}
          className="input money-input"
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          disabled={disabled}
          value={text}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={describedBy(id, error, hint)}
          onChange={(e) => {
            const cleaned = cleanMoneyInput(e.target.value); // letters and symbols never get into the box
            setText(cleaned);
            onChange(parseNairaToKobo(cleaned));
          }}
          onBlur={() => {
            const k = parseNairaToKobo(text);
            if (k !== null) setText((k / 100).toLocaleString('en-NG', { minimumFractionDigits: k % 100 ? 2 : 0 }));
          }}
        />
      </div>
    </Field>
  );
}

/** Two or more mutually exclusive choices shown as a pill group (radio semantics). */
export function Segmented({ label, value, onChange, options }) {
  return (
    <div role="radiogroup" aria-label={label} className="segmented">
      {options.map(([key, text]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} className={value === key ? 'on' : ''} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Big selectable cards (e.g. "Move to Wallet" / "Send to Beneficiary"). */
export function ChoiceCards({ label, value, onChange, options }) {
  return (
    <div role="radiogroup" aria-label={label} className="choice-cards">
      {options.map(([key, title, sub, icon]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} className={`choice${value === key ? ' on' : ''}`} onClick={() => onChange(key)}>
          <span className="choice-ico"><Icon name={icon} size={18} /></span>
          <span className="choice-text"><strong>{title}</strong><small>{sub}</small></span>
          <span className="choice-dot" aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
