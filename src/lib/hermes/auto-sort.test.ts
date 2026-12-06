import { describe, expect, it } from 'vitest';
import { buildSortPrompt, needsSorting, parseSortDecision } from './auto-sort';

describe('parseSortDecision', () => {
  it('reads a confident owner with a unit and timeline', () => {
    const d = parseSortDecision(`Sure:\n{"type":"owner","confidence":0.92,"name":"Ahmed","units":[{"building":"Burj Crown","unit_no":"2304"}],"intent":"lease out 2BR","timeline":"tenant leaves March","callback":{"kind":"tenant_leaving","leaveDate":"2027-03-01"},"temperature":"warm","question":null}`);
    expect(d).toMatchObject({ type: 'owner', confidence: 0.92, name: 'Ahmed', intent: 'lease out 2BR', timeline: 'tenant leaves March', temperature: 'warm' });
    expect(d.units).toEqual([{ building: 'Burj Crown', unit_no: '2304' }]);
    expect(d.callback).not.toBeNull();
  });

  it('treats unknown types and junk as not sure', () => {
    expect(parseSortDecision('{"type":"unknown","confidence":0.9}')).toMatchObject({ type: null, confidence: 0 });
    expect(parseSortDecision('no json here')).toMatchObject({ type: null, confidence: 0 });
    expect(parseSortDecision('{broken')).toMatchObject({ type: null });
  });

  it('cleans odd values', () => {
    const d = parseSortDecision('{"type":"Tenant","confidence":7,"name":"null","units":[{"building":""},{"building":"St. Regis"}],"temperature":"boiling"}');
    expect(d.type).toBe('tenant');
    expect(d.confidence).toBe(1);
    expect(d.name).toBeNull();
    expect(d.units).toEqual([{ building: 'St. Regis', unit_no: null }]);
    expect(d.temperature).toBeNull();
  });
});

describe('needsSorting', () => {
  it('never re-tags someone already tagged', () => {
    expect(needsSorting({ contact_type: 'owner', auto_sorted_at: null, auto_sort_messages: null }, 10)).toBe(false);
    expect(needsSorting({ contact_type: 'other', auto_sorted_at: null, auto_sort_messages: null }, 10)).toBe(false);
  });
  it('looks once, then again only after a few more messages', () => {
    expect(needsSorting({ contact_type: null, auto_sorted_at: null, auto_sort_messages: null }, 1)).toBe(true);
    expect(needsSorting({ contact_type: null, auto_sorted_at: '2026-12-06T10:00:00Z', auto_sort_messages: 2 }, 4)).toBe(false);
    expect(needsSorting({ contact_type: null, auto_sorted_at: '2026-12-06T10:00:00Z', auto_sort_messages: 2 }, 6)).toBe(true);
  });
});

describe('buildSortPrompt', () => {
  it('names him and forbids invention', () => {
    const p = buildSortPrompt('Imran', '2026-12-06');
    expect(p).toContain('Imran');
    expect(p).toContain('2026-12-06');
    expect(p).toMatch(/Never invent/);
  });
});
