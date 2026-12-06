import { describe, expect, it } from 'vitest';
import { buildIcs, fold, icsDate, icsText } from './calendar';

describe('calendar feed', () => {
  it('escapes text and dates', () => {
    expect(icsText('a, b; c\\d\ne')).toBe(String.raw`a\, b\; c\\d\ne`);
    expect(icsDate('2026-12-07T05:30:00.000Z')).toBe('20261207T053000Z');
  });
  it('folds long lines at 75 bytes', () => {
    const f = fold('SUMMARY:' + 'x'.repeat(200));
    expect(f.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(f.split('\r\n').slice(1).every((l) => l.startsWith(' '))).toBe(true);
  });
  it('builds one event per task with a reminder', () => {
    const ics = buildIcs(
      [{ id: 't1', title: 'Call Ahmed', reason: 'Tenant leaves in March', draft_message: null, due_at: '2026-12-07T05:30:00Z', priority: 1, type: 'call', contact: { name: 'Ahmed', phone: '+971501234567' } }],
      { appUrl: 'https://crm.example', now: new Date('2026-12-06T00:00:00Z') },
    );
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('UID:t1@hermes-crm');
    expect(ics).toContain('DTSTART:20261207T053000Z');
    expect(ics).toContain('SUMMARY:❗ Call Ahmed');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});
