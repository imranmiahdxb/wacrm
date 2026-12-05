import { describe, expect, it } from 'vitest';
import {
  formatAlert,
  matchListingToRequirements,
  matchRequirementToUnits,
  parseMarketExtraction,
  samePlace,
  type ExtractedPost,
  type RequirementRow,
  type UnitForMatch,
} from './market';

const base: ExtractedPost = {
  kind: 'other', buildings: [], communities: [], beds_min: null, beds_max: null, price: null, annual_rent: null,
  cheques: null, move_by: null, distress_signals: [], contact_phone: null, summary: '',
};

describe('parseMarketExtraction', () => {
  it('reads and sanitises the model output', () => {
    const p = parseMarketExtraction(
      'ok {"kind":"distress_sale","buildings":["Burj Crown"],"communities":["Downtown Dubai"],"beds_min":2,"beds_max":null,"price":1900000,"distress_signals":["urgent","below OP"],"contact_phone":"+971 50 123 4567","summary":"2BR Burj Crown 1.9M urgent"}',
    );
    expect(p).toMatchObject({ kind: 'distress_sale', beds_min: 2, beds_max: 2, price: 1900000, contact_phone: '971501234567' });
  });
  it('falls back to "other" for unknown kinds', () => {
    expect(parseMarketExtraction('{"kind":"gossip"}').kind).toBe('other');
  });
});

describe('samePlace', () => {
  it('matches loose building names', () => {
    expect(samePlace('St. Regis', 'St Regis Residences')).toBe(true);
    expect(samePlace('Burj Crown', 'BURJ CROWN TOWER')).toBe(true);
    expect(samePlace('Burj Crown', 'Burj Royale')).toBe(false);
  });
});

const buyer: RequirementRow = {
  id: 'r1', kind: 'buy', contact_id: 'c1', buildings: ['Burj Crown'], communities: [], beds_min: 2, beds_max: 2,
  budget_max: 1850000, move_by: null, label: 'Thomas',
};
const tenant: RequirementRow = {
  id: 'r2', kind: 'rent', contact_id: 'c2', buildings: [], communities: ['Downtown Dubai'], beds_min: 1, beds_max: 1,
  budget_max: 170000, move_by: null, label: 'Keria',
};

describe('matchListingToRequirements', () => {
  it('matches a distress sale to a buyer within 5% of budget', () => {
    const post = { ...base, kind: 'distress_sale' as const, buildings: ['Burj Crown'], beds_min: 2, beds_max: 2, price: 1900000 };
    expect(matchListingToRequirements(post, [buyer, tenant]).map((r) => r.id)).toEqual(['r1']);
  });
  it('rejects over-budget or wrong beds', () => {
    expect(matchListingToRequirements({ ...base, kind: 'sale_listing', buildings: ['Burj Crown'], beds_min: 2, price: 2100000 }, [buyer])).toEqual([]);
    expect(matchListingToRequirements({ ...base, kind: 'sale_listing', buildings: ['Burj Crown'], beds_min: 3, price: 1800000 }, [buyer])).toEqual([]);
  });
  it('matches rentals by community', () => {
    const post = { ...base, kind: 'rent_listing' as const, buildings: ['Boulevard Point'], communities: ['Downtown Dubai'], beds_min: 1, annual_rent: 165000 };
    expect(matchListingToRequirements(post, [buyer, tenant]).map((r) => r.id)).toEqual(['r2']);
  });
});

const units: UnitForMatch[] = [
  { id: 'u1', building: 'St Regis Residences', unit_no: '1601', community: 'Downtown Dubai', beds: 1, status: 'occupied', asking_rent: null, asking_price: null, current_rent: 165000, tenancy_end_date: '2027-01-10', owner_label: 'Dana', owner_sale_interest: false },
  { id: 'u2', building: 'St Regis Residences', unit_no: '904', community: 'Downtown Dubai', beds: 1, status: 'occupied', asking_rent: null, asking_price: null, current_rent: 160000, tenancy_end_date: '2027-09-01', owner_label: 'IL', owner_sale_interest: false },
  { id: 'u3', building: 'Burj Crown', unit_no: '2304', community: 'Downtown Dubai', beds: 2, status: 'occupied', asking_rent: null, asking_price: 2000000, current_rent: null, tenancy_end_date: null, owner_label: 'Ahmed', owner_sale_interest: true },
];

describe('matchRequirementToUnits', () => {
  it('finds units coming free in time for a tenant', () => {
    const post = { ...base, kind: 'tenant_requirement' as const, buildings: ['St Regis'], beds_min: 1, beds_max: 1, annual_rent: 170000, move_by: '2027-01-01' };
    expect(matchRequirementToUnits(post, units, '2026-12-07').map((u) => u.id)).toEqual(['u1']);
  });
  it('finds owners who want to sell for a buyer', () => {
    const post = { ...base, kind: 'buyer_requirement' as const, communities: ['Downtown'], beds_min: 2, beds_max: 2, price: 1900000 };
    expect(matchRequirementToUnits(post, units, '2026-12-07').map((u) => u.id)).toEqual(['u3']);
  });
});

describe('formatAlert', () => {
  it('leads with the deal and says who it fits', () => {
    const post = { ...base, kind: 'distress_sale' as const, summary: '2BR Burj Crown 1.9M', distress_signals: ['urgent'] };
    expect(
      formatAlert({ post, groupName: 'RESALE Inventory', senderName: 'Alyan', senderPhone: '971501234567', reqMatches: [buyer], unitMatches: [] }),
    ).toBe('Distress deal in "RESALE Inventory": 2BR Burj Crown 1.9M (urgent)\nFits 1 of your clients: Thomas\nPosted by Alyan +971501234567');
  });
  it('stays quiet when an ordinary listing matches nothing', () => {
    expect(formatAlert({ post: { ...base, kind: 'sale_listing', summary: 'x' }, groupName: null, senderName: null, senderPhone: null, reqMatches: [], unitMatches: [] })).toBeNull();
  });
});
