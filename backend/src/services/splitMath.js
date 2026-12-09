// Pure functions, no I/O. All amounts are integer kobo; percentages are basis points (10% = 1000).

/** floor(base × bps / 10000) using BigInt so it can never lose precision. */
export const pctOf = (baseKobo, bps) => Number((BigInt(baseKobo) * BigInt(bps)) / 10_000n);

export const formatNaira = (kobo) =>
  `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/**
 * Work out what each rule gets from `baseKobo`.
 *
 * - Rules run in priority order (lowest number first), then oldest first.
 * - fixed → its amount. percent → floor(base × bps / 10000) (rounded DOWN, never up).
 * - A rule that needs more than what is left is marked not-ok and gets nothing
 *   (no partial payments); later, smaller rules can still fit.
 * - Whatever is not allocated (including rounding dust) stays in the user's
 *   salary account as spendable balance.
 *
 * Invariant: allocatedKobo + remainderKobo === baseKobo, always.
 */
export function computeAllocations(baseKobo, rules) {
  const sorted = [...rules].sort(
    (a, b) =>
      a.priority - b.priority ||
      new Date(a.created_at) - new Date(b.created_at) ||
      String(a.id).localeCompare(String(b.id))
  );

  let remaining = baseKobo;
  const items = [];
  for (const rule of sorted) {
    const amountKobo = rule.method === 'fixed' ? rule.value : pctOf(baseKobo, rule.value);
    if (amountKobo <= 0) continue; // e.g. 1% of ₦0.50 rounds to nothing
    if (amountKobo > remaining) {
      items.push({ rule, amountKobo, ok: false, reason: 'Not enough income left for this rule' });
      continue;
    }
    remaining -= amountKobo;
    items.push({ rule, amountKobo, ok: true });
  }
  return { items, allocatedKobo: baseKobo - remaining, remainderKobo: remaining };
}
