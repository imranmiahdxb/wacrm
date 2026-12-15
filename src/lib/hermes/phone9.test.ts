import { describe, expect, it } from 'vitest';
import { phone9 } from './phone9';
import { toDubaiTimes } from '@/lib/api/v1/respond';

describe('phone9', () => {
  it.each(['+971 50 123 4567', '00971501234567', '0501234567', '971-50-1234567'])('%s', (p) => expect(phone9(p)).toBe('501234567'));
  it('too short', () => expect(phone9('12345')).toBeNull());
});

describe('toDubaiTimes', () => {
  it('rewrites UTC timestamps, leaves everything else', () => {
    expect(toDubaiTimes({ a: '2026-12-15T06:00:00.000Z', b: ['2026-12-15T06:00:00+00:00'], c: 'hello', d: 5, e: null, f: '2026-12-15' }))
      .toEqual({ a: '2026-12-15T10:00:00+04:00', b: ['2026-12-15T10:00:00+04:00'], c: 'hello', d: 5, e: null, f: '2026-12-15' });
  });
});
