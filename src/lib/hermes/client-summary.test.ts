import { describe, expect, it } from 'vitest';
import { needsSummary, transcript } from './client-summary';

describe('needsSummary', () => {
  const now = Date.parse('2026-12-06T12:00:00Z');
  it('writes notes the first time there is a chat', () => {
    expect(needsSummary({ ai_summary: null, ai_summary_at: null, ai_summary_messages: null }, 1, now)).toBe(true);
    expect(needsSummary({ ai_summary: null, ai_summary_at: null, ai_summary_messages: null }, 0, now)).toBe(false);
  });
  it('refreshes after 3 new messages, or a day later if anything changed', () => {
    const c = { ai_summary: 'x', ai_summary_at: '2026-12-06T10:00:00Z', ai_summary_messages: 10 };
    expect(needsSummary(c, 12, now)).toBe(false);
    expect(needsSummary(c, 13, now)).toBe(true);
    expect(needsSummary({ ...c, ai_summary_at: '2026-12-04T10:00:00Z' }, 11, now)).toBe(true);
    expect(needsSummary({ ...c, ai_summary_at: '2026-12-04T10:00:00Z' }, 10, now)).toBe(false);
  });
});

describe('transcript', () => {
  it('dates each line and names the sides, oldest first', () => {
    const out = transcript(
      [
        { sender_type: 'customer', content_text: 'Is it available?', created_at: '2026-12-06T10:00:00Z' },
        { sender_type: 'agent', content_text: ' Yes ', created_at: '2026-12-06T10:05:00Z' },
        { sender_type: 'customer', content_text: null, created_at: '2026-12-06T10:06:00Z' },
      ],
      'Imran',
      'Asia/Dubai',
    );
    expect(out.split('\n')).toEqual(['6 Dec 26, 14:00 Them: Is it available?', '6 Dec 26, 14:05 Imran: Yes']);
  });
});
