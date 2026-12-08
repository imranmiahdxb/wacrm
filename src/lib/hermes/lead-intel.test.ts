import { describe, expect, it } from 'vitest';
import { extractPortalLinks, mightMatter, parseLeadInfo, planViewings, viewingKey, type ExistingViewingTask } from './lead-intel';

describe('extractPortalLinks', () => {
  it('finds Bayut and Property Finder listings with their refs', () => {
    const links = extractPortalLinks(
      'Hi, I saw this https://www.bayut.com/property/details-11223344.html. and https://www.propertyfinder.ae/en/plp/rent/apartment-for-rent-dubai-downtown-dubai-burj-crown-14567890.html?x=1',
    );
    expect(links).toEqual([
      { portal: 'bayut', url: 'https://www.bayut.com/property/details-11223344.html', ref: '11223344' },
      { portal: 'propertyfinder', url: 'https://www.propertyfinder.ae/en/plp/rent/apartment-for-rent-dubai-downtown-dubai-burj-crown-14567890.html', ref: '14567890' },
    ]);
  });
  it('ignores other links', () => expect(extractPortalLinks('https://google.com/maps')).toEqual([]));
});

describe('mightMatter', () => {
  it.each(['Can we view tomorrow at 5pm?', 'budget 120k', 'move in 1 Feb', 'https://bayut.com/x'])('yes: %s', (t) => expect(mightMatter(t)).toBe(true));
  it.each(['ok thanks', '👍'])('no: %s', (t) => expect(mightMatter(t)).toBe(false));
});

describe('parseLeadInfo', () => {
  it('keeps valid fields and drops bad viewings', () => {
    const info = parseLeadInfo(
      '```json\n{"purpose":"rent","budget":"up to 130k","bedrooms":"1BR","areas":["Downtown"],"buildings":[],"furnishing":"maybe",' +
        '"viewings":[{"date":"2026-12-08","time":"17:00","place":"Burj Crown 2304","status":"confirmed"},{"date":"next week","status":"proposed"}],"wants_other_options":true}\n```',
      [],
    );
    expect(info?.purpose).toBe('rent');
    expect(info?.furnishing).toBeNull();
    expect(info?.viewings).toHaveLength(1);
    expect(info?.wants_other_options).toBe(true);
  });
  it('is null for non-JSON', () => expect(parseLeadInfo('sorry', [])).toBeNull());
});

