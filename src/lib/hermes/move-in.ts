// ============================================================
// Move-in timeline for rental enquiries. Once the move-in date is
// known, Hermes books the check-ins that keep the enquiry on track:
//   30 days before  — fresh options, get viewings booked
//   14 days before  — viewings done? push for an offer
//    7 days before  — contract, Ejari, cheques and deposit ready?
// A new move-in date replaces them. No date yet on a live rental
// enquiry: one reminder to ask for it. Stops once the deal is won/lost.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { localToUtcIso } from './tasks';

const STEPS = [
  { days: 30, title: 'Move-in in a month', reason: 'Send fresh options and get viewings booked.' },
  { days: 14, title: 'Move-in in 2 weeks', reason: 'Viewings done? Push for an offer on the best fit.' },
  { days: 7, title: 'Move-in in a week', reason: 'Check contract, Ejari, cheques and deposit are ready.' },
] as const;

export interface MoveInPlan {
  create: { key: string; title: string; reason: string; due_at: string }[];
  cancel: string[];
}

/** Pure: a YYYY-MM-DD move-in, or null when it's only words ("next month", "ASAP"). */
export function moveInDate(raw: string | null | undefined): string | null {
  const m = (raw ?? '').match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (!m) return null;
  const d = new Date(`${m[0]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[0] ? null : m[0];
}

/** Pure: which check-ins to book and which (for an old date) to drop. */
export function planMoveIn(
  date: string | null,
  existing: { id: string; plan_key: string; status: string }[],
  ctx: { now: Date; timezone: string; who: string; wants: string; askIfMissing: boolean },
): MoveInPlan {
  const plan: MoveInPlan = { create: [], cancel: [] };
  const open = existing.filter((e) => e.status === 'open');
  if (!date) {
    if (ctx.askIfMissing && !existing.some((e) => e.plan_key === 'movein|ask')) {
      plan.create.push({ key: 'movein|ask', title: `Ask ${ctx.who} their move-in date`, reason: `Rental enquiry with no move-in date yet. ${ctx.wants}`.trim(), due_at: new Date(ctx.now.getTime() + 3600_000).toISOString() });
    }
    return plan;
  }
  for (const e of open) {
    if (e.plan_key === 'movein|ask' || !e.plan_key.startsWith(`movein|${date}|`)) plan.cancel.push(e.id);
  }
  for (const s of STEPS) {
    const key = `movein|${date}|${s.days}`;
    if (existing.some((e) => e.plan_key === key)) continue;
    const day = new Date(Date.parse(`${date}T00:00:00Z`) - s.days * 86400_000).toISOString().slice(0, 10);
    const due = localToUtcIso(day, '10:00', ctx.timezone);
    if (Date.parse(due) < ctx.now.getTime()) continue; // too late for this one
    plan.create.push({ key, title: `${s.title}: ${ctx.who}`, reason: `Moving in ${date}. ${s.reason} ${ctx.wants}`.trim(), due_at: due });
  }
  return plan;
}

export async function syncMoveIn(
  db: SupabaseClient,
  accountId: string,
  contactId: string,
  r: { moveIn: string | null; who: string; wants: string; timezone: string; now: Date; askIfMissing: boolean },
): Promise<void> {
  // Deal done or dead: the timeline stops.
  const { data: deal } = await db.from('deals').select('status').eq('account_id', accountId).eq('contact_id', contactId)
    .order('updated_at', { ascending: false }).limit(1).maybeSingle();
  const { data: existing } = await db.from('tasks').select('id, plan_key, status').eq('account_id', accountId).eq('contact_id', contactId).like('plan_key', 'movein|%').limit(50);
  const rows = (existing ?? []) as { id: string; plan_key: string; status: string }[];
  if (deal && deal.status !== 'open') {
    const ids = rows.filter((e) => e.status === 'open').map((e) => e.id);
    if (ids.length) await db.from('tasks').update({ status: 'cancelled', completed_at: r.now.toISOString() }).in('id', ids);
    return;
  }
  const plan = planMoveIn(moveInDate(r.moveIn), rows, { now: r.now, timezone: r.timezone, who: r.who, wants: r.wants, askIfMissing: r.askIfMissing });
  for (const c of plan.create) {
    await db.from('tasks').insert({ account_id: accountId, contact_id: contactId, type: 'callback', source: 'assistant', priority: 2, title: c.title, reason: c.reason, due_at: c.due_at, plan_key: c.key });
  }
  if (plan.cancel.length) await db.from('tasks').update({ status: 'cancelled', completed_at: r.now.toISOString() }).in('id', plan.cancel);
}
