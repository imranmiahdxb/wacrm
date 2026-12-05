import { describe, expect, it } from 'vitest';
import { buildExtractionPrompt, parseExtraction, readBack } from './notes-extract';

describe('parseExtraction', () => {
  it('reads valid model JSON, even wrapped in text', () => {
    const x = parseExtraction(
      'Here you go:\n{"summary":"Owner will re-let.","key_points":{"timeline":"tenant leaves 1 Mar","budget_or_price":"165k, 2 cheques","bogus":"x"},"callback":{"kind":"tenant_leaving","leaveDate":"2027-03-01"},"sale_interest":false}',
    );
    expect(x.key_points).toEqual({ timeline: 'tenant leaves 1 Mar', budget_or_price: '165k, 2 cheques' });
    expect(x.callback).toEqual({ kind: 'tenant_leaving', leaveDate: '2027-03-01' });
  });

  it('drops callbacks with bad or missing dates', () => {
    const x = parseExtraction('{"summary":"x","key_points":{},"callback":{"kind":"tenant_leaving","leaveDate":"March"}}');
    expect(x.callback).toBeNull();
    expect(parseExtraction('{"callback":{"kind":"someday"}}').callback).toBeNull();
  });

  it('throws when there is no JSON', () => {
    expect(() => parseExtraction('sorry, I cannot')).toThrow();
  });
});

describe('readBack', () => {
  it('confirms the key points and the next step', () => {
    expect(
      readBack(
        { summary: '', key_points: { timeline: 'selling in 12 months', budget_or_price: 'wants 3M' }, callback: null, sale_interest: true },
        'check-in 8 Mar 2027',
      ),
    ).toBe('Saved: selling in 12 months; wants 3M. Next: check-in 8 Mar 2027. Flagged sale interest: list it, refer it, or park it?');
  });

  it('asks for a date when there is no callback', () => {
    expect(readBack({ summary: 'Spoke briefly', key_points: {}, callback: null, sale_interest: false }, null)).toContain(
      'when should I bring this back?',
    );
  });
});

describe('buildExtractionPrompt', () => {
  it('anchors relative dates to today', () => {
    expect(buildExtractionPrompt('2026-12-07')).toContain('Today is 2026-12-07');
  });
});
