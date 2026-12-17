// ============================================================
// Hermes Agent sending as Imran — through the reader, never Meta.
//
// Rules it cannot switch off:
//   • never anyone marked do-not-contact,
//   • text only, max 20 an hour and 60 a day from the agent,
//   • FIRST CONTACT (a number that has never messaged him: outreach) is
//     allowed since 17 Dec, but at most 10 an hour and 30 a day, spaced
//     2–5 minutes apart like a person working down a list,
//   • the reader's own brake and human typing pace still apply.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { ManualSendError, queueManualSend } from '@/lib/hermes/reply-outbox';
import { phone9 } from '@/lib/hermes/phone9';
import { nextSendAt } from '@/lib/hermes/outreach';
import { ownerOf } from '@/lib/hermes/deal-desk';
import { logActivity } from '@/lib/hermes/tasks';

export const AGENT_PER_HOUR = 20;
export const AGENT_PER_DAY = 60;
export const FIRST_PER_HOUR = 10;
export const FIRST_PER_DAY = 30;
const FIRST_ACTION = 'agent.first_contact';

export interface AgentSendResult {
  messageId: string;
  conversationId: string;
  contactId: string;
  firstContact: boolean;
  contactCreated: boolean;
  sendAfter: string;
}

/** Pure: may the agent send right now, given what it has sent recently? */
export function agentCapReason(lastHour: number, lastDay: number): string | null {
  if (lastHour >= AGENT_PER_HOUR) return `Hermes has sent ${AGENT_PER_HOUR} messages this hour. Wait, or send the rest from your phone.`;
  if (lastDay >= AGENT_PER_DAY) return `Hermes has sent ${AGENT_PER_DAY} messages today. Send the rest from your phone.`;
  return null;
}

/** Pure: may another first message to a new number go out? */
export function firstContactCapReason(lastHour: number, lastDay: number): string | null {
  if (lastHour >= FIRST_PER_HOUR) return `${FIRST_PER_HOUR} first messages to new numbers this hour already. To protect your number, wait for the next hour.`;
  if (lastDay >= FIRST_PER_DAY) return `${FIRST_PER_DAY} first messages to new numbers today already. To protect your number, the rest go tomorrow.`;
  return null;
}

/** +971 50…, 00971 50…, 050…, 50… → 97150… (digits, with country code). */
export function toIntl(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = `971${d.slice(1)}`;
  else if (d.length === 9 && d.startsWith('5')) d = `971${d}`;
  return d.length >= 10 && d.length <= 15 ? d : null;
}

export async function agentSend(
  db: SupabaseClient,
  accountId: string,
  r: { to?: string | null; contactId?: string | null; name?: string | null; text: string },
  now = new Date(),
): Promise<AgentSendResult> {
  let contact: { id: string; do_not_contact: boolean | null } | null = null;
  let contactCreated = false;
  if (r.contactId) {
    const { data } = await db.from('contacts').select('id, do_not_contact').eq('account_id', accountId).eq('id', r.contactId).maybeSingle();
    contact = data;
  } else {
    const intl = toIntl(r.to ?? '');
    if (!intl) throw new ManualSendError("'to' must be a phone number (e.g. +971501234567 or 0501234567)", 400);
    const { data } = await db.from('contacts').select('id, do_not_contact').eq('account_id', accountId).eq('phone9', phone9(intl)!)
      .order('updated_at', { ascending: false }).limit(1).maybeSingle();
    contact = data;
    if (!contact) {
      const acct = await ownerOf(db, accountId);
      const { data: made, error } = await db.from('contacts').insert({ account_id: accountId, user_id: acct?.owner, phone: `+${intl}`, name: r.name?.trim() || null })
        .select('id, do_not_contact').single();
      if (error || !made) throw new ManualSendError('Could not save the new contact', 500);
      contact = made;
      contactCreated = true;
    }
  }
  if (!contact) throw new ManualSendError('Contact not found', 404);
  if (contact.do_not_contact) throw new ManualSendError('This contact is marked do-not-contact.', 403);

  let { data: conv } = await db
    .from('conversations').select('id').eq('account_id', accountId).eq('contact_id', contact.id)
    .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  let firstContact = contactCreated;
  if (!conv) {
    const acct = await ownerOf(db, accountId);
    const { data: made } = await db.from('conversations').insert({ account_id: accountId, user_id: acct?.owner, contact_id: contact.id }).select('id').single();
    if (!made) throw new ManualSendError('Could not open the chat', 500);
    conv = made;
    firstContact = true;
  } else {
    const { count: fromThem } = await db
      .from('messages').select('id', { count: 'exact', head: true })
      .eq('conversation_id', conv.id).eq('sender_type', 'customer');
    if (!fromThem) firstContact = true;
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

  let sendAfter = now;
  if (firstContact) {
    const firstRows = () => db.from('activity_log').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('action', FIRST_ACTION);
    const [{ count: fh }, { count: fd }, { data: last }] = await Promise.all([
      firstRows().gte('created_at', hourAgo),
      firstRows().gte('created_at', dayAgo),
      db.from('reply_outbox').select('send_after').eq('account_id', accountId).eq('kind', 'manual')
        .in('status', ['scheduled', 'sending']).order('send_after', { ascending: false }).limit(1).maybeSingle(),
    ]);
    const firstCap = firstContactCapReason(fh ?? 0, fd ?? 0);
    if (firstCap) throw new ManualSendError(firstCap, 429);
    sendAfter = new Date(nextSendAt(last ? Date.parse(last.send_after as string) : null, now.getTime()));
  }

  const { messageId } = await queueManualSend(db, accountId, { conversationId: conv.id as string, text: r.text, senderId: null, sendAfter }, now);
  if (firstContact) {
    await logActivity(db, accountId, { actor: 'hermes', action: FIRST_ACTION, record_type: 'contact', record_id: contact.id, payload: { send_after: sendAfter.toISOString() } });
  }
  return { messageId, conversationId: conv.id as string, contactId: contact.id, firstContact, contactCreated, sendAfter: sendAfter.toISOString() };
}
