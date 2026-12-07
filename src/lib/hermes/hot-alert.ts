// ============================================================
// Hot leads: when a client is ready to act and waiting on Imran,
// put it in front of him straight away.
//
//  - Needs you: one "Reply to … 🔥 …" card at the top (closes itself
//    when he replies, from his phone or the CRM).
//  - Google Calendar: that card syncs as an event with a pop-up, so
//    his phone buzzes (quiet 23:00–08:00 Dubai: it buzzes at 08:00).
//  - The CRM bell: a notification that opens the chat.
//  - WhatsApp "Message yourself": a short note with a link to the chat.
//
// Only while the chat is waiting on him (their message is the latest,
// under 3 hours old), at most once per person every 6 hours, and at
// most 15 a day, so old chats read in the background never ring.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { syncCalendar } from '@/lib/google/calendar';
import { localToUtcIso } from './tasks';

/** Marks the note to himself, so its copy coming back is never read as an instruction. */
export const HOT_PREFIX = '🔥 Hermes';
export const HOT_STAGES: Record<string, string> = { offer: 'an offer is on the table', agreed: 'terms agreed', paperwork: 'paperwork stage' };
const FRESH_MS = 3 * 3600_000;
const AGAIN_MS = 6 * 3600_000;
const DAILY_CAP = 15;

export interface HotInput {
  /** The model's reason, or null. */
  aiHot: string | null;
  prevStage: string | null;
  newStage: string | null;
  /** The latest message in the chat is theirs (he hasn't replied yet). */
  lastFromThem: boolean;
  lastAt: number;
  now: number;
  lastAlertAt: number | null;
}

/** Pure: why this chat needs him now, or null. */
export function hotReason(x: HotInput): string | null {
  if (!x.lastFromThem || !Number.isFinite(x.lastAt) || x.now - x.lastAt > FRESH_MS) return null;
  if (x.lastAlertAt && x.now - x.lastAlertAt < AGAIN_MS) return null;
  const stage = x.newStage && x.newStage !== x.prevStage ? HOT_STAGES[x.newStage] ?? null : null;
  const why = (x.aiHot ?? stage ?? '').trim();
  return why ? why.slice(0, 120) : null;
}

/** Pure: when the phone may buzz. Between 23:00 and 08:00 Dubai, it waits until 08:00. */
export function buzzTime(now: Date, timeZone = 'Asia/Dubai'): Date {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone }).format(now));
  if (hour >= 8 && hour < 23) return now;
  const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(d);
  const eight = Date.parse(localToUtcIso(day(now), '08:00', timeZone));
  return new Date(eight > now.getTime() ? eight : Date.parse(localToUtcIso(day(new Date(now.getTime() + 86400_000)), '08:00', timeZone)));
}

/** Pure: the note to himself. */
export function hotNote(who: string, why: string, said: string | null, phone: string | null): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return [
    `${HOT_PREFIX} · hot lead`,
    `${who}: ${why}`,
    said ? `They said: "${said.replace(/\s+/g, ' ').slice(0, 200)}"` : null,
    digits ? `Reply: https://wa.me/${digits}` : null,
  ].filter(Boolean).join('\n');
}

export async function alertHot(
  db: SupabaseClient,
  accountId: string,
  a: { contactId: string; conversationId: string; who: string; phone: string | null; why: string; said: string | null; timezone: string },
  now = new Date(),
): Promise<boolean> {
  const [{ data: s }, { data: acct }, { count: today }] = await Promise.all([
    db.from('assistant_settings').select('hot_alerts, operator_phone').eq('account_id', accountId).maybeSingle(),
    db.from('accounts').select('owner_user_id').eq('id', accountId).maybeSingle(),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('account_id', accountId).gte('hot_alert_at', new Date(now.getTime() - 86400_000).toISOString()),
  ]);
  if (s?.hot_alerts === false || (today ?? 0) >= DAILY_CAP) return false;

  // Claim it first, so two readers of the same chat can't both ring.
  const { data: claimed } = await db.from('contacts')
    .update({ hot_alert_at: now.toISOString(), hot_reason: a.why })
    .eq('account_id', accountId).eq('id', a.contactId)
    .or(`hot_alert_at.is.null,hot_alert_at.lt.${new Date(now.getTime() - AGAIN_MS).toISOString()}`)
    .select('id');
  if (!claimed?.length) return false;

  // 1. Needs you (one card per person) — also the phone buzz, via Google Calendar.
  const card = {
    title: `Reply to ${a.who}: 🔥 ${a.why}`,
    reason: a.said ? `They said: ${a.said.slice(0, 200)}` : 'Hot lead',
    due_at: buzzTime(now, a.timezone).toISOString(),
    priority: 1,
  };
  const { data: open } = await db.from('tasks').select('id')
    .eq('account_id', accountId).eq('contact_id', a.contactId).eq('type', 'approval').eq('source', 'assistant').eq('status', 'open')
    .like('title', 'Reply to%').limit(1).maybeSingle();
  if (open) await db.from('tasks').update(card).eq('id', open.id);
  else await db.from('tasks').insert({ account_id: accountId, contact_id: a.contactId, type: 'approval', source: 'assistant', ...card });

  // 2. The CRM bell.
  if (acct?.owner_user_id) {
    await db.from('notifications').insert({
      account_id: accountId, user_id: acct.owner_user_id, type: 'hot_lead', conversation_id: a.conversationId, contact_id: a.contactId,
      title: `🔥 ${a.who}`, body: a.why,
    }).then(({ error }) => error && console.error('[hermes/hot] notification:', error.message));
  }

  // 3. A note in his "Message yourself" chat, sent by the reader.
  const own = String(s?.operator_phone ?? '').replace(/\D/g, '');
  if (own.length >= 8) {
    const { data: me } = await db.from('contacts').select('id').eq('account_id', accountId).in('phone', [`+${own}`, own]).limit(1).maybeSingle();
    const { data: conv } = me ? await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', me.id).limit(1).maybeSingle() : { data: null };
    if (me && conv) {
      await db.from('reply_outbox').insert({
        account_id: accountId, contact_id: me.id, conversation_id: conv.id, to_phone: own,
        text: hotNote(a.who, a.why, a.said, a.phone).slice(0, 1500), send_after: now.toISOString(), kind: 'manual',
      }).then(({ error }) => error && console.error('[hermes/hot] note to self:', error.message));
    }
  }

  await syncCalendar(db, accountId, now).catch((e) => console.error('[hermes/hot] calendar:', (e as Error).message));
  return true;
}
