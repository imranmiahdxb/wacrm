import { describe, expect, it } from 'vitest';
import { nextStage, parseAed, parseBeds, parseDeal, parseListings, PIPELINES } from './deal-desk';

describe('parseAed', () => {
  it.each([
    ['130k', 130_000], ['AED 120,000', 120_000], ['1.4M', 1_400_000], ['1.2 million', 1_200_000], ['up to 95k a year', 95_000],
  ])('%s', (t, n) => expect(parseAed(t)).toBe(n));
  it('ignores things that are not money', () => {
    expect(parseAed('2 bed')).toBeNull();
    expect(parseAed(null)).toBeNull();
  });
});

describe('parseBeds', () => {
  it.each([['studio', [0, 0]], ['2BR', [2, 2]], ['2-3 bed', [2, 3]], ['3 to 2 bedrooms', [2, 3]]])('%s', (t, r) => expect(parseBeds(t)).toEqual(r));
  it('null when unknown', () => expect(parseBeds('big')).toBeNull());
});

describe('nextStage', () => {
  it('opens and moves forward', () => {
    expect(nextStage(null, 'enquiry')).toEqual({ index: 0, status: 'open' });
    expect(nextStage(0, 'viewing')).toEqual({ index: 1, status: 'open' });
    expect(nextStage(2, 'won')).toEqual({ index: 5, status: 'won' });
  });
  it('never moves back, but can always be lost', () => {
    expect(nextStage(3, 'viewing')).toBeNull();
    expect(nextStage(3, 'agreed')).toBeNull();
    expect(nextStage(3, 'lost')).toEqual({ index: 6, status: 'lost' });
  });
  it('pipelines have a stage for every step', () => {
    expect(PIPELINES.rent.stages).toHaveLength(7);
    expect(PIPELINES.sale.stages).toHaveLength(7);
  });
});

describe('parseDeal and parseListings', () => {
  it('keeps a valid deal', () => {
    expect(parseDeal({ kind: 'rent', side: 'tenant', unit: 'Burj Crown 2304', stage: 'offer', value_aed: 125000 }))
      .toEqual({ kind: 'rent', side: 'tenant', unit: 'Burj Crown 2304', stage: 'offer', value_aed: 125000, confidence: 0.5, why: null });
    expect(parseDeal({ kind: 'lease', stage: 'offer' })).toBeNull();
    expect(parseDeal(null)).toBeNull();
  });
  it('keeps only specific units', () => {
    const l = parseListings([
      { building: 'Burj Crown', unit_no: 2304, beds: 1, rent_aed: 120000, cheques: 4, status: 'available' },
      { building: 'Downtown', unit_no: '' },
      { building: 'Lofts West', unit_no: '1201', beds: 0, status: 'let', available_from: 'soon' },
    ]);
    expect(l).toHaveLength(2);
    expect(l[0]).toMatchObject({ building: 'Burj Crown', unit_no: '2304', beds: 1, rent_aed: 120000, cheques: 4 });
    expect(l[1]).toMatchObject({ beds: 0, status: 'let', available_from: null });
  });
});

describe('parseDeal confidence', () => {
  it('keeps the reader certainty, and treats a missing one as unsure', () => {
    expect(parseDeal({ kind: 'rent', stage: 'agreed', confidence: 0.95 })?.confidence).toBe(0.95);
    expect(parseDeal({ kind: 'rent', stage: 'agreed', confidence: 3 })?.confidence).toBe(0.5);
  });
});
