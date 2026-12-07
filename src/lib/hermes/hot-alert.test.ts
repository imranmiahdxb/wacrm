import { describe, expect, it } from 'vitest';
import { buzzTime, hotNote, hotReason, HOT_PREFIX } from './hot-alert';

const now = Date.parse('2026-12-07T07:00:00Z'); // 11:00 Dubai
const base = { aiHot: null, prevStage: null, newStage: null, lastFromThem: true, lastAt: now - 600_000, now, lastAlertAt: null };

describe('hotReason', () => {
  it('rings for the model reason while they wait', () => {
    expect(hotReason({ ...base, aiHot: 'ready to sign, asked for the contract' })).toBe('ready to sign, asked for the contract');
  });
  it('rings when the deal moves to an offer', () => {
    expect(hotReason({ ...base, prevStage: 'viewing', newStage: 'offer' })).toBe('an offer is on the table');
    expect(hotReason({ ...base, prevStage: 'offer', newStage: 'offer' })).toBeNull();
  });
  it('stays quiet when he already replied, the chat is old, or he was told recently', () => {
    expect(hotReason({ ...base, aiHot: 'x', lastFromThem: false })).toBeNull();
    expect(hotReason({ ...base, aiHot: 'x', lastAt: now - 4 * 3600_000 })).toBeNull();
    expect(hotReason({ ...base, aiHot: 'x', lastAlertAt: now - 3600_000 })).toBeNull();
    expect(hotReason({ ...base, aiHot: 'x', lastAlertAt: now - 7 * 3600_000 })).toBe('x');
  });
});

describe('buzzTime', () => {
  it('buzzes now in the day, at 08:00 Dubai at night', () => {
    expect(buzzTime(new Date(now)).toISOString()).toBe('2026-12-07T07:00:00.000Z');
    expect(buzzTime(new Date('2026-12-07T20:30:00Z')).toISOString()).toBe('2026-12-08T04:00:00.000Z'); // 00:30 → 08:00
    expect(buzzTime(new Date('2026-12-07T19:30:00Z')).toISOString()).toBe('2026-12-08T04:00:00.000Z'); // 23:30 → next 08:00
  });
});

describe('hotNote', () => {
  it('starts with the marker and links the chat', () => {
    const n = hotNote('Reece', 'ready to sign', 'Can you send the contract?', '+971 50 123 4567');
    expect(n.startsWith(HOT_PREFIX)).toBe(true);
    expect(n).toContain('https://wa.me/971501234567');
  });
});
