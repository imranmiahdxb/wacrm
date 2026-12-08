import { describe, expect, it } from 'vitest';
import { parsePromises, promiseDue, promiseSlug, samePromise } from './promises';

describe('promises', () => {
  it('parses and drops junk', () => {
    expect(parsePromises([{ what: 'send La Mer 2 bed options', due: '2026-12-09 18:00', his_words: 'will send tonight' }, { what: 'x' }, 5]))
      .toEqual([{ what: 'send La Mer 2 bed options', due: '2026-12-09 18:00', his_words: 'will send tonight' }]);
    expect(parsePromises([{ what: 'call the owner', due: 'tomorrow' }])[0].due).toBeNull();
  });
  it('matches the same promise worded differently', () => {
    expect(samePromise(promiseSlug('send you the La Mer 2 bed options'), promiseSlug('send La Mer 2 bed options'))).toBe(true);
    expect(samePromise(promiseSlug('check with the owner on price'), promiseSlug('send the contract'))).toBe(false);
  });
  it('due: his time, a day means 10:00, nothing means +3h in working hours', () => {
    const now = new Date('2026-12-08T10:00:00Z'); // 14:00 Dubai
    expect(promiseDue('2026-12-09 18:00', 'Asia/Dubai', now)).toBe('2026-12-09T14:00:00.000Z');
    expect(promiseDue('2026-12-09', 'Asia/Dubai', now)).toBe('2026-12-09T06:00:00.000Z');
    expect(promiseDue(null, 'Asia/Dubai', now)).toBe('2026-12-08T13:00:00.000Z');
    const late = new Date('2026-12-08T17:30:00Z'); // 21:30 Dubai
    expect(promiseDue(null, 'Asia/Dubai', late)).toBe('2026-12-09T06:00:00.000Z');
    expect(promiseDue('2026-12-01', 'Asia/Dubai', now)).toBe(now.toISOString()); // past: due now
  });
});
