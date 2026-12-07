// ============================================================
// Live triage, right after a batch of messages arrives (his own and
// theirs): sort anyone new into client / agent / personal, then read the
// chats that changed for deals, viewings, units and requirements.
// Bounded so it finishes well inside a request; anything left is picked
// up by the next batch or the 10-minute tick.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { loadSettings } from './assistant';
import { autoSortContact } from './auto-sort';
import { analyzeLead } from './lead-intel';

const SORT_NOW = 3;
const READ_NOW = 3;

export async function triageRecent(db: SupabaseClient, accountId: string, now = new Date()): Promise<{ sorted: number; read: number }> {
  const s = await loadSettings(db, accountId);
  const opts = { operatorName: s.operator_name, timezone: s.timezone };
  const since = new Date(now.getTime() - 10 * 60_000).toISOString();

  // 1. New people in chats that just moved: who are they?
  let sorted = 0;
  const { data: unsorted } = await db.from('conversations')
    .select('id, contact_id, contact:contacts!inner(contact_type, auto_sorted_at, do_not_contact)')
    .eq('account_id', accountId).gte('last_message_at', since)
    .is('contact.contact_type', null).eq('contact.do_not_contact', false)
    .order('last_message_at', { ascending: false }).limit(SORT_NOW);
  for (const row of unsorted ?? []) {
    const r = await autoSortContact(db, accountId, row.contact_id as string, row.id as string, opts);
    if (r !== 'skipped') sorted++;
  }

  // 2. Chats flagged by what was said (often his own messages): deals, viewings, units, wants.
  let read = 0;
  const { data: flagged } = await db.from('conversations')
    .select('id, contact_id, contact:contacts!inner(lead_check_needed, contact_type)')
    .eq('account_id', accountId).eq('contact.lead_check_needed', true)
    .order('last_message_at', { ascending: false, nullsFirst: false }).limit(READ_NOW);
  for (const row of flagged ?? []) {
    const type = (row.contact as unknown as { contact_type: string | null } | null)?.contact_type ?? null;
    if (type === 'other') {
      await db.from('contacts').update({ lead_check_needed: false }).eq('id', row.contact_id);
      continue;
    }
    await analyzeLead(db, accountId, row.contact_id as string, row.id as string, { ...opts, now });
    read++;
  }
  return { sorted, read };
}
