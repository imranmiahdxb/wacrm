import { describe, expect, it } from 'vitest';
import { backfillProgress } from './backfill';

describe('backfillProgress', () => {
  it('keeps going while older messages arrive', () => {
    expect(backfillProgress(null, 'A', 0)).toEqual({ stalls: 0, done: false });
    expect(backfillProgress('A', 'B', 1)).toEqual({ stalls: 0, done: false });
  });
  it('is done after three requests that bring nothing older', () => {
    expect(backfillProgress('A', 'A', 0)).toEqual({ stalls: 1, done: false });
    expect(backfillProgress('A', 'A', 1)).toEqual({ stalls: 2, done: false });
    expect(backfillProgress('A', 'A', 2)).toEqual({ stalls: 3, done: true });
  });
});
