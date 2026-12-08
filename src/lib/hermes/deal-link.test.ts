import { describe, expect, it } from 'vitest';
import { isDealDoc, normDoc, sameUnit } from './deal-link';

describe('normDoc', () => {
  it('reads a document name the way people resend it', () => {
    expect(normDoc('Tenancy Contract - Burj Crown 2304 (1).pdf')).toBe('tenancy contract burj crown 2304');
    expect(normDoc('Tenancy_Contract_Burj_Crown_2304_signed.pdf')).toBe('tenancy contract burj crown 2304');
  });
  it('only marries on deal documents', () => {
    expect(isDealDoc('tenancy contract burj crown 2304')).toBe(true);
    expect(isDealDoc('ejari 708')).toBe(true);
    expect(isDealDoc('floor plan 2304')).toBe(false);
  });
});

describe('sameUnit', () => {
  it('matches the unit number with a shared building word', () => {
    expect(sameUnit('Vida Residence Dubai Mall 1601', '1601')).toBe(true);
    expect(sameUnit('Vida Residence Dubai Mall 1601', 'Vida 1601')).toBe(true);
    expect(sameUnit('Burj Crown 2304', 'Burj Vista 2304')).toBe(false);
    expect(sameUnit('Burj Crown 2304', 'Burj Crown 2305')).toBe(false);
    expect(sameUnit(null, '1601')).toBe(false);
  });
});
