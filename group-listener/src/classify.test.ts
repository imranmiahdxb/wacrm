import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { WAMessage } from 'baileys';
import { classify, isRecent, shouldStopFor, type ClassifyOptions } from './classify.js';

const now = Date.parse('2026-12-06T10:00:00Z');
const ts = Math.floor(now / 1000) - 60;
const opts: ClassifyOptions = { ownJids: ['971585370247', '123456789012345'], readChats: true, groupIds: new Set(['111@g.us']), groupNames: new Map([['111@g.us', 'Downtown Brokers']]), ignore: new Set(['447700900123']) };
const m = (key: Record<string, unknown>, message: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ key: { id: 'X1', ...key }, message, messageTimestamp: ts, ...extra }) as unknown as WAMessage;

test('client message in a chat is forwarded', () => {
  const r = classify(m({ remoteJid: '971501234567@s.whatsapp.net', fromMe: false }, { conversation: 'Still available?' }, { pushName: 'Ahmed' }), opts);
  assert.equal(r.type, 'chat');
  if (r.type === 'chat') {
    assert.equal(r.message.chat_phone, '971501234567');
    assert.equal(r.message.push_name, 'Ahmed');
    assert.equal(r.message.self, false);
  }
});

test('LID chat uses the phone-number alternative', () => {
  const r = classify(m({ remoteJid: '999@lid', remoteJidAlt: '971501234567@s.whatsapp.net' }, { conversation: 'hi' }), opts);
  assert.equal(r.type === 'chat' && r.message.chat_phone, '971501234567');
  assert.equal(classify(m({ remoteJid: '999@lid' }, { conversation: 'hi' }), opts).type, 'skip');
});

test('his own phone messages and his self chat', () => {
  const sent = classify(m({ remoteJid: '971501234567@s.whatsapp.net', fromMe: true }, { conversation: 'Yes 2pm' }, { pushName: 'Imran' }), opts);
  assert.equal(sent.type === 'chat' && sent.message.from_me && sent.message.push_name === null, true);
  const self = classify(m({ remoteJid: '971585370247@s.whatsapp.net', fromMe: true }, { conversation: 'next' }), opts);
  assert.equal(self.type === 'chat' && self.message.self && self.message.chat_phone === '971585370247', true);
});

test('skips status, newsletters, ignored numbers, reactions and deletes', () => {
  assert.equal(classify(m({ remoteJid: 'status@broadcast' }, { conversation: 'x' }), opts).type, 'skip');
  assert.equal(classify(m({ remoteJid: '1@newsletter' }, { conversation: 'x' }), opts).type, 'skip');
  assert.equal(classify(m({ remoteJid: '447700900123@s.whatsapp.net' }, { conversation: 'x' }), opts).type, 'skip');
  assert.equal(classify(m({ remoteJid: '971501234567@s.whatsapp.net' }, { reactionMessage: { text: '👍' } }), opts).type, 'skip');
  assert.equal(classify(m({ remoteJid: '971501234567@s.whatsapp.net' }, { protocolMessage: { type: 0 } }), opts).type, 'skip');
});

test('media becomes a kind with its caption', () => {
  const r = classify(m({ remoteJid: '971501234567@s.whatsapp.net' }, { ephemeralMessage: { message: { audioMessage: { ptt: true } } } }), opts);
  assert.equal(r.type === 'chat' && r.message.kind, 'voice');
  const img = classify(m({ remoteJid: '971501234567@s.whatsapp.net' }, { imageMessage: { caption: 'Title deed' } }), opts);
  assert.equal(img.type === 'chat' && img.message.text, 'Title deed');
});

test('groups only when chosen, never his own posts', () => {
  const g = classify(m({ remoteJid: '111@g.us', participant: '971509999999@s.whatsapp.net' }, { conversation: 'Distress 2BR' }, { pushName: 'Broker' }), opts);
  assert.equal(g.type === 'group' && g.post.group_name === 'Downtown Brokers' && g.post.sender_phone === '971509999999', true);
  assert.equal(classify(m({ remoteJid: '222@g.us' }, { conversation: 'x' }), opts).type, 'skip');
  assert.equal(classify(m({ remoteJid: '111@g.us', fromMe: true }, { conversation: 'x' }), opts).type, 'skip');
});

test('chats off still reads groups', () => {
  const o = { ...opts, readChats: false };
  assert.equal(classify(m({ remoteJid: '971501234567@s.whatsapp.net' }, { conversation: 'x' }), o).type, 'skip');
  assert.equal(classify(m({ remoteJid: '111@g.us' }, { conversation: 'x' }), o).type, 'group');
});

test('only recent messages, never history', () => {
  assert.equal(isRecent(m({ remoteJid: 'a' }, {}), now), true);
  assert.equal(isRecent({ ...m({ remoteJid: 'a' }, {}), messageTimestamp: ts - 3600 } as WAMessage, now), false);
});

test('stops instead of reconnecting when logged out or replaced', () => {
  const r = { loggedOut: 401, connectionReplaced: 440, forbidden: 403, badSession: 500, multideviceMismatch: 411, restartRequired: 515 };
  assert.ok(shouldStopFor(401, r));
  assert.ok(shouldStopFor(440, r));
  assert.equal(shouldStopFor(515, r), null);
  assert.equal(shouldStopFor(undefined, r), null);
});
