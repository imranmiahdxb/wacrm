// ============================================================
// Aftercare: keep owners and tenants looked after, so they come back
// and refer. Runs once a day.
//  - A rental moved in: thank the owner (day 1), check the tenant is
//    settled (day 14), check in with the owner (day 30), and start the
//    renewal talk with both 90 days before the year is up.
//  - An owner with a unit on the market who hasn't heard from him in
//    10 days: send them an update (viewings, feedback, price).
// Each job is made once (plan_key 'care|…'), never again if he closed it.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';
import { localToUtcIso } from './tasks';

export interface CareStep { key: string; who: 'owner' | 'tenant'; afterDays: number; title: (n: { owner: string; tenant: string; unit: string }) => string; reason: string }

export const MOVE_IN_STEPS: CareStep[] = [
  { key: 'd1', who: 'owner', afterDays: 1, title: (n) => `Thank ${n.owner}: ${n.unit} is let`, reason: 'Moved in. A thank-you now, and confirm the cheques and Ejari are with them.' },
  { key: 'd14', who: 'tenant', afterDays: 14, title: (n) => `Check ${n.tenant} is settled in ${n.unit}`, reason: 'Two weeks in: anything not working (AC, DEWA, chiller, parking)? Fix it before it becomes a problem.' },
  { key: 'd30', who: 'owner', afterDays: 30, title: (n) => `Check in with ${n.owner} on ${n.unit}`, reason: 'A month in: tenant settled, any issues, any other units to let or sell?' },
  { key: 'renew-owner', who: 'owner', afterDays: 275, title: (n) => `Renewal: ask ${n.owner} about ${n.unit} next year`, reason: '90 days before the tenancy ends: renew with this tenant, or re-let? Any rent change needs 90 days\' notice.' },
  { key: 'renew-tenant', who: 'tenant', afterDays: 275, title: (n) => `Renewal: ask ${n.tenant} if they're staying in ${n.unit}`, reason: '90 days before the tenancy ends: staying, or looking? Either way it is your deal.' },
];

export const OWNER_QUIET_DAYS = 10;
/** An agent who sent at least this many live units this month gets a weekly 'work their units' job. */
export const SUPPLY_MIN = 3;

/** Pure: the steps due now for a move-in on movedIn (ISO), not made before. */
export function dueSteps(movedIn: string, now: Date, made: Set<string>): CareStep[] {
  const days = (now.getTime() - Date.parse(movedIn)) / 86400_000;
  // Due from its day, for a week after (never back-filled for old deals).
  return MOVE_IN_STEPS.filter((s) => !made.has(s.key) && days >= s.afterDays && days < s.afterDays + 7);
}

function at10(now: Date, timezone: string): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const iso = localToUtcIso(day, '10:00', timezone);
  return Date.parse(iso) < now.getTime() ? now.toISOString() : iso;
}

