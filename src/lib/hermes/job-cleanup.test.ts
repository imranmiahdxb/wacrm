import { describe, expect, it } from 'vitest';
import { duplicateJobs, junkJobs, type JobRow } from './job-cleanup';

const now = Date.parse('2026-12-15T06:00:00Z');
const old = '2026-11-20T06:00:00Z';
const j = (o: Partial<JobRow>): JobRow => ({ id: 'x', contact_id: 'c1', deal_id: null, type: 'follow_up', plan_key: null, title: 'Chase', due_at: null, created_at: old, updated_at: old, ...o });

describe('junkJobs', () => {
  it('closes a dealless job nobody touched for 14 days', () => expect(junkJobs([j({ id: 'a' })], new Map([['c1', old]]), now)).toEqual(['a']));
  it('keeps it when the chat is recent', () => expect(junkJobs([j({ id: 'a' })], new Map([['c1', '2026-12-10T06:00:00Z']]), now)).toEqual([]));
  it('keeps jobs on a deal, promises and future jobs', () => {
    expect(junkJobs([j({ deal_id: 'd' }), j({ plan_key: 'promise|x' }), j({ due_at: '2026-12-20T06:00:00Z' })], new Map(), now)).toEqual([]);
  });
});

describe('duplicateJobs', () => {
  it('keeps the newest of a kind per person', () => {
    expect(duplicateJobs([j({ id: 'old', plan_key: 'chase|c1' }), j({ id: 'new', plan_key: 'chase|c1', created_at: '2026-12-14T06:00:00Z' })])).toEqual(['old']);
  });
  it('one per unit for listings', () => {
    expect(duplicateJobs([j({ id: 'a', plan_key: 'listing|u1' }), j({ id: 'b', plan_key: 'listing|u2' })])).toEqual([]);
  });
});
