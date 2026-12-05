import { describe, expect, it } from 'vitest';
import { parseOperatorCommand } from './operator';

describe('parseOperatorCommand', () => {
  it.each([
    ['next', { kind: 'next' }],
    ['Next.', { kind: 'next' }],
    ["what's next?", { kind: 'next' }],
    ['How many', { kind: 'count' }],
    ["I'm back", { kind: 'back' }],
    ['skip', { kind: 'skip' }],
    ['help', { kind: 'help' }],
  ])('%s', (input, expected) => {
    expect(parseOperatorCommand(input)).toEqual(expected);
  });

  it('cover mode with and without an end time', () => {
    expect(parseOperatorCommand('cover me')).toEqual({ kind: 'cover', until: null });
    expect(parseOperatorCommand('cover me till 4pm')).toEqual({ kind: 'cover', until: '16:00' });
    expect(parseOperatorCommand('Cover me until 17:30')).toEqual({ kind: 'cover', until: '17:30' });
  });

  it('snooze units', () => {
    expect(parseOperatorCommand('snooze 2h')).toEqual({ kind: 'snooze', minutes: 120 });
    expect(parseOperatorCommand('snooze 3 days')).toEqual({ kind: 'snooze', minutes: 4320 });
    expect(parseOperatorCommand('snooze tomorrow')).toEqual({ kind: 'snooze', minutes: 1440 });
    expect(parseOperatorCommand('snooze')).toEqual({ kind: 'snooze', minutes: 1440 });
  });

  it('done with and without notes', () => {
    expect(parseOperatorCommand('done')).toEqual({ kind: 'done', notes: null });
    expect(parseOperatorCommand('Done - tenant leaves 1 March, wants 165k 2 chqs')).toEqual({
      kind: 'done',
      notes: 'tenant leaves 1 March, wants 165k 2 chqs',
    });
  });

  it('notes prefix', () => {
    expect(parseOperatorCommand('notes: selling in 12 months at 3M')).toEqual({ kind: 'notes', notes: 'selling in 12 months at 3M' });
  });

  it('cover notes and style', () => {
    expect(parseOperatorCommand('cover notes: free after 4pm, St Regis 1 bed asking 170k')).toEqual({
      kind: 'cover_note', text: 'free after 4pm, St Regis 1 bed asking 170k',
    });
    expect(parseOperatorCommand('style')).toEqual({ kind: 'style_count' });
  });

  it('send the draft, or my own words', () => {
    expect(parseOperatorCommand('send')).toEqual({ kind: 'send', text: null });
    expect(parseOperatorCommand('Send: Hi Dana, any news on 1601?')).toEqual({ kind: 'send', text: 'Hi Dana, any news on 1601?' });
  });

  it('requirements for the contact in focus', () => {
    expect(parseOperatorCommand('req: 2BR Burj Crown up to 1.85M')).toEqual({ kind: 'requirement', text: '2BR Burj Crown up to 1.85M' });
  });

  it('anything else is a note to self, never dropped', () => {
    expect(parseOperatorCommand('Remind me to chase the Form F for Thomas')).toEqual({
      kind: 'note_to_self',
      text: 'Remind me to chase the Form F for Thomas',
    });
  });
});
