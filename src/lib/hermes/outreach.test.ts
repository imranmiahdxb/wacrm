import { describe, expect, it } from 'vitest';
import { draftMessage, firstName, mentionsCompany, nextSendAt, quotas, rampTarget } from './outreach';

describe('ramp and mix', () => {
  it('10 → 20 → 30', () => {
    expect(rampTarget(null, '2026-12-15')).toBe(10);
    expect(rampTarget('2026-12-15', '2026-12-21')).toBe(10);
    expect(rampTarget('2026-12-15', '2026-12-22')).toBe(20);
    expect(rampTarget('2026-12-15', '2026-12-29')).toBe(30);
  });
  it('10/10/5/5 at 30, scaled down and still adding up', () => {
    expect(quotas(30)).toEqual({ regis_crown: 10, expired: 10, renewal: 5, revival: 5 });
    for (const t of [10, 20]) expect(Object.values(quotas(t)).reduce((a, b) => a + b, 0)).toBe(t);
  });
});

describe('drafts', () => {
  it('personal and never names the company', () => {
    for (const category of ['regis_crown', 'expired', 'renewal', 'revival'] as const) for (const seed of [0, 1]) {
      const m = draftMessage({ category, name: 'ahmed khan', building: 'St. Regis Residences', unit: '2304', renewal_date: '2027-03-01', seed });
      expect(m).toMatch(/^Hi Ahmed/);
      expect(m).toContain('2304');
      expect(mentionsCompany(m)).toBe(false);
    }
  });
  it('first names', () => { expect(firstName('MR JOHN')).toBe('John'); expect(firstName('john smith')).toBe('John'); expect(firstName('+971 50')).toBeNull(); });
  it('spots White & Co', () => { expect(mentionsCompany('from White & Co')).toBe(true); expect(mentionsCompany('white and co real estate')).toBe(true); });
});

describe('pace', () => {
  it('2–5 minutes after the last queued send', () => {
    const now = Date.parse('2026-12-15T05:00:00Z');
    expect(nextSendAt(null, now, 0)).toBe(now + 20_000);
    expect(nextSendAt(now + 60_000, now, 0)).toBe(now + 60_000 + 120_000);
    expect(nextSendAt(now + 60_000, now, 0.999) - (now + 60_000)).toBeLessThanOrEqual(300_000);
  });
});
