import { describe, expect, it } from 'vitest';
import { agentCapReason, AGENT_PER_HOUR, toIntl } from './agent-send';
import { endOfReplyDay } from './cover-state';

describe('agentCapReason', () => {
  it('allows sends under the hourly cap (40), no daily cap', () => {
    expect(AGENT_PER_HOUR).toBe(40);
    expect(agentCapReason(0)).toBeNull();
    expect(agentCapReason(AGENT_PER_HOUR - 1)).toBeNull();
  });
  it('stops at the hourly cap', () => {
    expect(agentCapReason(AGENT_PER_HOUR)).toMatch(/this hour/);
  });
});

describe('endOfReplyDay', () => {
  it('ends at his reply hours end in Dubai', () => {
    const now = new Date('2026-12-06T10:00:00Z'); // 14:00 Dubai
    expect(endOfReplyDay('Asia/Dubai', '22:30', now).toISOString()).toBe('2026-12-06T18:30:00.000Z');
  });
  it('is at least an hour away late in the day', () => {
    const now = new Date('2026-12-06T18:20:00Z'); // 22:20 Dubai
    expect(endOfReplyDay('Asia/Dubai', '22:30', now).getTime() - now.getTime()).toBe(3600_000);
  });
});


describe('first contact', () => {
  it('reads every local format', () => {
    for (const p of ['+971 50 123 4567', '00971501234567', '0501234567', '501234567']) expect(toIntl(p)).toBe('971501234567');
    expect(toIntl('+44 7700 900123')).toBe('447700900123');
    expect(toIntl('123')).toBeNull();
  });
});
