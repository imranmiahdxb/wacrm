import { describe, expect, it } from 'vitest';
import { fallbackDraft, firstName, needsChase, silenceLimitDays, withinServiceWindow } from './followup';

const now = new Date('2026-12-10T08:00:00Z');

describe('needsChase', () => {
  it('chases a hot lead after 2 silent days', () => {
    expect(needsChase({ lastMessageAt: '2026-12-08T07:00:00Z', lastInboundAt: '2026-12-07T10:00:00Z', temperature: 'hot', now })).toBe(true);
    expect(needsChase({ lastMessageAt: '2026-12-09T07:00:00Z', lastInboundAt: '2026-12-07T10:00:00Z', temperature: 'hot', now })).toBe(false);
  });
  it('waits a week for warm and unknown leads', () => {
    expect(needsChase({ lastMessageAt: '2026-12-05T07:00:00Z', lastInboundAt: null, temperature: null, now })).toBe(false);
    expect(needsChase({ lastMessageAt: '2026-12-02T07:00:00Z', lastInboundAt: null, temperature: 'warm', now })).toBe(true);
  });
  it('never chases when the client spoke last', () => {
    expect(needsChase({ lastMessageAt: '2026-11-01T07:00:00Z', lastInboundAt: '2026-11-01T07:00:00Z', temperature: 'hot', now })).toBe(false);
  });
  it('limits by temperature', () => {
    expect([silenceLimitDays('hot'), silenceLimitDays('warm'), silenceLimitDays('nurture'), silenceLimitDays(null)]).toEqual([2, 7, 30, 7]);
  });
});

describe('withinServiceWindow', () => {
  it('is open for 24 hours after their last message', () => {
    expect(withinServiceWindow('2026-12-09T09:00:00Z', now)).toBe(true);
    expect(withinServiceWindow('2026-12-09T07:00:00Z', now)).toBe(false);
    expect(withinServiceWindow(null, now)).toBe(false);
  });
});

describe('drafts', () => {
  it('uses a real first name, not a unit label', () => {
    expect(firstName('Dana 1601 St Regis')).toBe('Dana');
    expect(firstName('+971 50 123 4567')).toBe('there');
    expect(fallbackDraft(null)).toContain('Hi there,');
  });
});
