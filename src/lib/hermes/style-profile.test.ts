import { describe, expect, it } from 'vitest';
import { deAI, needsStyleRefresh, sampleForGuide, statsText, styleStats } from './style-profile';

const his = [
  'hi Sarah hope you’re well, Imran here 🙏🏼',
  'what’s your 1 cheque price please?',
  'perfect thanks 👍',
  'is it still available?',
  'let me check with the owner and come back to you shortly',
  'hi Ahmed hope you’re well, Imran here',
  'can do 5pm tomorrow?',
  'thanks 🙏🏼',
];

describe('styleStats', () => {
  const s = styleStats(his);
  it('measures length, capitals, questions and emoji', () => {
    expect(s.count).toBe(8);
    expect(s.medianChars).toBeLessThan(45);
    expect(s.lowercaseStart).toBe(1);
    expect(s.questionShare).toBe(0.38);
    expect(s.topEmojis[0]).toBe('🙏🏼');
  });
  it('finds his usual opener and phrases', () => {
    expect(s.topOpeners).toEqual([]); // fewer than 3 repeats
    expect(styleStats([...his, ...his, ...his]).topOpeners).toContain('hi sarah hope');
    expect(statsText(s)).toContain('lowercase letter 100%');
  });
});

describe('deAI', () => {
  it('removes em dashes, curly quotes and sign-offs', () => {
    expect(deAI('Sure — I’ll check\n\nBest regards,\nImran')).toBe("Sure, I'll check");
  });
});

describe('sampleForGuide', () => {
  it('spreads across the history', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({ reply: `message number ${i}` }));
    const s = sampleForGuide(rows, 10);
    expect(s).toHaveLength(10);
    expect(s[0].reply).toBe('message number 0');
    expect(s[9].reply).toBe('message number 900');
  });
});

describe('needsStyleRefresh', () => {
  it('weekly, or when there is no guide yet', () => {
    const now = new Date('2026-12-07T00:00:00Z');
    expect(needsStyleRefresh(null, now)).toBe(true);
    const base = { stats: styleStats(his), guide: 'x', version: 2, at: '2026-12-05T00:00:00Z' };
    expect(needsStyleRefresh({ ...base, version: 1 }, now)).toBe(true);
    expect(needsStyleRefresh(base, now)).toBe(false);
    expect(needsStyleRefresh({ ...base, guide: null }, now)).toBe(true);
    expect(needsStyleRefresh({ ...base, at: '2026-11-20T00:00:00Z' }, now)).toBe(true);
  });
});
