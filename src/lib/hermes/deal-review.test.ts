import { describe, expect, it } from 'vitest';
import { checkInput, correctionLines, statusFor } from './deal-review';

describe('checkInput', () => {
  it('accepts right, not a deal, and a real stage to move to', () => {
    expect(checkInput({ verdict: 'right' })).toEqual({ verdict: 'right' });
    expect(checkInput({ verdict: 'not_deal' })).toEqual({ verdict: 'not_deal', because: 'other' });
    expect(checkInput({ verdict: 'move', kind: 'sale', stage: 'MOU / Form F' })).toEqual({ verdict: 'move', kind: 'sale', stage: 'MOU / Form F' });
  });
  it('refuses made-up stages and verdicts', () => {
    expect(checkInput({ verdict: 'move', kind: 'rent', stage: 'MOU / Form F' })).toBeNull();
    expect(checkInput({ verdict: 'delete' })).toBeNull();
    expect(checkInput(null)).toBeNull();
  });
});

describe('statusFor', () => {
  it('closes won and lost stages', () => {
    expect(statusFor('rent', 'Moved in')).toBe('won');
    expect(statusFor('sale', 'Lost')).toBe('lost');
    expect(statusFor('rent', 'Viewing')).toBe('open');
  });
});

describe('correctionLines', () => {
  it('turns his fixes into lessons and skips confirmations', () => {
    const lines = correctionLines([
      { verdict: 'right', before: 'Leasing · Viewing', after: 'Leasing · Viewing', title: 't', who: 'Reece' },
      { verdict: 'not_deal', before: 'Leasing · Viewing', after: 'not a deal', title: 't', who: 'Dana' },
      { verdict: 'move', before: 'Leasing · Offer', after: 'Sales · Offer', title: 't', who: 'Rory' },
    ]);
    expect(lines).toEqual([
      '- Dana: Hermes filed it as Leasing · Viewing; Imran said it is NOT a deal.',
      '- Rory: Hermes filed it as Leasing · Offer; Imran moved it to Sales · Offer.',
    ]);
  });
});

describe('checkInput extras', () => {
  it('keeps a corrected value and unit, and the not-a-deal reason', () => {
    expect(checkInput({ verdict: 'right', value: 70000, unit: 'Act Two 901' })).toEqual({ verdict: 'right', value: 70000, unit: 'Act Two 901' });
    expect(checkInput({ verdict: 'not_deal', because: 'agent' })).toEqual({ verdict: 'not_deal', because: 'agent' });
    expect(checkInput({ verdict: 'not_deal', because: 'nonsense' })).toEqual({ verdict: 'not_deal', because: 'other' });
    expect(checkInput({ verdict: 'move', kind: 'rent', stage: 'Listing appointment' })).toEqual({ verdict: 'move', kind: 'rent', stage: 'Listing appointment', value: undefined, unit: undefined });
    expect(checkInput({ verdict: 'right', value: -5 })).toEqual({ verdict: 'right', value: undefined, unit: undefined });
  });
});
