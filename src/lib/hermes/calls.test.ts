import { describe, expect, it } from 'vitest';
import { parseCallBody } from './calls';
import { HermesInputError } from './tasks';

const CONTACT = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';

describe('parseCallBody', () => {
  it('accepts a call with key points and a callback', () => {
    const c = parseCallBody({
      contact_id: CONTACT,
      consent: 'announced',
      summary: 'Owner open to re-letting.',
      key_points: { timeline: 'tenant leaves 1 March', budget_or_price: '165k 2 cheques', extra: 'ignored' },
      callback: { kind: 'tenant_leaving', leaveDate: '2027-03-01' },
    });
    expect(c.channel).toBe('phone');
    expect(c.key_points).toEqual({ timeline: 'tenant leaves 1 March', budget_or_price: '165k 2 cheques' });
    expect(c.callback).toEqual({ kind: 'tenant_leaving', leaveDate: '2027-03-01' });
  });

  it('requires consent and a valid contact', () => {
    expect(() => parseCallBody({ contact_id: CONTACT })).toThrow(HermesInputError);
    expect(() => parseCallBody({ contact_id: 'x', consent: 'announced' })).toThrow(HermesInputError);
  });

  it('rejects unknown callback kinds', () => {
    expect(() => parseCallBody({ contact_id: CONTACT, consent: 'debrief_only', callback: { kind: 'someday' } })).toThrow(
      HermesInputError,
    );
  });
});
