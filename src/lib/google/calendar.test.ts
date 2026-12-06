import { describe, expect, it } from 'vitest';
import { emailFromIdToken, eventHash, inWindow, pushAction, taskToEvent, toDayEvent, type SyncTask } from './calendar';

const now = new Date('2026-12-06T10:00:00Z');
const task = (over: Partial<SyncTask> = {}): SyncTask => ({
  id: 't1', title: 'Call back about renewal', reason: 'Lease ends March', draft_message: 'Hi Sam',
  due_at: '2026-12-08T06:00:00Z', priority: 2, type: 'callback', status: 'open',
  gcal_event_id: null, gcal_hash: null, contact: { name: 'Sam', phone: '+971 50 123 4567' }, ...over,
});

describe('taskToEvent', () => {
  it('builds a timed event with a reminder, the task id and a WhatsApp link', () => {
    const e = taskToEvent(task(), 'https://crm.test', 'Asia/Dubai');
    expect(e.summary).toBe('Call back about renewal (Sam)');
    expect(e.start.dateTime).toBe('2026-12-08T06:00:00.000Z');
    expect(e.end.dateTime).toBe('2026-12-08T06:15:00.000Z');
    expect(e.extendedProperties.private.task_id).toBe('t1');
    expect(e.description).toContain('https://wa.me/971501234567');
    expect(e.reminders.overrides[0].minutes).toBe(0);
  });
  it('makes viewings an hour and marks urgent ones', () => {
    const e = taskToEvent(task({ type: 'viewing', priority: 1, title: 'Viewing: Burj Crown 2304' }), 'https://crm.test', 'Asia/Dubai');
    expect(e.summary.startsWith('❗ ')).toBe(true);
    expect(Date.parse(e.end.dateTime) - Date.parse(e.start.dateTime)).toBe(3600_000);
  });
});

describe('pushAction', () => {
  const hash = eventHash(taskToEvent(task(), 'https://crm.test', 'Asia/Dubai'));
  it('creates events for open to-dos without one', () => expect(pushAction(task(), hash, now)).toBe('create'));
  it('leaves unchanged events alone', () => expect(pushAction(task({ gcal_event_id: 'e1', gcal_hash: hash }), hash, now)).toBe('none'));
  it('updates changed events', () => expect(pushAction(task({ gcal_event_id: 'e1', gcal_hash: 'old' }), hash, now)).toBe('update'));
  it('deletes events of finished to-dos', () => expect(pushAction(task({ status: 'done', gcal_event_id: 'e1' }), hash, now)).toBe('delete'));
  it('ignores finished to-dos with no event', () => expect(pushAction(task({ status: 'done' }), hash, now)).toBe('none'));
  it('keeps far-future to-dos out of the calendar', () => {
    expect(inWindow('2027-12-01T00:00:00Z', now)).toBe(false);
    expect(pushAction(task({ due_at: '2027-12-01T00:00:00Z' }), hash, now)).toBe('none');
  });
});

describe('toDayEvent', () => {
  const cal = { id: 'primary', name: 'Imran', color: '#0b8043', crm: false };
  it('keeps all-day events as dates', () => {
    const e = toDayEvent({ id: 'a', summary: 'Holiday', start: { date: '2026-12-08' }, end: { date: '2026-12-09' } }, cal);
    expect(e?.all_day).toBe(true);
    expect(e?.start).toBe('2026-12-08');
  });
  it('drops cancelled events', () => {
    expect(toDayEvent({ id: 'b', status: 'cancelled', start: { dateTime: '2026-12-08T06:00:00Z' }, end: { dateTime: '2026-12-08T07:00:00Z' } }, cal)).toBeNull();
  });
});

describe('emailFromIdToken', () => {
  it('reads the email claim', () => {
    const payload = Buffer.from(JSON.stringify({ email: 'imran@example.com' })).toString('base64url');
    expect(emailFromIdToken(`x.${payload}.y`)).toBe('imran@example.com');
  });
  it('is null for junk', () => expect(emailFromIdToken('nope')).toBeNull());
});
