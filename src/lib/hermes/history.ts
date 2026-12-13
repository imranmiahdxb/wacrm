// ============================================================
// Learning from Imran's chat history.
//
// When the reader links, WhatsApp hands it his chat history. The reader
// uploads it here in pieces. For each one-to-one chat:
//  - every reply he wrote becomes a style example (what they said →
//    what he answered), so drafts sound like him;
//  - the most recent part of the chat is filed in the CRM (contact,
//    conversation, messages) so auto-sort can work out who everyone is
//    and the follow-up engine knows where each chat stands.
// Nothing here triggers drafts, automations or replies: it is history.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { findOrCreateContact, findOrCreateConversation } from '@/lib/whatsapp/inbound-processor';
import { normalizePhone } from '@/lib/whatsapp/phone-utils';
import { scrubPersonal } from './style';

export interface HistoryMessage {
  id: string;
  from_me: boolean;
  text: string;
  sent_at: string;
}

export interface HistoryChat {
  chat_phone: string;
  push_name: string | null;
  messages: HistoryMessage[];
}

/** Per chat, how much of the recent history is filed in the inbox. */
export const FILE_RECENT = 60;

export function cleanHistory(input: unknown, maxChats = 200, maxPerChat = 3000): HistoryChat[] {
  if (!Array.isArray(input)) return [];
  const out: HistoryChat[] = [];
  for (const c of input.slice(0, maxChats)) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    const phone = typeof r.chat_phone === 'string' ? r.chat_phone.replace(/\D/g, '') : '';
    if (phone.length < 8 || phone.length > 15 || !Array.isArray(r.messages)) continue;
    const messages: HistoryMessage[] = [];
    for (const m of r.messages.slice(0, maxPerChat)) {
      if (!m || typeof m !== 'object') continue;
      const x = m as Record<string, unknown>;
      if (typeof x.id !== 'string' || !x.id || typeof x.text !== 'string' || !x.text.trim()) continue;
      if (typeof x.sent_at !== 'string' || Number.isNaN(Date.parse(x.sent_at))) continue;
      messages.push({ id: x.id.slice(0, 128), from_me: x.from_me === true, text: x.text.trim().slice(0, 4000), sent_at: new Date(x.sent_at).toISOString() });
    }
    if (!messages.length) continue;
    messages.sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at));
    out.push({ chat_phone: phone, push_name: typeof r.push_name === 'string' && r.push_name.trim() ? r.push_name.trim().slice(0, 120) : null, messages });
  }
  return out;
}

export interface HistoryPair {
  wa_id: string;
  context: string | null;
  reply: string;
  is_opener: boolean;
  sent_at: string;
}

/**
 * His replies with what they answered. Consecutive messages from the same
 * side are one turn; a reply more than 3 days after their message is
 * still his style, so it is kept. Personal details are scrubbed.
 */
export function pairsFromChat(messages: HistoryMessage[]): HistoryPair[] {
  const turns: Array<{ me: boolean; text: string; id: string; at: string }> = [];
  for (const m of messages) {
    const last = turns[turns.length - 1];
    if (last && last.me === m.from_me) last.text += `\n${m.text}`;
    else turns.push({ me: m.from_me, text: m.text, id: m.id, at: m.sent_at });
  }
  const pairs: HistoryPair[] = [];
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (!t.me) continue;
    const reply = scrubPersonal(t.text).slice(0, 1200);
    if (reply.replace(/\[(number|email|id)\]/g, '').trim().length < 2) continue;
    const prev = i > 0 && !turns[i - 1].me ? turns[i - 1].text : null;
    pairs.push({ wa_id: t.id, context: prev ? scrubPersonal(prev).slice(-800) : null, reply, is_opener: i === 0, sent_at: t.at });
  }
  return pairs;
}

export interface HistoryResult {
  chats: number;
  messages: number;
  pairs: number;
  filed: number;
}

async function ownerOf(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle();
  return (data?.owner_user_id as string | undefined) ?? null;
}

export async function ingestHistory(db: SupabaseClient, accountId: string, chats: HistoryChat[]): Promise<HistoryResult> {
  const result: HistoryResult = { chats: 0, messages: 0, pairs: 0, filed: 0 };
  const ownerId = await ownerOf(db, accountId);
  if (!ownerId) return result;

  for (const chat of chats) {
    result.chats++;
    result.messages += chat.messages.length;

    // 1. Style: his replies, deduplicated by WhatsApp id.
    const pairs = pairsFromChat(chat.messages);
    for (let i = 0; i < pairs.length; i += 500) {
      const rows = pairs.slice(i, i + 500).map((p) => ({ account_id: accountId, source: 'whatsapp-history', chat_phone: chat.chat_phone, ...p }));
      const { error, count } = await db
        .from('style_examples')
        .upsert(rows, { onConflict: 'account_id,wa_id', ignoreDuplicates: true, count: 'exact' });
      if (error) console.error('[hermes/history] style insert failed:', error.message);
      else result.pairs += count ?? 0;
    }

    // 2. File the recent part of the chat so it can be sorted and followed up.
    const recent = chat.messages.slice(-FILE_RECENT);
    const c = await findOrCreateContact(accountId, ownerId, {
      phone: normalizePhone(chat.chat_phone), waUserId: null, waParentUserId: null, waUsername: null, name: chat.push_name ?? '',
    });
    if (!c) continue;
    const conv = await findOrCreateConversation(accountId, ownerId, c.contact.id);
    if (!conv) continue;
    const rows = recent.map((m) => ({
      conversation_id: conv.conversation.id,
      sender_type: m.from_me ? 'agent' : 'customer',
      content_type: 'text',
      content_text: m.text,
      message_id: m.id,
      status: m.from_me ? 'sent' : 'delivered',
      created_at: m.sent_at,
    }));
    const { error } = await db.from('messages').upsert(rows, { onConflict: 'conversation_id,message_id', ignoreDuplicates: true });
    if (error) {
      console.error('[hermes/history] filing failed:', error.message);
      continue;
    }
    result.filed += rows.length;
    // Keep the conversation's "last message" right, without moving it backwards.
    const last = recent[recent.length - 1];
    const { data: cur } = await db.from('conversations').select('last_message_at').eq('id', conv.conversation.id).maybeSingle();
    if (!cur?.last_message_at || Date.parse(cur.last_message_at as string) < Date.parse(last.sent_at)) {
      await db.from('conversations').update({ last_message_text: last.text.slice(0, 500), last_message_at: last.sent_at }).eq('id', conv.conversation.id);
      // Messages it hadn't seen: have Hermes read the chat again (deals, viewings, promises).
      await db.from('contacts').update({ lead_check_needed: true }).eq('id', c.contact.id);
    }
  }

  const { data: s } = await db.from('assistant_settings').select('history_messages').eq('account_id', accountId).maybeSingle();
  await db.from('assistant_settings').upsert(
    { account_id: accountId, history_messages: ((s?.history_messages as number | undefined) ?? 0) + result.messages },
    { onConflict: 'account_id' },
  );
  return result;
}
