// ============================================================
// Background work, driven by the reader on the Mac (it calls in every
// 10 minutes), so nothing depends on a paid scheduler:
//  - sort a few untagged contacts from the backlog (history and quiet
//    chats), a handful per tick, within the daily cap;
//  - once a day from 8am, the follow-up sweep: chats that went quiet
//    get a chase task with a drafted message;
//  - Google Calendar sync both ways, when it's connected.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { chaseStuckDeals, deliverNote, rematchAll, sendBrief } from './autopilot';
import { expireStaleJobs } from './focus';
import { runAftercare } from './aftercare';
import { cleanJobs } from './job-cleanup';
import { buildBatch, syncOutreach } from './outreach';
import { refreshOpenListings } from './listing-desk';
import { placeUnits } from './towers';
import { needsPlaybook, refreshPlaybook } from './playbook';
import { loadScore, monthLine, weekPlanText } from './scoreboard';
import { autoSortContact } from './auto-sort';
import { refreshClientSummary } from './client-summary';
import { PIPELINE_TYPES } from './cover';
import { runFollowupSweep } from './followup';
import { localMinutes } from './human-timing';
import { todayIn } from './tasks';
import { syncCalendar } from '@/lib/google/calendar';
import { analyzeLead } from './lead-intel';
import { loadStyleProfile, needsStyleRefresh, refreshStyleProfile } from './style-profile';
import { AUDIENCE_BATCH, sortAudienceBatch } from './style-audience';

export const SORTS_PER_TICK = 10;
export const SUMMARIES_PER_TICK = 4;
export const LEADS_PER_TICK = 6;
export const AUDIENCE_BATCHES_PER_TICK = 3;
const SWEEP_FROM_MINUTES = 8 * 60;

export interface TickResult {
  sorted: number;
  sweep: number | null;
}

/** Work stops starting new steps after this long, so the request always finishes; the rest carries over. */
export const TICK_BUDGET_MS = 150_000;

