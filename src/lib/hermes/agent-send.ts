// ============================================================
// Hermes Agent sending as Imran — through the Mac reader, never Meta.
//
// Hermes has full control of the CRM, but the number is protected by
// rules it cannot switch off:
//   • only people who have messaged him before (no cold numbers),
//   • never anyone marked do-not-contact,
//   • text only, max 20 an hour and 60 a day from the agent,
//   • the reader's own brake and human typing pace still apply.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';
import { ManualSendError, queueManualSend } from '@/lib/hermes/reply-outbox';

export const AGENT_PER_HOUR = 20;
export const AGENT_PER_DAY = 60;

export interface AgentSendResult {
  messageId: string;
  conversationId: string;
  contactId: string;
}

/** Pure: may the agent send right now, given what it has sent recently? */
export function agentCapReason(lastHour: number, lastDay: number): string | null {
  if (lastHour >= AGENT_PER_HOUR) return `Hermes has sent ${AGENT_PER_HOUR} messages this hour. Wait, or send the rest from your phone.`;
  if (lastDay >= AGENT_PER_DAY) return `Hermes has sent ${AGENT_PER_DAY} messages today. Send the rest from your phone.`;
  return null;
}

export async function agentSend(
  db: SupabaseClient,
  accountId: string,
  r: { to?: string | null; contactId?: string | null; text: string },
  now = new Date(),
): Promise<AgentSendResult> {
  let contactQuery = db.from('contacts').select('id, do_not_contact').eq('account_id', accountId);
  if (r.contactId) {
    contactQuery = contactQuery.eq('id', r.contactId);
  } else {
    const digits = parseInternationalPhone(r.to ?? '');
    if (!digits) throw new ManualSendError("'to' must be an international number with + and country code", 400);
    contactQuery = contactQuery.in('phone', [digits, `+${digits}`]);
  }
  const { data: contact } = await contactQuery.limit(1).maybeSingle();
  if (!contact) {
    throw new ManualSendError('This number has never messaged you. To protect your number, Hermes only messages people you already chat with. Send the first message from your phone.', 403);
  }
  if (contact.do_not_contact) throw new ManualSendError('This contact is marked do-not-contact.', 403);

  const { data: conv } = await db
    .from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contact.id)
    .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  if (!conv) throw new ManualSendError('No chat with this contact yet. Send the first message from your phone.', 403);
  const { count: fromThem } = await db
    .from('messages').select('id', { count: 'exact', head: true })
    .eq('conversation_id', conv.id).eq('sender_type', 'customer');
  if (!fromThem) {
    throw new ManualSendError('They have never replied to you. To protect your number, Hermes only messages people who have messaged you. Send it from your phone.', 403);
  }

  const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
  const dayAgo = new Date(now.getTime() - 86400_000).toISOString();
  const agentRows = () =>
    db.from('reply_outbox').select('id', { count: 'exact', head: true })
      .eq('account_id', accountId).eq('kind', 'manual').is('sent_by', null);
  const [{ count: lastHour }, { count: lastDay }] = await Promise.all([
    agentRows().gte('created_at', hourAgo),
    agentRows().gte('created_at', dayAgo),
  ]);
  const cap = agentCapReason(lastHour ?? 0, lastDay ?? 0);
  if (cap) throw new ManualSendError(cap, 429);

  const { messageId } = await queueManualSend(db, accountId, { conversationId: conv.id as string, text: r.text, senderId: null }, now);
  return { messageId, conversationId: conv.id as string, contactId: contact.id as string };
}
