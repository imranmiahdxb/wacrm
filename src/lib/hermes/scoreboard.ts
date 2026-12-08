import { dealCommission, ruleOf } from '@/lib/commission';
// ============================================================
// Scoreboard and the week's plan.
//   Month: commission won against his target.
//   Week: viewings done, offers made, deals won, commission.
//   Sunday 19:00: last week's score and this week's plan — viewings
//   booked, the deals closest to money, the target still to hit.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { localToUtcIso } from './tasks';
import { BRIEF_PREFIX } from './autopilot';

export interface Score {
  target: number | null;
  monthWon: number;          // commission won this month (AED)
  monthPct: number | null;   // of target
  weekViewings: number;      // viewings this week (done or booked so far)
  weekOffers: number;        // deals at Offer or beyond, moved this week
  weekWon: number;           // deals won this week
  weekCommission: number;
  openCommission: number;    // commission riding on open deals
  topDeals: { who: string; stage: string; commission: number }[];
  nextWeekViewings: number;
}

const LATE = new Set(['Offer', 'Agreed', 'Contract & Ejari', 'MOU / Form F', 'Transfer', 'Moved in', 'Completed']);

function startOfLocal(date: string, tz: string): number {
  return Date.parse(localToUtcIso(date, '00:00', tz));
}

/** Pure: Monday 00:00 (his time) of the week holding `now`, and the 1st of the month. */
export function periodStarts(now: Date, tz: string): { week: number; month: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(now).map((p) => [p.type, p.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  const back = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[parts.weekday as string] ?? 0;
  return { week: startOfLocal(today, tz) - back * 86400_000, month: startOfLocal(`${parts.year}-${parts.month}-01`, tz) };
}

function money(n: number): string {
  return `AED ${Math.round(n).toLocaleString('en-US')}`;
}

export async function loadScore(db: SupabaseClient, accountId: string, tz: string, now = new Date()): Promise<Score> {
  const { week, month } = periodStarts(now, tz);
  const weekIso = new Date(week).toISOString();
  const [{ data: s }, { data: deals }, { count: viewings }, { count: nextViewings }] = await Promise.all([
    db.from('assistant_settings').select('monthly_target').eq('account_id', accountId).maybeSingle(),
    db.from('deals').select('status, value, commission_override, updated_at, stage:pipeline_stages(name), pipeline:pipelines(commission_pct, commission_min), contact:contacts!deals_contact_id_fkey(name, phone)').eq('account_id', accountId).limit(1000),
    db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('type', 'viewing').neq('status', 'cancelled').gte('due_at', weekIso).lt('due_at', now.toISOString()),
    db.from('tasks').select('id', { count: 'exact', head: true }).eq('account_id', accountId).eq('type', 'viewing').eq('status', 'open').gte('due_at', now.toISOString()).lt('due_at', new Date(week + 14 * 86400_000).toISOString()),
  ]);
  type Row = { status: string; value: number | null; commission_override: number | null; updated_at: string; stage: { name: string } | null; pipeline: { commission_pct: number | null; commission_min: number | null } | null; contact: { name: string | null; phone: string | null } | null };
  const rows = (deals ?? []) as unknown as Row[];
  const comm = (d: Row) => dealCommission(d.value, ruleOf(d.pipeline, 2), d.commission_override);
  const at = (d: Row) => Date.parse(d.updated_at);
  const target = s?.monthly_target ? Number(s.monthly_target) : null;
  const monthWon = rows.filter((d) => d.status === 'won' && at(d) >= month).reduce((a, d) => a + comm(d), 0);
  const open = rows.filter((d) => d.status === 'open');
  return {
    target,
    monthWon,
    monthPct: target ? Math.round((monthWon / target) * 100) : null,
    weekViewings: viewings ?? 0,
    weekOffers: rows.filter((d) => d.status !== 'lost' && at(d) >= week && LATE.has(d.stage?.name ?? '')).length,
    weekWon: rows.filter((d) => d.status === 'won' && at(d) >= week).length,
    weekCommission: rows.filter((d) => d.status === 'won' && at(d) >= week).reduce((a, d) => a + comm(d), 0),
    openCommission: open.reduce((a, d) => a + comm(d), 0),
    topDeals: open
      .map((d) => ({ who: d.contact?.name || d.contact?.phone || '?', stage: d.stage?.name ?? '', commission: comm(d) }))
      .sort((a, b) => (LATE.has(b.stage) ? 1 : 0) - (LATE.has(a.stage) ? 1 : 0) || b.commission - a.commission)
      .slice(0, 5),
    nextWeekViewings: nextViewings ?? 0,
  };
}

/** Pure: the one-line month progress for the daily brief. */
export function monthLine(s: Score): string {
  return s.target
    ? `🎯 Month: ${money(s.monthWon)} of ${money(s.target)} (${s.monthPct}%)`
    : `🎯 Month: ${money(s.monthWon)} commission won`;
}

/** Pure: Sunday evening's note — last week's score and this week's plan. */
export function weekPlanText(s: Score): string {
  const lines = [`${BRIEF_PREFIX} · your week`];
  lines.push(`Last week: ${s.weekViewings} viewings · ${s.weekOffers} offers · ${s.weekWon} won (${money(s.weekCommission)})`);
  lines.push(monthLine(s) + (s.target && s.monthWon < s.target ? ` · ${money(s.target - s.monthWon)} to go` : ''));
  if (s.topDeals.length) lines.push(`💰 Push these: ${s.topDeals.map((d) => `${d.who} (${d.stage}, ${money(d.commission)})`).join('; ')}`);
  lines.push(`📍 ${s.nextWeekViewings} viewing${s.nextWeekViewings === 1 ? '' : 's'} booked this week`);
  lines.push(`Aim: 2 offers and 1 signed deal. Start with Today's 5 each morning.`);
  return lines.join('\n');
}
