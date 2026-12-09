import { naira } from '../api/client.js';
import './SalaryDonut.css';

const R = 72;
const C = 2 * Math.PI * R;

/** Ring showing how the monthly salary is divided: wallets, beneficiaries, what is left. */
export default function SalaryDonut({ baselineKobo, walletsKobo, beneficiariesKobo, remainingKobo, remainingPercent }) {
  const has = !!baselineKobo;
  const parts = has
    ? [
        { v: walletsKobo, cls: 'dn-wallets' },
        { v: beneficiariesKobo, cls: 'dn-bene' },
      ]
    : [];

  let offset = 0;
  const arcs = parts
    .filter((p) => p.v > 0)
    .map((p) => {
      const len = Math.max(0, (Math.min(p.v, baselineKobo) / baselineKobo) * C - 3); // 3px gap
      const arc = { ...p, len, offset };
      offset += (Math.min(p.v, baselineKobo) / baselineKobo) * C;
      return arc;
    });

  return (
    <div className="dn">
      <svg viewBox="0 0 180 180" width="190" height="190" role="img" aria-label={has ? `${remainingPercent}% of salary left unallocated` : 'Salary partition (no salary set)'}>
        <circle cx="90" cy="90" r={R} className="dn-track" />
        {arcs.map((a) => (
          <circle key={a.cls} cx="90" cy="90" r={R} className={`dn-arc ${a.cls}`} strokeDasharray={`${a.len} ${C - a.len}`} strokeDashoffset={-a.offset} transform="rotate(-90 90 90)" />
        ))}
      </svg>
      <div className="dn-center">
        <small>Salary Remaining</small>
        <strong>{has ? naira(remainingKobo) : '₦0'}</strong>
        {has && <span className="dn-left">{remainingPercent}% Left</span>}
      </div>
    </div>
  );
}