export async function runAftercare(db: SupabaseClient, accountId: string, timezone: string, now = new Date()): Promise<number> {
  let made = 0;
  // 1. Rentals moved in during the last year.
  const { data: deals } = await db.from('deals')
    .select('id, title, unit_label, closed_at, updated_at, contact_id, counterparty_contact_id, pipeline:pipelines!inner(name), contact:contacts!deals_contact_id_fkey(name, phone), owner:contacts!deals_counterparty_contact_id_fkey(name, phone)')
    .eq('account_id', accountId).eq('status', 'won').eq('pipeline.name', 'Leasing')
    .gte('updated_at', new Date(now.getTime() - 290 * 86400_000).toISOString()).limit(200);
  for (const d of (deals ?? []) as unknown as Array<{ id: string; title: string; unit_label: string | null; closed_at: string | null; updated_at: string; contact_id: string | null; counterparty_contact_id: string | null; contact: { name: string | null; phone: string | null } | null; owner: { name: string | null; phone: string | null } | null }>) {
    const movedIn = d.closed_at ?? d.updated_at;
    const { data: had } = await db.from('tasks').select('plan_key').eq('account_id', accountId).like('plan_key', `care|${d.id}|%`);
    const done = new Set((had ?? []).map((t) => String(t.plan_key).split('|')[2]));
    const names = {
      owner: d.owner?.name || d.owner?.phone || 'the owner',
      tenant: d.contact?.name || d.contact?.phone || 'the tenant',
      unit: d.unit_label || d.title.replace(/^Rent · /, '').split(' · ')[0] || 'the unit',
    };
    for (const s of dueSteps(movedIn, now, done)) {
      const contactId = s.who === 'owner' ? d.counterparty_contact_id : d.contact_id;
      if (!contactId) continue;
      await db.from('tasks').insert({
        account_id: accountId, contact_id: contactId, deal_id: d.id, type: 'whatsapp', source: 'assistant', priority: 2,
        plan_key: `care|${d.id}|${s.key}`, title: s.title(names), reason: s.reason, due_at: at10(now, timezone),
      });
      made++;
    }
  }

  // 2. Owners with a unit on the market who haven't heard from him lately.
  const { data: units } = await db.from('units').select('id, building, unit_no, owner_contact_id, owner:contacts!units_owner_contact_id_fkey(name, phone)')
    .eq('account_id', accountId).in('status', ['listed', 'vacant']).not('owner_contact_id', 'is', null).limit(200);
  const week = Math.floor(now.getTime() / (7 * 86400_000));
  const seen = new Set<string>();
  for (const u of (units ?? []) as unknown as Array<{ id: string; building: string; unit_no: string; owner_contact_id: string; owner: { name: string | null; phone: string | null } | null }>) {
    if (seen.has(u.owner_contact_id)) continue;
    seen.add(u.owner_contact_id);
    const key = `care|owner|${u.owner_contact_id}|w${week}`;
    const { data: had } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).limit(1).maybeSingle();
    if (had) continue;
    const { data: conv } = await db.from('conversations').select('id').eq('account_id', accountId).eq('contact_id', u.owner_contact_id).limit(1).maybeSingle();
    if (!conv) continue;
    const { data: last } = await db.from('messages').select('created_at').eq('conversation_id', conv.id).neq('sender_type', 'customer')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (last && now.getTime() - Date.parse(last.created_at as string) < OWNER_QUIET_DAYS * 86400_000) continue;
    const who = u.owner?.name || u.owner?.phone || 'the owner';
    await db.from('tasks').insert({
      account_id: accountId, contact_id: u.owner_contact_id, unit_id: u.id, type: 'whatsapp', source: 'assistant', priority: 2, plan_key: key,
      title: `Update ${who} on ${u.building} ${u.unit_no}`,
      reason: `No update from you in ${OWNER_QUIET_DAYS}+ days. Tell them what's happening: enquiries, viewings, feedback, and whether the price is right.`,
      due_at: at10(now, timezone),
    });
    made++;
  }

  // 3. Agents who feed him stock: once a week, a job to go through what they sent.
  const { data: sent } = await db.from('units').select('id, building, beds, source_contact_id, source:contacts!units_source_contact_id_fkey(name, phone, contact_type)')
    .eq('account_id', accountId).in('status', ['listed', 'vacant', 'off_plan']).not('source_contact_id', 'is', null)
    .gte('updated_at', new Date(now.getTime() - 30 * 86400_000).toISOString()).limit(1000);
  const bySender = new Map<string, { who: string; units: string[] }>();
  for (const u of (sent ?? []) as unknown as Array<{ building: string; beds: number | null; source_contact_id: string; source: { name: string | null; phone: string | null; contact_type: string | null } | null }>) {
    if (u.source?.contact_type !== 'agent') continue;
    const e = bySender.get(u.source_contact_id) ?? { who: u.source.name || u.source.phone || 'agent', units: [] };
    e.units.push(`${u.building}${u.beds !== null ? ` ${u.beds === 0 ? 'studio' : `${u.beds}BR`}` : ''}`);
    bySender.set(u.source_contact_id, e);
  }
  for (const [contactId, e] of bySender) {
    if (e.units.length < SUPPLY_MIN) continue;
    const key = `care|supply|${contactId}|w${week}`;
    const { data: had } = await db.from('tasks').select('id').eq('account_id', accountId).eq('plan_key', key).limit(1).maybeSingle();
    if (had) continue;
    await db.from('tasks').insert({
      account_id: accountId, contact_id: contactId, type: 'whatsapp', source: 'assistant', priority: 2, plan_key: key,
      title: `Work ${e.who}'s ${e.units.length} units`,
      reason: `Sent you this month: ${[...new Set(e.units)].slice(0, 6).join(', ')}${e.units.length > 6 ? '…' : ''}. Check which are still available, send the right ones to your clients (Listings → Sent by ${e.who}), and tell ${e.who} who's interested.`,
      due_at: at10(now, timezone),
    });
    made++;
  }
  return made;
}
