import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/whatsapp/inbound-processor', () => ({ findOrCreateContact: vi.fn(), findOrCreateConversation: vi.fn() }));

import { cleanHistory, pairsFromChat } from './history';

const m = (id: string, from_me: boolean, text: string, minute: number) => ({
  id, from_me, text, sent_at: new Date(Date.UTC(2026, 10, 1, 9, minute)).toISOString(),
});

describe('pairsFromChat', () => {
  it('pairs each of his replies with what they said, merging bursts', () => {
    const pairs = pairsFromChat([
      m('a', false, 'Hi, is the 2BR in Burj Crown available?', 0),
      m('b', false, 'Furnished?', 1),
      m('c', true, 'Hi Sara, yes it is', 5),
      m('d', true, 'Fully furnished, 185k 4 cheques', 6),
      m('e', false, 'Can I view tomorrow?', 30),
      m('f', true, 'Sure, 6pm works?', 40),
    ]);
    expect(pairs).toEqual([
      { wa_id: 'c', context: 'Hi, is the 2BR in Burj Crown available?\nFurnished?', reply: 'Hi Sara, yes it is\nFully furnished, 185k 4 cheques', is_opener: false, sent_at: pairs[0].sent_at },
      { wa_id: 'f', context: 'Can I view tomorrow?', reply: 'Sure, 6pm works?', is_opener: false, sent_at: pairs[1].sent_at },
    ]);
  });

  it('marks his cold openers and scrubs personal details', () => {
    const [p] = pairsFromChat([m('x', true, 'Hi Ahmed, Imran here, call me on 0501234567', 0)]);
    expect(p.is_opener).toBe(true);
    expect(p.context).toBeNull();
    expect(p.reply).not.toContain('0501234567');
  });
});

describe('cleanHistory', () => {
  it('keeps valid chats, sorts messages, drops junk', () => {
    const chats = cleanHistory([
      { chat_phone: '+971 50 123 4567', push_name: 'Sara', messages: [m('2', true, 'b', 5), m('1', false, 'a', 1), { id: '', text: 'x', sent_at: 'bad' }] },
      { chat_phone: '12', messages: [m('3', true, 'c', 1)] },
      'junk',
    ]);
    expect(chats).toHaveLength(1);
    expect(chats[0].chat_phone).toBe('971501234567');
    expect(chats[0].messages.map((x) => x.id)).toEqual(['1', '2']);
  });
});
