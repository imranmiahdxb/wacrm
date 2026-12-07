import { describe, expect, it } from 'vitest';
import { excerptOf, lessonsSection, pickLessons, type Lesson } from './type-lessons';

describe('excerptOf', () => {
  it('writes Them / Imran lines and stops at the limit', () => {
    const e = excerptOf([{ sender_type: 'customer', content_text: 'Bro I have a 2BR in Burj Crown for your client' }, { sender_type: 'agent', content_text: 'bashhh send it' }], 'Imran');
    expect(e).toBe('Them: Bro I have a 2BR in Burj Crown for your client\nImran: bashhh send it');
    expect(excerptOf([{ sender_type: 'customer', content_text: 'x'.repeat(150) }, { sender_type: 'customer', content_text: 'y'.repeat(150) }], 'Imran', 200).split('\n')).toHaveLength(1);
  });
});

describe('pickLessons', () => {
  it('puts his corrections first and caps each label', () => {
    const l = (label: string, ai_guess: string | null): Lesson => ({ label, ai_guess, excerpt: 'e', who: null });
    const picked = pickLessons([l('agent', null), l('agent', null), l('agent', null), l('agent', null), l('agent', 'tenant'), l('owner', null)]);
    expect(picked[0]).toEqual(l('agent', 'tenant'));
    expect(picked.filter((x) => x.label === 'agent')).toHaveLength(3);
    expect(picked.some((x) => x.label === 'owner')).toBe(true);
  });
});

describe('lessonsSection', () => {
  it('shows his label and the wrong guess', () => {
    const s = lessonsSection([{ label: 'other', ai_guess: 'owner', excerpt: 'Them: hey', who: null }], 'Imran');
    expect(s).toContain('[Imran labelled this: personal (you had guessed owner: wrong)]');
    expect(lessonsSection([], 'Imran')).toBe('');
  });
});
