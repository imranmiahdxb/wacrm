import { describe, expect, it } from 'vitest';
import { audienceOfType, parseAudiences } from './style-audience';
import { styleSection, styleStats, PROFILE_VERSION, type StyleProfile } from './style-profile';

describe('audienceOfType', () => {
  it('maps contact types to voices', () => {
    expect(audienceOfType('owner')).toBe('client');
    expect(audienceOfType('investor')).toBe('client');
    expect(audienceOfType('agent')).toBe('colleague');
    expect(audienceOfType('other')).toBe('personal');
    expect(audienceOfType(null)).toBeNull();
  });
});

describe('parseAudiences', () => {
  it('reads a label per item and rejects the wrong count', () => {
    expect(parseAudiences('```json\n["client","colleague","banter"]\n```', 3)).toEqual(['client', 'colleague', 'unclear']);
    expect(parseAudiences('["client"]', 2)).toBeNull();
    expect(parseAudiences('nope', 1)).toBeNull();
  });
});

describe('styleSection by audience', () => {
  const profile: StyleProfile = {
    stats: styleStats(['hi hope you are well', 'thanks']), guide: 'CLIENT GUIDE',
    colleague: { stats: styleStats(['bashhh', 'what you got bro']), guide: 'COLLEAGUE GUIDE' },
    version: PROFILE_VERSION, at: '2026-12-07T00:00:00Z',
  };
  it('clients get the client voice and no slang', () => {
    const s = styleSection('Imran', profile, 'client');
    expect(s).toContain('CLIENT GUIDE');
    expect(s).not.toContain('COLLEAGUE GUIDE');
    expect(s).toContain('no slang');
  });
  it('agents get the colleague voice', () => {
    expect(styleSection('Imran', profile, 'colleague')).toContain('COLLEAGUE GUIDE');
  });
});
