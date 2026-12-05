import { describe, expect, it } from 'vitest';
import { remainingBudget, worthClassifying } from './market-store';

describe('worthClassifying', () => {
  it('skips chit-chat and keeps property posts', () => {
    expect(worthClassifying('Good morning everyone 🌞')).toBe(false);
    expect(worthClassifying('Urgent sale 2BR Burj Crown 1.9M vacant, call me')).toBe(true);
    expect(worthClassifying('Client looking for 1 bed in Downtown, budget 170k')).toBe(true);
  });
});

describe('remainingBudget', () => {
  it('never goes negative', () => {
    expect(remainingBudget(300, 120)).toBe(180);
    expect(remainingBudget(300, 450)).toBe(0);
  });
});
