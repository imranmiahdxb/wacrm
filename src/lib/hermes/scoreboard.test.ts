import { describe, expect, it } from 'vitest';
import { monthLine, periodStarts, weekPlanText, type Score } from './scoreboard';

describe('periodStarts', () => {
  it('weeks start Monday 00:00 Dubai, months on the 1st', () => {
    const p = periodStarts(new Date('2026-12-08T06:00:00Z'), 'Asia/Dubai'); // Tue 8 Dec, 10:00
    expect(new Date(p.week).toISOString()).toBe('2026-12-06T20:00:00.000Z'); // Mon 7 Dec 00:00 +04
    expect(new Date(p.month).toISOString()).toBe('2026-11-30T20:00:00.000Z');
  });
});

describe('texts', () => {
  const s: Score = { target: 60000, monthWon: 15000, monthPct: 25, weekViewings: 4, weekOffers: 2, weekWon: 1, weekCommission: 11500, openCommission: 48000, topDeals: [{ who: 'Reece', stage: 'Offer', commission: 9000 }], nextWeekViewings: 3 };
  it('shows progress against the target', () => {
    expect(monthLine(s)).toBe('🎯 Month: AED 15,000 of AED 60,000 (25%)');
    expect(monthLine({ ...s, target: null })).toBe('🎯 Month: AED 15,000 commission won');
  });
  it('plans the week', () => {
    const w = weekPlanText(s);
    expect(w).toContain('Last week: 4 viewings · 2 offers · 1 won (AED 11,500)');
    expect(w).toContain('AED 45,000 to go');
    expect(w).toContain('Reece (Offer, AED 9,000)');
  });
});
