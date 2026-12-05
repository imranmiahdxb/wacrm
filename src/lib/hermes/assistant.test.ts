import { describe, expect, it } from 'vitest';
import { samePhone } from './assistant';

describe('samePhone', () => {
  it('matches the same number in different formats', () => {
    expect(samePhone('+971 58 537 0247', '971585370247')).toBe(true);
    expect(samePhone('00971585370247', '+971585370247')).toBe(true);
  });
  it('rejects different, empty or too-short numbers', () => {
    expect(samePhone('+971585370247', '+971585370248')).toBe(false);
    expect(samePhone(null, '+971585370247')).toBe(false);
    expect(samePhone('123', '123')).toBe(false);
  });
});
