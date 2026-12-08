import { describe, expect, it } from 'vitest';
import { expires, focusScore, jobKind, rankJobs, type FocusTask } from './focus';

const now = Date.parse('2026-12-08T06:00:00Z');
const job = (over: Partial<FocusTask>): FocusTask => ({ id: 'x', title: 'Follow up', type: 'callback', due_at: '2026-12-08T05:00:00Z', contact_id: 'c', ...over });

describe('jobKind', () => {
  it('tells the jobs apart', () => {
    expect(jobKind(job({ title: 'Reply to Reece: 🔥 ready to sign', type: 'approval' }))).toBe('hot');
    expect(jobKind(job({ title: 'Reply to Bea', type: 'approval' }))).toBe('reply');
    expect(jobKind(job({ title: 'Who is 9715…?', type: 'approval' }))).toBe('question');
    expect(jobKind(job({ plan_key: 'stuck|d|Offer', type: 'chase' }))).toBe('stuck');
  });
});

describe('rankJobs', () => {
  it('puts money first: a 15k-commission offer beats a who-is question and a small follow-up', () => {
    const deals = new Map([['big', { commission: 15000, stage: 'Offer' }], ['small', { commission: 3000, stage: 'New enquiry' }]]);
    const order = rankJobs([
      job({ id: 'q', title: 'Who is 971…?', type: 'approval', contact_id: 'none' }),
      job({ id: 'f', contact_id: 'small' }),
      job({ id: 's', plan_key: 'stuck|d|Offer', type: 'chase', contact_id: 'big' }),
    ], deals, now);
    expect(order.map((x) => x.id)).toEqual(['s', 'f', 'q']);
  });
  it('a hot lead always comes first', () => {
    expect(focusScore(job({ title: 'Reply to X: 🔥 ready', type: 'approval' }), null, now)).toBeGreaterThan(focusScore(job({ plan_key: 'stuck|d|Offer' }), { commission: 5000, stage: 'Offer' }, now));
  });
  it("a viewing counts on its day, not days before", () => {
    expect(focusScore(job({ type: 'viewing', due_at: '2026-12-10T12:00:00Z' }), null, now)).toBeLessThan(focusScore(job({ type: 'viewing', due_at: '2026-12-08T12:00:00Z' }), null, now));
  });
});

describe('expires', () => {
  it('drops untouched follow-ups after a few days, never viewings or deal checks', () => {
    expect(expires({ ...job({ due_at: '2026-12-03T05:00:00Z' }) }, now)).toBe(true);
    expect(expires({ ...job({ due_at: '2026-12-06T05:00:00Z' }) }, now)).toBe(false);
    expect(expires({ ...job({ type: 'viewing', due_at: '2026-11-20T05:00:00Z' }) }, now)).toBe(false);
    expect(expires({ ...job({ title: 'Check deal: Reece → Leasing · Offer', type: 'approval', due_at: '2026-11-20T05:00:00Z' }) }, now)).toBe(false);
  });
});