describe('planViewings', () => {
  const now = new Date('2026-12-06T10:00:00Z');
  const ctx = { timezone: 'Asia/Dubai', now, who: 'Jack', details: 'Budget 130k.' };
  const v = { date: '2026-12-08', time: '17:00', place: 'Burj Crown 2304', status: 'confirmed' as const };

  it('books a confirmed viewing and a follow-up two hours later', () => {
    const plan = planViewings([v], [], ctx);
    expect(plan.create.map((c) => c.title)).toEqual(['Viewing: Burj Crown 2304', 'How did the viewing go? Burj Crown 2304']);
    expect(plan.create[0].due_at).toBe('2026-12-08T13:00:00.000Z');
    expect(plan.create[1].due_at).toBe('2026-12-08T15:00:00.000Z');
  });

  it('does not book a viewing that is only proposed or has no time, but books a follow-up to confirm it', () => {
    for (const x of [{ ...v, status: 'proposed' as const }, { ...v, time: null }]) {
      const plan = planViewings([x], [], ctx);
      expect(plan.create.map((c) => c.title)).toEqual(['Confirm viewing time: Burj Crown 2304']);
      expect(plan.create[0].after).toBe(true);
      expect(plan.create[0].due_at).toBe('2026-12-06T11:00:00.000Z');
    }
  });

  it('takes a booked viewing off once it is no longer agreed', () => {
    const existing: ExistingViewingTask[] = [
      { id: 'a', viewing_key: viewingKey(v), due_at: '2026-12-08T13:00:00.000Z', status: 'open', title: 'Viewing: Burj Crown 2304' },
    ];
    const plan = planViewings([{ ...v, status: 'proposed' }], existing, ctx);
    expect(plan.cancel).toEqual(['a']);
  });

  it('closes the confirm follow-up once the time is agreed', () => {
    const existing: ExistingViewingTask[] = [
      { id: 'c', viewing_key: `${viewingKey(v)}|confirm`, due_at: '2026-12-06T11:00:00.000Z', status: 'open', title: 'Confirm viewing time: Burj Crown 2304' },
    ];
    const plan = planViewings([v], existing, ctx);
    expect(plan.cancel).toEqual(['c']);
    expect(plan.create.map((c) => c.title)).toEqual(['Viewing: Burj Crown 2304', 'How did the viewing go? Burj Crown 2304']);
  });

  it('moves the to-do when the time changes, and does nothing when unchanged', () => {
    const existing: ExistingViewingTask[] = [
      { id: 'a', viewing_key: viewingKey(v), due_at: '2026-12-08T12:00:00.000Z', status: 'open', title: 'Viewing: Burj Crown 2304' },
      { id: 'b', viewing_key: `${viewingKey(v)}|after`, due_at: '2026-12-08T14:00:00.000Z', status: 'open', title: 'How did the viewing go? Burj Crown 2304' },
    ];
    const plan = planViewings([v], existing, ctx);
    expect(plan.create).toEqual([]);
    expect(plan.update.map((u) => u.id)).toEqual(['a', 'b']);
  });

  it('cancels a viewing moved to another day and books the new one', () => {
    const old = { ...v, date: '2026-12-07' };
    const existing: ExistingViewingTask[] = [
      { id: 'a', viewing_key: viewingKey(old), due_at: '2026-12-07T13:00:00.000Z', status: 'open', title: 'Viewing: Burj Crown 2304' },
    ];
    const plan = planViewings([v], existing, ctx);
    expect(plan.cancel).toEqual(['a']);
    expect(plan.create[0].due_at).toBe('2026-12-08T13:00:00.000Z');
  });

  it('cancels cancelled viewings, keeps ones simply not mentioned, never re-books a done one', () => {
    const other = { date: '2026-12-09', time: '11:00', place: 'Boulevard Point 1201', status: 'confirmed' as const };
    const existing: ExistingViewingTask[] = [
      { id: 'a', viewing_key: viewingKey(v), due_at: '2026-12-08T13:00:00.000Z', status: 'open', title: 'Viewing: Burj Crown 2304' },
      { id: 'c', viewing_key: viewingKey(other), due_at: '2026-12-09T07:00:00.000Z', status: 'done', title: 'Viewing: Boulevard Point 1201' },
    ];
    expect(planViewings([{ ...v, status: 'cancelled' }], existing, ctx).cancel).toEqual(['a']);
    expect(planViewings([], existing, ctx).cancel).toEqual([]);
    expect(planViewings([other], existing, ctx).create.filter((c) => !c.after)).toEqual([]);
  });

  it('skips viewings that already happened', () => {
    expect(planViewings([{ ...v, date: '2026-12-01' }], [], ctx).create).toEqual([]);
  });
});

describe('planViewings and his own changes', () => {
  const v = { place: 'Burj Crown 2304', date: '2026-12-08', time: '17:00', status: 'confirmed' as const };
  const key = viewingKey(v);
  const existing = [
    { id: 'a', viewing_key: key, due_at: '2026-12-08T15:00:00.000Z', status: 'open', title: 'Viewing: Burj Crown 2304', hand_set_at: '2026-12-06T09:00:00.000Z' },
  ];
  const ctx = { timezone: 'Asia/Dubai', now: new Date('2026-12-06T10:00:00Z'), who: 'Reece', details: '' };
  it('keeps the time he set while the chat has said nothing newer', () => {
    expect(planViewings([v], existing, { ...ctx, lastMessageAt: Date.parse('2026-12-06T08:00:00Z') }).update).toEqual([]);
  });
  it('takes a later change from the chat', () => {
    const plan = planViewings([v], existing, { ...ctx, lastMessageAt: Date.parse('2026-12-06T09:30:00Z') });
    expect(plan.update.map((u) => u.id)).toContain('a');
  });
});

describe('planViewings confirm follow-ups', () => {
  it('books only one "confirm the time" job per person', () => {
    const ctx = { timezone: 'Asia/Dubai', now: new Date('2026-12-06T10:00:00Z'), who: 'Shakira', details: '' };
    const a = { place: 'Downtown', date: '2026-12-09', time: null, status: 'proposed' as const };
    const b = { place: 'Downtown short-term options', date: '2026-12-09', time: null, status: 'proposed' as const };
    expect(planViewings([a, b], [], ctx).create.filter((c) => c.key.endsWith('|confirm'))).toHaveLength(1);
    const open = [{ id: 'x', viewing_key: `${viewingKey(a)}|confirm`, due_at: '2026-12-06T11:00:00Z', status: 'open', title: 'Confirm viewing time: Downtown' }];
    expect(planViewings([b], open, ctx).create.filter((c) => c.key.endsWith('|confirm'))).toHaveLength(0);
  });
});
