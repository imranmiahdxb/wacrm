import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/whatsapp/inbound-processor', () => ({
  findOrCreateContact: vi.fn(),
  findOrCreateConversation: vi.fn(),
  processMessage: vi.fn(),
}));
vi.mock('./inbound', () => ({ handleHermesInbound: vi.fn() }));

import { cleanLinkedMessages, toMetaMessage } from './linked-ingest';

const good = {
  id: 'ABC123',
  chat_phone: '+971 50 123 4567',
  from_me: false,
  self: false,
  push_name: '  Ahmed ',
  kind: 'text',
  text: ' Is it still available? ',
  sent_at: '2026-12-06T10:00:00Z',
};

describe('cleanLinkedMessages', () => {
  it('normalises a good message', () => {
    expect(cleanLinkedMessages([good])).toEqual([
      { id: 'ABC123', chat_phone: '971501234567', from_me: false, self: false, push_name: 'Ahmed', kind: 'text', text: 'Is it still available?', sent_at: '2026-12-06T10:00:00.000Z', media_path: null, media_mime: null, file_name: null },
    ]);
  });

  it('drops malformed rows and caps the batch', () => {
    const rows = cleanLinkedMessages([
      good,
      { ...good, id: '' },
      { ...good, chat_phone: '123' },
      { ...good, sent_at: 'yesterday' },
      null,
      'x',
    ]);
    expect(rows).toHaveLength(1);
    expect(cleanLinkedMessages(Array(300).fill(good), 100)).toHaveLength(100);
    expect(cleanLinkedMessages('nope')).toEqual([]);
  });

  it('only trusts explicit booleans and known kinds', () => {
    const [m] = cleanLinkedMessages([{ ...good, from_me: 'true', self: 1, kind: 'payment' }]);
    expect(m.from_me).toBe(false);
    expect(m.self).toBe(false);
    expect(m.kind).toBe('other');
  });
});

describe('toMetaMessage', () => {
  it('shapes a text like a Meta webhook message', () => {
    const [m] = cleanLinkedMessages([good]);
    expect(toMetaMessage(m)).toEqual({
      message: { id: 'ABC123', from: '971501234567', timestamp: '1796551200', type: 'text', text: { body: 'Is it still available?' } },
      contact: { profile: { name: 'Ahmed' }, wa_id: '971501234567' },
    });
  });

  it('uses a placeholder for media without a caption', () => {
    const [m] = cleanLinkedMessages([{ ...good, kind: 'voice', text: null }]);
    expect(toMetaMessage(m).message.text?.body).toBe('[voice note]');
  });
});
