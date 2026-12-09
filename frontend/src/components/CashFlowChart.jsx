import { useEffect, useRef, useState } from 'react';
import { naira } from '../api/client.js';
import { compactNaira, fmtMonthKey } from '../utils/format.js';
import './CashFlowChart.css';

function useWidth(ref, fallback = 640) {
  const [w, setW] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    setW(ref.current.clientWidth || fallback);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width) || fallback));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [ref, fallback]);
  return w;
}

// Round the axis maximum up to a friendly number (1, 2, 2.5, 5 x 10^n naira).
const niceMax = (kobo) => {
  const n = Math.max(kobo / 100, 1);
  const mag = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= n) return m * mag * 100;
  return 10 * mag * 100;
};

/**
 * Bars above the line = money moved into wallets, bars below = money sent to recipients.
 * data: [{ month: '2026-06', walletsKobo, beneficiariesKobo }]
 */
export default function CashFlowChart({ data }) {
  const wrap = useRef(null);
  const width = useWidth(wrap);
  const [active, setActive] = useState(null);

  const H = 300;
  const m = { t: 14, r: 12, b: 34, l: 58 };
  const innerW = Math.max(width - m.l - m.r, 120);
  const innerH = H - m.t - m.b;
  const peak = Math.max(0, ...data.flatMap((d) => [d.walletsKobo, d.beneficiariesKobo]));
  const empty = peak === 0;
  const max = empty ? 10_000_000 : niceMax(peak);
  const y = (v) => m.t + innerH / 2 - (v / max) * (innerH / 2);
  const step = innerW / data.length;
  const bw = Math.max(8, Math.min(30, step * 0.4));
  const ticks = [max, max / 2, 0, -max / 2, -max];
  const cx = (i) => m.l + step * (i + 0.5);

  const a = active !== null ? data[active] : null;

  return (
    <div className="cf" ref={wrap} onMouseLeave={() => setActive(null)}>
      <svg width={width} height={H} role="img" aria-label="Bar chart of money moved into wallets and sent to recipients each month" focusable="false">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.l} x2={width - m.r} y1={y(t)} y2={y(t)} className={t === 0 ? 'cf-zero' : 'cf-grid'} />
            <text x={m.l - 10} y={y(t)} dy="0.32em" textAnchor="end" className="cf-axis">{compactNaira(t)}</text>
          </g>
        ))}
        {data.map((d, i) => (
          <g key={d.month}>
            {active === i && <rect x={cx(i) - step / 2 + 2} y={m.t} width={step - 4} height={innerH} rx="8" className="cf-hover" />}
            {d.walletsKobo > 0 && <rect x={cx(i) - bw / 2} y={y(d.walletsKobo)} width={bw} height={y(0) - y(d.walletsKobo)} rx="4" className="cf-wallets" />}
            {d.beneficiariesKobo > 0 && <rect x={cx(i) - bw / 2} y={y(0)} width={bw} height={y(-d.beneficiariesKobo) - y(0)} rx="4" className="cf-bene" />}
            <text x={cx(i)} y={H - 10} textAnchor="middle" className="cf-axis">{fmtMonthKey(d.month)}</text>
            <rect
              x={cx(i) - step / 2}
              y={m.t}
              width={step}
              height={innerH}
              fill="transparent"
              tabIndex={0}
              aria-label={`${fmtMonthKey(d.month)}: wallets ${naira(d.walletsKobo)}, beneficiaries ${naira(d.beneficiariesKobo)}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          </g>
        ))}
      </svg>

      {empty && <p className="cf-empty">No split activity yet. Your first split will show up here.</p>}

      {a && (
        <div className="cf-tip" style={{ left: Math.min(Math.max(cx(active), 90), width - 90), top: m.t + 6 }} role="status">
          <strong>{fmtMonthKey(a.month)}</strong>
          <span><i className="dot dot-blue" /> Wallets <b>+{naira(a.walletsKobo)}</b></span>
          <span><i className="dot dot-ink" /> Beneficiaries <b>−{naira(a.beneficiariesKobo)}</b></span>
        </div>
      )}

      <table className="sr-only">
        <caption>Money moved each month</caption>
        <thead><tr><th>Month</th><th>To wallets</th><th>To beneficiaries</th></tr></thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.month}><td>{fmtMonthKey(d.month)}</td><td>{naira(d.walletsKobo)}</td><td>{naira(d.beneficiariesKobo)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
