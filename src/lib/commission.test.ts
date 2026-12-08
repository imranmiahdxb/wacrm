import { describe, expect, it } from 'vitest';
import { dealCommission, ruleOf } from './commission';

const leasing = { pct: 5, min: 5000 };
describe('dealCommission', () => {
  it('flat 5k under 100k', () => {
    expect(dealCommission(70000, leasing)).toBe(5000);
    expect(dealCommission(99999, leasing)).toBe(5000);
  });
  it('5% from 100k up', () => {
    expect(dealCommission(100000, leasing)).toBe(5000);
    expect(dealCommission(260000, leasing)).toBe(13000);
  });
  it('override wins, including 0', () => {
    expect(dealCommission(70000, leasing, 3500)).toBe(3500);
    expect(dealCommission(260000, leasing, '0')).toBe(0);
  });
  it('no value, no commission', () => {
    expect(dealCommission(0, leasing)).toBe(0);
    expect(dealCommission(null, leasing)).toBe(0);
  });
  it('ruleOf', () => {
    expect(ruleOf({ commission_pct: 5, commission_min: 5000 })).toEqual(leasing);
    expect(ruleOf({ commission_pct: null }, 2)).toEqual({ pct: 2, min: null });
    expect(ruleOf(null)).toBeNull();
  });
});
