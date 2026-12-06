import { describe, expect, it } from 'vitest';
import { fitToHours, inHours, localMinutes, median, pickDelayMs, replyDelays, scheduleReplyAt, MAX_DELAY_MS, MIN_DELAY_MS } from './human-timing';
import { checkClaim, type SendingSettings } from './reply-outbox';

const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length];
};

describe('replyDelays', () => {
  it('measures from his first unanswered client message to his reply', () => {
    const rows = [
      { conversation_id: 'a', sender_type: 'customer', created_at: '2026-12-06T10:00:00Z' },
      { conversation_id: 'a', sender_type: 'customer', created_at: '2026-12-06T10:01:00Z' },
      { conversation_id: 'a', sender_type: 'agent', created_at: '2026-12-06T10:05:00Z' },
      { conversation_id: 'b', sender_type: 'customer', created_at: '2026-12-06T09:00:00Z' },
      { conversation_id: 'b', sender_type: 'agent', created_at: '2026-12-06T18:00:00Z' }, // 9h later: not a reply pace
      { conversation_id: 'c', sender_type: 'agent', created_at: '2026-12-06T09:00:00Z' }, // he wrote first
    ];
    expect(replyDelays(rows)).toEqual([5 * 60_000]);
  });
  it('median', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
  });
});

describe('pickDelayMs', () => {
  it('uses his own delays once there are enough', () => {
    const his = [120_000, 180_000, 240_000, 300_000, 360_000];
    // picks index 0 (120s), jitter 0.85 + 0.5*0.3 = 1.0, plus typing for 35 chars (10s)
    expect(pickDelayMs(his, 35, seq(0, 0.5))).toBe(130_000);
  });
  it('defaults to 2–8 minutes before it has learned', () => {
    expect(pickDelayMs([], 0, () => 0)).toBe(120_000);
    expect(pickDelayMs([], 0, () => 1)).toBe(480_000);
  });
  it('never instant, never absurdly late', () => {
    expect(pickDelayMs([1000, 1000, 1000, 1000, 1000], 0, () => 0)).toBeGreaterThanOrEqual(MIN_DELAY_MS);
    expect(pickDelayMs(Array(5).fill(2 * 3600_000), 100_000, () => 0.999)).toBe(MAX_DELAY_MS);
  });
});

describe('reply hours (Dubai)', () => {
  const tz = 'Asia/Dubai';
  it('reads local time', () => {
    expect(localMinutes(new Date('2026-12-06T05:00:00Z'), tz)).toBe(9 * 60);
  });
  it('knows inside and outside', () => {
    expect(inHours(new Date('2026-12-06T05:00:00Z'), tz, '08:30', '22:30')).toBe(true); // 09:00
    expect(inHours(new Date('2026-12-06T22:00:00Z'), tz, '08:30', '22:30')).toBe(false); // 02:00
    expect(inHours(new Date('2026-12-06T22:00:00Z'), tz, '20:00', '03:00')).toBe(true); // past midnight
  });
  it('a 2am reply waits for the morning', () => {
    const at = fitToHours(new Date('2026-12-06T22:00:00Z'), tz, '08:30', '22:30', () => 0); // 02:00 → 08:30 + 5 min
    expect(at.toISOString()).toBe('2026-12-07T04:35:00.000Z');
  });
  it('schedules within hours', () => {
    const at = scheduleReplyAt(new Date('2026-12-06T06:00:00Z'), [], 20, { timeZone: tz, start: '08:30', end: '22:30' }, () => 0);
    expect(at.getTime() - Date.parse('2026-12-06T06:00:00Z')).toBe(120_000 + Math.round((20 / 3.5) * 1000));
  });
});

describe('checkClaim', () => {
  const s: SendingSettings = {
    cover_send_enabled: true, cover_until: '2026-12-06T14:00:00Z', timezone: 'Asia/Dubai',
    reply_hours_start: '08:30', reply_hours_end: '22:30', max_replies_hour: 8, max_replies_day: 40,
  };
  const now = new Date('2026-12-06T08:00:00Z'); // 12:00 Dubai
  it('allows a reply when everything is on', () => {
    expect(checkClaim(s, now, 0, 0)).toEqual({ ok: true });
  });
  it('blocks when off, out of cover, out of hours or over limits', () => {
    expect(checkClaim({ ...s, cover_send_enabled: false }, now, 0, 0)).toEqual({ ok: false, why: 'sending is switched off' });
    expect(checkClaim({ ...s, cover_until: '2026-12-06T07:00:00Z' }, now, 0, 0)).toEqual({ ok: false, why: 'cover mode is off' });
    expect(checkClaim({ ...s, cover_until: '2026-12-07T14:00:00Z' }, new Date('2026-12-06T22:00:00Z'), 0, 0)).toEqual({ ok: false, why: 'outside reply hours' });
    expect(checkClaim(s, now, 8, 8)).toEqual({ ok: false, why: 'hourly limit reached' });
    expect(checkClaim(s, now, 0, 40)).toEqual({ ok: false, why: 'daily limit reached' });
  });
});
