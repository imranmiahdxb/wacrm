// ============================================================
// Cover-mode replies that go out through the reader on Imran's Mac.
//
// A reply waits here until its human-paced time. The reader claims due
// replies and sends them; every claim re-checks the rules, so a reply
// is dropped if, meanwhile, sending was switched off, cover mode ended,
// he answered himself, or the person went quiet for 24 hours.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { inHours, replyDelays, scheduleReplyAt, type MsgTime } from './human-timing';
import { logActivity } from './tasks';
import { coverActive } from './cover-state';

export const REPLY_WINDOW_MS = 24 * 3600_000;
const STALE_CLAIM_MS = 10 * 60_000;

export interface SendingSettings {
  cover_send_enabled: boolean;
  cover_until: string | null;
  timezone: string;
  reply_hours_start: string;
  reply_hours_end: string;
  max_replies_hour: number;
  max_replies_day: number;
}

export async function loadSendingSettings(db: SupabaseClient, accountId: string): Promise<SendingSettings> {
  const { data } = await db
    .from('assistant_settings')
    .select('cover_send_enabled, cover_until, timezone, reply_hours_start, reply_hours_end, max_replies_hour, max_replies_day')
    .eq('account_id', accountId)
    .maybeSingle();
  return {
    cover_send_enabled: data?.cover_send_enabled === true,
    cover_until: data?.cover_until ?? null,
    timezone: data?.timezone ?? 'Asia/Dubai',
    reply_hours_start: String(data?.reply_hours_start ?? '08:30').slice(0, 5),
    reply_hours_end: String(data?.reply_hours_end ?? '22:30').slice(0, 5),
    max_replies_hour: data?.max_replies_hour ?? 8,
    max_replies_day: data?.max_replies_day ?? 40,
  };
}

/** His reply delays over the last 30 days, from chats in the CRM. */
async function loadDelays(db: SupabaseClient, accountId: string): Promise<number[]> {
  const { data } = await db
    .from('messages')
    .select('conversation_id, sender_type, created_at, conversations!inner(account_id)')
    .eq('conversations.account_id', accountId)
    .gte('created_at', new Date(Date.now() - 30 * 86400_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(3000);
  return replyDelays((data ?? []) as unknown as MsgTime[]);
}

/** Queues a reply at his pace. A newer reply to the same person replaces a waiting one. */
export async function scheduleCoverReply(
  db: SupabaseClient,
  accountId: string,
  r: { contactId: string; conversationId: string; phone: string; text: string },
  settings: SendingSettings,
  now = new Date(),
): Promise<string> {
  const [{ data: lastIn }, delays] = await Promise.all([
    db
      .from('messages')
      .select('message_id')
      .eq('conversation_id', r.conversationId)
      .eq('sender_type', 'customer')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    loadDelays(db, accountId),
  ]);
  const sendAfter = scheduleReplyAt(now, delays, r.text.length, {
    timeZone: settings.timezone, start: settings.reply_hours_start, end: settings.reply_hours_end,
  });
  await db
    .from('reply_outbox')
    .update({ status: 'cancelled', error: 'replaced by a newer reply' })
    .eq('account_id', accountId)
    .eq('contact_id', r.contactId)
    .eq('status', 'scheduled');
  const { error } = await db.from('reply_outbox').insert({
    account_id: accountId,
    contact_id: r.contactId,
    conversation_id: r.conversationId,
    to_phone: r.phone.replace(/\D/g, ''),
    text: r.text.slice(0, 1500),
    reply_to_wa_id: (lastIn?.message_id as string | undefined) ?? null,
    send_after: sendAfter.toISOString(),
  });
  if (error) throw new Error(`outbox insert failed: ${error.message}`);
  return sendAfter.toISOString();
}

/** He answered himself: nothing of ours goes out to that person. */
export async function cancelWaitingReplies(db: SupabaseClient, accountId: string, contactId: string, why: string): Promise<void> {
  await db
    .from('reply_outbox')
    .update({ status: 'cancelled', error: why })
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .eq('status', 'scheduled');
}

export interface ClaimedReply {
  id: string;
  to_phone: string;
  text: string;
  reply_to_wa_id: string | null;
}

export type ClaimRule = { ok: true } | { ok: false; why: string };

/** Rules every reply must pass at the moment it would go out. Pure, so it can be tested. */
export function checkClaim(
  s: SendingSettings,
  now: Date,
  sentLastHour: number,
  sentToday: number,
): ClaimRule {
  if (!s.cover_send_enabled) return { ok: false, why: 'sending is switched off' };
  if (!coverActive(s.cover_until, now)) return { ok: false, why: 'cover mode is off' };
  if (!inHours(now, s.timezone, s.reply_hours_start, s.reply_hours_end)) return { ok: false, why: 'outside reply hours' };
  if (sentLastHour >= s.max_replies_hour) return { ok: false, why: 'hourly limit reached' };
  if (sentToday >= s.max_replies_day) return { ok: false, why: 'daily limit reached' };
  return { ok: true };
}

/** Gives the reader the replies that are due now and still allowed. At most one per call. */
export async function claimDueReplies(db: SupabaseClient, accountId: string, now = new Date()): Promise<ClaimedReply[]> {
  await db.from('assistant_settings').upsert({ account_id: accountId, reader_seen_at: now.toISOString() }, { onConflict: 'account_id' });

  // A claim with no result for 10 minutes is treated as failed, never retried blindly.
  await db
    .from('reply_outbox')
    .update({ status: 'failed', error: 'no answer from the reader' })
    .eq('account_id', accountId)
    .eq('status', 'sending')
    .lt('claimed_at', new Date(now.getTime() - STALE_CLAIM_MS).toISOString());

  const s = await loadSendingSettings(db, accountId);
  const [{ count: hour }, { count: day }] = await Promise.all([
    db.from('reply_outbox').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 3600_000).toISOString()),
    db.from('reply_outbox').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 86400_000).toISOString()),
  ]);
  const rule = checkClaim(s, now, hour ?? 0, day ?? 0);

  const { data: due } = await db
    .from('reply_outbox')
    .select('id, contact_id, conversation_id, to_phone, text, reply_to_wa_id')
    .eq('account_id', accountId)
    .eq('status', 'scheduled')
    .lte('send_after', now.toISOString())
    .order('send_after', { ascending: true })
    .limit(5);
  if (!due?.length) return [];

  if (!rule.ok) {
    // Switched off or cover ended: drop them. Hours or limits: leave them waiting.
    if (rule.why === 'sending is switched off' || rule.why === 'cover mode is off') {
      await db.from('reply_outbox').update({ status: 'cancelled', error: rule.why }).eq('account_id', accountId).eq('status', 'scheduled').lte('send_after', now.toISOString());
    }
    return [];
  }

  for (const r of due) {
    const [{ data: contact }, { data: lastIn }, { data: lastOut }] = await Promise.all([
      db.from('contacts').select('do_not_contact').eq('id', r.contact_id).maybeSingle(),
      db.from('messages').select('created_at').eq('conversation_id', r.conversation_id).eq('sender_type', 'customer').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      db.from('messages').select('created_at').eq('conversation_id', r.conversation_id).eq('sender_type', 'agent').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ]);
    const lastInAt = lastIn ? Date.parse(lastIn.created_at as string) : 0;
    const lastOutAt = lastOut ? Date.parse(lastOut.created_at as string) : 0;
    let why: string | null = null;
    if (contact?.do_not_contact) why = 'marked do not contact';
    else if (!lastInAt || now.getTime() - lastInAt > REPLY_WINDOW_MS) why = 'they have not written in 24 hours';
    else if (lastOutAt > lastInAt) why = 'already answered';
    if (why) {
      await db.from('reply_outbox').update({ status: 'cancelled', error: why }).eq('id', r.id);
      continue;
    }
    const { data: claimed } = await db
      .from('reply_outbox')
      .update({ status: 'sending', claimed_at: now.toISOString() })
      .eq('id', r.id)
      .eq('status', 'scheduled')
      .select('id, to_phone, text, reply_to_wa_id');
    if (claimed?.length) return claimed as ClaimedReply[];
  }
  return [];
}

