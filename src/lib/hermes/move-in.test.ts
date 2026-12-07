import { describe, expect, it } from 'vitest';
import { moveInDate, planMoveIn } from './move-in';

const ctx = { now: new Date('2026-12-07T07:00:00Z'), timezone: 'Asia/Dubai', who: 'Jack', wants: '1BR up to 85k.', askIfMissing: true };

describe('moveInDate', () => {
  it('takes real dates only', () => {
    expect(moveInDate('2027-01-15')).toBe('2027-01-15');
    expect(moveInDate('around 2027-02-30')).toBeNull();
    expect(moveInDate('next month')).toBeNull();
  });
});

describe('planMoveIn', () => {
  it('books 30/14/7-day check-ins at 10:00 Dubai, skipping ones already past', () => {
    const plan = planMoveIn('2027-01-15', [], ctx);
    expect(plan.create.map((c) => [c.key, c.due_at])).toEqual([
      ['movein|2027-01-15|30', '2026-12-16T06:00:00.000Z'],
      ['movein|2027-01-15|14', '2027-01-01T06:00:00.000Z'],
      ['movein|2027-01-15|7', '2027-01-08T06:00:00.000Z'],
    ]);
    expect(planMoveIn('2026-12-20', [], ctx).create.map((c) => c.key)).toEqual(['movein|2026-12-20|7']);
  });
  it('replaces the plan when the date changes, and drops the ask', () => {
    const existing = [
      { id: 'a', plan_key: 'movein|2027-01-15|30', status: 'open' },
      { id: 'b', plan_key: 'movein|ask', status: 'open' },
    ];
    const plan = planMoveIn('2027-02-01', existing, ctx);
    expect(plan.cancel).toEqual(['a', 'b']);
    expect(plan.create).toHaveLength(3);
  });
  it('asks for the date once when there is none', () => {
    expect(planMoveIn(null, [], ctx).create.map((c) => c.title)).toEqual(['Ask Jack their move-in date']);
    expect(planMoveIn(null, [{ id: 'b', plan_key: 'movein|ask', status: 'done' }], ctx).create).toEqual([]);
    expect(planMoveIn(null, [], { ...ctx, askIfMissing: false }).create).toEqual([]);
  });
});
