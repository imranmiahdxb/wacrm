import { describe, expect, it } from 'vitest';
import { dueSteps } from './aftercare';

describe('aftercare', () => {
  const now = new Date('2026-12-08T08:00:00Z');
  const ago = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();
  it('day 1 thank-you, then day 14 and 30', () => {
    expect(dueSteps(ago(1.2), now, new Set()).map((s) => s.key)).toEqual(['d1']);
    expect(dueSteps(ago(15), now, new Set()).map((s) => s.key)).toEqual(['d14']);
    expect(dueSteps(ago(31), now, new Set(['d14'])).map((s) => s.key)).toEqual(['d30']);
  });
  it('renewal talk with both at day 275', () => {
    expect(dueSteps(ago(276), now, new Set()).map((s) => s.key)).toEqual(['renew-owner', 'renew-tenant']);
  });
  it('never twice, never back-filled', () => {
    expect(dueSteps(ago(1.5), now, new Set(['d1']))).toEqual([]);
    expect(dueSteps(ago(60), now, new Set())).toEqual([]);
  });
});
