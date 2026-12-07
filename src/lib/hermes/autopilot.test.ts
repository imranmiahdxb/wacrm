import { describe, expect, it } from 'vitest';
import { briefText, fits, isOwnNote, matchDraft, stuckFor, type MatchReq, type MatchUnit } from './autopilot';

const unit: MatchUnit = { id: 'u', building: 'Burj Crown', unit_no: '2304', community: 'Downtown Dubai', beds: 2, status: 'listed', asking_rent: 240000, asking_price: null, furnished: true };
const req: MatchReq = { id: 'r', contact_id: 'c', kind: 'rent', buildings: [], communities: ['Downtown'], beds_min: 2, beds_max: 2, budget_max: 235000 };

describe('fits', () => {
  it('matches place, beds and budget (5% stretch)', () => {
    expect(fits(req, unit)).toBe(true);
    expect(fits({ ...req, budget_max: 200000 }, unit)).toBe(false);
    expect(fits({ ...req, beds_min: 3, beds_max: 3 }, unit)).toBe(false);
    expect(fits({ ...req, communities: ['Marina'] }, unit)).toBe(false);
  });
  it('never sends a let unit, a sale to a tenant, or anything on a search with no place', () => {
    expect(fits(req, { ...unit, status: 'let' })).toBe(false);
    expect(fits(req, { ...unit, asking_rent: null, asking_price: 3_000_000 })).toBe(false);
    expect(fits({ ...req, communities: [] }, unit)).toBe(false);
  });
});

describe('matchDraft', () => {
  it('writes a short client message without a brand', () => {
    const m = matchDraft('Jack', unit, 'rent');
    expect(m).toBe("Hi Jack, a 2BR furnished in Burj Crown just came up at 240k/yr. Fits what you're after — want me to send details or book a viewing?");
    expect(m).not.toMatch(/white/i);
  });
});

describe('stuckFor', () => {
  const now = Date.parse('2026-12-07T08:00:00Z');
  it('flags a deal past its stage limit', () => {
    expect(stuckFor('Offer', now - 2 * 86400_000, now)).toBe(2);
    expect(stuckFor('Offer', now - 12 * 3600_000, now)).toBeNull();
    expect(stuckFor('Moved in', now - 30 * 86400_000, now)).toBeNull();
  });
});

describe('brief', () => {
  it('reads as a short note and is recognised as his own', () => {
    const t = briefText({ kind: 'morning', viewings: [{ time: '17:00', who: 'Reece', place: 'St Regis 1BR' }], waiting: ['Bea'], stuck: [], moveIns: [], doneToday: 0, openCount: 12, tomorrowViewings: 0 });
    expect(t).toContain('📍 Viewings: 17:00 St Regis 1BR (Reece)');
    expect(isOwnNote(t)).toBe(true);
    expect(isOwnNote('hello')).toBe(false);
  });
});
