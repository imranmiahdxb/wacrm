// ============================================================
// Background work, driven by the reader on the Mac (it calls in every
// 10 minutes), so nothing depends on a paid scheduler:
//  - sort a few untagged contacts from the backlog (history and quiet
//    chats), a handful per tick, within the daily cap;
//  - once a day from 8am, the follow-up sweep: chats that went quiet
//    get a chase task with a drafted message.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { autoSortContact } from './auto-sort';
import { runFollowupSweep } from './followup';
import { localMinutes } from './human-timing';
import { todayIn } from './tasks';

export const SORTS_PER_TICK = 8;
const SWEEP_FROM_MINUTES = 8 * 60;

export interface TickResult {
  sorted: number;
  sweep: number | null;
}

export async function runTick(db: SupabaseClient, accountId: string, now = new Date()): Promise<TickResult> {
  const { data: s } = await db
    .from('assistant_settings')
    .select('operator_name, timezone, last_sweep_on')
    .eq('account_id', accountId)
    .maybeSingle();
  const operatorName = (s?.operator_name as string | undefined) ?? 'Imran';
  const timezone = (s?.timezone as string | undefined) ?? 'Asia/Dubai';
  await db.from('assistant_settings').upsert({ account_id: accountId, last_tick_at: now.toISOString() }, { onConflict: 'account_id' });

  // Sort backlog: untagged contacts never looked at, most recently active first.
  let sorted = 0;
  const { data: backlog } = await db
    .from('conversations')
    .select('id, contact_id, contact:contacts!inner(contact_type, auto_sorted_at, do_not_contact)')
    .eq('account_id', accountId)
    .is('contact.contact_type', null)
    .is('contact.auto_sorted_at', null)
    .eq('contact.do_not_contact', false)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(SORTS_PER_TICK);
  for (const row of backlog ?? []) {
    const r = await autoSortContact(db, accountId, row.contact_id as string, row.id as string, { operatorName, timezone });
    if (r !== 'skipped') sorted++;
  }

  // Daily follow-up sweep, once, from 8am his time.
  let sweep: number | null = null;
  const today = todayIn(timezone, now);
  if (s?.last_sweep_on !== today && localMinutes(now, timezone) >= SWEEP_FROM_MINUTES) {
    await db.from('assistant_settings').update({ last_sweep_on: today }).eq('account_id', accountId);
    sweep = await runFollowupSweep(db, accountId, operatorName, timezone, now);
  }
  return { sorted, sweep };
}
