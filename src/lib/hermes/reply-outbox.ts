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

export const MANUAL_PER_HOUR = 60;
export const READER_ONLINE_MS = 5 * 60_000;

export class ManualSendError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/**
 * A message Imran typed in the CRM inbox: shown in the thread straight
 * away as "sending", and sent by the reader on his Mac within seconds,
 * as him. No cover-mode rules apply: he chose to send it.
 */
export async function queueManualSend(
  db: SupabaseClient,
  accountId: string,
  r: { conversationId: string; text: string; senderId: string | null },
  now = new Date(),
): Promise<{ messageId: string }> {
  const text = r.text.trim();
  if (!text) throw new ManualSendError('Message is empty');
  if (text.length > 1500) throw new ManualSendError('Message is too long (1,500 characters max)');
  const [{ data: conv }, { data: s }, { count: lastHour }] = await Promise.all([
    db.from('conversations').select('id, contact_id, contact:contacts(phone)').eq('account_id', accountId).eq('id', r.conversationId).maybeSingle(),
    db.from('assistant_settings').select('reader_seen_at').eq('account_id', accountId).maybeSingle(),
    db.from('reply_outbox').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('kind', 'manual').gte('created_at', new Date(now.getTime() - 3600_000).toISOString()),
  ]);
  const phone = ((conv?.contact as { phone?: string | null } | null)?.phone ?? '').replace(/\D/g, '');
  if (!conv || phone.length < 8) throw new ManualSendError('This chat has no phone number to send to', 404);
  if (!s?.reader_seen_at || now.getTime() - Date.parse(s.reader_seen_at as string) > READER_ONLINE_MS) {
    throw new ManualSendError('Your Mac reader is offline, so this can’t be sent. Send it from your phone, or check the Mac is on.', 503);
  }
  if ((lastHour ?? 0) >= MANUAL_PER_HOUR) throw new ManualSendError('That’s a lot of messages this hour. Please send the rest from your phone.', 429);

  const { data: msg, error } = await db
    .from('messages')
    .insert({
      conversation_id: conv.id, sender_type: 'agent', sender_id: r.senderId, content_type: 'text', content_text: text,
      message_id: `pending:${crypto.randomUUID()}`, status: 'sending', created_at: now.toISOString(),
    })
    .select('id')
    .single();
  if (error || !msg) throw new ManualSendError('Could not save the message', 500);
  await db.from('conversations').update({ last_message_text: text.slice(0, 500), last_message_at: now.toISOString() }).eq('id', conv.id);
  const { error: qErr } = await db.from('reply_outbox').insert({
    account_id: accountId, contact_id: conv.contact_id, conversation_id: conv.id, to_phone: phone, text,
    send_after: now.toISOString(), kind: 'manual', message_row_id: msg.id, sent_by: r.senderId,
  });
  if (qErr) {
    await db.from('messages').update({ status: 'failed', error_title: 'Could not queue' }).eq('id', msg.id);
    throw new ManualSendError('Could not queue the message', 500);
  }
  return { messageId: msg.id as string };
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
  kind?: 'cover' | 'manual';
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

  // His own messages first: no cover rules, just send them, oldest first.
  const { data: manual } = await db
    .from('reply_outbox')
    .update({ status: 'sending', claimed_at: now.toISOString() })
    .eq('account_id', accountId)
    .eq('kind', 'manual')
    .eq('status', 'scheduled')
    .lte('send_after', now.toISOString())
    .select('id, to_phone, text, reply_to_wa_id, created_at');
  if (manual?.length) {
    return manual
      .sort((a, b) => Date.parse(a.created_at as string) - Date.parse(b.created_at as string))
      .map((m) => ({ id: m.id as string, to_phone: m.to_phone as string, text: m.text as string, reply_to_wa_id: null, kind: 'manual' as const }));
  }

  const s = await loadSendingSettings(db, accountId);
  const [{ count: hour }, { count: day }] = await Promise.all([
    db.from('reply_outbox').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('kind', 'cover').eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 3600_000).toISOString()),
    db.from('reply_outbox').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('kind', 'cover').eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 86400_000).toISOString()),
  ]);
  const rule = checkClaim(s, now, hour ?? 0, day ?? 0);

  const { data: due } = await db
    .from('reply_outbox')
    .select('id, contact_id, conversation_id, to_phone, text, reply_to_wa_id')
    .eq('account_id', accountId)
    .eq('kind', 'cover')
    .eq('status', 'scheduled')
    .lte('send_after', now.toISOString())
    .order('send_after', { ascending: true })
    .limit(5);
  if (!due?.length) return [];

  if (!rule.ok) {
    // Switched off or cover ended: drop them. Hours or limits: leave them waiting.
    if (rule.why === 'sending is switched off' || rule.why === 'cover mode is off') {
      await db.from('reply_outbox').update({ status: 'cancelled', error: rule.why }).eq('account_id', accountId).eq('kind', 'cover').eq('status', 'scheduled').lte('send_after', now.toISOString());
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
    .select('id, contact_id, conversation_id, text, status, kind, message_row_id')
    .eq('account_id', accountId)
    .eq('id', res.id)
    .maybeSingle();
  if (!row || row.status !== 'sending') return;

  if (row.kind === 'manual') {
    await recordManualResult(db, row as ManualRow, res, now);
    return;
  }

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

interface ManualRow {
  id: string;
  conversation_id: string;
  text: string;
  message_row_id: string | null;
}

/** His typed message went out (or didn't): update its bubble in the thread. */
async function recordManualResult(
  db: SupabaseClient,
  row: ManualRow,
  res: { ok: boolean; wa_message_id?: string | null; error?: string | null },
  now: Date,
): Promise<void> {
  if (!res.ok) {
    await db.from('reply_outbox').update({ status: 'failed', error: (res.error ?? 'send failed').slice(0, 300) }).eq('id', row.id);
    if (row.message_row_id) {
      await db.from('messages').update({ status: 'failed', error_title: 'Not sent', error_details: (res.error ?? 'send failed').slice(0, 300) }).eq('id', row.message_row_id);
    }
    return;
  }
  await db.from('reply_outbox').update({ status: 'sent', sent_at: now.toISOString(), wa_message_id: res.wa_message_id ?? null }).eq('id', row.id);
  if (!row.message_row_id) return;
  if (res.wa_message_id) {
    // If his phone's copy of this message already arrived first, keep one bubble, not two.
    const { data: dupe } = await db.from('messages').select('id').eq('conversation_id', row.conversation_id).eq('message_id', res.wa_message_id).maybeSingle();
    if (dupe?.id && dupe.id !== row.message_row_id) await db.from('messages').delete().eq('id', dupe.id);
  }
  await db.from('messages').update({ status: 'sent', message_id: res.wa_message_id ?? `sent:${row.id}` }).eq('id', row.message_row_id);
  // He replied himself: his drafted reply and any waiting cover reply for this person are done.
  const { data: o } = await db.from('reply_outbox').select('account_id, contact_id').eq('id', row.id).maybeSingle();
  if (o) {
    await db.from('tasks').update({ status: 'done', completed_at: now.toISOString(), sent_by_hand_at: now.toISOString() })
      .eq('account_id', o.account_id).eq('contact_id', o.contact_id).eq('type', 'whatsapp').eq('source', 'assistant').eq('status', 'open');
    await db.from('reply_outbox').update({ status: 'cancelled', error: 'he replied himself' })
      .eq('account_id', o.account_id).eq('contact_id', o.contact_id).eq('kind', 'cover').eq('status', 'scheduled');
  }
}
