import { describe, expect, it } from 'vitest';
import { askOwnerDraft, checklistFrom, missingOf } from './listing-desk';
import { expires, jobKind } from './focus';

describe('checklistFrom', () => {
  it('ticks what the chat proves and keeps his taps', () => {
    const c = checklistFrom({ docKinds: ['title_deed', 'emirates_id'], fileNames: ['Form A - 708.pdf'], images: 4, hasPrice: true, hasAvailability: false }, { availability: 'manual' });
    expect(c).toEqual({ availability: 'manual', title_deed: 'auto', owner_id: 'auto', form_a: 'auto', photos: 'auto', price: 'auto' });
    expect(missingOf(c)).toEqual([]);
  });
  it('needs at least three photos', () => {
    expect(checklistFrom({ docKinds: [], fileNames: [], images: 2, hasPrice: false, hasAvailability: false }, {}).photos).toBeUndefined();
  });
});

describe('askOwnerDraft', () => {
  it('asks for exactly what is missing', () => {
    expect(askOwnerDraft('Stephanie', 'Burj Vista 1 708', ['title_deed', 'form_a'])).toBe("Hi Stephanie, to get Burj Vista 1 708 live I just need a copy of the title deed and the signed Form A. Then I'll push it out to my tenants straight away 👍");
  });
});

describe('listing jobs', () => {
  it('rank high and never expire', () => {
    const t = { id: 'x', title: 'Ready to go live: Burj Vista 1 708', type: 'paperwork', due_at: '2026-11-01T00:00:00Z', plan_key: 'listing|u', contact_id: 'c' };
    expect(jobKind(t)).toBe('golive');
    expect(expires(t, Date.parse('2026-12-08T00:00:00Z'))).toBe(false);
  });
});
