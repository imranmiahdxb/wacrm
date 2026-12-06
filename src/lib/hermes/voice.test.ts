import { describe, expect, it } from 'vitest';
import { voiceText, VOICE_PREFIX } from './voice';

describe('voiceText', () => {
  it('files the transcript with the voice-note label', () => {
    expect(voiceText('  Can we see it   tomorrow at 5? ', 12)).toBe(`${VOICE_PREFIX}Can we see it tomorrow at 5?`);
  });
  it('falls back to a placeholder with the length', () => {
    expect(voiceText(null, 42.4)).toBe("[voice note, 42s, couldn't be transcribed]");
    expect(voiceText('', null)).toBe('[voice note]');
  });
});
