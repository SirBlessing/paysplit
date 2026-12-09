// All dates are shown in Nigerian time (Lagos), whatever the visitor's computer is set to.
const TZ = 'Africa/Lagos';

const parts = (date, opts) =>
  Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, ...opts }).formatToParts(new Date(date)).map((p) => [p.type, p.value]));

const ordinal = (n) => {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
};

/** Nov 21, 2025 */
export const fmtDate = (d) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(d));

/** Oct 25, 2026 at 08:00 AM */
export const fmtDateTime = (d) => {
  const p = parts(d, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
  return `${p.month} ${p.day}, ${p.year} at ${p.hour}:${p.minute} ${p.dayPeriod}`;
};

/** Saturday, December 5th, 2026 */
export const fmtLongDate = (d = new Date()) => {
  const p = parts(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  return `${p.weekday}, ${p.month} ${ordinal(Number(p.day))}, ${p.year}`;
};

export const greeting = (d = new Date()) => {
  const hour = Number(parts(d, { hour: 'numeric', hour12: false }).hour) % 24;
  return hour < 12 ? 'Good Morning' : hour < 17 ? 'Good Afternoon' : 'Good Evening';
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-06' -> 'Jun 26' */
export const fmtMonthKey = (key) => {
  const [y, m] = key.split('-');
  return `${MONTHS[Number(m) - 1]} ${y.slice(2)}`;
};

/** '2026-11-25' -> 'Nov 25, 2026' (a plain calendar date: no timezone maths) */
export const fmtCalendarDate = (ymd) => {
  if (!ymd) return '-';
  const [y, m, d] = ymd.split('-');
  return `${MONTHS[Number(m) - 1]} ${Number(d)}, ${y}`;
};

/** 2 minutes ago, 3 hours ago, Nov 21 */
export const timeAgo = (d) => {
  const s = Math.max(0, (Date.now() - new Date(d).getTime()) / 1000);
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
  return fmtDate(d);
};

/** Short money for chart axes: ₦65k, ₦1.5M */
export const compactNaira = (kobo) => {
  const n = Math.abs(kobo) / 100;
  const sign = kobo < 0 ? '-' : '';
  if (n >= 1e9) return `${sign}₦${+(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${sign}₦${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${sign}₦${+(n / 1e3).toFixed(1)}k`;
  return `${sign}₦${n}`;
};

export const initials = (first = '', last = '') => `${first[0] || ''}${last[0] || ''}`.toUpperCase() || '?';
