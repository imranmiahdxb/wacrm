// ============================================================
// Daily job clean-up (runs in the morning sweep):
//  1. Junk: an open job with no deal, where nothing has happened for 14 days
//     (job untouched and the chat quiet) is closed. Promises and jobs due in
//     the future are never touched: a promise stays until it's kept.
//  2. Duplicates: one open job of each kind per person; the newest stays.
//     Only Hermes's own jobs: anything Imran typed himself is never closed.
//     Listing, promise and move-in jobs are one per unit / promise / step, so they're left alone.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

export const JUNK_DAYS = 14;
const MANY_PER_PERSON = new Set(['listing', 'promise', 'movein']);

export interface JobRow {
  id: string; contact_id: string | null; deal_id: string | null; type: string | null; plan_key: string | null;
  title: string; due_at: string | null; created_at: string; updated_at: string | null;
}

export function kindOf(j: Pick<JobRow, 'plan_key' | 'type'>): string {
  return (j.plan_key ?? '').split('|')[0] || j.type || 'other';
}

/** Pure: which jobs to close as junk. chatAt = the person's last WhatsApp message time. */
export function junkJobs(jobs: JobRow[], chatAt: Map<string, string | null>, now = Date.now()): string[] {
  const cutoff = now - JUNK_DAYS * 86400_000;
  return jobs.filter((j) => {
    if (j.deal_id || kindOf(j) === 'promise') return false;
    if (j.due_at && Date.parse(j.due_at) > now) return false;
    const touched = Math.max(Date.parse(j.updated_at ?? j.created_at) || 0, Date.parse((j.contact_id && chatAt.get(j.contact_id)) || '') || 0);
    return touched < cutoff;
  }).map((j) => j.id);
}

/** Pure: duplicates to close, keeping the newest job of each kind per person. */
export function duplicateJobs(jobs: JobRow[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const j of [...jobs].sort((a, b) => b.created_at.localeCompare(a.created_at))) {
    if (!j.contact_id) continue;
    const kind = kindOf(j);
    const key = MANY_PER_PERSON.has(kind) ? `${j.contact_id}|${kind}|${j.plan_key ?? j.title.trim().toLowerCase()}` : `${j.contact_id}|${kind}`;
    if (seen.has(key)) out.push(j.id);
    else seen.add(key);
  }
  return out;
}

export async function cleanJobs(db: SupabaseClient, accountId: string, now = new Date()): Promise<{ junk: number; duplicates: number }> {
  const { data } = await db.from('tasks').select('id, contact_id, deal_id, type, plan_key, title, due_at, created_at, updated_at')
    .eq('account_id', accountId).eq('source', 'assistant').in('status', ['open', 'snoozed']).limit(5000);
  const jobs = (data ?? []) as JobRow[];
  const ids = [...new Set(jobs.map((j) => j.contact_id).filter(Boolean))] as string[];
  const chatAt = new Map<string, string | null>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data: chats } = await db.from('conversations').select('contact_id, last_message_at').eq('account_id', accountId).in('contact_id', ids.slice(i, i + 200));
    for (const c of chats ?? []) {
      const prev = chatAt.get(c.contact_id as string);
      if (!prev || (c.last_message_at ?? '') > prev) chatAt.set(c.contact_id as string, c.last_message_at as string | null);
    }
  }
  const dupes = duplicateJobs(jobs);
  const junk = junkJobs(jobs.filter((j) => !dupes.includes(j.id)), chatAt, now.getTime());
  const close = [...junk, ...dupes];
  for (let i = 0; i < close.length; i += 200) {
    await db.from('tasks').update({ status: 'cancelled', completed_at: now.toISOString() }).eq('account_id', accountId).in('id', close.slice(i, i + 200));
  }
  return { junk: junk.length, duplicates: dupes.length };
}
