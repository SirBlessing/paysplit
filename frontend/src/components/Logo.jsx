// PaySplit mark: a rounded square split by a diagonal line.
export function LogoMark({ size = 28, variant = 'brand' }) {
  const fill = variant === 'dark' ? '#0b0f14' : '#38a9f5';
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="9" fill={fill} />
      <path d="M9 23 23 9" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export default function Logo({ light = false, size = 28 }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, fontWeight: 600, fontSize: 16, color: light ? '#fff' : 'var(--ink)' }}>
      <LogoMark size={size} />
      <span>Paysplit</span>
    </span>
  );
}
