import { dealCommission, ruleOf } from '@/lib/commission';
// ============================================================
// Focus: "Today's 5" — the jobs that move money, first.
//
// Every open job gets a score: what kind of job it is (a hot lead or
// a viewing beats a "who is this?"), how much commission rides on the
// person's deal, how close that deal is to closing, and how long it
// has waited. The phone deck and To-do show the top five; the rest
// wait their turn. Jobs nobody touched for days expire, so the list
// never grows on its own.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

export interface FocusTask {
  id: string;
  title: string;
  type: string;
  due_at: string | null;
  plan_key?: string | null;
  viewing_key?: string | null;
  contact_id: string | null;
}

export interface FocusDeal {
  /** Commission at stake in AED (value × pipeline %), or 0 when unknown. */
  commission: number;
  stage: string;
}

export const TODAYS = 5;

/** Stages closest to money count most. */
const STAGE_BONUS: Record<string, number> = {
  Offer: 30, Agreed: 30, 'Contract & Ejari': 25, 'MOU / Form F': 25, Transfer: 20, Viewing: 15, 'New enquiry': 5, Enquiry: 5,
};

/** Pure: the kind of job, for scoring and labels. */
export function jobKind(t: Pick<FocusTask, 'title' | 'type' | 'plan_key' | 'viewing_key'>): 'hot' | 'promise' | 'golive' | 'listing' | 'reply' | 'viewing' | 'stuck' | 'confirm' | 'match' | 'movein' | 'followup' | 'question' | 'other' {
  const key = t.plan_key ?? '';
  if (key.startsWith('promise|')) return 'promise';
  if (key.startsWith('listing|')) return t.title.includes('Ready to go live') ? 'golive' : 'listing';
  if (t.title.includes('🔥')) return 'hot';
  if (t.type === 'viewing') return 'viewing';
  if (key.startsWith('stuck|')) return 'stuck';
  if ((t.viewing_key ?? '').endsWith('|confirm')) return 'confirm';
  if (key.startsWith('match|')) return 'match';
  if (key.startsWith('movein|')) return 'movein';
  if (t.title.startsWith('Reply to')) return 'reply';
  if (t.type === 'approval') return 'question';
  if (['chase', 'callback', 'call', 'whatsapp', 'nudge'].includes(t.type)) return 'followup';
  return 'other';
}

const KIND_SCORE: Record<ReturnType<typeof jobKind>, number> = {
  hot: 150, promise: 120, golive: 90, listing: 50, viewing: 70, stuck: 60, reply: 55, confirm: 45, match: 40, movein: 35, followup: 25, other: 20, question: 10,
};

/** Pure: how much this job is worth doing now. */
export function focusScore(t: FocusTask, deal: FocusDeal | null, now: number): number {
  let s = KIND_SCORE[jobKind(t)];
  if (deal) {
    s += Math.min(60, deal.commission / 500); // AED 10k commission ≈ +20, capped
    s += STAGE_BONUS[deal.stage] ?? 0;
  }
  if (t.due_at) {
    const due = Date.parse(t.due_at);
    // A viewing counts when it's today, not before.
    if (t.type === 'viewing' && due - now > 12 * 3600_000) s -= 60;
    // Waiting longer nudges it up a little (max +10 over 2 days).
    if (due < now) s += Math.min(10, (now - due) / (5 * 3600_000));
  }
  return Math.round(s);
}

/** Pure: the jobs in order, best first (ties: earlier due first). */
export function rankJobs<T extends FocusTask>(tasks: T[], deals: Map<string, FocusDeal>, now: number): T[] {
  return tasks
    .map((t) => ({ t, s: focusScore(t, t.contact_id ? deals.get(t.contact_id) ?? null : null, now) }))
    .sort((a, b) => b.s - a.s || Date.parse(a.t.due_at ?? '9999-01-01') - Date.parse(b.t.due_at ?? '9999-01-01'))
    .map((x) => x.t);
}

/** Open deals by contact: the best one (most commission) for each person. */
export async function loadFocusDeals(db: SupabaseClient, accountId?: string): Promise<Map<string, FocusDeal>> {
  let q = db.from('deals').select('contact_id, value, commission_override, stage:pipeline_stages(name), pipeline:pipelines(commission_pct, commission_min)').eq('status', 'open').not('contact_id', 'is', null).limit(1000);
  if (accountId) q = q.eq('account_id', accountId);
  const { data } = await q;
  const out = new Map<string, FocusDeal>();
  for (const d of (data ?? []) as unknown as { contact_id: string; value: number | null; commission_override: number | null; stage: { name: string } | null; pipeline: { commission_pct: number | null; commission_min: number | null } | null }[]) {
    // Sales without a set rate: assume 2% so a sale still counts for something.
    const deal = { commission: dealCommission(d.value, ruleOf(d.pipeline, 2), d.commission_override), stage: d.stage?.name ?? '' };
    const had = out.get(d.contact_id);
    if (!had || deal.commission > had.commission) out.set(d.contact_id, deal);
  }
  return out;
}

// ------------------------------------------------------------
// Expiry: nobody touched it for days → it goes.
// ------------------------------------------------------------

/** Days an untouched job may sit past its time before it expires (never: viewings, deal checks). */
export const EXPIRE_DAYS: Partial<Record<ReturnType<typeof jobKind>, number>> = {
  reply: 3, followup: 4, match: 5, confirm: 3, movein: 3, stuck: 4, question: 7, other: 7,
};

/** Pure: should this job expire? */
export function expires(t: FocusTask & { title: string }, now: number): boolean {
  if (!t.due_at || t.title.startsWith('Check deal:')) return false;
  const days = EXPIRE_DAYS[jobKind(t)];
  return days !== undefined && now - Date.parse(t.due_at) > days * 86400_000;
}

/** Daily: drop jobs nobody touched (only Hermes's own, never his). Returns how many went. */
export async function expireStaleJobs(db: SupabaseClient, accountId: string, now = new Date()): Promise<number> {
  const { data } = await db.from('tasks').select('id, title, type, due_at, plan_key, viewing_key, contact_id')
    .eq('account_id', accountId).eq('status', 'open').eq('source', 'assistant')
    .lt('due_at', new Date(now.getTime() - 3 * 86400_000).toISOString()).limit(500);
  const ids = ((data ?? []) as FocusTask[]).filter((t) => expires(t, now.getTime())).map((t) => t.id);
  if (ids.length) await db.from('tasks').update({ status: 'cancelled', completed_at: now.toISOString() }).in('id', ids);
  return ids.length;
}
