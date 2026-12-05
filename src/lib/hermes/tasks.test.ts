import { describe, expect, it } from 'vitest';
import {
  buildContactBrief,
  HermesInputError,
  localToUtcIso,
  parseNewTask,
  parseTaskUpdate,
  rankOpenTasks,
  todayIn,
} from './tasks';

describe('parseNewTask', () => {
  it('accepts a valid task and fills defaults', () => {
    const t = parseNewTask({ type: 'call', title: ' Call owner ', due_at: '2026-12-08T06:00:00Z' });
    expect(t).toMatchObject({ type: 'call', title: 'Call owner', priority: 2, playbook: 'leasing', contact_id: null });
  });

  it('rejects bad input', () => {
    expect(() => parseNewTask({ type: 'party', title: 'x', due_at: '2026-12-08T06:00:00Z' })).toThrow(HermesInputError);
    expect(() => parseNewTask({ type: 'call', title: '', due_at: '2026-12-08T06:00:00Z' })).toThrow(HermesInputError);
    expect(() => parseNewTask({ type: 'call', title: 'x', due_at: 'tomorrow' })).toThrow(HermesInputError);
    expect(() => parseNewTask({ type: 'call', title: 'x', due_at: '2026-12-08T06:00:00Z', contact_id: 'abc' })).toThrow(HermesInputError);
  });
});

describe('parseTaskUpdate', () => {
  it('marks done with a completion time', () => {
    const u = parseTaskUpdate({ status: 'done' });
    expect(u.status).toBe('done');
    expect(typeof u.completed_at).toBe('string');
  });

  it('snooze needs a date and reopens the task', () => {
    expect(() => parseTaskUpdate({ status: 'snoozed' })).toThrow(HermesInputError);
    expect(parseTaskUpdate({ status: 'snoozed', due_at: '2026-12-10T06:00:00Z' })).toMatchObject({ status: 'open' });
  });

  it('rejects empty updates', () => {
    expect(() => parseTaskUpdate({})).toThrow(HermesInputError);
  });
});

describe('rankOpenTasks', () => {
  const now = new Date('2026-12-07T08:00:00Z');
  it('puts due tasks first, by priority, then time', () => {
    const ranked = rankOpenTasks(
      [
        { id: 'future-p1', due_at: '2026-12-09T06:00:00Z', priority: 1 },
        { id: 'due-p2-early', due_at: '2026-12-06T06:00:00Z', priority: 2 },
        { id: 'due-p1', due_at: '2026-12-07T07:00:00Z', priority: 1 },
        { id: 'due-p2-late', due_at: '2026-12-07T06:00:00Z', priority: 2 },
      ],
      now,
    );
    expect(ranked.map((t) => t.id)).toEqual(['due-p1', 'due-p2-early', 'due-p2-late', 'future-p1']);
  });
});

describe('buildContactBrief', () => {
  it('summarises a repeat contact', () => {
    const brief = buildContactBrief({
      contact: { name: 'Ahmed', phone: '+971500000000', contact_type: 'owner', temperature: 'warm' },
      units: [{ building: 'Burj Crown', unit_no: '2304', role: 'owner', tenancy_end_date: '2027-03-01' }],
      calls: [
        {
          occurred_at: '2026-10-01T10:00:00Z',
          summary: 'Open to selling next year.',
          key_points: { budget_or_price: 'wants 3M', timeline: '12 months', promises_made: 'send Q4 comparables' },
        },
      ],
      openTasks: [{ title: 'Quarterly check-in with market update', due_at: '2026-12-07T06:00:00Z' }],
    });
    expect(brief).toContain('Ahmed (warm owner).');
    expect(brief).toContain('owner of Burj Crown 2304, tenancy ends 2027-03-01.');
    expect(brief).toContain('Price: wants 3M.');
    expect(brief).toContain('You promised: send Q4 comparables.');
    expect(brief).toContain('Goal now: Quarterly check-in with market update.');
  });

  it('flags a first conversation', () => {
    const brief = buildContactBrief({
      contact: { name: null, phone: '+971500000001', contact_type: null, temperature: null },
      units: [],
      calls: [],
      openTasks: [],
    });
    expect(brief).toBe('+971500000001.\nYou have not spoken before.');
  });
});

describe('time helpers', () => {
  it('gives the Dubai date', () => {
    expect(todayIn('Asia/Dubai', new Date('2026-12-06T21:30:00Z'))).toBe('2026-12-07');
  });
  it('converts Dubai local time to UTC', () => {
    expect(localToUtcIso('2026-12-08', '10:00', 'Asia/Dubai')).toBe('2026-12-08T06:00:00.000Z');
  });
});