export async function runTick(db: SupabaseClient, accountId: string, now = new Date()): Promise<TickResult> {
  const deadline = Date.now() + TICK_BUDGET_MS;
  const left = () => Date.now() < deadline;
  const { data: s } = await db
    .from('assistant_settings')
    .select('operator_name, timezone, last_sweep_on, last_wrap_on, brief_enabled, playbook_at')
    .eq('account_id', accountId)
    .maybeSingle();
  const operatorName = (s?.operator_name as string | undefined) ?? 'Imran';
  const timezone = (s?.timezone as string | undefined) ?? 'Asia/Dubai';
  await db.from('assistant_settings').upsert({ account_id: accountId, last_tick_at: now.toISOString() }, { onConflict: 'account_id' });

  // His writing style. First sort his past replies by who they went to (client, colleague,
  // personal), a few batches a tick; then learn each voice. Big AI reads, so they get the tick to themselves.
  let audienceSorted = 0;
  let sortingDone = false;
  for (let i = 0; i < AUDIENCE_BATCHES_PER_TICK; i++) {
    const n = await sortAudienceBatch(db, accountId, operatorName).catch((e) => {
      console.error('[tick] audience sort failed:', e);
      return -1;
    });
    if (n < 0) break;
    audienceSorted += n;
    if (n < AUDIENCE_BATCH) {
      sortingDone = true;
      break;
    }
  }
  if (audienceSorted > 0) {
    // The current voice keeps working meanwhile; once sorting is done, relearn on the next tick.
    const current = await loadStyleProfile(db, accountId);
    if (sortingDone && current) {
      await db.from('assistant_settings').update({ style_profile: { ...current, version: 1 } }).eq('account_id', accountId);
    }
    return { sorted: 0, sweep: null };
  }
  if (needsStyleRefresh(await loadStyleProfile(db, accountId), now)) {
    await refreshStyleProfile(db, accountId, operatorName, now).catch((e) => console.error('[tick] style refresh failed:', e));
    return { sorted: 0, sweep: null };
  }
  // How he works: relearnt weekly from his messages (a big read, so it gets the tick to itself).
  if (needsPlaybook(s?.playbook_at as string | null, now)) {
    await refreshPlaybook(db, accountId, operatorName, now).catch((e) => console.error('[tick] playbook failed:', e));
    await db.from('assistant_settings').update({ playbook_at: now.toISOString() }).eq('account_id', accountId).is('playbook_at', null);
    return { sorted: 0, sweep: null };
  }

  // Daily follow-up sweep, once, from 8am his time.
  let sweep: number | null = null;
  const today = todayIn(timezone, now);
  if (s?.last_sweep_on !== today && localMinutes(now, timezone) >= SWEEP_FROM_MINUTES) {
    await db.from('assistant_settings').update({ last_sweep_on: today }).eq('account_id', accountId);
    sweep = await runFollowupSweep(db, accountId, operatorName, timezone, now);
    // Deals sitting too long at a stage get a chase, then the morning brief goes out.
    // Jobs nobody touched for days go, so the list never grows on its own.
    const expired = await expireStaleJobs(db, accountId, now).catch((e) => {
      console.error('[tick] expiry failed:', e);
      return 0;
    });
    const cleaned = await cleanJobs(db, accountId, now).catch((e) => {
      console.error('[tick] job clean-up failed:', e);
      return { junk: 0, duplicates: 0 };
    });
    await rematchAll(db, accountId).catch((e) => console.error('[tick] matching failed:', e));
    await chaseStuckDeals(db, accountId, now).catch((e) => console.error('[tick] stuck deals failed:', e));
    // Owners and tenants looked after: thank-yous, check-ins, renewals, updates to quiet owners.
    await runAftercare(db, accountId, timezone, now).catch((e) => console.error('[tick] aftercare failed:', e));
    // Owner outreach: the morning's batch of drafted first messages, ready for the 9–11 block.
    await buildBatch(db, accountId, now).catch((e) => console.error('[tick] outreach batch failed:', e));
    if (s?.brief_enabled !== false) {
      const score = await loadScore(db, accountId, timezone, now).catch(() => null);
      const extra = [score ? monthLine(score) : null, expired + cleaned.junk + cleaned.duplicates ? `🧹 Cleared ${expired + cleaned.junk + cleaned.duplicates} old or duplicate job${expired + cleaned.junk + cleaned.duplicates > 1 ? 's' : ''}` : null].filter(Boolean) as string[];
      await sendBrief(db, accountId, 'morning', timezone, now, extra).catch((e) => console.error('[tick] brief failed:', e));
    }
  }
  // Evening wrap, once, from 7pm his time.
  if (s?.brief_enabled !== false && s?.last_wrap_on !== today && localMinutes(now, timezone) >= 19 * 60) {
    await db.from('assistant_settings').update({ last_wrap_on: today }).eq('account_id', accountId);
    // Sunday evening: the week's score and plan instead of the daily wrap.
    const sunday = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, weekday: 'short' }).format(now) === 'Sun';
    if (sunday) {
      const score = await loadScore(db, accountId, timezone, now).catch(() => null);
      if (score) await deliverNote(db, accountId, '🗓️ Your week', weekPlanText(score), now).catch((e) => console.error('[tick] week plan failed:', e));
    } else {
      await sendBrief(db, accountId, 'evening', timezone, now).catch((e) => console.error('[tick] wrap failed:', e));
    }
  }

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
    if (!left()) break;
    const r = await autoSortContact(db, accountId, row.contact_id as string, row.id as string, { operatorName, timezone });
    if (r !== 'skipped') sorted++;
  }

  // Chats the AI typed itself, looked at again after he taught it with more labels.
  const { data: recheck } = await db
    .from('conversations')
    .select('id, contact_id, contact:contacts!inner(type_recheck, type_source)')
    .eq('account_id', accountId)
    .eq('contact.type_recheck', true)
    .eq('contact.type_source', 'ai')
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(5);
  for (const row of recheck ?? []) {
    if (!left()) break;
    const r = await autoSortContact(db, accountId, row.contact_id as string, row.id as string, { operatorName, timezone });
    if (r !== 'skipped') sorted++;
  }

  // Notes for tagged clients who don't have any yet.
  const { data: noNotes } = await db
    .from('conversations')
    .select('id, contact_id, contact:contacts!inner(contact_type, ai_summary)')
    .eq('account_id', accountId)
    .is('contact.ai_summary', null)
    .in('contact.contact_type', [...PIPELINE_TYPES])
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(SUMMARIES_PER_TICK);
  for (const row of noNotes ?? []) {
    if (!left()) break;
    await refreshClientSummary(db, accountId, row.contact_id as string, row.id as string, { operatorName, timezone });
  }

  // Viewings, portal leads and what they want: chats flagged since the last tick
  // (often his own messages), then pipeline chats never read for this.
  const { data: flagged } = await db
    .from('conversations')
    .select('id, contact_id, contact:contacts!inner(lead_check_needed)')
    .eq('account_id', accountId)
    .eq('contact.lead_check_needed', true)
    .order('last_message_at', { ascending: false, nullsFirst: false })
    .limit(LEADS_PER_TICK);
  let leadRuns: { id: unknown; contact_id: unknown }[] = flagged ?? [];
  if (leadRuns.length < LEADS_PER_TICK) {
    const { data: unread } = await db
      .from('conversations')
      .select('id, contact_id, contact:contacts!inner(contact_type, lead_info_at)')
      .eq('account_id', accountId)
      .is('contact.lead_info_at', null)
      .in('contact.contact_type', [...PIPELINE_TYPES, 'agent'])
      .order('last_message_at', { ascending: false, nullsFirst: false })
      .limit(LEADS_PER_TICK - leadRuns.length);
    leadRuns = [...leadRuns, ...(unread ?? [])];
  }
  const seenLeads = new Set<string>();
  for (const row of leadRuns) {
    if (!left()) break;
    if (seenLeads.has(row.contact_id as string)) continue;
    seenLeads.add(row.contact_id as string);
    await analyzeLead(db, accountId, row.contact_id as string, row.id as string, { operatorName, timezone, now });
  }

  // Tenant and landlord deals are no longer married automatically (Imran's call, 15 Dec).
  // Outreach: approved → sent, sent → replied.
  if (left()) await syncOutreach(db, accountId, now).catch((e) => console.error('[tick] outreach sync failed:', e));

  // Listing desk: units being collected or waiting to go live.
  if (left()) await refreshOpenListings(db, accountId, now).catch((e) => console.error('[tick] listing desk failed:', e));
  // Units sorted into Area → Tower (new spellings placed by the AI).
  if (left()) await placeUnits(db, accountId).catch((e) => console.error('[tick] towers failed:', e));

  // Google Calendar: never let a calendar problem stop the rest.
  await syncCalendar(db, accountId, now).catch((e) => console.error('[tick] calendar sync failed:', e));
  return { sorted, sweep };
}