/** The reader reports back. Sent replies join the thread; failures go to Imran as a task. */
export async function recordReplyResult(
  db: SupabaseClient,
  accountId: string,
  res: { id: string; ok: boolean; wa_message_id?: string | null; error?: string | null },
  now = new Date(),
): Promise<void> {
  const { data: row } = await db
    .from('reply_outbox')
    .select('id, contact_id, conversation_id, text, status')
    .eq('account_id', accountId)
    .eq('id', res.id)
    .maybeSingle();
  if (!row || row.status !== 'sending') return;

  if (!res.ok) {
    await db.from('reply_outbox').update({ status: 'failed', error: (res.error ?? 'send failed').slice(0, 300) }).eq('id', row.id);
    await db.from('tasks').insert({
      account_id: accountId, contact_id: row.contact_id, type: 'whatsapp', source: 'assistant', priority: 1,
      title: 'Cover reply could not be sent', reason: (res.error ?? 'send failed').slice(0, 300),
      draft_message: row.text, due_at: now.toISOString(),
    });
    return;
  }

  await db.from('reply_outbox').update({ status: 'sent', sent_at: now.toISOString(), wa_message_id: res.wa_message_id ?? null }).eq('id', row.id);
  if (res.wa_message_id) {
    await db.from('messages').upsert(
      { conversation_id: row.conversation_id, sender_type: 'agent', content_type: 'text', content_text: row.text, message_id: res.wa_message_id, status: 'sent', created_at: now.toISOString() },
      { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
    );
  }
  await db.from('conversations').update({ last_message_text: row.text, last_message_at: now.toISOString(), updated_at: now.toISOString() }).eq('id', row.conversation_id);
  await db.from('tasks').update({ status: 'done', completed_at: now.toISOString() })
    .eq('account_id', accountId).eq('contact_id', row.contact_id).eq('type', 'whatsapp').eq('source', 'assistant').eq('status', 'open');
  await logActivity(db, accountId, {
    actor: 'assistant', action: 'cover.reply', record_type: 'conversation', record_id: row.conversation_id as string,
    payload: { replied: (row.text as string).slice(0, 300), via: 'reader' },
  });
}
