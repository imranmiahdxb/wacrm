// ============================================================
// History scroll-back: which chat the reader should ask the phone about
// next, and where to start (the oldest message the CRM already has).
// Clients first, then agents, then people not sorted yet; never
// personal chats. Up to MAX_PAGES requests per chat; a chat is done
// once the phone has nothing older (the oldest message stops changing).
// Paced on the reader: one request a minute, a daily cap.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

export const MAX_PAGES = 20; // × 50 messages
export const PAGE_SIZE = 50;
const ORDER = ['owner', 'tenant', 'buyer', 'investor', 'agent', null] as const;

export interface BackfillTarget {
  conversation_id: string;
  chat_phone: string;
  oldest_id: string;
  oldest_from_me: boolean;
  oldest_ts: number; // seconds
  count: number;
}

/** Pure: after a request, did the chat move back in time? Three requests without progress = done. */
export function backfillProgress(lastOldest: string | null, oldestNow: string, stalls: number): { stalls: number; done: boolean } {
  if (lastOldest && lastOldest === oldestNow) return { stalls: stalls + 1, done: stalls + 1 >= 3 };
  return { stalls: 0, done: false };
}

export async function nextBackfillTarget(db: SupabaseClient, accountId: string, now = new Date()): Promise<BackfillTarget | null> {
  const { data: s } = await db.from('assistant_settings').select('backfill_enabled').eq('account_id', accountId).maybeSingle();
  if (!s?.backfill_enabled) return null;
  const notRecent = new Date(now.getTime() - 10 * 60_000).toISOString(); // give the phone time to answer and the upload to land

  for (const type of ORDER) {
    let q = db.from('conversations')
      .select('id, backfill_requests, backfill_stalls, backfill_last_oldest, contact:contacts!inner(phone, contact_type)')
      .eq('account_id', accountId).eq('backfill_done', false).lt('backfill_requests', MAX_PAGES)
      .or(`backfill_at.is.null,backfill_at.lt.${notRecent}`)
      .order('last_message_at', { ascending: false, nullsFirst: false }).limit(5);
    q = type ? q.eq('contact.contact_type', type) : q.is('contact.contact_type', null);
    const { data: convs } = await q;
    for (const c of convs ?? []) {
      const phone = String((c.contact as unknown as { phone: string }).phone ?? '').replace(/\D/g, '');
      const { data: oldest } = await db.from('messages').select('message_id, sender_type, created_at')
        .eq('conversation_id', c.id).not('message_id', 'is', null).not('message_id', 'like', 'pending:%')
        .order('created_at', { ascending: true }).limit(1).maybeSingle();
      if (!oldest?.message_id || phone.length < 8) {
        await db.from('conversations').update({ backfill_done: true }).eq('id', c.id);
        continue;
      }
      const p = backfillProgress(c.backfill_last_oldest as string | null, oldest.message_id as string, (c.backfill_stalls as number) ?? 0);
      if (p.done) {
        await db.from('conversations').update({ backfill_done: true, backfill_stalls: p.stalls }).eq('id', c.id);
        continue;
      }
      await db.from('conversations').update({
        backfill_requests: ((c.backfill_requests as number) ?? 0) + 1, backfill_stalls: p.stalls,
        backfill_last_oldest: oldest.message_id, backfill_at: now.toISOString(),
      }).eq('id', c.id);
      return {
        conversation_id: c.id as string,
        chat_phone: phone,
        oldest_id: oldest.message_id as string,
        oldest_from_me: oldest.sender_type !== 'customer',
        oldest_ts: Math.floor(Date.parse(oldest.created_at as string) / 1000),
        count: PAGE_SIZE,
      };
    }
  }
  return null;
}
