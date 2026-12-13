import { describe, expect, it } from 'vitest';
import { areaCounts, groupTowers, priceOf, UNSORTED, type ListingUnit } from './listings-view';

const u = (o: Partial<ListingUnit>): ListingUnit => ({
  id: Math.random().toString(), building: 'X', unit_no: '1', layout: null, beds: null, size_sqft: null, status: 'listed',
  asking_rent: null, asking_price: null, furnished: null, listing_stage: null, tower: null, contact_units: [], ...o,
});
const dt = { id: 't1', name: 'Burj Crown', area: 'Downtown Dubai' };

describe('listings view', () => {
  it('counts areas, unsorted last', () => {
    expect(areaCounts([u({ tower: dt }), u({ tower: dt }), u({})])).toEqual([{ area: 'Downtown Dubai', count: 2 }, { area: UNSORTED, count: 1 }]);
  });
  it('groups tower then beds, studios first', () => {
    const g = groupTowers([u({ tower: dt, beds: 2, unit_no: '3007' }), u({ tower: dt, beds: 0, unit_no: '101' }), u({ tower: dt, beds: 5 }), u({ tower: dt, beds: 2, unit_no: '1201' })]);
    expect(g).toHaveLength(1);
    expect(g[0].beds.map((b) => b.label)).toEqual(['Studio', '2 bed', '4+ bed']);
    expect(g[0].beds[1].units.map((x) => x.unit_no)).toEqual(['1201', '3007']);
  });
  it('tells rent from sale', () => {
    expect(priceOf(u({ asking_rent: 200000 }))).toEqual({ kind: 'rent', aed: 200000 });
    expect(priceOf(u({ asking_rent: 5500000 }))).toEqual({ kind: 'sale', aed: 5500000 });
    expect(priceOf(u({ asking_price: 1490000 }))).toEqual({ kind: 'sale', aed: 1490000 });
  });
});

import { shelfOf } from './listings-view';
describe('shelfOf', () => {
  const base = { id: '1', building: 'X', unit_no: '1', layout: null, beds: 1, size_sqft: null, status: 'listed', asking_rent: null, asking_price: null, furnished: null, listing_stage: null, tower: null, contact_units: [] };
  it('live wins, then pocket, then agents', () => {
    expect(shelfOf({ ...base, listing_kind: 'live' })).toBe('live');
    expect(shelfOf({ ...base, listing_stage: 'live' })).toBe('live');
    expect(shelfOf({ ...base, owner_contact_id: 'o' })).toBe('pocket');
    expect(shelfOf({ ...base, source: { id: 'a', name: 'Sam', phone: '1', contact_type: 'agent' } })).toBe('agents');
    expect(shelfOf({ ...base, status: 'occupied' })).toBeNull();
  });
});
