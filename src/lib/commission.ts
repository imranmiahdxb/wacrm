/**
 * What Imran actually earns on a deal.
 *  - A typed override on the deal always wins (the odd deal with a different split).
 *  - Otherwise pct of the value, but never less than the pipeline's minimum
 *    (Leasing: 5% of the rent, flat AED 5,000 when the rent is under 100k).
 */
export type CommissionRule = { pct: number; min?: number | null };

export function dealCommission(
  value: number | string | null | undefined,
  rule: CommissionRule | null | undefined,
  override?: number | string | null,
): number {
  if (override !== null && override !== undefined && override !== '' && Number.isFinite(Number(override))) return Number(override);
  const v = Number(value ?? 0);
  if (!rule?.pct || !(v > 0)) return 0;
  return Math.max((v * Number(rule.pct)) / 100, Number(rule.min ?? 0));
}

export function ruleOf(p: { commission_pct?: number | string | null; commission_min?: number | string | null } | null | undefined, fallbackPct = 0): CommissionRule | null {
  const pct = Number(p?.commission_pct ?? fallbackPct);
  return pct ? { pct, min: p?.commission_min == null ? null : Number(p.commission_min) } : null;
}
